import assert from 'node:assert/strict';
import { it } from 'node:test';
import { findLayoutProblems } from '../src/components/svgLayoutCheck.mjs';
import { toMarkup } from '../src/components/svgKit.mjs';
import { networkPictureNode, pictureRows } from '../src/network-studies/networkPicture.mjs';
import { branchLoadings, loadFlowPicture, loadingBarRows, loadingStatus } from '../src/network-studies/loadFlowView.mjs';
import { exampleNetwork, transformerOhms, typedNetworkModel } from '../analysis/typedNetwork.mjs';
import { runLoadFlow } from '../analysis/loadFlow.js';

const widths = [280, 320, 500, 640];

it('draws a network from the source down without words running into each other', () => {
  const chain = count => ({
    title: 'Network', roots: ['b0'],
    nodes: Array.from({ length: count }, (_, i) => ({ id: `b${i}`, name: i % 2 ? `SWITCHBOARD-WITH-A-LONG-NAME-${i}` : `B${i}`, kind: i ? 'bus' : 'utility', text: '0.912 pu, 1,234.5 kW', status: ['pass', 'warn', 'fail', 'na'][i % 4] })),
    links: Array.from({ length: count - 1 }, (_, i) => ({ id: `l${i}`, from: `b${i}`, to: `b${i + 1}`, text: `CBL-WITH-A-VERY-LONG-TAG-${i}: 1,234.5 A, 104%`, status: 'fail' })),
  });
  for (const width of widths) {
    for (const count of [1, 2, 5, 12]) assert.deepEqual(findLayoutProblems(networkPictureNode(chain(count), { width })), [], `${count} buses at ${width} px`);
    assert.deepEqual(findLayoutProblems(networkPictureNode({ title: 'Nothing', nodes: [], links: [] }, { width })), []);
  }
});

it('names a line that closes a loop and keeps the worst of a big network', () => {
  const nodes = ['a', 'b', 'c'].map(id => ({ id, name: id.toUpperCase() }));
  const { rows } = pictureRows({ title: '', nodes, links: [['a', 'b'], ['b', 'c'], ['a', 'c']].map(([from, to]) => ({ id: from + to, from, to, text: `${from}${to}` })), roots: ['a'] });
  assert.deepEqual(rows.map(row => [row.node.id, row.depth, row.ties]), [['a', 0, []], ['b', 1, []], ['c', 2, ['ac to A']]]);
  const many = Array.from({ length: 200 }, (_, i) => ({ id: `n${i}`, name: `N${i}`, status: i === 150 ? 'fail' : 'pass' }));
  const big = pictureRows({ title: '', nodes: many, links: many.slice(1).map((node, i) => ({ id: `l${i}`, from: 'n0', to: node.id })), roots: ['n0'], most: 20 });
  assert.equal(big.rows.length + big.hidden, 200);
  assert.ok(big.rows.some(row => row.node.id === 'n150'), 'the failing bus stays in the picture');
});

it('solves a typed cable as worked out by hand', () => {
  // #4 copper, 150 ft, Table 9 in PVC: R = 0.31 x 0.15 = 0.0465 ohm, X = 0.048 x 0.15 = 0.0072 ohm.
  // 40 kW at 0.85: I = 40000 / (1.732 x 480 x 0.85) = 56.6 A. Drop = 1.732 x 56.6 x (0.0465 x 0.85 + 0.0072 x 0.527)
  // = 4.25 V = 0.885%. At the lower voltage the current rises by as much: 0.89%, so 0.9911 pu and 57.1 A.
  // Table 310.16 gives 85 A at 75 °C: 57.1 / 85 = 67%.
  const { model, problems } = typedNetworkModel({ sourceName: 'MCC', sourceKV: '0.48', circuits: [{ from: 'MCC', to: 'P-1', kind: 'cable', size: '#4 AWG', material: 'Copper', sets: '1', lengthFt: '150', loadKw: '40', powerFactor: '0.85' }] });
  assert.deepEqual(problems, []);
  const result = runLoadFlow(model, { baseMVA: 100, balanced: true });
  const motor = result.buses.find(bus => bus.id === 'p-1');
  assert.ok(Math.abs(motor.Vm - 0.9911) < 0.0002, `${motor.Vm}`);
  const [branch] = branchLoadings(result, { typed: true });
  assert.ok(Math.abs(branch.amps - 57.1) < 0.1 && Math.abs(branch.loadingPct - 67.2) < 0.3);
  assert.equal(branch.ratingA.toFixed(0), '85');
  assert.match(branch.basis, /Table 310\.16/);
});

it('turns percent impedance into ohms and spreads the voltages', () => {
  // 500 kVA, 5%, X/R 4 at 4.16 kV: Z = 0.05 x 4.16² / 0.5 = 1.7306 ohm; R = Z / sqrt(17) = 0.4197 ohm.
  const { r, x } = transformerOhms(5, 4, 500, 4.16);
  assert.ok(Math.abs(Math.hypot(r, x) - 1.73056) < 1e-4 && Math.abs(r - 0.41972) < 1e-4);
  const network = exampleNetwork();
  // The rows may come in any order.
  const { model } = typedNetworkModel({ ...network, circuits: [...network.circuits].reverse() });
  assert.deepEqual(Object.fromEntries(model.buses.map(bus => [bus.label, bus.baseKV])), { Utility: 4.16, 'SWBD-1': 0.48, 'MCC-1': 0.48, 'P-1': 0.48 });
  assert.equal(runLoadFlow(model, {}).converged, true);
});

it('says which typed value is missing or wrong, and where', () => {
  const circuit = { from: 'MCC', to: 'P-1', kind: 'cable', size: '#4 AWG', material: 'Copper', sets: '1', lengthFt: '150', loadKw: '40', powerFactor: '0.85' };
  const fields = (more, extra = []) => typedNetworkModel({ sourceName: 'MCC', sourceKV: '0.48', circuits: [{ ...circuit, ...more }, ...extra] }).problems.map(problem => `${problem.row}:${problem.field}`);
  assert.deepEqual(fields({ lengthFt: '' }), ['0:lengthFt']);
  assert.deepEqual(fields({ to: 'mcc' }), ['0:to']);
  assert.deepEqual(fields({ powerFactor: '1.2' }), ['0:powerFactor']);
  assert.deepEqual(fields({ size: '#14 AWG', material: 'Aluminum' }), ['0:size'], 'Table 9 has no aluminum 14 AWG');
  assert.deepEqual(fields({}, [{ ...circuit, from: 'X', to: 'Y' }]), ['1:from']);
  assert.deepEqual(fields({}, [{ from: 'MCC', to: 'P-1', kind: 'transformer', kva: 100, impedancePct: 5, xr: 3, secondaryKV: 0.208 }]), ['1:secondaryKV']);
  assert.deepEqual(typedNetworkModel({ sourceKV: '', circuits: [] }).problems.map(problem => problem.row), [-1, -1]);
});

it('never calls an estimate a pass, and draws every verdict', () => {
  const lines = [{ id: 'C1', from: 'a', to: 'b', amps: 40 }, { id: 'C2', from: 'a', to: 'c', amps: 90 }, { id: 'T1', from: 'a', to: 'd', amps: 10, loadingPct: 104, componentType: 'transformer' }, { id: 'F1', from: 'a', to: 'e', amps: 12 }];
  const result = { buses: [{ id: 'a', type: 'slack', Vm: 1 }, { id: 'b', Vm: 0.96 }, { id: 'c', Vm: 0.94, terminalOf: ['m'], displayLabel: 'P-1 terminals' }, { id: 'd', Vm: 1 }, { id: 'e', status: 'de-energized' }], lines };
  const branches = branchLoadings(result, { cables: [{ tag: 'C1', conductor_size: '#4 AWG', parallel_count: 2 }, { tag: 'C2', conductor_size: '#4 AWG' }] });
  // 90 / 85 = 105.9%, 104% from the study, 40 / (2 x 85) = 23.5%, and a fuse with nothing to compare.
  assert.deepEqual(branches.map(branch => [branch.name, branch.loadingPct && Math.round(branch.loadingPct), loadingStatus(branch)]), [['C2', 106, 'warn'], ['T1', 104, 'fail'], ['C1', 24, 'info'], ['F1', null, 'na']]);
  assert.deepEqual(loadingBarRows(branches).map(row => row.badgeLabel), ['Above the table value', undefined, 'Estimate', 'No rating']);
  assert.ok(loadingBarRows(branches, { stale: true }).every(row => row.status === 'na'));
  const picture = loadFlowPicture(result, { components: [{ id: 'm', type: 'motor' }], branches });
  assert.deepEqual(picture.nodes.map(node => [node.name, node.kind, node.status]), [['a', 'utility', 'pass'], ['b', 'bus', 'warn'], ['P-1', 'motor', 'fail'], ['d', 'bus', 'pass'], ['e', 'bus', 'na']]);
  assert.match(toMarkup(networkPictureNode(picture, { width: 400 })), /De-energized/);
  for (const width of widths) assert.deepEqual(findLayoutProblems(networkPictureNode(picture, { width })), []);
});
