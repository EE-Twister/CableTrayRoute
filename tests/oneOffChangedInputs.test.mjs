/**
 * A result worked out with no project open, after an input changes. The old
 * result is hidden and could still be saved: the project then opened with the
 * old result on screen under the new inputs. It now waits for the next run.
 * Each page runs in a process of its own: run, change an input, run again,
 * change one while it runs, run again, save to a project, and open it there.
 * ONE_OFF_PAGE=battery,ibr checks only those pages.
 */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { PAGES, pageEntry } from './helpers/oneOffPageList.mjs';

const NOT_SAVED = 'Not saved. This result is lost when you leave this page.';
// The assets are the project's own records, so they are kept in the browser, and the result with them.
const KEPT = 'Not in a project. Kept in this browser with what you typed.';
const CHANGED = 'Not saved. Inputs changed. Run again before you save.';
// These work the result out again on every change, so it never differs from the inputs (tests/siteStrip.test.mjs, tests/structurePages.test.mjs).
const RECALCULATES = ['conduitbend', 'seismicBracing', 'structuralcombinations', 'supportspan', 'windload'];
// These keep the old result in view and mark it themselves.
const MARKS_ITSELF = ['cathodicprotection', 'heattracesizing', 'iec60287'];

const runButton = (page, press) => {
  const control = page.document.querySelector(press);
  if (control.localName !== 'form') return control;
  return control.querySelector('button[type="submit"]') || page.document.querySelector(`button[form="${control.id}"]`);
};
const outdated = page => page.document.querySelectorAll('[data-result-outdated]').map(element => element.id);
const banner = page => page.document.querySelector('.study-global-freshness')?.dataset.studyLifecycleState || '';
const line = page => ({ text: page.line()?.firstElementChild.textContent, canSave: page.line()?.querySelector('button')?.disabled === false });
const setField = async (page, field, value) => {
  field.value = value;
  ['input', 'change'].forEach(type => field.dispatchEvent(new Event(type, { bubbles: true })));
  await page.wait(20);
};
/** The first number of the study: in its own form where it has one. */
function firstInput(page, name) {
  if (name === 'cybercompliance') return page.document.querySelector('#cyber-assets tbody input');
  const control = page.document.querySelector(PAGES[name].press);
  const scope = control.localName === 'form' ? control : control.closest('section') || page.document.querySelector('main');
  return [...scope.querySelectorAll('input[type="number"]'), ...page.document.querySelector('main').querySelectorAll('input[type="number"]')]
    .find(field => !field.disabled && !field.closest('[hidden]'));
}
/** Another value that the field accepts. A battery has a whole number of cells. */
const nextValue = (value, field) => (field.getAttribute('step') === '1' && Number.isInteger(Number(value)) ? String(Number(value) + 1) : Number.isFinite(Number(value)) ? String(Number((Number(value) * 1.02 + 0.01).toPrecision(6))) : `${value}-B`);

async function useOnce(name, stored) {
  const { openBlankPage } = await import('./helpers/blankPage.mjs');
  const tool = PAGES[name];
  const page = await openBlankPage(pageEntry(name));
  Object.entries(tool.type || {}).forEach(([id, value]) => page.type(id, value));
  tool.start?.(page);
  const button = runButton(page, tool.press);
  // A busy machine needs longer than 300 ms for the heavier pages.
  const settled = async () => { for (let i = 0; i < 60 && !(line(page).text && line(page).canSave); i += 1) await page.wait(50); };
  const run = async () => { button.click(); await page.wait(300); await settled(); };
  const expectCurrent = when => {
    assert.deepEqual(outdated(page), [], `${when}: the result shows`);
    assert.deepEqual(line(page), { text: ['cybercompliance', 'cathodicprotection'].includes(name) ? KEPT : NOT_SAVED, canSave: true }, when);
    assert.doesNotMatch(banner(page), /stale/, when);
  };
  const expectChanged = when => {
    if (!MARKS_ITSELF.includes(name)) assert.notDeepEqual(outdated(page), [], `${when}: the old result is hidden`);
    assert.deepEqual(line(page), { text: CHANGED, canSave: false }, when);
    assert.notEqual(banner(page), 'current', when);
  };
  await run();
  expectCurrent('after the first run');
  const field = firstInput(page, name);
  const first = field.value;
  await setField(page, field, nextValue(first, field));
  expectChanged('after an input changed');
  await run();
  expectCurrent('after the second run');
  button.click();
  await page.wait(2);
  await setField(page, field, first);
  await page.wait(300);
  expectChanged('after an input changed while it ran');
  button.click();
  button.click();
  await page.wait(300);
  await settled();
  expectCurrent('after two quick runs');

  const { saveUnsavedStudies } = await import('../src/projectManager.js');
  window.projectManager = { saveUnsavedStudies: inputs => saveUnsavedStudies(inputs, { chooseProject: async () => ({ name: 'Plant', isNew: true }) }) };
  page.line().querySelector('button').click();
  await page.wait(200);
  assert.deepEqual(page.problems, []);
  fs.writeFileSync(stored, JSON.stringify({ storage: page.storage(), value: field.value }));
}

async function openSaved(name, stored) {
  const { openBlankPage } = await import('./helpers/blankPage.mjs');
  const { storage, value } = JSON.parse(fs.readFileSync(stored, 'utf8'));
  const page = await openBlankPage({ ...pageEntry(name), project: 'Plant', storage });
  for (let i = 0; i < 40 && !line(page).text; i += 1) await page.wait(50);
  const store = await import('../dataStore.mjs');
  assert.equal(line(page).text, 'Saved to "Plant".');
  assert.deepEqual(outdated(page), [], 'filling in the inputs does not hide the result');
  assert.equal(firstInput(page, name).value, value);
  assert.equal(store.getStudyAssessment(PAGES[name].key).freshness, 'current');
  assert.doesNotMatch(banner(page), /stale/);
}

const open = async name => (await import('./helpers/blankPage.mjs')).openBlankPage(pageEntry(name));
const press = async (page, selector) => { page.document.querySelector(selector).click(); await page.wait(250); };

/** What only some pages can do. */
const CASES = {
  async 'removing a row counts as a changed input'() {
    const page = await open('generatorsizing');
    PAGES.generatorsizing.start(page);
    await press(page, '#gen-sizing-form button[type="submit"]');
    page.document.querySelectorAll('.load-kw')[1].closest('tr').querySelector('button').click();
    await page.wait(250);
    assert.deepEqual(outdated(page), ['results']);
    assert.deepEqual(line(page), { text: CHANGED, canSave: false });
    assert.equal(banner(page), 'stale', 'the banner agrees with the note');
  },
  async 'clearing the form takes the offer away with the result'() {
    const page = await open('derinterconnect');
    await press(page, '#run-study-btn');
    assert.deepEqual(line(page), { text: NOT_SAVED, canSave: true });
    await press(page, '#reset-form-btn');
    assert.deepEqual(line(page), { text: CHANGED, canSave: false });
  },
  async 'the reason stays when the project tools do not load'() {
    const page = await open('battery');
    await press(page, '#battery-form button[type="submit"]');
    window.projectManager = { saveUnsavedStudies: async () => { throw new Error('offline'); } };
    page.line().querySelector('button').click();
    await page.wait(50);
    assert.match(line(page).text, /The project tools did not load/);
    assert.equal(line(page).canSave, true, 'it can be tried again');
  },
  async 'a run of one tool does not vouch for another on the page'() {
    const page = await open('ibr');
    await press(page, '#btn-pv');
    await press(page, '#pv-run-btn');
    page.type('pv-temp', '50');
    await press(page, '#btn-bess');
    await press(page, '#bess-run-btn');
    assert.deepEqual(outdated(page), ['pv-results']);
    assert.deepEqual(line(page), { text: CHANGED, canSave: false });
    assert.equal(banner(page), 'stale');
    assert.equal(page.byId('export-csv-btn').disabled, true);
    await press(page, '#btn-pv');
    await press(page, '#pv-run-btn');
    assert.deepEqual(line(page), { text: NOT_SAVED, canSave: true });
    assert.equal(banner(page), 'current');
    assert.equal(page.byId('export-csv-btn').disabled, false);
  },
  async 'the review form is not an input of the study'() {
    const page = await open('harmonics');
    await press(page, '#fs-run-btn');
    page.type('study-review-panel-reviewed-by', 'AB');
    await page.wait(20);
    assert.equal(banner(page), 'current');
    assert.deepEqual(line(page), { text: NOT_SAVED, canSave: true });
  },
  async 'a refused run offers nothing, and says so'() {
    const page = await open('bessHazard');
    page.type('volume-m3', '65');
    await press(page, '#calculate-btn');
    page.type('rated-kwh', '-5');
    await press(page, '#calculate-btn');
    assert.deepEqual(line(page), { text: 'Not saved. This run has no usable result.', canSave: false });
    page.type('rated-kwh', '200');
    await press(page, '#calculate-btn');
    assert.deepEqual(line(page), { text: NOT_SAVED, canSave: true });
  },
  async 'Cathodic Protection marks a result that arrives after an edit'() {
    const page = await open('cathodicprotection');
    page.byId('cp-form').requestSubmit();
    page.type('soil-resistivity', '55');
    await page.wait(300);
    assert.equal(page.byId('cp-stale-results-alert').hidden, false);
    assert.match(page.document.body.textContent, /the inputs changed while it ran/);
    page.byId('cp-form').requestSubmit();
    await page.wait(300);
    assert.equal(page.byId('cp-stale-results-alert').hidden, true);
    // The line below the button went on saying that the results are current after the next edit.
    const status = () => page.byId('cp-calculation-status').textContent;
    assert.match(status(), /Results are current for the displayed inputs/);
    page.type('soil-resistivity', '56');
    assert.match(status(), /^Inputs changed after the last calculation/);
    page.type('soil-resistivity', '55');
    assert.match(status(), /Results are current for the displayed inputs/);
  },
  async 'IEC 60909 does not put the old table back under an error'() {
    const { openBlankPage } = await import('./helpers/blankPage.mjs');
    const { openCoreSample } = await import('./helpers/coreSampleProject.mjs');
    const page = await openBlankPage({ ...pageEntry('iec60909'), project: 'Core sample', before: () => openCoreSample() });
    await press(page, '#run-btn');
    assert.ok(page.byId('results-tbody').children.length > 5);
    page.type('fault-duration', '');
    await press(page, '#run-btn');
    assert.match(page.byId('study-meta').textContent, /calculation failed/);
    assert.equal(page.byId('results-tbody').children.length, 0);
    assert.equal(page.byId('results-table-area').hidden, true);
    assert.equal(page.byId('download-csv-btn').disabled, true);
  },
  async 'a summary bar added later is not a new result'() {
    const page = await open('battery');
    await press(page, '#battery-form button[type="submit"]');
    page.type('avg-load-kw', '80');
    page.byId('avg-load-kw').value = '-5';
    await press(page, '#battery-form button[type="submit"]'); // refused, so nothing is drawn
    assert.deepEqual(outdated(page), ['results']);
    const bar = page.document.createElement('div');
    bar.setAttribute('data-auto-summary', '');
    page.byId('results').prepend(bar);
    bar.textContent = '2 pass';
    await page.wait(20);
    assert.deepEqual(outdated(page), ['results'], 'the old result stays hidden');
  }
};

const [, self, stage, name, stored] = process.argv;
if (stage) {
  try {
    if (stage === 'case') await CASES[name]();
    else await (stage === 'use' ? useOnce : openSaved)(name, stored);
  } catch (error) {
    fs.writeSync(2, `${error.stack}\n`);
    process.exit(1);
  }
  process.exit(0);
}

const run = promisify(execFile);
const child = (...parts) => run(process.execPath, [...process.execArgv, self, ...parts], { timeout: 60_000 })
  .catch(error => { throw new Error(error.stderr || error.message); });
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ctr-changed-'));
const only = process.env.ONE_OFF_PAGE?.split(',');
const checks = [
  ...Object.keys(PAGES).filter(page => !RECALCULATES.includes(page)).filter(page => !only || only.includes(page)).map(page => ({
    title: `${page} saves only a result that matches its inputs`,
    async check() {
      const file = path.join(folder, `${page}.json`);
      await child('use', page, file);
      await child('open', page, file);
    }
  })),
  ...(only && only[0] !== 'cases' ? [] : Object.keys(CASES).map(title => ({ title, check: () => child('case', title) })))
];
let failed = 0;
const queue = [...checks];
await Promise.all([0, 1].map(async () => {
  for (let next = queue.shift(); next; next = queue.shift()) {
    try {
      await next.check();
      console.log(`  ✓ ${next.title}`);
    } catch (error) {
      failed += 1;
      console.error(`  ✗ ${next.title}\n${error.message}`);
    }
  }
}));
fs.rmSync(folder, { recursive: true, force: true });
console.log(`${checks.length - failed} of ${checks.length} checks passed`);
if (failed) process.exitCode = 1;
