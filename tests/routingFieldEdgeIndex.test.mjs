/**
 * prepareBaseGraph finds each node's field-edge neighbours with a uniform grid
 * instead of comparing every pair of nodes. The grid must give exactly the graph
 * the all-pairs scan gave: the same maxFieldNeighbors nearest nodes, with ties
 * broken by node order (the scan's stable sort), so routes do not change.
 * Every node of a regular tray grid has its 8th and 9th nearest candidates tied.
 * Covers both the module router and the worker copy.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { CableRoutingSystem as ModuleRouter } from '../src/routing/cableRoutingSystem.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const workerCode = readFileSync(join(__dirname, '..', 'routeWorker.js'), 'utf8');
const WorkerRouter = new Function('self', `${workerCode}\nreturn CableRoutingSystem;`)({ postMessage: () => {} });
const engines = [['module', ModuleRouter], ['worker', WorkerRouter]];

// The all-pairs scan prepareBaseGraph used before the grid (reference only).
function allPairsCandidates(graph, nodeIds) {
  const candidates = {};
  nodeIds.forEach(id => { candidates[id] = []; });
  for (let i = 0; i < nodeIds.length; i++) {
    for (let j = i + 1; j < nodeIds.length; j++) {
      const id1 = nodeIds[i];
      const id2 = nodeIds[j];
      const owner1 = graph.nodes[id1].owner;
      const isSameTray = owner1 != null && owner1 === graph.nodes[id2].owner;
      if (graph.edges[id1][id2] || isSameTray) continue;
      const dist = this.manhattanDistance(graph.nodes[id1].point, graph.nodes[id2].point);
      if (dist > this.maxFieldEdge) continue;
      candidates[id1].push({ id: id2, dist });
      candidates[id2].push({ id: id1, dist });
    }
  }
  return candidates;
}

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

const tray = (id, s, e) => ({
  tray_id: id, start_x: s[0], start_y: s[1], start_z: s[2], end_x: e[0], end_y: e[1], end_z: e[2],
  width: 12, height: 4
});

function gridTrays(n, spacing, z = 10) {
  const trays = [];
  let id = 0;
  for (let i = 0; i <= n; i++) {
    for (let j = 0; j < n; j++) trays.push(tray(`V${id++}`, [i * spacing, j * spacing, z], [i * spacing, (j + 1) * spacing, z]));
  }
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i < n; i++) trays.push(tray(`H${id++}`, [i * spacing, j * spacing, z], [(i + 1) * spacing, j * spacing, z]));
  }
  return trays;
}

// Random 3D trays on a 25 ft lattice, some starts 0.05/0.1/0.15 ft off another tray.
function randomTrays(seed, count = 120) {
  const r = rng(seed);
  const trays = [];
  for (let k = 0; k < count; k++) {
    const start = [Math.round(r() * 40) * 25, Math.round(r() * 40) * 25, [0, 10, 20][k % 3]];
    const end = [...start];
    end[k % 3] += [25, 50, 100][k % 3];
    start[0] += [0, 0.05, 0.1, 0.15][k % 4];
    trays.push(tray(`R${k}`, start, end));
  }
  return trays;
}

// A dense field of short trays plus a few far away, so the far nodes outgrow
// the grid search and scan every node.
function outlierTrays() {
  const r = rng(4);
  const trays = [];
  for (let k = 0; k < 600; k++) {
    const x = r() * 1000;
    const y = r() * 1000;
    trays.push(tray(`P${k}`, [x, y, 0], [x + 3, y, 0]));
  }
  for (let k = 0; k < 3; k++) trays.push(tray(`U${k}`, [6000 + k * 40, 500, 0], [6000 + k * 40, 510, 0]));
  return trays;
}

function build(Router, trays, options, { reference = false } = {}) {
  const router = new Router(options);
  trays.forEach(t => router.addTraySegment({ ...t }));
  let allPairsCalls = 0;
  if (reference) {
    router._fieldEdgeCandidates = allPairsCandidates;
  } else {
    assert.equal(typeof router._fieldEdgeCandidates, 'function', 'grid neighbour search present');
    const scan = router._fieldEdgeCandidatesAllPairs.bind(router);
    router._fieldEdgeCandidatesAllPairs = (...args) => { allPairsCalls++; return scan(...args); };
  }
  router.prepareBaseGraph();
  return { router, allPairsCalls };
}

// Every edge in insertion order (Dijkstra visits them in this order).
const edgeList = graph => Object.entries(graph.edges).flatMap(([a, out]) =>
  Object.entries(out).map(([b, e]) => `${a}|${b}|${e.type}|${e.trayId ?? ''}|${e.weight}`));

function assertSameGraph(Router, trays, options, { expectAllPairs = false } = {}) {
  const ref = build(Router, trays, options, { reference: true }).router;
  const { router, allPairsCalls } = build(Router, trays, options);
  assert.equal(allPairsCalls, expectAllPairs ? 1 : 0, 'all-pairs scan used only for inputs the grid cannot bound');
  assert.deepEqual(Object.keys(router.baseGraph.nodes), Object.keys(ref.baseGraph.nodes));
  const fieldEdges = edgeList(ref.baseGraph).filter(e => e.includes('|field|')).length;
  assert.ok(fieldEdges > 0 || trays.length < 2, 'network has field edges to compare');
  assert.deepEqual(edgeList(router.baseGraph), edgeList(ref.baseGraph));
  return { ref, router };
}

describe('routing graph field-edge neighbour search', () => {
  for (const [name, Router] of engines) {
    it(`${name}: regular grids with tied neighbours give the all-pairs graph`, () => {
      for (const spacing of [10, 20, 50, 100, 1000]) assertSameGraph(Router, gridTrays(6, spacing), {});
      // Edges exactly maxFieldEdge long are kept (the scan excluded only longer ones).
      for (const spacing of [7, 0.1, 33.3]) {
        assertSameGraph(Router, gridTrays(5, spacing, 0), { maxFieldEdge: spacing });
        assertSameGraph(Router, gridTrays(5, spacing, 0), { maxFieldEdge: spacing, maxFieldNeighbors: 2 });
      }
    });

    it(`${name}: random 3D networks with near-touching ends give the all-pairs graph and routes`, () => {
      for (const seed of [1, 2, 3, 4, 5]) {
        for (const options of [{ maxFieldEdge: 100 }, {}, { maxFieldEdge: 60, maxFieldNeighbors: 3 }]) {
          const { ref, router } = assertSameGraph(Router, randomTrays(seed), options);
          const r = rng(seed + 100);
          for (let k = 0; k < 5; k++) {
            const start = [r() * 1000, r() * 1000, 0];
            const end = [r() * 1000, r() * 1000, 0];
            assert.deepEqual(router.calculateRoute(start, end, 0.5, ''), ref.calculateRoute(start, end, 0.5, ''));
          }
        }
      }
    });

    it(`${name}: far outliers and odd coordinates give the all-pairs graph`, () => {
      assertSameGraph(Router, outlierTrays(), { maxFieldEdge: 20000 });
      const row = gridTrays(4, 10, 0);
      assertSameGraph(Router, row.map(t => ({ ...t, start_x: String(t.start_x) })), {});
      assertSameGraph(Router, row.map((t, k) => (k === 3 ? { ...t, start_y: NaN } : t)), {}, { expectAllPairs: true });
      assertSameGraph(Router, row.map((t, k) => (k === 3 ? { ...t, end_z: Infinity } : t)), {}, { expectAllPairs: true });
    });

    it(`${name}: a 1,012-tray grid builds in seconds, not the ~50 s of the all-pairs scan`, () => {
      const trays = gridTrays(22, 20);
      const router = new Router({});
      trays.forEach(t => router.addTraySegment(t));
      const t0 = performance.now();
      router.prepareBaseGraph();
      const ms = performance.now() - t0;
      assert.equal(Object.keys(router.baseGraph.nodes).length, 7828);
      assert.ok(ms < 15000, `prepareBaseGraph took ${Math.round(ms)} ms`);
    });
  }
});
