// @ts-check
// Load flow works on buses with one branch between two of them. A drawing also has devices wired straight to
// each other (breaker, transformer, breaker), cables that end at a load or a source, and cables set on a wire.
//
// This step rewrites those parts of the drawing before the branches are read. Every point between two devices
// that have an impedance becomes an internal node, which is a bus with `internalNode` set. A device with no
// impedance (a closed breaker, a starter, a meter) joins what is wired to it into one point, so it adds no
// node and no near-zero branch. Two drawn buses are never joined: the device between them stays a branch.
//
// Parts the model already reads right are left alone: a load, a source or a meter wired to a bus with no
// cable, and one device between two buses.

/**
 * @typedef {{ r: number, x: number }} Ohms
 * @typedef {{ id: string, type?: string, subtype?: string, connections?: any[], [key: string]: any }} Component
 * @typedef {{ a: string, b: string, portA: number | null, portB: number | null, conn: any, ohms: Ohms | null }} Wire
 * @typedef {{ key: string, side: number }} Side
 * @typedef {{ comp: Component | null, wire: Wire | null, ohms: Ohms | null, transformer: boolean, inferred: boolean, sides: Side[], ends: Side[] }} Element
 * @typedef {{
 *   seriesOhms: (comp: Component) => Ohms | null,
 *   wireOhms: (conn: any, upstream: Component, downstream: Component) => Ohms | null,
 *   isTransformer: (comp: Component) => boolean,
 *   windingKV: (comp: Component, side: number) => number | null,
 *   ownKV: (comp: Component) => number | null,
 *   isSource: (comp: Component) => boolean,
 *   hasDuty: (comp: Component) => boolean,
 *   describe: (comp: Component) => string
 * }} Readers
 */

const ZERO_OHMS = 1e-9;
/** Voltages within this ratio are one voltage level (a 460 V motor on a 480 V bus). */
const SAME_LEVEL = 1.25;
const DEFAULT_KV = 0.48;

/** @param {Ohms | null | undefined} ohms */
const hasOhms = ohms => Boolean(ohms) && (Math.abs(ohms?.r || 0) >= ZERO_OHMS || Math.abs(ohms?.x || 0) >= ZERO_OHMS);
/** @param {number} a @param {number} b */
const mismatch = (a, b) => Math.max(a / b, b / a);
/** @param {unknown} value */
const portIndex = value => (value === null || value === undefined || value === '' || !Number.isInteger(Number(value)) ? null : Number(value));
/** @param {any} endpoint */
const endpointId = endpoint => (typeof endpoint === 'string' ? endpoint : endpoint?.component || endpoint?.componentId || endpoint?.id || '');

/** Union-find over strings. */
function createGroups() {
  /** @type {Map<string, string>} */
  const parent = new Map();
  /** @param {string} key @returns {string} */
  const find = key => {
    let root = key;
    while (parent.has(root) && parent.get(root) !== root) root = /** @type {string} */ (parent.get(root));
    if (root !== key) parent.set(key, root);
    return root;
  };
  /** @param {string} keep @param {string} other */
  const join = (keep, other) => { parent.set(find(other), find(keep)); };
  return { find, join };
}

/**
 * Every wire once. A drawing can hold a wire at both of its ends, and a sheet can list its wires again.
 * @param {Component[]} components @param {any[]} links @param {Map<string, Component>} byId
 */
function collectWires(components, links, byId) {
  /** @type {Wire[]} */
  const wires = [];
  /** @type {Map<string, Wire[]>} */
  const byPair = new Map();
  /** @param {string} a @param {string} b */
  const pairKey = (a, b) => JSON.stringify(a < b ? [a, b] : [b, a]);
  /** @param {Wire} wire @param {boolean} fallback */
  const add = (wire, fallback) => {
    if (!wire.a || !wire.b || wire.a === wire.b || !byId.has(wire.a) || !byId.has(wire.b)) return;
    const key = pairKey(wire.a, wire.b);
    const known = byPair.get(key) || [];
    if (known.length && fallback) return;
    const reverse = known.find(other => other.a === wire.b);
    if (reverse) {
      reverse.portA ??= wire.portB;
      reverse.portB ??= wire.portA;
      return;
    }
    if (known.some(other => other.portA === wire.portA && other.portB === wire.portB)) return;
    byPair.set(key, [...known, wire]);
    wires.push(wire);
  };
  components.forEach(comp => (Array.isArray(comp.connections) ? comp.connections : []).forEach(conn => add({
    a: comp.id,
    b: typeof conn === 'string' ? conn : conn?.target,
    portA: portIndex(conn?.sourcePort),
    portB: portIndex(conn?.targetPort),
    conn: typeof conn === 'string' ? { target: conn } : conn,
    ohms: null
  }, false)));
  links.forEach(link => add({ a: endpointId(link?.from), b: endpointId(link?.to || link?.target), portA: null, portB: null, conn: link, ohms: null }, true));
  return wires;
}

/**
 * Which side of a two-ended device each of its wires is on. The ports say so. Where a drawing leaves them out,
 * or puts every wire on one port, a wire drawn into the device is on side 0 and one drawn out of it on side 1.
 * @param {string} id @param {Wire[]} wires @param {number} count sides the device has
 */
function assignSides(id, wires, count) {
  const ports = wires.map(wire => {
    const port = wire.a === id ? wire.portA : wire.portB;
    return port !== null && port >= 0 && port < count ? port : null;
  });
  const known = [...new Set(ports.filter(port => port !== null))];
  if (known.length > 1 && !ports.includes(null)) return { sides: /** @type {number[]} */ (ports), inferred: false };
  if (known.length === 1 && ports.includes(null)) {
    return { sides: ports.map(port => port ?? (known[0] === 0 ? 1 : 0)), inferred: false };
  }
  const outgoing = wires.map(wire => (wire.a === id ? 1 : 0));
  const split = new Set(outgoing).size > 1;
  return {
    sides: known.length > 1 ? ports.map((port, index) => port ?? outgoing[index]) : outgoing.map((side, index) => (split ? side : Number(index > 0))),
    inferred: true
  };
}

/**
 * Give every point of a drawing that load flow has to solve a node of its own.
 *
 * @param {{ components: Component[], links: any[], busIds: Set<string>, standIns: boolean, read: Readers }} input
 *   `standIns` is true when the drawing has no bus, so that devices stand in for the buses
 * @returns {{ components: Component[], links: any[] }}
 */
export function joinSeriesPaths({ components, links, busIds, standIns, read }) {
  const byId = new Map(components.filter(comp => comp?.id).map(comp => [comp.id, comp]));
  const wires = collectWires(components.filter(comp => comp?.id), links, byId);
  /** @type {Map<string, Wire[]>} */
  const wiresOf = new Map();
  wires.forEach(wire => [wire.a, wire.b].forEach(id => {
    const own = wiresOf.get(id);
    if (own) own.push(wire);
    else wiresOf.set(id, [wire]);
  }));
  /** @param {Wire} wire @param {string} id */
  const farEnd = (wire, id) => (wire.a === id ? wire.b : wire.a);

  // 1. Find the parts between the buses, and keep those the model cannot read as they are.
  const parts = createGroups();
  wires.forEach(wire => { if (!busIds.has(wire.a) && !busIds.has(wire.b)) parts.join(wire.a, wire.b); });
  /** @type {Map<string, string[]>} */
  const membersOf = new Map();
  byId.forEach((_comp, id) => {
    if (busIds.has(id)) return;
    const root = parts.find(id);
    const members = membersOf.get(root);
    if (members) members.push(id);
    else membersOf.set(root, [id]);
  });
  /** @type {Set<string>} */
  const rewritten = new Set();
  /** @type {Map<string, Element>} */
  const elementById = new Map();
  /** @type {Wire[]} */
  const partWires = [];
  membersOf.forEach(members => {
    const comps = members.map(id => /** @type {Component} */ (byId.get(id)));
    const own = [...new Set(members.flatMap(id => wiresOf.get(id) || []))];
    const buses = new Set(own.flatMap(wire => [wire.a, wire.b]).filter(id => busIds.has(id)));
    if (!buses.size && !comps.some(read.isSource)) return;
    // Meters, relays and other loose ends carry nothing. Without them, one device between buses is a plain branch.
    // Stand-ins have no reliable voltage of their own, so there every device is followed to carry the level across.
    const carrying = members.filter((id, index) => (wiresOf.get(id) || []).length > 1 || read.hasDuty(comps[index]));
    const busNeighbors = carrying.length === 1
      ? new Set((wiresOf.get(carrying[0]) || []).map(wire => farEnd(wire, carrying[0])).filter(id => busIds.has(id)))
      : new Set();
    if ((busNeighbors.size > 1 && !standIns) || !carrying.length) return;
    own.forEach(wire => {
      wire.ohms = read.wireOhms(wire.conn, /** @type {Component} */ (byId.get(wire.a)), /** @type {Component} */ (byId.get(wire.b)));
    });
    /** @type {Element[]} */
    const elements = [];
    comps.forEach(comp => {
      const compWires = wiresOf.get(comp.id) || [];
      if (compWires.length < 2) return;
      const transformer = read.isTransformer(comp);
      const ohms = transformer ? null : read.seriesOhms(comp);
      if (!transformer && !hasOhms(ohms)) return;
      const { sides, inferred } = assignSides(comp.id, compWires, `${comp.subtype || ''}`.includes('three_winding') ? 3 : 2);
      const used = [...new Set(sides)].sort((a, b) => a - b).map(side => ({ side, key: `${comp.id}\n${side}` }));
      elements.push({ comp, wire: null, ohms, transformer, inferred, sides: used, ends: used });
      compWires.forEach((wire, index) => {
        if (wire.a === comp.id) wire.portA = sides[index];
        else wire.portB = sides[index];
      });
    });
    if (buses.size < 2 && !elements.length && !own.some(wire => hasOhms(wire.ohms))) return;
    members.forEach(id => rewritten.add(id));
    elements.forEach(element => elementById.set(/** @type {Component} */ (element.comp).id, element));
    partWires.push(...own);
  });
  if (!rewritten.size && !standIns) return { components, links };

  // 2. Join everything with no impedance between it into one point.
  /** @param {Wire} wire @param {'a' | 'b'} end */
  const endKey = (wire, end) => {
    const id = wire[end];
    return elementById.has(id) ? `${id}\n${end === 'a' ? wire.portA : wire.portB}` : id;
  };
  const points = createGroups();
  /** @type {Map<string, string>} */
  const busAt = new Map([...busIds].map(id => [id, id]));
  /** @type {Map<string, Set<string>>} */
  const tiedBuses = new Map();
  /** @type {Element[]} */
  const elements = [...elementById.values()];
  partWires.forEach(wire => {
    const keys = [endKey(wire, 'a'), endKey(wire, 'b')];
    if (hasOhms(wire.ohms)) {
      const ends = keys.map((key, side) => ({ key, side }));
      elements.push({ comp: null, wire, ohms: wire.ohms, transformer: false, inferred: false, sides: ends, ends });
      return;
    }
    const [rootA, rootB] = keys.map(points.find);
    if (rootA === rootB) return;
    const [busA, busB] = [busAt.get(rootA), busAt.get(rootB)];
    if (busA && busB) {
      const device = busIds.has(wire.a) ? wire.b : wire.a;
      const tied = tiedBuses.get(device) || new Set();
      tiedBuses.set(device, tied.add(busA).add(busB));
      return;
    }
    points.join(busA ? rootA : rootB, busA ? rootB : rootA);
  });
  /** @param {Side} side */
  const pointOf = side => points.find(side.key);

  // 3. Leave out what leads nowhere: nothing flows in it, and its far end has the voltage of its near end.
  /** @type {Map<string, Component[]>} */
  const dutyAt = new Map();
  rewritten.forEach(id => {
    const comp = /** @type {Component} */ (byId.get(id));
    if (!read.hasDuty(comp)) return;
    const element = elementById.get(id);
    const point = element ? pointOf(element.sides[0]) : points.find(id);
    dutyAt.set(point, [...(dutyAt.get(point) || []), comp]);
  });
  /** @type {Map<string, Set<Element>>} */
  let elementsAt = new Map();
  for (let pruned = true; pruned;) {
    pruned = false;
    elementsAt = new Map();
    elements.forEach(element => element.sides.forEach(side => {
      const point = pointOf(side);
      elementsAt.set(point, (elementsAt.get(point) || new Set()).add(element));
    }));
    elementsAt.forEach((at, point) => {
      if (at.size > 1 || busAt.has(point) || dutyAt.has(point)) return;
      const [element] = at;
      element.sides = element.sides.filter(side => pointOf(side) !== point);
      pruned = true;
    });
    elements.filter(element => new Set(element.sides.map(pointOf)).size < 2).forEach(element => {
      if (element.sides.length) pruned = true;
      element.sides = [];
    });
  }
  const live = new Set(elements.filter(element => element.sides.length > 1));

  // 4. Carry the voltage level from the buses, or from the sources where there is none, to every point.
  /** @type {Map<string, number>} */
  const kvAt = new Map();
  /** @type {Map<string, string[]>} */
  const sameLevel = new Map();
  /** @param {string} a @param {string} b */
  const linkLevel = (a, b) => {
    sameLevel.set(a, [...(sameLevel.get(a) || []), b]);
    sameLevel.set(b, [...(sameLevel.get(b) || []), a]);
  };
  wires.filter(wire => busIds.has(wire.a) && busIds.has(wire.b)).forEach(wire => linkLevel(wire.a, wire.b));
  tiedBuses.forEach(tied => [...tied].slice(1).forEach(bus => linkLevel([...tied][0], bus)));
  /** Give each point its own voltage, then carry them outward. @param {{ point: string, comp: Component }[]} seeds */
  const spread = seeds => {
    /** @type {string[]} */
    const queue = [];
    /** @param {string} point @param {number | null} kv */
    const reach = (point, kv) => {
      if (!kv || kvAt.has(point)) return;
      kvAt.set(point, kv);
      queue.push(point);
    };
    seeds.forEach(({ point, comp }) => reach(point, read.ownKV(comp)));
    for (let head = 0; head < queue.length; head += 1) {
      const point = queue[head];
      const kv = /** @type {number} */ (kvAt.get(point));
      (sameLevel.get(point) || []).forEach(next => reach(next, kv));
      (elementsAt.get(point) || new Set()).forEach(element => {
        const near = element.sides.find(side => pointOf(side) === point);
        element.sides.filter(side => side !== near && pointOf(side) !== point).forEach(side => {
          reach(pointOf(side), element.transformer && near ? farWindingKV(element, near.side, side.side, kv) : kv);
        });
      });
    }
  };
  /** @param {Element} element @param {number} near @param {number} far @param {number} kv */
  const farWindingKV = (element, near, far, kv) => {
    const comp = /** @type {Component} */ (element.comp);
    const [nearKV, farKV] = [read.windingKV(comp, near), read.windingKV(comp, far)];
    // A two-winding unit fed from the side its ports do not say: the winding away from the feed is the other one.
    if (nearKV && farKV && element.sides.length === 2 && mismatch(kv, farKV) < mismatch(kv, nearKV)) {
      if (element.inferred) {
        element.sides.forEach(side => { side.side = side.side === near ? far : near; });
        element.inferred = false;
      }
      return nearKV;
    }
    return farKV || kv;
  };
  const buses = [...busIds].map(id => ({ point: id, comp: /** @type {Component} */ (byId.get(id)) }));
  const duties = [...dutyAt].flatMap(([point, comps]) => comps.map(comp => ({ point, comp })));
  if (standIns) spread(buses.filter(({ comp }) => read.isSource(comp)));
  spread(buses);
  spread(duties.filter(({ comp }) => read.isSource(comp)));
  spread(duties);

  // 5. Put the nodes on the drawing and wire every device to the one it is on.
  /** @param {Element} element */
  const nameOf = element => (element.comp ? read.describe(element.comp) : wireName(element.wire));
  /** @param {Wire | null} wire */
  const wireName = wire => {
    const conn = wire?.conn || {};
    return `${conn.cable?.tag || conn.cableRef || conn.cable_tag || conn.cableTag || `${wire?.a} to ${wire?.b}`}`;
  };
  const usedIds = new Set(byId.keys());
  /** @param {string} wanted */
  const uniqueId = wanted => {
    let id = wanted;
    for (let copy = 2; usedIds.has(id); copy += 1) id = `${wanted} (${copy})`;
    usedIds.add(id);
    return id;
  };
  /** @type {Component[]} */
  const added = [];
  /** @type {Map<string, string>} */
  const nodeIds = new Map();
  /** @param {string} point */
  const nodeAt = point => {
    const bus = busAt.get(point);
    if (bus) return bus;
    if (nodeIds.has(point)) return nodeIds.get(point);
    const at = [...(elementsAt.get(point) || [])].filter(element => live.has(element));
    if (!at.length) return null;
    const served = dutyAt.get(point) || [];
    // A drive or a disconnect between two cables is drawn there, so the place has its name.
    const drawnHere = served.length ? [] : [...rewritten].filter(id => !elementById.has(id) && points.find(id) === point).map(id => read.describe(/** @type {Component} */ (byId.get(id))));
    const label = drawnHere.length ? drawnHere.slice(0, 2).join(' and ') : served.length ? `${served.map(read.describe).join(', ')} terminals` : `${at.slice(0, 2).map(nameOf).join(' to ')} connection`;
    const id = uniqueId(served.length ? `${served[0].id}~terminals` : `${at.slice(0, 2).map(element => element.comp?.id || wireName(element.wire)).join('~')}~node`);
    nodeIds.set(point, id);
    added.push({
      id, type: 'bus', subtype: 'Bus', label, baseKV: kvAt.get(point) || DEFAULT_KV, internalNode: true,
      ...(served.length ? { terminalOf: served.map(comp => comp.id) } : {}), connections: []
    });
    return id;
  };
  /** @param {(string | null | undefined)[]} targets */
  const wiredTo = targets => [...new Set(targets)].filter(Boolean).map((target, index) => ({ target, sourcePort: index }));

  const result = components.map(comp => {
    if (!comp?.id) return comp;
    if (busIds.has(comp.id)) {
      const connections = (comp.connections || []).filter(conn => !rewritten.has(typeof conn === 'string' ? conn : conn?.target));
      const own = standIns ? read.ownKV(comp) : null;
      const carried = standIns ? kvAt.get(comp.id) : null;
      return { ...comp, connections, ...(carried && !(own && mismatch(own, carried) > SAME_LEVEL) ? { baseKV: carried } : {}) };
    }
    if (!rewritten.has(comp.id)) return comp;
    const element = elementById.get(comp.id);
    if (element && live.has(element)) {
      return {
        ...comp,
        ...(element.ohms ? { seriesOhms: element.ohms } : {}),
        connections: element.sides.map(side => ({ target: nodeAt(pointOf(side)), sourcePort: side.side }))
      };
    }
    const tied = tiedBuses.get(comp.id);
    return { ...comp, seriesOhms: { r: 0, x: 0 }, connections: wiredTo(tied ? [...tied] : [element ? element.ends.map(end => nodeAt(pointOf(end))).find(Boolean) : nodeAt(points.find(comp.id))]) };
  });
  live.forEach(element => {
    if (!element.wire) return;
    const { conn } = element.wire;
    const label = wireName(element.wire);
    added.push({
      id: uniqueId(label), type: 'cable', subtype: 'cable', label, seriesOhms: element.ohms,
      rating: conn.rating ?? conn.cable?.ampacityA ?? conn.cable?.ampacity, phases: conn.phases,
      connections: element.sides.map(side => ({ target: nodeAt(pointOf(side)), sourcePort: side.side }))
    });
  });
  return {
    components: [...result, ...added],
    links: links.filter(link => !rewritten.has(endpointId(link?.from)) && !rewritten.has(endpointId(link?.to || link?.target)))
  };
}
