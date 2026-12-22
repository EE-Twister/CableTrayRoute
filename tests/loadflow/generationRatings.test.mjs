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

it('counts a generator with a kVA and an MVA rating once', () => {
  // 2500 kVA at 0.8: 2000 kW and 1500 kvar.
  const { kw, kvar } = generation(place('synchronous', 'G', { kw: '' }, ['B']));
  assert.ok(Math.abs(kw - 2000) < 1e-9 && Math.abs(kvar - 1500) < 1e-6, `${kw} kW, ${kvar} kvar`);
});

it('sends 1000 kW of a 1000 kVA inverter back to the utility', () => {
  const result = runLoadFlow(buildLoadFlowModel({ sheets: [{ components: [
    placeUtility('U', 0.48, 50, ['A']), placeBus('A', 0.48, ['C']),
    { id: 'C', type: 'cable', impedance: { r: 1e-6, x: 1e-6 }, connections: [{ target: 'B' }] },
    placeBus('B', 0.48), inverter()
  ] }] }), { baseMVA: 1 });
  assert.ok(Math.abs(result.buses.find(bus => bus.id === 'A').Pg + 1000) < 0.1);
});
