// @ts-check
// Nodal (Zbus) positive-sequence network for the short-circuit study.
//
// The radial solver adds up impedance along one parent chain, so a loop, a closed tie or a second
// source is either ignored or depends on the order the components were drawn. This module builds the
// whole network instead: every component is a node, every connection a branch, every source a
// Thevenin shunt to ground, and every open switching device is removed. Z_kk of the inverted
// admittance matrix is the Thevenin impedance seen at node k, and Z_sk / (z_s Z_kk) is the share of
// the fault current that source s supplies.
//
// Everything is solved in per unit on one MVA base with a voltage level per node, so a transformer
// is just a branch between two base voltages. On a radial tree the result equals the radial walk
// exactly; that is the parity the tests pin.

export const DEFAULT_BASE_MVA = 100;
export const MAX_NETWORK_NODES = 700;
/** Matrix nodes per component: in, out, a third winding terminal, and a star centre (three-winding only). */
export const SLOTS = 4;
/** @param {unknown} port @param {number} fallback */
export const portOrDefault = (port, fallback) => (port === undefined || port === null || !Number.isFinite(Number(port)) ? fallback : Number(port));
const TINY_PU = 1e-12;
/** A winding rated further than this from the network it is wired to is taken as a data error, not as a ratio to use. */
export const MAX_RATING_MISMATCH = 0.2;
/** Ratios closer to one than this are rounding in the entered voltages. */
export const RATIO_TOLERANCE = 1e-6;

/**
 * @typedef {{ r: number, x: number }} Impedance
 * @typedef {{ id?: string, type?: string, connections?: Array<{ target?: string, [key: string]: any }>, [key: string]: any }} NetworkComponent
 * @typedef {{
 *   isOpen: (comp: NetworkComponent) => boolean,
 *   isSource: (comp: NetworkComponent) => boolean,
 *   isTransformer: (comp: NetworkComponent) => boolean,
 *   isLeaf: (comp: NetworkComponent) => boolean,
 *   isUpstreamCandidate: (comp: NetworkComponent) => boolean,
 *   sourceImpedance: (comp: NetworkComponent) => Impedance,
 *   sourceKV: (comp: NetworkComponent) => number | null,
 *   ownImpedance: (comp: NetworkComponent) => Impedance,
 *   connectionImpedance: (connection: any, upstream: NetworkComponent, downstream: NetworkComponent) => Impedance,
 *   transformerImpedance: (xfmr: NetworkComponent, port: number) => Impedance,
 *   transformerPorts: (xfmr: NetworkComponent, connection: any, reversed: boolean) => { transformerPort: number, upstreamVoltageKV: number | null, currentVoltageKV: number | null },
 *   loadShunt?: (comp: NetworkComponent) => Impedance | null,
 *   threeWinding?: (xfmr: NetworkComponent) => { ok: true, sRefMVA: number, star: Impedance[], windingKV: number[] } | { ok: false, reason: string } | null,
 *   isGroundingBank?: (comp: NetworkComponent) => boolean,
 *   currentInjection?: (comp: NetworkComponent) => number | null,
 *   isConverter?: (comp: NetworkComponent) => boolean,
 *   sourceAngleDeg?: (comp: NetworkComponent) => number,
 *   reportsCurrent?: (comp: NetworkComponent) => boolean,
 *   onOtherTerminal?: (comp: NetworkComponent, neighbour: NetworkComponent) => boolean
 * }} NetworkAdapter
 * @typedef {{ u: number, d: number, connection: any, reversed: boolean }} RegionEdge
 * @typedef {{ sourceId: string, fraction: number, magnitude: number, kind: 'source' | 'motor' }} SourceShare
 * @typedef {{ sourceId: string, kA: number }} InjectionShare
 * @typedef {Map<string, { fraction: number, injectionKA: number }>} DeviceFlows current through each component the adapter
 *   asked for (`reportsCurrent`, which needs an own impedance): its share of the Thevenin-driven fault current, plus the
 *   converter current through it at the voltage of the faulted node
 * @typedef {{ z: Impedance, voltageKV: number, shares: SourceShare[], injections: InjectionShare[], injectionKA: number, emfFactor: number, sources: number, motors: number, nodes: number, meshed: boolean, convertersOnly: boolean, deviceFlows?: DeviceFlows }} NodeSolution
 * @typedef {{ solutions: Map<string, NodeSolution>, notes: Map<string, string>, meshedIds: Set<string> }} NetworkResult
 */

const finite = value => typeof value === 'number' && Number.isFinite(value);

/** @param {number[]} parent @param {number} i */
export function find(parent, i) {
  let root = i;
  while (parent[root] !== root) root = parent[root];
  while (parent[i] !== root) {
    const next = parent[i];
    parent[i] = root;
    i = next;
  }
  return root;
}

/** @param {number[]} parent @param {number} a @param {number} b */
export function union(parent, a, b) {
  const ra = find(parent, a);
  const rb = find(parent, b);
  if (ra !== rb) parent[rb] = ra;
}

/**
 * Inverts a complex matrix by Gauss-Jordan with partial pivoting. Returns null when singular.
 *
 * @param {number} n
 * @param {Float64Array} re row-major real part, destroyed
 * @param {Float64Array} im row-major imaginary part, destroyed
 * @returns {{ re: Float64Array, im: Float64Array } | null}
 */
export function invertComplexMatrix(n, re, im) {
  const ire = new Float64Array(n * n);
  const iim = new Float64Array(n * n);
  for (let i = 0; i < n; i += 1) ire[i * n + i] = 1;
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    let best = Math.hypot(re[col * n + col], im[col * n + col]);
    for (let row = col + 1; row < n; row += 1) {
      const m = Math.hypot(re[row * n + col], im[row * n + col]);
      if (m > best) { best = m; pivot = row; }
    }
    if (!(best > 1e-300)) return null;
    if (pivot !== col) {
      for (let k = 0; k < n; k += 1) {
        let t = re[col * n + k]; re[col * n + k] = re[pivot * n + k]; re[pivot * n + k] = t;
        t = im[col * n + k]; im[col * n + k] = im[pivot * n + k]; im[pivot * n + k] = t;
        t = ire[col * n + k]; ire[col * n + k] = ire[pivot * n + k]; ire[pivot * n + k] = t;
        t = iim[col * n + k]; iim[col * n + k] = iim[pivot * n + k]; iim[pivot * n + k] = t;
      }
    }
    const pr = re[col * n + col];
    const pi = im[col * n + col];
    const denom = pr * pr + pi * pi;
    const dr = pr / denom;
    const di = -pi / denom;
    for (let k = 0; k < n; k += 1) {
      const ar = re[col * n + k]; const ai = im[col * n + k];
      re[col * n + k] = ar * dr - ai * di; im[col * n + k] = ar * di + ai * dr;
      const br = ire[col * n + k]; const bi = iim[col * n + k];
      ire[col * n + k] = br * dr - bi * di; iim[col * n + k] = br * di + bi * dr;
    }
    for (let row = 0; row < n; row += 1) {
      if (row === col) continue;
      const fr = re[row * n + col];
      const fi = im[row * n + col];
      if (fr === 0 && fi === 0) continue;
      for (let k = 0; k < n; k += 1) {
        const cr = re[col * n + k]; const ci = im[col * n + k];
        re[row * n + k] -= fr * cr - fi * ci; im[row * n + k] -= fr * ci + fi * cr;
        const er = ire[col * n + k]; const ei = iim[col * n + k];
        ire[row * n + k] -= fr * er - fi * ei; iim[row * n + k] -= fr * ei + fi * er;
      }
    }
  }
  return { re: ire, im: iim };
}

/** @param {Impedance} z */
const isZero = z => Math.hypot(z.r, z.x) < 1e-12;

/**
 * The closed, source-fed parts of the drawing. Open devices are removed.
 *
 * @param {NetworkComponent[]} comps unique components (one per id)
 * @param {NetworkAdapter} adapter
 * @param {boolean} all include every region, not only meshed ones
 * @returns {Array<{ nodeList: number[], sources: number[], seeds: number[], motors: number[], injections: number[], regionEdges: RegionEdge[], meshed: boolean }>}
 */
export function findRegions(comps, adapter, all) {
  /** @type {Array<{ nodeList: number[], sources: number[], seeds: number[], motors: number[], injections: number[], regionEdges: RegionEdge[], meshed: boolean }>} */
  const regions = [];
  const index = new Map();
  comps.forEach((comp, i) => { if (comp?.id && !index.has(comp.id)) index.set(comp.id, i); });
  const count = comps.length;

  // Directed connections, then orientation upstream -> downstream.
  /** @type {Array<{ u: number, d: number, connection: any, reversed: boolean }>} */
  const edges = [];
  const inbound = new Array(count).fill(0);
  /** @type {Array<{ a: number, b: number, connection: any }>} */
  const raw = [];
  comps.forEach((comp, a) => {
    (comp.connections || []).forEach(connection => {
      const b = index.get(connection?.target);
      if (b === undefined || b === a) return;
      raw.push({ a, b, connection });
      inbound[b] += 1;
    });
  });
  raw.forEach(({ a, b, connection }) => {
    const reversed = (adapter.isGroundingBank?.(comps[a]) ?? false)
      || (adapter.isLeaf(comps[a]) && inbound[a] === 0
      && (adapter.isUpstreamCandidate(comps[b]) || adapter.isTransformer(comps[b])));
    edges.push(reversed ? { u: b, d: a, connection, reversed } : { u: a, d: b, connection, reversed });
  });

  const open = comps.map(comp => adapter.isOpen(comp));
  const sourceNode = comps.map((comp, i) => !open[i] && adapter.isSource(comp));
  // Running motors feed a fault but are not sources: they never seed a voltage or energise a region.
  const motorNode = comps.map((comp, i) => !open[i] && !sourceNode[i] && Boolean(adapter.loadShunt?.(comp)));
  // A current-limited converter injects a fixed current; like a motor it never seeds a voltage.
  // A tripped converter is still a converter (it contributes exactly nothing), so a part of the drawing
  // that only it feeds is solved as dead instead of falling back to a Thevenin model.
  const injectionNode = comps.map((comp, i) => !open[i] && !sourceNode[i] && !motorNode[i] && Boolean(adapter.isConverter?.(comp)));

  // Regions of the full drawing, open devices included: that is where a loop or a second source can
  // make the radial walk order-dependent.
  const full = comps.map((_, i) => i);
  edges.forEach(edge => union(full, edge.u, edge.d));
  const fullNodes = new Map();
  const fullEdges = new Map();
  const fullSources = new Map();
  const fullMotors = new Map();
  const fullInjections = new Map();
  const fullThree = new Map();
  comps.forEach((_, i) => {
    const root = find(full, i);
    fullNodes.set(root, (fullNodes.get(root) || 0) + 1);
    if (sourceNode[i]) fullSources.set(root, (fullSources.get(root) || 0) + 1);
    if (motorNode[i]) fullMotors.set(root, (fullMotors.get(root) || 0) + 1);
    if (injectionNode[i]) fullInjections.set(root, (fullInjections.get(root) || 0) + 1);
    // The radial walk has no way to carry a three-winding transformer, so its region is always solved.
    if (!open[i] && adapter.threeWinding?.(comps[i])) fullThree.set(root, (fullThree.get(root) || 0) + 1);
  });
  edges.forEach(edge => {
    const root = find(full, edge.u);
    fullEdges.set(root, (fullEdges.get(root) || 0) + 1);
  });
  const meshedRoot = new Set();
  fullNodes.forEach((nodes, root) => {
    if ((fullEdges.get(root) || 0) >= nodes || (fullSources.get(root) || 0) > 1) meshedRoot.add(root);
    else if (((fullSources.get(root) || 0) > 0 && ((fullMotors.get(root) || 0) > 0 || (fullInjections.get(root) || 0) > 0 || (fullThree.get(root) || 0) > 0))
      || ((fullSources.get(root) || 0) === 0 && (fullInjections.get(root) || 0) > 0)) meshedRoot.add(root);
  });
  if (all) fullNodes.forEach((_, root) => meshedRoot.add(root));
  if (!meshedRoot.size) return regions;

  // Closed network: open devices are removed.
  const closed = comps.map((_, i) => i);
  edges.forEach(edge => {
    if (!open[edge.u] && !open[edge.d]) union(closed, edge.u, edge.d);
  });
  /** @type {Map<number, number[]>} */
  const members = new Map();
  comps.forEach((_, i) => {
    if (open[i] || !meshedRoot.has(find(full, i))) return;
    const root = find(closed, i);
    if (!members.has(root)) members.set(root, []);
    /** @type {number[]} */ (members.get(root)).push(i);
  });

  members.forEach(nodeList => {
    const sources = nodeList.filter(i => sourceNode[i]);
    const injectionList = nodeList.filter(i => injectionNode[i]);
    if (!sources.length && !injectionList.length) return;
    const inRegion = new Set(nodeList);
    const regionEdges = edges.filter(edge => inRegion.has(edge.u) && inRegion.has(edge.d));
    const motors = nodeList.filter(i => motorNode[i]);
    const injections = nodeList.filter(i => injectionNode[i]);
    const meshed = regionEdges.length >= nodeList.length || sources.length > 1;
    // A part of the drawing fed only by converters takes its voltage level from them.
    regions.push({ nodeList, sources, seeds: sources.length ? sources : injections, motors, injections, regionEdges, meshed });
  });
  return regions;
}

/**
 * @param {NetworkComponent[]} comps unique components (one per id)
 * @param {NetworkAdapter} adapter
 * @param {{ baseMVA?: number, all?: boolean }} [options] `all` solves every region, not just meshed ones
 * @returns {NetworkResult}
 */
export function solveShortCircuitNetwork(comps, adapter, options = {}) {
  const baseMVA = finite(options.baseMVA) && /** @type {number} */ (options.baseMVA) > 0 ? /** @type {number} */ (options.baseMVA) : DEFAULT_BASE_MVA;
  /** @type {NetworkResult} */
  const result = { solutions: new Map(), notes: new Map(), meshedIds: new Set() };
  for (const { nodeList, sources, seeds, motors, injections, regionEdges, meshed } of findRegions(comps, adapter, Boolean(options.all))) {
    const solved = solveRegion(comps, adapter, baseMVA, nodeList, sources, regionEdges, motors, injections, seeds);
    if (typeof solved === 'string') {
      nodeList.forEach(i => result.notes.set(/** @type {string} */ (comps[i].id), solved));
      continue;
    }
    solved.forEach((solution, i) => {
      const id = /** @type {string} */ (comps[i].id);
      result.solutions.set(id, { ...solution, sources: sources.length, motors: motors.length, nodes: nodeList.length, meshed: meshed || injections.length > 0, convertersOnly: !sources.length && !motors.length });
      if (meshed) result.meshedIds.add(id);
    });
  }
  return result;
}

/**
 * Base voltage per node, propagated from the sources across transformer windings.
 *
 * @param {NetworkComponent[]} comps
 * @param {NetworkAdapter} adapter
 * @param {number[]} nodeList
 * @param {number[]} sources
 * @param {RegionEdge[]} regionEdges
 * @returns {Map<number, number> | string}
 */
export function assignVoltages(comps, adapter, nodeList, sources, regionEdges) {
  /** @type {Map<number, number>} */
  const volts = new Map();
  /** @type {Map<number, typeof regionEdges>} */
  const adjacent = new Map();
  nodeList.forEach(i => adjacent.set(i, []));
  regionEdges.forEach(edge => {
    /** @type {any[]} */ (adjacent.get(edge.u)).push(edge);
    /** @type {any[]} */ (adjacent.get(edge.d)).push(edge);
  });
  // A three-winding transformer may be fed at any winding: its node voltage is the one at its feed port
  // (the lowest port an incoming edge lands on), and every other winding is scaled from it.
  /** @param {number} t */
  const feedPortOf = t => regionEdges.filter(edge => edge.d === t && !edge.reversed)
    .reduce((lowest, edge) => Math.min(lowest, portOrDefault(edge.connection?.targetPort, 0)), 3);
  /** @param {number} i */
  const winding = i => {
    const model = adapter.threeWinding?.(comps[i]);
    return model && model.ok ? model.windingKV : null;
  };
  /** @param {RegionEdge} edge the winding of a three-winding transformer this edge lands on, else null */
  const landing = edge => {
    const kv = winding(edge.d);
    if (!kv) return null;
    const feed = feedPortOf(edge.d);
    const feedPort = feed === 3 ? 0 : feed;
    const port = portOrDefault(edge.connection?.targetPort, 0);
    return port === feedPort ? null : { landedKV: kv[port], feedKV: kv[feedPort] };
  };
  /** The two winding voltages an edge crosses, from its upper end to its lower one; null for a plain connection. @param {RegionEdge} edge */
  const crossing = edge => {
    const kvU = winding(edge.u);
    if (kvU) {
      const feed = feedPortOf(edge.u);
      const port = portOrDefault(edge.reversed ? edge.connection?.targetPort : edge.connection?.sourcePort, 1);
      return { from: kvU[feed === 3 ? 0 : feed], to: kvU[port] };
    }
    const land = landing(edge);
    if (land) return { from: land.landedKV, to: land.feedKV };
    if (!adapter.isTransformer(comps[edge.u])) return null;
    const ports = adapter.transformerPorts(comps[edge.u], edge.connection, edge.reversed);
    return { from: ports.upstreamVoltageKV, to: ports.currentVoltageKV };
  };
  /** @param {number} left @param {number} right */
  const apart = (left, right) => Math.max(left / right, right / left) - 1 > MAX_RATING_MISMATCH;

  // A level is everything joined with no transformer winding in between. It has one base voltage: the
  // nominal voltage of a source on it, else the rated voltage of the first winding that reaches it. A
  // winding rated a little away from that (13.2 kV on a 13.8 kV system) keeps its own ratio, which
  // solveRegion puts in the network equations.
  /** @type {Map<number, number>} */
  const levelOf = new Map();
  /** @type {number[][]} */
  const levels = [];
  for (const start of nodeList) {
    if (levelOf.has(start)) continue;
    const members = [start];
    levelOf.set(start, levels.length);
    for (let head = 0; head < members.length; head += 1) {
      for (const edge of /** @type {RegionEdge[]} */ (adjacent.get(members[head]))) {
        if (crossing(edge)) continue;
        const next = edge.u === members[head] ? edge.d : edge.u;
        if (levelOf.has(next)) continue;
        levelOf.set(next, levels.length);
        members.push(next);
      }
    }
    levels.push(members);
  }
  /** @type {Array<number | null>} */
  const levelKV = levels.map(() => null);
  /** @type {number[]} */
  const queue = [];
  for (const s of sources) {
    const kv = adapter.sourceKV(comps[s]);
    if (!finite(kv) || /** @type {number} */ (kv) <= 0) return 'A source in this network has no nominal voltage.';
    const level = /** @type {number} */ (levelOf.get(s));
    const known = levelKV[level];
    if (known === null) {
      levelKV[level] = /** @type {number} */ (kv);
      queue.push(level);
    } else if (apart(known, /** @type {number} */ (kv))) {
      return 'Sources in this network disagree on the voltage at a shared node.';
    }
  }
  while (queue.length) {
    const level = /** @type {number} */ (queue.shift());
    const here = /** @type {number} */ (levelKV[level]);
    for (const node of levels[level]) {
      for (const edge of /** @type {RegionEdge[]} */ (adjacent.get(node))) {
        const cross = crossing(edge);
        if (!cross) continue;
        const { from, to } = cross;
        if (!finite(from) || !finite(to) || /** @type {number} */ (from) <= 0 || /** @type {number} */ (to) <= 0) return 'A transformer in this network has no winding voltage.';
        const [mine, other, next] = node === edge.u ? [from, to, edge.d] : [to, from, edge.u];
        if (apart(here, /** @type {number} */ (mine))) return 'A transformer in this network is rated for another voltage than the network it is wired to.';
        const nextLevel = /** @type {number} */ (levelOf.get(next));
        const known = levelKV[nextLevel];
        if (known === null) {
          levelKV[nextLevel] = /** @type {number} */ (other);
          queue.push(nextLevel);
        } else if (apart(known, /** @type {number} */ (other))) {
          return 'The voltage levels around this loop do not agree across its transformers.';
        }
      }
    }
  }
  levels.forEach((members, level) => {
    const kv = levelKV[level];
    if (kv !== null) members.forEach(i => volts.set(i, kv));
  });
  if (volts.size !== nodeList.length) return 'Part of this network is not tied to a voltage level.';

  return volts;
}

/**
 * @param {NetworkComponent[]} comps
 * @param {NetworkAdapter} adapter
 * @param {number} baseMVA
 * @param {number[]} nodeList
 * @param {number[]} sources
 * @param {Array<{ u: number, d: number, connection: any, reversed: boolean }>} regionEdges
 * @param {number[]} [motors] running motors in the region, each a shunt to ground
 * @param {number[]} [injections] current-limited converters in the region, each a fixed current injection
 * @param {number[]} [seeds] nodes whose own voltage level seeds the region (the sources, or the converters when there are none)
 * @returns {Map<number, { z: Impedance, voltageKV: number, shares: SourceShare[], injections: InjectionShare[], injectionKA: number, emfFactor: number, deviceFlows?: DeviceFlows }> | string}
 */
function solveRegion(comps, adapter, baseMVA, nodeList, sources, regionEdges, motors = [], injections = [], seeds = sources) {
  const volts = assignVoltages(comps, adapter, nodeList, seeds, regionEdges);
  if (typeof volts === 'string') return volts;
  if (!sources.length && !motors.length) {
    // Only converters feed this part of the drawing. With no voltage source there is no Thevenin
    // impedance (the node equations have no reference), but a bolted fault at any node simply
    // receives every converter's limited current, and a tripped converter gives none.
    const amps = injections.map(i => Number(adapter.currentInjection?.(comps[i])) || 0);
    /** @type {Map<number, { z: Impedance, voltageKV: number, shares: SourceShare[], injections: InjectionShare[], injectionKA: number, emfFactor: number }>} */
    const dead = new Map();
    const totalKA = amps.reduce((sum, value) => sum + value, 0) / 1000;
    for (const i of nodeList) {
      dead.set(i, {
        z: { r: 1e9, x: 1e9 },
        voltageKV: /** @type {number} */ (volts.get(i)),
        shares: [],
        injections: injections.map((node, n) => ({ sourceId: /** @type {string} */ (comps[node].id), kA: amps[n] / 1000 })),
        injectionKA: totalKA,
        emfFactor: 1
      });
    }
    return dead;
  }

  // Matrix nodes: an "in" terminal and an "out" terminal per component, merged when no impedance
  // sits between them.
  const slot = new Map();
  nodeList.forEach((i, k) => slot.set(i, k));
  const total = nodeList.length;
  const parent = Array.from({ length: total * SLOTS }, (_, i) => i);
  const inOf = (/** @type {number} */ i) => /** @type {number} */ (slot.get(i)) * SLOTS;
  const outOf = (/** @type {number} */ i) => inOf(i) + 1;
  const auxOf = (/** @type {number} */ i) => inOf(i) + 2;
  const centerOf = (/** @type {number} */ i) => inOf(i) + 3;
  const zBase = (/** @type {number} */ i) => {
    const kv = /** @type {number} */ (volts.get(i));
    return (kv * kv) / baseMVA;
  };
  // `ratio` is the ideal ratio ahead of a branch: its far end sees ratio x the per-unit voltage at p. It is one
  // unless a transformer is rated away from the voltages of the network it is wired to.
  /** @type {Array<{ p: number, q: number, z: Impedance, ratio: number }>} */
  const branches = [];
  /** @type {Array<{ node: number, z: Impedance, source: number, kind: 'source' | 'motor' }>} */
  const shunts = [];
  /** @param {number} p @param {number} q @param {Impedance} z @param {number} [ratio] */
  const connect = (p, q, z, ratio = 1) => {
    if (!finite(z.r) || !finite(z.x) || !(ratio > 0)) return false;
    if (isZero({ r: z.r, x: z.x })) { union(parent, p, q); return true; }
    branches.push({ p, q, z, ratio: Math.abs(ratio - 1) < RATIO_TOLERANCE ? 1 : ratio });
    return true;
  };
  // A three-winding transformer is a star: one branch from each winding terminal to a centre node.
  /** @type {Map<number, { sRefMVA: number, star: Impedance[], windingKV: number[] }>} */
  const three = new Map();
  for (const i of nodeList) {
    const model = adapter.threeWinding?.(comps[i]);
    if (model && !model.ok) return model.reason;
    if (model) three.set(i, model);
    else { union(parent, auxOf(i), inOf(i)); union(parent, centerOf(i), inOf(i)); }
  }
  /** @param {number} i @param {number} port */
  const terminalOf = (i, port) => (port === 0 ? inOf(i) : port === 2 ? auxOf(i) : outOf(i));
  /** @param {number} i */
  const feedPortFor = i => {
    const ports = regionEdges.filter(edge => edge.d === i && !edge.reversed).map(edge => portOrDefault(edge.connection?.targetPort, 0));
    return ports.length ? Math.min(...ports) : 0;
  };
  /** @param {RegionEdge} edge */
  const upTerminal = edge => (three.has(edge.u)
    ? terminalOf(edge.u, portOrDefault(edge.reversed ? edge.connection?.targetPort : edge.connection?.sourcePort, 1))
    : adapter.onOtherTerminal?.(comps[edge.u], comps[edge.d]) ? inOf(edge.u) : outOf(edge.u));
  /** @param {RegionEdge} edge */
  const downTerminal = edge => (three.has(edge.d) ? terminalOf(edge.d, portOrDefault(edge.connection?.targetPort, 0))
    : adapter.onOtherTerminal?.(comps[edge.d], comps[edge.u]) ? outOf(edge.d) : inOf(edge.d));
  const kvOf = (/** @type {number} */ i) => /** @type {number} */ (volts.get(i));
  /** Base voltage at a terminal of a three-winding transformer: that of what is wired to it. @param {number} i @param {number} port @param {number} ratedKV */
  const terminalKV = (i, port, ratedKV) => {
    if (port === feedPortFor(i)) return kvOf(i);
    const out = regionEdges.find(edge => edge.u === i && portOrDefault(edge.reversed ? edge.connection?.targetPort : edge.connection?.sourcePort, 1) === port);
    if (out) return kvOf(out.d);
    const into = regionEdges.find(edge => edge.d === i && portOrDefault(edge.connection?.targetPort, 0) === port);
    return into ? kvOf(into.u) : ratedKV;
  };
  for (const i of nodeList) {
    const comp = comps[i];
    const model = three.get(i);
    if (model) {
      const scaleToSystem = baseMVA / model.sRefMVA;
      for (let winding = 0; winding < 3; winding += 1) {
        const z = model.star[winding];
        // The star is per unit on the rated winding voltages.
        const ratedKV = model.windingKV[winding];
        const ratio = terminalKV(i, winding, ratedKV) / ratedKV;
        if (!connect(terminalOf(i, winding), centerOf(i), { r: z.r * scaleToSystem, x: z.x * scaleToSystem }, ratio)) return 'A three-winding transformer has a non-numeric impedance.';
      }
      continue;
    }
    const own = adapter.ownImpedance(comp);
    const ownPu = { r: own.r / zBase(i), x: own.x / zBase(i) };
    if (sources.includes(i)) {
      const src = adapter.sourceImpedance(comp);
      const z = { r: (src.r + own.r) / zBase(i), x: (src.x + own.x) / zBase(i) };
      if (!finite(z.r) || !finite(z.x) || isZero(z)) return 'A source in this network has no usable impedance.';
      union(parent, inOf(i), outOf(i));
      shunts.push({ node: outOf(i), z, source: i, kind: 'source' });
    } else if (!connect(inOf(i), outOf(i), ownPu)) {
      return 'A component in this network has a non-numeric impedance.';
    }
  }
  for (const i of motors) {
    const zm = adapter.loadShunt?.(comps[i]);
    if (!zm) continue;
    const z = { r: zm.r / zBase(i), x: zm.x / zBase(i) };
    if (finite(z.r) && finite(z.x) && !isZero(z)) shunts.push({ node: outOf(i), z, source: i, kind: 'motor' });
  }
  for (const edge of regionEdges) {
    let z = adapter.connectionImpedance(edge.connection, comps[edge.u], comps[edge.d]);
    let ratio = 1;
    if (adapter.isTransformer(comps[edge.u]) && !three.has(edge.u)) {
      const ports = adapter.transformerPorts(comps[edge.u], edge.connection, edge.reversed);
      const zt = adapter.transformerImpedance(comps[edge.u], ports.transformerPort);
      z = { r: z.r + zt.r, x: z.x + zt.x };
      ratio = (Number(ports.currentVoltageKV) / kvOf(edge.d)) / (Number(ports.upstreamVoltageKV) / kvOf(edge.u));
    }
    // A connection lands at the voltage of the winding it is wired to, which is not the transformer node's
    // own reference voltage when a three-winding unit is fed at another winding.
    const scale = three.has(edge.d) && !adapter.isTransformer(comps[edge.u]) ? zBase(edge.u) : zBase(edge.d);
    if (!connect(upTerminal(edge), downTerminal(edge), { r: z.r / scale, x: z.x / scale }, ratio)) {
      return 'A connection in this network has a non-numeric impedance.';
    }
  }
  /** @type {Map<number, number>} */
  const dense = new Map();
  for (let k = 0; k < total * SLOTS; k += 1) {
    const root = find(parent, k);
    if (!dense.has(root)) dense.set(root, dense.size);
  }
  const size = dense.size;
  if (size > MAX_NETWORK_NODES) return `This network has ${size} nodes, more than the ${MAX_NETWORK_NODES} the solver handles.`;
  const row = (/** @type {number} */ k) => /** @type {number} */ (dense.get(find(parent, k)));
  const yr = new Float64Array(size * size);
  const yi = new Float64Array(size * size);
  /** @param {number} a @param {number} b @param {Impedance} z @param {number} [ratio] */
  const stamp = (a, b, z, ratio = 1) => {
    const d = z.r * z.r + z.x * z.x;
    const gr = z.r / d;
    const gi = -z.x / d;
    yr[a * size + a] += gr * ratio * ratio; yi[a * size + a] += gi * ratio * ratio;
    if (b >= 0) {
      yr[b * size + b] += gr; yi[b * size + b] += gi;
      yr[a * size + b] -= gr * ratio; yi[a * size + b] -= gi * ratio;
      yr[b * size + a] -= gr * ratio; yi[b * size + a] -= gi * ratio;
    }
  };
  for (const branch of branches) {
    const a = row(branch.p);
    const b = row(branch.q);
    if (a !== b) stamp(a, b, branch.z, branch.ratio);
  }
  for (const shunt of shunts) stamp(row(shunt.node), -1, shunt.z);
  const inverse = invertComplexMatrix(size, yr, yi);
  if (!inverse) return 'The network equations are singular: part of it has no path to a source.';

  /** @type {Map<number, { z: Impedance, voltageKV: number, shares: SourceShare[], injections: InjectionShare[], injectionKA: number, emfFactor: number, deviceFlows?: DeviceFlows }>} */
  const out = new Map();
  const angles = shunts.map(shunt => (shunt.kind === 'source' ? Number(adapter.sourceAngleDeg?.(comps[shunt.source])) || 0 : 0));
  const offRatio = branches.some(branch => branch.ratio !== 1);
  const anglesDiffer = angles.some(angle => angle !== 0);
  const baseAmps = (/** @type {number} */ i) => (baseMVA * 1000) / (Math.sqrt(3) * /** @type {number} */ (volts.get(i)));
  const injected = injections
    .map(i => ({ i, amps: Number(adapter.currentInjection?.(comps[i])) }))
    .filter(item => Number.isFinite(item.amps) && item.amps > 0);
  const reported = nodeList.filter(i => adapter.reportsCurrent?.(comps[i]) && !sources.includes(i) && !three.has(i)).map(i => {
    const own = adapter.ownImpedance(comps[i]);
    return { id: /** @type {string} */ (comps[i].id), a: row(inOf(i)), b: row(outOf(i)), r: own.r / zBase(i), x: own.x / zBase(i) };
  }).filter(item => item.a !== item.b);
  for (const i of nodeList) {
    // A three-winding transformer is reported at the terminal it is fed through, like a two-winding one.
    const k = row(three.has(i) ? terminalOf(i, feedPortFor(i)) : outOf(i));
    const zr = inverse.re[k * size + k];
    const zi = inverse.im[k * size + k];
    const scale = zBase(i);
    let emfRe = 0;
    let emfIm = 0;
    let sumRe = 0;
    let sumIm = 0;
    const raw = shunts.map(shunt => {
      const s = row(shunt.node);
      const ar = inverse.re[s * size + k];
      const ai = inverse.im[s * size + k];
      // With the fault drawing I_f = E / Z_kk, source s supplies (E - V_s) / z_s = Z_sk I_f / z_s, so
      // its share of the fault current is the complex number c = Z_sk / z_s, and the shares add to one.
      // The real part is the share of the total current in phase with it, so the parts always add up
      // (a motor's R/X is not the utility's, so the magnitudes would add to more than one).
      const den = shunt.z.r * shunt.z.r + shunt.z.x * shunt.z.x;
      const cRe = den > 0 ? (ar * shunt.z.r + ai * shunt.z.x) / den : 0;
      const cIm = den > 0 ? (ai * shunt.z.r - ar * shunt.z.x) / den : 0;
      sumRe += cRe;
      sumIm += cIm;
      return { cRe, cIm };
    });
    // Where transformer ratings differ from the network voltages, the shares carry those ratios and add to a
    // little more or less than one, so they are put back on their sum.
    const sum2 = offRatio ? sumRe * sumRe + sumIm * sumIm : 0;
    const onSum = (/** @type {number} */ re, /** @type {number} */ im) => (sum2 > 0
      ? { re: (re * sumRe + im * sumIm) / sum2, im: (im * sumRe - re * sumIm) / sum2 } : { re, im });
    const shares = shunts.map((shunt, n) => {
      const { re: cRe, im: cIm } = onSum(raw[n].cRe, raw[n].cIm);
      const angle = (angles[n] * Math.PI) / 180;
      emfRe += cRe * Math.cos(angle) - cIm * Math.sin(angle);
      emfIm += cRe * Math.sin(angle) + cIm * Math.cos(angle);
      return { sourceId: /** @type {string} */ (comps[shunt.source].id), fraction: cRe, magnitude: Math.hypot(cRe, cIm), kind: shunt.kind };
    });
    // Current-limited converters: a fixed current J at node s divides into a bolted fault at k as
    // J Z_sk / Z_kk. Their phase is not known, so the magnitudes are added (conservative).
    const zkk = Math.hypot(zr, zi);
    const injectionShares = injected.map(({ i: node, amps }) => {
      const s = row(outOf(node));
      const zsk = Math.hypot(inverse.re[s * size + k], inverse.im[s * size + k]);
      const pu = (amps / baseAmps(node)) * (zkk > 0 ? zsk / zkk : 0);
      return { sourceId: /** @type {string} */ (comps[node].id), kA: (pu * baseAmps(i)) / 1000 };
    });
    /** @type {DeviceFlows | null} */
    const deviceFlows = reported.length ? new Map() : null;
    for (const { id, a, b, r, x } of reported) {
      // The fault draws 1 at node k, so V_i = -Z_ik and the current from a to b is (Z_bk - Z_ak) / z.
      const flow = (/** @type {number} */ dr, /** @type {number} */ di) => ({ re: (dr * r + di * x) / (r * r + x * x), im: (di * r - dr * x) / (r * r + x * x) });
      const own = flow(inverse.re[b * size + k] - inverse.re[a * size + k], inverse.im[b * size + k] - inverse.im[a * size + k]);
      // The part in phase with the fault, as for the sources, so the parts add to one.
      const fraction = Math.abs(onSum(own.re, own.im).re);
      // A converter's J at node s gives V_i = J (Z_is - Z_ik Z_sk / Z_kk) with the fault holding V_k at zero.
      let injectionKA = 0;
      for (const { i: node, amps } of injected) {
        const s = row(outOf(node));
        const den = zr * zr + zi * zi;
        if (!(den > 0)) continue;
        const skr = inverse.re[s * size + k];
        const ski = inverse.im[s * size + k];
        const qr = (skr * zr + ski * zi) / den;
        const qi = (ski * zr - skr * zi) / den;
        const direct = flow(inverse.re[a * size + s] - inverse.re[b * size + s], inverse.im[a * size + s] - inverse.im[b * size + s]);
        const pu = Math.hypot(direct.re + (own.re * qr - own.im * qi), direct.im + (own.re * qi + own.im * qr));
        injectionKA += (pu * amps / baseAmps(node)) * baseAmps(i) / 1000;
      }
      /** @type {DeviceFlows} */ (deviceFlows).set(id, { fraction, injectionKA });
    }
    out.set(i, {
      z: { r: zr * scale, x: zi * scale },
      voltageKV: /** @type {number} */ (volts.get(i)),
      shares,
      injections: injectionShares,
      injectionKA: injectionShares.reduce((sum, item) => sum + item.kA, 0),
      emfFactor: anglesDiffer ? Math.hypot(emfRe, emfIm) : 1,
      ...(deviceFlows ? { deviceFlows } : {})
    });
  }
  return out;
}
