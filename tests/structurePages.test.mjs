/**
 * The fault bracing, fill, bend, sag, clash, hardware and layout pages as a person uses them: once with no project, and in the gallery's
 * Project Workflow Core sample. Wind, seismic, span and load combinations are in siteStrip.test.mjs.
 * STRUCTURE_CASE=cleat runs only the cases with that word. Each case runs in a process of its own (tests/helpers/blankPage.mjs).
 */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { promisify } from 'node:util';
import { pageEntry } from './helpers/oneOffPageList.mjs';

const text = element => element.textContent.replace(/\s+/g, ' ').trim();
const headline = root => text(root.querySelector('.answer__headline'));
const badge = root => text(root.querySelector('.answer .viz-badge')).replace(/^[^A-Za-z]+|^i(?=[A-Z])/, '');
const change = field => ['input', 'change'].forEach(type => field.dispatchEvent(new Event(type, { bubbles: true })));

/** A page with nothing open, or on the gallery sample. `run` gets the data store before the page starts. */
async function open(name, { sample = false, project = '', run = null } = {}) {
  const { openBlankPage } = await import('./helpers/blankPage.mjs');
  let store;
  const page = await openBlankPage({
    ...pageEntry(name), project: sample ? 'Core sample' : project,
    before: async dataStore => {
      store = dataStore;
      if (sample) {
        const { migrateSampleProject, sampleProjectToImportPayload } = await import('../analysis/sampleGallery.mjs');
        dataStore.importProject(sampleProjectToImportPayload(migrateSampleProject(JSON.parse(fs.readFileSync(new URL('../samples/project-workflow-core.json', import.meta.url), 'utf8')))));
        dataStore.setStudies({});
      }
      await run?.(dataStore);
    },
  });
  return { ...page, store };
}
const choose = (page, on, off) => { page.byId(off).checked = false; page.byId(on).checked = true; change(page.byId(on)); };
const press = async (page, id, ms = 60) => { page.byId(id).click(); await page.wait(ms); };
const shortCircuit = async () => { await (await import('../studies/shortCircuit.js')).runShortCircuitStudy({ method: 'ANSI' }); };

const CASES = {
  async 'cleat: one cable with no project, the answer first and a spacing that works'() {
    const page = await open('cableFaultBracing');
    await press(page, 'calcBtn');
    assert.match(text(page.document.querySelector('.field-message')), /Enter the fault current at the cable/, 'nothing is made up');
    page.type('faultCurrent', '25');
    page.type('xrRatio', '10');
    page.type('spacing', '50');
    page.type('cleatSpacing', '900');
    await press(page, 'calcBtn');
    const results = page.byId('results');
    // κ = 1.02 + 0.98 e^(-0.3) = 1.746, peak 61.73 kA, √3e-7 x 61730² / 0.05 = 13200 N/m, x 0.9 m x 2.5 = 29.70 kN (6677 lbf).
    assert.match(headline(results), /^Each cleat must be rated for at least 29\.7 kN|^Each cleat must be rated for at least 66(76|77) lbf/);
    assert.equal(badge(results), 'Result', 'without a rating there is no verdict');
    page.type('cleatRating', '20');
    await page.wait(30);
    assert.match(headline(results), /is too weak/);
    assert.equal(badge(results), 'Fails');
    // 20 kN / (13200 N/m x 2.5) = 606 mm: the button puts the cleats 600 mm apart, and the answer follows.
    results.querySelector('[data-answer-action="closer"]').click();
    await page.wait(30);
    assert.equal(page.byId('cleatSpacing').value, '600');
    assert.equal(badge(results), 'Near the limit');
    assert.ok(results.querySelector('#bracing-chart svg'));
    assert.doesNotMatch(page.stored(), /faultCurrent|cleat/i);
    assert.deepEqual(page.problems, []);
  },

  async 'cleat: every cable at the fault current of its own bus'() {
    const page = await open('cableFaultBracing', { sample: true, run: shortCircuit });
    choose(page, 'modeSchedule', 'modeSingle');
    page.type('cleatRating', '20');
    await press(page, 'calcBtn', 150);
    const results = page.byId('scheduleResults');
    const { readProjectValues } = await import('../src/projectValues.js');
    const rows = [...results.querySelectorAll('tbody tr')].map(row => [...row.children].map(text));
    const pump = rows.find(([tag]) => tag === 'CBL-MCC-PMP-101');
    // The pump cable takes the current at MCC-101 and not one current for all.
    assert.equal(Number(pump[3]), Number(readProjectValues().cable('CBL-MCC-PMP-101').highestFaultKA.value.toFixed(2)));
    assert.equal(pump[5], 'Short Circuit');
    assert.equal(new Set(rows.map(row => row[3])).size > 3, true, 'each bus has its own current');
    // Three control cables are left out, and the answer says so.
    assert.equal(rows.length, 11);
    assert.match(text(results.querySelector('.answer')), /3 control and signal cables are not in the list/);
    // A cleat of 20 kN is too weak for some, and those rows are not green.
    assert.equal(badge(results), 'Fails');
    rows.forEach(row => assert.equal(row.at(-1), parseFloat(row.at(-2)) > 100 ? 'Fail' : 'Pass', row[0]));
    assert.deepEqual(page.problems, []);
  },

  async 'cleat: a typed current stands in only where the study has none, and is no pass'() {
    const page = await open('cableFaultBracing', { sample: true });
    choose(page, 'modeSchedule', 'modeSingle');
    page.type('cleatRating', '500');
    await press(page, 'calcBtn', 150);
    const results = page.byId('scheduleResults');
    assert.equal(headline(results), 'No cable could be checked.');
    assert.equal(results.querySelectorAll('.viz-bar__track--missing').length, 11);
    page.type('faultCurrent', '25');
    page.type('xrRatio', '10');
    await page.wait(60);
    assert.equal(badge(results), 'Check the assumed values');
    assert.match(text(results), /use the fault current typed above/);
    // One cable of the project fills the form, each value with its source.
    choose(page, 'modeSingle', 'modeSchedule');
    const picker = page.byId('cable-picker');
    picker.value = [...picker.options].find(option => /PMP-101/.test(option.textContent)).value;
    change(picker);
    assert.equal(page.byId('cableOD').value, '19.05', '0.75 in');
    assert.equal(page.byId('faultCurrent').value, '', 'no Short Circuit result: the current is asked for');
    assert.match(text(page.byId('faultCurrent').parentElement), /Missing/);
    assert.deepEqual(page.problems, []);
  },

  async 'clash: two typed trays with no project'() {
    const page = await open('clashdetect');
    assert.equal(page.byId('mode-pair').checked, true, 'without trays the page offers two typed ones');
    await press(page, 'runBtn');
    assert.match(text(page.document.querySelector('.field-message')), /Enter the inside width of tray A/);
    Object.entries({ 'width-a': '24', 'depth-a': '4', 'bottom-a': '0', 'width-b': '12', 'depth-b': '4', 'bottom-b': '0', 'pair-apart': '20' }).forEach(([id, value]) => page.type(id, value));
    await press(page, 'runBtn');
    const results = page.byId('results');
    // 20 - 12 - 6 = 2 in between them.
    assert.equal(headline(results), 'The trays are 2 in apart, and 3 in is wanted.');
    page.type('pair-apart', '16');
    await page.wait(30);
    assert.equal(headline(results), 'The trays run into each other by 2 in.');
    assert.equal(badge(results), 'Trays clash');
    page.type('bottom-b', '10');
    await page.wait(30);
    assert.equal(headline(results), 'The trays are clear of each other by 3 in or more.');
    assert.deepEqual(page.problems, []);
  },

  async 'clash: project trays with numbered places, links and assumed sizes'() {
    const row = (tray_id, start, end, more = {}) => ({ tray_id, start_x: start[0], start_y: start[1], start_z: start[2], end_x: end[0], end_y: end[1], end_z: end[2], ...more });
    const page = await open('clashdetect', { project: 'Plant', run: store => store.setTrays([
      row('TR-1', [0, 0, 10], [100, 0, 10], { inside_width: 24, tray_depth: 4 }), row('TR-2', [40, -20, 10.1], [40, 20, 10.1]), row('TR-3', [0, 2.2, 10], [30, 2.2, 10], { inside_width: 24, tray_depth: 4 }), { tray_id: 'TR-4' },
    ]) });
    await press(page, 'runBtn');
    const results = page.byId('results');
    assert.equal(headline(results), '1 pair of trays runs into each other, and 1 more is closer than 3 in.');
    assert.match(text(results.querySelector('.answer')), /TR-4.*no start and end point/);
    assert.match(text(results.querySelector('.answer')), /Assumed 12 in wide or 4 in deep.*TR-2/);
    const [first, second] = results.querySelectorAll('tbody tr');
    assert.match(text(first), /^1 ?TR-1 ?TR-2 ?width and depth assumed ?Hard clash/);
    assert.match(text(first), /40\.0 ft ?0\.0 ft/, 'the place in X and Y');
    assert.match(first.querySelector('a').getAttribute('href'), /racewayschedule\.html\?highlight=TR-1/);
    assert.match(text(second), /Too close/);
    assert.equal(results.querySelectorAll('#clash-picture [data-clash="1"]').length, 2, 'marked from above and from the side');
    page.byId('showSoft').checked = false;
    change(page.byId('showSoft'));
    await page.wait(30);
    assert.equal(results.querySelectorAll('tbody tr').length, 1);
    assert.match(text(results), /1 pair is closer than the clearance and not listed/);
    assert.deepEqual(page.problems, []);
  },

  async 'yard: the example is marked and not saved, and a typed yard is drawn whole'() {
    const page = await open('substationlayout', { project: 'Plant' });
    assert.equal(page.document.querySelectorAll('.equip-row').length, 1, 'the table starts empty');
    const form = page.byId('sl-form');
    const run = async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await page.wait(40); };
    await run();
    assert.match(text(page.document.querySelector('.field-message')), /Enter the tag and the voltage of the first item/);
    await press(page, 'load-sample-btn');
    assert.match(text(page.byId('table-note')), /^Example\./);
    await run();
    // Row 138 kV: 43 + 6 + 26 + 6 + 24 + 6 + 20 = 131 ft, and 9 + 10 ft on each side.
    assert.equal(headline(page.byId('results')), 'The fence encloses 169 by 153 ft for 8 items.');
    assert.match(text(page.byId('results')), /This is the example yard\. It was not saved/);
    assert.equal(page.store.getStudies().substationLayout, undefined);
    assert.equal(page.document.querySelectorAll('#sl-plan [data-item]').length, 8);
    // A change makes it the person's own yard.
    const kv = page.document.querySelectorAll('.e-kv')[7];
    kv.value = '';
    change(kv);
    assert.equal(page.byId('table-note').hidden, true);
    await run();
    assert.equal(badge(page.byId('results')), 'Clearances are unsure');
    assert.match(text(page.byId('yard-answer')), /CTRL.*no voltage, so the smallest clearance is drawn/);
    assert.equal(page.store.getStudies().substationLayout.equipmentCount, 8);
    // Another list can be taken back.
    await press(page, 'clear-btn');
    assert.equal(page.document.querySelectorAll('.equip-row').length, 1);
    await press(page, 'undo-table');
    assert.equal(page.document.querySelectorAll('.equip-row').length, 8);
    assert.ok(page.byId('study-review-panel').textContent.trim(), 'the review panel is there');
    assert.deepEqual(page.problems, []);
  },

  async 'yard: the One-Line brings its own types, and names what has none'() {
    const page = await open('substationlayout', { sample: true });
    await press(page, 'load-oneline-btn');
    const rows = Object.fromEntries([...page.document.querySelectorAll('.equip-row')].map(row => [row.querySelector('.e-tag').value, [row.querySelector('.e-type').value, row.querySelector('.e-kv').value]]));
    assert.deepEqual(rows['XFMR-101'], ['transformer', '0.48']);
    assert.deepEqual(rows['PMP-101'], ['motor', '0.48']);
    assert.deepEqual(rows['LP-101'], ['switchgear', '0.208']);
    assert.equal(rows['UTILITY-1'], undefined, 'the utility is not equipment of the yard');
    assert.match(text(page.byId('table-note')), /No type here for .*VFD-101.*set to Other/);
    assert.deepEqual(page.problems, []);
  },

  async 'route: a new cable has no ends, and the page says what an edit changes'() {
    const page = await open('optimalRoute');
    assert.match(text(page.byId('route-edit-scope')), /^No project is open/);
    await press(page, 'add-cable-btn');
    const ends = [...page.document.querySelectorAll('.cable-start-input, .cable-end-input')];
    assert.deepEqual(ends.map(field => field.value), Array(6).fill(''));
    assert.match(text(page.byId('route-readiness-panel').parentElement), /start\/end XYZ coordinates/);
    assert.deepEqual(page.problems, []);
  },

  async 'route: the raceway tables follow the Units setting'() {
    const page = await open('optimalRoute');
    Object.entries({ 't-id': 'TR-9', 't-sx': '0', 't-sy': '0', 't-sz': '10', 't-ex': '80', 't-ey': '0', 't-ez': '10', 't-w': '18', 't-h': '4', 't-fill': '10' }).forEach(([id, value]) => page.type(id, value));
    await press(page, 'add-tray-btn');
    const cells = () => [...page.byId('tray-utilization-container').querySelectorAll('thead th, tbody td')].map(text);
    // NEC Table 392.22(A)(1) allows 21 in² in an 18 in ladder tray, less than 40% of 18 in x 4 in. 11 in² of it is free.
    assert.deepEqual(cells().slice(2, 8), ['Start (x,y,z) (ft)', 'End (x,y,z) (ft)', 'Max Capacity (in²)', 'Current Fill (in²)', 'Utilization %', 'Available Space (in²)']);
    assert.deepEqual(cells().slice(11, 17), ['(0, 0, 10)', '(80, 0, 10)', '21.0', '10', '47.6', '11.00']);
    const { chooseUnits } = await import('../src/units/unitLayer.mjs');
    chooseUnits('metric');
    await page.wait(60);
    // 80 ft is 24.4 m, and 21 in² x 645.16 is 13,548 mm².
    assert.deepEqual(cells().slice(2, 8), ['Start (x,y,z) (m)', 'End (x,y,z) (m)', 'Max Capacity (mm²)', 'Current Fill (mm²)', 'Utilization %', 'Available Space (mm²)']);
    assert.deepEqual(cells().slice(11, 17), ['(0, 0, 3.05)', '(24.4, 0, 3.05)', '13548', '6452', '47.6', '7097']);
    chooseUnits('imperial');
    await page.wait(60);
    assert.equal(cells()[13], '21.0');
    assert.deepEqual(page.problems, []);
  },

  async 'route: trays and cables typed with no project go with the work, and leaving does not write them into another project'() {
    const page = await open('optimalRoute');
    Object.entries({ 't-id': 'TR-9', 't-sx': '0', 't-sy': '0', 't-sz': '10', 't-ex': '80', 't-ey': '0', 't-ez': '10', 't-w': '18', 't-h': '4', 't-fill': '0' }).forEach(([id, value]) => page.type(id, value));
    await press(page, 'add-tray-btn');
    await press(page, 'add-cable-btn');
    const { store } = page;
    assert.equal(store.scratch.describe()?.text, '1 cable and 1 tray');
    assert.deepEqual(store.getTrays(), [], 'the schedules themselves change only when the work is saved');
    assert.equal(store.saveScratchAsProject('Mine'), true);
    const [tray] = store.getTrays();
    assert.deepEqual([tray.tray_id, tray.inside_width, tray.tray_depth, tray.end_x, tray.typedWithoutProject], ['TR-9', 18, 4, 80, undefined]);
    assert.deepEqual(store.getCables().map(cable => [cable.tag, cable.start_x, cable.typedWithoutProject]), [['Cable 1', undefined, undefined]]);
    // Another project is opened from this page. The reload must not store this page's rows there.
    store.createNewProject('Other');
    dispatchEvent(new Event('beforeunload'));
    assert.deepEqual([store.getCables(), store.getTrays(), store.getItem('ctrSession', {})?.manualTrays || []], [[], [], []]);
    assert.deepEqual(page.problems, []);
  },

  async 'route: a cable typed with no project stays beside those of the schedule, and is gone once deleted there'() {
    const typed = { conductors: 3, conductor_size: '#4 AWG', diameter: 1, weight: 1, cable_type: 'Power', allowed_cable_group: '', raceway_ids: [], typedWithoutProject: true };
    const page = await open('optimalRoute', { run: store => {
      store.setCables([{ id: 's-1', tag: 'S-1', conductors: 3, conductor_size: '#4 AWG', diameter: 1, start_x: 0, start_y: 5, start_z: 10, end_x: 80, end_y: 5, end_z: 10 }]);
      store.setItem('ctrSession', {
        cableList: [{ ...typed, name: 'R-1', start: [0, 5, 10], end: [80, 5, 10] }],
        manualTrays: [{ tray_id: 'T-1', start_x: 0, start_y: 0, start_z: 10, end_x: 80, end_y: 0, end_z: 10, width: 12, height: 4, current_fill: 0, shape: 'STR', raceway_type: 'tray', typedWithoutProject: true }],
      });
    } });
    await page.wait(200);
    const { store } = page;
    // Before: only S-1 was left, and R-1 was gone for good when the page was closed.
    assert.deepEqual(store.getItem('ctrSession').cableList.length && [...page.document.querySelectorAll('#cable-list-container tbody tr')].length, 2);
    await press(page, 'calculate-route-btn', 3000);
    assert.deepEqual(store.getCables().map(cable => [cable.tag, cable.typedWithoutProject]), [['S-1', undefined], ['R-1', undefined]]);
    // Before: the page still held it as typed, so it came back in the project.
    store.setCables(store.getCables().filter(cable => cable.tag !== 'R-1'));
    assert.equal(store.saveScratchAsProject('Mine'), true);
    assert.deepEqual([store.getCables().map(cable => cable.tag), store.getTrays().map(tray => tray.tray_id)], [['S-1'], ['T-1']]);
    assert.deepEqual(page.problems, []);
  },

  async 'route: the answer of a run stands above the routes, with the use of each raceway in words'() {
    const page = await open('optimalRoute', { sample: true });
    await page.wait(200);
    assert.match(text(page.byId('route-edit-scope')), /changes the Cable Schedule of the open project at once/);
    await press(page, 'calculate-route-btn', 3000);
    const summary = page.byId('route-summary-panel');
    assert.match(headline(summary), /^(All \d+ cables have a route|\d+ of \d+ cables got a route), [\d,.]+ (ft|m) in all/);
    assert.match(text(summary), /Fullest raceway/);
    const uses = [...page.document.querySelectorAll('#updated-utilization-container .route-use .viz-badge')];
    assert.ok(uses.length >= 3);
    uses.forEach(use => assert.match(text(use), /Has room|Nearly full|Over the limit/));
    assert.deepEqual(page.problems, []);
  },

  async 'hardware: a typed run with no project, and a part chosen for it'() {
    const page = await open('trayhardwarebom');
    assert.equal(page.byId('mode-typed').checked, true, 'without trays the page offers a typed run');
    await press(page, 'generateBtn');
    assert.match(text(page.document.querySelector('.field-message')), /Enter the length of Run 1/);
    Object.entries({ 'run-1-length': '200', 'run-1-width': '24', 'run-1-elbows': '2', 'run-1-tees': '1' }).forEach(([id, value]) => page.type(id, value));
    await press(page, 'generateBtn');
    // 200 / 12 = 16.7, so 17 sections. 200 / 16 = 12.5, so 13 spans and 14 supports.
    assert.equal(headline(page.byId('results')), '17 straight sections, 3 fittings and 21 supports for 200 ft of tray.');
    assert.match(text(page.byId('results')), /Run 1: no cable weight, so the support spacing is checked against the rated span of Class 16A alone/);
    assert.equal(page.document.querySelectorAll('#takeoff-plan svg').length, 1);
    page.byId('run-1-cover').value = 'Solid Cover';
    change(page.byId('run-1-cover'));
    await page.wait(30);
    assert.match(headline(page.byId('results')), /17 straight sections, 17 covers, 3 fittings/);
    assert.match(text(page.byId('takeoff-tables')), /Cover ?12 ft Solid Cover ?24 in/);
    assert.doesNotMatch(page.stored(), /Run 1|sectionLength/);
    assert.deepEqual(page.problems, []);
  },

  async 'hardware: the catalog follows the Units setting'() {
    const page = await open('trayhardwarebom', { run: () => { globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => JSON.parse(fs.readFileSync(new URL('../data/manufacturer_catalog.json', import.meta.url), 'utf8')) }); } });
    await page.wait(200);
    const browser = page.byId('catalog-browser');
    const { chooseUnits } = await import('../src/units/unitLayer.mjs');
    const column = name => { const heads = [...browser.querySelectorAll('thead th')]; const at = heads.findIndex(th => text(th).startsWith(name)); return [text(heads[at]), ...[...browser.querySelectorAll('tbody tr')].map(row => text(row.children[at]))]; };
    const inches = column('Width');
    assert.equal(inches[0], 'Width (in)');
    chooseUnits('metric');
    await page.wait(60);
    const shown = column('Width');
    assert.equal(shown[0], 'Width (mm)');
    const [row] = inches.map((value, index) => (index && Number(value) === 12 ? index : 0)).filter(Boolean);
    assert.equal(Number(shown[row]), 305, '12 in is 304.8 mm');
    // The form still hands on inches.
    const field = browser.querySelector('[name="width_in"]');
    assert.match(text(field.closest('label')), /^Width \(mm\)/);
    field.value = '12';
    assert.equal(field.value, '12');
    assert.deepEqual(page.problems, []);
  },

  async 'hardware: project trays bring their own weights and covers'() {
    const row = (tray_id, start, end, more = {}) => ({ tray_id, start_x: start[0], start_y: start[1], start_z: 10, end_x: end[0], end_y: end[1], end_z: 10, inside_width: 24, tray_depth: 4, tray_type: 'Ladder', ...more });
    const page = await open('trayhardwarebom', { project: 'Plant', run: store => {
      store.setTrays([row('TR-1', [0, 0], [100, 0], { cover_condition: 'No Cover' }), row('TR-2', [100, 0], [100, 50], { cover_condition: 'Ventilated Cover' }), row('TR-3', [50, 0], [50, 40]), { tray_id: 'TR-4', inside_width: 24 }]);
      store.setCables([{ tag: 'C-1', raceway_ids: ['TR-1'], weight_lb_ft: 80 }]);
    } });
    await press(page, 'generateBtn');
    const results = page.byId('results');
    // TR-1: 9 sections, 80 lb/ft on Class 16A (50 lb/ft on 16 ft) gives 16 x sqrt(50/80) = 12.65 ft, 8 spans, 9 supports.
    // TR-2: 5 sections with covers, 4 spans and 5 supports. TR-3: 4 sections, 3 spans and 4 supports. One elbow and one tee.
    assert.equal(headline(results), '18 straight sections, 5 covers, 2 fittings and 22 supports for 190 ft of tray.');
    assert.equal(badge(results), 'Load above the class');
    assert.match(text(results), /TR-4.*no start and end point/);
    assert.match(text(results), /does not say whether TR-3 has a cover/);
    assert.match(text(results), /TR-2, TR-3: no cable weight/);
    assert.deepEqual([...page.document.querySelectorAll('#takeoff-plan [data-fitting]')].map(mark => mark.dataset.fitting).slice(0, 2).sort(), ['E', 'T']);
    assert.match(text(page.byId('takeoff-tables')), /Elbow 90°/);
    page.byId('covers').value = 'none';
    change(page.byId('covers'));
    await page.wait(30);
    assert.match(headline(results), /^18 straight sections, 2 fittings/);
    assert.deepEqual(page.problems, []);
  },

  async 'product: the chosen type is used, and an unusual one is explained'() {
    const page = await open('productconfig');
    assert.match(text(page.byId('span').closest('.form-row')), /Default/);
    await press(page, 'configure-btn');
    assert.match(text(page.document.querySelector('.field-message')), /Enter the weight of the cables/);
    page.type('cable-weight', '30');
    page.type('cable-csa', '20');
    page.type('tray-type', 'solidBottom');
    await press(page, 'configure-btn');
    const answer = () => page.byId('product-answer');
    // 20 in² in half of a 4 in deep tray: 10 in, so 12 in.
    assert.match(headline(answer()), /^Solid-Bottom Tray, 12 in wide and 4 in deep, Class 12A/);
    assert.match(page.byId('spec-text').textContent, /Solid-Bottom Tray type/, 'the text to copy says so too');
    assert.equal(badge(answer()), 'Check the type');
    assert.match(text(answer()), /Solid-Bottom Tray is not a usual choice for power cables\. Ladder Tray is\./);
    answer().querySelector('[data-answer-action="use-suggested"]').click();
    await page.wait(30);
    assert.match(headline(answer()), /^Ladder Tray, 12 in wide/);
    assert.equal(badge(answer()), 'Fits, first sizing');
    page.type('cable-weight', '120');
    await page.wait(30);
    assert.match(headline(answer()), /^No standard NEMA class carries 120 lb\/ft on a span of 10 ft/);
    assert.deepEqual(page.problems, []);
  },

  async 'product: a project tray fills the weight and the area'() {
    const page = await open('productconfig', { sample: true });
    page.byId('tray-picker').value = 'TR-PWR-101';
    change(page.byId('tray-picker'));
    await page.wait(30);
    assert.ok(Number(page.byId('cable-weight').value) > 0 && Number(page.byId('cable-csa').value) > 0);
    assert.match(text(page.byId('cable-csa').closest('.form-row')), /Cable Schedule/);
    assert.deepEqual(page.problems, []);
  },

  async 'tray: a tray with no project, from the conductors to the share of the allowance'() {
    const page = await open('cabletrayfill');
    await press(page, 'drawBtn');
    assert.match(text(page.document.querySelector('.field-message')), /Enter the outside diameter/);
    const field = name => page.document.querySelector(`#cableTable tbody tr [data-field="${name}"]`);
    const type = (name, value) => { field(name).value = value; change(field(name)); };
    // A 3/C #12, which the list of the page doesn't hold.
    type('count', '3');
    type('size', '#12 AWG');
    assert.equal(field('od').value, '0.37');
    assert.match(text(field('od').closest('td')), /Default/);
    type('od', '1.6');
    type('weight', '');
    await press(page, 'drawBtn');
    const answer = page.byId('tray-answer');
    // 12 in ladder tray: 14 in² for cables under 4/0. pi/4 x 1.6² = 2.011 in²: 14.4%.
    assert.equal(headline(answer), 'The tray uses 14.4% of its NEC 392.22 allowance.');
    assert.equal(badge(answer), 'Passes');
    assert.match(text(page.byId('results')), /No weight for Cable 1/, 'the fill needs no weight');
    // An entered diameter stays when the size changes, and asks for a look.
    type('size', '#10 AWG');
    assert.equal(field('od').value, '1.6');
    assert.equal(field('od').closest('td').querySelector('[data-check]').hidden, false);
    // Eight of them: 115% of the allowance. 16 in wide would pass (18.5 in²), as the button says.
    await page.wait(30);
    for (let i = 0; i < 7; i += 1) page.document.querySelector('.duplicateBtn').click();
    await page.wait(40);
    assert.equal(headline(answer), 'The tray is over: it uses 114.9% of its NEC 392.22 allowance. 16 in wide would pass.');
    answer.querySelector('[data-answer-action="widen"]').click();
    await page.wait(40);
    assert.equal(page.byId('trayWidth').value, '16');
    assert.equal(badge(answer), 'Near the limit');
    assert.deepEqual(page.problems, []);
  },

  async 'tray: a project tray, and cables without a diameter are no pass'() {
    const page = await open('cabletrayfill', { sample: true });
    const answer = page.byId('tray-answer');
    assert.match(headline(answer), /^TR-PWR-101 uses at most 17\.5% of its NEC 392\.22 allowance \(Zone 1/);
    assert.match(text(page.byId('tray-fill-handoff')), /Its Article 392 result is drawn below.*not written back/);
    const od = page.document.querySelector('#cableTable tbody [data-field="od"]');
    od.value = '';
    change(od);
    await page.wait(40);
    assert.match(headline(answer), /^Not calculated: CBL-.* has no diameter\.$/);
    assert.equal(badge(answer), 'Not checked');
    answer.querySelector('[data-answer-action="typical-od"]').click();
    await page.wait(40);
    assert.match(headline(answer), /^TR-PWR-101 uses at most \d/);
    assert.match(text(page.byId('cableTable')), /Default/);
    // Another tray is picked, and the question is answered with Cancel: nothing changed, so the result stays.
    const shown = headline(answer);
    const picker = page.byId('tray-fill-project-selector');
    picker.value = [...picker.options].at(-1).value;
    change(picker);
    await page.wait(30);
    [...page.document.querySelectorAll('[role="dialog"] button')].find(button => text(button) === 'Cancel').click();
    await page.wait(60);
    assert.deepEqual([picker.value, headline(answer), answer.hasAttribute('data-result-outdated')], ['TR-PWR-101', shown, false]);
    // A second compartment gets its own bar.
    page.byId('addCompartmentBtn').click();
    page.document.querySelectorAll('#cableTable tbody [data-field="zone"]').at(-1).value = '2';
    change(page.document.querySelectorAll('#cableTable tbody [data-field="zone"]').at(-1));
    await page.wait(40);
    assert.equal(page.byId('results').querySelectorAll('.tray-bars .viz-bar').length, 2);
    assert.deepEqual(page.problems, []);
  },

  async 'conduit: over the limit in use, with the size that passes one click away'() {
    const page = await open('conduitfill');
    page.byId('conduitType').value = 'EMT';
    page.byId('tradeSize').value = '1';
    await press(page, 'drawBtn');
    assert.match(text(page.document.querySelector('.field-message')), /Enter the outside diameter/);
    const [row] = page.document.querySelectorAll('#cableTable tbody tr');
    const type = (name, value) => { const field = row.querySelector(`[name="${name}"]`); field.value = value; change(field); };
    type('quantity', '2');
    type('conductors', '3');
    type('conductor_size', '#12 AWG');
    assert.equal(row.querySelector('[name="od"]').value, '0.37', 'a typical diameter');
    assert.match(text(row), /Default/);
    type('od', '0.42');
    assert.doesNotMatch(text(row), /Default/);
    await press(page, 'drawBtn');
    const results = page.byId('results');
    assert.match(headline(results), /^EMT 1 is over by 1\.1 points/);
    assert.doesNotMatch(text(results), /Counted:|Smallest passing size:/, 'the answer says it once');
    assert.equal(page.byId('cableTable').parentNode.classList.contains('table-viewport'), true, 'a wide table scrolls in its own box');
    assert.equal(page.byId('conduit-fill-handoff').hidden, true, 'no box about conduits of a project without one');
    results.querySelector('[data-answer-action="use-passing"]').click();
    await page.wait(30);
    assert.equal(page.byId('tradeSize').value, '1-1/4');
    assert.equal(badge(results), 'Passes');
    type('od', '');
    await page.wait(30);
    assert.match(headline(results), /^Not calculated: Cable 1 has no diameter/);
    assert.deepEqual(page.problems, []);
  },

  async 'conduit: a project conduit without diameters opens quietly, and a blank one is offered'() {
    const page = await open('conduitfill', { project: 'Plant', run: store => {
      store.setConduits([{ conduit_id: 'C-7', conduit_type: 'EMT', trade_size: '2' }]);
      store.setCables([{ tag: 'P-1', raceway_ids: ['C-7'], conductors: 3, conductor_size: '#4 AWG' }]);
    } });
    assert.equal(page.document.querySelector('.component-modal'), null, 'no pop-up');
    assert.match(headline(page.byId('results')), /^Not calculated: P-1 has no diameter/);
    const row = page.document.querySelector('#cableTable tbody tr');
    assert.match(text(row), /Missing.*No outside diameter in the Cable Schedule.*0\.88 in/);
    [...row.querySelectorAll('button')].find(button => button.textContent === 'Use it').click();
    await page.wait(30);
    assert.match(headline(page.byId('results')), /^EMT 2 passes/);
    const select = page.byId('conduit-fill-project-select');
    select.value = '';
    change(select);
    await page.wait(30);
    assert.match(text(page.document.querySelector('.component-modal')), /Replace conduit inputs/);
    page.document.querySelectorAll('.component-modal button').find(button => button.textContent === 'Replace').click();
    await page.wait(60);
    assert.equal(page.byId('results').innerHTML, '');
    assert.match(text(page.byId('conduit-fill-handoff')), /Reviewing a blank conduit/);
    assert.deepEqual(page.problems, []);
  },

  async 'bend: the marks lead, the list follows the inputs, and nothing is made up'() {
    const page = await open('conduitbend');
    const [row] = page.document.querySelectorAll('#runs-container .dynamic-row');
    const height = row.querySelector('.bend-dim');
    assert.equal(height.value, '', 'the page starts without an example');
    await press(page, 'run-btn');
    assert.match(text(page.document.querySelector('.field-message')), /Enter the offset height, more than 0/);
    height.value = '6';
    change(height);
    await press(page, 'run-btn');
    const results = page.byId('results');
    assert.equal(headline(results), 'Put the marks 8.48 in apart for an offset of 6 in. Conduit Run 1 uses 90° of the 360° allowed between pull points.');
    const type = row.querySelector('.bend-type');
    type.value = '90';
    change(type);
    await page.wait(30);
    assert.equal(text(row.querySelector('.bend-dim-name')), 'Stub height');
    // 6 in in 1 in conduit: the take-up is 8 in.
    assert.equal(badge(results), 'Stub too short');
    assert.equal(results.hasAttribute('data-result-outdated'), false);
    type.value = 'offset';
    change(type);
    // Four more 45° offsets of 90° each: 450° in one run.
    for (let i = 0; i < 4; i += 1) {
      page.document.querySelector('.add-bend-btn').click();
      const added = page.document.querySelectorAll('.bend-dim').at(-1);
      added.value = '6';
      change(added);
    }
    await page.wait(30);
    assert.equal(headline(results), 'Conduit Run 1 has 450° of bends, 90° over the 360° allowed between pull points.');
    assert.equal(badge(results), 'Fails');
    results.querySelector('[data-answer-action="add-pull-point"]').click();
    await page.wait(30);
    assert.match(text(page.byId('pullbox-results')), /8" × 8"/, '8 x 1 in');
    assert.deepEqual(page.problems, []);
  },

  async 'bend: a U pull has its own choice, and is incomplete without the locknuts'() {
    const page = await open('conduitbend');
    page.document.querySelector('.bend-dim').value = '6';
    page.byId('add-pullbox-btn').click();
    const card = page.document.querySelector('#pullbox-container .dynamic-card');
    const set = (name, value) => { const field = card.querySelector(name); field.value = value; change(field); };
    set('.pb-type', 'u');
    set('.pb-walla', '2, 2');
    assert.equal(card.querySelector('.pb-wallb').closest('label').hidden, true);
    await press(page, 'run-btn');
    const boxes = page.byId('pullbox-results');
    assert.match(text(boxes), /U pull.*Min depth from the wall ?14".*More than 16".*At least 12".*18" × 18" ?Incomplete/);
    assert.notEqual(badge(page.byId('results')), 'Passes');
    set('.pb-fitting', '3');
    await page.wait(60);
    assert.match(text(boxes), /Min size along the wall ?18".*Standard size selected/);
    assert.deepEqual(page.problems, []);
  },

  async 'bend: a conduit of the project fills its run'() {
    const page = await open('conduitbend', { project: 'Plant', run: store => store.setConduits([{ conduit_id: 'C-7', trade_size: '2', type: 'RMC', start_x: 1, start_y: 2, start_z: 3, end_x: 41, end_y: 2, end_z: 3 }]) });
    const card = page.document.querySelector('#runs-container .dynamic-card');
    const pick = card.querySelector('.run-conduit-pick select');
    pick.value = 'C-7';
    change(pick);
    assert.equal(card.querySelector('.run-label').value, 'C-7');
    assert.equal(card.querySelector('.run-trade-size').value, '2');
    assert.equal(card.querySelector('.run-end-x').value, '41');
    assert.match(text(card), /Raceway Schedule/);
    card.querySelector('.run-trade-size').value = '1';
    change(card.querySelector('.run-trade-size'));
    assert.match(text(card), /The project has 2 in for C-7/);
    // Its type comes along: 2 in rigid conduit has no take-up here, so the stub-up is incomplete and its degrees still count.
    assert.equal(card.querySelector('.run-conduit-type').value, 'rigid');
    card.querySelector('.run-trade-size').value = '2';
    change(card.querySelector('.run-trade-size'));
    card.querySelector('.bend-type').value = '90';
    change(card.querySelector('.bend-type'));
    card.querySelector('.bend-dim').value = '40';
    await press(page, 'run-btn');
    assert.match(headline(page.byId('results')), /no take-up for this size.*uses 90° of the 360°/);
    assert.equal(badge(page.byId('results')), 'Partly checked');
    assert.match(text(page.byId('results')), /90° Incomplete/);
    assert.deepEqual(page.problems, []);
  },

  async 'bend: the example is worked out and not saved until it is changed'() {
    const page = await open('conduitbend', { project: 'Plant' });
    const savedRuns = () => page.store.getStudies().conduitBendSchedule?.runs?.map(run => run.label);
    await press(page, 'example-btn');
    assert.match(headline(page.byId('results')), /^Example run uses 180° of the 360°/);
    assert.equal(savedRuns(), undefined, 'made up runs are no project data');
    assert.equal(page.byId('example-note').hidden, false);
    const height = page.document.querySelector('[data-example] .bend-dim');
    height.value = '8';
    change(height);
    await page.wait(40);
    assert.deepEqual(savedRuns(), ['Example run'], 'a changed example is the person\u2019s own run');
    assert.equal(page.byId('example-note').hidden, true);
    assert.deepEqual(page.problems, []);
  },

  async 'hazard map: choosing an area leaves the map where it was scrolled to'() {
    const page = await open('hazareaclassification');
    await press(page, 'haz-example-btn');
    const map = page.byId('haz-map-canvas');
    map.scrollLeft = 200;
    map.querySelector('[data-map-type][data-map-id]').dispatchEvent(new Event('click', { bubbles: true }));
    await page.wait(20);
    // At 500 px the map is wider than its box. Before: each choice sent it back to its left edge.
    assert.equal(map.scrollLeft, 200);
    await press(page, 'haz-map-reset-view');
    assert.equal(map.scrollLeft, 0);
    assert.deepEqual(page.problems, []);
  },

  async 'bend: an example with a bend less is saved too'() {
    const page = await open('conduitbend', { project: 'Plant' });
    await press(page, 'example-btn');
    page.document.querySelector('[data-example] .remove-bend-btn').click();
    // Before: the note still said that nothing is saved until the example is changed, and nothing was.
    await press(page, 'run-btn');
    assert.deepEqual([page.store.getStudies().conduitBendSchedule?.runs?.[0].bends.length, page.byId('example-note').hidden], [1, true]);
    assert.deepEqual(page.problems, []);
  },

  async 'bend: C1 of two ductbanks are two conduits to take'() {
    const bank = (tag, size) => ({ tag, conduits: [{ conduit_id: 'C1', type: 'EMT', trade_size: size }] });
    const page = await open('conduitbend', { project: 'Plant', run: store => store.setDuctbanks([bank('DB-1', '4'), bank('DB-2', '2')]) });
    const card = page.document.querySelector('#runs-container .dynamic-card');
    const pick = card.querySelector('.run-conduit-pick select');
    assert.deepEqual([...pick.options].map(option => option.value), ['', 'DB-1-C1', 'DB-2-C1']);
    pick.value = 'DB-2-C1';
    change(pick);
    assert.equal(card.querySelector('.run-trade-size').value, '2', 'and not the 4 in of DB-1');
    assert.deepEqual(page.problems, []);
  },

  async 'sag: the largest sag leads, and the clearance to ground is a pass or a fail'() {
    const page = await open('sagtension');
    const run = async () => { page.byId('st-form').requestSubmit(); await page.wait(60); };
    await run();
    const results = page.byId('results');
    assert.match(headline(results), /^The 600 ft span sags 8\.1 ft after the design load \(hot, 120 °F\), and up to 12\.0 ft after years of creep\.$/, 'not the 6.13 ft under ice');
    assert.match(text(results.querySelector('.answer')), /Tension without load at 60 °F 29\.7%/, 'the warning stands at the top');
    page.type('temp-operating', '167');
    page.type('attachment-height', '35');
    page.type('required-clearance', '30');
    await run();
    assert.equal(badge(results), 'Fails');
    page.type('required-clearance', '20');
    await run();
    assert.match(headline(results), /^The line clears the ground by 20\.5 ft after years of creep, and 20 ft is needed\./);
    // 24.3 ft before creep: 23 ft is met only until the conductor has crept.
    page.type('required-clearance', '23');
    await run();
    assert.equal(badge(results), 'Incomplete');
    page.type('maker-sag', '11.5');
    await run();
    assert.match(headline(results), /^The line clears the ground by 23\.5 ft, and 23 ft is needed\. The 600 ft span sags 11\.5 ft by the final sag that you entered\./);
    page.type('maker-sag', '');
    page.type('required-clearance', '-5');
    await run();
    assert.match(text(page.document.querySelector('.field-message')), /The clearance needed must be more than 0, or blank/);
    page.type('required-clearance', '20');
    // A conductor of one's own: the same numbers as Drake give the same sag.
    page.type('conductor', 'custom');
    await run();
    assert.match(text(page.document.querySelector('.field-message')), /Enter this value of the conductor/);
    Object.entries({ weight: 1.094, diameter: 1.108, area: 0.7264, uts: 31500, e: 11.2, alpha: 10.6 }).forEach(([key, value]) => page.type(`custom-${key}`, `${value}`));
    await run();
    assert.equal(badge(results), 'Incomplete', 'nobody said what it is made of');
    page.type('custom-kind', 'acsr');
    await run();
    assert.match(headline(results), /^The line clears the ground by 20\.5 ft after years of creep/);
    assert.ok(page.byId('line-sketch').querySelector('svg'));
    assert.deepEqual(page.problems, []);
  },

  async 'sag: the condition with the largest sag after creep is the one that is marked'() {
    const page = await open('sagtension');
    // Drake on 1,000 ft, 50%, 90 °F at most. After the design load ice and wind sag most, after creep the hot conductor does.
    Object.entries({ spans: '1000', 'temp-operating': '90' }).forEach(([id, value]) => page.type(id, value));
    page.byId('st-form').requestSubmit();
    await page.wait(60);
    const rows = page.byId('results').querySelector('[aria-label="Sag of the longest span"]').querySelectorAll('tbody tr').map(text);
    const marked = rows.filter(row => /\(largest\)/.test(row));
    assert.equal(marked.length, 1);
    assert.match(marked[0], /^Hot, 90 °F \(largest\) ?\d+\.\d\d ?24\.24/);
    assert.ok(rows.some(row => /^Ice and wind.*23\.95$/.test(row)), rows.join(' | '));
    assert.deepEqual(page.problems, []);
  },

  async 'sag: an empty or negative box is asked for and not replaced'() {
    const page = await open('sagtension');
    const run = async () => { page.byId('st-form').requestSubmit(); await page.wait(40); };
    const said = () => text(page.document.querySelector('.field-message'));
    // Each was taken: a blank tension as 50%, a step of -20 as 10, a clearance of -5 as met, a span of -550 left out.
    for (const [id, value, words] of [
      ['design-pct', '', /^Enter the design tension/], ['design-pct', '-10', /^Enter the design tension/],
      ['temp-step', '-20', /^Enter the step/], ['temp-step', '', /^Enter the step/],
      ['required-clearance', '-5', /must be more than 0/], ['attachment-height', '0', /must be more than 0/],
      ['spans', '500, 600, -550', /^Span 3 must be a number above 0/], ['spans', '500, 6OO', /^Span 2 must be a number/], ['spans', '1,200', /^Span 1 is less than 10 ft/],
    ]) {
      const before = page.byId(id).value;
      page.type(id, value);
      await run();
      assert.match(said(), words, `${id} ${value}`);
      assert.equal(page.byId('results').querySelector('.answer'), null, 'no result with a wrong input');
      page.type(id, before);
    }
    await run();
    assert.match(headline(page.byId('results')), /^The 600 ft span sags 8\.1 ft/);
    assert.deepEqual(page.problems, []);
  },

  async 'yard: a row with only a type is drawn and named, not skipped'() {
    const page = await open('substationlayout');
    const submit = async () => { page.byId('sl-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await page.wait(40); };
    const cell = (row, name) => page.document.querySelectorAll('.equip-row')[row].querySelector(name);
    const fill = (row, name, value) => { const field = cell(row, name); field.value = value; change(field); };
    fill(0, '.e-tag', 'TX-1');
    fill(0, '.e-kv', '138');
    await press(page, 'add-row-btn');
    fill(1, '.e-type', 'reactor');
    await submit();
    assert.match(headline(page.byId('results')), /for 2 items\.$/);
    assert.match(text(page.byId('yard-answer')), /EQ2.*no voltage/);
    fill(1, '.e-kv', '-13.8');
    await submit();
    assert.match(text(page.document.querySelector('.field-message')), /can’t be below 0/);
    assert.deepEqual(page.problems, []);
  },
};

const [, self, stage] = process.argv;
if (stage) {
  try {
    await CASES[stage]();
  } catch (error) {
    fs.writeSync(2, `${error.stack}\n`);
    process.exit(1);
  }
  process.exit(0);
}

const run = promisify(execFile);
const only = process.env.STRUCTURE_CASE;
let failed = 0;
for (const name of Object.keys(CASES).filter(item => !only || item.includes(only))) {
  try {
    await run(process.execPath, [...process.execArgv, self, name], { timeout: 60_000 });
    console.log(`  ✓ ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`  ✗ ${name}\n${error.stderr || error.message}`);
  }
}
if (failed) process.exitCode = 1;
