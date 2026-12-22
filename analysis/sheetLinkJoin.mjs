// @ts-check
// Off-page links let a drawing continue on another sheet: a "Sheet Link Out" and a "Sheet Link In"
// (`sheet_link` components, subtypes `link_source` and `link_target`) with the same link id are one
// point electrically. The studies read every sheet but walk only the drawn connections, so without
// this step everything past an off-page link is cut off from its source.
//
// Before a study walks the diagram, each matched pair is taken out and the wire on its Out side is
// joined to the wire on its In side, so the studies see the network as if it had been drawn on one
// sheet without the connector. The joined wire keeps the drawing's direction and ports at both ends,
// and the component that drew a wire still owns it (load flow reads a transformer winding from the
// port on its own connection). Circuit data on either wire (a cable, an impedance, phases) is kept.
//
// A pair is joined only when that is unambiguous: exactly one Out and one In carry the link id, each
// has exactly one wire, the two halves are not wired to each other, and the two wires do not carry
// different circuit data. Anything else is left as drawn (a dead end, as before) and reported, so a
// study never drops a cable or guesses which connectors belong together. The input is never
// modified, and a diagram without a matched pair is returned unchanged.
//
// Subsystems are joined the same way. A subsystem symbol (`subsystem` component, subtype `block`)
// stands on its parent sheet for a diagram drawn on its own sheet; each port of the symbol pairs with
// the pin inside (`subsystem` component, subtype `pin`) whose `subsystem_id` names the symbol and
// whose `pin` number is the port's position, counted from 1. Each port with exactly one such pin
// becomes an Out connector and the pin its In connector, so a subsystem is studied as if its contents
// were drawn in its place, and subsystems nested inside subsystems unfold the same way. A port
// without exactly one pin is left on the symbol and reported.

/**
 * @typedef {{ target?: string, [key: string]: any }} StudyConnection
 * @typedef {{ id?: string, type?: string, subtype?: string, link_id?: unknown, props?: Record<string, any>, connections?: (StudyConnection | string)[], [key: string]: any }} StudyComponent
 * @typedef {{ linkId: string, componentIds: string[], message: string }} SheetLinkJoinIssue
 * @typedef {{ linkId: string, outId: string, inId: string, label?: string }} LinkPair
 * @typedef {{ original: StudyComponent | null | undefined, comp: StudyComponent | null | undefined, removed: boolean, copied: boolean }} Entry
 * @typedef {{ owner: Entry, conn: StudyConnection | string, far: string, linkOwns: boolean }} Wire
 */

/**
 * Connection fields that carry no circuit data: the ones that only place the line on the drawing or
 * name its ends, and the study results the one-line writes back onto each wire
 * (src/one-line/studyResultProjection.mjs). They are not compared and not kept on the joined wire.
 */
const DRAWING_KEYS = new Set([
  'target', 'sourcePort', 'targetPort', 'mid', 'dir', 'length', 'points', 'vertices', 'waypoints', 'bends',
  'faultKA', 'loading_kW', 'loading_amps', 'voltage_drop_pct', 'voltage_from_kv', 'voltage_to_kv', 'voltage_from_v', 'voltage_to_v'
]);
/** Endpoint fields a sheet-level connection record may use (see loadFlowModel and tcc). */
const ENDPOINT_KEYS = ['from', 'to', 'source', 'target', 'a', 'b', 'start', 'end'];
const ENDPOINT_ID_KEYS = ['component', 'componentId', 'id'];

/** @param {unknown} value */
function text(value) {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

/** @param {StudyComponent | null | undefined} comp */
function isSheetLink(comp) {
  return comp?.type === 'sheet_link';
}

/**
 * Which half of an off-page link a component is. The library subtypes are `link_source` (Out) and
 * `link_target` (In); the editor stores a placed component's subtype with its type in front
 * (`sheet_link_link_source`), so both forms are accepted.
 *
 * @param {StudyComponent | null | undefined} comp
 * @returns {'out' | 'in' | null}
 */
export function sheetLinkHalf(comp) {
  if (!isSheetLink(comp)) return null;
  const subtype = text(comp?.subtype);
  if (subtype === 'link_source' || subtype === 'sheet_link_link_source') return 'out';
  if (subtype === 'link_target' || subtype === 'sheet_link_link_target') return 'in';
  return null;
}

/**
 * Which part of a subsystem a component is: the symbol on the parent sheet (`block`) or a pin inside
 * (`pin`). Like sheet links, the editor stores the subtype with its type in front.
 *
 * @param {StudyComponent | null | undefined} comp
 * @returns {'block' | 'pin' | null}
 */
export function subsystemPart(comp) {
  if (comp?.type !== 'subsystem') return null;
  const subtype = text(comp.subtype);
  if (subtype === 'block' || subtype === 'subsystem_block') return 'block';
  if (subtype === 'pin' || subtype === 'subsystem_pin') return 'pin';
  return null;
}

/** @param {StudyComponent | null | undefined} comp */
function idOf(comp) {
  return comp?.id === undefined || comp?.id === null ? '' : String(comp.id);
}

/** @param {StudyComponent | null | undefined} comp */
const takesPart = comp => isSheetLink(comp) || subsystemPart(comp) !== null;

/** @param {StudyConnection | string} conn */
function targetOf(conn) {
  return typeof conn === 'string' ? conn : text(conn?.target);
}

/** @param {unknown} value */
function isBlank(value) {
  if (value === null || value === undefined || value === '' || value === 0 || value === false) return true;
  if (Array.isArray(value)) return value.every(isBlank);
  if (typeof value === 'object') return Object.values(/** @type {object} */ (value)).every(isBlank);
  return false;
}

/**
 * @param {unknown} a
 * @param {unknown} b
 * @returns {boolean}
 */
function sameValue(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  return keysA.length === keysB.length
    && keysA.every(key => sameValue(/** @type {Record<string, unknown>} */ (a)[key], /** @type {Record<string, unknown>} */ (b)[key]));
}

/**
 * The circuit data on a wire: every field that is set and does not just place the line.
 *
 * @param {StudyConnection | string} conn
 * @returns {Record<string, unknown>}
 */
function circuitData(conn) {
  /** @type {Record<string, unknown>} */
  const data = {};
  if (!conn || typeof conn !== 'object') return data;
  for (const [key, value] of Object.entries(conn)) {
    if (!DRAWING_KEYS.has(key) && !isBlank(value)) data[key] = value;
  }
  return data;
}

/**
 * The One-Line writes the voltage it works out for a circuit onto each wire (`voltage`, and `voltage` and
 * `volts` in `props`). A wire on another sheet can hold an older label, which is no reason to part them.
 *
 * @param {string} key
 * @param {unknown} value
 */
function withoutVoltageLabel(key, value) {
  if (key !== 'props' || !value || typeof value !== 'object') return value;
  const { voltage, volts, ...rest } = /** @type {Record<string, unknown>} */ (value);
  return rest;
}

/**
 * Pair the Out and In halves by link id.
 *
 * @param {readonly (StudyComponent | null | undefined)[]} components
 * @param {Map<string, string>} labels how a subsystem's generated link ids are named in messages
 * @param {Set<string> | null} [only] pair only these link ids
 * @returns {{ pairs: LinkPair[], issues: SheetLinkJoinIssue[] }}
 */
function pairLinks(components, labels, only = null) {
  /** @type {Map<string, { out: StudyComponent[], in: StudyComponent[] }>} */
  const groups = new Map();
  for (const comp of components) {
    if (!comp || !isSheetLink(comp) || !idOf(comp)) continue;
    const linkId = text(comp.props?.link_id ?? comp.link_id);
    if (!linkId || (only && !only.has(linkId))) continue;
    let group = groups.get(linkId);
    if (!group) {
      group = { out: [], in: [] };
      groups.set(linkId, group);
    }
    const half = sheetLinkHalf(comp);
    if (half === 'out') group.out.push(comp);
    else if (half === 'in') group.in.push(comp);
  }
  /** @type {LinkPair[]} */
  const pairs = [];
  /** @type {SheetLinkJoinIssue[]} */
  const issues = [];
  for (const [linkId, group] of groups) {
    if (group.out.length === 1 && group.in.length === 1) {
      const outId = idOf(group.out[0]);
      const inId = idOf(group.in[0]);
      if (outId !== inId) pairs.push({ linkId, outId, inId, label: labels.get(linkId) });
      continue;
    }
    // One half on its own is already reported by validateSheetLinks; two or more halves sharing an
    // id cannot be paired without guessing.
    if (group.out.length > 1 || group.in.length > 1) {
      issues.push({
        linkId,
        componentIds: [...group.out, ...group.in].map(idOf),
        message: `Off-page link "${linkId}" is used by ${group.out.length} Out and ${group.in.length} In connectors, so studies do not connect through it. Give each pair its own link id.`
      });
    }
  }
  return { pairs, issues };
}

/**
 * The ids a sheet-level connection record names as its ends.
 *
 * @param {any} record
 * @returns {string[]}
 */
function recordEnds(record) {
  /** @type {string[]} */
  const ids = [];
  if (!record || typeof record !== 'object') return ids;
  for (const key of ENDPOINT_KEYS) {
    const endpoint = record[key];
    if (typeof endpoint === 'string') ids.push(endpoint);
    else if (endpoint && typeof endpoint === 'object') {
      for (const idKey of ENDPOINT_ID_KEYS) if (typeof endpoint[idKey] === 'string') ids.push(endpoint[idKey]);
    }
  }
  return ids;
}

/**
 * Join every pair that can be joined unambiguously.
 *
 * Sheet-level connection records (`sheet.connections`) are, in a diagram saved by the editor, a mirror
 * of every wire with `from` and `to` added. When a pair is joined, the records naming either half are
 * dropped and, if there were any, one record mirroring the joined wire takes their place.
 *
 * @param {readonly (StudyComponent | null | undefined)[]} components
 * @param {readonly any[]} records
 * @param {Map<string, string>} [labels]
 * @param {Set<string> | null} [only] join only these link ids
 * @returns {{ entries: Entry[], joined: string[], issues: SheetLinkJoinIssue[], droppedEnds: Set<string>, mirrors: { ownerId: string, record: Record<string, any> }[] }}
 */
function joinLinkPairs(components, records, labels = new Map(), only = null) {
  /** @type {Entry[]} */
  const entries = components.map(comp => ({ original: comp, comp, removed: false, copied: false }));
  const { pairs, issues } = pairLinks(components, labels, only);
  /** @type {string[]} */
  const joined = [];
  /** @type {Set<string>} */
  const droppedEnds = new Set();
  /** @type {{ ownerId: string, record: Record<string, any> }[]} */
  const mirrors = [];
  if (!pairs.length) return { entries, joined, issues, droppedEnds, mirrors };
  /** @type {Map<string, Entry>} */
  const byId = new Map();
  for (const entry of entries) {
    const id = idOf(entry.comp);
    if (id && !byId.has(id)) byId.set(id, entry);
  }
  /** @type {Set<string>} */
  const recordedEnds = new Set(records.flatMap(recordEnds));
  /** @param {Entry} entry */
  const writable = entry => {
    const comp = /** @type {StudyComponent} */ (entry.comp);
    if (!entry.copied) {
      entry.comp = { ...comp, connections: [...(comp.connections || [])] };
      entry.copied = true;
    }
    return /** @type {StudyComponent & { connections: (StudyConnection | string)[] }} */ (entry.comp);
  };
  /**
   * Every wire with one end at the given link half, as the diagram stands after earlier joins.
   *
   * @param {string} linkId
   * @returns {Wire[]}
   */
  const wiresAt = linkId => {
    /** @type {Wire[]} */
    const wires = [];
    for (const entry of entries) {
      if (entry.removed || !entry.comp) continue;
      const ownerId = idOf(entry.comp);
      for (const conn of entry.comp.connections || []) {
        const target = targetOf(conn);
        if (ownerId === linkId && target !== linkId) wires.push({ owner: entry, conn, far: target, linkOwns: true });
        else if (target === linkId && ownerId !== linkId) wires.push({ owner: entry, conn, far: ownerId, linkOwns: false });
      }
    }
    return wires.filter(wire => byId.has(wire.far) && !(/** @type {Entry} */ (byId.get(wire.far)).removed));
  };
  /** @param {LinkPair} pair @param {string} why */
  const refuse = (pair, why) => issues.push({ linkId: pair.linkId, componentIds: [pair.outId, pair.inId], message: `${pair.label || `Off-page link "${pair.linkId}"`} ${why}, so studies do not connect through it.` });

  for (const pair of pairs) {
    const outWires = wiresAt(pair.outId);
    const inWires = wiresAt(pair.inId);
    if (outWires.some(wire => wire.far === pair.inId)) {
      refuse(pair, 'has its Out and In connectors wired to each other');
      continue;
    }
    // A half with nothing wired to it is a dead end; there is nothing to join.
    if (!outWires.length || !inWires.length) continue;
    if (outWires.length > 1 || inWires.length > 1) {
      refuse(pair, 'has more than one wire on one connector');
      continue;
    }
    const [outWire] = outWires;
    const [inWire] = inWires;
    const outData = circuitData(outWire.conn);
    const inData = circuitData(inWire.conn);
    const conflicts = Object.keys(inData).filter(key => key !== 'voltage' && key in outData
      && !sameValue(withoutVoltageLabel(key, outData[key]), withoutVoltageLabel(key, inData[key])));
    if (conflicts.length) {
      refuse(pair, `has different ${conflicts.join(', ')} on the wires either side; keep that data on one side only`);
      continue;
    }
    // The joined wire runs the way the drawing does: from the Out side to the In side, unless both
    // wires were drawn the other way (In side towards the In connector, Out connector towards the Out side).
    const reversed = outWire.linkOwns && !inWire.linkOwns;
    const from = reversed ? inWire : outWire;
    const to = reversed ? outWire : inWire;
    /** @param {Wire} wire the far end's port on this wire */
    const portAt = wire => (typeof wire.conn === 'string' ? undefined : (wire.linkOwns ? wire.conn.targetPort : wire.conn.sourcePort));
    /** @type {StudyConnection} */
    const wire = { ...(typeof from.conn === 'object' ? from.conn : {}), ...outData, ...inData, target: to.far };
    for (const key of DRAWING_KEYS) if (key !== 'target') delete wire[key];
    const fromPort = portAt(from);
    const toPort = portAt(to);
    if (fromPort !== undefined) wire.sourcePort = fromPort;
    if (toPort !== undefined) wire.targetPort = toPort;
    const loop = from.far === to.far;
    // Take the old wires off the components that drew them; the drawing end of `from` keeps the joined wire in its place.
    for (const old of [outWire, inWire]) {
      if (old.linkOwns) continue;
      const owner = writable(old.owner);
      const index = owner.connections.indexOf(old.conn);
      if (index < 0) continue;
      if (old === from && !loop) owner.connections[index] = wire;
      else owner.connections.splice(index, 1);
    }
    if (from.linkOwns && !loop) writable(/** @type {Entry} */ (byId.get(from.far))).connections.push(wire);
    /** @type {Entry} */ (byId.get(pair.outId)).removed = true;
    /** @type {Entry} */ (byId.get(pair.inId)).removed = true;
    if (recordedEnds.has(pair.outId) || recordedEnds.has(pair.inId)) {
      droppedEnds.add(pair.outId);
      droppedEnds.add(pair.inId);
      // A later join may rewire this wire again, so mirror it once all joins are done.
      if (!loop) mirrors.push({ ownerId: from.far, record: wire });
    }
    joined.push(pair.linkId);
  }
  // Mirror each joined wire as its owner holds it now (a later join can have moved its far end).
  const live = mirrors
    .map(({ ownerId, record }) => {
      const owner = byId.get(ownerId);
      const conn = owner && !owner.removed ? (owner.comp?.connections || []).find(item => item === record) : null;
      return conn && typeof conn === 'object' ? { ownerId, record: { ...conn, from: ownerId, to: conn.target } } : null;
    })
    .filter(item => item !== null);
  return { entries, joined, issues, droppedEnds, mirrors: /** @type {{ ownerId: string, record: Record<string, any> }[]} */ (live) };
}

/**
 * @param {readonly any[]} records
 * @param {Set<string>} droppedEnds
 */
function keepRecords(records, droppedEnds) {
  return records.filter(record => !recordEnds(record).some(id => droppedEnds.has(id)));
}

/** Generated link ids start with a character no one can type into a link id field. */
const SUBSYSTEM_LINK = '\u0000subsystem';
/** Record endpoint fields and the port field that goes with each. */
const RECORD_PORTS = [['from', 'sourcePort'], ['source', 'sourcePort'], ['to', 'targetPort'], ['target', 'targetPort']];

/**
 * @param {string} blockId
 * @param {number} pin counted from 1
 */
const portHalfId = (blockId, pin) => `${blockId}\u0000pin${pin}`;

/** @param {StudyComponent} comp */
const nameOf = comp => text(comp.label ?? comp.name ?? comp.props?.name) || idOf(comp);

/**
 * Subsystem symbols as Out connectors, one for each port with exactly one pin, and those pins as In
 * connectors, ready for joinLinkPairs. `originals` maps each rewritten component back to the drawn one.
 *
 * @param {readonly (StudyComponent | null | undefined)[]} components
 * @param {string} [only] expand only this symbol and its pins
 */
function expandSubsystems(components, only = '') {
  /** @type {Map<string, StudyComponent>} */
  const blocks = new Map();
  for (const comp of components) {
    const id = idOf(comp);
    if (subsystemPart(comp) === 'block' && id && !blocks.has(id) && (!only || id === only)) blocks.set(id, /** @type {StudyComponent} */ (comp));
  }
  /** @type {SheetLinkJoinIssue[]} */
  const issues = [];
  /** @type {Map<string, StudyComponent[]>} pins by port half id */
  const pinsAt = new Map();
  for (const comp of components) {
    if (subsystemPart(comp) !== 'pin' || !comp || !idOf(comp)) continue;
    const blockId = text(comp.props?.subsystem_id ?? comp.subsystem_id);
    if (only && blockId !== only) continue;
    const pin = Number(comp.props?.pin ?? comp.pin);
    const block = blocks.get(blockId);
    const ports = Array.isArray(block?.ports) ? block.ports.length : 0;
    if (!block) {
      issues.push({ linkId: '', componentIds: [idOf(comp)], message: `Subsystem pin ${text(comp.props?.pin ?? comp.pin) || '(unnumbered)'} belongs to no subsystem symbol, so studies do not connect through it.` });
    } else if (!Number.isInteger(pin) || pin < 1 || pin > ports) {
      issues.push({ linkId: '', componentIds: [idOf(comp)], message: `Subsystem "${nameOf(block)}" has no port ${text(comp.props?.pin ?? comp.pin) || '(unnumbered)'} for this pin, so studies do not connect through it.` });
    } else {
      const half = portHalfId(blockId, pin);
      pinsAt.set(half, [...(pinsAt.get(half) || []), comp]);
    }
  }
  /** @type {Map<string, { blockId: string, port: number }>} port halves that have exactly one pin */
  const halves = new Map();
  /** @type {Map<string, string>} */
  const labels = new Map();
  for (const [half, pins] of pinsAt) {
    const [blockId, pinText] = half.split('\u0000pin');
    const block = /** @type {StudyComponent} */ (blocks.get(blockId));
    if (pins.length > 1) {
      issues.push({ linkId: '', componentIds: pins.map(idOf), message: `Subsystem "${nameOf(block)}" has ${pins.length} pins numbered ${pinText}, so studies do not connect through it. Number each pin once.` });
      continue;
    }
    halves.set(half, { blockId, port: Number(pinText) - 1 });
    labels.set(`${SUBSYSTEM_LINK}:${half}`, `Subsystem "${nameOf(block)}" pin ${pinText}`);
  }
  /** @param {unknown} port */
  const portNumber = port => (port === '' || port === null || port === undefined ? NaN : Number(port));
  /** @param {string} blockId @param {unknown} port the port on the symbol, counted from 0 */
  const halfAt = (blockId, port) => {
    const half = Number.isInteger(portNumber(port)) ? portHalfId(blockId, portNumber(port) + 1) : '';
    return halves.has(half) ? half : '';
  };
  /** @type {Set<string>} */
  const reported = new Set();
  /** A wire on a symbol port with no single pin inside is a dead end; say so once per port. */
  const checkPort = (/** @type {string} */ blockId, /** @type {unknown} */ port) => {
    const number = portNumber(port) + 1;
    const key = `${blockId}:${number}`;
    if (halfAt(blockId, port) || reported.has(key) || !Number.isInteger(number) || pinsAt.has(portHalfId(blockId, number))) return;
    reported.add(key);
    issues.push({ linkId: '', componentIds: [blockId], message: `Subsystem "${nameOf(/** @type {StudyComponent} */ (blocks.get(blockId)))}" has a wire on port ${number} but no pin ${number} inside, so studies do not connect through it.` });
  };
  /** @param {StudyConnection | string} conn */
  const retarget = conn => {
    if (!conn || typeof conn !== 'object' || !blocks.has(text(conn.target))) return conn;
    checkPort(text(conn.target), conn.targetPort);
    const half = halfAt(text(conn.target), conn.targetPort);
    return half ? { ...conn, target: half } : conn;
  };

  /** @type {Map<object, StudyComponent | null | undefined>} */
  const originals = new Map();
  /** @type {(StudyComponent | null | undefined)[]} */
  const out = [];
  for (const comp of components) {
    if (!comp || !idOf(comp)) {
      out.push(comp);
      continue;
    }
    const id = idOf(comp);
    const part = subsystemPart(comp);
    /** @type {StudyComponent} */
    let next = comp;
    if (part === 'block' && blocks.get(id) === comp) {
      // Each paired port's wires move to its Out connector; the rest stay on the symbol.
      /** @type {Map<string, (StudyConnection | string)[]>} */
      const moved = new Map();
      /** @type {(StudyConnection | string)[]} */
      const kept = [];
      for (const conn of comp.connections || []) {
        const port = typeof conn === 'object' ? conn?.sourcePort : undefined;
        if (typeof conn === 'object') checkPort(id, port);
        const half = halfAt(id, port);
        if (half) moved.set(half, [...(moved.get(half) || []), retarget(conn)]);
        else kept.push(retarget(conn));
      }
      for (const [half, port] of halves) {
        if (port.blockId !== id) continue;
        out.push({ id: half, type: 'sheet_link', subtype: 'link_source', props: { link_id: `${SUBSYSTEM_LINK}:${half}` }, connections: moved.get(half) || [] });
      }
      next = { ...comp, connections: kept };
    } else {
      const blockId = text(comp.props?.subsystem_id ?? comp.subsystem_id);
      const half = part === 'pin' ? portHalfId(blockId, Number(comp.props?.pin ?? comp.pin)) : '';
      const connections = (comp.connections || []).map(retarget);
      if (half && halves.has(half)) {
        next = { ...comp, type: 'sheet_link', subtype: 'link_target', props: { ...(comp.props || {}), link_id: `${SUBSYSTEM_LINK}:${half}` }, connections };
      } else if (connections.some((conn, index) => conn !== comp.connections?.[index])) {
        next = { ...comp, connections };
      }
    }
    if (next !== comp) originals.set(next, comp);
    out.push(next);
  }
  /** @param {readonly any[]} records sheet-level connection records, with symbol ports as their halves */
  const rewriteRecords = records => records.map(record => {
    if (!record || typeof record !== 'object') return record;
    let next = record;
    for (const [key, portKey] of RECORD_PORTS) {
      const end = record[key];
      const half = typeof end === 'string' && blocks.has(end) ? halfAt(end, record[portKey]) : '';
      if (half) next = { ...next, [key]: half };
    }
    return next;
  });
  return { components: out, blocks, halves, labels, issues, originals, rewriteRecords };
}

/**
 * Join matched off-page links and subsystem ports. Halves of a subsystem that did not join go back
 * on the symbol, unjoined pins are pins again, and a symbol with nothing left wired to it is removed.
 * `keep(records)` returns the sheet-level records to keep, with symbol ports named as drawn.
 *
 * @param {readonly (StudyComponent | null | undefined)[]} components
 * @param {readonly any[]} records
 * @param {string} [only] join only this subsystem symbol's ports, and nothing else
 */
function joinPairs(components, records, only = '') {
  if (!only && !components.some(comp => subsystemPart(comp) !== null)) {
    const result = joinLinkPairs(components, records);
    return { ...result, keep: (/** @type {readonly any[]} */ list) => keepRecords(list, result.droppedEnds) };
  }
  const expansion = expandSubsystems(components, only);
  const result = joinLinkPairs(expansion.components, expansion.rewriteRecords(records), expansion.labels, only ? new Set(expansion.labels.keys()) : null);
  const { entries } = result;
  /** @param {Entry} entry */
  const writable = entry => {
    if (!entry.copied) {
      entry.comp = { .../** @type {StudyComponent} */ (entry.comp), connections: [...(entry.comp?.connections || [])] };
      entry.copied = true;
    }
    return /** @type {StudyComponent & { connections: (StudyConnection | string)[] }} */ (entry.comp);
  };
  /** @type {Map<string, Entry>} */
  const symbols = new Map();
  for (const entry of entries) {
    const id = idOf(entry.comp);
    if (!entry.removed && subsystemPart(entry.comp) === 'block' && expansion.blocks.has(id)) symbols.set(id, entry);
  }
  /** @type {Map<string, string>} unjoined port half id -> symbol id */
  const back = new Map();
  for (const entry of entries) {
    const half = expansion.halves.get(idOf(entry.comp));
    if (!half || entry.removed) continue;
    entry.removed = true;
    back.set(idOf(entry.comp), half.blockId);
    const symbol = symbols.get(half.blockId);
    if (symbol && entry.comp?.connections?.length) writable(symbol).connections.push(...entry.comp.connections);
  }
  /** @param {StudyConnection | string} conn */
  const unhalve = conn => (conn && typeof conn === 'object' && back.has(text(conn.target)) ? { ...conn, target: back.get(text(conn.target)) } : conn);
  for (const entry of entries) {
    if (entry.removed || !entry.comp) continue;
    const connections = entry.comp.connections || [];
    if (back.size && connections.some(conn => back.has(targetOf(conn)))) writable(entry).connections = connections.map(unhalve);
    const original = expansion.originals.get(/** @type {object} */ (entry.original)) ?? entry.original;
    if (subsystemPart(original) === 'pin' && isSheetLink(entry.comp)) {
      entry.comp = { ...entry.comp, type: original?.type, subtype: original?.subtype, props: original?.props };
    }
    entry.original = original;
  }
  for (const [id, entry] of symbols) {
    if (entry.comp?.connections?.length) continue;
    if (!entries.some(other => !other.removed && (other.comp?.connections || []).some(conn => targetOf(conn) === id))) entry.removed = true;
  }
  /** @param {any} record */
  const unhalveRecord = record => {
    if (!record || typeof record !== 'object' || !back.size) return record;
    let next = record;
    for (const [key] of RECORD_PORTS) if (back.has(record[key])) next = { ...next, [key]: back.get(record[key]) };
    return next;
  };
  return {
    ...result,
    issues: [...expansion.issues, ...result.issues],
    keep: (/** @type {readonly any[]} */ list) => keepRecords(expansion.rewriteRecords(list), result.droppedEnds).map(unhalveRecord)
  };
}

/**
 * Join matched off-page link pairs in a flat component list for a study. `connections` are the
 * sheet-level connection records, if any. The same arrays come back when nothing is joined.
 *
 * @template {StudyComponent | null | undefined} T
 * @param {readonly T[]} components
 * @param {readonly any[]} [connections]
 * @returns {{ components: T[], connections: any[], joined: string[], issues: SheetLinkJoinIssue[] }}
 */
export function joinSheetLinks(components, connections = []) {
  const list = /** @type {T[]} */ (Array.isArray(components) ? components : []);
  const records = /** @type {any[]} */ (Array.isArray(connections) ? connections : []);
  if (!list.some(takesPart)) return { components: list, connections: records, joined: [], issues: [] };
  const { entries, joined, issues, droppedEnds, mirrors, keep } = joinPairs(list, records);
  if (!joined.length) return { components: list, connections: records, joined, issues };
  return {
    components: entries.filter(entry => !entry.removed).map(entry => /** @type {T} */ (entry.comp)),
    connections: droppedEnds.size ? [...keep(records), ...mirrors.map(mirror => mirror.record)] : records,
    joined,
    issues
  };
}

/**
 * Join one subsystem symbol's ports to its pins, as the studies do but for that symbol only: off-page
 * links and other subsystems are left as drawn. Ungroup uses it to put a subsystem's wires back
 * together in the drawing itself.
 *
 * @template {StudyComponent | null | undefined} T
 * @param {readonly T[]} components
 * @param {string} blockId
 * @returns {{ components: T[], issues: SheetLinkJoinIssue[] }}
 */
export function joinSubsystemPorts(components, blockId) {
  const list = /** @type {T[]} */ (Array.isArray(components) ? components : []);
  const { entries, issues } = joinPairs(list, [], text(blockId));
  return { components: entries.filter(entry => !entry.removed).map(entry => /** @type {T} */ (entry.comp)), issues };
}

/**
 * The one-line as a study should see it: every sheet kept, matched off-page link pairs joined across
 * them. Returns the same object when nothing is joined. Never save the result: it is a study input,
 * not the drawing.
 *
 * @template {{ sheets?: any }} O
 * @param {O} oneLine
 * @returns {O}
 */
export function joinOneLineSheetLinks(oneLine) {
  const sheets = oneLine?.sheets;
  if (!Array.isArray(sheets) || !sheets.length) return oneLine;
  // Legacy saves hold a bare component array instead of sheets.
  if (!Array.isArray(sheets[0]?.components)) {
    const joined = joinSheetLinks(sheets).components;
    return joined === sheets ? oneLine : { ...oneLine, sheets: joined };
  }
  /** @type {StudyComponent[]} */
  const flat = sheets.flatMap(sheet => (Array.isArray(sheet?.components) ? sheet.components : []));
  if (!flat.some(takesPart)) return oneLine;
  const records = sheets.flatMap(sheet => (Array.isArray(sheet?.connections) ? sheet.connections : []));
  const { entries, joined, droppedEnds, mirrors, keep } = joinPairs(flat, records);
  if (!joined.length) return oneLine;
  /** @type {Map<unknown, StudyComponent | null | undefined>} */
  const studied = new Map();
  for (const entry of entries) if (!entry.removed) studied.set(entry.original, entry.comp);
  /** @type {Map<string, number>} the sheet each component is drawn on */
  const sheetOf = new Map();
  sheets.forEach((sheet, index) => {
    for (const comp of Array.isArray(sheet?.components) ? sheet.components : []) if (!sheetOf.has(idOf(comp))) sheetOf.set(idOf(comp), index);
  });
  return {
    ...oneLine,
    sheets: sheets.map((sheet, index) => {
      if (!sheet || !Array.isArray(sheet.components)) return sheet;
      const next = { ...sheet, components: sheet.components.filter(comp => studied.has(comp)).map(comp => studied.get(comp)) };
      if (droppedEnds.size) {
        // The joined wire's record goes on the sheet of the component that holds the wire.
        const added = mirrors.filter(mirror => sheetOf.get(mirror.ownerId) === index).map(mirror => mirror.record);
        if (Array.isArray(sheet.connections) || added.length) next.connections = [...keep(sheet.connections || []), ...added];
      }
      return next;
    })
  };
}

/**
 * Off-page link problems that keep a study from connecting through a link, one row per connector and
 * shaped for the one-line validation panel.
 *
 * @param {readonly any[]} sheets
 * @returns {{ component: string, sheetIndex: number, message: string }[]}
 */
export function sheetLinkJoinIssues(sheets) {
  const list = Array.isArray(sheets) ? sheets : [];
  if (!Array.isArray(list[0]?.components)) return [];
  /** @type {Map<string, number>} */
  const sheetOf = new Map();
  list.forEach((sheet, sheetIndex) => {
    for (const comp of Array.isArray(sheet?.components) ? sheet.components : []) {
      if (takesPart(comp) && !sheetOf.has(idOf(comp))) sheetOf.set(idOf(comp), sheetIndex);
    }
  });
  if (!sheetOf.size) return [];
  const flat = list.flatMap(sheet => (Array.isArray(sheet?.components) ? sheet.components : []));
  const records = list.flatMap(sheet => (Array.isArray(sheet?.connections) ? sheet.connections : []));
  return joinPairs(flat, records).issues.flatMap(issue => issue.componentIds
    .filter(id => sheetOf.has(id))
    .map(id => ({ component: id, sheetIndex: /** @type {number} */ (sheetOf.get(id)), message: issue.message })));
}
