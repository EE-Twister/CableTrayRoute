// The Raceway Schedule when the product catalog arrives after the page is
// drawn. The rows were drawn again without their hidden columns, so Start X sat
// under Inside Width: typing 36 there moved the tray and left its width at 24.
import assert from 'node:assert/strict';
import test from 'node:test';
import { openFakePage } from './helpers/fakePage.mjs';

const ends = { start_x: 7, start_y: 8, start_z: 12, end_x: 160, end_y: 8, end_z: 12 };
const TRAY = { tray_id: 'TR-1', inside_width: 24, tray_depth: 6, ...ends };
const CONDUIT = { conduit_id: 'S1', type: 'EMT', trade_size: '2', ...ends };
const NESTED = { conduit_id: 'C1', type: 'EMT', trade_size: '2', ...ends, ductbankTag: 'DB-1' };
const BARE = { conduit_id: 'C2', ...ends, ductbankTag: 'DB-1' };
let sendCatalog;
const catalog = new Promise(resolve => { sendCatalog = resolve; });
const page = await openFakePage({
  html: 'racewayschedule.html', script: 'src/racewayschedule.js',
  before(store) {
    store.setTrays([TRAY, { ...TRAY, tray_id: 'TR-2', tray_type: 'Ladder' }]);
    store.setConduits([CONDUIT, { ...CONDUIT, conduit_id: 'S2', trade_size: '2"' }]);
    store.setDuctbanks([{ tag: 'DB-1', ...ends, expanded: true, conduits: [NESTED, BARE] }]);
    const fetchFile = globalThis.fetch;
    globalThis.fetch = path => (/manufacturer_catalog/.test(path) ? catalog.then(() => ({ ok: true, status: 200, json: async () => [], text: async () => '[]' })) : fetchFile(path));
  }
});
const { store } = page;
const visible = row => row.cells.map((cell, index) => (['column-hidden', 'raceway-column-hidden', 'group-hidden'].some(name => cell.classList.contains(name)) ? -1 : index)).filter(index => index >= 0);
const heading = tableId => page.document.getElementById(tableId).children.find(child => child.tagName === 'THEAD').children.at(-1);
const aligned = tableId => page.body(tableId).rows.filter(row => !row.classList.contains('conduit-container'))
  .forEach(row => assert.deepEqual(visible(row), visible(heading(tableId)), `${tableId}: the same columns are hidden in the heading and in the row`));

test('headings and cells hide the same columns after the catalog arrives late', async () => {
  assert.deepEqual(page.problems.map(error => error.stack), []);
  await page.wait(30);
  ['trayTable', 'conduitTable', 'ductbankTable'].forEach(aligned);
  assert.ok(visible(heading('trayTable')).length < 10, 'the first view hides columns');
  sendCatalog();
  await page.wait(30);
  ['trayTable', 'conduitTable', 'ductbankTable'].forEach(aligned);
});

test('a width typed under Inside Width is the width', async () => {
  const table = page.document.getElementById('trayTable');
  const widthHeading = heading('trayTable').cells.findIndex(cell => cell.dataset.columnKey === 'inside_width');
  const under = page.body('trayTable').rows[0].cells.filter((_, index) => visible(page.body('trayTable').rows[0]).includes(index))[visible(heading('trayTable')).indexOf(widthHeading)];
  assert.ok(table);
  await page.type('trayTable', under.children[0], '36');
  await page.wait(200);
  const [tray, other] = store.getTrays();
  assert.deepEqual([tray.inside_width, tray.start_x], ['36', 7]);
  assert.deepEqual({ ...other, id: 0 }, { ...TRAY, tray_id: 'TR-2', tray_type: 'Ladder', id: 0 }, 'the other tray keeps exactly what it had');
  assert.equal('cover_condition' in tray, false, 'a value nobody gave is not stored');
});

test('drawing the ductbank again keeps its columns in step and invents no conduit type, material or size', async () => {
  page.body('ductbankTable').rows[0].cells[0].children[0].click();
  aligned('ductbankTable');
  await page.type('ductbankTable', page.body('ductbankTable').rows[0].cells[2].children[0], 'SWBD-1');
  await page.wait(200);
  const [bank] = store.getDuctbanks();
  assert.equal(bank.from, 'SWBD-1');
  assert.deepEqual(bank.conduits, [NESTED, BARE]);
  assert.equal(store.getEveryConduit().find(row => row.conduit_id === 'C2').type, undefined);
});

test('a new conduit type keeps the trade size it also has, and asks for one it does not', async () => {
  const type = page.cell('conduitTable', 0, 'type');
  type.value = 'RMC';
  type.dispatchEvent({ type: 'change' });
  assert.equal(page.cell('conduitTable', 0, 'trade_size').value, '2');
  type.value = '';
  type.dispatchEvent({ type: 'change' });
  assert.equal(page.cell('conduitTable', 0, 'trade_size').value, '');
});

test('a new conduit type keeps a size written with an inch mark, as in the samples', async () => {
  assert.equal(page.cell('conduitTable', 1, 'trade_size').value, '2"');
  const type = page.cell('conduitTable', 1, 'type');
  type.value = 'RMC';
  type.dispatchEvent({ type: 'change' });
  assert.equal(page.cell('conduitTable', 1, 'trade_size').value, '2');
});

test('a tray whose number tag comes from a spreadsheet is found by the cables that name it', async () => {
  globalThis.XLSX = { read: () => ({ SheetNames: ['S'], Sheets: { S: {} } }), utils: { sheet_to_json: () => [{ 'Tray ID': 101, 'Start X': '0', 'End X': 10, 'Inside Width (in)': 24 }] } };
  const input = page.document.getElementById('import-tray-xlsx-input');
  input.dispatchEvent({ type: 'change', target: { files: [{ arrayBuffer: async () => new ArrayBuffer(0) }], value: '' } });
  await page.wait(20);
  page.document.querySelectorAll('button').filter(button => button.textContent === 'Apply Import').at(-1).click();
  await page.wait(300);
  const tray = store.getTrays().at(-1);
  assert.deepEqual([tray.tray_id, tray.start_x, tray.end_x, tray.inside_width], ['101', 0, 10, '24']);
});
