// @ts-check
// Zero-sequence network for the short-circuit study.
//
// Zero-sequence current needs a return path through ground, and transformer windings decide where
// that path exists: a grounded wye passes it (through Z_T + 3 Z_n), a delta traps it, an ungrounded
// wye blocks it. So this network is solved per island, the pieces of the drawing that are still
// joined once the windings have done their blocking, and an island with no ground reference has no
// zero-sequence path at all. That is a real answer (line-to-ground current is zero there), not missing
// data, and it is reported apart from the cases where the winding or grounding data is simply absent.
//
// Per unit on one MVA base, like the positive-sequence network in `shortCircuitNetwork.mjs`.

import { DEFAULT_BASE_MVA, MAX_NETWORK_NODES, SLOTS, assignVoltages, find, findRegions, invertComplexMatrix, portOrDefault, union } from './shortCircuitNetwork.mjs';

/**
 * @typedef {import('./shortCircuitNetwork.mjs').NetworkAdapter} PositiveAdapter
 * @typedef {{ r: number, x: number }} Impedance
 * @typedef {'delta' | 'wye-grounded' | 'wye-ungrounded' | 'zigzag'} WindingKind
 * @typedef {{ kind: WindingKind, znOhm: number, kv: number }} Winding
 * @typedef {PositiveAdapter & {
 *   ownZeroImpedance: (comp: any) => Impedance,
 *   connectionZeroImpedance: (connection: any, upstream: any, downstream: any) => Impedance,
 *   sourceZero: (comp: any) => { kind: 'grounded', z: Impedance, assumption?: string } | { kind: 'ungrounded' | 'none' } | { kind: 'unknown', reason: string },
 *   transformerZero: (xfmr: any) => { ok: true, windings: Winding[], zt: Impedance[], assumptions: string[], star?: Impedance[], sRefMVA?: number, grounding?: { z: Impedance, kva: number } } | { ok: false, reason: string }
 * }} ZeroAdapter
 * @typedef {{ z: Impedance | null, open: boolean, voltageKV: number, assumptions: string[] }} ZeroSolution
 * @typedef {{ solutions: Map<string, ZeroSolution>, notes: Map<string, string> }} ZeroResult
 */

const finite = (/** @type {unknown} */ value) => typeof value === 'number' && Number.isFinite(value);
const isGrounded = (/** @type {WindingKind} */ kind) => kind === 'wye-grounded' || kind === 'zigzag';
const normalizePort = (/** @type {unknown} */ port) => (finite(Number(port)) ? Number(port) : 0);

/**
 * @param {any[]} comps unique components (one per id)
 * @param {ZeroAdapter} adapter
 * @param {{ baseMVA?: number }} [options]
 * @returns {ZeroResult}
 */
export function solveZeroSequenceNetwork(comps, adapter, options = {}) {
  const baseMVA = finite(options.baseMVA) && /** @type {number} */ (options.baseMVA) > 0 ? /** @type {number} */ (options.baseMVA) : DEFAULT_BASE_MVA;
  /** @type {ZeroResult} */
  const result = { solutions: new Map(), notes: new Map() };
  for (const { nodeList, sources, seeds, regionEdges } of findRegions(comps, adapter, true)) {
    const outcome = solveZeroRegion(comps, adapter, baseMVA, nodeList, sources, regionEdges, seeds);
    if (typeof outcome === 'string') {
      nodeList.forEach(i => result.notes.set(comps[i].id, outcome));
    } else if (outcome) {
      outcome.forEach((solution, i) => result.solutions.set(comps[i].id, solution));
    }
  }
  return result;
}

/**
 * @param {any[]} comps
 * @param {ZeroAdapter} adapter
 * @param {number} baseMVA
 * @param {number[]} nodeList
 * @param {number[]} sources
 * @param {import('./shortCircuitNetwork.mjs').RegionEdge[]} regionEdges
 * @param {number[]} [seeds] nodes that seed the voltage levels (the sources, or converters when there are none)
 * @returns {Map<number, ZeroSolution> | string | null} null when the region has nothing that makes zero sequence differ from positive
 */
function solveZeroRegion(comps, adapter, baseMVA, nodeList, sources, regionEdges, seeds = sources) {
  const volts = assignVoltages(comps, adapter, nodeList, seeds, regionEdges);
  if (typeof volts === 'string') return volts;
  const slot = new Map();
  nodeList.forEach((i, k) => slot.set(i, k));
  const parent = Array.from({ length: nodeList.length * SLOTS }, (_, i) => i);
  const inOf = (/** @type {number} */ i) => /** @type {number} */ (slot.get(i)) * SLOTS;
  const outOf = (/** @type {number} */ i) => inOf(i) + 1;
  const auxOf = (/** @type {number} */ i) => inOf(i) + 2;
  const centerOf = (/** @type {number} */ i) => inOf(i) + 3;
  // Only a three-winding transformer uses its third terminal and star centre; fold them away elsewhere.
  /** @type {Set<number>} */
  const threeWinding = new Set();
  for (const i of nodeList) {
    const model = adapter.isTransformer(comps[i]) ? adapter.transformerZero(comps[i]) : null;
    if (model?.ok && model.star && model.sRefMVA) threeWinding.add(i);
    else { union(parent, auxOf(i), inOf(i)); union(parent, centerOf(i), inOf(i)); }
  }
  /** @param {number} i @param {number} port */
  const terminalOf = (i, port) => (port === 0 ? inOf(i) : port === 2 ? auxOf(i) : outOf(i));
  /** @param {number} i */
  const feedPortFor = i => {
    const ports = regionEdges.filter(edge => edge.d === i && !edge.reversed).map(edge => portOrDefault(edge.connection?.targetPort, 0));
    return ports.length ? Math.min(...ports) : 0;
  };
  /** @param {import('./shortCircuitNetwork.mjs').RegionEdge} edge */
  const upTerminal = edge => (threeWinding.has(edge.u)
    ? terminalOf(edge.u, portOrDefault(edge.reversed ? edge.connection?.targetPort : edge.connection?.sourcePort, 1))
    : outOf(edge.u));
  /** @param {import('./shortCircuitNetwork.mjs').RegionEdge} edge */
  const downTerminal = edge => (threeWinding.has(edge.d) ? terminalOf(edge.d, portOrDefault(edge.connection?.targetPort, 0)) : inOf(edge.d));
  const zBase = (/** @type {number} */ i) => {
    const kv = /** @type {number} */ (volts.get(i));
    return (kv * kv) / baseMVA;
  };
  /** @type {Array<{ p: number, q: number, z: Impedance }>} */
  const branches = [];
  /** @type {Array<{ node: number, z: Impedance }>} */
  const shunts = [];
  /** @type {Set<string>} */
  const assumptions = new Set(['Cable and busway zero-sequence impedance is taken equal to positive-sequence unless a zero-sequence value is entered.']);
  let differs = false;
  const connect = (/** @type {number} */ p, /** @type {number} */ q, /** @type {Impedance} */ z) => {
    if (!finite(z.r) || !finite(z.x)) return false;
    if (Math.hypot(z.r, z.x) < 1e-12) union(parent, p, q); else branches.push({ p, q, z });
    return true;
  };

  for (const i of nodeList) {
    const comp = comps[i];
    if (adapter.isTransformer(comp)) {
      differs = true;
      const model = adapter.transformerZero(comp);
      if (!model.ok) return `${model.reason}`;
      model.assumptions.forEach(note => assumptions.add(note));
      if (model.grounding) {
        // A zig-zag or grounding bank: a shunt to ground at the bus it hangs on, with no series path.
        const z = { r: model.grounding.z.r * (baseMVA / (model.grounding.kva / 1000)), x: model.grounding.z.x * (baseMVA / (model.grounding.kva / 1000)) };
        if (!finite(z.r) || !finite(z.x) || Math.hypot(z.r, z.x) < 1e-12) return 'A grounding transformer has no usable zero-sequence impedance.';
        shunts.push({ node: inOf(i), z });
        continue;
      }
      if (model.star && model.sRefMVA) {
        // Three windings: each grounded wye joins its terminal to a star centre through Z_w + 3 Z_n;
        // each delta ties the centre to ground through Z_w; an ungrounded wye does neither.
        for (let w = 0; w < 3; w += 1) {
          const winding = model.windings[w];
          const star = model.star[w];
          if (!winding || !star) return 'A three-winding transformer is missing winding data.';
          const toSystem = baseMVA / model.sRefMVA;
          const zStar = { r: star.r * toSystem, x: star.x * toSystem };
          if (isGrounded(winding.kind)) {
            const neutral = winding.znOhm * 3 / ((winding.kv * winding.kv) / baseMVA);
            if (!connect(terminalOf(i, w), centerOf(i), { r: zStar.r + neutral, x: zStar.x })) return 'A transformer in this network has non-numeric impedance.';
          } else if (winding.kind === 'delta') {
            shunts.push({ node: centerOf(i), z: zStar });
          }
          if (winding.kind === 'zigzag') assumptions.add('A zig-zag winding is treated as a grounded wye for zero sequence.');
        }
        continue;
      }
      const inbound = regionEdges.find(edge => edge.d === i && !edge.reversed);
      const inPort = inbound ? normalizePort(inbound.connection?.targetPort) : 0;
      const outPort = inPort === 0 ? 1 : 0;
      const win = model.windings;
      if (!win[inPort] || !win[outPort] || !model.zt[outPort]) return 'A transformer in this network is missing winding data.';
      // Each side is per unit on the voltage of the network it is wired to, which can differ a little from
      // the winding's rating. The impedance seen from the other side is carried across the rated ratio.
      const outbound = regionEdges.find(edge => edge.u === i);
      const inBase = zBase(i);
      const outBase = outbound ? zBase(outbound.d) : (win[outPort].kv * win[outPort].kv) / baseMVA;
      const scale = (/** @type {Winding} */ w) => (w === win[inPort] ? inBase : outBase);
      const zt = model.zt[outPort];
      const ztPu = { r: zt.r / outBase, x: zt.x / outBase };
      const toIn = (win[inPort].kv / win[outPort].kv) ** 2 / inBase;
      const gIn = isGrounded(win[inPort].kind);
      const gOut = isGrounded(win[outPort].kind);
      const nIn = gIn ? win[inPort].znOhm * 3 / scale(win[inPort]) : 0;
      const nOut = gOut ? win[outPort].znOhm * 3 / scale(win[outPort]) : 0;
      if (win[inPort].kind === 'zigzag' || win[outPort].kind === 'zigzag') {
        assumptions.add('A zig-zag winding is treated as a grounded wye for zero sequence.');
      }
      if (gIn && gOut) {
        if (!connect(inOf(i), outOf(i), { r: ztPu.r + nIn + nOut, x: ztPu.x })) return 'A transformer in this network has non-numeric impedance.';
      } else if (gIn) {
        shunts.push({ node: inOf(i), z: { r: zt.r * toIn + nIn, x: zt.x * toIn } });
      } else if (gOut) {
        shunts.push({ node: outOf(i), z: { r: ztPu.r + nOut, x: ztPu.x } });
      }
      continue;
    }
    const own = adapter.ownZeroImpedance(comp);
    if (sources.includes(i)) {
      const zero = adapter.sourceZero(comp);
      union(parent, inOf(i), outOf(i));
      if (zero.kind === 'unknown') return zero.reason;
      if (zero.kind === 'grounded') {
        if (zero.assumption) assumptions.add(zero.assumption);
        const z = { r: (zero.z.r + own.r) / zBase(i), x: (zero.z.x + own.x) / zBase(i) };
        if (!finite(z.r) || !finite(z.x) || Math.hypot(z.r, z.x) < 1e-12) return 'A source in this network has no usable zero-sequence impedance.';
        shunts.push({ node: outOf(i), z });
      } else if (zero.kind === 'ungrounded') {
        differs = true;
      }
      continue;
    }
    if (!connect(inOf(i), outOf(i), { r: own.r / zBase(i), x: own.x / zBase(i) })) return 'A component in this network has a non-numeric impedance.';
  }
  for (const edge of regionEdges) {
    const z = adapter.connectionZeroImpedance(edge.connection, comps[edge.u], comps[edge.d]);
    const scale = threeWinding.has(edge.d) && !adapter.isTransformer(comps[edge.u]) ? zBase(edge.u) : zBase(edge.d);
    if (!connect(upTerminal(edge), downTerminal(edge), { r: z.r / scale, x: z.x / scale })) return 'A connection in this network has a non-numeric impedance.';
  }
  if (!differs) return null;

  // Islands: nodes still joined after the windings have blocked what they block.
  /** @type {Map<number, number>} */
  const dense = new Map();
  for (let k = 0; k < nodeList.length * SLOTS; k += 1) {
    const root = find(parent, k);
    if (!dense.has(root)) dense.set(root, dense.size);
  }
  const row = (/** @type {number} */ k) => /** @type {number} */ (dense.get(find(parent, k)));
  const island = Array.from({ length: dense.size }, (_, i) => i);
  branches.forEach(branch => union(island, row(branch.p), row(branch.q)));
  /** @type {Map<number, number[]>} */
  const islandNodes = new Map();
  for (let k = 0; k < dense.size; k += 1) {
    const root = find(island, k);
    if (!islandNodes.has(root)) islandNodes.set(root, []);
    /** @type {number[]} */ (islandNodes.get(root)).push(k);
  }
  const grounded = new Set(shunts.map(shunt => find(island, row(shunt.node))));
  /** @type {Map<number, { re: Float64Array, im: Float64Array, local: Map<number, number>, size: number } | null>} */
  const inverses = new Map();
  for (const [root, members] of islandNodes) {
    if (!grounded.has(root)) { inverses.set(root, null); continue; }
    if (members.length > MAX_NETWORK_NODES) return `A zero-sequence island has ${members.length} nodes, more than the ${MAX_NETWORK_NODES} the solver handles.`;
    const local = new Map(members.map((k, n) => [k, n]));
    const size = members.length;
    const yr = new Float64Array(size * size);
    const yi = new Float64Array(size * size);
    const stamp = (/** @type {number} */ a, /** @type {number} */ b, /** @type {Impedance} */ z) => {
      const d = z.r * z.r + z.x * z.x;
      const gr = z.r / d;
      const gi = -z.x / d;
      yr[a * size + a] += gr; yi[a * size + a] += gi;
      if (b >= 0) {
        yr[b * size + b] += gr; yi[b * size + b] += gi;
        yr[a * size + b] -= gr; yi[a * size + b] -= gi;
        yr[b * size + a] -= gr; yi[b * size + a] -= gi;
      }
    };
    branches.forEach(branch => {
      const a = row(branch.p);
      const b = row(branch.q);
      if (a !== b && find(island, a) === root) stamp(/** @type {number} */ (local.get(a)), /** @type {number} */ (local.get(b)), branch.z);
    });
    shunts.forEach(shunt => {
      const a = row(shunt.node);
      if (find(island, a) === root) stamp(/** @type {number} */ (local.get(a)), -1, shunt.z);
    });
    const inverse = invertComplexMatrix(size, yr, yi);
    if (!inverse) return 'The zero-sequence equations are singular.';
    inverses.set(root, { ...inverse, local, size });
  }

  /** @type {Map<number, ZeroSolution>} */
  const out = new Map();
  for (const i of nodeList) {
    const k = row(threeWinding.has(i) ? terminalOf(i, feedPortFor(i)) : outOf(i));
    const root = find(island, k);
    const inverse = inverses.get(root);
    const base = { voltageKV: /** @type {number} */ (volts.get(i)), assumptions: [...assumptions] };
    if (!inverse) { out.set(i, { ...base, z: null, open: true }); continue; }
    const n = /** @type {number} */ (inverse.local.get(k));
    const scale = zBase(i);
    out.set(i, { ...base, open: false, z: { r: inverse.re[n * inverse.size + n] * scale, x: inverse.im[n * inverse.size + n] * scale } });
  }
  return out;
}
