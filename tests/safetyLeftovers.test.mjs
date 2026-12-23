/**
 * Faults left open on the safety and corrosion pages after the two rounds of changes to the pages. Each page runs in a
 * process of its own (tests/helpers/blankPage.mjs). SAFETY_PAGE=cathodic runs only the cases whose name holds that word.
 */
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { it } from 'node:test';
import { fileURLToPath } from 'node:url';

const text = element => (element?.textContent || '').replace(/\s+/g, ' ').trim();
const open = async (name, fill = null, more = {}) => {
  const { openPage } = await import('./helpers/sizingOpen.mjs');
  return openPage(name, fill, more);
};
const inProject = () => {};
const bar = page => page.document.querySelector('.study-global-freshness')?.dataset.studyLifecycleState;
const freshness = (page, key) => page.store.getStudyAssessment(key).freshness;

const cases = {
  async cathodicRevert() {
    const page = await open('cathodicprotection', inProject);
    await page.run('#cp-form');
    assert.equal(bar(page), 'current');
    page.type('installed-mass', '900');
    assert.equal(bar(page), 'stale');
    assert.equal(page.byId('cp-stale-results-alert').hidden, false);
    page.document.querySelector('[data-cp-action="revert-calculated"]').click();
    await page.wait(20);
    assert.equal(page.byId('installed-mass').value, '500');
    assert.equal(page.byId('cp-stale-results-alert').hidden, true);
    assert.equal(bar(page), 'current', 'the bar says the same as the page');
    // The same for a value typed back by hand, and it still goes out of date after that.
    page.type('installed-mass', '900');
    page.type('installed-mass', '500');
    assert.equal(bar(page), 'current');
    page.type('installed-mass', '900');
    assert.equal(bar(page), 'stale');
    page.clean();
  },

  async cathodicRevertUnsaved() {
    const page = await open('cathodicprotection');
    await page.run('#cp-form');
    const line = () => page.line();
    page.type('installed-mass', '900');
    await page.wait(5);
    assert.match(text(line()), /Inputs changed/);
    assert.equal(line().querySelector('button').disabled, true);
    page.document.querySelector('[data-cp-action="revert-calculated"]').click();
    await page.wait(20);
    assert.doesNotMatch(text(line()), /Inputs changed/);
    assert.equal(line().querySelector('button').disabled, false);
    page.clean();
  },

  async cathodicLayout() {
    const page = await open('cathodicprotection', inProject);
    await page.run('#cp-form');
    const required = page.store.getStudies().cathodicProtection.requiredCurrentA;
    // Where the drawing stands, which step is open and what the result is compared with are no inputs.
    page.document.querySelectorAll('[data-cp-timeline-step]')[2].click();
    assert.equal(freshness(page, 'cathodicProtection'), 'current', 'after a step of the timeline');
    page.document.querySelector('[data-cp-layout-action="zoom-in"]').click();
    page.document.querySelector('[data-cp-layout-action="fit"]').click();
    assert.equal(freshness(page, 'cathodicProtection'), 'current', 'after a look at the layout');
    page.document.querySelector('[data-cp-action="save-baseline"]').click();
    assert.equal(freshness(page, 'cathodicProtection'), 'current', 'after a baseline is kept');
    const saved = page.store.getStudies().cathodicProtection;
    assert.equal(saved.requiredCurrentA, required);
    assert.ok(saved.comparisonBaseline && saved.cpLayout.viewport && saved.timelineState, 'all three are stored');
    // A result that was changed by other means still doesn't match its run after that.
    const studies = page.store.getStudies();
    page.store.setStudies({ ...studies, cathodicProtection: { ...saved, requiredCurrentA: 9 } }, { provenance: page.store.getStudyProvenance() });
    page.document.querySelector('[data-cp-layout-action="zoom-in"]').click();
    assert.equal(freshness(page, 'cathodicProtection'), 'stale');
    page.clean();
  },

  async cathodicApproval() {
    const page = await open('cathodicprotection', inProject);
    await page.run('#cp-form');
    const panel = page.byId('study-review-panel');
    panel.querySelector('form').requestSubmit();
    await page.wait(20);
    assert.ok(page.store.getStudyApprovals().cathodicProtection, 'the approval is stored');
    assert.equal(page.store.getStudies().cathodicProtection.complianceHistory.length, 2);
    assert.equal(freshness(page, 'cathodicProtection'), 'current', 'a review changes no number');
    assert.equal(page.byId('cp-stale-results-alert').hidden, true);
    // The kept baseline takes the place of a later design, with its inputs in the form.
    page.document.querySelector('[data-cp-action="save-baseline"]').click();
    page.type('installed-mass', '900');
    await page.run('#cp-form');
    page.document.querySelector('[data-cp-action="promote-baseline"]').click();
    await page.wait(20);
    assert.equal(Number(page.byId('installed-mass').value), 500);
    assert.equal(page.byId('cp-stale-results-alert').hidden, true, 'the form and the promoted result agree');
    page.clean();
  },

  async cathodicDemand() {
    const page = await open('cathodicprotection', inProject);
    assert.equal(page.document.querySelectorAll('.cp-layout-hotspot').length, 0, 'no colors before there is a result');
    await page.run('#cp-form');
    // The page's own start: 0.849 A in total, with an edge that needs 0.849 x 1.477 / 1.381 = 0.908 A.
    assert.match(text(page.byId('cp-hotspot-inspector')), /Current demand: 0\.908 A.*The study needs 0\.849 A\. No limit is set/);
    assert.doesNotMatch(text(page.byId('cp-layout-canvas-panel')), /Demand ratio/);
    const chart = page.document.querySelector('[data-metric="currentDemand"]');
    assert.match(text(chart), /The study needs 0\.85 A\. No limit is set\./);
    assert.doesNotMatch(text(chart), /Outside threshold|Within threshold|limit 0\.85/);
    assert.doesNotMatch(text(page.document.querySelector('.cp-modeled-coverage')), /current demand: \d/);
    page.clean();
  },

  async hazardWords() {
    const page = await open('hazareaclassification', store => {
      const area = { id: 'a1', label: 'Pump room', standard: 'IEC', iecZone: '1', gasGroup: 'IIB', tRating: 'T3' };
      const equipment = [{ equipId: 'JB-1', label: 'Junction box', areaId: 'a1', areaLabel: 'Pump room', pass: null, incomplete: true, failures: [], warnings: ['Junction box: Incomplete \u2014 equipment T-rating is not specified; the area requires T3 or better'] }];
      store.setStudies({ hazAreaClassification: { valid: true, areas: [area], equipment, summary: { status: 'INCOMPLETE', totalAreas: 1, totalEquipment: 1 }, _inputs: { areas: [area], equipment: [] } } });
    });
    // A study saved with the older words, and a new check of the same device.
    assert.match(text(page.byId('equipment-results')), /Junction box: Equipment T-rating is not specified; the area requires T3 or better/);
    assert.doesNotMatch(text(page.byId('equipment-results')), /Incomplete \u2014/);
    const { checkEquipmentCompatibility } = await import('../analysis/hazAreaClassification.mjs');
    const { warnings } = checkEquipmentCompatibility({ id: 'JB-1', label: 'Junction box', exProtection: 'd' }, { id: 'a1', standard: 'IEC', iecZone: '1' });
    // The first one asks for the level of Ex d, which decides whether it may stand in Zone 1.
    assert.match(warnings[0], /^Junction box: Ex d does not state its level/);
    assert.deepEqual(warnings.slice(1, 5), ['Junction box: Equipment gas/dust group is not specified', "Junction box: The area's gas/dust group is not specified", 'Junction box: Equipment T-rating is not specified', "Junction box: The area's minimum T-rating is not specified"]);
    page.clean();
  },

  async lightningBom() {
    const page = await open('lightningprotection', inProject);
    const bom = page.byId('export-bom-btn');
    await page.run('#lp-form');
    assert.equal(bom.disabled, false, 'saved, with a layout that can be counted');
    page.type('height', '25');
    await page.wait(5);
    // The press was stopped, but the button looked on.
    assert.equal(bom.disabled, true);
    assert.match(bom.title, /Run the study again first/);
    await page.run('#lp-form');
    assert.equal(bom.disabled, false);
    // A single mast has no list of parts, saved or not.
    page.type('design-standard', 'iec-screening');
    page.type('protection-method', 'single');
    await page.run('#lp-form');
    assert.equal(bom.disabled, true);
    page.clean();
  },

  async lightingFile() {
    const page = await open('lighting');
    globalThis.FileReader = class { readAsText(file) { this.onload({ target: { result: file.content } }); } };
    /** One luminaire that gives the given lumens. With 100 cd straight down and 0 cd at 90 degrees it gives LUMENS_AT_1. */
    const LUMENS_AT_1 = 311.9266;
    const ies = lumens => ['IESNA:LM-63-2002', 'TILT=NONE', `1 -1 ${lumens / LUMENS_AT_1} 3 1 1 1 0 0 0`, '1 1 20', '0 45 90', '0', '100 70 0'].join('\n');
    const load = (name, content) => {
      const input = page.byId('ies-file');
      Object.defineProperty(input, 'files', { configurable: true, value: [{ name, content }] });
      input.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const lumens = () => page.byId('lumens-per-fixture').value;
    // The stand-in page has no defaultValue. The page opens with 1600 lm.
    Object.defineProperty(page.byId('lumens-per-fixture'), 'defaultValue', { value: '1600' });
    load('a.ies', ies(2000));
    assert.equal(lumens(), '2000');
    // Before, the 2000 lm of the first file stayed under the second one.
    load('b.ies', ies(3500));
    assert.equal(lumens(), '3500');
    assert.doesNotMatch(text(page.byId('ies-status')), /typed above/);
    load('broken.ies', 'nothing');
    assert.match(text(page.byId('ies-status')), /This file can't be read.*The 3500 lm above are still those of b\.ies/);
    // A number somebody typed stays, with both shown and a button to take the other one.
    page.type('lumens-per-fixture', '900');
    load('a.ies', ies(2000));
    assert.equal(lumens(), '900');
    assert.match(text(page.byId('ies-status')), /Loaded a\.ies: 2000 lm.*The average uses the 900 lm typed above\. ?Use 2000 lm/);
    page.byId('ies-status').querySelector('button').click();
    assert.equal(lumens(), '2000');
    load('b.ies', ies(3500));
    assert.equal(lumens(), '3500');
    page.clean();
  },

  async heatTraceBar() {
    const page = await open('heattracesizing', inProject);
    await page.run('#heat-trace-form');
    // One pipe, no list of branches: nothing is missing. The bar was grey with "Not run yet: Heat Trace Branch Schedule".
    assert.equal(bar(page), 'current');
    assert.equal(page.byId('heattrace-export-report-json').disabled, false);
    assert.equal(page.byId('heattrace-export-linelist-csv').disabled, true, 'an empty list is still not exported');
    page.clean();
  },

  async heatTraceToLoadList() {
    const page = await open('heattracesizing', store => {
      // The row was worked out for 5 kW: 5.56 kVA at the usual power factor of 0.90.
      store.setLoads([{ tag: 'HT-1', kw: '5', kva: '5.56', current: '24', demandKva: '5.56', demandKw: '5', hp: '', voltage: '240', phases: '1', panelId: 'P1', breaker: 3, source: 'P1', notes: 'keep' }]);
    });
    // The page opens at 104 °F, where a self-regulating cable needs its rating and its output there.
    page.type('cable-rating-wft', '8');
    page.type('cable-output-wft', '5');
    page.type('circuit-case-name', 'HT-2');
    page.byId('add-circuit-case').click();
    page.document.querySelector('[data-circuit-case-send]').click();
    await page.wait(20);
    const said = () => page.byId('heattrace-circuit-said');
    assert.match(text(said()), /HT-2 is in the Load List with [\d.]+ kW at \d+ V\. It is on no panel yet\. Choose its panel and circuit in the Panel Schedule\./);
    assert.equal(said().querySelector('a').getAttribute('href'), 'panelschedule.html');
    const { loadRowOf, panelPlaceHtml } = await import('../src/sizing/heatTraceView.mjs');
    const [old] = page.store.getLoads();
    const result = page.store.getStudies().heatTraceSizingCircuits[0].result;
    const row = loadRowOf({ name: 'HT-1', result }, old);
    assert.deepEqual([row.kva, row.current, row.demandKva, row.demandKw], [undefined, undefined, undefined, undefined], 'nothing is left of the 5 kW');
    assert.deepEqual([row.panelId, row.breaker, row.notes, row.powerFactor], ['P1', 3, 'keep', '1']);
    assert.match(panelPlaceHtml(row), /It stays on circuit 3 of its panel/);
    page.clean();
  },

  async bessSources() {
    const battery = kwh => ({ selectedBankKwh: kwh, chemistry: 'NMC', rackLayoutInputs: { cellsPerModule: 12, modulesPerRack: 10 }, rackLayoutSummary: { installedKwh: kwh } });
    const size = (store, kwh) => store.saveStudyResult('batterySizing', battery(kwh), store.captureStudyRunContext('batterySizing', { inputs: { kwh }, options: {}, dependencies: [] }));
    // The list has a UPS, but only Battery Sizing knows its size.
    const page = await open('bessHazard', store => { store.setEquipment([{ id: 'u1', tag: 'UPS-1', description: 'UPS' }]); size(store, 288); });
    const label = () => text(page.byId('rated-kwh').closest('label'));
    assert.equal(page.byId('rated-kwh').value, '288');
    assert.match(label(), /From Battery Sizing/);
    await page.run('#calculate-btn');
    assert.equal(freshness(page, 'bessHazard'), 'current');
    size(page.store, 400);
    assert.equal(freshness(page, 'bessHazard'), 'stale', 'a new battery size puts it out of date');
    const { buildBessHazardProjectInputs } = await import('../analysis/projectIntegration.mjs');
    const read = item => buildBessHazardProjectInputs({ equipment: [item], studies: { batterySizing: battery(288) }, allowUnassessedStudies: true });
    const own = read({ id: 'b1', tag: 'BESS-1', ratedKwh: 500 });
    assert.deepEqual([own.inputs.ratedKwh, own.bindings.ratedKwh.sourceLabel, own.bindings.chemistry.sourceLabel, own.bindings.cellsPerModule.sourceLabel], [500, 'Equipment', 'Battery Sizing', 'Battery rack layout']);
    assert.equal(read({ id: 'p1', tag: 'P-1', description: 'Pump groups', capacityKwh: 7 }).inputs.ratedKwh, 288, '"groups" is no UPS');
    page.clean();
  },
};

if (process.argv[2] in cases) {
  try {
    await cases[process.argv[2]]();
    process.exit(0);
  } catch (error) {
    process.stderr.write(`${error.stack}\n`, () => process.exit(1));
    await new Promise(() => {});
  }
}

const only = process.env.SAFETY_PAGE || '';
Object.keys(cases).filter(name => name.includes(only)).forEach(name => it(`the page: ${name}`, () => new Promise((resolve, reject) => {
  const child = fork(fileURLToPath(import.meta.url), [name], { silent: true });
  let output = '';
  child.stderr.on('data', data => { output += data; });
  child.on('exit', code => (code === 0 ? resolve() : reject(new Error(output || `exit ${code}`))));
})));
