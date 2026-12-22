// Load flow must follow the switch positions the one-line shows, as the short-circuit study does. An open
// device joins nothing, and a bus no closed path reaches is reported as de-energized, with no voltage.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildLoadFlowModel } from '../../analysis/loadFlowModel.js';
import { runLoadFlow } from '../../analysis/loadFlow.js';
import { renderLoadFlowResultsHtml } from '../../analysis/loadFlowResultsRenderer.js';
import { runMonteCarloLoadFlow } from '../../analysis/probabilisticLoadFlow.mjs';
import { runQuasiDynamic } from '../../analysis/quasiDynamic.mjs';
import { buildOpfProjectInputs, buildVoltageStabilityProjectInputs } from '../../analysis/advancedStudyProjectInputs.mjs';
import { buildStudyAlerts } from '../../src/one-line/studyAlertsModel.mjs';
import { applyLoadFlowResultsToDiagram } from '../../src/one-line/studyResultProjection.mjs';
import { isUsableLoadFlowResult, validateLoadFlowModel } from '../../studies/loadFlow.js';

const near = (actual, expected, tolerance, message) => assert.ok(
  Math.abs(actual - expected) <= tolerance,
  `${message}: expected ${expected}, got ${actual}`
);
const wire = (target, sourcePort = 0) => ({ target, sourcePort });
const bus = (id, kv, connections = []) => ({ id, type: 'bus', subtype: 'bus_Bus', label: id, baseKV: kv, connections });
const breaker = (id, target, fields = {}) => ({ id, type: 'breaker', subtype: 'breaker_lv_cb', label: id, ...fields, connections: [wire(target, 1)] });
const transformer = (id, target) => ({
  id, type: 'transformer', subtype: 'transformer_two_winding', kva: 1500, percent_z: 5.75, xr_ratio: 6,
  volts_primary: 13800, volts_secondary: 480, connections: [wire(target, 1)]
});
const load = (id, kw, kvar) => ({ id, type: 'static_load', subtype: 'static_load_static_load', label: id, load: { kw, kvar }, connections: [] });
const drawing = components => ({ activeSheet: 0, sheets: [{ name: 'Sheet 1', components }] });

/** Main-tie-main: 1000 kW + 500 kvar on bus A behind T1, 200 kW + 100 kvar on bus B behind T2. */
const mainTieMain = ({ tie = {}, mainB = {} } = {}) => drawing([
  { id: 'U', type: 'utility_source', subtype: 'utility_source_utility', connections: [wire('MV')] },
  bus('MV', 13.8, [wire('T1'), wire('T2')]),
  transformer('T1', 'A'), transformer('T2', 'B0'),
  bus('B0', 0.48, [wire('MB')]), breaker('MB', 'B', mainB),
  bus('A', 0.48, [wire('TIE'), wire('LA')]), breaker('TIE', 'B', tie), bus('B', 0.48, [wire('LB')]),
  load('LA', 1000, 500), load('LB', 200, 100)
]);
const solve = (oneLine, options) => {
  const result = runLoadFlow(buildLoadFlowModel(oneLine, options), { baseMVA: 10 });
  const byId = Object.fromEntries(result.buses.map(row => [row.id, row]));
  const flow = id => result.lines.find(line => line.id === id);
  return { result, byId, flow };
};

describe('open devices in load flow', () => {
  it('splits a double-ended board when the tie is open', () => {
    const { result, byId, flow } = solve(mainTieMain({ tie: { state: 'open' } }));
    assert.equal(result.converged, true);
    // T1 on its own 1.5 MVA: r = 0.0575/√37 = 0.009453, x = 0.056718, P = 0.66667, Q = 0.33333.
    // V² = (0.949584 + √(0.949584² - 4 x 0.0018368)) / 2 = 0.947646, V = 0.97347.
    // Loss = (P² + Q²)/V² x r x 1500 = 8.31 kW, so T1 takes 1008.3 kW, 1148.5 kVA, 76.6 %.
    near(byId.A.Vm, 0.97347, 2e-5, 'bus A');
    near(flow('T1').P, 1008.3, 0.05, 'T1 kW');
    near(flow('T1').loadingPct, 76.6, 0.05, 'T1 loading');
    // T2: P = 0.13333, Q = 0.06667: V = 0.99491, loss 0.32 kW.
    near(byId.B.Vm, 0.99491, 2e-5, 'bus B');
    near(flow('T2').P, 200.3, 0.05, 'T2 kW');
    assert.ok(result.warnings.some(text => /Open in the one-line.*TIE/.test(text)));
  });

  it('shares the load when the tie is closed', () => {
    const { flow } = solve(mainTieMain({ tie: { state: 'closed' } }));
    near(flow('T1').P, flow('T2').P, 0.01, 'equal transformers');
    near(flow('T1').P, 602.9, 0.1, 'half of 1200 kW and losses');
  });

  it('reads the state the way the other studies do', () => {
    const tieFlow = (tie, options) => solve(mainTieMain({ tie }), options).flow('TIE');
    assert.equal(tieFlow({ normally_open: true }), undefined, 'marked normally open');
    assert.equal(tieFlow({ props: { service_status: 'open' } }), undefined, 'service status');
    assert.ok(tieFlow({ normally_open: true, props: { state: 'closed' } }), 'an explicit state wins');
    const perState = { operatingStates: { emergency: { state: 'open' } } };
    assert.ok(tieFlow(perState), 'closed in the normal state');
    assert.equal(tieFlow(perState, { operatingState: 'emergency' }), undefined, 'open in the emergency state');
  });

  it('reports a bus with every feed open as de-energized', () => {
    const { result, byId } = solve(mainTieMain({ tie: { state: 'open' }, mainB: { state: 'open' } }));
    assert.equal(result.converged, true);
    assert.equal(byId.B.status, 'de-energized');
    assert.equal(['Vm', 'Va', 'voltageKV', 'voltageV'].some(field => field in byId.B), false, 'no voltage at all');
    assert.equal(byId.B.unservedKW, 200);
    assert.equal(result.summary.totalLoadKW, 1000);
    assert.equal(result.summary.unservedLoadKW, 200);
    assert.deepEqual(result.buses.map(row => row.id), ['MV', 'B0', 'A', 'B'], 'drawing order');
    near(byId.A.Vm, 0.97347, 2e-5, 'the live side is still solved');
    assert.ok(result.warnings.some(text => /De-energized, no closed path from a source: B \(200\.0 kW not served\)/.test(text)));
  });

  it('does not take a bus as the source when the only source is switched off', () => {
    const { result, byId } = solve(drawing([
      { id: 'U', type: 'utility_source', connections: [wire('MAIN')] },
      breaker('MAIN', 'A', { state: 'open' }), bus('A', 0.48, [wire('F')]),
      { id: 'F', type: 'cable', impedance: { r: 0.01, x: 0.01 }, connections: [wire('B')] },
      bus('B', 0.48, [wire('L')]), load('L', 100, 0)
    ]));
    assert.deepEqual([byId.A.status, byId.B.status], ['de-energized', 'de-energized']);
    assert.equal(result.summary.totalGenKW, 0);
    assert.equal(isUsableLoadFlowResult(result), false, 'nothing was solved');
  });

  it('gives a part behind an open tie its own source even when another bus is set as the slack', () => {
    const { byId } = solve(drawing([
      { ...bus('A', 0.48, [wire('TIE')]), busType: 'slack' }, breaker('TIE', 'B', { state: 'open' }),
      bus('B', 0.48, [wire('L')]), load('L', 100, 0),
      { id: 'G', type: 'generator', subtype: 'generator_synchronous', connections: [wire('B')] }
    ]));
    assert.equal(byId.B.status, undefined);
    assert.equal(byId.B.type, 'slack');
  });

  it('names the load left behind an open feeder breaker', () => {
    const { result } = solve(drawing([
      { id: 'U', type: 'utility_source', connections: [wire('A')] }, bus('A', 0.48, [wire('FB'), wire('L2')]),
      breaker('FB', 'L1', { state: 'open' }), load('L1', 100, 0), load('L2', 50, 0)
    ]));
    assert.equal(result.summary.totalLoadKW, 50);
    assert.ok(result.warnings.some(text => /no bus on their side of an open device: L1/.test(text)));
  });

  it('says a bus is not solved, rather than de-energized, when the model has no branch for its closed feed', () => {
    const result = runLoadFlow({
      buses: [{ id: 'A', busType: 'slack', baseKV: 0.48, connections: [] }, { id: 'LV', baseKV: 0.48, load: { kw: 100, kvar: 0 }, feedNotModelled: true, connections: [] }],
      branches: []
    }, { baseMVA: 10 });
    assert.equal(result.buses.find(row => row.id === 'LV').status, 'not-solved');
    assert.ok(result.warnings.some(text => /Not solved: LV .*could not follow the path/.test(text)));
  });

  it('warns when an inverter is all that is left on a switched-off part', () => {
    const { result } = solve(drawing([
      { id: 'U', type: 'utility_source', connections: [wire('A')] }, bus('A', 0.48, [wire('CB')]),
      breaker('CB', 'B', { state: 'open' }), bus('B', 0.48, []),
      { id: 'PV', type: 'pv_inverter', subtype: 'pv_inverter', kw: 50, connections: [wire('B')] }
    ]));
    assert.ok(result.warnings.some(text => /B has no source but the inverter PV/.test(text)));
  });

  it('keeps the A/B/C study in step', () => {
    const model = buildLoadFlowModel(mainTieMain({ tie: { state: 'open' }, mainB: { state: 'open' } }));
    const result = runLoadFlow(model, { baseMVA: 10, balanced: false });
    const rows = result.buses.filter(row => row.id === 'B');
    assert.deepEqual(rows.map(row => [row.phase, row.status]), [['A', 'de-energized'], ['B', 'de-energized'], ['C', 'de-energized']]);
    near(rows.reduce((sum, row) => sum + row.unservedKW, 0), 200, 1e-9, 'unserved over three phases');
  });
});

describe('de-energized buses downstream of load flow', () => {
  const dead = () => mainTieMain({ tie: { state: 'open' }, mainB: { state: 'open' } });
  const { result } = solve(dead());

  it('are shown by name on the results page, not as a voltage', () => {
    const html = renderLoadFlowResultsHtml(result);
    assert.match(html, /<td>B<\/td>.*?<td>De-energized<\/td><td>—<\/td><td>—<\/td><td>200\.0 not served<\/td>/);
    assert.match(html, /Not served 200\.0 kW \/ 100\.0 kvar/);
  });

  it('do not block the study page', () => {
    const readiness = validateLoadFlowModel(buildLoadFlowModel(dead()));
    assert.equal(readiness.ready, true, readiness.errors.join(' '));
    assert.ok(readiness.warnings.some(text => /reaches B; the study will list it as de-energized/.test(text)));
    assert.equal(isUsableLoadFlowResult(result), true);
    assert.equal(isUsableLoadFlowResult(JSON.parse(JSON.stringify(result))), true, 'also after it is saved and reloaded');
  });

  it('are left out of the statistics of the studies that run many load flows', () => {
    const model = buildLoadFlowModel(dead());
    const probabilistic = runMonteCarloLoadFlow(model, { samples: 5 }, { baseMVA: 10 });
    assert.deepEqual(probabilistic.busStats.map(row => row.id).sort(), ['A', 'B0', 'MV']);
    const quasi = runQuasiDynamic(model, [{ hour: 0, loadScale: 1, genScale: 1 }], { baseMVA: 10 });
    assert.deepEqual(quasi.busEnvelope.map(row => row.id).sort(), ['A', 'B0', 'MV']);
    for (const study of [probabilistic, quasi]) assert.ok(study.warnings.some(text => /B \(de-energized\)/.test(text)));
  });

  it('carry no demand into the optimal power flow and voltage stability inputs', () => {
    assert.equal(buildOpfProjectInputs(dead()).demandMW, 1);
    const stability = buildVoltageStabilityProjectInputs(dead());
    assert.deepEqual(stability.inputs.buses.map(row => row.id), ['MV', 'B0', 'A']);
    assert.ok(stability.warnings.some(text => /no modeled path from a source: B/.test(text)));
  });

  it('lose the voltage an earlier run left on the diagram', () => {
    const oneLine = dead();
    const drawnB = oneLine.sheets[0].components.find(comp => comp.id === 'B');
    Object.assign(drawnB, { voltage_mag: 0.984, voltage_angle: -1, voltage_kv: 0.472, voltage_v: 472 });
    applyLoadFlowResultsToDiagram(oneLine, result);
    assert.equal(drawnB.load_flow_status, 'de-energized');
    assert.equal(['voltage_mag', 'voltage_angle', 'voltage_kv', 'voltage_v'].some(field => field in drawnB), false);
    assert.equal(buildStudyAlerts([drawnB], null).length, 0, 'a switched-off bus is not a voltage alert');
    applyLoadFlowResultsToDiagram(oneLine, solve(mainTieMain()).result);
    assert.equal('load_flow_status' in drawnB, false);
    assert.ok(drawnB.voltage_mag > 0.98);
  });
});
