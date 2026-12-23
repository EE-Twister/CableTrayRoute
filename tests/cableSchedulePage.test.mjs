// The Cable Schedule page itself: Undo while cables change elsewhere, Insert
// Row, and the choices of a merge import.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { openFakePage } from './helpers/fakePage.mjs';

const cable = (id, extra = {}) => ({ id, tag: id.toUpperCase(), from_tag: 'MCC-1', to_tag: 'P-1', length: '100', conductor_size: '#4 AWG', ...extra });
const page = await openFakePage({
  html: 'cableschedule.html', script: 'src/pages/cableschedule.js',
  files: Object.fromEntries(['sampleCables', 'sampleCableTemplates'].map(name => [`./examples/${name}.json`, fs.readFileSync(new URL(`../examples/${name}.json`, import.meta.url), 'utf8')])),
  before: store => {
    store.setEquipment([{ id: 'mcc-1', tag: 'MCC-1' }, { id: 'mcc-2', tag: 'MCC-2' }]);
    store.setCables([cable('c-1', { notes: 'keep' }), cable('c-2', { route_segments: [{ type: 'tray', tray_id: 'T-1' }] })]);
  }
});
const { store } = page;
const TABLE = 'cableScheduleTable';
const tags = () => store.getCables().map(row => row.tag);
const button = (text, root = page.document) => root.querySelectorAll('button').find(entry => entry.textContent === text);
const rowButton = (row, name) => page.body(TABLE).rows[row].querySelector(`.${name}`);

test('undo on the page takes back only its own change', async () => {
  assert.deepEqual(page.problems.map(error => error.stack), []);
  await page.type(TABLE, page.cell(TABLE, 0, 'from_tag'), 'MCC-2');
  assert.equal(store.getCables()[0].sourceEquipmentId, 'mcc-2');
  // A collaborator's save adds a cable.
  store.setCables([...store.getCables(), cable('c-3')]);
  page.fire('ctr:remote-applied', {});
  assert.equal(page.body(TABLE).rows.length, 3);
  globalThis.__undoManager.undo();
  assert.deepEqual(tags(), ['C-1', 'C-2', 'C-3']);
  assert.equal(store.getCables()[0].from_tag, 'MCC-1');
  assert.equal(store.getCables()[0].sourceEquipmentId, 'mcc-1');
  assert.equal(page.cell(TABLE, 0, 'from_tag').value, 'MCC-1');
});

test('Insert Row on the page starts an empty cable', async () => {
  rowButton(0, 'insertBelowBtn').click();
  await page.type(TABLE, page.cell(TABLE, 1, 'tag'), 'C-NEW');
  const inserted = store.getCables()[1];
  assert.equal(inserted.tag, 'C-NEW');
  assert.equal(inserted.circuitId, inserted.id);
  assert.equal(inserted.route_segments, undefined);
  assert.equal(inserted.targetEquipmentId, undefined);
  globalThis.__undoManager.undo();
  assert.deepEqual(tags(), ['C-1', 'C-2', 'C-3']);
});

async function importFile(rows, choose = {}) {
  globalThis.XLSX = { read: () => ({ SheetNames: ['S'], Sheets: { S: {} } }), utils: { sheet_to_json: () => rows } };
  await page.document.getElementById(TABLE) && globalThis.cableScheduleTable.importXlsx({ arrayBuffer: async () => new ArrayBuffer(0) });
  await page.wait(5);
  Object.entries(choose).forEach(([id, value]) => {
    const select = page.document.getElementById(id);
    select.value = value;
    select.dispatchEvent({ type: 'change' });
  });
  const preview = page.document.body.querySelectorAll('.import-preview-list').at(-1).children.map(line => line.textContent);
  button('Import Rows').click();
  await page.wait(5);
  return preview;
}

const FILE = [
  { 'Cable Tag': 'C-1', 'Run Length': 120, Notes: '' },
  { 'Cable Tag': 'C-9', 'Run Length': 30, Notes: '' },
  { 'Cable Tag': 'c-9', 'Run Length': '', Notes: 'second line' }
];

test('a merge import keeps the schedule\'s values unless asked, and makes one row of a repeated new tag', async () => {
  const preview = await importFile(FILE);
  assert.deepEqual(preview, [
    'Preview: 1 create, 1 update, 1 conflict, 0 unchanged.',
    '2 existing rows not in the file stay.',
    '1 row repeats a new ID from the file and will be merged into one row.',
    '1 value in the file differs and will not be used:',
    'C-1, Length (ft): 100 stays, not 120'
  ]);
  assert.deepEqual(tags(), ['C-1', 'C-2', 'C-3', 'C-9']);
  const [first, , , added] = store.getCables();
  assert.deepEqual([Number(first.length), first.notes], [100, 'keep']);
  assert.deepEqual([Number(added.length), added.notes], [30, 'second line']);
});

test('the user can take the file\'s values and clear what is blank in it', async () => {
  const preview = await importFile(FILE.slice(0, 1), { 'import-conflict-mode': 'file', 'import-blank-mode': 'clear' });
  assert.deepEqual(preview, [
    'Preview: 0 create, 1 update, 0 conflict, 0 unchanged.',
    '3 existing rows not in the file stay.',
    '1 value on the schedule will be replaced by the file.',
    '1 value on the schedule will be cleared.'
  ]);
  const [first] = store.getCables();
  assert.deepEqual([Number(first.length), first.notes, first.from_tag], [120, '', 'MCC-1'], 'a column the file does not have is untouched');
  assert.equal(first.id, 'c-1');
});

test('an imported tag or rating that the file holds as a number is stored as text, a length as a number', async () => {
  await importFile([{ 'Cable Tag': 501, 'From Tag': 7, 'Run Length': '42', 'insulation_rating': 90, 'raceway_ids': 101 }]);
  const added = store.getCables().find(row => `${row.tag}` === '501');
  assert.deepEqual([added.tag, added.from_tag, added.length, added.insulation_rating, added.raceway_ids], ['501', '7', 42, '90', ['101']]);
  globalThis.__undoManager.undo();
});

const plain = rows => JSON.parse(JSON.stringify(rows));
// What the page works out itself, for every cable, after any edit.
const CALCULATED = ['calc_ampacity', 'code_reference', 'voltage_drop_pct', 'sizing_warning', 'last_modified'];
const entered = rows => plain(rows).map(row => Object.fromEntries(Object.entries(row).filter(([key]) => !CALCULATED.includes(key))));

test('editing one cable of the workflow sample writes nothing to the others', async () => {
  // The review's case: one length edit set 12 of these 14 cables to 60 °C, all 14 to Conduit and all 14 to a blank diameter.
  const sample = JSON.parse(fs.readFileSync(new URL('../samples/project-workflow-core.json', import.meta.url), 'utf8'));
  // One cable from the One-Line, which names its parallel runs and resistance the older way.
  sample.cables[1] = { ...sample.cables[1], parallel_runs: 2, impedance_per_1000ft: 0.05 };
  store.setCables(sample.cables);
  const before = entered(store.getCables());
  const row = before.findIndex(entry => entry.tag === 'CBL-MCC-PMP-101');
  await page.type(TABLE, page.cell(TABLE, row, 'length'), '300');
  // The edited cable's own older copy of the length (95 ft) goes with the new one.
  const { length_ft: olderLength, ...edited } = before[row];
  assert.equal(olderLength, 95);
  assert.deepEqual(entered(store.getCables()), before.map((entry, index) => (index === row ? { ...edited, length: 300 } : entry)));
  assert.equal(page.cell(TABLE, row, 'insulation_rating').options[0].textContent, 'Not set');
  assert.equal(page.cell(TABLE, row, 'insulation_rating').value, '');
  // THHN stands for 90 °C while the rating itself is not entered.
  assert.match(page.cell(TABLE, row, 'calc_ampacity').title, /90 °C is used, from insulation type THHN/);
});

test('a new conductor size takes the hidden diameter and weight of the old cable along', async () => {
  const pump = () => store.getCables().find(entry => entry.tag === 'CBL-MCC-PMP-101');
  const row = store.getCables().findIndex(entry => entry.tag === 'CBL-MCC-PMP-101');
  const note = () => page.document.getElementById('cable-dimension-note').textContent;
  const before = pump();
  // The sample's #4 cable: 0.750 in, stored where the schedule does not show it.
  assert.deepEqual([before.conductor_size, Number(before.diameter), before.cable_od ?? ''], ['#4 AWG', 0.75, '']);
  await page.type(TABLE, page.cell(TABLE, row, 'conductor_size'), '1/0 AWG');
  await page.wait(350);
  assert.deepEqual([pump().conductor_size, pump().diameter, pump().weight, pump().insulation_type], ['1/0 AWG', undefined, undefined, before.insulation_type]);
  assert.match(note(), /CBL-MCC-PMP-101: the outside diameter of 0.75 in belonged to the earlier cable/);
  // The table does not bring it back with the next edit, and Undo does.
  await page.type(TABLE, page.cell(TABLE, row, 'cable_od'), '1.4');
  await page.wait(350);
  assert.deepEqual([pump().cable_od, pump().diameter], [1.4, undefined]);
  await page.type(TABLE, page.cell(TABLE, row, 'conductors'), '4');
  await page.wait(350);
  assert.equal(pump().cable_od, 1.4);
  assert.match(note(), /the Cable O\.D\. of 1\.4 in was entered before this change/);
  for (let i = 0; i < 10 && pump().conductor_size !== '#4 AWG'; i += 1) globalThis.__undoManager.undo();
  assert.deepEqual([pump().conductor_size, pump().diameter, pump().weight], ['#4 AWG', before.diameter, before.weight]);
});

test('the cable editor stores the fields that were changed, and a new cable the ones filled in', async () => {
  const before = entered(store.getCables());
  const form = page.document.getElementById('cable-editor-form');
  const field = key => page.document.getElementById('cable-editor-body').querySelector(`[name="${key}"]`);
  const submit = () => form.dispatchEvent({ type: 'submit', preventDefault() {} });
  rowButton(0, 'viewBtn').click();
  assert.equal(field('install_method').value, '', 'the editor does not suggest a value the cable lacks');
  submit();
  assert.deepEqual(entered(store.getCables()), before, 'saving without a change stores nothing');
  rowButton(0, 'viewBtn').click();
  field('install_method').value = 'Tray';
  submit();
  assert.deepEqual(entered(store.getCables()), [{ ...before[0], install_method: 'Tray' }, ...before.slice(1)]);

  const adding = page.document.getElementById('add-row-btn').listeners.get('click');
  await adding.at(-1)({ preventDefault() {}, stopImmediatePropagation() {} });
  field('tag').value = 'C-ADDED';
  field('length').value = '42';
  submit();
  const { id, circuitId, ...added } = entered(store.getCables()).at(-1);
  assert.deepEqual(added, { tag: 'C-ADDED', length: 42 }, 'no size, type or rating that nobody chose');
  assert.equal(circuitId, id);
});

test('Load Sample Cables asks first, can be undone, and keeps the project\'s typicals', async () => {
  const before = entered(store.getCables());
  store.setCableTemplates([{ template_id: 'own', label: 'Our 480 V feeder' }]);
  page.press('load-sample-cables-btn');
  await page.wait(20);
  assert.equal(page.document.body.querySelectorAll('h2').at(-1).textContent, `Replace ${before.length} cables?`);
  assert.deepEqual(entered(store.getCables()), before);
  button('Replace').click();
  await page.wait(20);
  assert.equal(store.getCables().length, 3);
  assert.equal(store.getCableTemplates()[0].label, 'Our 480 V feeder');
  assert.equal(store.getCableTemplates().length, 4);
  globalThis.__undoManager.undo();
  assert.deepEqual(entered(store.getCables()), before);
});

test('the Length cell shows the length that the studies use, and leaves the stored one alone', async () => {
  const base = { from_tag: 'MCC-1', to_tag: 'P-1', conductor_size: '#4 AWG' };
  const old = [
    { ...base, id: 'l-1', tag: 'L-1', length: '95 ft' },
    { ...base, id: 'l-2', tag: 'L-2', length_ft: 140 },
    // 30 m / 0.3048 = 98.4252 ft
    { ...base, id: 'l-3', tag: 'L-3', length: 30, length_unit: 'm' },
    { ...base, id: 'l-4', tag: 'L-4', length: '1 200' },
    { ...base, id: 'l-5', tag: 'L-5', length: 80 },
    { ...base, id: 'l-6', tag: 'L-6' },
  ];
  store.setCables(old);
  page.fire('ctr:remote-applied', {});
  const cells = () => old.map((_, row) => String(page.cell(TABLE, row, 'length').value));
  assert.deepEqual(cells(), ['95', '140', '98.4252', '1200', '80', '']);
  assert.match(page.cell(TABLE, 0, 'length').title, /Stored as "95 ft"\. The studies use 95 ft\./);
  assert.ok(!page.cell(TABLE, 4, 'length').title);

  await page.type(TABLE, page.cell(TABLE, 0, 'notes'), 'checked');
  const kept = store.getCables().map(({ length, length_ft: feet, length_unit: unit }) => [length, feet, unit]);
  assert.deepEqual(kept, [['95 ft', undefined, undefined], [undefined, 140, undefined], [30, undefined, 'm'], ['1 200', undefined, undefined], [80, undefined, undefined], [undefined, undefined, undefined]]);

  // A typed length replaces every older one.
  await page.type(TABLE, page.cell(TABLE, 1, 'length'), '150');
  await page.type(TABLE, page.cell(TABLE, 2, 'length'), '100');
  assert.deepEqual(store.getCables().slice(1, 3).map(({ length, length_ft: feet, length_unit: unit }) => [length, feet, unit]), [[150, undefined, undefined], [100, undefined, undefined]]);
});

test('Route All says how many cables can be routed and opens Optimal Route', async () => {
  const at = (id, start, end) => cable(id, { start_x: start, start_y: 0, start_z: 0, ...(end === undefined ? {} : { end_x: end, end_y: 0, end_z: 0 }) });
  // One starts at 0, 0, 0, which is a point like any other.
  store.setCables([at('r-1', 0, 50), at('r-2', 10, 90), at('r-3', 5)]);
  page.fire('ctr:remote-applied', {});
  page.press('auto-route-all-btn');
  await page.wait(5);
  assert.match(page.document.body.querySelectorAll('.modal-description').at(-1).textContent, /^2 cables have a start and an end point and can be routed there\. 1 without them is left out until the points are entered\.$/);
  button('Open Optimal Route →').click();
  await page.wait(5);
  assert.match(String(globalThis.window.location.href), /optimalRoute\.html$/);
});

test('Save keeps a schedule with a half-finished cable, and says what is missing', async () => {
  // Save refused the whole list while one cable had an empty field, and a refused export showed two boxes.
  store.setCables([cable('s-1', { cable_type: 'Control', length: '95 ft', vendor_field: 'kept' }), { id: 's-2', tag: 'S-2', cable_type: 'Control' }]);
  page.fire('ctr:remote-applied', {});
  const dialogs = () => page.document.body.querySelectorAll('h2').length;
  const open = dialogs();
  const before = entered(store.getCables());
  page.press('save-schedule-btn');
  await page.wait(20);
  assert.equal(dialogs(), open, 'no box in the way');
  assert.match(page.document.getElementById('cable-validation-summary').textContent, /^Kept in this browser\. 1 cable still lacks a required field, marked in the table: Tag, From Tag, To Tag, Conductor Size or Length/);
  assert.deepEqual(entered(store.getCables()), before);
  assert.equal(store.getCables()[0].vendor_field, 'kept');
  await page.type(TABLE, page.cell(TABLE, 1, 'notes'), 'later');
  assert.match(page.document.getElementById('cable-validation-summary').textContent, /^1 cable still lacks/, 'an edit is not saved yet');
});
