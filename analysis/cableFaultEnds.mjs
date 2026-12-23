// @ts-check
// The faults a cable has to survive in Equipment Evaluation: the current at each of its ends, with the
// time the cable's own protective device needs to clear it there.
//
// A cable drawn on the One-Line has a short-circuit result of its own, for a fault at its far end. A
// Cable Schedule row has none, so it is found on the drawing first, the way the studies find it: the
// drawn cable or the wire that stands for it, else the equipment its From and To tags name.
import { cableEndpoint, createCableScheduleResolver, isConductorSegment, parallelSets } from './drawnCableImpedance.mjs';
import { enteredValues, positiveNumber } from './equipmentRatings.mjs';
import { governingFault } from './governingFault.mjs';
import { joinSheetLinks } from './sheetLinkJoin.mjs';

export const PROTECTIVE_TYPES = new Set([
  'breaker',
  'fuse',
  'relay',
  'recloser',
  'disconnect',
  'switch',
  'contactor',
  'motor_starter',
  'motor_controller'
]);

/** @typedef {{ seconds: number | null, note: string }} Clearing */
/**
 * `sharedBy`: the sets that share the current. A fault beyond the cable is shared by all of its parallel
 * sets. A fault inside one set, just past the end it is fed from, is carried by that set alone.
 * @typedef {{ faultKA: number | null, seconds: number | null, note: string, sharedBy?: number }} CableEnd
 */
/**
 * `selfTimed`: the point is a protective device, so the time there is its own. That is the cable's
 * device at the end the cable is fed from, and another device at the far end.
 * @typedef {{ label: string, faultKA: number | null, clearing: Clearing, selfTimed: boolean }} FaultPoint
 */
/** @typedef {{ comp: any, port: number | null }} Terminal */

/** The largest of the three-phase, line-to-ground and double-line-to-ground currents, as the One-Line alerts use. @param {any} entry */
const faultKAOf = entry => governingFault(entry)?.kA ?? null;
/** @param {any} value @param {number} fallback */
const portOf = (value, fallback) => (Number.isInteger(Number(value)) && value !== null && value !== '' ? Number(value) : fallback);
/** @param {any} value */
const key = value => `${value ?? ''}`.trim().toLowerCase();
/** @param {any} comp */
const isProtective = comp => PROTECTIVE_TYPES.has(comp?.type) || PROTECTIVE_TYPES.has(comp?.subtype);
/** @param {any} comp */
const labelOf = comp => comp.props?.tag || comp.props?.name || comp.label || comp.id;
/** @param {number} kA */
const shown = kA => Number(kA.toFixed(2));

/**
 * @param {{ components?: any[] | null, cables?: any[] | null, shortCircuit: Record<string, any>, arcFlash: Record<string, any> }} input
 * @returns {{ drawn: (comp: any) => CableEnd[], scheduled: (cable: any) => CableEnd[] }}
 */
export function createCableFaultEnds({ components, cables, shortCircuit: sc, arcFlash }) {
  // Off-page links are joined as the studies join them.
  const list = joinSheetLinks((components ?? []).filter(comp => comp?.id)).components;
  const neighbours = neighboursOf(list);
  const hasStudy = Object.values(sc).some(entry => faultKAOf(entry) !== null);
  /** @type {ReturnType<typeof placeRows> | null} */
  let placed = null;
  /** @type {Map<string, any[]> | null} */
  let byName = null;
  /** @type {ReturnType<typeof createCableScheduleResolver> | null} */
  let resolver = null;

  /** Fault current and clearing time at one end. @param {Terminal} terminal @param {'from' | 'to'} [side] @returns {FaultPoint} */
  function faultPoint({ comp, port }, side = 'from') {
    const entry = sc[comp.id];
    const winding = Array.isArray(entry?.windings) ? windingAt(entry, port, side) : null;
    const arc = arcFlash[comp.id];
    const typed = arc?.calculationInputs?.clearingTimeSource === 'equipment-explicit';
    // Not used: a time typed on a bus, which is for an arc at the bus and may be a relay that does not
    // see the cable, and the time for a transformer's other side.
    const usable = (!typed || isProtective(comp)) && (!winding || arc?.transformerSide === winding.side);
    return {
      label: labelOf(comp),
      faultKA: faultKAOf(winding ?? entry),
      clearing: usable ? arcFlashClearing(arc) : { seconds: null, note: '' },
      selfTimed: isProtective(comp) && Boolean(comp.tccId || comp.props?.tccId || typed)
    };
  }

  /**
   * The faults a drawn cable has to survive.
   *
   * The study's result on the cable itself is a fault at its far end, limited by the cable's own
   * impedance. A fault just inside the end it is fed from draws the current of the point it is wired
   * to, and that current heats the first length of the cable. Both are checked, each with its own
   * clearing time, because the device can be slower at the lower current.
   * @param {any} comp
   * @returns {CableEnd[]}
   */
  function drawn(comp) {
    // The sets the short-circuit study uses for it: its Cable Schedule row's, else the symbol's.
    resolver ??= createCableScheduleResolver(cables ?? []);
    const sets = /** @type {any} */ (resolver.segment(comp).segment)?.parallelCount ?? parallelSets({ ...comp.props, ...comp.cable });
    const own = { faultKA: faultKAOf(sc[comp.id]), clearing: clearingFor(comp, arcFlash[comp.id]) };
    const entered = enteredValues(comp, ['clearing_time']).at(-1) ?? null;
    const wired = neighbours.get(comp.id) ?? [];
    const namedId = comp.props?.from_id ?? comp.props?.source_bus;
    const points = wired.map(terminal => faultPoint(terminal));
    if (namedId && !wired.some(item => item.comp.id === namedId)) points.push(faultPoint({ comp: { id: namedId }, port: null }));

    // A point with no more current than the cable's far end is the far end, which is already checked.
    const feeding = points.filter(point => point.faultKA !== null && point.faultKA > (own.faultKA ?? 0));
    /** @type {CableEnd[]} */
    const ends = own.faultKA === null ? [] : [{ faultKA: own.faultKA, seconds: own.clearing.seconds, note: [sharedNote(sets), own.clearing.note].filter(Boolean).join(' '), sharedBy: sets }];
    for (const point of feeding) {
      // Without a time at the fed end, the time at the far end stands in: a device is no slower at more current.
      const seconds = entered ?? point.clearing.seconds ?? own.clearing.seconds;
      ends.push({
        faultKA: point.faultKA,
        seconds,
        note: [
          own.faultKA === null ? '' : `Fault at the end wired to ${point.label}; the far end sees ${shown(own.faultKA)} kA.`,
          insideNote(sets),
          seconds === null ? (point.clearing.note || own.clearing.note) : ''
        ].filter(Boolean).join(' ')
      });
    }
    // With no larger current where it is fed, a fault inside one of the sets still draws this current through that set.
    if (sets > 1 && own.faultKA !== null && !feeding.length) ends.push({ faultKA: own.faultKA, seconds: own.clearing.seconds, note: insideNote(sets) });
    const unsolved = points.filter(point => point.faultKA === null);
    if (own.faultKA !== null && !feeding.length && unsolved.length) {
      ends.push({ faultKA: null, seconds: own.clearing.seconds, note: `No fault current at ${unsolved.map(point => point.label).join(' or ')}, so the end the cable is fed from could not be checked.` });
    }
    return ends.length ? ends : [{ faultKA: null, seconds: own.clearing.seconds, note: own.clearing.note }];
  }

  /**
   * The faults a Cable Schedule row has to survive.
   * @param {any} cable
   * @returns {CableEnd[]}
   */
  function scheduled(cable) {
    if (!hasStudy) return [{ faultKA: null, seconds: null, note: '' }];
    const entered = enteredValues(cable, ['clearing_time']).at(-1) ?? null;
    placed ??= placeRows(list, cables ?? []);
    const places = placed.get(cable);
    if (places) {
      return places.flatMap(place => ('segment' in place
        ? drawn(place.segment)
        : endsBetween(faultPoint(place.from, 'from'), faultPoint(place.to, 'to'), entered, '', parallelSets(cable))));
    }

    const from = endOfRow(cable, 'from');
    if (!from.terminal) return [{ faultKA: null, seconds: entered, note: `${from.problem} The fault current and the clearing time of this cable's own device are not known.` }];
    const to = endOfRow(cable, 'to');
    const route = to.terminal ? feederRoute(from.terminal, to.terminal) : null;
    return endsBetween(
      faultPoint(route?.device ?? { ...from.terminal, port: route?.fromPort ?? null }, 'from'),
      to.terminal ? faultPoint({ ...to.terminal, port: route?.toPort ?? null }, 'to') : null,
      entered,
      to.problem,
      parallelSets(cable)
    );
  }

  /** The component a row's From or To names. @param {any} cable @param {'from' | 'to'} side @returns {{ terminal: Terminal | null, problem: string }} */
  function endOfRow(cable, side) {
    const id = side === 'from' ? cable.from_id ?? cable.source_bus : cable.to_id;
    if (id && sc[id]) return { terminal: { comp: list.find(comp => comp.id === id) ?? { id }, port: null }, problem: '' };
    byName ??= indexByName(list);
    const tag = cableEndpoint(cable, side);
    const title = side === 'from' ? 'From' : 'To';
    if (!tag) return { terminal: null, problem: `This cable has no ${title} tag.` };
    const found = byName.get(key(tag)) ?? byName.get(key(side === 'from' ? cable.sourceEquipmentId : cable.targetEquipmentId)) ?? [];
    if (found.length === 1) return { terminal: { comp: found[0], port: null }, problem: '' };
    return { terminal: null, problem: found.length ? `${tag} is on the One-Line more than once.` : `${tag} is not on the One-Line.` };
  }

  /**
   * How the drawing gets from one component to another: the last protective device before the current
   * drops, which is the cable's own, and the ports at the two ends.
   * @param {Terminal} from
   * @param {Terminal} to
   */
  function feederRoute(from, to) {
    // Searched from the far end, through devices in line only: a cable does not run through a board or a transformer.
    const inLine = (/** @type {any} */ comp) => comp.type !== 'transformer' && (neighbours.get(comp.id) ?? []).length <= 2;
    /** @type {Map<string, any>} */
    const next = new Map([[to.comp.id, null]]);
    const queue = [to.comp];
    while (queue.length && !next.has(from.comp.id)) {
      const comp = queue.shift();
      for (const { comp: other } of neighbours.get(comp.id) ?? []) {
        if (next.has(other.id)) continue;
        next.set(other.id, comp);
        if (inLine(other)) queue.push(other);
      }
    }
    if (!next.get(from.comp.id)) return null;
    const path = [from.comp];
    for (let comp = next.get(from.comp.id); comp; comp = next.get(comp.id)) path.push(comp);
    const portAt = (/** @type {any} */ comp, /** @type {any} */ seenFrom) => (neighbours.get(seenFrom.id) ?? []).find(item => item.comp === comp)?.port ?? null;
    const startKA = faultKAOf(sc[from.comp.id]);
    let device = isProtective(from.comp) ? from.comp : null;
    for (const comp of path.slice(1, -1)) {
      const kA = faultKAOf(sc[comp.id]);
      if (isConductorSegment(comp) || comp.type === 'transformer' || startKA === null || kA === null || Math.abs(kA - startKA) > 0.005 * startKA) break;
      if (isProtective(comp)) device = comp;
    }
    return {
      device: device && device !== from.comp ? { comp: device, port: null } : null,
      fromPort: portAt(from.comp, path[1]),
      toPort: portAt(to.comp, /** @type {any} */ (path.at(-2)))
    };
  }

  return { drawn, scheduled };
}

/** Which fault of a cable in parallel sets is checked. @param {number} sets */
const insideNote = sets => (sets > 1 ? `The fault is inside one of the ${sets} sets, which carries the whole current.` : '');
/** @param {number} sets */
const sharedNote = sets => (sets > 1 ? `The fault is beyond the cable, so its ${sets} sets share the current.` : '');

/**
 * The two ends of a cable that has no result of its own.
 * @param {FaultPoint} from
 * @param {FaultPoint | null} to
 * @param {number | null} entered clearing time entered on the cable
 * @param {string} [missing] why there is no far point
 * @param {number} [sets] sets in parallel
 * @returns {CableEnd[]}
 */
function endsBetween(from, to, entered, missing = '', sets = 1) {
  const reversed = to !== null && to.faultKA !== null && from.faultKA !== null && to.faultKA > from.faultKA;
  const near = reversed ? to : from;
  const far = reversed ? from : to;
  const farSeconds = far && !far.selfTimed ? far.clearing.seconds : null;
  if (near.faultKA === null) {
    return [{ faultKA: null, seconds: entered ?? near.clearing.seconds, note: `No fault current at ${near.label}, so the end the cable is fed from could not be checked.` }];
  }
  const seconds = entered ?? near.clearing.seconds ?? farSeconds;
  const nearEnd = { faultKA: near.faultKA, seconds, note: '' };
  const notes = [`Fault at ${near.label}, where the cable is fed.`, insideNote(sets)];
  if (seconds === null) notes.push(near.clearing.note || (far && !far.selfTimed && far.clearing.note) || 'No clearing time there: run Arc Flash with the cable\'s device linked to a curve.');
  /** @type {CableEnd[]} */
  const ends = [nearEnd];
  if (!far) notes.push(`The far end was not checked: ${missing || 'its equipment is not on the One-Line.'}`);
  else if (far.faultKA === null) notes.push(`The far end was not checked: there is no fault current at ${far.label}.`);
  else if (far.faultKA < near.faultKA) {
    const time = entered ?? farSeconds;
    if (time !== null || (!far.selfTimed && far.clearing.note)) {
      ends.push({ faultKA: far.faultKA, seconds: time, sharedBy: sets, note: [`Fault at ${far.label}, the far end.`, sharedNote(sets), time === null ? far.clearing.note : ''].filter(Boolean).join(' ') });
    } else {
      notes.push(`The far end was not checked: Arc Flash has no time for the cable's own device at ${far.label} (${shown(far.faultKA)} kA).`);
    }
  }
  nearEnd.note = notes.filter(Boolean).join(' ');
  return ends;
}

/**
 * The winding a cable is on: the one its wire lands on, else the secondary for a cable that starts at
 * the transformer and the primary for one that ends there.
 * @param {any} entry
 * @param {number | null} port
 * @param {'from' | 'to'} side
 */
function windingAt(entry, port, side) {
  const { windings, reportedSide } = entry;
  if (port !== null) return windings.find((/** @type {any} */ item) => item.port === port) ?? {};
  const others = windings.filter((/** @type {any} */ item) => item.side !== reportedSide);
  return (side === 'from' ? windings.find((/** @type {any} */ item) => item.side === reportedSide) : others.length === 1 ? others[0] : null) ?? {};
}

/**
 * Where each schedule row is drawn: the cable symbols and the wires that stand for it.
 * @param {any[]} list
 * @param {any[]} cables
 */
function placeRows(list, cables) {
  const resolver = createCableScheduleResolver(cables);
  const byId = new Map(list.map(comp => [comp.id, comp]));
  /** @type {Map<any, ({ segment: any } | { from: Terminal, to: Terminal })[]>} */
  const placed = new Map();
  const add = (/** @type {any} */ row, /** @type {{ segment: any } | { from: Terminal, to: Terminal }} */ place) => {
    if (row) placed.set(row, [...(placed.get(row) ?? []), place]);
  };
  list.filter(comp => comp.type === 'cable').forEach(comp => add(resolver.rowOfSegment(comp), { segment: comp }));
  const symbols = new Set(placed.keys());
  for (const comp of list) {
    for (const connection of (Array.isArray(comp.connections) ? comp.connections : [])) {
      const target = byId.get(connection?.target);
      const row = target && target !== comp ? resolver.rowOfConnection(connection, comp, target) : null;
      // The wire beside a cable symbol can carry a copy of its data.
      if (!row || symbols.has(row)) continue;
      add(row, { from: { comp, port: portOf(connection.sourcePort, 1) }, to: { comp: target, port: portOf(connection.targetPort, 0) } });
    }
  }
  return placed;
}

/** Components by every name the schedules can know them by. @param {any[]} list */
function indexByName(list) {
  /** @type {Map<string, any[]>} */
  const index = new Map();
  for (const comp of list) {
    if (comp.type === 'cable') continue;
    const links = comp.scheduleLinks ?? {};
    const names = [comp.id, comp.tag, comp.ref, comp.label, comp.name, comp.equipmentRef, comp.loadRef, comp.panelRef,
      comp.props?.tag, comp.props?.name, links.ref, links.label, links.equipmentRef, links.loadRef, links.panelRef];
    for (const name of new Set(names.map(key).filter(Boolean))) index.set(name, [...(index.get(name) ?? []), comp]);
  }
  return index;
}

/**
 * What each component is wired to, and the port of the neighbour the wire lands on (a transformer has
 * one fault current per winding).
 * @param {any[]} list
 * @returns {Map<string, { comp: any, port: number }[]>}
 */
function neighboursOf(list) {
  const byId = new Map(list.map(comp => [comp.id, comp]));
  const map = new Map(list.map(comp => [comp.id, /** @type {{ comp: any, port: number }[]} */ ([])]));
  for (const comp of list) {
    for (const connection of (Array.isArray(comp.connections) ? comp.connections : [])) {
      const target = byId.get(connection?.target);
      if (!target || target === comp) continue;
      map.get(comp.id)?.push({ comp: target, port: portOf(connection.targetPort, 0) });
      map.get(target.id)?.push({ comp, port: portOf(connection.sourcePort, 1) });
    }
  }
  return map;
}

/**
 * Clearing time from an arc-flash result. The study saves `clearingTime`; `clearingTimeSeconds` is
 * the older name. A time the study only assumed because no device was linked is not evidence of how
 * long the equipment carries the fault, so it is reported as missing.
 * @param {any} entry
 * @returns {Clearing}
 */
function arcFlashClearing(entry) {
  // When the arc duration was held to a maximum, the fault current still flows until the device clears.
  const seconds = positiveNumber(entry?.calculationInputs?.deviceClearingTimeSeconds)
    ?? positiveNumber(entry?.clearingTimeSeconds)
    ?? positiveNumber(entry?.clearingTime)
    ?? positiveNumber(entry?.calculationInputs?.clearingTimeSeconds);
  if (seconds === null) return { seconds: null, note: '' };
  if (/assumption$|^unavailable$/.test(String(entry?.calculationInputs?.clearingTimeSource ?? ''))) {
    return { seconds: null, note: `Arc flash assumed ${seconds} s because the clearing device or its curve is missing. Link a device or enter a clearing time.` };
  }
  return { seconds, note: '' };
}

/**
 * Clearing time for a component: arc flash first, then the time entered on it.
 * @param {any} comp
 * @param {any} afEntry
 * @returns {Clearing}
 */
export function clearingFor(comp, afEntry) {
  const studied = arcFlashClearing(afEntry);
  if (studied.seconds !== null) return studied;
  const entered = enteredValues(comp, ['clearing_time']);
  return entered.length ? { seconds: entered[entered.length - 1], note: '' } : studied;
}
