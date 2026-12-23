/**
 * A cable set on the wire between two buses, with no cable symbol, is a circuit. Load Flow solved it, but the check
 * before the run counted no branch, called both buses isolated and refused to run.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runContingency } from '../../analysis/contingency.mjs';
import { runLoadFlow } from '../../analysis/loadFlow.js';
import { buildLoadFlowModel } from '../../analysis/loadFlowModel.js';
import { validatePowerFlowStudyModel } from '../../analysis/studyResultReadiness.mjs';
import { validateLoadFlowModel } from '../../studies/loadFlow.js';

const bus = (id, connections, voltage = 480) => ({ id, type: 'bus', subtype: 'Bus', label: id, voltage, connections });
const plant = (wire, voltage) => buildLoadFlowModel({ sheets: [{ components: [
  { id: 'U', type: 'utility_source', label: 'U', voltage: 480, connections: [{ target: 'SWBD' }] },
  bus('SWBD', [{ target: 'MCC', ...wire }]),
  bus('MCC', [{ target: 'L' }], voltage),
  { id: 'L', type: 'load', subtype: 'static_load', label: 'L', voltage: 480, kw: 50, powerFactor: 0.9, efficiency: 100 },
] }] });
const cable = { tag: 'C-1', conductor_size: '#2 AWG', conductor_material: 'Copper', length: 200 };

test('a cable on the wire between two buses is a branch, and the study may run', () => {
  const model = plant({ cable });
  assert.deepEqual(model.branches.map(({ id, type, name, from, to }) => ({ id, type, name, from, to })), [{ id: 'C-1', type: 'cable', name: 'C-1', from: 'SWBD', to: 'MCC' }]);
  assert.deepEqual(validateLoadFlowModel(model).errors, []);
  assert.deepEqual(validatePowerFlowStudyModel(model).errors, []);
  const result = runLoadFlow(model, { baseMVA: 100, balanced: true });
  assert.equal(result.lines.length, 1, 'the cable is in the network once');
  // #2 AWG copper, NEC Table 9: 0.19 + j0.045 ohm per 1000 ft, so 0.038 + j0.009 ohm for 200 ft.
  // 50 kW at 0.9 lagging is 24.2 kvar. Drop = (50 x 0.038 + 24.2 x 0.009) / 0.48^2 / 1000 = 0.92% of 480 V.
  const { Vm } = result.buses.find(({ id }) => id === 'MCC');
  assert.ok(Math.abs((1 - Vm) * 100 - 0.92) < 0.02, `drop ${(1 - Vm) * 100}`);
});

test('N-1 Contingency takes that cable out too', () => {
  const { contingencies } = runContingency(plant({ cable }), {});
  assert.deepEqual(contingencies.map(outage => outage.branchId), ['C-1']);
});

test('a wire without a cable is a tie at one voltage, and a missing transformer between two', () => {
  assert.deepEqual(validateLoadFlowModel(plant({})).errors, []);
  assert.match(validateLoadFlowModel(plant({}, 208)).errors.join(' '), /MCC is isolated/);
  // 600 V and 400 V beside 480 V are other systems too, 1.25 and 1.2 times apart. They passed as one, with 480 V on the 600 V board.
  for (const volts of [600, 400]) assert.match(validateLoadFlowModel(plant({}, volts)).errors.join(' '), /MCC is isolated/, `${volts} V`);
  // 460 V and 440 V are names for a 480 V system.
  for (const volts of [460, 440]) assert.deepEqual(validateLoadFlowModel(plant({}, volts)).errors, [], `${volts} V`);
});

test('a circuit in the sheet\'s list and on the bus is one cable', () => {
  // The two copies were taken as two cables in parallel, which halved the voltage drop.
  const drawing = both => ({ sheets: [{
    components: [
      { id: 'U', type: 'utility_source', label: 'U', voltage: 480, connections: [{ target: 'SWBD' }] },
      bus('SWBD', [{ target: 'MCC', cable }]), bus('MCC', [{ target: 'L' }]),
      { id: 'L', type: 'load', subtype: 'static_load', label: 'L', voltage: 480, kw: 50, powerFactor: 0.9, efficiency: 100 },
    ],
    connections: both ? [{ from: 'SWBD', to: 'MCC', cable: { ...cable, id: 'c-1' } }] : [],
  }] });
  const [once, twice] = [false, true].map(both => runLoadFlow(buildLoadFlowModel(drawing(both)), { baseMVA: 100, balanced: true }));
  assert.equal(twice.lines.length, 1);
  assert.equal(twice.buses.find(({ id }) => id === 'MCC').Vm, once.buses.find(({ id }) => id === 'MCC').Vm);
});
