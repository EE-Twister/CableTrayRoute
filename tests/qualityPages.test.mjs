/**
 * The harmonics, inverter, protection check and insulation pages as a person sees them, with no project and in one.
 * Each case opens in a process of its own, because the app's modules keep the page's state.
 * QUALITY_PAGE=emf,ibr runs only the cases whose name starts with one of these.
 */
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import fs from 'node:fs';
import { it } from 'node:test';
import { fileURLToPath } from 'node:url';

const text = element => element.textContent.replace(/\s+/g, ' ').trim();
const tagOf = (page, id) => text(page.byId(id).closest('label,.form-row,.form-field,.field-row,td')?.querySelector('.value-source__text') || page.byId(id).nextElementSibling);

async function open(html, { script = `src/${html.replace('.html', '.js')}`, project = '', fill } = {}) {
  const { openBlankPage } = await import('./helpers/blankPage.mjs');
  let store;
  const page = await openBlankPage({ html, scripts: [script].flat(), project, before: async dataStore => { store = dataStore; await fill?.(dataStore); } });
  const answer = () => ({
    headline: text(page.document.querySelector('.answer__headline')), badge: text(page.document.querySelector('.answer .viz-badge')), all: text(page.document.querySelector('.answer'))
  });
  return Object.assign(page, { store, answer, text: id => text(page.byId(id)), tag: id => tagOf(page, id) });
}

/** The gallery's Project Workflow Core sample, with no saved studies unless `studies` says so. */
async function coreSample(store, { studies = false } = {}) {
  const { migrateSampleProject, sampleProjectToImportPayload } = await import('../analysis/sampleGallery.mjs');
  store.importProject(sampleProjectToImportPayload(migrateSampleProject(JSON.parse(fs.readFileSync(new URL('../samples/project-workflow-core.json', import.meta.url), 'utf8')))));
  if (!studies) store.setStudies({});
}

const cases = {
  async 'emf alone'() {
    const page = await open('emf.html');
    assert.match(page.tag('load-current'), /^Default/, 'nobody typed 100 A');
    assert.equal(page.byId('emf-project').hidden, true, 'no project, no list');
    page.byId('calc-btn').click();
    await page.wait(30);
    // 100 A, phases 1 in apart, 36 in away and 24 in up: 0.589 µT, 0.3% of 200 µT.
    assert.equal(page.answer().headline, 'The field is 0.59 µT at 36 in from the tray, less than 1% of the public limit.');
    assert.match(page.answer().badge, /Passes$/);
    assert.match(page.text('results'), /0\.589 µT/);
    // The answer follows the inputs, and the height counts.
    page.type('load-current', '20000');
    await page.wait(30);
    assert.match(page.tag('load-current'), /^Typed here/);
    assert.match(page.answer().headline, /The field is 118 µT/);
    page.type('meas-distance', '6');
    await page.wait(30);
    assert.match(page.answer().badge, /Above the public limit$/);
    assert.match(page.answer().all, /above the public limit up to [\d.]+ in from the tray edge/);
    page.type('meas-height', '60');
    await page.wait(30);
    assert.match(page.answer().badge, /Passes|Near the limit/);
    assert.deepEqual(page.problems, []);
    // A blank field says so beside itself, not in a window.
    page.type('tray-width', '');
    page.byId('calc-btn').click();
    await page.wait(30);
    assert.match(page.text('main-content'), /Enter a tray width above 0 in\./);
  },
  async 'emf project'() {
    const page = await open('emf.html', {
      project: 'Plant',
      fill: store => {
        store.setTrays([{ tray_id: 'TR-1', inside_width: 24, tray_depth: 4 }]);
        const row = { cable_type: 'Power', conductors: 3, operating_voltage: 480, cable_phases: 3, raceway_ids: ['TR-1'] };
        store.setCables([
          { ...row, tag: 'CBL-1', cable_od: 1.5, est_load: 120 }, { ...row, tag: 'CBL-2', cable_od: 2, est_load: 210, parallel_count: 2 }, { ...row, tag: 'CBL-3', cable_od: 1 }
        ]);
      }
    });
    page.type('emf-project-item', 'tray:TR-1');
    // CBL-1 is one set and CBL-2 two; the highest current and the largest diameter count.
    assert.deepEqual(['tray-width', 'n-cables', 'load-current', 'cable-od'].map(id => Number(page.byId(id).value)), [24, 3, 210, 2]);
    assert.match(page.tag('tray-width'), /^From Raceway Schedule/);
    assert.match(page.tag('n-cables'), /CBL-3 \(no current\)/);
    page.type('emf-project-item', 'tray:TR-1');
    page.byId('calc-btn').click();
    await page.wait(30);
    assert.match(page.answer().badge, /Passes$/);
    assert.deepEqual(page.problems, []);
  },
  async 'capacitorbank alone'() {
    const page = await open('capacitorbank.html');
    assert.match(page.tag('kva-sc-mva'), /^Default/);
    page.byId('cap-bank-form').requestSubmit();
    await page.wait(30);
    // 1000 kW x (0.750 - 0.329) = 421 kvar, so 600. Order = sqrt(10,000 / 600) = 4.08, 0.92 from the 5th.
    assert.equal(page.answer().headline, 'Install 600 kvar. It resonates at harmonic order 4.1, near the 5th.');
    assert.match(page.answer().badge, /Resonance caution$/);
    assert.match(page.answer().all, /0\.92 orders/);
    // sqrt(15,000 / 600) = 5.00: on the 5th.
    page.type('kva-sc-mva', '15');
    page.byId('cap-bank-form').requestSubmit();
    await page.wait(30);
    assert.match(page.answer().badge, /Resonance danger$/);
    // No order ticked is not a pass, and no fault level isn't either.
    page.document.querySelectorAll('.harmonic-cb').forEach(box => { box.checked = false; });
    page.byId('cap-bank-form').requestSubmit();
    await page.wait(30);
    assert.match(page.answer().badge, /Partly checked$/);
    assert.match(page.answer().headline, /no harmonic order was ticked/);
    page.type('kva-sc-mva', '');
    page.byId('cap-bank-form').requestSubmit();
    await page.wait(30);
    assert.match(page.answer().headline, /short-circuit MVA is missing/);
    assert.match(page.answer().badge, /Partly checked$/);
    // More than 2400 kvar has no standard bank.
    page.type('p-kw', '10000');
    page.byId('cap-bank-form').requestSubmit();
    await page.wait(30);
    assert.match(page.answer().badge, /No standard bank fits$/);
    assert.deepEqual(page.problems, []);
  },
  async 'capacitorbank project'() {
    const page = await open('capacitorbank.html', { project: 'Core sample', fill: coreSample });
    // Nothing picked: the running load of the Load List, and no invented fault level.
    const plant = (await import('../src/projectValues.js')).readProjectValues().plant();
    assert.equal(Number(page.byId('p-kw').value), plant.runningKw.value);
    assert.match(page.tag('p-kw'), /^From Load List/);
    assert.equal(page.byId('kva-sc-mva').value, '');
    assert.match(page.tag('kva-sc-mva'), /^Missing/);
    page.byId('cap-bank-form').requestSubmit();
    await page.wait(60);
    assert.match(page.answer().badge, /Partly checked$/);
    assert.equal(page.store.getStudies().capacitorBank.pKw, plant.runningKw.value);
    assert.deepEqual(page.problems, []);
  },
  async 'voltageflicker alone'() {
    const page = await open('voltageflicker.html');
    assert.equal(page.document.querySelector('.project-input-panel'), null, 'nothing to link to');
    page.byId('flicker-form').requestSubmit();
    await page.wait(40);
    // 1000 kW at pf 0.9 on 50 MVA with X/R 10: 1.163%. Ten an hour is 1.67 in ten minutes:
    // 1.163 x (2.4 x 1.667 / 600)^(1/3.2) = 0.243. The old table gave 3.663 and a fail.
    assert.equal(page.answer().headline, 'Flicker is not a problem here. Pst is 0.24, and the limit is 1.');
    assert.match(page.answer().badge, /Passes$/);
    page.type('system-kva', '10000');
    page.byId('flicker-form').requestSubmit();
    await page.wait(40);
    // 5.814%: 1.215. Allowed at that rate: 5.814 / 1.215 = 4.785%, or 823 kW.
    assert.match(page.answer().badge, /Fails$/);
    assert.match(page.answer().all, /a step of 823 kW or less/);
    // What is wrong is said beside the field, also in a row.
    page.document.querySelector('.load-kw').value = '0';
    page.byId('flicker-form').requestSubmit();
    await page.wait(40);
    assert.match(page.text('load-steps-list'), /Enter a step above 0 kW\./);
    assert.deepEqual(page.problems, []);
  },
};

const [, , only] = process.argv;
if (only && cases[only]) {
  cases[only]().then(() => process.exit(0), error => { process.stderr.write(`${error.stack}\n`); process.exit(1); });
} else {
  const wanted = (process.env.QUALITY_PAGE || '').split(',').filter(Boolean);
  for (const name of Object.keys(cases).filter(item => !wanted.length || wanted.some(start => item.startsWith(start)))) {
    it(name, () => new Promise((resolve, reject) => {
      let output = '';
      const child = fork(fileURLToPath(import.meta.url), [name], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
      child.stderr.on('data', chunk => { output += chunk; });
      child.on('exit', code => (code === 0 ? resolve() : reject(new Error(`${name}: ${output}`))));
    }));
  }
}
