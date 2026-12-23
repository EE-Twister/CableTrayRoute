/**
 * Every study page with two cases, in the page's own script: values are typed
 * and run in the first case, others in a new one, and switching back brings
 * back the first case's fields and result. Then an input is changed without a
 * run, and switching away and back keeps that too.
 * CASE_PAGE=battery,loadFlow checks only those pages. Each page opens in a process of its own (tests/helpers/blankPage.mjs).
 */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { promisify } from 'node:util';
import { PAGES, pageEntry } from './helpers/oneOffPageList.mjs';
import { CASE_SETS } from '../src/studyCases.mjs';

const fill = (page, selector, value) => page.document.querySelectorAll(selector).forEach(field => {
  field.value = String(value);
  ['input', 'change'].forEach(type => field.dispatchEvent(new Event(type, { bubbles: true })));
});

/**
 * Studies that read the One-Line and the schedules, on a gallery sample.
 * prepare: what must be typed before the study can run, in case 1 or 2.
 * project: what changes in the project before the second case is run.
 */
const NETWORK_PAGES = {
  loadFlow: { press: '#loadflow-form', key: 'loadFlow' },
  shortCircuit: { press: '#shortcircuit-form', key: 'shortCircuit', prepare: (page, number) => fill(page, '#method', page.document.querySelectorAll('#method option')[number - 1].value) },
  arcFlash: { press: '#arcflash-form', key: 'arcFlash', prepare: (page, number) => fill(page, '#arcflash-max-duration', number) },
  contingency: { press: '#contingency-form', key: 'contingency' },
  motorStart: {
    press: '#run-motors-btn', key: 'motorStart',
    prepare: (page, number) => { fill(page, '.motor-hp', 20 * number); fill(page, '.motor-x', 0.02 * number); fill(page, '.motor-r', 0.004); fill(page, '.motor-inertia', 3); }
  },
  reliability: { press: '#run-btn', key: 'reliability', prepare: (page, number) => { fill(page, '.ov-mtbf', 40_000 * number); fill(page, '.ov-mttr', 4); fill(page, '.ov-source', 'IEEE 493'); fill(page, '.ov-source-date', '2026-01-05'); } },
  voltagedropstudy: {
    press: '#run-btn', key: 'voltageDropStudy', sample: 'ductbank-network',
    project: store => store.setCables(store.getCables().map(cable => ({ ...cable, length: 900 })))
  },
  demandschedule: { press: '#run-btn', key: 'demandSchedule', prepare: (page, number) => fill(page, '#service-voltage', number === 1 ? 480 : 208) },
  quasidynamic: { press: '#qd-form', key: 'quasiDynamic' },
  probabilisticloadflow: { press: '#mc-form', key: 'probabilisticLoadFlow' },
  iec60909: { press: '#iec60909-form', key: 'iec60909' }
};
const TOOLS = { ...PAGES, ...NETWORK_PAGES };
const assets = (page, tag) => {
  if (!page.document.querySelector('#cyber-assets tbody input')) page.byId('add-cyber-asset-btn').click();
  fill(page, '#cyber-assets tbody input:not([type]),#cyber-assets tbody input[type="text"]', tag);
};
TOOLS.cybercompliance = { ...PAGES.cybercompliance, start: null, prepare: (page, number) => assets(page, `RELAY-${number}`) };
// These two have no field that can be typed: Voltage Drop reads the schedules, and the assets are the project's own list.
const NO_FIELDS = new Set(['voltagedropstudy', 'cybercompliance']);
// Pages whose rows are added and removed here without a run.
const WITH_ROWS = { sustainability: '#typed-items .typed-add', generatorsizing: '#add-load-btn', dcshortcircuit: '#add-device-btn', voltagestability: '#add-bus-btn', conduitbend: '#add-run-btn' };

async function inChild(name, stage, payload, out) {
  const { openBlankPage } = await import('./helpers/blankPage.mjs');
  const tool = TOOLS[name];
  let reloads = 0;
  const page = await openBlankPage({
    ...pageEntry(name),
    project: 'Plant',
    storage: payload?.storage || null,
    before: async store => {
      if (payload) return;
      store.createNewProject('Plant');
      if (NETWORK_PAGES[name]) {
        const { migrateSampleProject, sampleProjectToImportPayload } = await import('../analysis/sampleGallery.mjs');
        const sample = JSON.parse(fs.readFileSync(new URL(`../samples/${tool.sample || 'project-workflow-core'}.json`, import.meta.url), 'utf8'));
        assert.equal(store.importProject(sampleProjectToImportPayload(migrateSampleProject(sample))), true);
        store.setStudies({});
      }
    }
  });
  location.reload = () => { reloads += 1; };
  // After the page: the app's modules read the browser's storage when they load.
  const { readPageInputs } = await import('../src/pageInputCarryOver.mjs');
  const store = await import('../dataStore.mjs');
  const main = page.document.querySelector('main') || page.document.body;
  const picker = () => page.document.getElementById('study-cases');
  const fields = () => readPageInputs(main).map(({ key, value }) => [key, value]);
  const until = async done => { for (let i = 0; i < 100 && !done(); i += 1) await page.wait(50); };
  const press = label => {
    const found = page.document.querySelectorAll('button').filter(node => node.textContent.trim() === label);
    assert.equal(found.length, 1, `one button "${label}"`);
    found[0].click();
  };
  const editable = () => main.querySelectorAll('input').filter(field => !field.disabled && !field.readOnly
    && !field.closest('[hidden],.hidden,.study-review-panel,[data-study-lifecycle-ignore]') && field.getAttribute('data-project-input-state') !== 'linked');
  /** Give each number another valid value, so a page that forgets one is found. */
  const nudge = times => editable().filter(field => field.type === 'number' && field.value !== '').forEach(field => {
    // A field that takes any number (step="any") changes by a fiftieth.
    const step = Number(field.getAttribute('step')) || Math.abs(Number(field.value)) / 50 || 1;
    const [min, max] = ['min', 'max'].map(name => field.getAttribute(name));
    // Up by the step, else down, else half of the way to the upper limit: a page may refuse what is outside its limits.
    const fits = value => (max === null || value <= Number(max)) && (min === null || value >= Number(min));
    const [now, change] = [Number(field.value), step * times];
    field.value = String(Number(([now + change, now - change].find(fits) ?? (max === null ? now + change : (now + Number(max)) / 2)).toPrecision(4)));
    ['input', 'change'].forEach(type => field.dispatchEvent(new Event(type, { bubbles: true })));
  });
  const run = async () => {
    const before = store.getStudyProvenance()[tool.key]?.capturedAt;
    const control = page.document.querySelector(tool.press);
    if (control.localName === 'form') control.requestSubmit(); else control.click();
    await until(() => store.getStudyProvenance()[tool.key]?.capturedAt !== before && store.getStudies()[tool.key]);
    await page.wait(100);
  };
  const openCase = async text => {
    const target = picker().querySelectorAll('.study-case').find(node => node.textContent.startsWith(text));
    assert.ok(target, `${text} is offered: ${picker().textContent} ${page.problems.join(' ')}`);
    target.click();
    await until(() => reloads > 0);
  };
  const seen = () => ({
    fields: fields(),
    result: JSON.stringify(store.getStudies()[tool.key] ?? null),
    freshness: store.getStudyAssessment(tool.key).freshness,
    picker: picker().textContent.replace(/\s+/g, ' '),
    status: picker().querySelector('.study-cases__status').textContent,
    outdated: page.document.querySelectorAll('[data-result-outdated]').length,
    problems: page.problems.splice(0)
  });
  await page.wait(150);
  const opened = seen();

  if (stage === 'first') {
    Object.entries(tool.type || {}).forEach(([id, value]) => page.type(id, value));
    tool.start?.(page);
    nudge(1);
    tool.prepare?.(page, 1);
    await run();
    const ran = seen();
    const single = page.storage();
    press(CASE_SETS.find(set => set.studyKeys.includes(tool.key)).kind === 'condition' ? 'Add operating condition' : 'New case');
    await page.wait(20);
    const dialog = page.byId('study-case-name').closest('[role="dialog"]');
    page.byId('study-case-name').value = 'GEN-2';
    dialog.querySelectorAll('input[type="radio"]').forEach(radio => { radio.checked = radio.value === 'blank'; });
    dialog.querySelectorAll('button').find(node => node.textContent === 'Add').click();
    await until(() => reloads > 0);
    out({ opened, ran, single, storage: page.storage() });
  } else if (stage === 'second') {
    Object.entries(tool.type || {}).forEach(([id, value]) => page.type(id, value));
    tool.start?.(page);
    nudge(2);
    tool.prepare?.(page, 2);
    tool.project?.(store);
    await run();
    const ran = seen();
    await openCase('Case 1');
    out({ opened, ran, storage: page.storage() });
  } else if (stage === 'back') {
    // Change something and do not run it.
    if (WITH_ROWS[name]) page.document.querySelector(WITH_ROWS[name]).click();
    nudge(3);
    await page.wait(50);
    const changed = seen();
    await openCase('GEN-2');
    out({ opened, changed, storage: page.storage() });
  } else if (stage === 'other') {
    await openCase('Case 1');
    out({ opened, storage: page.storage() });
  } else {
    out({ opened });
  }
}

const [, self, childPage, childStage] = process.argv;
if (childStage) {
  let payload = '';
  process.stdin.setEncoding('utf8'); // or a letter split between two chunks is lost
  if (childStage !== 'first') for await (const chunk of process.stdin) payload += chunk;
  try {
    await inChild(childPage, childStage, payload ? JSON.parse(payload) : null, value => fs.writeSync(1, `${JSON.stringify(value)}\n`));
  } catch (error) {
    process.stderr.write(`${error.stack}\n`, () => process.exit(1));
    await new Promise(() => {});
  }
  process.exit(0);
}

const execute = promisify(execFile);
async function open(name, stage, storage) {
  const child = execute(process.execPath, [...process.execArgv, self, name, stage], { timeout: 90_000, maxBuffer: 128 * 1024 * 1024 });
  child.child.stdin.end(storage ? JSON.stringify({ storage }) : '');
  return JSON.parse((await child).stdout.trim().split('\n').at(-1));
}

/** 10.10 and 10.1 are the same input. */
const asTyped = fields => Object.fromEntries(fields.map(([key, value]) => [key, typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value)) ? Number(value) : value]));

/** Cathodic Protection draws its layout from what is typed, and stamps its profile, each time it opens. */
const read = result => JSON.parse(result, (key, value) => (['generatedAt', 'cpLayout'].includes(key) ? undefined : value));

/** A field left empty may show the value the study used for it. */
const filledIn = (typed, shown) => {
  const before = asTyped(typed);
  return Object.fromEntries(Object.entries(asTyped(shown)).map(([key, value]) => [key, before[key] === '' ? '' : value]));
};

async function checkPage(name) {
  const first = await open(name, 'first');
  assert.deepEqual([...first.opened.problems, ...first.ran.problems], [], 'the page works');
  assert.notEqual(first.ran.result, 'null', 'the first case was run');
  // One case, as every project has today: the page alone brings its inputs back. Adding a case reads them from the page.
  const reopened = (await open(name, 'again', first.single)).opened;
  assert.match(reopened.picker, /^(Case 1|One operating condition)/);
  assert.deepEqual(filledIn(first.ran.fields, reopened.fields), asTyped(first.ran.fields), 'the page brings its inputs back by itself');

  const second = await open(name, 'second', first.storage);
  assert.deepEqual([...second.opened.problems, ...second.ran.problems], []);
  assert.equal(second.opened.result, 'null', 'a new case has no result');
  // The network harmonics of that page run by themselves, and say that there is no bus.
  assert.match(second.opened.picker, name === 'harmonics' ? /GEN-2No result⚠ Not evaluatedShown/ : /GEN-2No result• Not runShown on this page/);
  assert.match(second.opened.status, /Showing GEN-2\. Case 1 is kept as it was\./);
  if (!NO_FIELDS.has(name)) assert.notDeepEqual(asTyped(second.ran.fields), asTyped(first.ran.fields), 'the second case has other inputs');
  assert.notEqual(second.ran.result, first.ran.result, 'and another result');
  assert.doesNotMatch(second.ran.picker, /GEN-2No result/, 'whose main number is on the button of the case');

  const back = await open(name, 'back', second.storage);
  assert.deepEqual(back.opened.problems, []);
  assert.deepEqual(asTyped(back.opened.fields), asTyped(first.ran.fields), 'the first case\'s inputs are back');
  assert.deepEqual(read(back.opened.result), read(first.ran.result), 'and its result');
  assert.equal(back.opened.freshness, TOOLS[name].project ? 'stale' : first.ran.freshness);
  assert.equal(back.opened.outdated, 0, 'which belongs to them');
  assert.match(back.opened.status, /Showing Case 1\. What you typed is kept with GEN-2\./);

  const other = await open(name, 'other', back.storage);
  assert.deepEqual(asTyped(other.opened.fields), asTyped(second.ran.fields), 'the second case\'s inputs are back');
  assert.deepEqual(read(other.opened.result), read(second.ran.result));
  assert.deepEqual(other.opened.problems, []);

  const again = await open(name, 'again', other.storage);
  assert.deepEqual(again.opened.problems, []);
  assert.deepEqual(asTyped(again.opened.fields), asTyped(back.changed.fields), 'inputs changed without a run are kept too');
  assert.deepEqual(read(again.opened.result), read(first.ran.result), 'with the last result');
  if (JSON.stringify(asTyped(back.changed.fields)) !== JSON.stringify(asTyped(back.opened.fields))) {
    assert.match(again.opened.picker, /Case 1.*?⚠ Inputs changed ?Shown on this page/, 'which is said to belong to other inputs');
  }
}

const only = process.env.CASE_PAGE?.split(',');
const names = Object.keys(TOOLS).filter(name => !only || only.includes(name));
if (!only) {
  const covered = new Set(names.map(name => `${name}.html`.toLowerCase()));
  assert.deepEqual(CASE_SETS.map(set => set.href).filter(href => !covered.has(href.toLowerCase())), [], 'every page with cases is opened here');
}
let failed = 0;
const queue = [...names];
await Promise.all([0, 1].map(async () => {
  for (let name = queue.shift(); name; name = queue.shift()) {
    try {
      await checkPage(name);
      console.log(`  ✓ ${name} keeps the inputs and results of its cases apart`);
    } catch (error) {
      failed += 1;
      console.error(`  ✗ ${name}\n${error.stack}`);
    }
  }
}));
console.log(`${names.length - failed} of ${names.length} pages passed`);
if (failed) process.exitCode = 1;
