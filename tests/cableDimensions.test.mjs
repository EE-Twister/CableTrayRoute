/** A cable changed into another one loses the diameter and weight of the old one, on every way into the project. */
import assert from 'node:assert/strict';
import test from 'node:test';
import * as store from '../dataStore.mjs';
import { replacedDimensionNotes, withoutReplacedDimensions } from '../utils/cableDimensions.mjs';
import { cableAreaIn2, cableOutsideDiameterIn, evaluateConduitFill } from '../analysis/conduitFill.mjs';
import { normalizePullCable } from '../analysis/pullCards.mjs';

const old = { id: 'c1', tag: 'C1', conductor_size: '#4 AWG', conductors: 3, insulation_type: 'THHN', cable_type: 'Power', diameter: 0.75, weight: 0.6 };

test('no name under which a page reads the diameter, area or weight survives a new size', () => {
  const names = ['cableOD', 'outside_diameter', 'outsideDiameter', 'outerDiameterIn', 'diameter', 'od', 'OD', 'cable_area', 'cableArea', 'area', 'area_in2', 'areaIn2', 'conduit_area', 'conduitArea', 'weight_lb_ft', 'weight', 'weight_lbs_ft', 'weightLbsPerFt', 'cable_weight_lb_ft'];
  const before = { ...old, ...Object.fromEntries(names.map(name => [name, 0.75])) };
  const after = withoutReplacedDimensions(before, { ...before, conductor_size: '1/0 AWG' });
  assert.deepEqual([cableOutsideDiameterIn(after), cableAreaIn2(after)], [null, null]);
  assert.deepEqual([normalizePullCable(after).diameter, normalizePullCable(after).weight], [null, null]);
});

test('each construction field counts, a first value and other edits do not', () => {
  for (const change of [{ conductors: 4 }, { insulation_type: 'XLPE' }, { cable_type: 'Control' }, { conductor_size: '' }]) {
    assert.equal(withoutReplacedDimensions(old, { ...old, ...change }).diameter, undefined, JSON.stringify(change));
  }
  for (const change of [{ length: 90 }, { conductors: '3' }, { ground_size: '#8 AWG' }]) {
    assert.equal(withoutReplacedDimensions(old, { ...old, ...change }).diameter, 0.75, JSON.stringify(change));
  }
  const measured = withoutReplacedDimensions(old, { ...old, conductor_size: '1/0 AWG', diameter: 1.4 });
  assert.equal(measured.diameter, 1.4, 'a diameter that comes with the new size stays');
  assert.equal(withoutReplacedDimensions({ ...old, cable_od: 0.75 }, { ...old, cable_od: 0.8 }).diameter, undefined, 'routing reads diameter before cable_od');
});

test('an import, the One-Line and a batch edit all store through the same rule, and fill then asks for the diameter', () => {
  store.createProject?.('Dimensions');
  store.setCables([old, { ...old, id: 'c2', tag: 'C2', cable_od: 0.75 }]);
  store.setProjectEntityCollections({ cables: store.getCables().map(cable => ({ ...cable, conductor_size: '1/0 AWG' })) });
  const [first, second] = store.getCables();
  assert.deepEqual([first.diameter, first.weight, second.cable_od, second.diameter], [undefined, undefined, 0.75, undefined]);
  assert.deepEqual(evaluateConduitFill({ conduit_id: 'K1', type: 'EMT', trade_size: '2' }, [first]).missingAreaCables, ['C1']);
  assert.deepEqual(replacedDimensionNotes([old, { ...old, id: 'c2', cable_od: 0.75 }], [first, second]).map(note => note.split(':')[0]), ['C1', 'C2']);
});
