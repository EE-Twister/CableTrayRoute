/** The pages of the network studies as a person sees them: on the gallery's core sample and with no project open. */
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { openBlank, openSample, runCases, textOf } from './helpers/pageCases.mjs';

const answer = page => textOf(page.document.querySelector('.answer'));
const network = page => textOf(page.byId('network-project'));

const cases = {
  async loadFlow() {
    const page = await openSample({ html: 'loadFlow.html', scripts: ['src/loadFlow.js'] });
    assert.match(network(page), /9 buses, 8 branches and 1 source on the One-Line\. 145\.4 of 164\.1 kW included\. 18\.7 kW isn't drawn/);
    // It was a green "The network is complete" with five loads and two transformers left out.
    assert.match(network(page), /^The network can be solved, but a part of the project isn’t in it.*Drawn, but not in this network: XFMR-101, LP-101, XFMR-102, LP-102\./);
    assert.ok(page.byId('network-project').querySelector('.result-warn'));
    page.byId('run-loadflow-btn').click();
    await page.wait(50);
    assert.match(answer(page), /Partly checked.*furthest from normal is 0\.981 pu at CMP-101.*145\.4 of 164\.1 kW included/);
    assert.match(answer(page), /No branch has a rating on the One-Line, so loading isn’t part of this verdict/);
    assert.equal(page.byId('loadflow-output').firstElementChild.id, 'loadflow-answer', 'the answer comes first');
    // 83.8 A in 2/0 or the like: the bars carry the word Estimate, never Pass.
    const loading = textOf(page.document.querySelector('.viz-bars'));
    assert.match(loading, /CBL-MCC2-CMP-101 56% i ?Estimate 83\.8 A of 150 A/);
    // The feeder is drawn as a fuse only. The Cable Schedule has its cable, 500 kcmil: 380 A at 75 °C. 83.8 / 380 = 22%.
    assert.match(loading, /FDR-MCC-101 22% i ?Estimate 83\.8 A of 380 A, NEC Table 310\.16 at 75 °C, no derating, for CBL-SWBD-MCC-101/);
    assert.match(textOf(page.byId('loadflow-picture')), /SWBD-101.*MCC-101.*PMP-101/);
    assert.match(textOf(page.byId('loadflow-output')), /VFD-101/);
    assert.doesNotMatch(textOf(page.byId('loadflow-output')), /CBL-MCC-VFD-101 to CBL-VFD-PMP-102 connection/, 'the drive has its own name');
    assert.equal(page.document.querySelector('.study-more').open, false, 'the device lists are folded');
    assert.ok(page.store.getStudies().loadFlow, 'the run is saved');
    // A wrong base says so at its field and keeps the saved result.
    page.type('baseMVA', '');
    page.byId('run-loadflow-btn').click();
    assert.match(textOf(page.document.querySelector('.field-message')), /Enter a base MVA above 0/);
    assert.ok(page.store.getStudies().loadFlow.buses.length);
    // The typed network answers without touching the project's study.
    const before = JSON.stringify(page.store.getStudies().loadFlow);
    page.type('baseMVA', '100');
    page.byId('network-from-typed').checked = true;
    page.byId('network-from-project').checked = false;
    page.byId('network-from-typed').dispatchEvent(new Event('change', { bubbles: true }));
    page.byId('run-loadflow-btn').click();
    await page.wait(30);
    assert.match(answer(page), /0\.975 pu at P-1.*network you typed\. It isn’t saved/);
    assert.equal(JSON.stringify(page.store.getStudies().loadFlow), before);
    assert.equal(page.byId('export-loadflow-btn').disabled, true);
    assert.deepEqual(page.problems, []);
  },

  async loadFlowBlank() {
    const page = await openBlank({ html: 'loadFlow.html', scripts: ['src/loadFlow.js'] });
    assert.equal(page.byId('network-from-typed').checked, true, 'with nothing drawn the typed network is ready');
    page.byId('run-loadflow-btn').click();
    await page.wait(30);
    assert.match(answer(page), /Passes.*0\.975 pu at P-1/);
    // The result follows what is typed.
    page.type('net-2-lengthFt', '600');
    assert.match(answer(page), /P-1.*0\.9[345]\d pu/);
    page.type('net-2-lengthFt', '');
    assert.equal(page.document.querySelector('.answer'), null);
    assert.match(textOf(page.byId('loadflow-readiness')), /Complete the network/);
    page.byId('run-loadflow-btn').click();
    assert.match(textOf(page.document.querySelector('.field-message')), /Enter a length above 0/);
    page.byId('add-circuit-btn').click();
    assert.equal(page.document.querySelectorAll('[data-net-row]').length, 4);
    page.document.querySelector('[data-net-remove="3"]').click();
    assert.equal(page.document.querySelectorAll('[data-net-row]').length, 3);
    assert.deepEqual(page.fired('ctr:project-required'), []);
    assert.doesNotMatch(page.stored(), /loadFlow/);
    assert.deepEqual(page.problems, []);
  },

  async motorStart() {
    const page = await openSample({ html: 'motorStart.html', scripts: ['src/motorStart.js'] });
    const rows = () => [...page.document.querySelectorAll('#motor-inputs tbody tr')];
    const cell = (id, field) => page.document.querySelector(`tr[data-id="${id}"] .motor-${field}`);
    const put = (field, value, type = 'input') => { field.value = value; field.dispatchEvent(new Event(type, { bubbles: true })); };
    // VFD-101 is how PMP-102 starts, not a motor of its own.
    assert.deepEqual(rows().map(row => row.querySelector('.motor-name strong').textContent), ['PMP-101', 'PMP-102', 'FAN-101', 'AHU-101', 'CMP-101', 'DOOR-101']);
    assert.equal(cell('comp-pmp-102', 'starter').value, 'vfd');
    assert.match(textOf(rows()[1]), /Fed by VFD-101/);
    assert.equal(cell('comp-pmp-101', 'pf').value, '0.85', 'from the Load List');
    assert.match(textOf(cell('comp-pmp-101', 'inrush').closest('td')), /Default/);
    assert.match(textOf(cell('comp-pmp-101', 'inertia').closest('td')), /Missing/);
    // The line about missing R and X goes once every motor has them.
    const missing = page.document.querySelector('.project-input-panel__missing');
    if (missing) {
      const before = rows().map(row => ['r', 'x'].map(name => row.querySelector(`.motor-${name}`).value));
      assert.ok(!missing.hidden);
      rows().forEach(row => ['r', 'x'].forEach(name => put(row.querySelector(`.motor-${name}`), '0.01')));
      assert.ok(missing.hidden, 'nothing is missing any more');
      rows().forEach((row, index) => ['r', 'x'].forEach((name, place) => put(row.querySelector(`.motor-${name}`), before[index][place])));
      assert.ok(!missing.hidden);
    }
    // Each method names its own settings and brings its own defaults.
    put(cell('comp-pmp-101', 'starter'), 'autotransformer', 'change');
    assert.equal(cell('comp-pmp-101', 'setting').value, '0.65');
    assert.match(textOf(rows()[0]), /Tap \(pu\)/);
    put(cell('comp-pmp-101', 'starter'), 'soft_starter', 'change');
    assert.deepEqual([cell('comp-pmp-101', 'setting').value, cell('comp-pmp-101', 'time').value], ['0.3', '10']);
    put(cell('comp-pmp-101', 'starter'), 'dol', 'change');
    assert.equal(cell('comp-pmp-101', 'setting').disabled, true);
    // One motor is complete, the other five are named and not passed over.
    put(cell('comp-pmp-101', 'hp'), '100');
    put(cell('comp-pmp-101', 'pf'), '0.9');
    put(cell('comp-pmp-101', 'eff'), '0.9');
    put(cell('comp-pmp-101', 'inertia'), '2.107');
    put(cell('comp-pmp-101', 'load'), '0:0 25:6 50:25 75:56 100:100');
    page.byId('motor-detail-pick').value = 'comp-pmp-101';
    page.type('motor-fault-ka', '10');
    page.type('motor-fault-xr', '4');
    page.byId('motor-fault-use').click();
    // Z = 480 / (1.732 x 10000) = 0.02771 ohm; R = Z / sqrt(17) = 0.006721; X = 0.02688.
    assert.deepEqual([cell('comp-pmp-101', 'r').value, cell('comp-pmp-101', 'x').value], ['0.0067213', '0.026885']);
    page.byId('run-motors-btn').click();
    await page.wait(30);
    // FLA = 100 x 746 / (1.732 x 480 x 0.81) = 110.8 A; start 664.7 A; dip = 664.7 / 10000 = 6.65%.
    assert.match(answer(page), /Partly checked.*PMP-101 pulls the voltage down by 6\.7%.*1 of 6 motors was checked.*PMP-102: needs supply R or X/);
    assert.match(textOf(page.byId('motorstart-results')), /6\.7%.*Limit 15%/);
    assert.match(textOf(page.byId('motorstart-chart')), /Voltage at PMP-101 while it starts.*Lowest allowed 85%/);
    assert.match(textOf(page.byId('motorstart-readiness')), /1 of 6 motors studied/);
    const saved = page.store.getStudies().motorStart;
    assert.equal(saved.results.length, 1);
    assert.equal(saved.notChecked.length, 5);
    assert.ok(saved.projectLink.overrides.includes('comp-pmp-101.motor-hp'));
    assert.deepEqual(page.problems, []);
  },

  async motorStartBlank() {
    const page = await openBlank({ html: 'motorStart.html', scripts: ['src/motorStart.js'] });
    const cell = field => page.document.querySelector(`#motor-inputs tbody .motor-${field}`);
    assert.equal(page.document.querySelectorAll('#motor-inputs tbody tr').length, 1, 'one blank motor to start with');
    page.byId('run-motors-btn').click();
    assert.match(textOf(page.byId('motor-inputs')), /Enter the horsepower\..*Enter the voltage\..*Enter R and X.*Enter the inertia\./);
    [['hp', '100'], ['volts', '480'], ['r', '0.01'], ['x', '0.05'], ['inertia', '50']].forEach(([field, value]) => { cell(field).value = value; cell(field).dispatchEvent(new Event('input', { bubbles: true })); });
    page.byId('run-motors-btn').click();
    await page.wait(60);
    // 664.7 A x 0.05099 ohm x 1.732 / 480 = 12.2%. Without the load torque there is no time, and no pass.
    assert.match(answer(page), /Partly checked|Near the limit/);
    assert.match(answer(page), /12\.2%.*Its time to reach speed is not worked out/);
    // The dip was checked and says so. Only the time is incomplete.
    const [dipBars, timeBars] = [...page.byId('motorstart-results').querySelectorAll('.viz-bars')].map(textOf);
    assert.match(dipBars, /12\.2% .*Review/);
    assert.doesNotMatch(dipBars, /Incomplete/);
    assert.match(timeBars, /Incomplete.*Enter the load torque/);
    assert.match(textOf(cell('load').closest('td')), /Enter the load torque/);
    // Words are no curve.
    cell('load').value = 'fan'; cell('load').dispatchEvent(new Event('input', { bubbles: true }));
    page.byId('run-motors-btn').click();
    assert.match(textOf(cell('load').closest('td')), /Enter pairs of speed and torque/);
    // A fan at the motor's full torque: 50 kg·m² takes 32.5 s.
    cell('load').value = '0:0 25:6 50:25 75:56 100:100'; cell('load').dispatchEvent(new Event('input', { bubbles: true }));
    page.byId('run-motors-btn').click();
    await page.wait(60);
    assert.match(answer(page), /Fails.*12\.2%.*32\.\d s/);
    assert.match(page.line().textContent, /Not saved/i);
    page.byId('add-motor-btn').click();
    assert.equal(page.document.querySelectorAll('.motor-tag').length, 2);
    page.document.querySelectorAll('.motor-remove-btn')[1].click();
    assert.equal(page.document.querySelectorAll('.motor-tag').length, 1);
    assert.deepEqual(page.fired('ctr:project-required'), []);
    assert.deepEqual(page.problems, []);
  },

  async contingency() {
    const page = await openSample({ html: 'contingency.html', scripts: ['src/contingency.js'] });
    assert.match(network(page), /9 buses, 8 branches and 1 source/);
    page.byId('contingency-form').dispatchEvent(new Event('submit', { bubbles: true }));
    await page.wait(120);
    assert.match(answer(page), /No second path.*3 of 3 single outages cut off loads\. Losing FDR-MCC-102 hurts most: it cuts off 95\.9 kW.*145\.4 of 164\.1 kW included/);
    const rows = () => [...page.byId('contingency-tbody').querySelectorAll('tr')].map(textOf);
    // The load the model counts for CMP-101 is 59.5 kW and for AHU-101 and FAN-101 24.1 and 12.3 kW: 95.9 kW together.
    assert.match(rows()[0], /^FDR-MCC-102 ?Fuse Loads lost ?Radial: no second path 95\.9 ?None ✕ ?Lost ?✓ ?Fine/);
    const saved = page.store.getStudies().contingency;
    assert.equal(saved.persisted, true);
    assert.equal(saved.criteria.voltageMinPu, 0.95);
    // A slip in a field is said beside it, and the saved result stays.
    page.type('voltage-min', '1.2');
    page.byId('contingency-form').dispatchEvent(new Event('submit', { bubbles: true }));
    await page.wait(60);
    assert.match(textOf(page.document.querySelector('.field-message')), /Enter a number from 0\.5 to 1 pu/);
    assert.match(textOf(page.byId('contingency-output')), /last saved result was kept/);
    assert.ok(page.store.getStudies().contingency);
    assert.deepEqual(page.problems, []);
  },

  async contingencyReturn() {
    const { runContingency } = await import('../analysis/contingency.mjs');
    const page = await openSample({ html: 'contingency.html', scripts: ['src/contingency.js'] }, { prepare: store => {
      const options = { voltageMinPu: 0.9, voltageMaxPu: 1.05, overloadThresholdPct: 100, baseMVA: 100 };
      const context = store.captureStudyRunContext('contingency', { inputs: options, options });
      store.saveStudyResult('contingency', { ...runContingency(null, options), persisted: true }, context);
    } });
    assert.equal(page.byId('voltage-min').value, '0.9', 'the limits of the saved run');
    assert.match(answer(page), /Losing FDR-MCC-102 hurts most/, 'the saved result is drawn on opening');
    assert.equal(page.byId('contingency-tbody').querySelectorAll('tr').length, 3);
    assert.deepEqual(page.problems, []);
  },

  async contingencyBlank() {
    const page = await openBlank({ html: 'contingency.html', scripts: ['src/contingency.js'] });
    assert.equal(page.byId('network-from-typed').checked, true);
    page.byId('contingency-form').dispatchEvent(new Event('submit', { bubbles: true }));
    await page.wait(120);
    assert.match(answer(page), /cuts off 100\.0 kW.*network you typed/);
    // The table follows what is typed: 90 kW at P-1.
    page.type('net-2-loadKw', '90');
    await page.wait(30);
    assert.match(answer(page), /cuts off 150\.0 kW/);
    assert.equal(page.byId('export-contingency-btn').disabled, true);
    assert.deepEqual(page.fired('ctr:project-required'), []);
    assert.doesNotMatch(page.stored(), /contingency/);
    assert.deepEqual(page.problems, []);
  },

  async quasiDynamic() {
    const page = await openSample({ html: 'quasidynamic.html', scripts: ['src/quasiDynamic.js'] });
    // The built-in weekday: peak 1.00 at hour 12, lowest 0.46 at hour 3, average 18.21 / 24 = 0.76.
    assert.match(textOf(page.byId('profile-words')), /24 steps\. The highest load is 100% of what is drawn, at hour 12\. The lowest is 46%, at hour 3\. Load factor 0\.76/);
    page.type('profile-text', '0, 0.5\n4, 1.5\n8, abc');
    assert.match(textOf(page.byId('profile-words')), /2 steps\. The highest load is 150%.*1 row has no usable numbers and is left out/);
    assert.equal(page.byId('profile-preset').value, 'none');
    page.byId('qd-form').dispatchEvent(new Event('submit', { bubbles: true }));
    await page.wait(200);
    assert.match(answer(page), /Partly checked.*between 0\.95 and 1\.05 pu through the period.*at hour 4/);
    const saved = page.store.getStudies().quasiDynamic;
    assert.equal(saved.timeSeries.length, 2);
    assert.equal(saved.timeSeries[0].buses, undefined, 'the buses of each hour are not saved');
    assert.ok(saved.timeSeries[0].minVm < 1);
    assert.ok(saved.peakStep.buses.length, 'those of the peak are');
    page.type('profile-text', '');
    page.byId('qd-form').dispatchEvent(new Event('submit', { bubbles: true }));
    await page.wait(60);
    assert.match(textOf(page.document.querySelector('.field-message')), /Enter a profile/);
    assert.deepEqual(page.problems, []);
  },

  async quasiDynamicCancel() {
    // A year used to hold the page until it was done, with no sign of how far it was and no way out.
    const page = await openSample({ html: 'quasidynamic.html', scripts: ['src/quasiDynamic.js'] });
    page.type('profile-preset', 'annual');
    const run = page.byId('run-btn');
    page.byId('qd-form').dispatchEvent(new Event('submit', { bubbles: true }));
    const bar = () => page.document.querySelector('.run-progress');
    for (let i = 0; i < 100 && !bar(); i += 1) await page.wait(20);
    assert.match(textOf(bar()), /[\d,]+ of 8,760 steps.*Cancel/);
    assert.equal(run.disabled, true);
    bar().querySelector('button').click();
    assert.equal(bar(), null);
    assert.equal(run.disabled, false);
    assert.equal(run.textContent, 'Run Quasi-Dynamic Study');
    assert.match(textOf(page.byId('results')), /You cancelled the run\. Nothing was saved\./);
    await page.wait(300);
    assert.equal(page.document.getElementById('qd-map'), null, 'the cancelled run draws nothing later');
    assert.equal(page.store.getStudies().quasiDynamic, undefined);
    // The next run starts afresh.
    page.type('profile-text', '0, 0.5\n1, 1');
    page.byId('qd-form').dispatchEvent(new Event('submit', { bubbles: true }));
    await page.wait(200);
    assert.equal(page.store.getStudies().quasiDynamic.timeSeries.length, 2);
    assert.deepEqual(page.problems, []);
  },

  async quasiDynamicOld() {
    // A result as it was saved before, with every bus of every hour.
    const { runQuasiDynamic } = await import('../analysis/quasiDynamic.mjs');
    const page = await openSample({ html: 'quasidynamic.html', scripts: ['src/quasiDynamic.js'] }, { prepare: store => {
      const profiles = [{ hour: 0, loadScale: 0.4, genScale: 1 }, { hour: 1, loadScale: 0.9, genScale: 1 }, { hour: 2, loadScale: 0.7, genScale: 1 }];
      const result = runQuasiDynamic(null, profiles, { baseMVA: 10, balanced: true });
      result.inputs._formState = { baseMVA: 10, balanced: true, profiles };
      store.saveStudyResult('quasiDynamic', { ...result, persisted: true }, store.captureStudyRunContext('quasiDynamic', { inputs: result.inputs, options: {} }));
    } });
    assert.match(answer(page), /at hour 1/);
    assert.equal(page.byId('base-mva').value, '10');
    assert.match(page.byId('profile-text').value, /1, 0\.9000, 1\.0000/);
    assert.match(textOf(page.byId('qd-voltage-chart')), /Lowest allowed 0\.95/);
    assert.deepEqual(page.problems, []);
  },

  async quasiDynamicBlank() {
    const page = await openBlank({ html: 'quasidynamic.html', scripts: ['src/quasiDynamic.js'] });
    page.byId('qd-form').dispatchEvent(new Event('submit', { bubbles: true }));
    await page.wait(200);
    assert.match(answer(page), /0\.975 pu at P-1, at hour 12.*network you typed/);
    assert.equal(page.byId('export-csv-btn').disabled, true);
    page.type('profile-preset', 'annual');
    page.byId('qd-form').dispatchEvent(new Event('submit', { bubbles: true }));
    for (let i = 0; i < 100 && !page.document.getElementById('qd-map'); i += 1) await page.wait(100);
    assert.match(textOf(page.byId('results')), /Well inside: 8,760 hours/);
    assert.match(answer(page), /at day 1, hour 12/);
    assert.deepEqual(page.fired('ctr:project-required'), []);
    assert.doesNotMatch(page.stored(), /quasiDynamic/);
    assert.deepEqual(page.problems, []);
  },

  async probabilistic() {
    const page = await openSample({ html: 'probabilisticloadflow.html', scripts: ['src/probabilisticLoadFlow.js'] });
    assert.match(textOf(page.byId('load-words')), /between 84% and 116% of what is drawn/);
    page.type('load-preset', 'spread20');
    assert.deepEqual([page.byId('load-type').value, page.byId('load-min').value, page.byId('load-max').value], ['uniform', '0.8', '1.2']);
    // 5% and 95% of an even spread from 0.8 to 1.2.
    assert.match(textOf(page.byId('load-words')), /between 82% and 118%/);
    page.type('load-max', '0.5');
    page.byId('mc-form').dispatchEvent(new Event('submit', { bubbles: true }));
    await page.wait(60);
    assert.match(textOf(page.document.querySelector('.field-message')), /Enter a highest value above the lowest one/);
    page.type('load-max', '1.4');
    page.type('samples', '200');
    page.byId('mc-form').dispatchEvent(new Event('submit', { bubbles: true }));
    await page.wait(400);
    assert.match(answer(page), /All 200 runs keep every bus/);
    assert.match(textOf(page.byId('mc-run-words')), /200 runs with seed 12345\. Load: anywhere from 0\.8 to 1\.4\. Generation: always 1\./);
    assert.match(textOf(page.byId('mc-voltage-chart')), /Lowest allowed 0\.95/, 'the limit is on the axis though no run comes near it');
    assert.deepEqual(page.problems, []);
  },

  async probabilisticReturn() {
    const { runMonteCarloLoadFlow } = await import('../analysis/probabilisticLoadFlow.mjs');
    const page = await openSample({ html: 'probabilisticloadflow.html', scripts: ['src/probabilisticLoadFlow.js'] }, { prepare: store => {
      const result = runMonteCarloLoadFlow(null, { samples: 60, seed: 7, loadDist: { type: 'uniform', min: 0.8, max: 1.4 }, genDist: { type: 'constant', value: 1 } }, { baseMVA: 100, balanced: true });
      delete result.belowLimitShare; // results of an older version don't have it
      store.saveStudyResult('probabilisticLoadFlow', { ...result, persisted: true }, store.captureStudyRunContext('probabilisticLoadFlow', { inputs: result.inputs, options: {} }));
    } });
    assert.deepEqual(['load-type', 'load-min', 'load-max', 'samples', 'seed'].map(id => page.byId(id).value), ['uniform', '0.8', '1.4', '60', '7'], 'the inputs of the saved run come back');
    assert.match(textOf(page.byId('results')), /0% of the runs go below 0\.95/);
    assert.deepEqual(page.problems, []);
  },

  async loadFlowUnconfirmed() {
    const page = await openSample({ html: 'loadFlow.html', scripts: ['src/loadFlow.js'] }, { prepare: async store => {
      const { runLoadFlow } = await import('../analysis/loadFlow.js');
      const { buildLoadFlowModel } = await import('../analysis/loadFlowModel.js');
      // As a project from before runs were recorded: the result, and no record of its run.
      store.setStudies({ loadFlow: JSON.parse(JSON.stringify(runLoadFlow(buildLoadFlowModel(store.getOneLine(), { cables: store.getCables() }), { baseMVA: 100, balanced: true }))) });
    } });
    const words = textOf(page.byId('loadflow-output'));
    assert.match(answer(page), /Not confirmed/);
    assert.match(words, /SWBD-101 0\.995 pu – ?Not confirmed/);
    assert.match(words, /CBL-MCC2-CMP-101 56% – ?Not confirmed/);
    assert.doesNotMatch(words, /Out of date/, 'one word for one result');
    assert.deepEqual(page.problems, []);
  },
  /** Two buses with a cable on the wire between them, as the older gallery samples hold them. The kW is in the Load List only. */
  async noLoadDrawn() {
    const prepare = store => {
      store.setOneLine({ activeSheet: 0, sheets: [{ name: 'Main', components: [
        { id: 'u', type: 'utility_source', subtype: 'utility_source', label: 'Utility', voltage: 480, connections: [{ target: 'p', cable: { tag: 'C-1', conductor_size: '4/0 AWG', conductor_material: 'Copper', length: 100, conductors: 3 } }] },
        { id: 'p', type: 'bus', subtype: 'bus', label: 'Rack row', voltage: 480, connections: [] },
      ], connections: [] }] });
      store.setLoads([{ id: 'l', tag: 'Rack row', kw: '40', voltage: '480', phases: '3', powerFactor: '0.9' }]);
    };
    const page = await openSample({ html: 'loadFlow.html', scripts: ['src/loadFlow.js'] }, { prepare });
    // With 0 A in the cable this read "All 40 kW of the Load List is included" and "Passes".
    assert.match(network(page), /0 of 40 kW included\. 40 kW isn't entered on its One-Line symbol\. Left out: Rack row\./);
    page.byId('run-loadflow-btn').click();
    await page.wait(50);
    assert.equal(page.store.getStudies().loadFlow.summary.totalLoadKW, 0);
    assert.match(answer(page), /Partly checked.*0 of 40 kW included/);
    assert.deepEqual(page.problems, []);
  },
  async noLoadToRaise() {
    const page = await openBlank({ html: 'voltagestability.html', scripts: ['src/voltageStability.js'] });
    [...page.document.querySelectorAll('.bus-pd'), ...page.document.querySelectorAll('.bus-qd')].forEach(field => { field.value = '0'; });
    page.byId('vs-form').requestSubmit();
    await page.wait(50);
    // It read "Voltages stay above 1.00 pu up to 3 times today's load".
    assert.match(textOf(page.document.querySelector('.field-message')), /Enter the load of at least one bus/);
    assert.equal(page.document.querySelector('.answer'), null);
    page.document.querySelectorAll('.bus-pd')[1].value = '2000';
    page.byId('vs-form').requestSubmit();
    await page.wait(50);
    assert.match(answer(page), /The load can grow|Voltages stay above|below/);
    assert.deepEqual(page.problems, []);
  },
  async voltageStability() {
    const page = await openSample({ html: 'voltagestability.html', scripts: ['src/voltageStability.js'] });
    // The page starts from the One-Line, under the tags of the drawing.
    assert.match(textOf(page.byId('vs-input-source')), /From the One-Line: 9 buses and 8 branches/);
    const names = [...page.document.querySelectorAll('.bus-id')].map(input => input.value);
    assert.ok(names.includes('MCC-101') && names.includes('CMP-101'), names.join());
    assert.ok(!names.some(name => /^comp-/.test(name)));
    // 155.8 kW of load makes a range of 200 kvar each way, not 50 Mvar.
    assert.deepEqual(['q-low-kvar', 'q-high-kvar', 'q-step-kvar'].map(id => page.byId(id).value), ['-200', '200', '10']);
    page.byId('vs-form').dispatchEvent(new Event('submit', { bubbles: true }));
    await page.wait(60);
    assert.match(answer(page), /Voltages stay above 0\.9\d pu up to 3 times today’s load\. CMP-101 is the weakest bus/);
    assert.equal(page.store.getStudyAssessments().voltageStability.freshness, 'current', 'a fresh result is not called out of date');
    // 0 is a value: a sweep from 0 starts at 0.
    page.type('q-low-kvar', '0');
    page.byId('vs-form').dispatchEvent(new Event('submit', { bubbles: true }));
    await page.wait(60);
    assert.equal(page.store.getStudies().voltageStability.qvCurve.points[0].qInjMvar, 0);
    assert.match(textOf(page.byId('q-low-kvar').closest('.field-group')), /Typed here/);
    page.document.querySelectorAll('.branch-x')[0].value = '';
    page.byId('vs-form').dispatchEvent(new Event('submit', { bubbles: true }));
    assert.match(textOf(page.document.querySelector('.field-message')), /Enter the reactance/);
    assert.deepEqual(page.problems, []);
  },

  async voltageStabilityOld() {
    // An older import kept the internal ids and the wide range. It opens as it was, under the tags in the result.
    const { runVoltageStabilityStudy } = await import('../analysis/voltageStability.mjs');
    const { buildVoltageStabilityProjectInputs } = await import('../analysis/advancedStudyProjectInputs.mjs');
    const page = await openSample({ html: 'voltagestability.html', scripts: ['src/voltageStability.js'] }, { prepare: store => {
      const { inputs } = buildVoltageStabilityProjectInputs(store.getOneLine(), { cables: store.getCables() });
      const old = { ...inputs, buses: inputs.buses.map(({ label, ...bus }) => bus) };
      store.saveStudyResult('voltageStability', runVoltageStabilityStudy(old), store.captureStudyRunContext('voltageStability', { inputs: old, options: {} }));
    } });
    assert.equal(page.byId('q-low-kvar').value, '-50000');
    assert.match(answer(page), /CMP-101/);
    assert.doesNotMatch(answer(page), /comp-/);
    assert.deepEqual(page.problems, []);
  },

  async transientStability() {
    const oneLine = { activeSheet: 0, sheets: [{ name: 'Main', components: [
      { id: 'gen', type: 'generator', subtype: 'synchronous', label: 'GEN-1', kw: 2000, kva: 2500, connections: [{ target: 'bus' }] }, { id: 'bus', type: 'bus', label: 'BUS-1', voltage: 480, connections: [] },
    ], connections: [] }] };
    const page = await openSample({ html: 'transientstability.html', scripts: ['src/transientstability.js'] }, { prepare: store => store.setOneLine(oneLine) });
    assert.match(textOf(page.byId('transient-input-source')), /GEN-1 is on the One-Line/);
    page.type('inertia', '3.5');
    page.byId('import-transient-project-btn').click();
    // 2,000 kW on 2,500 kVA is 0.8. Nothing on the One-Line says H or the clearing time, so what was typed stays.
    assert.deepEqual(['mech-power', 'inertia', 't-clear', 'pmax-pre'].map(id => page.byId(id).value), ['0.8', '3.5', '0.100', '2.10']);
    assert.match(textOf(page.byId('mech-power').closest('.field-group')), /From One-Line/);
    assert.match(textOf(page.byId('t-clear').closest('.field-group')), /Default/);
    // The limits follow the reactances: 1.05 / 0.775175 = 1.3545, 0 with the fault at the bus, 1.05 / 0.95 = 1.1053.
    [['x-generator', '0.3'], ['x-transformer', '0.15'], ['x-line1', '0.5'], ['x-line2', '0.93']].forEach(([id, value]) => page.type(id, value));
    assert.deepEqual(['pmax-pre', 'pmax-fault', 'pmax-post'].map(id => page.byId(id).value), ['1.3545', '0', '1.1053']);
    assert.match(textOf(page.byId('pmax-pre').closest('.field-group')), /From the reactances below/);
    page.type('t-clear', '0.2');
    page.byId('calc-btn').click();
    await page.wait(200);
    assert.match(answer(page), /Unstable\. The generator falls out of step\. The fault has to be cleared within 0\.1\d+ s, and it takes 0\.200 s/);
    const saved = page.store.getStudies().transientStability;
    assert.ok(Array.isArray(saved.simulation.delta));
    assert.equal(saved.inputs.reactances.xLine2, 0.93);
    page.type('mech-power', '3');
    page.byId('calc-btn').click();
    assert.match(textOf(page.document.querySelector('.field-message')), /not above the most that reaches the grid before the fault/);
    assert.deepEqual(page.problems, []);
  },
  async transientStabilityAt50Hz() {
    // The import left a 50 Hz generator at the page's 60 Hz, which gives another swing.
    const generator = { id: 'gen', type: 'generator', subtype: 'synchronous', label: 'GEN-1', kw: 2000, kva: 2500, frequency_hz: 50, connections: [] };
    const page = await openSample({ html: 'transientstability.html', scripts: ['src/transientstability.js'] }, { prepare: store => store.setOneLine({ activeSheet: 0, sheets: [{ name: 'Main', components: [generator], connections: [] }] }) });
    page.byId('import-transient-project-btn').click();
    assert.equal(page.byId('frequency').value, '50');
    assert.deepEqual(page.problems, []);
  },
  async reliabilityTyped() {
    const page = await openBlank({ html: 'reliability.html', scripts: ['src/reliability.js'] });
    const all = selector => page.document.querySelectorAll(selector);
    const type = (node, value) => { node.value = value; node.dispatchEvent(new Event('input', { bubbles: true })); };
    page.byId('run-btn').click();
    assert.equal(all('.field-message').length, 8, 'no failure data is made up');
    assert.equal(textOf(page.byId('results')), '');
    [['4000', '4'], ['1500000', '132'], ['900000', '8'], ['500000', '24']].forEach(([mtbf, mttr], index) => { type(all('.item-mtbf')[index], mtbf); type(all('.item-mttr')[index], mttr); });
    page.byId('run-btn').click();
    await page.wait(50);
    // 8,760 x (4/4000 + 132/1500000 + 8/900000 + 24/500000) = 10.03 hours, less what falls together: 10.0.
    assert.match(answer(page), /The load is without power for about 10\.0 hours a year, from about 2 outages a year/);
    assert.match(answer(page), /Utility costs the most hours/);
    assert.match(textOf(page.byId('results')), /Utility 8\.75 h a year 87% of the outage/);
    // A second breaker beside the first takes its part away.
    page.byId('add-item-btn').click();
    assert.equal(textOf(page.byId('results')), '', 'a missing number is not taken as one that never fails');
    type(all('.item-mtbf')[4], '500000'); type(all('.item-mttr')[4], '24'); type(all('.item-name')[4], 'Second switchboard');
    const before = textOf(page.byId('results'));
    assert.match(before, /Second switchboard 0\.42 h a year/);
    type(all('.item-beside')[3], 'beside');
    assert.match(textOf(page.byId('results')), /Switchboard and Second switchboard 0\.000\d+ h a year/);
    assert.deepEqual(page.problems, []);
    assert.equal(page.byId('reliability-export-btn').disabled, true);
  },
  async reliabilityProject() {
    const page = await openSample({ html: 'reliability.html', scripts: ['src/reliability.js'] });
    const all = selector => [...page.document.querySelectorAll(selector)];
    const boxes = all('.ov-mtbf').length;
    assert.ok(boxes > 5);
    assert.ok(!all('tbody tr').some(row => /motor load/i.test(textOf(row))), 'a load at the end of a line needs no failure data');
    page.byId('run-btn').click();
    assert.match(textOf(page.byId('reliability-readiness')), new RegExp(`0 of ${boxes} items have both times`));
    all('.fill-mtbf').forEach(box => { box.value = '100000'; });
    all('.fill-mttr').forEach(box => { box.value = '10'; });
    page.byId('fill-by-type-btn').click();
    assert.ok(all('.ov-mtbf').every(box => box.value === '100000'));
    page.byId('run-btn').click();
    await page.wait(50);
    assert.match(textOf(page.byId('reliability-readiness')), /Screening only, not saved/);
    assert.ok(!page.store.getStudies().reliability);
    assert.equal(textOf(page.byId('results')).match(/(comp-|xfmr-1)\S*/)?.[0], undefined, 'tags, not internal names');
    page.byId('reliability-source').value = 'Plant records';
    page.byId('reliability-source-date').value = '2026-05-01';
    page.byId('run-btn').click();
    await page.wait(50);
    const saved = page.store.getStudies().reliability;
    assert.equal(saved.runMetadata.valid, true);
    assert.match(textOf(page.byId('reliability-readiness')), /Complete.*Saved to this project/);
    assert.equal(page.byId('reliability-export-btn').disabled, false);
    assert.deepEqual(page.problems, []);
  },
  async optimalPowerFlow() {
    const oneLine = { activeSheet: 0, sheets: [{ name: 'Main', components: [
      { id: 'g1', type: 'generator', label: 'GEN-1', kw: 2000, connections: [{ target: 'bus' }] }, { id: 'g2', type: 'generator', label: 'GEN-2', rated_kva: 1250, pf: 0.8, connections: [{ target: 'bus' }] },
      { id: 'bus', type: 'bus', label: 'BUS-1', baseKV: 0.48, connections: [{ target: 'm' }] }, { id: 'm', type: 'motor_load', label: 'M-1', load: { kw: 1500, kvar: 500 }, connections: [] },
    ], connections: [] }] };
    const page = await openSample({ html: 'optimalpowerflow.html', scripts: ['src/optimalPowerFlow.js'] }, { prepare: store => store.setOneLine(oneLine) });
    const all = name => page.document.querySelectorAll(`.u-${name}`);
    const type = (box, value) => { box.value = value; box.dispatchEvent(new Event('input', { bubbles: true })); };
    // 2,000 kW, and 1,250 kVA at 0.8. The One-Line has no fuel cost, and none is made up.
    assert.deepEqual([...all('pmax')].map(box => Number(box.value)), [2, 1]);
    assert.deepEqual([...all('b')].map(box => box.value), ['', '']);
    assert.match(textOf(all('pmax')[0].closest('td')), /From One-Line/);
    page.byId('run-btn').click();
    assert.equal(page.document.querySelectorAll('.field-message').length, 2);
    type(all('b')[0], '60');
    page.byId('heat-rate').value = '10000';
    page.byId('fuel-price').value = '9';
    page.byId('fuel-cost-btn').click();
    assert.deepEqual([...all('b')].map(box => box.value), ['60', '90'], '10,000 Btu a kWh at $9 is $90 a MWh, only where it was empty');
    page.byId('run-btn').click();
    await page.wait(50);
    const demand = Number(page.byId('demand-mw').value);
    assert.match(answer(page), /The 2 generators carry 1\.500 MW for \$90\.00 an hour/);
    assert.equal(demand, 1.5);
    assert.match(answer(page), /If GEN-1, the largest, trips, the others can give 1\.000 MW, so 0\.500 MW has to go off/);
    assert.equal(page.store.getStudies().optimalPowerFlow.inputs.units.length, 2);
    page.byId('import-project-fleet-btn').click();
    assert.deepEqual([...all('b')].map(box => box.value), ['60', '90'], 'the costs are still there after another import');
    type(page.byId('demand-mw'), '5');
    page.byId('run-btn').click();
    assert.match(answer(page), /can’t carry the demand\. 2\.000 MW is not served/);
    assert.match(textOf(page.byId('results')), /This run was not saved/);
    assert.equal(page.store.getStudies().optimalPowerFlow.feasible, true, 'the last good result is kept');
    assert.deepEqual(page.problems, []);
  },
};

const inOwnProcess = await runCases(import.meta.url, cases);

it('Load Flow answers first, shows loading and the network, and keeps a typed one apart', () => inOwnProcess('loadFlow'));
it('Load Flow works on a typed network with no project', () => inOwnProcess('loadFlowBlank'));
it('Motor Starting reads the starters off the drawing, marks each value and names what is left out', () => inOwnProcess('motorStart'));
it('Motor Starting takes one typed motor with no project', () => inOwnProcess('motorStartBlank'));
it('Contingency puts the worst outage first and says when a load has no second path', () => inOwnProcess('contingency'));
it('Contingency works on a typed network with no project', () => inOwnProcess('contingencyBlank'));
it('Contingency draws the saved result again on return', () => inOwnProcess('contingencyReturn'));
it('Quasi-Dynamic draws the profile while it is typed and saves no buses for each hour', () => inOwnProcess('quasiDynamic'));
it('Quasi-Dynamic says how far a long run is, and Cancel ends it', () => inOwnProcess('quasiDynamicCancel'));
it('Quasi-Dynamic still opens a result saved with every bus of every hour', () => inOwnProcess('quasiDynamicOld'));
it('Quasi-Dynamic runs a day and a year on a typed network', () => inOwnProcess('quasiDynamicBlank'));
it('Probabilistic shows what is assumed and always marks the limit', () => inOwnProcess('probabilistic'));
it('Probabilistic brings the inputs of the saved run back', () => inOwnProcess('probabilisticReturn'));
it('Load Flow has one word for a result without a record of its run', () => inOwnProcess('loadFlowUnconfirmed'));
it('Load Flow does not count a load whose symbol has no kW', () => inOwnProcess('noLoadDrawn'));
it('Voltage Stability asks for a load when no bus has one', () => inOwnProcess('noLoadToRaise'));
it('Voltage Stability starts from the One-Line under its tags, with a range that suits the load', () => inOwnProcess('voltageStability'));
it('Voltage Stability opens a result with internal names and the old range', () => inOwnProcess('voltageStabilityOld'));
it('Transient Stability fills in only what the project has and works the limits out from reactances', () => inOwnProcess('transientStability'));
it('Reliability works on a typed supply with no project, and makes no failure data up', () => inOwnProcess('reliabilityTyped'));
it('Reliability fills by type, screens without sources, and saves with them', () => inOwnProcess('reliabilityProject'));
it('Optimal Power Flow takes ratings from the One-Line, keeps typed costs, and says what is not served', () => inOwnProcess('optimalPowerFlow'));
