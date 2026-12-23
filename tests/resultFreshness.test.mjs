/**
 * No calculator page may show a verdict for other inputs than the ones above it.
 *
 * Each case opens the real page in a small DOM, runs it, changes one input and looks at what a
 * person would see: a new result (live pages), or no result and "Inputs changed. Run again."
 * EMF kept "PASS, 0.3%" for 100 A while the box said 20,000 A.
 *
 * Every page runs in its own process, because its modules keep their state.
 */
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { RESULT_SCOPE_PAGES, getResultScopes } from '../src/components/resultFreshnessRegistry.js';
import { STUDY_ROUTE_METADATA } from '../src/components/studyLifecycleMetadata.js';

const self = fileURLToPath(import.meta.url);
const OUTDATED = 'Inputs changed. Run again.';

// Pages that calculate again on every change: [page, script, button, result, input, new value, first fill].
const LIVE = [
  ['emf.html', 'src/pages/emf.js', 'calc-btn', 'results', 'load-current', '20000'],
  ['structuralcombinations.html', 'src/pages/structuralcombinations.js', 'calc-btn', 'results', 'wind-speed', '180', { 'wind-speed': '115', sds: '0.5', sd1: '0.2' }],
  ['windload.html', 'src/pages/windload.js', 'calc-btn', 'results', 'wind-speed', '180', { 'wind-speed': '115' }],
  ['seismicBracing.html', 'src/pages/seismicBracing.js', 'calcBtn', 'results', 'sds', '1.2', { sds: '0.5', sd1: '0.2' }],
  ['supportspan.html', 'src/pages/supportspan.js', 'calcBtn', 'results', 'cableWeightPerFt', '180', { cableWeightPerFt: '30' }],
  ['cableFaultBracing.html', 'src/pages/cableFaultBracing.js', 'calcBtn', 'results', 'faultCurrent', '80', { faultCurrent: '25', xrRatio: '10', spacing: '50' }],
  ['intlCableSize.html', 'src/pages/intlCableSize.js', 'calcBtn', 'results', 'loadAmps', '300', { loadAmps: '60' }],
  ['productconfig.html', 'src/pages/productconfig.js', 'configure-btn', 'results-section', 'span', '20', { 'cable-weight': '20', 'cable-csa': '10' }],
  ['autosize.html', 'src/pages/autosize.js', '#feeder-form [type="submit"]', 'feeder-results', 'feeder-amps', '300', { 'feeder-amps': '60' }],
  ['autosize.html', 'src/pages/autosize.js', '#motor-form [type="submit"]', 'motor-results', 'motor-hp', '50', { '[data-tab="motor"]': 'click', 'motor-hp': '25' }],
  ['autosize.html', 'src/pages/autosize.js', '#xfmr-form [type="submit"]', 'xfmr-results', 'xfmr-kva', '300', { '[data-tab="xfmr"]': 'click', 'xfmr-kva': '100' }],
];

// Pages that hide the old result until the next run. The studies that need a drawn network (Load
// Flow, Short Circuit, Arc Flash and the like) use the same code; their ids are checked below.
const HELD = [
  ['battery.html', 'src/pages/battery.js', '#battery-form [type="submit"]', 'results', 'ambient-temp-c', '5'],
  ['capacitorbank.html', 'src/pages/capacitorbank.js', '#cap-bank-form [type="submit"]', 'results', 'voltage-kv', '4.16'],
  ['dcshortcircuit.html', 'src/pages/dcshortcircuit.js', '#dc-sc-form [type="submit"]', 'results', 'cell-count', '10'],
  ['derinterconnect.html', 'src/pages/derinterconnect.js', 'run-study-btn', 'study-results', 'ai-trip-time', '3'],
  ['differentialprotection.html', 'differentialprotection.js', 'run-btn', 'results', 'zone-type', 'generator'],
  ['dissimilarmetals.html', 'src/pages/dissimilarmetals.js', '#dissimilar-metals-form [type="submit"]', 'results', 'anode-area', '80'],
  ['frequencyscan.html', 'src/pages/frequencyscan.js', '#freq-scan-form [type="submit"]', 'results', 'sc-mva', '50'],
  ['generatorsizing.html', 'src/pages/generatorsizing.js', '#gen-sizing-form [type="submit"]', 'results', 'altitude-ft', '9000', { '.load-kw': '100' }],
  ['insulationcoordination.html', 'src/pages/insulationcoordination.js', '#inscoord-form [type="submit"]', 'results', 'altitude-m', '3000'],
  ['sagtension.html', 'sagtension.js', 'run-btn', 'results', 'temp-max', '90'],
  ['lightningprotection.html', 'lightningprotection.js', 'run-btn', 'results', 'height', '26'],
  ['optimalpowerflow.html', 'optimalpowerflow.js', 'run-btn', 'results', 'demand-mw', '90'],
  ['substationlayout.html', 'substationlayout.js', 'run-btn', 'results', null, null, { '.e-kv': '138' }],
  ['voltagestability.html', 'voltagestability.js', 'run-btn', 'results', 'lambda-max', '3'],
  ['lighting.html', 'src/pages/lighting.js', 'calculate-btn', 'results', 'room-length', '80'],
  ['busdust.html', 'busdust.js', 'calculate-btn', 'results', 'current-a', '2000'],
  ['bessHazard.html', 'src/pages/bessHazard.js', 'calculate-btn', 'results', 'rated-kwh', '900'],
  ['sustainability.html', 'src/pages/sustainability.js', 'calculate-btn', 'results', 'project-life', '10'],
  ['transientstability.html', 'src/pages/transientstability.js', 'calc-btn', 'results', 't-clear', '0.8'],
  ['ibr.html', 'src/pages/ibr.js', 'pv-run-btn', 'pv-results', 'pv-temp', '50'],
  ['hazareaclassification.html', 'src/pages/hazareaclassification.js', 'run-study-btn', 'area-results', 'haz-layout-width', '90', { 'haz-example-btn': 'click' }],
];

async function inPage([html, script, button, result, input, value, fill], live) {
  const { openPage } = await import('./helpers/calculatorPage.mjs');
  const page = await openPage(html, script, { registry: !live });
  const run = () => page.click(button.includes(' ') ? page.document.querySelector(button) : button);
  const find = name => page.document.querySelector(/^[.[]/.test(name) ? name : `#${name}`);
  for (const [name, text] of Object.entries(fill || {})) {
    if (text === 'click') await page.click(find(name)); else await page.set(find(name), text);
  }
  assert.deepEqual(page.notes(), [], 'nothing is outdated before the first run');
  await run();
  const first = page.shown(result);
  assert.ok(first, 'the run draws a result');
  assert.deepEqual(page.notes(), []);

  const target = input ? find(input) : page.document.querySelector('main').querySelector('input[type="number"]');
  const before = target.value;
  await page.set(target, value ?? (target.tagName === 'SELECT' ? target.options.find(option => !option.selected).value : String(Number(before) + 1)));

  if (live) {
    const second = page.shown(result);
    assert.ok(second && second !== first, `a new result for the new input, got ${second.slice(0, 80)}`);
    assert.deepEqual(page.notes(), []);
    if (target.type === 'number' && !html.startsWith('autosize')) {
      await page.set(target, '');
      assert.equal(page.shown(result), '', 'no result while the input is empty');
      assert.ok(page.notes()[0]?.startsWith(OUTDATED), JSON.stringify(page.notes()));
      assert.equal(page.document.querySelectorAll('.component-modal').length, 0, 'typing never opens a dialog');
    }
    await page.set(target, before);
    assert.equal(page.shown(result), first, 'the first input gives the first result again');
    assert.deepEqual(page.notes(), []);
    return;
  }
  assert.equal(page.shown(result), '', 'the old result is hidden');
  assert.ok(page.notes()[0]?.startsWith(OUTDATED), JSON.stringify(page.notes()));
  await page.set(target, before);
  await run();
  assert.ok(page.shown(result), 'the next run shows its result');
  assert.deepEqual(page.notes(), []);
}

/** The rest of the behaviour, on pages where it shows. */
const EXTRA = {
  async emfProfile() {
    const { openPage } = await import('./helpers/calculatorPage.mjs');
    const page = await openPage('emf.html', 'src/pages/emf.js');
    await page.click('calc-btn');
    // 12 in tray, one cable set: 100 A gives 0.589 uT, and 20,000 A gives 200 times that, 117.8 uT.
    assert.match(page.shown('results'), /0\.589 µT/);
    const curve = () => page.document.querySelector('#emf-profile .ck-line').getAttribute('d');
    const first = curve();
    await page.set('load-current', '20000');
    assert.match(page.shown('results'), /117\.\d+ µT/);
    assert.notEqual(curve(), first, 'the profile follows the inputs too');
    await page.set('load-current', '0');
    assert.equal(page.shown('results'), '');
    assert.equal(page.notes().length, 1);
    assert.match(page.notes()[0], /Enter a load current above 0 A/);
  },
  async schedules() {
    const { openPage } = await import('./helpers/calculatorPage.mjs');
    const store = await import('../dataStore.mjs');
    const page = await openPage('structuralcombinations.html', 'src/pages/structuralcombinations.js');
    store.setTrays([{ tray_id: 'TR-1', inside_width: 12, tray_depth: 4 }]);
    page.byId('mode-schedule').checked = true;
    await page.set('mode-schedule', true);
    for (const [id, value] of [['wind-speed', '115'], ['sds', '0.5'], ['sd1', '0.2']]) await page.set(id, value);
    await page.click('schedule-btn');
    const first = page.shown('schedule-results');
    assert.match(first, /TR-1/);
    await page.set('wind-speed', '180');
    assert.notEqual(page.shown('schedule-results'), first);
    await page.set('wind-speed', '');
    assert.equal(page.shown('schedule-results'), '', 'a blank wind speed is not zero wind');
    assert.match(page.notes()[0], /Enter the basic wind speed/);
  },
  async exportsAndRows() {
    const { openPage } = await import('./helpers/calculatorPage.mjs');
    const page = await openPage('conduitbend.html', 'src/pages/conduitbend.js', { registry: true });
    const height = page.document.querySelector('.bend-dim');
    await page.set(height, '6');
    await page.click('run-btn');
    const first = page.shown('results');
    assert.match(first, /8\.48/);
    assert.equal(page.byId('export-btn').disabled, false);
    await page.set(height, '10');
    assert.match(page.shown('results'), /14\.1/, 'the list follows the drawing');
    await page.set(height, '');
    assert.equal(page.shown('results'), '');
    assert.match(page.notes()[0], /Enter the offset height/);
    assert.equal(page.byId('export-btn').disabled, true, 'the CSV of the old list is blocked');
    await page.set(height, '6');
    assert.equal(page.byId('export-btn').disabled, false);
    // Adding a row is a change without an input event, and the new run has no height yet.
    await page.click('add-run-btn');
    assert.equal(page.shown('results'), '');
  },
  async hazardousArea() {
    const { openPage } = await import('./helpers/calculatorPage.mjs');
    const page = await openPage('hazareaclassification.html', 'src/pages/hazareaclassification.js', { registry: true });
    await page.click('haz-example-btn');
    await page.click('run-study-btn');
    // The example has no certificate number, so its one status is "To check", in both tables.
    assert.match(page.shown('area-results'), /To check/);
    assert.match(page.shown('equipment-results'), /Suitable, see the note.*To check/s);
    // The review's case: the junction box turns into a type that zone 1 doesn't allow.
    const protection = page.document.querySelector('.equip-protection');
    const first = protection.value;
    await page.set(protection, 'nA');
    assert.equal(page.shown('area-results') + page.shown('equipment-results'), '');
    await page.click('run-study-btn');
    assert.match(page.shown('equipment-results'), /Junction Box may not stand in Pump Room.*Here, not allowed/s);
    assert.match(page.shown('area-results'), /Fail/);
    assert.deepEqual(page.notes(), []);
    await page.set(protection, first);
    // A run without an area is refused. It draws no result, and the old one stays hidden.
    page.document.querySelector('.area-remove-btn').click();
    await page.click('run-study-btn');
    assert.match(page.shown('warnings-panel'), /Not checked.*Add a classified area first/s);
    assert.equal(page.shown('area-results') + page.shown('equipment-results'), '');
  },
  async harmonicDemand() {
    const { openPage, settle } = await import('./helpers/calculatorPage.mjs');
    const page = await openPage('harmonics.html', null, { registry: true });
    await page.set('harmonic-max-demand', '100');
    assert.deepEqual(page.notes(), [], 'there is no result yet');
    page.byId('harmonic-network-summary').innerHTML = '<p>Current TDD: 4.00 %</p>';
    await settle();
    await page.set('harmonic-max-demand', '10');
    assert.equal(page.shown('harmonic-network-summary'), '', 'the TDD of 100 A is hidden');
    assert.equal(page.notes().length, 1);
  },
  async slowRunAndReset() {
    const { openPage, settle } = await import('./helpers/calculatorPage.mjs');
    const page = await openPage('derinterconnect.html', 'src/pages/derinterconnect.js', { registry: true });
    await page.click('run-study-btn');
    assert.match(page.shown('der-answer'), /pass/);
    await page.set('der-label', 'Roof PV');
    assert.match(page.shown('der-answer'), /pass/, 'a label changes no result');
    await page.set('ai-trip-time', '3');
    assert.equal(page.shown('study-results'), '');
    // A result drawn now belongs to the inputs from before this edit.
    page.byId('der-answer').textContent = 'late';
    await settle();
    assert.equal(page.shown('study-results'), '');
    await page.click('run-study-btn');
    assert.match(page.shown('summary-tbody'), /3\.00 s/);
    await page.click('reset-form-btn');
    assert.equal(page.shown('study-results'), '');
    assert.deepEqual(page.notes(), [], 'a cleared page needs no warning');
  },
  async directBurial() {
    const { openPage } = await import('./helpers/calculatorPage.mjs');
    const page = await openPage('directburial.html', 'src/directBurial.js');
    await page.set('db-current', '500');
    assert.match(page.shown('db-result'), /Press Calculate/, 'nothing is calculated before the first run');
    await page.click('db-run-btn');
    const first = page.shown('db-result');
    assert.match(first, /The cheapest that work/);
    assert.equal(page.byId('db-export-btn').disabled, false, 'a fresh result can be exported');
    await page.set('db-current', '0');
    assert.match(page.shown('db-result'), /^No result until/, 'no recommendation for an earlier current');
    await page.set('db-current', '500');
    assert.equal(page.shown('db-result'), first);
    assert.equal(page.byId('db-export-btn').disabled, false);
  },
};

if (process.send) {
  const { index, live, extra } = JSON.parse(process.argv[2]);
  try {
    if (extra) await EXTRA[extra]();
    else await inPage((live ? LIVE : HELD)[index], live);
    process.send('ok', () => process.exit(0));
  } catch (error) {
    process.send(error.stack || String(error), () => process.exit(1));
  }
} else {
  const failures = [];
  const child = (label, options) => new Promise(resolve => {
    const run = fork(self, [JSON.stringify(options)], { silent: true });
    let answer = 'no answer';
    run.on('message', message => { answer = message; });
    let output = '';
    run.stderr.on('data', data => { output += data; });
    run.on('exit', () => {
      if (answer !== 'ok') failures.push(`${label}: ${answer}\n${answer === 'no answer' ? output : ''}`);
      else console.log(`  ✓ ${label}`);
      resolve();
    });
  });
  const queue = [
    ...LIVE.map((item, index) => [`${item[0]} #${item[3]} calculates again`, { index, live: true }]),
    ...HELD.map((item, index) => [`${item[0]} hides its old result`, { index, live: false }]),
    ...Object.keys(EXTRA).map(extra => [extra, { extra }]),
  ];
  await Promise.all([0, 1, 2].map(async () => { while (queue.length) await child(...queue.shift()); }));

  // Every id in the registry is on its page.
  for (const href of RESULT_SCOPE_PAGES) {
    const html = fs.readFileSync(new URL(`../${href}`, import.meta.url), 'utf8');
    for (const scope of getResultScopes(href)) {
      const ids = ['regions', 'companions', 'run', 'ignore', 'changedBy', 'exports'].flatMap(key => scope[key] || []);
      if (scope.inputs) ids.push(scope.inputs.slice(1));
      ids.forEach(id => { if (!html.includes(`id="${id}"`)) failures.push(`${href} has no #${id}`); });
      if (!scope.run && !/type="submit"/.test(html)) failures.push(`${href} has no control that runs it`);
    }
  }

  // A new study page has to choose: be in the registry, calculate live, or mark its old result itself.
  const OWN = {
    'demandschedule.html': 'clears its result on every change',
    'equipmentevaluation.html': 'has filters, and a form for one item that answers as you type',
    'groundgrid.html': 'clears its result on every change',
    'cathodicprotection.html': 'marks its result and offers to calculate again',
    'heattracesizing.html': 'draws a live preview',
    'iec60287.html': 'marks its result as outdated',
    'tcc.html': 'draws the curves live',
    'voltagedropstudy.html': 'its typed table is worked out at once, and the project study has no inputs of its own',
  };
  const covered = new Set([...RESULT_SCOPE_PAGES, ...LIVE.map(item => item[0]), 'directburial.html', ...Object.keys(OWN)]);
  const missing = STUDY_ROUTE_METADATA.map(route => route.href).filter(href => !covered.has(href));
  if (missing.length) failures.push(`Not covered: ${missing.join(', ')}`);

  assert.equal(failures.length, 0, `\n${failures.join('\n')}`);
  console.log('Result freshness: all assertions passed');
}
