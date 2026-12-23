// A generator or inverter supplies its rating once, whichever of its rating fields are filled in (review 3, 42).
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { buildLoadFlowModel } from '../../analysis/loadFlowModel.js';
import { runLoadFlow } from '../../analysis/loadFlow.js';
import { place, placeBus, placeUtility } from '../helpers/oneLinePlacementFixture.mjs';

const generation = component => buildLoadFlowModel({ sheets: [{ components: [
  placeUtility('U', 0.48, 50, ['B']), placeBus('B', 0.48), component
] }] }).buses[0].generation;
const inverter = (props = {}) => place('pv_inverter', 'PV', props, ['B']);

it('counts an inverter rating held in kVA, MVA and kW once', () => {
  // The library inverter holds kva 1000, mva 1.0 and rated_kw 1000: 1000 kW. Adding kVA and MVA gave 2000 kW.
  assert.deepEqual(generation(inverter()), { kw: 1000, kvar: 0 });
  assert.equal(generation(inverter({ rated_kw: 800 })).kw, 800, 'rated kW comes before kVA x power factor');
  assert.equal(generation(inverter({ rated_kw: '', kva: '' })).kw, 1000, 'MVA alone');
});

it('takes a generator at its operating kW, not at its rating', () => {
  // The library generator is rated 2000 kW, 2500 kVA. What it is running at is another question.
  assert.deepEqual(generation(place('synchronous', 'G', {}, ['B'])), { kw: 0, kvar: 0 });
  assert.deepEqual(generation(place('synchronous', 'G', { operating_kw: 600 }, ['B'])), { kw: 600, kvar: 0 });
  assert.deepEqual(generation(place('synchronous', 'G', { operating_kw: '600', operating_kvar: 200 }, ['B'])), { kw: 600, kvar: 200 });
});

it('sends 1000 kW of a 1000 kVA inverter back to the utility', () => {
  const result = runLoadFlow(buildLoadFlowModel({ sheets: [{ components: [
    placeUtility('U', 0.48, 50, ['A']), placeBus('A', 0.48, ['C']),
    { id: 'C', type: 'cable', impedance: { r: 1e-6, x: 1e-6 }, connections: [{ target: 'B' }] },
    placeBus('B', 0.48), inverter()
  ] }] }), { baseMVA: 1 });
  assert.ok(Math.abs(result.buses.find(bus => bus.id === 'A').Pg + 1000) < 0.1);
});

it('gives a drawing without buses the same answer: an inverter puts no kW into the kvar', () => {
  // 100 kW from a 100 kVA inverter over 200 ft of #2 (0.038 + j0.009 ohm). At full kW it has no kvar to give.
  // The inverter standing in for a bus was given Q = P + droop, so 100 kvar too much (1500 for a library battery).
  const cable = target => place('cable', 'C', { length_ft: 200, size_awg_kcmil: '#2 AWG' }, [target]);
  const rated = { kva: 100, mva: 0.1, rated_kva: 100, rated_kw: 100 };
  const solve = components => runLoadFlow(buildLoadFlowModel({ sheets: [{ components }] }), { baseMVA: 1 });
  for (const subtype of ['pv_inverter', 'bess_inverter']) {
    const source = target => place(subtype, 'PV', { ...rated, voltage: 480, baseKV: 0.48, kV: 0.48 }, target);
    const plain = solve([placeUtility('U', 0.48, 50, ['C']), cable('PV'), source([])]);
    const drawn = solve([placeUtility('U', 0.48, 50, ['A']), placeBus('A', 0.48, ['C']), cable('B'), placeBus('B', 0.48), source(['B'])]);
    const [here, there] = [plain.buses.find(bus => bus.id === 'PV').Vm, drawn.buses.find(bus => bus.id === 'B').Vm];
    assert.ok(Math.abs(here - there) < 1e-6, `${subtype}: ${here} vs ${there}`);
    assert.ok(Math.abs(here - 1.0163) < 5e-4, `${subtype}: ${here}`); // V - 1 = P R / V^2 = 100 x 0.038 / 230.4 = 0.0165 less a second-order part
  }
});

it('says so when the rated kW is more than a kVA field', () => {
  const warnings = props => buildLoadFlowModel({ sheets: [{ components: [placeUtility('U', 0.48, 50, ['B']), placeBus('B', 0.48), inverter(props)] }] }).warnings.join(' ');
  assert.match(warnings({ kva: 100 }), /PV is taken as producing 1000 kW, but one of its kVA fields says 100 kVA/);
  assert.doesNotMatch(warnings({}), /kVA fields/);
});
