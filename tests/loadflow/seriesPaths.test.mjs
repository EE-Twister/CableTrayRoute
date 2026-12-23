// Devices in series with no bus between them, cables that end at a load or a source, and drawings with no bus.
// Cable ohms are NEC Chapter 9 Table 9, copper in PVC: #2 AWG is 0.19 + j0.045 ohm per 1000 ft.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildLoadFlowModel } from '../../analysis/loadFlowModel.js';
import { runLoadFlow } from '../../analysis/loadFlow.js';
import { runContingency } from '../../analysis/contingency.mjs';
import { runNetworkHarmonics } from '../../analysis/harmonicNetwork.mjs';
import { buildFrequencyScanProjectInputs } from '../../analysis/frequencyScanProjectInputs.mjs';
import { buildOpfProjectInputs, buildVoltageStabilityProjectInputs } from '../../analysis/advancedStudyProjectInputs.mjs';
import { applyLoadFlowResultsToDiagram } from '../../src/one-line/studyResultProjection.mjs';
import { resolveCableStudyInputs } from '../../analysis/voltageDropStudy.mjs';
import { validateLoadFlowModel } from '../../studies/loadFlow.js';
import { place, placeBus, placeTransformer, placeUtility } from '../helpers/oneLinePlacementFixture.mjs';
// The utilities here have no fault level, so they hold their bus at 1.0 pu; gridAndGenerators.test.mjs has the ones that do.

const near = (actual, expected, tolerance, message) => assert.ok(
  Math.abs(actual - expected) <= tolerance,
  `${message}: expected ${expected}, got ${actual}`
);
const out = target => ({ target, sourcePort: 1, targetPort: 0 });
const breaker = (id, target, extra = {}) => ({ ...place('lv_cb', id, {}, target ? [out(target)] : []), ...extra });
const cable = (id, target, props = {}) => place('cable', id, { length_ft: 500, size_awg_kcmil: '#2 AWG', ...props }, target ? [out(target)] : []);
const load = (id, kw = 75, kvar = 36.3, extra = {}) => ({ id, type: 'static_load', label: id, volts: 480, load: { kw, kvar }, connections: [], ...extra });
const unit = (id, target, props = {}) => placeTransformer(id, { kva: 1500, z: 5.75, xr: 6, primaryKV: 13.8, secondaryKV: 0.48, ...props }, target);
const drawing = components => ({ activeSheet: 0, sheets: [{ name: 'Sheet 1', components }] });
const solve = (components, options = {}, study = {}) => {
  const model = buildLoadFlowModel(drawing(components), options);
  const result = runLoadFlow(model, { baseMVA: 1, ...study });
  assert.equal(result.converged, true);
  const bus = id => result.buses.find(row => row.id === id || row.terminalOf?.includes(id));
  return { model, result, bus, volts: id => bus(id).voltageV, flow: id => result.lines.find(line => line.id === id) };
};
/** Volts at the end of a line that carries P + jQ, from V^4 - V^2 (V0^2 - 2(PR + QX)) + Z^2 S^2 = 0. */
const endVolts = (v0, p, q, r, x) => {
  const b = v0 ** 2 - 2 * (p * r + q * x);
  return Math.sqrt((b + Math.sqrt(b ** 2 - 4 * (r * r + x * x) * (p * p + q * q))) / 2);
};

describe('devices in series', () => {
  const board = (first, ...rest) => [placeUtility('U', 13.8, null, ['MV']), placeBus('MV', 13.8, [first]), ...rest, placeBus('LV', 0.48, ['L']), load('L', 1000, 500)];

  it('solves a breaker, a transformer and a breaker with no bus between them', () => {
    const { result, bus, flow } = solve(board('CB1', breaker('CB1', 'T1'), unit('T1', 'CB2'), breaker('CB2', 'LV')));
    // 1000 kW + 500 kvar through 1500 kVA, 5.75 %, X/R 6: 0.97347 pu and 8.31 kW lost, worked out by hand in
    // openDevices.test.mjs. The breakers add nothing.
    near(bus('LV').Vm, 0.97347, 2e-5, 'LV');
    near(flow('T1').P, 1008.31, 0.02, 'T1 kW');
    assert.deepEqual(result.buses.map(row => row.id), ['MV', 'LV'], 'no node is needed');
    assert.equal(result.warnings.some(text => /zero-impedance|Not solved/i.test(text)), false);
  });

  it('gives the same answer with a bus drawn at every point', () => {
    const drawn = board('CB1', breaker('CB1', 'B1'), placeBus('B1', 13.8, ['T1']), unit('T1', 'B2'), placeBus('B2', 0.48, ['CB2']), breaker('CB2', 'LV'));
    near(solve(drawn).bus('LV').Vm, 0.97347, 2e-5, 'LV');
  });

  it('puts a node between a transformer and the cable after it, each at its own voltage', () => {
    // On the 480 V side the transformer is 0.0575 x 0.48^2 / 1.5 = 0.0088320 ohm: r = 0.0088320 / sqrt(37) = 0.00145197,
    // x = 0.00871183. With 200 ft of four sets of 500 kcmil (0.0216 is the library value, Table 9 gives
    // 0.027 + j0.039 per 1000 ft): 0.00135 + j0.00195. Both in series carry 1000 kW + 500 kvar.
    const { volts, bus, flow } = solve(board('T1', unit('T1', 'C'), cable('C', 'LV', { size_awg_kcmil: '500 kcmil', length_ft: 200, parallel_sets: 4 })));
    near(volts('LV'), endVolts(480, 1e6, 5e5, 0.00145197 + 0.00135, 0.00871183 + 0.00195), 0.01, 'LV');
    const node = bus('T1~C~node');
    assert.equal(node.displayLabel, 'T1 to C connection');
    assert.equal(node.baseKV, 0.48);
    assert.ok(node.voltageV < 480 && node.voltageV > volts('LV'));
    near(flow('C').fromCurrentA, 1000 * Math.hypot(1000, 500) / Math.sqrt(3) / volts('LV'), 0.5, 'cable amps');
  });

  it('works out the voltage level past a transformer from either side', () => {
    const generator = place('synchronous', 'G', { volts: 480, baseKV: 0.48, kV: 0.48 }, ['T1']);
    // Wired without ports: into the 480 V winding from the generator, and out to 13.8 kV.
    const stepUp = { ...unit('T1'), connections: [{ target: 'C' }] };
    const { bus, flow } = solve([{ ...generator, connections: [{ target: 'T1' }] }, stepUp, cable('C', 'MV'), placeBus('MV', 13.8, ['L']), load('L', 500, 0)]);
    assert.equal(bus('G').baseKV, 0.48);
    assert.equal(bus('T1~C~node').baseKV, 13.8);
    near(flow('C').amps, 500 / Math.sqrt(3) / 13.8, 0.3, '13.8 kV amps');
  });

  it('keeps an open breaker in the path open', () => {
    const { result, bus } = solve(board('CB1', breaker('CB1', 'T1'), unit('T1', 'CB2'), breaker('CB2', 'LV', { state: 'open' })));
    assert.equal(bus('LV').status, 'de-energized');
    assert.equal(result.summary.unservedLoadKW, 1000);
  });

  it('ties two buses through two breakers in a row', () => {
    const { model, bus, flow } = solve([placeUtility('U', 0.48, null, ['A']), placeBus('A', 0.48, ['CB1']), breaker('CB1', 'CB2'), breaker('CB2', 'B'), placeBus('B', 0.48, ['L']), load('L')]);
    assert.equal(model.branches.length, 1);
    near(bus('B').Vm, 1, 1e-6, 'B');
    near(flow(model.branches[0].id).P, 75, 0.01, 'tie kW');
  });

  it('counts the transformer between a utility and the first bus', () => {
    const plant = [placeUtility('U', 13.8, null, ['T1']), unit('T1', 'LV'), placeBus('LV', 0.48, ['L']), load('L', 1000, 500)];
    const { model, bus } = solve(plant);
    near(bus('LV').Vm, 0.97347, 2e-5, 'LV');
    assert.equal(bus('U').type, 'slack');
    assert.equal(validateLoadFlowModel(model).ready, true);
  });
});

describe('the cable to a load', () => {
  const feeder = (...rest) => [placeUtility('U', 0.48, null, ['A']), placeBus('A', 0.48, [rest[0].id]), ...rest];

  it('drops the voltage at the load terminals and loses power', () => {
    // 500 ft of #2: 0.095 + j0.0225 ohm. 75 kW + 36.3 kvar at 480 V: 462.83 V at the load, 3.079 kW lost.
    near(endVolts(480, 75e3, 36.3e3, 0.095, 0.0225), 462.826, 1e-3, 'hand calculation');
    for (const path of [[cable('C', 'L')], [breaker('CB', 'C'), cable('C', 'L')], [cable('C', 'DS'), place('non_fused_disconnect', 'DS', {}, [out('L')])]]) {
      const { result, volts, bus } = solve(feeder(...path, load('L')));
      near(volts('L'), 462.826, 0.01, 'load terminals');
      near(result.losses.P, 3.079, 0.002, 'kW lost');
      near(result.summary.totalLoadKW, 75, 1e-9, 'the load is counted once');
      assert.equal(bus('L').displayLabel, 'L terminals');
      assert.equal(bus('A').Pd, 0);
    }
  });

  it('is the same as a bus drawn at the load', () => {
    const drawn = feeder(cable('C', 'B'), placeBus('B', 0.48, ['L']), load('L'));
    near(solve(drawn).volts('B'), 462.826, 0.01, 'bus at the load');
  });

  it('counts when it is set on the wire, by its own data or its Cable Schedule row', () => {
    const wired = data => [placeUtility('U', 0.48, null, ['A']), placeBus('A', 0.48, [{ target: 'L', ...data }]), load('L')];
    const inline = solve(wired({ cable: { tag: 'C-101', conductor_size: '#2 AWG', conductor_material: 'Copper', length: 500 } }));
    near(inline.volts('L'), 462.826, 0.01, 'inline');
    assert.ok(inline.flow('C-101'));
    const row = { tag: 'C-7', from_tag: 'A', to_tag: 'L', conductor_size: '#2 AWG', conductor_material: 'Copper', conduit_material: 'PVC', length: '500' };
    near(solve(wired({}), { cables: [row] }).volts('L'), 462.826, 0.01, 'schedule row');
  });

  it('leaves a load with no cable, and a cable with no load, on the bus', () => {
    const { result, bus } = solve(feeder(breaker('CB', 'L'), load('L'), cable('SPARE')).map(comp => (comp.id === 'A' ? placeBus('A', 0.48, ['CB', 'SPARE', 'C2']) : comp)).concat(cable('C2', 'JB'), { id: 'JB', type: 'junction', connections: [] }));
    assert.deepEqual(result.buses.map(row => row.id), ['A']);
    assert.equal(bus('A').Pd, 75);
  });

  it('names a load cable that has no size', () => {
    const { result, volts } = solve(feeder(cable('C', 'L', { size_awg_kcmil: '95 mm2' }), load('L')));
    assert.ok(result.warnings.some(text => /no impedance.*: C\./.test(text)));
    assert.equal(volts('A'), 480);
  });

  it('shares one cable between the loads wired to its end', () => {
    const split = [load('L1', 40, 20), load('L2', 35, 16.3)];
    const segment = cable('C', 'L1');
    segment.connections.push(out('L2'));
    const { bus } = solve(feeder(segment, ...split));
    near(bus('L1').voltageV, 462.826, 0.01, 'shared end');
    assert.deepEqual(bus('L2').terminalOf, ['L1', 'L2']);
  });

  it('keeps the phase of a single-phase load', () => {
    const { result } = solve(feeder(cable('C', 'L'), load('L', 30, 0, { phase: 'B' })), {}, { balanced: false });
    const row = phase => result.buses.find(item => item.terminalOf && item.phase === phase);
    assert.deepEqual(['A', 'B', 'C'].map(phase => row(phase).Pd), [0, 30, 0]);
    assert.ok(row('B').Vm < row('A').Vm);
  });

  it('carries an inverter behind a cable at the inverter', () => {
    const { bus, flow } = solve(feeder(cable('C', 'PV', { size_awg_kcmil: '500 kcmil', length_ft: 100, parallel_sets: 4 }), place('pv_inverter', 'PV', { rated_kw: 500 })));
    near(bus('PV').Pg, 500, 0.01, 'kW at the inverter');
    assert.ok(bus('PV').Vm > 1);
    assert.ok(Math.abs(flow('C').P) < 500);
  });
});

describe('many loads behind cables', () => {
  const plant = (count, kw) => {
    const ids = Array.from({ length: count }, (_, index) => index);
    return buildLoadFlowModel(drawing([
      placeUtility('U', 13.8, null, ['T1']), unit('T1', 'LV'), placeBus('LV', 0.48, ids.map(id => `C${id}`)),
      ...ids.flatMap(id => [cable(`C${id}`, `L${id}`, { length_ft: 100 + id }), load(`L${id}`, kw, kw / 2)])
    ]));
  };

  it('uses the fast radial solver across a transformer, with the Newton-Raphson answer', () => {
    const model = plant(40, 20);
    const fast = runLoadFlow(model, { baseMVA: 1 });
    const newton = runLoadFlow(model, { baseMVA: 1, radialOptimization: false });
    assert.deepEqual([fast.solver, newton.solver], ['radial-backward-forward-sweep', 'newton-raphson']);
    fast.buses.forEach((row, index) => near(row.Vm, newton.buses[index].Vm, 1e-6, row.id));
    near(fast.losses.P, newton.losses.P, 0.01, 'kW lost');
  });

  it('goes back to Newton-Raphson where the radial solver does not settle', () => {
    const model = plant(40, 130);
    const result = runLoadFlow(model, { baseMVA: 1 });
    assert.equal(result.solver, 'newton-raphson');
    assert.equal(result.converged, true);
  });
});

describe('a drawing with no bus', () => {
  it('keeps the transformer impedance and the cable', () => {
    const { volts, bus, flow } = solve([placeUtility('U', 13.8, null, ['CB1']), breaker('CB1', 'T1'), unit('T1', 'CB2'), breaker('CB2', 'C'), cable('C', 'L'), { ...load('L'), volts: 460 }]);
    // Transformer 0.00145197 + j0.00871183 ohm at 480 V (above) and cable 0.095 + j0.0225, in series: 461.88 V.
    near(endVolts(480, 75e3, 36.3e3, 0.09645197, 0.03121183), 461.88, 0.01, 'hand calculation');
    near(volts('L'), 461.88, 0.01, 'load');
    assert.equal(bus('L').baseKV, 0.48, 'a 460 V motor is on the 480 V level');
    assert.ok(flow('T1') && flow('C'));
  });

  it('carries the source voltage through switches to equipment with no voltage entered', () => {
    // 300 kW at 13.8 kV through 200 ft of 500 kcmil, 0.0054 ohm: 12.55 A and 0.0026 kW lost, not the 2.1 kW of 480 V.
    const junction = (id, ...targets) => ({ id, type: 'junction', connections: targets.map(target => ({ target })) });
    const { bus, result } = solve([placeUtility('U', 13.8, null, ['CB']), breaker('CB', 'J1'), junction('J1', 'C'), cable('C', 'L', { size_awg_kcmil: '500 kcmil', length_ft: 200 }), { ...load('L', 300, 0), volts: undefined }]);
    assert.deepEqual(['J1', 'L'].map(id => bus(id).baseKV), [13.8, 13.8]);
    near(result.losses.P, 3 * 12.551 ** 2 * 0.0054 / 1000, 0.001, 'kW lost');
  });
});

describe('studies that share the network', () => {
  const plant = () => [placeUtility('U', 13.8, null, ['T1']), unit('T1', 'LV'), placeBus('LV', 0.48, ['C', 'CB']), cable('C', 'M'), load('M'), breaker('CB', 'L2'), load('L2', 50, 0)];

  it('N-1 takes out the transformer and not the cable that ends at one load', () => {
    const { contingencies } = runContingency(buildLoadFlowModel(drawing(plant())), { baseMVA: 1 });
    assert.deepEqual(contingencies.map(row => row.branchId), ['T1']);
    near(contingencies[0].interruptedLoadKW, 125, 1e-9, 'kW lost');
  });

  it('the N-1 study takes out the cable of the only supply', () => {
    const { contingencies } = runContingency(buildLoadFlowModel(drawing([placeUtility('U', 0.48, null, ['F']), cable('F', 'LV', { size_awg_kcmil: '500 kcmil' }), placeBus('LV', 0.48, ['C']), cable('C', 'L'), load('L')])), { baseMVA: 1 });
    assert.deepEqual(contingencies.map(row => [row.branchId, row.critical, row.interruptedLoadKW]), [['F', true, 75]]);
  });

  it('optimal power flow and voltage stability keep the whole demand', () => {
    near(buildOpfProjectInputs(drawing(plant())).demandMW, 0.125, 1e-12, 'MW');
    const { inputs, ready } = buildVoltageStabilityProjectInputs(drawing(plant()));
    assert.equal(ready, true);
    near(inputs.buses.reduce((sum, bus) => sum + bus.Pd, 0), 125, 1e-9, 'kW');
  });

  it('harmonics and the frequency scan still start at the drawn bus', () => {
    assert.equal(buildFrequencyScanProjectInputs(drawing(plant())).inputs.systemKv, 0.48);
    const components = plant().map(comp => (comp.id === 'M' ? { ...comp, harmonicSource: true, harmonics: '5:20' } : comp));
    const result = runNetworkHarmonics({ oneLine: drawing(components), shortCircuitMva: 20, xrRatio: 10 });
    assert.equal(result.sources.M.busId, 'M~terminals');
    assert.ok(result.buses['M~terminals'].harmonics[5].voltageV > result.buses.LV.harmonics[5].voltageV, 'more distortion past the cable');
  });

  it('puts the terminal voltage on the load, and takes an old one off', () => {
    const oneLine = drawing(plant());
    const [source, , , , motor, , other] = oneLine.sheets[0].components;
    other.voltage_mag = 0.9;
    applyLoadFlowResultsToDiagram(oneLine, solve(plant()).result);
    assert.ok(motor.voltage_mag < 0.98 && motor.voltage_mag > 0.9);
    assert.equal(source.voltage_mag, 1);
    assert.equal('voltage_v' in motor, false);
    assert.equal('voltage_mag' in other, false);
  });
});

describe('voltage drop fed by a load flow whose loads have their own nodes', () => {
  // SWBD, 100 ft of 500 kcmil, MCC. On the MCC: 30 kW + 14.5 kvar and 40 kW + 19.4 kvar on their own cables and
  // 10 kW + 4.8 kvar wired straight to it. The feeder carries all 80 kW: 80 / (1.732 x 0.48 x 0.9) = 107 A.
  const drawn = [placeUtility('U', 0.48, null, ['SWBD']), placeBus('SWBD', 0.48, ['F']), cable('F', 'MCC', { length_ft: 100, size_awg_kcmil: '500 kcmil' }),
    placeBus('MCC', 0.48, ['C1', 'C2', 'L3']), cable('C1', 'L1', { length_ft: 20 }), cable('C2', 'L2', { length_ft: 20 }), load('L1', 30, 14.5), load('L2', 40, 19.4), load('L3', 10, 4.8)];
  const schedule = [{ tag: 'F', from: 'SWBD', to: 'MCC', conductor_size: '500 kcmil', conductor_material: 'Copper', length: 100, phases: 3 }];

  it('gives the feeder the current of everything behind it', () => {
    const { result } = solve(drawn);
    const [feeder] = resolveCableStudyInputs(schedule, [], result);
    assert.equal(feeder._voltageDropInputSource.current, 'Load Flow');
    near(feeder.est_load, result.lines.find(line => line.id === 'F').amps, 1, 'amps, as load flow has it');
    near(feeder.est_load, 107, 1.5, 'amps by hand');
  });

  it('does not give it to a control cable that ends at the same board', () => {
    // The EV charging sample has a 4-conductor #18 from its control panel to a board: it read 7,410 A.
    const [control] = resolveCableStudyInputs([{ ...schedule[0], tag: 'CTL', cable_type: 'Control', conductor_size: '4-#18 CU shielded', voltage: 24 }], [], solve(drawn).result);
    assert.equal(control._voltageDropInputSource.current, 'missing');
  });

  it('does the same phase by phase', () => {
    const { result } = solve(drawn, {}, { balanced: false });
    near(resolveCableStudyInputs(schedule, [], result)[0].est_load, 107, 1.5, 'amps');
  });

  it('does not list the terminals of a load as a source', () => {
    assert.deepEqual(solve(drawn, {}, { baseMVA: 100 }).result.sources.filter(row => /terminals/.test(row.id)), []);
  });
});
