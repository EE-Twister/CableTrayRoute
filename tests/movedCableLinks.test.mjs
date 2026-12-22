// A cable's stored equipment link follows its From and To. It used to stay on
// the equipment the cable left, which still listed the cable as a feeder.
import assert from 'node:assert/strict';
import test from 'node:test';
import { getCables, setCables, setEquipment, setLoads, setItem, setProjectEntityCollections, STORAGE_KEYS } from '../dataStore.mjs';

const equipment = [{ id: 'eq-1', tag: 'MCC-1' }, { id: 'eq-2', tag: 'MCC-2' }];
const edit = change => { setCables(getCables().map(cable => ({ ...cable, ...change }))); return getCables()[0]; };

function start(cable) {
  setCables([], { replacesProject: true });
  setEquipment(equipment);
  setLoads([{ id: 'load-1', tag: 'P-1' }]);
  setCables([{ id: 'c1', tag: 'C-1', ...cable }], { replacesProject: true });
}

test('moving a cable moves its link, or clears it when the new tag is not listed', () => {
  start({ from_tag: 'MCC-1', from: 'MCC-1', to_tag: 'P-1', targetEquipmentId: 'load-1' });
  assert.equal(getCables()[0].sourceEquipmentId, 'eq-1');
  const moved = edit({ from_tag: 'MCC-2' });
  assert.equal(moved.sourceEquipmentId, 'eq-2');
  assert.equal(moved.from, 'MCC-2', 'the older field name follows');
  assert.equal(moved.targetEquipmentId, 'load-1', 'the other end is untouched');
  assert.equal(edit({ from_tag: 'XFMR-9' }).sourceEquipmentId, undefined);
  assert.equal(edit({ from_tag: 'mcc-1 ' }).sourceEquipmentId, 'eq-1');
  assert.equal(edit({ to_tag: 'P-2' }).targetEquipmentId, undefined);
});

test('a link an older version left behind is corrected when the project opens', () => {
  start({ from_tag: 'MCC-2', sourceEquipmentId: 'eq-1' });
  assert.equal(getCables()[0].sourceEquipmentId, 'eq-2');
});

test('renaming or deleting the equipment keeps the link for relinking', () => {
  start({ from_tag: 'MCC-1', to_tag: 'P-1', targetEquipmentId: 'load-1' });
  setEquipment([{ id: 'eq-1', tag: 'MCC-1A' }, equipment[1]]);
  assert.equal(getCables()[0].from_tag, 'MCC-1A');
  assert.equal(getCables()[0].sourceEquipmentId, 'eq-1');
  // The One-Line renames a load and its cable in one save.
  setProjectEntityCollections({ loads: [{ id: 'load-1', tag: 'P-1B' }], cables: [{ ...getCables()[0], to_tag: 'P-1B' }] });
  assert.equal(getCables()[0].targetEquipmentId, 'load-1');
  setItem(STORAGE_KEYS.equipment, [equipment[1]]);
  assert.equal(getCables()[0].sourceEquipmentId, 'eq-1');
  assert.equal(edit({ length: 5 }).sourceEquipmentId, 'eq-1', 'an unrelated edit does not drop it');
});

test('two pieces of equipment with one tag: the chosen link stays', () => {
  start({ from_tag: 'MCC-1', sourceEquipmentId: 'eq-1' });
  setEquipment([...equipment, { id: 'eq-3', tag: 'MCC-1' }]);
  assert.equal(edit({ length: 9 }).sourceEquipmentId, 'eq-1');
});
