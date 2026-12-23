/**
 * An input that is missing, a value nobody held against a limit and a network that is already outside its limits never
 * read as a pass, on the page, on the Dashboard and in the reports alike.
 */
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { buildAnswer } from '../analysis/answerModel.mjs';
import { describeStudyAnswer } from '../analysis/answers/all.mjs';
import { checkDuctCables, describeDuctbank } from '../analysis/answers/ductbankAnswer.mjs';
import { answerWithLoad } from '../analysis/studyCoverage.mjs';
import { checkTray, describeTrayFill } from '../src/tray-fill/answer.mjs';
import { PAGES, pageEntry } from './helpers/oneOffPageList.mjs';
import { openAlone, runPageCases, text } from './helpers/samplePages.mjs';

if (!process.send) {
  it('a coverage that names something left out is not complete, whatever the numbers say', () => {
    // One load of 10 kW, and one without a kW: 10 of 10 kW, but not every load.
    const answer = buildAnswer({ headline: 'x', measures: [{ label: 'Drop', value: 1, max: 5 }], coverage: { done: 10, total: 10, unit: 'kW', missed: [{ label: 'M-2', reason: 'has no power entered in the Load List' }] } });
    assert.deepEqual([answer.status, answer.label, answer.coverage.text], ['warn', 'Partly checked', '1 entry was left out.']);
  });

  const solved = (lines = []) => ({
    converged: true, buses: [{ id: 'a', displayLabel: 'SWBD', Vm: 1 }, { id: 'p-1', displayLabel: 'P-1', Vm: 0.99 }], lines,
    summary: { branchConnections: [{ componentId: 'c', componentLabel: 'CBL-1', componentType: 'cable' }, { componentId: 'f', componentLabel: 'F-1', componentType: 'fuse' }] },
  });
  it('a cable without a rating keeps a load flow from passing, and a fuse does not', () => {
    const open = describeStudyAnswer('loadFlow', solved([{ id: 'c', componentId: 'c' }]));
    assert.deepEqual([open.status, open.label], ['warn', 'Partly checked']);
    assert.match(open.measures.at(-1).note, /CBL-1/);
    assert.equal(describeStudyAnswer('loadFlow', solved([{ id: 'c', componentId: 'c', loadingPct: 40 }, { id: 'f', componentId: 'f' }])).status, 'pass');
  });

  it('a load that is not drawn takes the pass away everywhere, not only on the Load Flow page', () => {
    const result = solved([{ id: 'c', componentId: 'c', loadingPct: 40 }]);
    const loads = [{ tag: 'P-1', kw: 10 }, { tag: 'LTG-1', kw: 5 }];
    const answer = answerWithLoad('loadFlow', describeStudyAnswer('loadFlow', result), result, { loads, components: [{ id: 'p-1', label: 'P-1' }] });
    assert.deepEqual([answer.status, answer.label], ['warn', 'Partly checked']);
    assert.match(answer.coverage.text, /^10 of 15 kW included\. 5 kW isn't drawn on the One-Line\.$/);
  });

  it('a network that is outside its limits before anything fails does not pass N-1', () => {
    const outage = { branchId: 'x', branchName: 'TIE', converged: true, critical: false, violations: [] };
    const fine = describeStudyAnswer('contingency', { contingencies: [outage], baseCaseViolations: [] });
    assert.equal(fine.status, 'pass');
    const low = describeStudyAnswer('contingency', { contingencies: [outage], baseCaseViolations: [{ type: 'voltage', element: 'MCC', value: '0.9300 pu (low)', magnitude: 0.93 }] });
    assert.equal(low.status, 'fail');
    assert.equal(low.headline, 'The network is outside its limits before anything fails. No single outage makes it worse.');
  });

  it('trays held against one capacity only are partly checked', () => {
    const row = { tray_id: 'T-1', utilization: 0.4, utilizationSide: 'down', utilizationCombination: '2' };
    const answer = capacities => describeStudyAnswer('structuralCombinations', { mode: 'schedule', designMethod: 'LRFD', inputs: { spanLength_ft: 10, ...capacities }, trays: [row] });
    assert.equal(answer({ verticalCapacity_lbs_ft: 100, lateralCapacity_lbs_ft: 50 }).status, 'pass');
    const one = answer({ verticalCapacity_lbs_ft: 100 });
    assert.deepEqual([one.status, one.label], ['warn', 'Partly checked']);
    assert.match(one.headline, /The capacity sideways was not entered\./);
  });

  it('a duct cable without a load is not checked, instead of being at 0%', () => {
    const cables = checkDuctCables([{ tag: 'A', load: 100, screening: 200, finite: 180 }, { tag: 'B', load: null, screening: 200, finite: 180 }]);
    const answer = buildAnswer(describeDuctbank(cables, { withHeat: true }));
    assert.deepEqual([answer.status, answer.label], ['warn', 'Partly checked']);
    assert.match(answer.coverage.missed[0].reason, /no load/);
    assert.equal(checkDuctCables([{ tag: 'C', load: 0, screening: 200 }])[0].share, 0, 'a typed 0 is a load');
  });

  it('a relay that the harmonics hold back is not drawn past a line that it has to stay below', () => {
    const answer = describeStudyAnswer('differentialProtection', { inputs: { testCase: 'inrush' }, currents: { iOp: 5.57 }, tripResult: { trip: false, threshold: 0.7, marginPct: -690 }, harmonic: { restrain: true, secondPct: 25, fifthPct: 3 }, ctMismatch: { acceptable: true, mismatchPct: 1, nominalTap: 1 } });
    assert.equal(answer.status, 'pass');
    assert.equal(answer.measures[0].limitText, '');
    assert.match(answer.measures[0].note, /trips above 0\.70 pu, but the harmonics hold it back/);
  });

  it('a cable with fewer than one conductor is not checked in a tray', () => {
    const tray = count => ({ trayName: 'T', trayType: 'Ladder (50 % fill)', trayWidth: 24, trayDepth: 4, compartments: [{ id: 1, width: 24, depth: 4, label: '' }], cables: [{ tag: 'C-1', OD: 1.25, count, size: '#3 AWG', cableType: 'Power', zone: 1, parallelCount: 1, weight: 1.5 }] });
    assert.equal(buildAnswer(describeTrayFill(checkTray(tray('3')))).status, 'pass');
    ['', '0', '-5'].forEach(count => assert.equal(buildAnswer(describeTrayFill(checkTray(tray(count)))).status, 'na', count));
  });
}

/** Opens a page with its usual values, clears one field, or types something into it, and runs it. */
async function without(name, selector, typed = '') {
  const page = await openAlone(pageEntry(name));
  const tool = PAGES[name] || { press: { directburial: '#db-run-btn', groundgrid: '#ground-grid-form' }[name] };
  Object.entries(tool.type || {}).forEach(([id, value]) => page.type(id, value));
  tool.start?.(page);
  const field = page.document.querySelector(selector);
  field.value = typed;
  ['input', 'change'].forEach(type => field.dispatchEvent(new Event(type, { bubbles: true })));
  const control = page.document.querySelector(tool.press);
  (control.localName === 'form' ? control.querySelector('button[type="submit"]') || page.document.querySelector(`button[form="${control.id}"]`) : control).click();
  await page.wait(200);
  const message = page.document.querySelector('.field-message');
  return { message: message ? text(message) : '', badges: page.document.querySelectorAll('.answer__verdict').map(text) };
}

await runPageCases(import.meta.url, {
  // R alone gives a dip of 2.4% where R and X give 12.2%.
  async 'motor starting without the reactance'() {
    const { message, badges } = await without('motorStart', '.motor-x');
    assert.equal(message, 'Enter X as well, or use a fault current below.');
    assert.deepEqual(badges, []);
  },
  async 'lighting without the height of the plane or the loss factor'() {
    const { message, badges } = await without('lighting', '#workplane-height');
    assert.equal(message, 'Enter the height, 0 for the floor.');
    assert.match(badges[0], /Not checked/);
  },
  // The hidden 500 ft² took the place of the 3,142 ft² of the pipe, and the anodes lasted long enough.
  async 'cathodic protection without the diameter of the pipe'() {
    const { message } = await without('cathodicprotection', '#pipe-od');
    assert.equal(message, 'Enter the outside diameter of the pipe, above 0.');
  },
  // 0 circuits was taken as 1, and a cleared soil value came back as the page's own start value.
  async 'direct burial with 0 circuits'() {
    const none = await without('directburial', '#db-circuits', '0');
    assert.match(none.message, /^Circuits needed .*1 or more/);
    assert.deepEqual(none.badges, []);
  },
  async 'direct burial without the soil temperature'() {
    const soil = await without('directburial', '#db-soil-temp');
    assert.match(soil.message, /^Soil temperature .*empty/);
    assert.deepEqual(soil.badges, []);
  },
  // A blank soil temperature counted as 0 °C: 357 A instead of 315 A.
  async 'the cable thermal environment without the soil temperature'() {
    const { message, badges } = await without('cablethermalenv', '#ct-ambient-soil');
    assert.match(message, /^Soil ambient temperature .*empty/);
    assert.deepEqual(badges, []);
  },
  // Each of these kept the browser busy until it gave up.
  async 'a count that nobody can mean'() {
    for (const [name, field] of [['iec60287', '#n-cables'], ['cablethermalenv', '#ct-ncables'], ['groundgrid', '#nx']]) {
      const { message, badges } = await without(name, field, '1000000000');
      assert.match(message, /200|50 or/, name);
      assert.ok(badges.every(badge => /Not checked/.test(badge)), `${name}: ${badges}`);
    }
  },
  async 'generator sizing without the kW of a named load'() {
    const page = await openAlone(pageEntry('generatorsizing'));
    page.byId('add-load-btn').click();
    const rows = page.document.querySelectorAll('.load-kw').map(field => field.closest('tr'));
    [['Pumps', '250'], ['Chiller', '']].forEach(([label, kw], index) => { rows[index].querySelector('.load-label').value = label; rows[index].querySelector('.load-kw').value = kw; });
    page.document.querySelector('#gen-sizing-form button[type="submit"]').click();
    await page.wait(200);
    assert.equal(text(page.document.querySelector('.field-message')), 'Enter the kW of this load, or remove the row.');
    assert.equal(page.document.querySelectorAll('.answer').length, 0);
  },
});
