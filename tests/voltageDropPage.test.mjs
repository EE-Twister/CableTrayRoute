/**
 * The Voltage Drop page as a person sees it, on the gallery sample and with no project open. Each opens in a
 * process of its own, because the app's modules keep the page's state.
 */
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import fs from 'node:fs';
import { it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { findLayoutProblems } from '../src/components/svgLayoutCheck.mjs';

const page = { html: 'voltagedropstudy.html', scripts: ['src/voltagedropstudy.js'] };
const text = element => element.textContent.replace(/\s+/g, ' ').trim();

const cases = {
  async project() {
    const { openBlankPage } = await import('./helpers/blankPage.mjs');
    let store;
    const opened = await openBlankPage({
      ...page, project: 'Core sample',
      before: async dataStore => {
        store = dataStore;
        const { migrateSampleProject, sampleProjectToImportPayload } = await import('../analysis/sampleGallery.mjs');
        dataStore.importProject(sampleProjectToImportPayload(migrateSampleProject(JSON.parse(fs.readFileSync(new URL('../samples/project-workflow-core.json', import.meta.url), 'utf8')))));
        dataStore.setStudies({});
        // Without the power of the second pump, its two cables and their feeder have no current.
        dataStore.setLoads(dataStore.getLoads().map(load => (load.tag === 'PMP-102' ? { ...load, kw: '' } : load)));
      },
    });
    const { document, byId } = opened;
    assert.match(text(byId('voltage-drop-readiness')), /Ready to run/);
    byId('run-btn').click();
    await opened.wait(30);
    // The answer, in words, with what was left out.
    assert.equal(text(document.querySelector('.answer__headline')), 'The 11 cables that were checked are within the limit. The highest drop of a power cable is 0.82%, limit 3%.');
    assert.match(text(document.querySelector('.answer .viz-badge')), /Partly checked$/);
    assert.match(text(byId('summary')), /11 of 14 cables were checked\. 3 were not\./);
    assert.match(text(byId('summary')), /Limit for one cable: 3% From the design basis/, 'the sample has one');
    // A path was never checked as a whole, which used to read 0.00%.
    assert.doesNotMatch(text(byId('summary')), /0\.00 ?%/);
    assert.match(text(byId('summary')), /Highest drop in a control cable 1\.97% CTL-MCC2-FAN-101/);
    // Partial results are kept and can be exported.
    const saved = store.getStudies().voltageDropStudy;
    assert.equal(saved.summary.evaluated, 11);
    assert.equal(store.getStudyAssessments().voltageDropStudy.eligible, false, 'reports still hold it back');
    assert.equal(byId('export-btn').disabled, false);
    assert.match(text(byId('voltage-drop-readiness')), /Partial result: 11 of 14 cables/);
    // Every cable has a bar, the unchecked ones an empty one with the reason.
    assert.equal(document.querySelectorAll('.viz-bars > li').length, 14);
    assert.equal(document.querySelectorAll('.viz-bar__track--missing').length, 3);
    assert.match(text(document.querySelector('.viz-bars')), /Not checked: no current/);
    // The verdict and the size stand beside the name.
    assert.deepEqual([...document.querySelectorAll('.results-table thead th')].slice(0, 5).map(text), ['Cable', 'Cable status', 'Drop (%)', 'Limit (%)', 'Larger size']);
    // Its conduit in the Raceway Schedule is RMC, so the steel column of Table 9 counts and not PVC (0.28%).
    // The path of a chosen cable, and where its values come from.
    opened.type('voltage-path-cable', 'CBL-MCC-PMP-101');
    const path = text(byId('voltage-path'));
    assert.match(path, /SWBD-101 to PMP-101\. Voltage drop: CBL-SWBD-MCC-101 not checked, CBL-MCC-PMP-101 0\.29%\. The voltage at the end is not known\./);
    const legs = [...document.querySelectorAll('.vd-leg')].map(text);
    assert.match(legs[0], /Current – ?Missing/);
    assert.match(legs[1], /Current 28\.6 A From Load List/);
    assert.match(legs[1], /Length 95 ft From Cable Schedule/);
    assert.match(legs[0], /Power factor 0\.90 Default/, 'nobody entered it');
    assert.match(legs[1], /Power factor 0\.85 From Load List/, 'the motor it feeds has one');
    // With the feeder's current the whole path is known: 0.19 + 0.28 = 0.47%.
    store.setCables(store.getCables().map(cable => (cable.tag === 'CBL-SWBD-MCC-101' ? { ...cable, est_load: 77.6 } : cable)));
    byId('run-btn').click();
    await opened.wait(30);
    assert.equal(byId('voltage-path-cable').value, 'CBL-MCC-PMP-101', 'the choice stays after a run');
    assert.match(text(byId('voltage-path')), /In all 0\.4[89]% of the 5% limit/);
    // The design basis limit is used and named.
    store.setDesignBasis({ sizingDefaults: { voltageDropLimitPct: 1.5 } });
    byId('run-btn').click();
    await opened.wait(30);
    assert.match(text(byId('summary')), /Limit for one cable: 1\.5% From the design basis/);
    assert.match(text(document.querySelector('.answer .viz-badge')), /Fails$/);
    assert.deepEqual(opened.problems, []);
  },

  async outdated() {
    const { openBlankPage } = await import('./helpers/blankPage.mjs');
    const { document, problems } = await openBlankPage({
      ...page, project: 'Core sample',
      before: async dataStore => {
        const { migrateSampleProject, sampleProjectToImportPayload } = await import('../analysis/sampleGallery.mjs');
        const { runVoltageDropStudy } = await import('../analysis/voltageDropStudy.mjs');
        dataStore.importProject(sampleProjectToImportPayload(migrateSampleProject(JSON.parse(fs.readFileSync(new URL('../samples/project-workflow-core.json', import.meta.url), 'utf8')))));
        dataStore.setStudies({});
        dataStore.saveStudyResult('voltageDropStudy', runVoltageDropStudy(dataStore.getCables(), { loads: dataStore.getLoads() }), dataStore.captureStudyRunContext('voltageDropStudy', { inputs: {}, options: {}, dependencies: [] }));
        dataStore.setCables(dataStore.getCables().map(cable => (cable.tag === 'CBL-MCC-PMP-101' ? { ...cable, length: 1200, length_ft: 1200 } : cable)));
      },
    });
    // Bars, table, path and counts of the old run carried a green Pass, also on the cable that fails now.
    const main = document.querySelector('main');
    assert.equal(main.querySelectorAll('#results .viz-badge--pass, #summary .viz-badge--pass, #voltage-path .viz-badge--pass, #results .status-pass').length, 0);
    assert.equal([...main.querySelectorAll('#results td.status-cell')].every(cell => /Out of date/.test(text(cell))), true);
    assert.equal(main.querySelectorAll('#results .viz-bar--na').length, 14);
    assert.deepEqual(problems, []);
  },

  async blank() {
    const { openBlankPage } = await import('./helpers/blankPage.mjs');
    const opened = await openBlankPage(page);
    const answer = () => text(opened.document.querySelector('.answer'));
    assert.match(answer(), /Not checked There are no cables to check\. NextAdd cables in the Cable Schedule/);
    opened.byId('run-btn').click();
    await opened.wait(20);
    assert.match(answer(), /There are no cables to check/);
    assert.equal(opened.document.querySelector('.answer__step').getAttribute('href'), 'cableschedule.html');
    assert.equal(opened.byId('export-btn').disabled, true);
    assert.equal(opened.byId('voltage-path').hidden, true);
    assert.deepEqual(opened.fired('ctr:project-required'), []);
  },
};

if (process.argv[2] in cases) {
  try {
    await cases[process.argv[2]]();
    process.exit(0);
  } catch (error) {
    process.stderr.write(`${error.stack}\n`);
    process.exit(1);
  }
}

const inOwnProcess = name => new Promise((resolve, reject) => {
  const child = fork(fileURLToPath(import.meta.url), [name], { silent: true });
  let output = '';
  child.stderr.on('data', data => { output += data; });
  child.on('exit', code => (code === 0 ? resolve() : reject(new Error(output || `exit ${code}`))));
});

it('answers, draws the path and keeps a partial result in a project', () => inOwnProcess('project'));
it('gives no Pass to a result that is out of date', () => inOwnProcess('outdated'));
it('says where to start when there are no cables and no project', () => inOwnProcess('blank'));

it('draws a path of up to eight cables on a phone without words running into each other', async () => {
  const { narrowestPath, pathNode, voltagePath, placeKind } = await import('../src/voltage-drop/pathView.mjs');
  const { runVoltageDropStudy } = await import('../analysis/voltageDropStudy.mjs');
  for (const count of [1, 2, 3, 5, 8]) {
    for (const length of [40, 400, 2500]) {
      const cables = Array.from({ length: count }, (_, index) => ({
        tag: `CBL-LONG-NAME-${index + 1}`, from_tag: index ? `SWITCHBOARD-${index}` : 'UTILITY-1', to_tag: `SWITCHBOARD-${index + 1}`,
        conductor_size: '4/0 AWG', operating_voltage: 480, length, phases: 3, est_load: length === 40 && index === 1 ? '' : 200 - index,
      }));
      const { results } = runVoltageDropStudy(cables);
      const path = voltagePath(results, `CBL-LONG-NAME-${count}`);
      assert.equal(path.legs.length, count);
      assert.ok(narrowestPath(path) <= 320 || count > 3, 'up to three cables fit a phone, a longer path scrolls');
      for (const width of [280, 320, 500, 900].map(item => Math.max(item, narrowestPath(path)))) assert.deepEqual(findLayoutProblems(pathNode(path, { width })), [], `${count} cables of ${length} ft at ${width} px`);
    }
  }
  assert.equal(voltagePath([], 'x'), null);
  assert.deepEqual([placeKind('P-1', { loads: [{ tag: 'P-1', description: 'Feed pump' }] }, true), placeKind('X', { components: [{ ref: 'X', type: 'transformer' }] }, false), placeKind('?', {}, true)], ['motor', 'transformer', 'bus']);
});

it('adds the drops along a path', async () => {
  const { voltagePath } = await import('../src/voltage-drop/pathView.mjs');
  const row = (tag, from, to, dropPct, more = {}) => ({ tag, from, to, dropPct, evaluated: dropPct !== null, voltageV: 480, status: 'pass', limitPct: 3, combinedLimitPct: 5, combinedStatus: 'pass', topologyStatus: 'radial', pathTags: ['F', 'B'], ...more });
  const path = voltagePath([row('F', 'SWBD', 'MCC', 1), row('B', 'MCC', 'M', 2)], 'B');
  // 480 V less 1% is 475.2 V, less 3% is 465.6 V.
  assert.deepEqual(path.points.map(point => Math.round(point.volts * 10) / 10), [480, 475.2, 465.6]);
  assert.equal(path.limitPct, 5);
  const open = voltagePath([row('F', 'SWBD', 'MCC', null), row('B', 'MCC', 'M', 2)], 'B');
  assert.deepEqual([open.complete, open.status, open.points[2].volts], [false, 'na', null], 'after a cable that was not checked nothing is known');
  const unclear = voltagePath([row('F', 'SWBD', 'MCC', 1), row('B', 'MCC', 'M', 2, { topologyStatus: 'ambiguous-parent', topologyWarning: 'Two cables arrive.' })], 'B');
  assert.deepEqual([unclear.legs.length, unclear.problem], [1, 'Two cables arrive.']);
});

it('links the cables of the drawing only where they are in the Cable Schedule', async () => {
  const { pathNode, voltagePath } = await import('../src/voltage-drop/pathView.mjs');
  const { toMarkup } = await import('../src/components/svgKit.mjs');
  const shown = voltagePath([{ tag: 'BR-1', from: 'MCC', to: 'P-1', dropPct: 2, evaluated: true, voltageV: 480, status: 'pass', limitPct: 3, topologyStatus: 'radial', pathTags: ['BR-1'] }], 'BR-1');
  assert.match(toMarkup(pathNode(shown, { width: 700 })), /<a href="cableschedule\.html\?highlight=BR-1/);
  assert.doesNotMatch(toMarkup(pathNode(shown, { width: 700, linked: false })), /cableschedule/);
});
