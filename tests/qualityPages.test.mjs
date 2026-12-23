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

/** The app's own Short Circuit run, saved as its page saves it. */
async function runShortCircuit(store) {
  const { runShortCircuit: run } = await import('../analysis/shortCircuit.mjs');
  const context = store.captureStudyRunContext('shortCircuit', { inputs: {}, options: {} });
  store.saveStudyResult('shortCircuit', run(), context);
}

/** Makes the drive or motor nearest the end of the drawing a harmonic source. */
async function giveSpectrum(store) {
  const oneLine = store.getOneLine();
  const [load] = oneLine.sheets.flatMap(sheet => sheet.components).filter(comp => /motor|load|vfd/i.test(`${comp.type} ${comp.subtype}`));
  Object.assign(load, { harmonicSource: true, harmonics: '5:35, 7:25, 11:12, 13:8' });
  store.setOneLine(oneLine);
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
    // 1000 kW at pf 0.9 on 50 MVA with X/R 10: 1.163%. Ten an hour is 1.67 in ten minutes, and at
    // least a start and its return count: 1.163 x (2.4 x 2 / 600)^(1/3.2) = 0.257. The old table gave 3.663 and a fail.
    assert.equal(page.answer().headline, 'Flicker is not a problem here. Pst is 0.26, and the limit is 1.');
    assert.match(page.answer().badge, /Passes$/);
    page.type('system-kva', '10000');
    page.byId('flicker-form').requestSubmit();
    await page.wait(40);
    // 5.814%: 1.286. Allowed at that rate: 5.814 / 1.286 = 4.522%, or 778 kW.
    assert.match(page.answer().badge, /Fails$/);
    assert.match(page.answer().all, /a step of 778 kW or less/);
    // What is wrong is said beside the field, also in a row.
    page.document.querySelector('.load-kw').value = '0';
    page.byId('flicker-form').requestSubmit();
    await page.wait(40);
    assert.match(page.text('load-steps-list'), /Enter a step above 0 kW\./);
    assert.deepEqual(page.problems, []);
  },
  async 'frequencyscan alone'() {
    const page = await open('frequencyscan.html');
    assert.match(page.tag('sc-mva'), /^Default/);
    const run = async () => { page.byId('freq-scan-form').requestSubmit(); await page.wait(60); };
    await run();
    // sqrt(50,000 / 600) = 9.13; the resistance and the 0.01 grid make it 9.15. The 7th is 2.15 away, the 11th 1.85.
    assert.equal(page.answer().headline, 'The resonance at order 9.2 is clear of 7 and 11.');
    // With the 9th present the same bank is dangerous.
    page.type('present-orders', '3, 5, 7, 9');
    await run();
    assert.match(page.answer().badge, /Resonance danger$/);
    page.type('present-orders', '');
    await run();
    assert.match(page.answer().badge, /Not checked$/);
    page.type('present-orders', '5, x');
    await run();
    assert.match(page.text('main-content'), /Enter whole orders from 2 to 50/);
    page.type('present-orders', '5');
    page.document.querySelector('#cap-banks-list .remove-row-btn').click();
    await run();
    assert.match(page.answer().headline, /^Nothing can resonate here/);
    assert.deepEqual(page.problems, []);
  },
  async 'harmonics alone'() {
    const page = await open('harmonics.html');
    await page.wait(200);
    assert.match(page.answer().headline, /The network was not checked/);
    page.byId('qh-run').click();
    await page.wait(40);
    // 0.48 kV, 20 MVA: Z1 = 0.23/20 = 0.01152 ohm. Order 5 at 35% of 300 A = 105 A through 5 x 0.01146 = 0.0573 ohm: 6.02 V
    // of 277 V = 2.17%. Orders 5, 7, 11, 13 give 2.17, 2.17, 1.64, 1.29: root of the sum of squares 3.71%.
    const quick = () => text(page.document.querySelector('#qh-answer .answer__headline'));
    assert.equal(quick(), 'This load distorts the voltage by 3.71%. The limit is 8%.');
    page.type('qh-amps', '900');
    await page.wait(40);
    assert.match(quick(), /by 11\.\d+%, above the limit of 8%/);
    page.type('qh-preset', 'eighteen_pulse_drive');
    await page.wait(40);
    assert.equal(page.byId('qh-spectrum').value, '17:8, 19:7, 35:3, 37:3');
    assert.equal((await import('../src/unsavedStudies.mjs')).copyUnsavedStudies()?.harmonicScan, undefined, 'the quick check saves nothing');
    page.byId('fs-run-btn').click();
    await page.wait(60);
    assert.match(text(page.document.querySelector('#fs-answer .viz-badge')), /Resonance danger$/);
    assert.deepEqual(page.problems, []);
  },
  async 'harmonics project'() {
    const page = await open('harmonics.html', {
      project: 'Core sample',
      fill: async store => {
        await coreSample(store);
        await giveSpectrum(store);
        await runShortCircuit(store);
      }
    });
    await page.wait(400);
    // The answer, the bars and the table say the same.
    const network = page.store.getStudies().harmonicNetwork;
    assert.equal(network.faultLevel.source, 'Short Circuit');
    assert.equal(page.answer().headline, 'Voltage distortion is within the limit at the supply and at all 9 buses.');
    assert.match(page.answer().badge, /Partly checked$/, 'the demand current is missing');
    assert.match(page.answer().all, /The supply is 20 MVA from Short Circuit/);
    assert.match(page.text('harmonics-chart'), /worst first PMP-101 terminals 0\.69 %/);
    assert.match(page.text('harmonic-spectrum-chart'), /One order 5%/);
    assert.equal(page.store.getStudyAssessments().harmonicNetwork.freshness, 'current');
    assert.deepEqual(page.problems, []);
  },
  async 'harmonics takes the fault level typed at the supply'() {
    const page = await open('harmonics.html', { project: 'Core sample', fill: async store => { await coreSample(store); await giveSpectrum(store); } });
    await page.wait(400);
    // No Short Circuit is saved. UTILITY-1 has 20 MVA and X/R 10, and feeds the switchboard through a fuse alone.
    const network = page.store.getStudies().harmonicNetwork;
    assert.deepEqual(network.faultLevel, { mva: 20, xrRatio: 10, xrAssumed: false, source: 'UTILITY-1 on the One-Line' });
    assert.match(page.answer().all, /The supply is 20 MVA from UTILITY-1 on the One-Line/);
    assert.match(page.text('harmonics-chart'), /worst first PMP-101 terminals 0\.69 %/, 'the same as with Short Circuit');
    // A cable between the source and the bus lowers the fault level there, so the typed one doesn't count.
    const { drawnSupplyAt } = await import('../analysis/drawnSupply.mjs');
    const source = { id: 'U', type: 'source', subtype: 'utility_source', thevenin_mva: 20, baseKV: 0.48 };
    const bus = { id: 'B', type: 'bus', baseKV: 0.48 };
    assert.equal(drawnSupplyAt([{ ...source, connections: [{ target: 'B' }] }, bus], 'B').mva, 20);
    assert.equal(drawnSupplyAt([{ ...source, connections: [{ target: 'B', cable: { tag: 'C-1' } }] }, bus], 'B'), null);
    assert.equal(drawnSupplyAt([{ ...source, connections: [{ target: 'T' }] }, { id: 'T', type: 'transformer', subtype: 'two_winding', connections: [{ target: 'B' }] }, bus], 'B'), null);
    assert.deepEqual(page.problems, []);
  },
  async 'dcshortcircuit alone'() {
    const page = await open('dcshortcircuit.html');
    const run = async () => { page.byId('dc-sc-form').requestSubmit(); await page.wait(60); };
    assert.equal(page.byId('dc-cable').hidden, true, 'no project, no cables');
    await run();
    // 48 V over 10 + 2 x 5 + 1 = 21 mohm is 2286 A.
    assert.equal(page.answer().headline, 'A short circuit gives 2,286 A. No device was entered to compare it with.');
    // The answer's button brings the row, and its blank rating reads as not checked.
    [...page.document.querySelectorAll('.answer button')].find(button => /Add the fuse/.test(button.textContent)).click();
    const cell = name => page.document.querySelector(`#device-table-body ${name}`);
    cell('.dev-tag').value = 'F1';
    cell('.dev-interrupt').value = '20000';
    await run();
    assert.match(page.answer().headline, /F1 was not fully checked/);
    assert.match(page.answer().badge, /Not checked$/);
    // 125 V on a 250 V system fails for the voltage alone. Cells x 2.0 V: 125 cells make 250 V.
    cell('.dev-vrating').value = '125';
    page.type('cell-count', '125');
    assert.equal(page.byId('battery-voltage').value, '250');
    await run();
    assert.match(page.answer().headline, /F1 can’t interrupt it safely/);
    assert.match(page.answer().all, /System voltage 250 V F1 rated for 125 V/);
    assert.doesNotMatch(page.text('results'), /Interrupt rating 20000 A is insufficient/);
    cell('.dev-vrating').value = '250';
    await run();
    assert.match(page.answer().badge, /Passes$/);
    page.type('battery-resistance', '');
    await run();
    assert.match(page.text('dc-sc-form'), /Enter the resistance of one string/);
    page.type('battery-resistance', '10');
    // A blank resistance was counted as 0: 250 V over 11 mohm gives 22,727 A in place of 250 / 21 mohm = 11,905 A.
    const before = page.answer().headline;
    assert.match(before, /11,905 A/);
    page.type('cable-resistance', '');
    assert.match(page.text('dc-sketch'), /\? A/, 'the drawing gives no current either');
    page.type('bus-resistance', '');
    page.type('cell-count', '2.5');
    assert.equal(page.byId('battery-voltage').value, '250', 'half a cell sets no voltage');
    await run();
    assert.match(page.text('dc-sc-form'), /With no cable, enter 0/);
    assert.match(page.text('dc-sc-form'), /Enter the resistance of the bus/);
    assert.match(page.text('dc-sc-form'), /Enter a whole number of cells/);
    assert.equal(page.answer().headline, before, 'no new result');
    page.type('cable-resistance', '0');
    page.type('bus-resistance', '1');
    page.type('cell-count', '');
    await run();
    assert.match(page.answer().headline, /22,727 A/);
    assert.deepEqual(page.problems, []);
  },
  async 'dcshortcircuit project'() {
    const { runDcShortCircuitStudy } = await import('../analysis/dcShortCircuit.mjs');
    const inputs = { chemistry: 'nickel-cadmium', cellCount: 92, batteryVoltageV: 110.4, batteryInternalResistanceOhm: 0.03, cableResistanceOhm: 0.005, parallelStrings: 1, devices: [{ tag: 'F9', type: 'fuse', ratedCurrentA: 100 }] };
    const page = await open('dcshortcircuit.html', {
      project: 'Plant',
      fill: store => {
        store.setCables([{ tag: 'DC-1', conductor_size: '4/0 AWG', conductor_material: 'Copper', length: 100 }, { tag: 'DC-2', length: 40 }]);
        store.saveStudyResult('dcShortCircuit', { inputs, result: runDcShortCircuitStudy(inputs) }, store.captureStudyRunContext('dcShortCircuit', { inputs, options: inputs }));
      }
    });
    // What was calculated is what the form shows, and a device without an interrupting rating is still there.
    assert.deepEqual([page.byId('chemistry').value, page.byId('cell-count').value, page.byId('battery-voltage').value], ['nickel-cadmium', '92', '110.4']);
    assert.match(page.text('results'), /F9.*Not checked/);
    // #4/0 copper at 20 °C is 0.164 mohm per metre: 30.48 m is 4.999 mohm.
    const pick = tag => page.type('dc-cable-item', [...page.byId('dc-cable-item').options].find(option => option.textContent.includes(tag)).value);
    pick('DC-1');
    assert.equal(page.byId('cable-resistance').value, '4.999');
    assert.match(page.tag('cable-resistance'), /^From Cable Schedule/);
    pick('DC-2');
    assert.equal(page.byId('cable-resistance').value, '');
    assert.match(page.tag('cable-resistance'), /^Missing/);
    assert.deepEqual(page.problems, []);
  },
  async 'dcshortcircuit battery'() {
    const { batteryFields, chemistryKey } = await import('../src/quality/dcProject.mjs');
    const { studyValue } = await import('../analysis/valueRecord.mjs');
    const own = value => studyValue(value, '', 'Battery Sizing');
    const filled = batteryFields({ battery: () => ({ chemistry: own('lead-acid-flooded'), cellsInSeries: own(240), parallelStrings: own(3) }) });
    // 240 cells x 2.0 V = 480 V. The resistance of the new bank is not the page's 10 mohm.
    assert.deepEqual([filled.chemistry.value, filled['cell-count'].value, filled['parallel-strings'].value, filled['battery-voltage'].value], ['lead-acid', 240, 3, 480]);
    assert.equal(filled['battery-resistance'].whenMissing, 'blank');
    const { CHEMISTRY } = await import('../analysis/batterySizing.mjs');
    Object.keys(CHEMISTRY).forEach(key => assert.ok(chemistryKey(key), `${key} has no entry on the DC page`));
  },
  async 'differentialprotection alone'() {
    const page = await open('differentialprotection.html', { script: 'src/differentialProtection.js' });
    const run = async () => { page.byId('diff-form').requestSubmit(); await page.wait(60); };
    const wanted = { load: /does not trip for load current, as it should/, outside: /does not trip for an outside fault, as it should/, inrush: /does not trip for transformer inrush, as it should/, inside: /trips for an inside fault, as it should/ };
    for (const [test, headline] of Object.entries(wanted)) {
      page.type('test-case', test);
      await run();
      assert.match(page.answer().headline, headline);
      assert.match(page.answer().badge, /Correct$/, test);
    }
    // An inside fault that the harmonics hold back is not a green tick.
    page.type('second-harm-pct', '30');
    await run();
    assert.match(page.answer().badge, /Wrong result$/);
    assert.match(page.answer().headline, /does not trip for an inside fault\. It should trip/);
    page.type('second-harm-pct', '0');
    // (13.8 / 0.48) x (100 / 3000) = 0.958. The page says so before the run.
    page.type('voltage2-kv', '0.48');
    page.type('ct1-ratio', '100');
    page.type('ct2-ratio', '3000');
    assert.match(page.text('nominal-tap'), /The tap that fits is 0\.958\. Yours is 4\.4% off/);
    page.byId('use-tap').click();
    assert.equal(page.byId('tap-setting').value, '0.958');
    page.type('voltage2-kv', '');
    assert.equal(page.byId('diff-chart').hidden, true);
    await run();
    assert.match(page.text('diff-form'), /Enter the voltage of this side in kV/);
    // A bus has one voltage, so it needs none.
    page.type('zone-type', '87B');
    assert.equal(page.byId('voltage-rows').hidden, true);
    await run();
    assert.match(page.text('results'), /Bus Differential/);
    assert.deepEqual(page.problems, []);
  },
  async 'differentialprotection project'() {
    const { runDifferentialStudy } = await import('../analysis/differentialProtection.mjs');
    const old = runDifferentialStudy({ zoneType: '87T', ct1Ratio: 600, ct2Ratio: 100, tapSetting: 6, slope1: 0.275, slope2: 0.65, minPickupPu: 0.2, breakpointPu: 3, iaA: 500, ibA: -490 });
    delete old.correct;
    delete old.inputs.testCase;
    const page = await open('differentialprotection.html', {
      script: 'src/differentialProtection.js', project: 'Core sample',
      fill: async store => { await coreSample(store); await runShortCircuit(store); store.saveStudyResult('differentialProtection', old, store.captureStudyRunContext('differentialProtection', { inputs: old.inputs, options: old.inputs })); }
    });
    // An older study has no case and no voltages. Neither is made up.
    assert.match(page.answer().badge, /Case not chosen$/);
    assert.deepEqual([page.byId('test-case').value, page.byId('voltage1-kv').value, page.byId('slope1').value], ['', '', '27.5']);
    page.type('test-case', 'load');
    page.type('diff-project-item', 'comp-xfmr-101');
    // XFMR-101 is 75 kVA, 480 to 208 V: 75,000 / (1.732 x 480) = 90.2 A and 75,000 / (1.732 x 208) = 208.2 A.
    assert.deepEqual(['voltage1-kv', 'voltage2-kv', 'ia-amps', 'ib-amps', 'ct1-ratio'].map(id => page.byId(id).value), ['0.48', '0.208', '90.21', '-208.2', '']);
    assert.match(page.tag('ct1-ratio'), /^Missing/);
    page.type('test-case', 'inside');
    assert.match(page.tag('ia-amps'), /^From Short Circuit/);
    assert.equal(page.byId('ib-amps').value, '0');
    page.type('test-case', 'outside');
    // The same power on both sides: 208 / 480 of the low-side current.
    assert.ok(Math.abs(Number(page.byId('ia-amps').value) / -Number(page.byId('ib-amps').value) - 208 / 480) < 0.001);
    page.type('ct1-ratio', '150');
    page.type('ct2-ratio', '300');
    page.byId('use-tap').click();
    page.byId('diff-form').requestSubmit();
    await page.wait(60);
    assert.match(page.answer().headline, /at XFMR-101, as it should/);
    assert.deepEqual(page.store.getStudyProvenance().differentialProtection.dependencies.map(entry => entry.studyKey), ['shortCircuit']);
    assert.equal(page.store.getStudyAssessments().differentialProtection.freshness, 'current');
    assert.deepEqual(page.problems, []);
  },
  async 'derinterconnect alone'() {
    const page = await open('derinterconnect.html');
    const run = async () => { page.byId('der-study-form').requestSubmit(); await page.wait(60); };
    await run();
    assert.match(page.answer().headline, /^Screening: all 6 checks pass/);
    assert.match(page.answer().all, /The utility decides/);
    // 100 MVA at 12.47 kV is 4.63 kA. 1 MVA with the same X/R moves the voltage a hundred times as far, out of Range A.
    assert.match(page.text('source-check'), /^100 MVA at 12\.5 kV is 4\.63 kA\./);
    page.type('sc-mva', '1');
    assert.match(page.text('source-check'), /The existing fault current below is 4\.63 kA/);
    await run();
    assert.match(page.answer().headline, /^Screening: 1 of 6 checks fails\. Voltage at the connection: 1\.0981 pu/);
    assert.match(page.text('summary-tbody'), /^Voltage at the connection ✕Fail/);
    page.type('sc-mva', '100');
    // One order above its limit fails the harmonic check, also when the total passes.
    page.document.querySelector('.harm-input[data-order="11"]').value = '2.4';
    page.type('der-kvar', '0');
    await run();
    assert.match(page.answer().headline, /Harmonic current: 2\.4% \(11th harmonic\), and the limit is 2%/);
    page.type('line-r', '0.01');
    page.type('line-x', '0.05');
    assert.match(page.text('source-check'), /stands for 19\.6 MVA, not 100 MVA/);
    page.type('device-int-ka', '');
    await run();
    assert.match(page.text('der-study-form'), /Enter the interrupting rating, above 0 kA/);
    page.byId('import-ibr-btn').click();
    assert.match(page.text('ibr-changes'), /There is no inverter study in this project/);
    assert.deepEqual(page.problems, []);
  },
  async 'derinterconnect project'() {
    const page = await open('derinterconnect.html', {
      project: 'Core sample',
      fill: async store => {
        await coreSample(store);
        await runShortCircuit(store);
        const inputs = { sRated_kVA: 750, vLL_kV: 0.48, vBus_pu: 0.2, limitFactor: 1.2, rideThrough: true };
        store.saveStudyResult('ibr', { faultInputs: inputs, faultResult: { Ifault_A: 1 } }, store.captureStudyRunContext('ibr', { inputs, options: { activeTab: 'fault' } }));
      }
    });
    const place = [...page.byId('der-project-item').options].find(option => /SWBD-101/.test(option.textContent));
    page.type('der-project-item', place.value);
    const at = (await import('../src/projectValues.js')).readProjectValues().location(place.value);
    assert.equal(Number(page.byId('sc-mva').value), at.supplyMva.value);
    assert.equal(Number(page.byId('existing-fault-ka').value), at.faultKA.value);
    assert.match(page.tag('device-int-ka'), /^Missing/);
    page.byId('import-ibr-btn').click();
    const listed = page.text('ibr-changes');
    assert.match(listed, /Inverter apparent power \(kVA\)500750/);
    assert.match(listed, /Fault current limit factor1\.11\.2/);
    assert.match(listed, /Rated active power \(kW\)500Not found\. Run the BESS tab/);
    assert.deepEqual(['der-kva', 'pcc-kv', 'k-limit', 'der-kw'].map(id => page.byId(id).value), ['750', '0.48', '1.2', '500']);
    page.type('device-int-ka', '65');
    page.byId('der-study-form').requestSubmit();
    await page.wait(60);
    assert.deepEqual(page.store.getStudyProvenance().derInterconnect.dependencies.map(entry => entry.studyKey).sort(), ['ibr', 'shortCircuit']);
    assert.deepEqual(page.problems, []);
  },
  async 'ibr alone'() {
    const page = await open('ibr.html', { script: 'src/ibr.js' });
    const run = async (tab, button) => { page.byId(tab).click(); page.byId(button).click(); await page.wait(60); };
    const said = region => text(page.document.querySelector(`#${region}-answer .answer__headline`));
    assert.match(page.text('btn-pv'), /Not run$/);
    await run('btn-pv', 'pv-run-btn');
    // 1000 kW at 1000 W/m2, 25 C and 97%: 970 kW, below the 1000 kVA of the inverter.
    assert.equal(said('pv-results'), 'The array gives 970 kW of AC power.');
    assert.match(page.text('btn-pv'), /Current$/);
    page.type('pv-pstc', '1300');
    assert.match(page.text('btn-pv'), /Run again$/);
    await run('btn-pv', 'pv-run-btn');
    assert.match(said('pv-results'), /the most the inverter can pass/);
    await run('btn-voltvar', 'vv-run-btn');
    assert.match(said('voltvar-results'), /^At 1 pu the inverter gives no reactive power/);
    assert.equal(page.byId('voltvar-results-chart').hidden, false);
    // One inverter: a new rating is the rating on every tab, and the results of the old one say so.
    page.type('vv-srated', '600');
    assert.deepEqual(['pv-srated', 'bess-kva', 'fault-srated'].map(id => page.byId(id).value), ['600', '600', '600']);
    assert.match(page.text('btn-pv'), /Run again$/);
    await run('btn-voltvar', 'vv-run-btn');
    assert.match(said('voltvar-results'), /800 kW is more than the inverter’s 600 kVA/);
    page.type('fault-vll', '');
    await run('btn-fault', 'fault-run-btn');
    assert.match(page.text('fault-form'), /Enter the voltage, above 0 kV/);
    assert.deepEqual(page.problems, []);
  },
  async 'ibr project'() {
    const { ibrPQCapability } = await import('../analysis/ibrModeling.mjs');
    const inputs = { sRated_kVA: 1650, pOutput_kW: 900, vBus_pu: 1.05, voltVarEnabled: true, voltVarCategory: 'B' };
    const page = await open('ibr.html', {
      script: 'src/ibr.js', project: 'Plant',
      fill: store => {
        store.setOneLine({ activeSheet: 0, sheets: [{ name: 'Main', components: [
          { id: 'inv', type: 'pv_inverter', subtype: 'pv_inverter', label: 'INV-1', x: 0, y: 0, rated_kva: 1100, ac_voltage_kv: 0.48, fault_current_multiple: 1.2, connections: [] },
          { id: 'arr', type: 'pv_array', subtype: 'pv_array', label: 'ARR-1', x: 0, y: 90, stc_dc_kw: 1400, module_temp_coeff_pct_per_c: -0.29, connections: [{ target: 'inv' }] }] }] });
        const context = store.captureStudyRunContext('ibr', { inputs, options: { activeTab: 'voltVar' } });
        store.saveStudyResult('ibr', { voltVarInputs: inputs, voltVarResult: ibrPQCapability(inputs), _tabLifecycle: { voltVar: { calculationStatus: 'evaluated', context } } }, context);
      }
    });
    // The saved tab opens with its number and its chart. Halfway from 1.02 to 1.08 pu: 0.22 x 1650 = 363 kvar.
    assert.equal(page.byId('tab-voltvar').hidden, false);
    assert.match(page.text('voltvar-results-answer'), /At 1\.05 pu the inverter absorbs 363 kvar/);
    assert.match(page.text('voltvar-results-chart'), /1\.05 pu: -363 kvar/);
    page.type('ibr-project-item', 'inv');
    assert.deepEqual(['pv-srated', 'vv-srated', 'fault-vll', 'fault-limit', 'pv-pstc', 'pv-tempcoeff'].map(id => page.byId(id).value), ['1100', '1100', '0.48', '1.2', '1400', '-0.29']);
    assert.match(page.tag('pv-pstc'), /^From One-Line/);
    page.byId('btn-fault').click();
    page.byId('fault-run-btn').click();
    await page.wait(60);
    // 1100 kVA at 0.48 kV is 1323 A, times 1.2 is 1588 A.
    assert.match(page.text('fault-results-answer'), /adds 1,588 A to a fault at 0\.48 kV/);
    const saved = page.store.getStudies().ibr;
    assert.equal(saved.label, 'INV-1');
    // The whole study leaves out the tab whose inputs changed, and says so.
    const { describeStudyAnswer } = await import('../analysis/studyAnswers.mjs');
    const all = describeStudyAnswer('ibr', saved);
    assert.match(all.headline, /^INV-1: The inverter adds 1,588 A/);
    assert.match(all.notes.join(' '), /Run again: Volt-VAR/);
    assert.deepEqual(page.problems, []);
  },
  async 'equipmentevaluation alone'() {
    const page = await open('equipmentevaluation.html', { script: 'src/equipmentEvaluation.js' });
    const said = () => page.text('one-answer');
    assert.match(said(), /The rating is high enough\. 22\.0 kA on a rating of 25 kA/);
    // A UL 489 breaker above 20 kA is tested at X/R 4.9. At 15: (1 + e^(-pi/15)) / (1 + e^(-pi/4.9)) = 1.811 / 1.527 = 1.186.
    page.type('one-xr', '15');
    assert.match(said(), /The rating is too low\. 26\.1 kA on a rating of 25 kA/);
    page.type('one-xr', '');
    assert.match(said(), /Not checked Not decided yet\. No X\/R is known here/);
    page.type('one-device', 'other');
    page.type('one-rating', '');
    page.type('one-withstand', '30');
    page.type('one-time', '0.3');
    assert.match(said(), /Enter how many cycles the withstand rating is for/);
    // 30 kA for 3 cycles (0.05 s) is 30 x sqrt(0.05 / 0.3) = 12.2 kA for 0.3 s.
    page.type('one-cycles', '3');
    assert.match(said(), /22\.0 kA on a rating of 12\.3 kA/);
    page.type('one-fault', '-1');
    assert.match(page.text('one-item-form'), /Enter the fault current, above 0 kA/);
    page.byId('equip-run-btn').click();
    await page.wait(300);
    assert.match(page.text('equip-answer'), /There is no equipment on the One-Line to check/);
    assert.deepEqual(page.problems, []);
  },
  async 'equipmentevaluation project'() {
    const page = await open('equipmentevaluation.html', { script: 'src/equipmentEvaluation.js', project: 'Core sample', fill: async store => { await coreSample(store); await runShortCircuit(store); } });
    page.byId('equip-run-btn').click();
    await page.wait(600);
    const { evaluationChecks, evaluateEquipment } = await import('../analysis/equipmentEvaluation.mjs');
    const components = page.store.getOneLine().sheets.flatMap(sheet => sheet.components);
    const checks = evaluationChecks(evaluateEquipment(components, page.store.getCables(), page.store.getStudies()));
    const passed = checks.filter(check => check.status === 'pass').length;
    assert.ok(passed > 0, 'the sample has ratings');
    // The checks are counted, not the items: a passed one is not hidden by a missing rating of the same item.
    const strip = text(page.document.querySelector('#equip-answer'));
    assert.match(strip, /Checks made: \d+ of \d+\. \d+ more need/);
    assert.match(strip, /Run Arc Flash for the clearing times/);
    assert.doesNotMatch(strip, /comp-/, 'names people gave, not ids of the drawing');
    assert.doesNotMatch(page.text('equip-table'), /mm²/);
    assert.equal(page.byId('equip-cable-table').hidden, false);
    // An edit takes the answer, the bars and the tables away together.
    page.store.setCables([...page.store.getCables(), { tag: 'NEW-1' }]);
    await page.wait(30);
    assert.deepEqual(['equip-results', 'equip-table', 'equip-cable-table'].map(id => page.byId(id).hidden), [true, true, true]);
    assert.match(page.text('equip-empty-msg'), /inputs changed/);
    page.byId('equip-run-btn').click();
    await page.wait(600);
    assert.match(page.text('equip-answer'), /because Short Circuit needs a new run/);
    assert.deepEqual(page.problems, []);
  },
  async 'insulationcoordination alone'() {
    const page = await open('insulationcoordination.html');
    const run = async () => { page.byId('inscoord-form').requestSubmit(); await page.wait(60); };
    assert.match(page.tag('li-ures'), /^Default/);
    await run();
    // 550 x 1.15 = 632.5, so 650 kV. 650 / 416 - 1 = 56.3%.
    // That is at the arrester. The page has no starting value for the distance or the steepness, so it isn't a pass.
    assert.equal(page.answer().headline, 'The equipment needs at least a lightning level (BIL) of 650 kV. The lightning margin at the equipment is not checked.');
    assert.doesNotMatch(page.answer().badge, /Passes/);
    assert.match(page.answer().all, /1 of 4 checks were made/);
    assert.match(page.text('results'), /Only at the arrester/);
    // 416 + 2 x 1000 x 6 / 300 = 456 kV, and 650 / 456 - 1 = 42.5%.
    page.type('li-distance', '6');
    page.type('li-steepness', '1000');
    await run();
    assert.equal(page.answer().headline, 'Choose equipment with a lightning level (BIL) of 650 kV.');
    assert.match(page.answer().badge, /Partly checked$/, 'no MCOV and no switching check');
    assert.match(page.answer().all, /2 of 4 checks were made/);
    assert.match(page.text('results'), /416 kV \+ 40 kV over 6 m/);
    assert.match(page.text('results'), /42\.5%/);
    // 145 / sqrt(3) = 83.72 kV: 84 has 0.3% to spare, which is not the same green as 56%.
    page.type('arrester-mcov', '84');
    await run();
    assert.match(page.answer().badge, /Near the limit$/);
    assert.match(page.answer().all, /0\.3% to spare/);
    // Um follows the voltage until somebody picks one.
    page.type('nominal-kv', '500');
    assert.equal(page.byId('um-select').value, '550');
    page.type('um-select', '420');
    page.type('nominal-kv', '345');
    assert.equal(page.byId('um-select').value, '420');
    // The standard levels at 1200 kV are not held, so nothing is chosen and nothing reads as a pass or a fail there.
    page.type('um-select', '1200');
    page.type('arrester-mcov', '');
    await run();
    assert.match(page.answer().headline, /^No insulation level was chosen\. This study does not hold the standard levels for Um 1200 kV\./);
    assert.match(page.text('results'), /Not held here/);
    assert.doesNotMatch(page.answer().badge, /Pass|Fail/);
    page.type('li-ures', '-3');
    await run();
    assert.match(page.text('inscoord-form'), /Enter a voltage above 0 kV\./);
    assert.deepEqual(page.problems, []);
  },
  async 'insulationcoordination project'() {
    const page = await open('insulationcoordination.html', {
      project: 'Plant',
      fill: async store => {
        store.setEquipment([{ id: 'E1', tag: 'MCC-1', voltage: 4160 }, { id: 'E2', tag: 'PNL-0' }]);
        store.updateSiteData({ elevationFt: 5000 });
        const { runInsulationCoordinationStudy } = await import('../analysis/insulationCoordination.mjs');
        const inputs = { studyLabel: '', nominalVoltageKv: 500, umKv: 550, altitudeM: 0, lightningImpulse: { representativeKvPeak: 1000, arresterResidualKvPeak: 900 }, switchingImpulse: { representativeKvPeak: 850, arresterResidualKvPeak: 742 } };
        store.saveStudyResult('insulationCoordination', runInsulationCoordinationStudy(inputs), store.captureStudyRunContext('insulationCoordination', { inputs, options: inputs }));
      }
    });
    // The switching values that decide the saved result are on the page.
    assert.equal(page.byId('si-fields').hidden, false);
    assert.equal(page.byId('si-urp').value, '850');
    assert.match(page.answer().headline, /BIL\) of 1,175 kV and a switching level \(SIL\) of 1,050 kV\. The lightning margin at the equipment is not checked/);
    page.type('inscoord-project-item', [...page.byId('inscoord-project-item').options].find(option => /MCC-1/.test(option.textContent)).value);
    assert.deepEqual([page.byId('nominal-kv').value, page.byId('um-select').value, page.byId('li-ures').value], ['4.16', '7.2', '']);
    assert.match(page.tag('nominal-kv'), /^From Equipment List/);
    // Equipment without a voltage leaves the field blank and doesn't fill in 0.
    page.type('inscoord-project-item', [...page.byId('inscoord-project-item').options].find(option => /PNL-0/.test(option.textContent)).value);
    assert.equal(page.byId('nominal-kv').value, '');
    page.byId('inscoord-form').requestSubmit();
    await page.wait(60);
    assert.match(page.text('inscoord-form'), /Enter the system voltage in kV\./);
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
