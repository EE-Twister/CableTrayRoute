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
