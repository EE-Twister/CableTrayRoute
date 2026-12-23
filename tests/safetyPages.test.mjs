/**
 * The hazard, lighting, grounding, lightning, corrosion and cyber pages as a person sees them: the answer first, the
 * drawing of the inputs, and what a missing value does. Each page runs in a process of its own (tests/helpers/blankPage.mjs).
 * SAFETY_PAGE=bess runs only the cases whose name holds that word.
 */
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { it } from 'node:test';
import { fileURLToPath } from 'node:url';

const text = element => (element?.textContent || '').replace(/\s+/g, ' ').trim();
const open = async (name, more = {}) => {
  const { openBlankPage } = await import('./helpers/blankPage.mjs');
  const { pageEntry } = await import('./helpers/oneOffPageList.mjs');
  return openBlankPage({ ...pageEntry(name), ...more });
};
/** Text in the units it was written in, whatever the browser shows. */
const inMetric = async () => { const { chooseUnits } = await import('../src/units/unitLayer.mjs'); chooseUnits('metric'); };
const answer = page => text(page.document.querySelector('.answer'));

const cases = {
  async bessBlank() {
    const page = await open('bessHazard');
    await inMetric();
    const run = async () => { page.byId('calculate-btn').click(); await page.wait(30); };
    // No building that nobody entered. The drawing says what the review distances are.
    assert.equal(page.document.querySelectorAll('.exposure-row').length, 0);
    assert.match(text(page.byId('bess-sketch')), /Battery, 200 kWh.*Review when closer than 1\.5 m.*Review when closer than 3 m/);
    await run();
    assert.match(answer(page), /^! ?Partly checked|Partly checked/);
    assert.match(answer(page), /1 of 3 checks was checked\. 2 were not\..*Distances: nothing nearby is entered.*Vent area: the pressure the room can withstand and the gas test value KG are not entered/);
    assert.doesNotMatch(answer(page), /Passes/);
    // The next step adds a row and the drawing follows it.
    page.document.querySelector('[data-answer-action="nearby"]').click();
    const row = page.document.querySelector('.exposure-row');
    const set = (selector, value) => { const field = row.querySelector(selector); field.value = value; ['input', 'change'].forEach(type => field.dispatchEvent(new Event(type, { bubbles: true }))); };
    set('.exp-label', 'Office');
    set('.exp-type', 'occupied_building');
    assert.match(text(page.byId('bess-sketch')), /Office, occupied building.*No distance\. Review when closer than 3 m.*Still to enter: Distance to Office/);
    set('.exp-dist', '2');
    assert.match(text(page.byId('bess-sketch')), /2 m away, 1 m inside the review distance of 3 m/);
    // K_G 200 bar·m/s, P_red 20 kPa = 0.2 bar, P_stat 5 kPa (sized as 0.1 bar), 50 m³:
    // (0.1265 x log10 200 - 0.0567) x 0.2^-0.5817 x 50^(2/3) = 0.23438 x 2.5504 x 13.572 = 8.11 m²
    page.type('pred-kpa', '20');
    page.type('kg-barms', '200');
    await run();
    assert.match(answer(page), /Screening alert The room needs about 8\.1 m² of vent panels, and none is entered\. Office is 2 m away, and the review distance is 3 m\./);
    assert.match(answer(page), /Time until a whole rack burns 896 min/, '20 min x 16 cells x 0.7 x 8 modules x 0.5');
    // A blank or wrong input is named beside its field, and the old result doesn't come back.
    page.type('chemistry', '');
    page.type('volume-m3', '');
    await run();
    assert.match(text(page.byId('chemistry').closest('label').nextElementSibling), /Choose the battery chemistry/);
    assert.match(text(page.byId('volume-m3').closest('label').nextElementSibling), /Room volume must be > 0/);
    assert.deepEqual(page.problems, []);
  },

  async bessProject() {
    const page = await open('bessHazard', {
      project: 'Plant',
      before: store => {
        store.updateSiteData({ ambientMaxC: 35 }, { from: 'Test' });
        const context = store.captureStudyRunContext('batterySizing', { inputs: { fixture: 1 }, options: {}, dependencies: [] });
        store.saveStudyResult('batterySizing', { selectedBankKwh: 250, chemistry: 'lithium-ion', rackLayoutInputs: { cellsPerModule: 12, modulesPerRack: 10 }, rackLayoutSummary: { installedKwh: 288 } }, context);
      },
    });
    assert.equal(page.byId('rated-kwh').value, '288', 'what stands in the racks, not the 250 kWh that was asked for');
    assert.match(text(page.byId('rated-kwh').closest('label')), /From Battery Sizing/);
    assert.equal(page.byId('chemistry').value, '', '"lithium-ion" does not say which');
    assert.match(text(page.byId('chemistry').closest('label')), /Missing.*only says "lithium-ion"/);
    assert.equal(page.byId('ambient-c').value, '35');
    page.byId('calculate-btn').click();
    await page.wait(20);
    assert.match(text(page.byId('chemistry').closest('label').nextElementSibling), /Choose the battery chemistry/);
    page.type('chemistry', 'NMC');
    page.byId('calculate-btn').click();
    await page.wait(30);
    assert.match(answer(page), /generic estimate for NMC/);
    assert.deepEqual(page.problems, []);
  },
};

if (process.argv[2] in cases) {
  try {
    await cases[process.argv[2]]();
    process.exit(0);
  } catch (error) {
    process.stderr.write(`${error.stack}\n`);
    process.exit(1);
  }
}

const only = process.env.SAFETY_PAGE || '';
Object.keys(cases).filter(name => name.includes(only)).forEach(name => it(`the page: ${name}`, () => new Promise((resolve, reject) => {
  const child = fork(fileURLToPath(import.meta.url), [name], { silent: true });
  let output = '';
  child.stderr.on('data', data => { output += data; });
  child.on('exit', code => (code === 0 ? resolve() : reject(new Error(output || `exit ${code}`))));
})));
