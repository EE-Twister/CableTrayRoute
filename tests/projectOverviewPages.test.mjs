/**
 * Home, the Dashboard and a report from a released package on the Project Workflow Core sample: one next step
 * everywhere, how far each step is, what each study answered, and study values in a released report.
 */
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { findNextStep } from '../analysis/nextStep.mjs';
import { packageGaps } from '../analysis/lifecyclePackage.mjs';
import { limitBarRows, nearestLimit } from '../analysis/answeredCases.mjs';
import { buildAnswer } from '../analysis/answerModel.mjs';
import { openAlone, openOnSample, runPageCases, text } from './helpers/samplePages.mjs';

const isChild = Boolean(process.send && process.argv[2]);
if (!isChild) {
  it('names the first critical blocker, then the first warning, in the order of the workflow', () => {
    const blockers = [
      { step: 'Design Basis', severity: 'warning', label: 'Set project design basis', detail: '', href: 'workflowdashboard.html#design-basis' },
      { step: 'Load List', severity: 'critical', label: 'Add load records', detail: '', href: 'loadlist.html' },
      { step: 'One-Line', severity: 'warning', label: 'Build the one-line', detail: '', href: 'oneline.html' },
      { step: 'Studies', severity: 'info', label: 'Run studies', detail: '', href: 'demandschedule.html' },
    ];
    assert.equal(findNextStep(blockers).id, 'loadList');
    assert.equal(findNextStep(blockers.filter(item => item.severity !== 'critical')).id, 'designBasis');
    assert.deepEqual([findNextStep(blockers.slice(2)).id, findNextStep(blockers.slice(2)).autoBuild], ['oneLineDiagram', true]);
    assert.equal(findNextStep(blockers.slice(3)).severity, 'success', 'something that is only for information is no next step');
  });

  it('compares a study with its own limit, and only where a percentage means something', () => {
    // 1.71 of 3% is 57% of the limit.
    const near = nearestLimit(buildAnswer({ headline: '', measures: [{ label: 'Drop', value: 1.71, unit: '%', max: 3 }, { label: 'Path', value: null, max: 5 }] }));
    assert.equal(Math.round(near.percent), 57);
    assert.equal(nearestLimit(buildAnswer({ headline: '', measures: [{ label: 'Voltage', value: 1.0, min: 0.95, max: 1.05 }, { label: 'Load', value: 12 }] })), null);
    const bars = limitBarRows([{ study: 'Voltage Drop', case: 'Case 1', shown: 'Yes', nearest: near, answer: 'x' }, { study: 'Battery', case: 'GEN-1', shown: '', state: 'Out of date', why: 'Run it again.', answer: 'Withheld', nearest: null }]);
    assert.deepEqual(bars.map(bar => [bar.label, bar.missing || false]), [['Voltage Drop', false], ['Battery, GEN-1', true]]);
  });

  it('says what an older package never kept', () => {
    assert.equal(packageGaps({ projectSnapshot: { studies: { arcFlash: { a: 1 } }, studyAssessments: {}, loads: [], drcRun: {} } }).length, 0);
    assert.match(packageGaps({ projectSnapshot: { studies: { arcFlash: { a: 1 } }, loads: [], drcRun: {} } })[0], /study values are withheld\. Release the project again/);
  });
}

const dashboard = { html: 'workflowdashboard.html', scripts: ['src/workflowDashboard.js'] };

await runPageCases(import.meta.url, {
  async dashboard() {
    const page = await openOnSample(dashboard);
    await page.wait(400);
    const { byId, document } = page;
    assert.deepEqual(page.problems, []);
    const { buildWorkflowCoreDiagnostics, buildGuidedWorkflowRunner } = await import('../analysis/projectWorkflowCore.mjs');
    const { readWorkflowProject } = await import('../src/workflowProject.js');
    const { nextAction } = buildWorkflowCoreDiagnostics(readWorkflowProject());
    assert.match(text(byId('dashboard-next-action-strip')), new RegExp(`Next action: ${nextAction.label}`));
    assert.equal(text(document.querySelector('.guided-workflow-current strong')), nextAction.label, 'the guided list names the same step');
    assert.equal(buildGuidedWorkflowRunner(readWorkflowProject()).currentStep.href, nextAction.href);
    // The other view doesn't hide it.
    page.type('dashboard-focus-select', 'routing');
    await page.wait(100);
    assert.match(text(byId('dashboard-next-action-strip')), new RegExp(`Next action: ${nextAction.label}`));
    assert.ok(byId('dashboard-design-basis-btn'), 'the Design Basis button is there in both views');
    // The flow: eight steps, each with its count and state in words.
    const steps = document.querySelectorAll('.flow-step').map(text);
    assert.equal(steps.length, 8);
    assert.match(steps[3], /^Cables 14 cables ✓ Done$/);
    assert.match(steps[5], /^Routing 14 cables routed/);
    // Each study that has a result says what it answered.
    const answers = document.querySelectorAll('.dash-study-answer').map(text);
    assert.ok(answers.length >= 1);
    assert.ok(answers.every(line => line.length > 20), answers.join('\n'));
  },

  async 'dashboard with nothing in it'() {
    const page = await openAlone(dashboard);
    assert.match(text(page.byId('dashboard-next-action-strip')), /Next action: Add equipment records/);
    assert.equal(text(page.document.querySelector('.guided-workflow-current strong')), 'Add equipment records');
    const steps = page.document.querySelectorAll('.flow-step').map(text);
    assert.match(steps[0], /Equipment None yet – Not started\. Next step\./);
    assert.match(steps[3], /Cables None yet – Not started/);
  },

  async submittal() {
    const page = await openOnSample({ html: 'submittal.html', scripts: ['site.js', 'src/pages/submittal.js'] });
    const { byId, document } = page;
    const lines = () => document.querySelectorAll('.submittal-contents tbody tr').map(text);
    assert.match(text(byId('submittal-readiness')), /Not ready|Check before you send/);
    assert.match(lines()[1], /^Cable Schedule ?14 ?✓ ?Ready/);
    byId('preview-btn').click();
    await page.wait(50);
    const preview = byId('submittal-preview');
    const cables = preview.querySelectorAll('section').find(section => section.getAttribute('aria-label') === 'Cable Schedule');
    const pump = cables.querySelectorAll('tbody tr').map(row => row.querySelectorAll('td').map(text)).find(row => row[0] === 'CBL-MCC-PMP-101');
    // Typed rows and samples alike: from, to, rating, conductors, size, insulation and length are no longer blank.
    assert.deepEqual([pump[1], pump[2], pump[4], pump[6], pump[7], pump[8], pump[9], pump[11]], ['MCC-101', 'PMP-101', 'Not chosen', '600', '3', '#4 AWG', 'THHN', '95']);
    assert.ok(preview.querySelectorAll('.viz-bar').length >= 3, 'tray fill as bars');
    assert.doesNotMatch(text(preview), /missing-catalog|Catalog Governance Warnings/);
    assert.match(text(preview), /Status ?Draft/);
    // Issued with open items asks first.
    byId('sub-package-status').value = 'issued';
    byId('save-package-record-btn').click();
    await page.wait(50);
    assert.match(text(document.body), /Issue this package with open items\?/);
    assert.equal(page.store.getDeliverableArtifacts().filter(item => item.type === 'submittal').length, 0);
    assert.deepEqual(page.problems, []);
  },

  async 'submittal with nothing in it'() {
    const page = await openAlone({ html: 'submittal.html', scripts: ['site.js', 'src/pages/submittal.js'] });
    assert.match(text(page.byId('submittal-readiness')), /Nothing to send ?The package is empty/);
  },

  async home() {
    const page = await openOnSample({ html: 'index.html', scripts: ['src/index.js'] });
    await page.wait(900);
    assert.deepEqual(page.problems, []);
    assert.equal(page.byId('home-project-state').hidden, false);
    const numbers = page.byId('home-headlines').querySelectorAll('li').map(text);
    assert.match(numbers[0], /^Demand load [\d.]+ kW/);
    assert.match(numbers[1], /^Fullest tray \d+% of its limit/);
    assert.equal(numbers.length, 5);
    assert.equal(page.byId('home-flow').querySelectorAll('.flow-step').length, 8);
    assert.equal(page.document.querySelectorAll('.job-tile').length, 12);
  },

  async 'home names the studies it counts'() {
    const page = await openOnSample({
      html: 'index.html', scripts: ['src/index.js'],
      change: store => store.setStudies({ demandSchedule: { rows: [{ tag: 'A' }] }, voltageDropStudy: { results: [{ tag: 'A', dropPct: 1, limitPct: 3, evaluated: true, voltageV: 480 }] } }),
    });
    await page.wait(900);
    // It said "0 of 1" and then named two, because the Demand Schedule was not counted.
    const step = page.byId('home-flow').querySelectorAll('.flow-step').map(text).find(words => /Studies/.test(words));
    assert.match(step, /0 of 2 studies current/);
    assert.match(step, /not confirmed: Demand Schedule, Voltage Drop[^,]*\./);
  },

  async 'home without a project'() {
    const page = await openAlone({ html: 'index.html', scripts: ['src/index.js'] });
    await page.wait(200);
    assert.equal(page.byId('home-project-state').hidden, true, 'no strip of zeros');
  },

  async 'a released package keeps its study values'() {
    let id = '';
    const page = await openOnSample({
      html: 'projectreport.html', scripts: ['src/projectreport.js'],
      change: async store => {
        const save = (key, result) => store.saveStudyResult(key, result, store.captureStudyRunContext(key, { inputs: { load: 10 }, options: {} }));
        store.setStudies({});
        save('voltageStability', { summary: { targetBusId: 'BUS-A', operatingLoadMW: 10, maxLoadMW: 14, loadabilityMarginMW: 4, loadabilityMarginPct: 40, reactiveMarginMvar: 3, pvPointCount: 9, qvPointCount: 9 }, warnings: [] });
        const { readReleaseData } = await import('../src/releasePackage.mjs');
        const { buildLifecyclePackage } = await import('../analysis/lifecyclePackage.mjs');
        const released = buildLifecyclePackage({ revisionLabel: 'A' }, readReleaseData());
        const old = buildLifecyclePackage({ revisionLabel: 'Old' }, { studies: store.getStudies() });
        store.addLifecyclePackage(released);
        store.addLifecyclePackage(old);
        id = released.id;
        location.search = `?pkg=${id}`;
        // The project moves on after the release.
        store.setCables(store.getCables().map(cable => ({ ...cable, length: 999 })));
      },
    });
    assert.equal(page.store.getStudyAssessments().voltageStability.eligible, false, 'out of date in the project of today');
    page.byId('rpt-generate-btn').click();
    await page.wait(200);
    assert.deepEqual(page.problems, []);
    const section = page.byId('rpt-voltageStability');
    assert.doesNotMatch(text(section), /[{}]|"/, 'no program text');
    assert.ok(section.querySelectorAll('td').map(text).includes('14'), '10 MW and a margin of 4 MW');
    assert.doesNotMatch(text(section), /withheld until the study is run again/);
    assert.doesNotMatch(text(page.byId('rpt-lifecycle-banner')), /withheld/);
    // The design rule check of the release is in it.
    assert.ok(page.document.getElementById('rpt-drc'));
    const old = page.store.getLifecyclePackages().find(item => item.revisionLabel === 'Old');
    page.type('rpt-lifecycle-pkg-select', old.id);
    page.byId('rpt-generate-btn').click();
    await page.wait(200);
    assert.match(text(page.byId('rpt-lifecycle-banner')), /study values are withheld\. Release the project again/);
    assert.match(text(page.byId('rpt-voltageStability')), /withheld/i);
  },
});
