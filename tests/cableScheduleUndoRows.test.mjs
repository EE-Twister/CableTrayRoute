// The Cable Schedule's own sequence (real table, real project data, two browser
// tabs): edit, insert, delete, undo and redo, while another tab adds and edits
// cables. An undo step used to put back a copy of the whole schedule, which
// deleted what the other tab had added.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Browser } from './helpers/browserTabs.mjs';

const START = [
  { id: 'c1', tag: 'C-1', from_tag: 'MCC-1', to_tag: 'P-1', length: 10, power_factor: 0.9 },
  { id: 'c2', tag: 'C-2', from_tag: 'MCC-1', to_tag: 'P-2', length: 20, circuitId: 'c2', targetEquipmentId: 'p-2', route_segments: [{ tray_id: 'T-1' }] }
];

// What src/pages/cableschedule.js does, on the real TableManager.
async function openSchedule({ store, load, window }, cables) {
  const { FakeDocument, addFakeTable } = await load('tests/helpers/fakeTableDom.mjs');
  globalThis.document = new FakeDocument();
  window.requestAnimationFrame = () => 0;
  const { createTable } = await load('tableUtils.mjs');
  const { UndoRedoManager } = await load('undoRedo.mjs');
  const { mergeScheduleRows } = await load('src/cable-schedule/scheduleEditCommit.mjs');
  const { createScheduleHistory } = await load('src/cable-schedule/scheduleUndoStep.mjs');
  if (cables) store.setCables(cables);
  const undo = new UndoRedoManager();
  let history;
  addFakeTable(document, 'cableScheduleTable');
  const table = createTable({
    tableId: 'cableScheduleTable',
    storageKey: store.STORAGE_KEYS.cables,
    selectable: true,
    enableHeaderContextMenu: false,
    columns: [{ key: 'tag', label: 'Tag' }, { key: 'from_tag', label: 'From' }, { key: 'to_tag', label: 'To' }, { key: 'length', label: 'Length', type: 'number' }],
    beforeDelete: () => true,
    onChange: () => {
      const step = history.commit();
      if (step) undo.push(step.undo, step.redo, 'Edit cable schedule');
    }
  });
  history = createScheduleHistory({ table, read: () => store.getCablesForScenario(store.getCurrentScenario()), write: store.setCables, merge: mergeScheduleRows });
  store.on(store.STORAGE_KEYS.cables, (rows, meta) => {
    if (history.writing) return;
    table.setData(rows || []);
    history.replaced(rows || [], { outside: store.isRemoteChange(meta) });
  });
  table.setData(store.getCables());
  const row = tag => table.tbody.rows.find(tr => tr.querySelector('[name="tag"]').value === tag);
  window.page = {
    table, undo,
    type(tag, field, value) {
      const input = row(tag).querySelector(`[name="${field}"]`);
      input.value = value;
      input.dispatchEvent({ type: 'input' });
    },
    press: (tag, button) => row(tag).querySelector(`.${button}`).click(),
    shown: () => table.getData().map(entry => entry.tag),
    stored: () => store.getCables()
  };
}

async function twoTabs(t) {
  const browser = new Browser();
  t.after(() => browser.close());
  const page = await browser.openTab({ hash: '#Plant' });
  const other = await browser.openTab({ hash: '#Plant' });
  await page(({ window }) => { window.currentProjectId = 'Plant'; });
  await other(({ window }) => { window.currentProjectId = 'Plant'; });
  await page(openSchedule, START);
  return { page, other };
}

test('undo keeps the cables and the values another tab wrote', async t => {
  const { page, other } = await twoTabs(t);
  await page(({ window }) => window.page.type('C-1', 'length', '55'));
  await other(({ store }) => {
    const cables = store.getCables();
    cables[1].length = 77;
    cables[0].from_tag = 'MCC-9';
    store.setCables([...cables, { id: 'c3', tag: 'C-3', length: 30 }]);
  });
  const undone = await page(({ window }) => {
    window.page.undo.undo();
    return { shown: window.page.shown(), stored: window.page.stored() };
  });
  assert.deepEqual(undone.shown, ['C-1', 'C-2', 'C-3']);
  assert.deepEqual(undone.stored.map(row => [row.tag, row.from_tag, row.length]), [['C-1', 'MCC-9', 10], ['C-2', 'MCC-1', 77], ['C-3', undefined, 30]]);
  const redone = await page(({ window }) => { window.page.undo.redo(); return window.page.stored(); });
  assert.deepEqual(redone.map(row => row.length), [55, 77, 30]);

  // The other tab changed the same value since: that value stays.
  await other(({ store }) => { const cables = store.getCables(); cables[0].length = 99; store.setCables(cables); });
  const kept = await page(({ window }) => { window.page.undo.undo(); return window.page.stored(); });
  assert.deepEqual(kept.map(row => row.length), [99, 77, 30]);
});

test('undo puts a deleted cable back in its place with everything it held', async t => {
  const { page, other } = await twoTabs(t);
  await page(({ window }) => window.page.press('C-1', 'removeBtn'));
  assert.deepEqual(await page(({ window }) => window.page.stored().map(row => row.tag)), ['C-2']);
  await other(({ store }) => store.setCables([...store.getCables(), { id: 'c3', tag: 'C-3' }]));
  const undone = await page(({ window }) => { window.page.undo.undo(); return window.page.stored(); });
  assert.deepEqual(undone.map(row => row.tag), ['C-1', 'C-2', 'C-3']);
  assert.equal(undone[0].power_factor, 0.9);
  const redone = await page(({ window }) => { window.page.undo.redo(); return window.page.stored(); });
  assert.deepEqual(redone.map(row => row.tag), ['C-2', 'C-3']);
});

test('Insert Row starts an empty cable, not a copy of the next one', async t => {
  const { page } = await twoTabs(t);
  const stored = await page(({ window }) => {
    window.page.press('C-1', 'insertBelowBtn');
    window.page.type('', 'from_tag', 'MCC-5');
    window.page.type('', 'tag', 'C-NEW');
    return window.page.stored();
  });
  assert.deepEqual(stored.map(row => row.tag), ['C-1', 'C-NEW', 'C-2']);
  const { id, circuitId, targetEquipmentId, route_segments: route } = stored[1];
  assert.notEqual(id, 'c2');
  assert.equal(circuitId, id);
  assert.equal(targetEquipmentId, undefined);
  assert.equal(route, undefined);
  assert.equal(stored[2].targetEquipmentId, 'p-2');
  assert.deepEqual(stored[2].route_segments, [{ tray_id: 'T-1' }]);
  const undone = await page(({ window }) => { window.page.undo.undo(); window.page.undo.undo(); return window.page.stored(); });
  assert.deepEqual(undone.map(row => row.tag), ['C-1', 'C-2']);
});

test('a duplicated cable is its own circuit', async t => {
  const { page } = await twoTabs(t);
  const stored = await page(({ window }) => {
    window.page.press('C-2', 'duplicateBtn');
    return window.page.stored();
  });
  assert.equal(stored.length, 3);
  assert.notEqual(stored[2].id, 'c2');
  assert.equal(stored[2].circuitId, stored[2].id);
});

test('a cable moved to another MCC leaves the old one', async t => {
  const { page } = await twoTabs(t);
  const run = tag => page(async ({ store, load, window }, to) => {
    if (!store.getEquipment().length) store.setEquipment([{ id: 'mcc-1', tag: 'MCC-1' }, { id: 'mcc-2', tag: 'MCC-2' }]);
    window.page.table.setData(store.getCables());
    window.page.type('C-1', 'from_tag', to);
    // The next keystroke in another field must not bring the old link back.
    window.page.type('C-1', 'length', '12');
    const { buildMccProjectInputSuggestions } = await load('src/mcc-lineup/projectIntegration.mjs');
    const feeders = ['MCC-1', 'MCC-2'].map(lineup => JSON.stringify(buildMccProjectInputSuggestions({
      lineup: { tag: lineup, equipmentTag: lineup }, equipment: store.getEquipment(), cables: store.getCables()
    })).includes('C-1'));
    return { link: store.getCables()[0].sourceEquipmentId, feeders };
  }, tag);
  assert.deepEqual(await run('MCC-2'), { link: 'mcc-2', feeders: [false, true] });
  assert.deepEqual(await run('MCC-9'), { feeders: [false, false] }, 'not in the Equipment List: linked to nothing');
  assert.deepEqual(await run('MCC-1'), { link: 'mcc-1', feeders: [true, false] });
});
