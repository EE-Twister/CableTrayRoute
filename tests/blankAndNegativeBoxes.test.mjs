/**
 * A blank, zero or negative box on the sizing pages is asked for beside the box. Each of these gave a result before:
 * a blank current on Direct Burial was read as 102 A, a blank ambient on Auto-Size as 30 °C, a cleat rating of -5 as none.
 * Each page runs in a process of its own (tests/helpers/blankPage.mjs).
 */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

/** press: the run button or form. first: what the page needs before. wrong: [field, value, what is said]. */
const PAGES = {
  directburial: {
    press: '#db-form',
    wrong: [['db-current', '', /Current per circuit must be a number/], ['db-current', '0', /Current per circuit must be more than 0/], ['db-continuous', '0', /multiplier must be 1 or more/], ['db-cover', '', /Cover to top of cable must be a number/], ['db-trench-cost', '', /Trench excavate and backfill must be a number/], ['db-al-factor', '-1', /Aluminum price as fraction of copper must be more than 0/]],
  },
  autosize: {
    press: '#feeder-form',
    wrong: [['feeder-ambient', '', /Ambient temperature must be a number/], ['feeder-bundled', '', /Current-carrying conductors.*must be a number/], ['feeder-bundled', '-5', /must be 1 or more/]],
  },
  'autosize motor': {
    press: '#motor-form', tab: '[data-tab="motor"]',
    wrong: [['motor-ambient', '', /Ambient temperature must be a number/], ['motor-bundled', '0', /must be 1 or more/], ['motor-nameplate-fla', '-5', /must be more than 0, or blank/]],
  },
  cableFaultBracing: { press: '#calcBtn', first: { faultCurrent: '25', xrRatio: '10', spacing: '50' }, wrong: [['cleatRating', '-5', /cleat rating must be more than 0, or blank/]] },
  windload: {
    press: '#calc-btn', first: { 'wind-speed': '115' },
    wrong: [['force-coefficient-override', '-5', /force coefficient must be more than 0, or blank/], ['projected-area-factor', '0', /projected area factor must be more than 0/], ['cable-weight', '-5', /cable load must be 0 or more/]],
  },
  structuralcombinations: {
    press: '#calc-btn', first: { 'wind-speed': '115', sds: '1', sd1: '0.6' },
    wrong: [['lat-capacity', '-5', /lateral capacity must be more than 0, or blank/], ['vert-capacity', '0', /vertical capacity must be more than 0, or blank/], ['force-coefficient-override', '-1', /force coefficient must be more than 0/]],
  },
  cablethermalenv: { press: '#ctenv-run-btn', wrong: [['ct-duct-cols', '-5', /Duct bank columns must be 1 or more, or blank/], ['ct-burial-spacing', '-5', /spacing between cables must be 0 or more, or blank/]] },
};

async function check(name) {
  const { openBlankPage } = await import('./helpers/blankPage.mjs');
  const { pageEntry } = await import('./helpers/oneOffPageList.mjs');
  const { press, tab, first = {}, wrong } = PAGES[name];
  const page = await openBlankPage(pageEntry(name.split(' ')[0]));
  if (tab) page.document.querySelector(tab).click();
  const run = async () => {
    const control = page.document.querySelector(press);
    if (control.localName === 'form') control.requestSubmit(); else control.click();
    await page.wait(60);
  };
  const said = () => page.document.querySelectorAll('.field-message').map(item => item.textContent).join(' | ');
  Object.entries(first).forEach(([id, value]) => page.type(id, value));
  await run();
  assert.equal(said(), '', 'the usual values are fine');
  for (const [id, value, words] of wrong) {
    const before = page.byId(id).value;
    page.type(id, value);
    await run();
    assert.match(said(), words, `${id} "${value}"`);
    assert.equal(page.byId(id).getAttribute('aria-invalid'), 'true');
    page.type(id, before);
  }
  await run();
  assert.equal(said(), '');
  assert.ok(page.document.querySelectorAll('.answer__headline').some(item => item.textContent.trim()), 'the right values give an answer again');
  assert.deepEqual(page.problems, []);
}

if (process.argv[2] in PAGES) {
  try { await check(process.argv[2]); process.exit(0); } catch (error) { process.stderr.write(`${error.stack}\n`, () => process.exit(1)); await new Promise(() => {}); }
}
for (const name of Object.keys(PAGES)) {
  it(`${name} asks for a box it can't use`, () => promisify(execFile)(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), name], { timeout: 60_000 }));
}
