// Slot groups of a divided tray through a Raceway Schedule edit and the router.
// The table wrote "[object Object]" over a stored object on any edit, which
// removed the labels: instrument cable was then allowed in the power slot.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { installFakeTableDom, addFakeTable } from './helpers/fakeTableDom.mjs';

const document = installFakeTableDom();
const { createTable } = await import('../tableUtils.mjs');
const { getTrays, setTrays, STORAGE_KEYS } = await import('../dataStore.mjs');
const { normalizeTraySchedule } = await import('../src/routing/routingProjectAdapter.mjs');
const { buildRoutingReadiness } = await import('../src/routing/routingReadinessModel.mjs');
const { routeBatch } = await import('./helpers/batchRoute.mjs');

const GROUPS = { 0: 'power', 1: 'power' };
const tray = {
  tray_id: 'T-1', start_x: 0, start_y: 0, start_z: 0, end_x: 100, end_y: 0, end_z: 0,
  inside_width: '24', tray_depth: '4', num_slots: 2, slot_groups: GROUPS
};

function openTable(id) {
  addFakeTable(document, id);
  return createTable({
    tableId: id, storageKey: STORAGE_KEYS.trays, showActionColumn: false, enableHeaderContextMenu: false,
    columns: [{ key: 'tray_id', label: 'Tray ID' }, { key: 'end_x', label: 'End X', type: 'number' }, { key: 'num_slots', label: 'Slots', type: 'number' },
      { key: 'slot_groups', label: 'Slot Groups (JSON)', type: 'text' }]
  });
}
const type = (table, key, value) => {
  const input = table.tbody.rows[0].querySelector(`[name="${key}"]`);
  input.value = value;
  input.dispatchEvent({ type: 'input' });
  table.save();
};
const route = group => routeBatch(normalizeTraySchedule(getTrays()),
  [{ name: 'I-1', diameter: 1, allowed_cable_group: group, start: [0, 0, 0], end: [100, 0, 0] }]).results[0];

describe('slot groups on the Raceway Schedule', () => {
  it('keeps them when another value of the row is edited', () => {
    setTrays([tray]);
    const table = openTable('slots-kept');
    assert.equal(table.tbody.rows[0].querySelector('[name="slot_groups"]').value, '{"0":"power","1":"power"}');
    type(table, 'end_x', '100.5');
    assert.deepEqual(getTrays()[0].slot_groups, GROUPS);
    assert.deepEqual(route('power').tray_segments, ['T-1']);
    assert.deepEqual(route('instrument').tray_segments, [], 'instrument cable stays out of the power slots');
  });

  it('stores what is typed, and text that is not JSON as it is', () => {
    setTrays([tray]);
    const table = openTable('slots-typed');
    type(table, 'slot_groups', '{"0":"power","1":"instrument"}');
    assert.deepEqual(getTrays()[0].slot_groups, { 0: 'power', 1: 'instrument' });
    assert.deepEqual(route('instrument').tray_segments, ['T-1']);
    type(table, 'slot_groups', '{"0":"pow');
    assert.equal(getTrays()[0].slot_groups, '{"0":"pow');
    type(table, 'slot_groups', '');
    assert.equal(getTrays()[0].slot_groups, '');
  });

  it('treats groups an older version overwrote as unknown, not as open to all', () => {
    setTrays([{ ...tray, slot_groups: '[object Object]' }]);
    const result = route('instrument');
    assert.deepEqual(result.tray_segments, []);
    assert.match(result.exclusions[0].message, /T-1: its slot groups cannot be read/);
    const trayData = normalizeTraySchedule(getTrays());
    assert.ok(buildRoutingReadiness({ trayData, cableList: [] }).warnings.some(note => /slot groups of T-1 cannot be read/.test(note)));
    // An undivided tray has no slots to keep apart.
    setTrays([{ ...tray, num_slots: 1, slot_groups: '[object Object]' }]);
    assert.deepEqual(route('instrument').tray_segments, ['T-1']);
  });
});
