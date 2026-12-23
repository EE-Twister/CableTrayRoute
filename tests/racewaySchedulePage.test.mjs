// The Raceway Schedule page itself, on real project data: renaming and deleting
// raceways that cables use, adding conduits from a list, and a collaborator's save.
import assert from 'node:assert/strict';
import test from 'node:test';
import { openFakePage } from './helpers/fakePage.mjs';

const ends = { start_x: 0, start_y: 0, start_z: 0, end_x: 50, end_y: 0, end_z: 0 };
const tray = (id, extra = {}) => ({ tray_id: id, inside_width: '24', tray_depth: '4', ...ends, ...extra });
const conduit = (id, extra = {}) => ({ conduit_id: id, type: 'EMT', trade_size: '2', ...ends, ...extra });

const CONDUIT_LIST = 'ductbankTag,conduit_id,type,trade_size,end_x\nDB-9,C2,EMT,1 1/2,\nDB-9,C7,EMT,4,\n,S2,EMT,1,40.5\nDB-404,X1,EMT,1,\nDB-9,,EMT,1,\n';
const page = await openFakePage({
  html: 'racewayschedule.html', script: 'src/racewayschedule.js', search: '?showConduitsWizard=true', before: fill,
  files: { 'examples/ductbank_schedule_conduits.csv': CONDUIT_LIST }
});
const { store } = page;

function fill(target) {
  target.setTrays([tray('T-100', { num_slots: 2, slot_groups: { 0: 'power' } }), tray('T-200'), tray('T-10')]);
  target.setDuctbanks([{ tag: 'DB-1', ...ends, conduits: [conduit('C1', { ductbankTag: 'DB-1' })] }]);
  target.setConduits([conduit('C1', { ductbankTag: 'DB-1', tray_id: 'DB-1-C1' }), conduit('S1')]);
  target.setCables([
    { id: 'a', tag: 'A', raceway_ids: ['T-100', 'T-200'], manual_path: 'T-100 > T-200', route_segments: [{ type: 'tray', tray_id: 'T-100' }, { type: 'field', length: 4 }] },
    { id: 'b', tag: 'B', raceway_ids: ['DB-1-C1'], route_segments: [{ type: 'tray', tray_id: 'DB-1-C1', conduit_id: 'C1', ductbankTag: 'DB-1' }] },
    { id: 'c', tag: 'C', raceway_ids: ['T-10'] }
  ]);
}

const cable = tag => store.getCables().find(row => row.tag === tag);
const trayRow = id => page.body('trayTable').rows.findIndex(row => row.querySelector('[name="tray_id"]').value === id);
const conduitIds = () => store.getEveryConduit().map(row => `${row.ductbankTag || ''}/${row.conduit_id}`);
const missing = () => store.getProjectReferenceDiagnostics().filter(issue => issue.code === 'orphan-cable-raceway').map(issue => issue.message);

test('the page starts; a ductbank\'s conduits show in its row only', () => {
  assert.deepEqual(page.problems.map(error => error.stack), []);
  assert.equal(page.body('trayTable').rows.length, 3);
  assert.deepEqual(page.body('conduitTable').rows.map(row => row.querySelector('[name="conduit_id"]').value), ['S1']);
});

test('C1 of two ductbanks is no duplicate, and a cable that names DB-1-C1 uses it', () => {
  const [shown, assigned] = [id => page.document.getElementById(id), () => Number(page.document.getElementById('raceway-assigned-count').textContent)];
  const banks = store.getDuctbanks();
  // T-100, T-200, T-10 and DB-1-C1 are named by the cables.
  assert.equal(assigned(), 4);
  store.setDuctbanks([...banks, { tag: 'DB-2', ...ends, conduits: [conduit('C1')] }]);
  page.fire('ctr:remote-applied', {});
  assert.doesNotMatch(shown('raceway-summary-panel').textContent, /duplicate/i);
  assert.equal(shown('raceway-issue-count').textContent, '0');
  assert.equal(assigned(), 4);
  store.setDuctbanks([...banks, { tag: 'DB-2', ...ends, conduits: [conduit('C1'), conduit('C1')] }]);
  page.fire('ctr:remote-applied', {});
  assert.equal(shown('raceway-issue-count').textContent, '2');
  store.setDuctbanks(banks);
  page.fire('ctr:remote-applied', {});
});

test('renaming a tray takes its cables along, not the cables of the ids typed on the way', async () => {
  // T-100 passes T-10, another tray, on its way to T-105, slowly enough for each autosave.
  const field = page.cell('trayTable', trayRow('T-100'), 'tray_id');
  await page.type('trayTable', field, 'T-105', { pause: 160 });
  assert.deepEqual(cable('A').raceway_ids, ['T-105', 'T-200']);
  assert.equal(cable('A').manual_path, 'T-105 > T-200');
  assert.deepEqual(cable('A').route_segments.map(segment => segment.tray_id), ['T-105', undefined]);
  assert.deepEqual(cable('C').raceway_ids, ['T-10']);
  assert.deepEqual(store.getTrays().map(row => row.tray_id), ['T-105', 'T-200', 'T-10']);
  assert.deepEqual(store.getTrays()[0].slot_groups, { 0: 'power' });
  assert.deepEqual(missing(), []);
});

test('two trays can exchange ids; a repeated id waits until it is unique', async () => {
  const [first, second] = [trayRow('T-105'), trayRow('T-10')];
  await page.type('trayTable', page.cell('trayTable', first, 'tray_id'), 'T-10');
  assert.deepEqual(cable('A').raceway_ids, ['T-105', 'T-200'], 'two trays are called T-10 now');
  assert.deepEqual(cable('C').raceway_ids, ['T-10']);
  await page.type('trayTable', page.cell('trayTable', second, 'tray_id'), 'T-105');
  assert.deepEqual(cable('A').raceway_ids, ['T-10', 'T-200']);
  assert.deepEqual(cable('C').raceway_ids, ['T-105']);
});

test('an id still being typed is carried when the page closes', async () => {
  await page.type('trayTable', page.cell('trayTable', trayRow('T-200'), 'tray_id'), 'T-201', { leave: false });
  assert.deepEqual(cable('A').raceway_ids, ['T-10', 'T-200']);
  page.leavePage();
  assert.deepEqual(cable('A').raceway_ids, ['T-10', 'T-201']);
  assert.deepEqual(store.getTrays().map(row => row.tray_id), ['T-10', 'T-201', 'T-105']);
});

test('renaming a ductbank and its conduit is followed as well', async () => {
  const table = page.body('ductbankTable');
  const tagField = table.rows[0].cells[1].children[0];
  await page.type('ductbankTable', tagField, 'DB-9');
  assert.ok(table.rows[0].cells[1].children[0] === tagField, 'the cell being typed in is not replaced');
  assert.deepEqual(cable('B').raceway_ids, ['DB-9-C1']);
  assert.deepEqual(cable('B').route_segments[0], { type: 'tray', tray_id: 'DB-9-C1', conduit_id: 'C1', ductbankTag: 'DB-9' });
  const idField = table.children.find(row => row.classList.contains('conduit-container')).cells[0].children[0].tBodies[0].rows[0].cells[0].children[0];
  await page.type('ductbankTable', idField, 'C7');
  assert.deepEqual(cable('B').raceway_ids, ['DB-9-C7']);
  assert.equal(cable('B').route_segments[0].conduit_id, 'C7');
  assert.deepEqual(conduitIds(), ['DB-9/C7', '/S1']);
  assert.deepEqual(missing(), []);
});

test('Add/Import Conduits stores the conduits it lists', async () => {
  page.press('wizard-load-sample');
  await page.wait(20);
  assert.equal(page.document.getElementById('wizard-status').textContent, '3 conduits added to the schedule and saved. 1 conduit already on the schedule: only blank values were filled. No ductbank DB-404 on the schedule: 1 conduit added as standalone. They move into the ductbank once it is added. 1 row has no conduit ID and was left out.');
  assert.equal(page.document.getElementById('wizard-conduit-table').tBodies[0].rows.length, 5);
  assert.deepEqual(store.getDuctbanks()[0].conduits.map(row => [row.conduit_id, row.trade_size, Number(row.end_x)]), [['C7', '2', 50], ['C2', '1 1/2', 50]],
    'a listed conduit keeps its size; a new one takes the ductbank\'s ends');
  assert.deepEqual(conduitIds(), ['DB-9/C7', 'DB-9/C2', '/S1', '/S2', 'DB-404/X1']);
  assert.equal(store.getConduits().find(row => row.conduit_id === 'S2').end_x, 40.5, 'a coordinate is stored as a number');
  assert.deepEqual(page.body('conduitTable').rows.map(row => row.querySelector('[name="conduit_id"]').value), ['S1', 'S2', 'X1']);
});

test('a collaborator\'s save shows every stored value and strips none', () => {
  store.setTrays(store.getTrays().map(row => (row.tray_id === 'T-105' ? { ...row, num_slots: 3, slot_groups: { 0: 'control' } } : row)));
  page.fire('ctr:remote-applied', {});
  const shown = page.cell('trayTable', trayRow('T-105'), 'slot_groups').value;
  assert.equal(shown, '{"0":"control"}');
  const stored = store.getTrays().find(row => row.tray_id === 'T-105');
  assert.equal(stored.num_slots, 3);
  assert.deepEqual(stored.slot_groups, { 0: 'control' });
  assert.deepEqual(conduitIds(), ['DB-9/C7', 'DB-9/C2', '/S1', '/S2', 'DB-404/X1']);
});

test('deleting a raceway in use says which cables it affects', () => {
  const impact = store.getProjectEntityDeletionImpact('raceways', [{ kind: 'tray', id: 'T-105' }, { kind: 'tray', id: 'T-201' }, { kind: 'ductbank', id: 'DB-9' }, { kind: 'conduit', id: 'C7', parent: 'DB-9' }, { kind: 'conduit', id: 'S1' }]);
  assert.deepEqual(impact.dependencies.map(entry => entry.message), [
    'Cable A will keep its assignment to T-201 until you change it.',
    'Cable B will keep its assignment to DB-9-C7 until you change it.',
    'Cable C will keep its assignment to T-105 until you change it.'
  ]);
});

test('deleting asks first when cables use a tray, and reports their links after', async () => {
  const button = text => page.document.querySelectorAll('button').find(entry => entry.textContent === text);
  page.press('delete-tray-btn');
  assert.equal(store.getTrays().length, 3, 'nothing is deleted before the answer');
  button('Cancel').click();
  await page.wait(10);
  assert.equal(store.getTrays().length, 3);
  page.press('delete-tray-btn');
  button('Delete and Flag Links').click();
  await page.wait(10);
  assert.equal(store.getTrays().length, 0);
  assert.deepEqual(missing(), [
    'Cable A is assigned to T-10, which is not on the Raceway Schedule.',
    'Cable A is assigned to T-201, which is not on the Raceway Schedule.',
    'Cable C is assigned to T-105, which is not on the Raceway Schedule.'
  ]);
  // No cable uses the standalone conduits, but the whole list goes.
  page.press('delete-conduit-btn');
  page.document.querySelectorAll('button').filter(entry => entry.textContent === 'Delete').at(-1).click();
  await page.wait(10);
  assert.deepEqual(conduitIds(), ['DB-9/C7', 'DB-9/C2']);
});
