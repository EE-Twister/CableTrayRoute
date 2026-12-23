/**
 * Cases of a study in the report, the submittal, a released package and on the
 * Dashboard, through the real page scripts. Each page opens in a process of its own.
 */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { otherCasesSheet } from '../analysis/studyCaseReport.mjs';

const PAGES = {
  projectreport: { html: 'projectreport.html', scripts: ['src/projectreport.js'] },
  submittal: { html: 'submittal.html', scripts: ['site.js', 'src/pages/submittal.js'] },
  workflowdashboard: { html: 'workflowdashboard.html', scripts: ['src/workflowDashboard.js'] }
};
// The shape the Voltage Stability page saves. Margin in % of the operating load: 4 of 10 MW is 40 %, 7 of 20 MW is 35 %.
const stability = (load, margin) => ({
  summary: { targetBusId: 'BUS-A', operatingLoadMW: load, maxLoadMW: load + margin, loadabilityMarginMW: margin, loadabilityMarginPct: 100 * margin / load, reactiveMarginMvar: 3, pvPointCount: 9, qvPointCount: 9 },
  warnings: []
});

/** Voltage stability for "Normal feed" (reviewed) and "Tie closed" (active); a generator in one unnamed case. */
async function seed(store, { stale = false, released = false } = {}) {
  const cases = await import('../src/studyCaseStore.mjs');
  const { caseSetForStudy, setShownCase } = await import('../src/studyCases.mjs');
  const save = (key, result, inputs) => store.saveStudyResult(key, result, store.captureStudyRunContext(key, { inputs, options: {} }));
  store.createNewProject('Plant');
  const set = caseSetForStudy('voltageStability');
  setShownCase(set.id, 'case-1');
  save('voltageStability', stability(10, 4), { load: 10 });
  store.setStudyApproval('voltageStability', { status: 'approved', reviewedBy: 'D <K>' });
  cases.describeCase(set, 'case-1', { name: 'Normal feed <1>', note: 'Both $& mains' });
  const next = await cases.createCase(set, { name: 'Tie closed' });
  if (stale) store.setCables([{ id: 'C1', tag: 'CBL-1', length: 10 }]);
  setShownCase(set.id, next.active);
  save('voltageStability', stability(20, 7), { load: 20 });
  save('generatorSizing', { selectedSizeKw: 350 }, { kw: 300 });
  store.setItem('workflowDashboardFocus', 'full');
  if (released) {
    const { buildLifecyclePackage } = await import('../analysis/lifecyclePackage.mjs');
    const { buildStudyCaseRows } = await import('../analysis/studyCaseView.mjs');
    const lifecycle = buildLifecyclePackage({ revisionLabel: 'A' }, { studies: store.getStudies(), studyCaseRows: buildStudyCaseRows(cases.getStudiesForReport()) });
    store.addLifecyclePackage(lifecycle);
    location.search = `?pkg=${lifecycle.id}`;
    cases.describeCase(set, next.active, { name: 'Renamed later' });
  }
}

async function inChild(name, options) {
  const { openBlankPage } = await import('./helpers/blankPage.mjs');
  const page = await openBlankPage({ ...PAGES[name], project: 'Plant', before: store => seed(store, options) });
  await page.wait(200);
  // The Dashboard listens on the window, where the event also arrives in a browser.
  if (name === 'workflowdashboard') { dispatchEvent(new Event('DOMContentLoaded')); await page.wait(300); }
  const store = await import('../dataStore.mjs');
  const sheets = {};
  globalThis.XLSX = { utils: { aoa_to_sheet: rows => rows }, writeFile: book => Object.assign(sheets, book.Sheets) };
  const text = node => node.textContent.replace(/\s+/g, ' ').trim();
  const out = { problems: page.problems };
  if (name === 'projectreport') {
    page.byId('rpt-generate-btn').click();
    await page.wait(100);
    const preview = page.byId('report-preview');
    out.offered = page.byId('rpt-sec-studyCases').dataset.available;
    out.html = preview.innerHTML;
    out.sections = preview.querySelectorAll('section').map(node => ({ id: node.id, heading: node.querySelector('h2') ? text(node.querySelector('h2')) : '', text: text(node), cells: node.querySelectorAll('td').map(text) }));
  } else if (name === 'submittal') {
    page.byId('preview-btn').click();
    await page.wait(50);
    out.sections = page.byId('submittal-preview').querySelectorAll('section').map(node => ({ heading: node.querySelector('h2') ? text(node.querySelector('h2')) : '', text: text(node), rows: node.querySelectorAll('tbody tr').map(row => row.querySelectorAll('td').map(text)) }));
    page.byId('export-xlsx-btn').click();
    await page.wait(50);
    page.byId('sec-study-cases').checked = false;
    page.byId('preview-btn').click();
    out.without = text(page.byId('submittal-preview'));
  } else {
    out.studies = page.byId('studies-summary').querySelectorAll('.dash-study-item').map(node => ({
      name: text(node.querySelector('.dash-study-name')), badge: text(node.querySelector('.dash-badge-text')), cases: node.querySelector('.dash-study-cases') ? text(node.querySelector('.dash-study-cases')) : ''
    }));
    out.page = text(page.document.body);
    const { buildLifecyclePackage } = await import('../analysis/lifecyclePackage.mjs');
    const { buildStudyCaseRows } = await import('../analysis/studyCaseView.mjs');
    const { getStudiesForReport } = await import('../src/studyCaseStore.mjs');
    const released = buildLifecyclePackage({ revisionLabel: 'A' }, { studies: store.getStudies(), studyCaseRows: buildStudyCaseRows(getStudiesForReport()) });
    out.released = released.projectSnapshot.studyCaseRows;
  }
  out.sheets = sheets;
  process.stdout.write(JSON.stringify(out), () => process.exit(0));
}

const [, self, page, options] = process.argv;
if (page && PAGES[page]) {
  await inChild(page, JSON.parse(options)).catch(error => {
    process.stderr.write(String(error?.stack || error));
    process.exit(1);
  });
}
else {
  const open = async (name, choices = {}) => JSON.parse((await promisify(execFile)(process.execPath, [...process.execArgv, self || fileURLToPath(import.meta.url), name, JSON.stringify(choices)], { maxBuffer: 64e6 })).stdout);

  describe('cases of a study', () => {
    it('are listed in the report, and each is printed after the active one', async () => {
      const report = await open('projectreport');
      assert.deepEqual(report.problems, []);
      assert.equal(report.offered, 'true');
      const ids = report.sections.map(section => section.id).filter(id => id.startsWith('rpt-voltageStability'));
      assert.deepEqual(ids, ['rpt-voltageStability', 'rpt-voltageStability-case-2']);
      const [active, other] = ids.map(id => report.sections.find(section => section.id === id));
      assert.equal(active.heading, 'Voltage Stability');
      assert.match(active.text, /Voltage Stability: Tie closed \(active case\)/);
      assert.ok(active.cells.includes('27'), '20 MW and a margin of 7 MW');
      assert.ok(!active.cells.includes('14'));
      assert.equal(other.heading, 'Voltage Stability: Normal feed <1>', 'a name is text, not markup');
      assert.match(other.text, /Both \$& mains/);
      assert.ok(other.cells.includes('14'), '10 MW and a margin of 4 MW');
      assert.match(other.text, /Reviewed by: D <K>/, 'with its own review');
      const list = report.sections.find(section => section.id === 'rpt-studyCases');
      assert.equal(list.heading, 'Study Results by Case');
      assert.ok(list.text.indexOf('Tie closed') < list.text.indexOf('Normal feed'), 'the active case first');
      assert.match(list.text, /Generator Sizing, Case 1\. active case/, 'also a study without a section of its own');
      assert.match(list.text, /Tie closed\. active case.*?Load margin 35%/s);
      assert.match(list.text, /Normal feed <1>.*?Load margin 40%/s);
    });

    it('have a workbook sheet of their own', () => {
      const section = { rows: [{ bus: 'A', margin: 7 }], otherCases: [{ name: 'Normal feed', section: { rows: [{ bus: 'A', margin: 4 }, { bus: 'B', margin: 5 }] } }] };
      assert.deepEqual(otherCasesSheet(section, ['bus', 'margin'], 'VoltageStability'), {
        sheetName: 'VoltageStability-OtherCases', aoa: [['case', 'bus', 'margin'], ['Normal feed', 'A', 4], ['Normal feed', 'B', 5]]
      });
      assert.equal(otherCasesSheet({ rows: [] }, ['bus'], 'X'), null);
      assert.ok(otherCasesSheet(section, ['bus'], 'x'.repeat(31)).sheetName.length <= 31, 'a sheet name Excel accepts');
    });

    it('that are out of date are named, and their numbers withheld', async () => {
      const report = await open('projectreport', { stale: true });
      const other = report.sections.find(section => section.id === 'rpt-voltageStability-case-2');
      assert.ok(!other.cells.includes('14'));
      const list = report.sections.find(section => section.id === 'rpt-studyCases').text;
      assert.match(list, /Normal feed <1>.*?Withheld ?Out of date/);
      assert.match(list, /Results withheld because they are not current:? ?1/);
    });

    it('stand in a released package as they were on its release', async () => {
      const report = await open('projectreport', { released: true });
      assert.deepEqual(report.problems, []);
      const list = report.sections.find(section => section.id === 'rpt-studyCases').text;
      assert.match(list, /Voltage Stability, Tie closed\. active case/);
      assert.doesNotMatch(list, /Renamed later/);
    });

    it('are in the submittal and its workbook', async () => {
      const submittal = await open('submittal');
      assert.deepEqual(submittal.problems, []);
      const { rows } = submittal.sections.find(section => section.heading === 'Study Results by Case');
      assert.deepEqual(rows.map(row => row.slice(0, 3)), [['Generator Sizing', 'Case 1', 'Yes'], ['Voltage Stability', 'Tie closed', 'Yes'], ['Voltage Stability', 'Normal feed <1>', '']]);
      assert.match(rows[0][3], /350 kW/);
      assert.equal(submittal.sheets['Study Cases'].length, 4);
      assert.doesNotMatch(submittal.without, /Study Results by Case/);
    });

    it('are counted on the Dashboard and go with a released package', async () => {
      const dashboard = await open('workflowdashboard', { stale: true });
      assert.deepEqual(dashboard.problems, []);
      const study = name => dashboard.studies.find(entry => entry.name === name);
      assert.deepEqual(study('Voltage Stability'), { name: 'Voltage Stability', badge: 'Run', cases: 'Tie closed is the active case. 2 cases: 1 current, 1 out of date.' });
      assert.deepEqual(study('Generator Sizing'), { name: 'Generator Sizing', badge: 'Run', cases: '' });
      assert.deepEqual(study('Battery / UPS Sizing'), { name: 'Battery / UPS Sizing', badge: 'Not run', cases: '' });
      assert.match(dashboard.page, /2 of 45 studies have a saved result\. 1 need/);
      assert.deepEqual(dashboard.released.map(row => [row.case, row.state]), [['Case 1', 'Current'], ['Tie closed', 'Current'], ['Normal feed <1>', 'Out of date']]);
    });
  });
}
