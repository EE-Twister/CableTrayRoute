/**
 * Opening the Raceway Schedule on what earlier versions stored: ductbank
 * conduits that are in the conduit list as well, some with values only the
 * list has, and a conduit type and size the list boxes do not offer.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { openFakePage } from './helpers/fakePage.mjs';

const ends = { start_x: 0, start_y: 0, start_z: 0, end_x: 50, end_y: 0, end_z: 0 };
const page = await openFakePage({
  html: 'racewayschedule.html',
  script: 'src/racewayschedule.js',
  before(store) {
    store.setTrays([{ tray_id: 'T-1', inside_width: '24', tray_depth: '4', ...ends }]);
    store.setDuctbanks([{ tag: 'DB-1', ...ends, conduits: [
      { conduit_id: 'C1', type: 'EMT', trade_size: '2', ...ends },
      { conduit_id: 'C2', type: 'PVC', trade_size: '4', material: 'HDPE', ...ends },
      { conduit_id: 'C3', type: 'EMT', trade_size: '1', ...ends }
    ] }]);
    store.setConduits([
      { ductbankTag: 'DB-1', conduit_id: 'C1', type: 'EMT', trade_size: '2', material: 'Aluminum', ...ends, end_x: '50', catalog_number: 'CAT-7', description: 'spare' },
      { ductbankTag: 'DB-1', conduit_id: 'C1', type: 'EMT', trade_size: '3', ...ends, capacity: 40 },
      { conduit_id: 'C3', type: 'EMT', trade_size: '1', ...ends, description: 'names no ductbank' },
      { conduit_id: 'S1', type: 'EMT', trade_size: '1', ...ends }
    ]);
  }
});
const { store } = page;

test('a ductbank conduit takes the values only the list has', async () => {
  assert.deepEqual(page.problems.map(error => error.stack), []);
  await page.type('trayTable', page.cell('trayTable', 0, 'start_x'), '1');
  await page.wait(200);
  const listed = store.getDuctbanks()[0].conduits;
  assert.deepEqual(listed.map(row => row.conduit_id), ['C1', 'C2', 'C3']);
  assert.equal(listed[2].description, 'names no ductbank');
  const { material, catalog_number: catalogNumber, description, capacity, trade_size: tradeSize, end_x: endX } = listed[0];
  assert.deepEqual({ material, catalogNumber, description, capacity, tradeSize, endX: Number(endX) },
    { material: 'Aluminum', catalogNumber: 'CAT-7', description: 'spare', capacity: 40, tradeSize: '2', endX: 50 });
  // A save after a tray edit used to store every ductbank conduit in the conduit list as well.
  assert.deepEqual(store.getConduits().map(row => row.conduit_id), ['S1']);
});

test('values that differ are named, not dropped without a word', () => {
  const texts = [];
  const read = element => { if (element.textContent) texts.push(element.textContent); element.children.forEach(read); };
  read(page.document.body);
  assert.match(texts.join('\n'), /The other copy had: C1 in DB-1: Trade Size 3\./);
});

test('a type, size and material the lists do not offer survive an edit', () => {
  const { type, trade_size: tradeSize, material } = store.getDuctbanks()[0].conduits[1];
  assert.deepEqual({ type, tradeSize, material }, { type: 'PVC', tradeSize: '4', material: 'HDPE' });
});

test('deleted ductbanks take their conduits out of the conduit list too', async () => {
  page.press('delete-ductbank-btn');
  page.document.querySelectorAll('button').filter(entry => entry.textContent === 'Delete').at(-1).click();
  await page.wait(20);
  assert.deepEqual([store.getDuctbanks(), store.getConduits().map(row => row.conduit_id)], [[], ['S1']]);
});
