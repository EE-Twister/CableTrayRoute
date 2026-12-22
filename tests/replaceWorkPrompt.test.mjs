// Sample and delete buttons ask before they take rows away, and can open the
// sample as a project of its own that leaves the open one alone.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { openFakePage } from './helpers/fakePage.mjs';

const read = name => fs.readFileSync(new URL(`../examples/${name}`, import.meta.url), 'utf8');
const ends = { start_x: 0, start_y: 0, start_z: 0, end_x: 50, end_y: 0, end_z: 0 };
const OWN = ['P-1', 'P-2'].map(tag => ({ id: tag, tag, cable_type: 'Power' }));
const page = await openFakePage({
  html: 'racewayschedule.html', script: 'src/racewayschedule.js',
  files: { 'examples/sampleRaceways.json': read('sampleRaceways.json') },
  before(store) {
    store.setTrays([{ tray_id: 'T-OWN', ...ends }, { tray_id: 'T-OWN-2', ...ends }]);
    store.setConduits([{ conduit_id: 'S1', type: 'EMT', trade_size: '1', ...ends }]);
    store.setDuctbanks([{ tag: 'DB-9', ...ends, conduits: [{ conduit_id: 'C1', type: 'EMT', trade_size: '1', ductbankTag: 'DB-9', ...ends }] }]);
    store.setCables(OWN);
    store.saveProject('Plant');
  }
});
const { store, document } = page;
const { listSavedProjects, readSavedProject } = await import('../projectStorage.js');
const { askBeforeLosingRows, describeRows } = await import('../src/replaceWorkPrompt.js');
const button = text => document.body.querySelectorAll('button').filter(entry => entry.textContent === text).at(-1);
const title = () => document.body.querySelectorAll('h2').map(entry => entry.textContent).at(-1);
const trays = () => store.getTrays().map(row => row.tray_id);
globalThis.history = { replaceState(_state, _title, address) { globalThis.newAddress = address; } };

test('names the rows, leaves out what there is none of, and does not ask about nothing', async () => {
  assert.equal(describeRows([[14, 'cable'], [6, 'tray'], [0, 'conduit'], [1, 'ductbank']]), '14 cables, 6 trays and 1 ductbank');
  const buttons = document.body.querySelectorAll('button').length;
  assert.equal(await askBeforeLosingRows({ rows: [[0, 'cable'], [0, 'tray']], detail: '' }), 'go');
  assert.equal(document.body.querySelectorAll('button').length, buttons);
});

test('the raceway sample asks with the row counts, and the focus is on Cancel', async () => {
  page.press('raceway-load-samples');
  await page.wait(20);
  assert.equal(title(), 'Replace 2 trays, 2 conduits and 1 ductbank?', 'the ductbank conduit is stored twice and counted once');
  assert.equal(document.activeElement.textContent, 'Cancel');
  assert.deepEqual(trays(), ['T-OWN', 'T-OWN-2'], 'nothing changes before the answer');
  button('Cancel').click();
  await page.wait(20);
  assert.deepEqual(trays(), ['T-OWN', 'T-OWN-2']);
});

test('Delete All of trays that no cable uses asks as well', async () => {
  page.press('delete-tray-btn');
  assert.equal(title(), 'Delete 2 trays?');
  button('Cancel').click();
  await page.wait(10);
  assert.equal(trays().length, 2);
});

test('a practice project gets the sample, and the open project stays exactly as it was saved', async () => {
  const before = JSON.stringify(readSavedProject('Plant'));
  page.press('raceway-load-samples');
  await page.wait(20);
  button('Open as a practice project').click();
  await page.wait(200);
  page.leavePage();
  assert.deepEqual(listSavedProjects(), ['Plant', 'Sample raceways practice']);
  assert.equal(JSON.stringify(readSavedProject('Plant')), before, 'the page saves on every change under the name it was opened with');
  assert.match(globalThis.newAddress, /#Sample%20raceways%20practice$/);
  assert.deepEqual(trays(), ['TRAY-01']);
  assert.deepEqual(store.getCables(), []);
  assert.equal(store.getProjectSaveState().state, 'saved');
});
