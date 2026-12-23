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
// Everything is solved in per unit on one MVA base with one base voltage per voltage level, carried from
// a source across each transformer by the ratio of its rated voltages (`assignVoltages`). A transformer
// rated 13.2 kV on a 13.8 kV system therefore needs nothing special on a radial feed, and the result
// equals the radial walk exactly; that is the parity the tests pin. Where two paths round a loop have
// different ratios, the transformer that closes the loop is a branch with an off-nominal tap.

import { componentIdentity } from './drawnCableImpedance.mjs';

export const DEFAULT_BASE_MVA = 100;
export const MAX_NETWORK_NODES = 700;
const TOO_LARGE = `more than the ${MAX_NETWORK_NODES} the solver handles.`;
/** Matrix nodes per component: in, out, a third winding terminal, and a star centre (three-winding only). */
export const SLOTS = 4;
/** @param {unknown} port @param {number} fallback */
export const portOrDefault = (port, fallback) => (port === undefined || port === null || !Number.isFinite(Number(port)) ? fallback : Number(port));
const TINY_PU = 1e-12;
const NO_IMPEDANCE_PU = 1e-9;
/** A ratio closer to one than this is rounding in the entered voltages, not an off-nominal ratio. */
export const RATIO_TOLERANCE = 1e-6;
/**
 * A winding or source further than this above or below the voltage it is wired to is a wrong entry, not a
 * tap or a rating a class away (120 on 110 kV, 13.2 on 13.8 kV, 480 on 400 V). No standard sets the number.
 */
export const MAX_RATING_MISMATCH = 0.2;
export const MAX_VOLTAGE_RATIO = 1 + MAX_RATING_MISMATCH;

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
 * @typedef {{ u: number, d: number, connection: any, reversed: boolean, fromOut?: boolean }} RegionEdge `fromOut`: `d` is wired
 *   at its outgoing terminal, because the wire was drawn from it into the transformer `u`
 * @typedef {{ nominal: (i: number) => number, base: (i: number) => number, sameLevel: (i: number, j: number) => boolean, windingBase: (i: number, port: number) => number | null, feedPort: (i: number) => number }} VoltageLevels
 * @typedef {{ sourceId: string, fraction: number, magnitude: number, kind: 'source' | 'motor' }} SourceShare
 * @typedef {{ sourceId: string, kA: number }} InjectionShare
 * @typedef {Map<string, { fraction: number, injectionKA: number }>} DeviceFlows current through each component the adapter
 *   asked for (`reportsCurrent`, which needs an own impedance): its share of the Thevenin-driven fault current, plus the
 *   converter current through it at the voltage of the faulted node
 * @typedef {{ z: Impedance, voltageKV: number, shares: SourceShare[], injections: InjectionShare[], injectionKA: number, emfFactor: number, sources: number, motors: number, nodes: number, meshed: boolean, convertersOnly: boolean, deviceFlows?: DeviceFlows }} NodeSolution
 * @typedef {{ solutions: Map<string, NodeSolution>, notes: Map<string, string>, meshedIds: Set<string>, severalFeedsIds: Set<string> }} NetworkResult
 *   `notes` says why a component's network could not be solved; `severalFeedsIds` holds those of them that more than one
 *   path or infeed reaches, so that a single path does not stand for them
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
  /** @type {RegionEdge[]} */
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
  // A two-winding transformer is fed at the lowest winding a wire is drawn into. Every wire on that winding
  // comes in and every wire on the other one goes out, whichever way its arrow points. A wire from a bus
  // with nothing drawn into it (`reversed`) names the feed only where the other winding is wired too.
  /** @type {Map<number, { into?: number, back?: number, ports: Set<number> }>} */
  const wired = new Map();
  const drawnInto = (/** @type {RegionEdge} */ edge) => {
    const t = edge.reversed ? edge.u : edge.d;
    return adapter.isTransformer(comps[t]) && !adapter.threeWinding?.(comps[t]) && !adapter.isGroundingBank?.(comps[t])
      && !adapter.isGroundingBank?.(comps[edge.reversed ? edge.d : edge.u]) ? t : null;
  };
  edges.forEach(edge => {
    const t = drawnInto(edge);
    const at = t ?? (adapter.isTransformer(comps[edge.u]) ? edge.u : null);
    if (at === null) return;
    const port = t === null ? portOrDefault(edge.connection?.sourcePort, 0) : portOrDefault(edge.connection?.targetPort, 0);
    const known = wired.get(at) || { ports: new Set() };
    known.ports.add(port);
    if (t !== null) {
      const kind = edge.reversed ? 'back' : 'into';
      known[kind] = Math.min(port, known[kind] ?? port);
    }
    wired.set(at, known);
  });
  edges.forEach((edge, n) => {
    const t = drawnInto(edge);
    if (t === null) return;
    const known = /** @type {{ into?: number, back?: number, ports: Set<number> }} */ (wired.get(t));
    const feed = known.into ?? (known.ports.size > 1 ? known.back : undefined);
    const other = edge.reversed ? edge.d : edge.u;
    if (portOrDefault(edge.connection?.targetPort, 0) === feed) edges[n] = { u: other, d: t, connection: edge.connection, reversed: false };
    else if (!edge.reversed) edges[n] = { u: t, d: other, connection: edge.connection, reversed: true, fromOut: true };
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
  const result = { solutions: new Map(), notes: new Map(), meshedIds: new Set(), severalFeedsIds: new Set() };
  for (const { nodeList, sources, seeds, motors, injections, regionEdges, meshed } of findRegions(comps, adapter, Boolean(options.all))) {
    const solved = solveRegion(comps, adapter, baseMVA, nodeList, sources, regionEdges, motors, injections, seeds);
    if (typeof solved === 'string') {
      // A radial plant that is only too large is still studied, without its motors, and the result says so.
      const motorsCount = solved.endsWith(TOO_LARGE) ? 0 : motors.length;
      const severalFeeds = meshed || sources.length + injections.length + motorsCount > 1;
      nodeList.forEach(i => {
        const id = /** @type {string} */ (comps[i].id);
        result.notes.set(id, solved);
        if (severalFeeds) result.severalFeedsIds.add(id);
      });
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
 * Voltage levels of a region: everything joined without crossing a transformer is one level.
 *
 * Each level has a nominal voltage (its source's, else the rated voltage of the first winding that feeds it)
 * and a base voltage. Bases start at the first source and cross every transformer by its rated ratio, so
 * ohms and amps are carried across it as the nameplate says, also where the rating is off the system voltage.
 *
 * @param {NetworkComponent[]} comps
 * @param {NetworkAdapter} adapter
 * @param {number[]} nodeList
 * @param {number[]} sources
 * @param {RegionEdge[]} regionEdges
 * @returns {VoltageLevels | string}
 */
export function assignVoltages(comps, adapter, nodeList, sources, regionEdges) {
  // Elements: the component itself, then one per winding of a transformer.
  const slot = new Map(nodeList.map((i, k) => [i, k * 4]));
  const parent = Array.from({ length: nodeList.length * 4 }, (_, k) => k);
  const nodeOf = (/** @type {number} */ i) => /** @type {number} */ (slot.get(i));
  const windingOf = (/** @type {number} */ i, /** @type {number} */ port) => nodeOf(i) + 1 + port;
  const kvText = (/** @type {number} */ kv) => `${Number(kv.toPrecision(4))} kV`;
  /** @type {Map<number, number[]>} */
  const threeKV = new Map();
  /** @type {Map<number, number>} */
  const landing = new Map();
  for (const edge of regionEdges) {
    if (edge.reversed) continue;
    const port = portOrDefault(edge.connection?.targetPort, 0);
    landing.set(edge.d, Math.min(port, landing.get(edge.d) ?? port));
  }
  // A three-winding transformer may be fed at any winding: its node is the terminal of the lowest port an
  // incoming edge lands on.
  const feedPort = (/** @type {number} */ i) => landing.get(i) ?? 0;
  /** @type {Array<{ i: number, a: number, kvA: number, b: number, kvB: number }>} */
  const links = [];
  for (const i of nodeList) {
    const model = adapter.threeWinding?.(comps[i]);
    if (!model) continue;
    if (!model.ok) return model.reason;
    threeKV.set(i, model.windingKV);
    const feed = feedPort(i);
    union(parent, nodeOf(i), windingOf(i, feed));
    model.windingKV.forEach((kv, port) => {
      if (port !== feed) links.push({ i, a: windingOf(i, feed), kvA: model.windingKV[feed], b: windingOf(i, port), kvB: kv });
    });
  }
  /** @type {Set<number>} */
  const linked = new Set();
  for (const edge of regionEdges) {
    let from = nodeOf(edge.u);
    if (threeKV.has(edge.u)) {
      from = windingOf(edge.u, portOrDefault(edge.reversed ? edge.connection?.targetPort : edge.connection?.sourcePort, 1));
    } else if (adapter.isTransformer(comps[edge.u])) {
      const ports = adapter.transformerPorts(comps[edge.u], edge.connection, edge.reversed);
      from = windingOf(edge.u, ports.transformerPort);
      const kvA = ports.upstreamVoltageKV;
      const kvB = ports.currentVoltageKV;
      if (!kvA || !kvB || !(kvA > 0) || !(kvB > 0)) return `${componentIdentity(comps[edge.u])}: enter the transformer's primary and secondary voltage.`;
      if (!linked.has(from)) links.push({ i: edge.u, a: nodeOf(edge.u), kvA, b: from, kvB });
      linked.add(from);
    }
    union(parent, from, threeKV.has(edge.d) ? windingOf(edge.d, portOrDefault(edge.connection?.targetPort, 0)) : nodeOf(edge.d));
  }

  /** @type {Map<number, number>} */
  const nominal = new Map();
  /** @type {Map<number, number>} */
  const base = new Map();
  for (const s of sources) {
    const kv = adapter.sourceKV(comps[s]);
    if (!kv || !finite(kv) || kv <= 0) return `${componentIdentity(comps[s])}: enter the source's voltage.`;
    const level = find(parent, nodeOf(s));
    if (!nominal.has(level)) nominal.set(level, kv);
    if (!base.size) base.set(level, kv);
    const ratio = kv / /** @type {number} */ (nominal.get(level));
    if (farOff(ratio)) return `${componentIdentity(comps[s])} is set to ${kvText(kv)}, but another source at the same point is set to ${kvText(/** @type {number} */ (nominal.get(level)))}. Correct the source voltage.`;
  }
  const queue = [...base.keys()];
  while (queue.length) {
    const level = /** @type {number} */ (queue.shift());
    const here = /** @type {number} */ (base.get(level));
    for (const link of links) {
      const a = find(parent, link.a);
      const b = find(parent, link.b);
      if (a !== level && b !== level) continue;
      const [next, kvHere, kvNext] = a === level ? [b, link.kvA, link.kvB] : [a, link.kvB, link.kvA];
      if (base.has(next)) continue;
      base.set(next, kvNext * (here / kvHere));
      if (!nominal.has(next)) nominal.set(next, kvNext);
      queue.push(next);
    }
  }
  if (nodeList.some(i => !base.has(find(parent, nodeOf(i))))) return 'Part of this network is not tied to a voltage level.';
  for (const link of links) {
    for (const [end, kv] of [[link.a, link.kvA], [link.b, link.kvB]]) {
      const at = /** @type {number} */ (nominal.get(find(parent, end)));
      if (farOff(kv / at)) return `${componentIdentity(comps[link.i])} has a winding rated ${kvText(kv)} where the network is at ${kvText(at)}. Correct the transformer's voltage or the voltage of what it is connected to.`;
    }
  }
  return {
    nominal: i => /** @type {number} */ (nominal.get(find(parent, nodeOf(i)))),
    base: i => /** @type {number} */ (base.get(find(parent, nodeOf(i)))),
    sameLevel: (i, j) => find(parent, nodeOf(i)) === find(parent, nodeOf(j)),
    windingBase: (i, port) => base.get(find(parent, windingOf(i, port))) ?? null,
    feedPort
  };
}

/** @param {number} ratio */
const farOff = ratio => ratio > MAX_VOLTAGE_RATIO * (1 + RATIO_TOLERANCE) || ratio < 1 / (MAX_VOLTAGE_RATIO * (1 + RATIO_TOLERANCE));

/** A ratio within rounding of one is one. @param {number} ratio */
export const tapOf = ratio => (Math.abs(ratio - 1) < RATIO_TOLERANCE ? 1 : ratio);

/**
 * Adds a series branch to an admittance matrix. With `tap` = a, an ideal transformer a:1 sits at terminal `p`
 * and `z` is on the side of `q`: V_p / a drives the current through z.
 *
 * @param {Float64Array} yr
 * @param {Float64Array} yi
 * @param {number} size
 * @param {number} p
 * @param {number} q
 * @param {Impedance} z
 * @param {number} [tap]
 */
export function stampBranch(yr, yi, size, p, q, z, tap = 1) {
  const d = z.r * z.r + z.x * z.x;
  const gr = z.r / d;
  const gi = -z.x / d;
  yr[p * size + p] += gr / (tap * tap); yi[p * size + p] += gi / (tap * tap);
  yr[q * size + q] += gr; yi[q * size + q] += gi;
  yr[p * size + q] -= gr / tap; yi[p * size + q] -= gi / tap;
  yr[q * size + p] -= gr / tap; yi[q * size + p] -= gi / tap;
}

/** Adds an admittance to ground. @param {Float64Array} yr @param {Float64Array} yi @param {number} size @param {number} p @param {Impedance} z */
export function stampShunt(yr, yi, size, p, z) {
  const d = z.r * z.r + z.x * z.x;
  yr[p * size + p] += z.r / d; yi[p * size + p] -= z.x / d;
}

/**
 * @param {NetworkComponent[]} comps
 * @param {NetworkAdapter} adapter
 * @param {number} baseMVA
 * @param {number[]} nodeList
 * @param {number[]} sources
 * @param {RegionEdge[]} regionEdges
 * @param {number[]} [motors] running motors in the region, each a shunt to ground
 * @param {number[]} [injections] current-limited converters in the region, each a fixed current injection
 * @param {number[]} [seeds] nodes whose own voltage level seeds the region (the sources, or the converters when there are none)
 * @returns {Map<number, { z: Impedance, voltageKV: number, shares: SourceShare[], injections: InjectionShare[], injectionKA: number, emfFactor: number, deviceFlows?: DeviceFlows }> | string}
 */
function solveRegion(comps, adapter, baseMVA, nodeList, sources, regionEdges, motors = [], injections = [], seeds = sources) {
  const levels = assignVoltages(comps, adapter, nodeList, seeds, regionEdges);
  if (typeof levels === 'string') return levels;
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
        voltageKV: levels.nominal(i),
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
  const zBaseAt = (/** @type {number} */ kv) => (kv * kv) / baseMVA;
  const zBase = (/** @type {number} */ i) => zBaseAt(levels.base(i));
  /** @type {Array<{ p: number, q: number, z: Impedance, tap: number }>} */
  const branches = [];
  /** @type {Array<{ node: number, z: Impedance, source: number, kind: 'source' | 'motor' }>} */
  const shunts = [];
  /** @param {number} p @param {number} q @param {Impedance} z @param {number} [tap] ideal ratio at `p`, see stampBranch */
  const connect = (p, q, z, tap = 1) => {
    if (!finite(z.r) || !finite(z.x)) return false;
    if (isZero(z) && tap === 1) { union(parent, p, q); return true; }
    // An ideal ratio with nothing in series still needs a branch; this is far below any real impedance.
    branches.push({ p, q, z: isZero(z) ? { r: 0, x: NO_IMPEDANCE_PU } : z, tap });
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
  /** @param {RegionEdge} edge */
  const upTerminal = edge => (three.has(edge.u)
    ? terminalOf(edge.u, portOrDefault(edge.reversed ? edge.connection?.targetPort : edge.connection?.sourcePort, 1))
    : adapter.onOtherTerminal?.(comps[edge.u], comps[edge.d]) ? inOf(edge.u) : outOf(edge.u));
  /** @param {RegionEdge} edge */
  const downTerminal = edge => (three.has(edge.d) ? terminalOf(edge.d, portOrDefault(edge.connection?.targetPort, 0))
    : Boolean(adapter.onOtherTerminal?.(comps[edge.d], comps[edge.u])) !== Boolean(edge.fromOut) ? outOf(edge.d) : inOf(edge.d));
  for (const i of nodeList) {
    const comp = comps[i];
    const model = three.get(i);
    if (model) {
      // The centre is on the base of the winding that feeds the unit, which can be off that winding's rating.
      const offRating = (/** @type {number} */ port) => tapOf(/** @type {number} */ (levels.windingBase(i, port)) / model.windingKV[port]);
      const centre = offRating(levels.feedPort(i));
      const scaleToSystem = baseMVA / model.sRefMVA / (centre * centre);
      for (let winding = 0; winding < 3; winding += 1) {
        const z = model.star[winding];
        if (!connect(terminalOf(i, winding), centerOf(i), { r: z.r * scaleToSystem, x: z.x * scaleToSystem }, tapOf(centre / offRating(winding)))) return 'A three-winding transformer has a non-numeric impedance.';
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
    // A connection is at the voltage of the winding it is wired to, which is not a three-winding unit's own
    // reference voltage when it lands on another winding.
    const base = three.has(edge.d) ? /** @type {number} */ (levels.windingBase(edge.d, portOrDefault(edge.connection?.targetPort, 0))) : levels.base(edge.d);
    let tap = 1;
    if (adapter.isTransformer(comps[edge.u]) && !three.has(edge.u)) {
      const ports = adapter.transformerPorts(comps[edge.u], edge.connection, edge.reversed);
      const zt = adapter.transformerImpedance(comps[edge.u], ports.transformerPort);
      z = { r: z.r + zt.r, x: z.x + zt.x };
      tap = tapOf((Number(ports.upstreamVoltageKV) / Number(ports.currentVoltageKV)) * (base / levels.base(edge.u)));
    }
    if (!connect(upTerminal(edge), downTerminal(edge), { r: z.r / zBaseAt(base), x: z.x / zBaseAt(base) }, tap)) {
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
  if (size > MAX_NETWORK_NODES) return `This network has ${size} nodes, ${TOO_LARGE}`;
  const row = (/** @type {number} */ k) => /** @type {number} */ (dense.get(find(parent, k)));
  const yr = new Float64Array(size * size);
  const yi = new Float64Array(size * size);
  for (const branch of branches) {
    const p = row(branch.p);
    const q = row(branch.q);
    if (p !== q || branch.tap !== 1) stampBranch(yr, yi, size, p, q, branch.z, branch.tap);
  }
  for (const shunt of shunts) stampShunt(yr, yi, size, row(shunt.node), shunt.z);
  const inverse = invertComplexMatrix(size, yr, yi);
  if (!inverse) return 'The network equations are singular: part of it has no path to a source.';

  /** @type {Map<number, { z: Impedance, voltageKV: number, shares: SourceShare[], injections: InjectionShare[], injectionKA: number, emfFactor: number, deviceFlows?: DeviceFlows }>} */
  const out = new Map();
  const angles = shunts.map(shunt => (shunt.kind === 'source' ? Number(adapter.sourceAngleDeg?.(comps[shunt.source])) || 0 : 0));
  const anglesDiffer = angles.some(angle => angle !== 0);
  const tapped = branches.some(branch => branch.tap !== 1);
  const baseAmps = (/** @type {number} */ i) => (baseMVA * 1000) / (Math.sqrt(3) * levels.base(i));
  const injected = injections
    .map(i => ({ i, amps: Number(adapter.currentInjection?.(comps[i])) }))
    .filter(item => Number.isFinite(item.amps) && item.amps > 0);
  const reported = nodeList.filter(i => adapter.reportsCurrent?.(comps[i]) && !sources.includes(i) && !three.has(i)).map(i => {
    const own = adapter.ownImpedance(comps[i]);
    return { id: /** @type {string} */ (comps[i].id), a: row(inOf(i)), b: row(outOf(i)), r: own.r / zBase(i), x: own.x / zBase(i) };
  }).filter(item => item.a !== item.b);
  for (const i of nodeList) {
    // A three-winding transformer is reported at the terminal it is fed through, like a two-winding one.
    const k = row(three.has(i) ? terminalOf(i, levels.feedPort(i)) : outOf(i));
    const zr = inverse.re[k * size + k];
    const zi = inverse.im[k * size + k];
    const scale = zBase(i);
    const parts = shunts.map(shunt => {
      const s = row(shunt.node);
      const ar = inverse.re[s * size + k];
      const ai = inverse.im[s * size + k];
      // With the fault drawing I_f = E / Z_kk, source s supplies (E - V_s) / z_s = Z_sk I_f / z_s, so
      // its share of the fault current is the complex number c = Z_sk / z_s, and the shares add to one.
      // The real part is the share of the total current in phase with it, so the parts always add up
      // (a motor's R/X is not the utility's, so the magnitudes would add to more than one).
      const den = shunt.z.r * shunt.z.r + shunt.z.x * shunt.z.x;
      return { re: den > 0 ? (ar * shunt.z.r + ai * shunt.z.x) / den : 0, im: den > 0 ? (ai * shunt.z.r - ar * shunt.z.x) / den : 0 };
    });
    if (tapped) addToOne(parts, shunts.map(shunt => levels.sameLevel(shunt.source, i)));
    let emfRe = 0;
    let emfIm = 0;
    const shares = shunts.map((shunt, n) => {
      const { re: cRe, im: cIm } = parts[n];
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
      const fraction = Math.abs(own.re);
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
      voltageKV: levels.nominal(i),
      shares,
      injections: injectionShares,
      injectionKA: injectionShares.reduce((sum, item) => sum + item.kA, 0),
      emfFactor: anglesDiffer ? Math.hypot(emfRe, emfIm) : 1,
      ...(deviceFlows ? { deviceFlows } : {})
    });
  }
  return out;
}

/**
 * Round a loop of transformers with different ratios, a current changes a little with the path it takes to the
 * fault, so the parts add to slightly more or less than one. What flows at the fault's own voltage is exact;
 * the rest is scaled so that the parts make up the whole.
 *
 * @param {Array<{ re: number, im: number }>} parts changed in place
 * @param {boolean[]} exact
 */
function addToOne(parts, exact) {
  const sum = (/** @type {boolean} */ kind) => parts.reduce((total, part, n) => (exact[n] === kind ? { re: total.re + part.re, im: total.im + part.im } : total), { re: 0, im: 0 });
  const near = sum(true);
  const far = sum(false);
  const den = far.re * far.re + far.im * far.im;
  if (!(den > TINY_PU)) return;
  const kRe = ((1 - near.re) * far.re - near.im * far.im) / den;
  const kIm = (-near.im * far.re - (1 - near.re) * far.im) / den;
  parts.forEach((part, n) => {
    if (!exact[n]) parts[n] = { re: part.re * kRe - part.im * kIm, im: part.re * kIm + part.im * kRe };
  });
}
