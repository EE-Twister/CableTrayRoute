/**
 * Every page that follows the Units setting, used twice: once in US units, once with the same case
 * typed in metric. The page's own script must reach the same result, in base units, both times, and
 * the metric page must show metric units. Back in US units the whole page, drawings and hints included, must read as if it
 * had never been in metric.
 *
 * The metric values are worked out by hand (1 ft = 0.3048 m, 1 in = 25.4 mm, 1 lb/ft = 1.48816 kg/m,
 * 1 mph = 0.44704 m/s, °C = (°F - 32) / 1.8) and typed the way a person does, into what is on screen.
 *
 * UNITS_PAGE=windload,sagtension checks only those pages. Each page runs in a process of its own.
 */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { promisify } from 'node:util';
import { UNIT_PAGES } from './helpers/unitPageList.mjs';

const clean = text => text.replace(/\s+/g, ' ').replace(/\b\d{1,2}:\d{2}(:\d{2})?( [AP]M)?/g, '(clock)').trim();

async function runInChild(name, system, out) {
  const { openBlankPage } = await import('./helpers/blankPage.mjs');
  const { pageEntry } = await import('./helpers/oneOffPageList.mjs');
  const { MiniElement, MiniEvent } = await import('./helpers/miniDom.mjs');
  const spec = UNIT_PAGES[name];
  const quiet = [];
  const entry = pageEntry(name.split('#')[0]);
  const page = await openBlankPage({
    ...entry,
    project: spec.project ? 'Plant' : '',
    before: async store => {
      spec.project?.(store);
      console.warn = text => { if (/^Units:/.test(text)) quiet.push(text); };
      const { default: units } = await import('../units.js');
      units.setUnitSystem(system);
      // The page's own data files, such as the cable sizes.
      globalThis.fetch = async path => {
        const file = new URL(`../${String(path).replace(/^https:\/\/app\.test\//, '').split('?')[0]}`, import.meta.url);
        const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
        return { ok: text !== null, status: text === null ? 404 : 200, text: async () => text ?? '', json: async () => JSON.parse(text ?? '{}') };
      };
    }
  });
  const native = Object.getOwnPropertyDescriptor(MiniElement.prototype, 'value');
  const field = key => (/^[\w-]+$/.test(key) ? page.byId(key) : page.document.querySelector(key));
  await spec.start?.(page);
  await page.wait(20);
  for (const [key, values] of Object.entries(spec.type || {})) {
    const target = field(key);
    assert.ok(target, `${name} has no ${key}`);
    const value = Array.isArray(values) ? values[system === 'metric' ? 1 : 0] : values;
    if (typeof value === 'boolean') target.checked = value; else native.set.call(target, value);
    ['input', 'change'].forEach(type => target.dispatchEvent(new MiniEvent(type, { bubbles: true })));
    await page.wait(5);
  }
  const press = async () => {
    for (const selector of [spec.press].flat().filter(Boolean)) {
      const control = page.document.querySelector(selector);
      if (control.localName === 'form') control.requestSubmit(); else control.click();
      await page.wait(spec.wait || 150);
    }
  };
  await press();
  const read = () => clean((spec.regions || ['results']).map(id => page.byId(id).textContent).join(' | '));
  // A large page redraws in steps, and the line above a result a moment later, so wait until the whole page is
  // still. The bar above a results table comes 300 ms after the table (src/components/resultAutoSummary.js).
  const settled = async () => {
    const all = () => page.document.querySelector('main').textContent + read();
    for (let before = '', still = 0, tries = 0; still * (spec.wait || 150) < 900 && tries < 60; tries += 1) {
      const now = all();
      still = now === before ? still + 1 : 0;
      before = now;
      await page.wait(spec.wait || 150);
    }
  };
  await settled();
  const shown = read();
  const fields = Object.fromEntries(Object.keys(spec.type || {}).map(key => [key, field(key).type === 'checkbox' ? field(key).checked : field(key).value]));
  const { copyUnsavedStudies } = await import('../src/unsavedStudies.mjs');
  const studies = copyUnsavedStudies();
  const { chooseUnits, unitsUsedHere } = await import('../src/units/unitLayer.mjs');
  const used = unitsUsedHere();
  chooseUnits('imperial');
  await settled();
  const dialogs = page.document.querySelectorAll('[role="dialog"],[role="alertdialog"],.modal').filter(item => !item.hidden && !item.id).map(item => clean(item.textContent)).join(' | ');
  // A number typed in metric comes back with its last digits off: 1.49999999999 is 1.5.
  const whole = clean(page.document.querySelector('main').textContent).replace(/\d+\.\d{6,}/g, number => String(Number(Number(number).toPrecision(8))));
  out({ shown, dialogs, whole, base: read(), fields, studies, used, unlabelled: quiet, problems: page.problems, control: page.byId('unit-select').closest('label').hidden });
}

const [, self, childPage, childSystem] = process.argv;
if (childSystem) {
  try {
    await runInChild(childPage, childSystem, value => fs.writeSync(1, `${JSON.stringify(value)}\n`));
    process.exit(0);
  } catch (error) {
    fs.writeSync(2, `${error.stack}\n`);
    process.exit(1);
  }
}

/** Results without the parts that differ between any two runs, and with binary rounding taken off. */
const NOT_RESULTS = /^(id|runId|studyRunId|generatedAt|timestamp|savedAt|calculatedAt|createdAt|updatedAt|capturedAt|completedAt|date|at|inputHash|hash|fingerprint|inputFingerprint|revision)$|At$|Hash$|Fingerprint$/;
function comparable(value, ignore = []) {
  if (Array.isArray(value)) return value.map(item => comparable(item, ignore));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).filter(([key]) => !NOT_RESULTS.test(key) && !ignore.includes(key)).map(([key, item]) => [key, comparable(item, ignore)]));
  }
  if (typeof value === 'number') return Number(value.toPrecision(8));
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return String(Number(Number(value).toPrecision(8)));
  return value;
}

const only = (process.env.UNITS_PAGE || '').split(',').filter(Boolean);
const names = Object.keys(UNIT_PAGES).filter(name => !only.length || only.includes(name));
const run = async (name, system) => JSON.parse((await promisify(execFile)(process.execPath, [...process.execArgv, self, name, system], { maxBuffer: 64e6 })).stdout.trim().split('\n').at(-1));
let failed = 0;
const queue = [...names];
await Promise.all([1, 2].map(async () => {
  for (let name = queue.shift(); name; name = queue.shift()) {
    const spec = UNIT_PAGES[name];
    let dialogs = '';
    try {
      const [us, metric] = await Promise.all([run(name, 'imperial'), run(name, 'metric')]);
      dialogs = `${us.dialogs}${metric.dialogs}`;
      assert.deepEqual([us.problems, metric.problems], [[], []]);
      assert.ok(us.base.length > 20, `no result: ${us.base}`);
      assert.equal(us.shown, us.base);
      assert.deepEqual(comparable(metric.fields), comparable(us.fields), 'the script reads the same inputs');
      if (!spec.redraws) assert.equal(metric.base, us.base, 'the same result, shown in US units');
      assert.deepEqual(comparable(metric.studies, spec.ignore), comparable(us.studies, spec.ignore), 'the same study result');
      assert.notEqual(metric.shown, us.shown);
      const at = [...us.whole].findIndex((letter, index) => letter !== metric.whole[index]);
      assert.equal(at < 0 ? '' : metric.whole.slice(Math.max(0, at - 40), at + 60), at < 0 ? '' : us.whole.slice(Math.max(0, at - 40), at + 60), 'every part of the page goes back to US units');
      (spec.shows || []).forEach(pattern => assert.match(metric.shown, pattern));
      (spec.neverShows || []).forEach(pattern => assert.doesNotMatch(metric.shown, pattern));
      assert.deepEqual(metric.unlabelled, [], 'every declared field says its unit');
      assert.ok(metric.used.length);
      assert.equal(metric.control, false, 'the Units control shows on this page');
      console.log(`  ✓ ${name} gives the same result in both units`);
    } catch (error) {
      failed += 1;
      console.error(`  ✗ ${name}: ${error.message.slice(0, 3000)} ${error.stderr || ''}${dialogs && ` The page says: ${dialogs.slice(0, 500)}`}`);
    }
  }
}));
if (failed) process.exitCode = 1;
