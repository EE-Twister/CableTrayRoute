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
    page.byId('run-loadflow-btn').click();
    await page.wait(50);
    assert.match(answer(page), /Partly checked.*furthest from normal is 0\.986 pu at CMP-101.*145\.4 of 164\.1 kW included/);
    assert.match(answer(page), /No branch has a rating on the One-Line, so loading isn’t part of this verdict/);
    assert.equal(page.byId('loadflow-output').firstElementChild.id, 'loadflow-answer', 'the answer comes first');
    // 83.4 A in 2/0 or the like: the bars carry the word Estimate, never Pass.
    const loading = textOf(page.document.querySelector('.viz-bars'));
    assert.match(loading, /CBL-MCC2-CMP-101 56% i ?Estimate 83\.4 A of 150 A/);
    assert.match(textOf(page.byId('loadflow-picture')), /SWBD-101.*MCC-101.*PMP-101/);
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
    // 664.7 A x 0.05099 ohm x 1.732 / 480 = 12.2%. 50 kg·m² x 188.5 / 395.8 N·m = 23.8 s.
    assert.match(answer(page), /Fails.*12\.2%.*23\.8 s/);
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
};

const inOwnProcess = await runCases(import.meta.url, cases);

it('Load Flow answers first, shows loading and the network, and keeps a typed one apart', () => inOwnProcess('loadFlow'));
it('Load Flow works on a typed network with no project', () => inOwnProcess('loadFlowBlank'));
it('Motor Starting reads the starters off the drawing, marks each value and names what is left out', () => inOwnProcess('motorStart'));
it('Motor Starting takes one typed motor with no project', () => inOwnProcess('motorStartBlank'));
it('Contingency puts the worst outage first and says when a load has no second path', () => inOwnProcess('contingency'));
it('Contingency works on a typed network with no project', () => inOwnProcess('contingencyBlank'));
it('Contingency draws the saved result again on return', () => inOwnProcess('contingencyReturn'));
