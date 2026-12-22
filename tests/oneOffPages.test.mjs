/**
 * Every tool used once with no project open: the page's own script draws the
 * result, says it is not saved, never asks for a project and stores nothing.
 * Then the result and the inputs are carried into a project: the page opens
 * with the same result, up to date, and the fields as they were typed.
 * ONE_OFF_PAGE=battery,ibr checks only those pages. Each page runs in a process of its own (tests/helpers/blankPage.mjs).
 */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const rows = (page, selector, values) => {
  const fields = page.document.querySelectorAll(selector);
  values.forEach((value, index) => { fields[index].value = value; });
};

/** page: what to press, the study it runs, and anything a blank page needs typed first. */
const PAGES = {
  battery: { press: '#battery-form', key: 'batterySizing', type: { 'runtime-hours': '3' } },
  bessHazard: { press: '#calculate-btn', key: 'bessHazard', type: { 'volume-m3': '65' } },
  busdust: { press: '#calculate-btn', key: 'busDuctSizing' },
  cablethermalenv: { press: '#ctenv-run-btn', key: 'cableThermalEnvironment' },
  capacitorbank: { press: '#cap-bank-form', key: 'capacitorBank' },
  cathodicprotection: { press: '#cp-form', key: 'cathodicProtection' },
  conduitbend: { press: '#run-btn', key: 'conduitBendSchedule' },
  cybercompliance: {
    press: '#run-cyber-study-btn', key: 'cyberCompliance',
    start: page => { page.byId('add-cyber-asset-btn').click(); rows(page, '#cyber-assets tbody input[type="text"],#cyber-assets tbody input:not([type])', ['RELAY-1']); }
  },
  dcshortcircuit: { press: '#dc-sc-form', key: 'dcShortCircuit', type: { 'cable-resistance': '7' } },
  derinterconnect: { press: '#der-study-form', key: 'derInterconnect' },
  differentialprotection: { press: '#diff-form', key: 'differentialProtection' },
  dissimilarmetals: { press: '#dissimilar-metals-form', key: 'dissimilarMetals' },
  frequencyscan: { press: '#freq-scan-form', key: 'frequencyScan' },
  generatorsizing: {
    press: '#gen-sizing-form', key: 'generatorSizing',
    start: page => { page.byId('add-load-btn').click(); rows(page, '.load-kw', ['250', '80']); }
  },
  harmonics: { press: '#fs-run-btn', key: 'frequencyScan' },
  hazareaclassification: { press: '#run-study-btn', key: 'hazAreaClassification' },
  heattracesizing: { press: '#heat-trace-form', key: 'heatTraceSizing' },
  ibr: { press: '#bess-form', key: 'ibr', start: page => page.byId('btn-bess').click() },
  iec60287: { press: '#iec60287-form', key: 'iec60287' },
  insulationcoordination: { press: '#inscoord-form', key: 'insulationCoordination' },
  lighting: { press: '#calculate-btn', key: 'lighting' },
  lightningprotection: { press: '#lp-form', key: 'lightningProtection' },
  optimalpowerflow: { press: '#opf-form', key: 'optimalPowerFlow' },
  sagtension: { press: '#st-form', key: 'sagTension' },
  substationlayout: { press: '#sl-form', key: 'substationLayout' },
  sustainability: { press: '#calculate-btn', key: 'sustainabilityFootprint' },
  transientstability: { press: '#calc-btn', key: 'transientStability' },
  voltageflicker: { press: '#flicker-form', key: 'voltageFlicker', type: { 'system-kva': '20000' } },
  voltagestability: { press: '#vs-form', key: 'voltageStability' }
};

/** Pages that have nothing to work with when they open blank, and the words they say so in. */
const NOTHING_TO_RUN = {
  cybercompliance: { press: '#run-cyber-study-btn', says: /Nothing to assess yet\. Add an asset/ },
  generatorsizing: { press: '#gen-sizing-form', says: /At least one load with kW > 0 must be entered/ },
  iec60909: { press: '#iec60909-form', says: /Nothing to calculate yet\. This study reads its network from the One-Line/ }
};

async function runInChild(name, stage, payload) {
  const { openBlankPage } = await import('./helpers/blankPage.mjs');
  const { readPageInputs, stashPageInputs } = await import('../src/pageInputCarryOver.mjs');
  const { copyUnsavedStudies } = await import('../src/unsavedStudies.mjs');
  const { default: fs } = await import('node:fs');
  const tool = stage === 'refused' ? NOTHING_TO_RUN[name] : PAGES[name];
  const out = value => fs.writeSync(1, `${JSON.stringify(value)}\n`);
  const [, script] = fs.readFileSync(new URL('../rollup.config.cjs', import.meta.url), 'utf8').match(new RegExp(`\\b${name}: '([^']+)'`));
  const entry = { html: `${name}.html`, scripts: [script] };
  const resultText = page => {
    const area = page.document.querySelectorAll(`[data-study-result~="${tool.key}"]`).find(element => !element.closest('[hidden]'))
      || page.document.querySelector('#results-section,#results,#study-results');
    return area.closest('[hidden]') ? '' : area.textContent.trim();
  };
  const shown = page => ({
    resultText: resultText(page),
    fields: readPageInputs(page.document.querySelector('main') || page.document.body),
    line: page.line()?.firstElementChild.textContent || '',
    banner: page.document.querySelector('.study-global-freshness')?.dataset.studyLifecycleState || '',
    problems: page.problems
  });
  if (stage === 'project') {
    const page = await openBlankPage({
      ...entry,
      project: 'Plant',
      before: store => {
        assert.equal(store.storeUnsavedStudies(payload.kept), true);
        stashPageInputs({ page: entry.html, project: 'Plant', studyKeys: [tool.key], changedStudyKeys: [], fields: payload.fields });
      }
    });
    for (let i = 0; i < 40 && !page.line()?.firstElementChild.textContent; i += 1) await page.wait(50);
    const store = await import('../dataStore.mjs');
    out({ ...shown(page), assessment: store.getStudyAssessment(tool.key), askedForProject: page.fired('ctr:project-required').length });
    return;
  }
  const page = await openBlankPage(entry);
  const problemsBefore = page.problems.splice(0);
  Object.entries(tool.type || {}).forEach(([id, value]) => page.type(id, value));
  tool.start?.(page);
  const control = page.document.querySelector(tool.press);
  const button = control.localName === 'form'
    ? control.querySelector('button[type="submit"]') || page.document.querySelector(`button[form="${control.id}"]`)
    : control;
  if (control.localName === 'form') control.requestSubmit(); else control.click();
  if (stage === 'refused') {
    await page.wait(300);
    out({ text: page.document.body.textContent.replace(/\s+/g, ' '), buttonStuck: button.disabled, askedForProject: page.fired('ctr:project-required').length, line: page.line()?.textContent || '' });
    return;
  }
  for (let i = 0; i < 100 && !page.line()?.firstElementChild.textContent; i += 1) await page.wait(50);
  await page.wait(50);
  const store = await import('../dataStore.mjs');
  out({
    ...shown(page),
    problemsBefore,
    buttonStuck: button.disabled,
    askedForProject: page.fired('ctr:project-required').length,
    unsaved: page.fired('ctr:study-unsaved').at(-1)?.detail.studyKeys || [],
    offered: page.line()?.querySelector('button')?.textContent || '',
    kept: copyUnsavedStudies(),
    freshness: store.getStudyAssessment(tool.key).freshness,
    storesResult: /"studyKey"/.test(page.stored())
  });
}

const [, self, childPage, childStage] = process.argv;
if (childStage) {
  let payload = '';
  if (childStage === 'project') for await (const chunk of process.stdin) payload += chunk;
  try {
    await runInChild(childPage, childStage, payload && JSON.parse(payload));
  } catch (error) {
    process.stderr.write(`${error.stack}\n`, () => process.exit(1));
    await new Promise(() => {});
  }
  process.exit(0);
}

const run = promisify(execFile);
async function openInProcess(name, stage, payload) {
  const child = run(process.execPath, [...process.execArgv, self, name, stage], { timeout: 60_000, maxBuffer: 64 * 1024 * 1024 });
  child.child.stdin.end(payload ? JSON.stringify(payload) : '');
  const { stdout } = await child;
  return JSON.parse(stdout.trim().split('\n').at(-1));
}

async function checkPage(name) {
  const { key } = PAGES[name];
  const blank = await openInProcess(name, 'blank');
  assert.deepEqual(blank.problemsBefore, [], 'the page opens without errors');
  assert.deepEqual(blank.problems, [], 'the run ends without errors');
  assert.ok(blank.resultText.length > 40, 'the result is on the page');
  assert.equal(blank.askedForProject, 0, 'no question about a project');
  assert.equal(blank.buttonStuck, false, 'the button can be pressed again');
  assert.deepEqual(blank.unsaved, [key]);
  assert.match(blank.line, /^Not saved\. This result is lost when you leave this page\.$/);
  assert.equal(blank.offered, 'Save to a project');
  assert.equal(blank.freshness, 'current', 'a result just run matches its inputs');
  assert.doesNotMatch(blank.banner, /stale|unknown/, 'the banner agrees');
  assert.equal(blank.storesResult, false, 'nothing is stored');

  const saved = await openInProcess(name, 'project', { kept: blank.kept, fields: blank.fields });
  assert.deepEqual(saved.problems, [], 'the project opens without errors');
  assert.equal(saved.askedForProject, 0);
  assert.equal(saved.line, 'Saved to "Plant".');
  assert.ok(saved.resultText.length > 40, 'the result is on the page again');
  assert.equal(saved.assessment.freshness, 'current', `the saved result is up to date (${saved.assessment.reasons})`);
  const typed = Object.fromEntries(blank.fields.map(field => [field.key, field.value]));
  const back = Object.fromEntries(saved.fields.map(field => [field.key, field.value]));
  assert.deepEqual(back, typed, 'the inputs are as they were typed');
}

async function checkRefusal(name) {
  const page = await openInProcess(name, 'refused');
  assert.match(page.text, NOTHING_TO_RUN[name].says);
  assert.equal(page.askedForProject, 0);
  assert.equal(page.buttonStuck, false);
  assert.equal(page.line, '', 'there is no result to save');
}

const only = process.env.ONE_OFF_PAGE;
const wanted = name => !only || only.split(',').includes(name);
const checks = [
  ...Object.keys(PAGES).filter(wanted).map(name => ({ title: `${name} runs once with no project, then saves to one`, check: () => checkPage(name) })),
  ...Object.keys(NOTHING_TO_RUN).filter(wanted).map(name => ({ title: `${name} says what is missing`, check: () => checkRefusal(name) }))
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
      console.error(`  ✗ ${next.title}\n${error.stack}`);
    }
  }
}));
console.log(`${checks.length - failed} of ${checks.length} checks passed`);
if (failed) process.exitCode = 1;
