// Load flow takes a drawn cable's ohms from its linked Cable Record, or from its size and length, by the
// rules short circuit uses. Cable ohms below are NEC Chapter 9 Table 9, copper in PVC, per 1000 ft:
// #2 AWG 0.19 + j0.045, 4/0 AWG 0.062 + j0.041, 500 kcmil 0.027 + j0.039.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildLoadFlowModel } from '../../analysis/loadFlowModel.js';
import { runLoadFlow } from '../../analysis/loadFlow.js';
import { runNetworkHarmonics } from '../../analysis/harmonicNetwork.mjs';
import { buildVoltageStabilityProjectInputs } from '../../analysis/advancedStudyProjectInputs.mjs';
import { evaluateTransformerTapOptimization } from '../../analysis/transformerTapOptimization.mjs';
import { createCableScheduleResolver } from '../../analysis/drawnCableImpedance.mjs';
import { place, placeBus, placeTransformer, placeUtility } from '../helpers/oneLinePlacementFixture.mjs';
// The utilities here have no fault level, so they hold their bus at 1.0 pu; gridAndGenerators.test.mjs has the ones that do.

const near = (actual, expected, tolerance, message) => assert.ok(
  Math.abs(actual - expected) <= tolerance,
  `${message}: expected ${expected}, got ${actual}`
);
const row = (extra = {}) => ({
  id: 'circuit-7', tag: 'C-101', from_tag: 'A', to_tag: 'B',
  conductor_size: '#2 AWG', conductor_material: 'Copper', conduit_material: 'PVC', length: '500', parallel_count: 1, ...extra
});
const load = { id: 'L', type: 'static_load', load: { kw: 75, kvar: 36.3 }, connections: [] };
const cable = (props = {}, extra = {}) => Object.assign(place('cable', 'C', props, [{ target: 'B', sourcePort: 1, targetPort: 0 }]), extra);
const linked = value => ({ cableRef: value, scheduleLinks: { cable: value } });
const feeder = segment => [placeUtility('U', 0.48, null, ['A']), placeBus('A', 0.48, ['C']), segment, placeBus('B', 0.48, ['L']), load];
const oneLine = components => ({ sheets: [{ name: 'Sheet 1', components }] });
const solve = (components, cables = []) => {
  const model = buildLoadFlowModel(oneLine(components), { cables });
  const result = runLoadFlow(model, { baseMVA: 1 });
  assert.equal(result.converged, true);
  return { model, result, z: model.branches[0]?.impedance, vm: id => result.buses.find(bus => bus.id === id).Vm };
};
const nearZ = (z, r, x, message) => {
  near(z.r, r, 1e-9, `${message}: r`);
  near(z.x, x, 1e-9, `${message}: x`);
};
/** Volts at the end of a line that carries P + jQ, from V^4 - V^2 (V0^2 - 2(PR + QX)) + Z^2 S^2 = 0. */
const endVolts = (v0, p, q, r, x) => {
  const b = v0 ** 2 - 2 * (p * r + q * x);
  return Math.sqrt((b + Math.sqrt(b ** 2 - 4 * (r * r + x * x) * (p * p + q * q))) / 2);
};

describe('a drawn cable symbol in load flow', () => {
  it('drops the voltage its size gives', () => {
    const { z, vm, result } = solve(feeder(cable({ length_ft: 500, size_awg_kcmil: '#2 AWG' })));
    nearZ(z, 0.095, 0.0225, '#2 AWG, 500 ft');
    // 75 kW and 36.3 kvar through 0.095 + j0.0225 ohm at 480 V: 462.83 V, a 3.58 % drop, and 3.079 kW lost.
    near(endVolts(480, 75e3, 36.3e3, 0.095, 0.0225), 462.826, 1e-3, 'hand calculation');
    near(vm('B') * 480, 462.826, 0.01, 'far-end volts');
    near(result.losses.P, (75e3 ** 2 + 36.3e3 ** 2) / 462.826 ** 2 * 0.095 / 1000, 0.001, 'kW lost');
  });

  it('uses its parallel sets, and Table 9 for the 500 kcmil a new symbol has', () => {
    nearZ(solve(feeder(cable({ length_ft: 1000, parallel_sets: 4 }))).z, 0.027 / 4, 0.039 / 4, 'four sets of 500 kcmil');
  });

  it('uses the linked Cable Record, by tag or by row id, over what is on the symbol', () => {
    for (const value of ['C-101', 'circuit-7']) nearZ(solve(feeder(cable({}, linked(value))), [row()]).z, 0.095, 0.0225, value);
  });

  it('follows a change to the Cable Record', () => {
    const drawn = feeder(cable({}, linked('C-101')));
    const small = solve(drawn, [row()]);
    const large = solve(drawn, [row({ conductor_size: '4/0 AWG', length: '450', parallel_count: 2 })]);
    nearZ(large.z, 0.062 * 0.45 / 2, 0.041 * 0.45 / 2, 'two sets of 4/0, 450 ft');
    assert.ok(large.vm('B') > small.vm('B'));
  });

  it('uses the size set in the cable chooser', () => {
    const chosen = { tag: 'C-101', conductor_size: '#2 AWG', conductor_material: 'Copper', length: 500, manual_length: true };
    nearZ(solve(feeder(cable({}, { cable: chosen }))).z, 0.095, 0.0225, 'chooser');
    nearZ(solve(feeder(cable({}, { cable: chosen })), [row({ conductor_size: '4/0 AWG' })]).z, 0.031, 0.0205, 'its Cable Schedule row');
  });

  it('gives the same ohms short circuit works out', () => {
    const cases = [
      [cable({ length_ft: 320, size_awg_kcmil: '4/0 AWG', material: 'aluminum' }), []],
      [cable({ length_ft: 500, r_ohm_per_kft: 0.05, x_ohm_per_kft: 0.04, parallel_sets: 2 }), []],
      [cable({}, linked('C-101')), [row({ conduit_material: 'Steel' })]],
      [cable({}, { cable: { length: 300, resistance_per_km: 0.164, reactance_per_km: 0.105 } }), []],
      [cable({ length_ft: 500 }, { impedance: { r: 0.01, x: 0.02 } }), []]
    ];
    for (const [segment, cables] of cases) assert.deepEqual(solve(feeder(segment), cables).z, createCableScheduleResolver(cables).segment(segment).impedance);
  });

  it('says what is missing instead of using the 500 kcmil ohms', () => {
    const metric = solve(feeder(cable({ size_awg_kcmil: '95 mm2' })));
    nearZ(metric.z, 0, 0, '95 mm2');
    assert.ok(metric.result.warnings.some(text => /no impedance.* not in NEC Table 9 as written: C\./.test(text)));
    const noLength = solve(feeder(cable({}, linked('C-101'))), [row({ length: '' })]);
    nearZ(noLength.z, 0, 0, 'no length');
    assert.ok(noLength.result.warnings.some(text => /no impedance.* length missing: C\./.test(text)));
  });

  it('uses the drawing, and says so, when the linked Cable Record is gone', () => {
    const { z, result } = solve(feeder(cable({ length_ft: 500, size_awg_kcmil: '#2 AWG' }, linked('C-101'))));
    nearZ(z, 0.095, 0.0225, 'drawing');
    assert.ok(result.warnings.some(text => /C is linked to C-101, which is not in the Cable Schedule/.test(text)));
  });
});

describe('a cable set on a wire in load flow', () => {
  const onWire = (extra = {}) => ({ cable: { tag: 'C-101', conductor_size: '#2 AWG', conductor_material: 'Copper', length: 500 }, impedance: { r: 0, x: 0 }, ...extra });
  const breaker = (connections = [{ target: 'B', sourcePort: 1, targetPort: 0 }]) => ({ id: 'CB', type: 'breaker', subtype: 'lv_cb', label: 'CB', impedance: { r: 0, x: 0 }, connections });

  it('counts between two buses, and on either side of a breaker', () => {
    const direct = solve([placeUtility('U', 0.48, null, ['A']), placeBus('A', 0.48, [{ target: 'B', ...onWire() }]), placeBus('B', 0.48, ['L']), load]);
    near(direct.vm('B') * 480, 462.826, 0.01, 'bus to bus');
    const after = solve([placeUtility('U', 0.48, null, ['A']), placeBus('A', 0.48, ['CB']), breaker([{ target: 'B', sourcePort: 1, targetPort: 0, ...onWire() }]), placeBus('B', 0.48, ['L']), load]);
    nearZ(after.z, 0.095, 0.0225, 'past the breaker');
    const before = solve([placeUtility('U', 0.48, null, ['A']), placeBus('A', 0.48, [{ target: 'CB', ...onWire() }]), breaker(), placeBus('B', 0.48, ['L']), load]);
    nearZ(before.z, 0.095, 0.0225, 'ahead of the breaker');
  });

  it('takes the size and length from the Cable Schedule row with its tag', () => {
    const { z } = solve([placeUtility('U', 0.48, null, ['A']), placeBus('A', 0.48, ['CB']), breaker([{ target: 'B', ...onWire() }]), placeBus('B', 0.48, ['L']), load],
      [row({ from_tag: 'CB', conductor_size: '4/0 AWG' })]);
    nearZ(z, 0.031, 0.0205, '4/0 AWG');
  });

  it('is in series with a transformer, on the side it is drawn', () => {
    const transformer = (connection = {}) => {
      const unit = placeTransformer('T', { kva: 500, z: 5, xr: 5, primaryKV: 4.16, secondaryKV: 0.48 }, 'B');
      Object.assign(unit.connections[0], connection);
      return unit;
    };
    const plant = (primary, secondary) => solve([placeUtility('U', 4.16, null, ['A']), placeBus('A', 4.16, [{ target: 'T', targetPort: 0, ...primary }]), transformer(secondary), placeBus('B', 0.48, ['L']), load]).z;
    const bare = plant({}, {});
    // Z = 5 % x 4160^2 / 500 kVA = 1.7306 ohm on the primary, at X/R 5.
    near(Math.hypot(bare.r, bare.x), 1.73056, 1e-4, 'nameplate');
    const ratio = (4.16 / 0.48) ** 2;
    const secondary = plant({}, onWire());
    nearZ(secondary, bare.r + 0.095 * ratio, bare.x + 0.0225 * ratio, 'secondary cable, on the primary side');
    const primary = plant(onWire(), {});
    nearZ(primary, bare.r + 0.095, bare.x + 0.0225, 'primary cable');
  });

  it('is not added twice where the chooser copied a drawn cable to its outgoing wire', () => {
    const chosen = onWire().cable;
    const segment = cable({}, { cable: chosen });
    Object.assign(segment.connections[0], { cable: { ...chosen } });
    nearZ(solve(feeder(segment)).z, 0.095, 0.0225, 'one cable');
  });

  it('names a cable that still has no size, and keeps ohms typed on the wire', () => {
    const blank = { tag: 'CBL-CB-B', conductor_size: 'TBD', conductor_material: 'TBD', length: '', provisional: true };
    const plant = extra => solve([placeUtility('U', 0.48, null, ['A']), placeBus('A', 0.48, ['CB']), breaker([{ target: 'B', cable: blank, ...extra }]), placeBus('B', 0.48, ['L']), load]);
    assert.ok(plant({}).result.warnings.some(text => /missing: CBL-CB-B\./.test(text)));
    const typed = plant({ impedance: { r: 0.01, x: 0.005 } });
    nearZ(typed.z, 0.01, 0.005, 'typed');
    assert.equal(typed.result.warnings.some(text => /CBL-CB-B/.test(text)), false);
  });
});

it('keeps the ohms of cables between devices when no bus is drawn', () => {
  const panel = { id: 'P', type: 'panel', subtype: 'panelboard', label: 'P', volts: 480, connections: ['L1', 'L2'].map(target => ({ target, cable: { tag: `F-${target}`, conductor_size: '#2 AWG', conductor_material: 'Copper', length: 500 } })) };
  const end = id => ({ id, type: 'static_load', label: id, volts: 480, load: { kw: 75, kvar: 36.3 }, connections: [] });
  const light = { ...end('L2'), load: { kw: 0, kvar: 0 } };
  const { vm, model } = solve([{ id: 'U', type: 'utility_source', label: 'U', volts: 480, connections: [{ target: 'P' }] }, panel, end('L1'), light]);
  // Each feeder leaves the panel by itself: the panel is not also a path between the two loads.
  near(vm('L1') * 480, 462.826, 0.05, 'loaded feeder');
  near(vm('L2'), 1, 1e-6, 'unloaded feeder');
  assert.deepEqual(model.branches.map(({ id, from, to }) => [id, from, to]), [['U->P', 'U', 'P'], ['F-L1', 'P', 'L1'], ['F-L2', 'P', 'L2']]);
});

describe('the studies that share the load-flow network read the Cable Schedule too', () => {
  const drawn = () => oneLine(feeder(cable({}, linked('C-101'))));

  it('voltage stability imports the cable, and its saved import goes stale when the schedule changes', () => {
    const imported = buildVoltageStabilityProjectInputs(drawn(), { cables: [row()] });
    const [connection] = imported.inputs.buses.flatMap(bus => bus.connections);
    nearZ(connection, 0.095, 0.0225, 'imported');
    assert.notEqual(imported.sourceFingerprint, buildVoltageStabilityProjectInputs(drawn(), { cables: [row({ length: '400' })] }).sourceFingerprint);
  });

  it('network harmonics', () => {
    const components = feeder(cable({}, linked('C-101')));
    components[4] = { ...load, volts: 480, harmonicSource: true, harmonics: '5:20', connections: [] };
    const run = cables => runNetworkHarmonics({ oneLine: oneLine(components), cables, shortCircuitMva: 50 }).buses.B.harmonics[5].voltageV;
    assert.ok(run([row()]) > run([row({ conductor_size: '500 kcmil' })]));
  });

  it('the transformer tap review passes it to every solve and does not save it', async () => {
    const seen = [];
    const transformer = placeTransformer('T', { kva: 500, z: 5, xr: 5, primaryKV: 4.16, secondaryKV: 0.48 }, 'B', {
      ltc: { enabled: true, controlled_bus_id: 'B', min_tap_volts: 460, max_tap_volts: 500, step_percent: 2.5, setpoint_pu: 1 }
    });
    const drawing = oneLine([placeUtility('U', 4.16, null, ['A']), placeBus('A', 4.16, ['T']), transformer, placeBus('B', 0.48, ['L']), load]);
    const review = await evaluateTransformerTapOptimization(drawing, {
      cables: [row()], runStudy: (_snapshot, options) => { seen.push(options.cables); return { converged: true, buses: [{ id: 'B', Vm: 0.97 }], losses: { P: 1 } }; }
    });
    assert.equal(JSON.stringify(review).includes('circuit-7'), false);
    assert.ok(seen.length > 1, JSON.stringify(review));
    assert.ok(seen.every(cables => cables?.[0]?.id === 'circuit-7'));
  });
});
