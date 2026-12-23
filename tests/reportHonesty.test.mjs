/**
 * The Project Report, the Submittal and a released package say what is true of the result they print.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { it } from 'node:test';
import { REVIEW_BEFORE_RUN, REVIEW_NOT_CURRENT, reviewProblem } from '../analysis/studyReview.mjs';
import { describeStudyChanges } from '../analysis/studyChanges.mjs';
import { openOnSample, runPageCases, text } from './helpers/samplePages.mjs';

if (!(process.send && process.argv[2])) {
  it('knows when a review belongs to an earlier run', () => {
    const run = day => ({ capturedAt: `${day}T10:00:00.000Z` });
    const old = { status: 'reviewed', reviewedBy: 'A. Reviewer', approvedAt: '2026-07-16' };
    assert.equal(reviewProblem(old, run('2026-12-01')), REVIEW_BEFORE_RUN);
    assert.equal(reviewProblem(old, run('2026-07-16')), '', 'the same day may be before or after');
    assert.equal(reviewProblem(old, null, { eligible: false }), REVIEW_NOT_CURRENT);
    const kept = { ...old, reviewedRun: run('2026-07-16').capturedAt };
    assert.equal(reviewProblem(kept, run('2026-07-16'), { eligible: true }), '');
    assert.equal(reviewProblem(kept, { capturedAt: '2026-07-16T11:00:00.000Z' }, { eligible: true }), REVIEW_BEFORE_RUN);
    assert.equal(reviewProblem({ status: 'pending', reviewedBy: '' }, run('2026-12-01')), '', 'nobody has reviewed it');
  });

  it('keeps a review dated by the clock here when it is a day further in UTC', () => {
    const before = process.env.TZ;
    process.env.TZ = 'America/Chicago';
    try {
      // Run at 7:30 PM on December 22 in Chicago, and reviewed that day. Before: "The study was run again after this review".
      const review = { status: 'reviewed', reviewedBy: 'A. Reviewer', approvedAt: '2026-12-22' };
      assert.equal(reviewProblem(review, { capturedAt: '2026-12-23T01:30:00.000Z' }), '');
      assert.equal(reviewProblem(review, { capturedAt: '2026-12-23T15:00:00.000Z' }), REVIEW_BEFORE_RUN);
    } finally {
      if (before === undefined) delete process.env.TZ; else process.env.TZ = before;
    }
  });

  it('says that a later run gave no result', () => {
    const current = { present: true, freshness: 'current', eligible: true, provenance: { capturedAt: '2026-12-01T10:00:00.000Z' } };
    assert.equal(describeStudyChanges(current).text, 'Up to date.');
    assert.match(describeStudyChanges({ ...current, provenance: { ...current.provenance, failedRunAt: '2026-12-02T12:00:00.000Z' } }).text, /^Up to date\. A later run on Dec 2, 2026 gave no usable result, so this is the last result that could be used\.$/);
  });

  it('makes every file from a fresh report', () => {
    // Before: XLSX, HTML, JSON and the snapshot used the last preview, also after the sections, the cover, the project
    // or the released package had changed.
    const source = fs.readFileSync(new URL('../src/projectreport.js', import.meta.url), 'utf8');
    assert.doesNotMatch(source, /if \(!lastPkg\)/);
    for (const file of ['exportXLSX(', 'exportHTML(', 'exportJSON(']) assert.ok(source.includes(`if (generatePreview()) ${file}lastPkg`), file);
  });
}

const stable = margin => ({ summary: { targetBusId: 'BUS-A', operatingLoadMW: 10, maxLoadMW: 10 + margin, loadabilityMarginMW: margin, loadabilityMarginPct: margin * 10, reactiveMarginMvar: 3, pvPointCount: 9, qvPointCount: 9 }, warnings: [] });
const save = (store, key, result) => store.saveStudyResult(key, result, store.captureStudyRunContext(key, { inputs: { load: 10 }, options: {} }));
const report = { html: 'projectreport.html', scripts: ['src/projectreport.js'] };
const generate = async page => { page.byId('rpt-generate-btn').click(); await page.wait(200); };
const pause = () => new Promise(resolve => { setTimeout(resolve, 5); });

await runPageCases(import.meta.url, {
  async 'a review and the run after it'() {
    const page = await openOnSample({
      ...report,
      change: async store => {
        save(store, 'voltageStability', stable(4));
        store.setStudyApproval('voltageStability', { status: 'pending', reviewedBy: 'A. Reviewer', approvedAt: '2026-12-01', note: '' });
      },
    });
    await generate(page);
    const section = () => text(page.byId('rpt-voltageStability'));
    assert.match(section(), /Reviewed by: A\. Reviewer/);
    assert.doesNotMatch(section(), /new review/);
    // The sample's own reviews stand over results with no record of their run.
    assert.match(text(page.byId('rpt-arcFlash')), /Needs a new review Reviewed by: Sample Engineer/);
    assert.doesNotMatch(text(page.byId('rpt-arcFlash')), /REVIEWED/);
    // No program text in what a client reads.
    assert.doesNotMatch(page.byId('report-preview').querySelectorAll('dd,td').map(text).join('\n'), /[{}]|":/);
    await pause();
    save(page.store, 'voltageStability', stable(5));
    await generate(page);
    assert.match(section(), /Needs a new review.*run again after this review/);
    assert.deepEqual(page.problems, []);
  },

  async 'a run without a result'() {
    const page = await openOnSample({ ...report, change: async store => { save(store, 'voltageStability', stable(4)); } });
    await pause();
    assert.equal(save(page.store, 'voltageStability', { status: 'missing-inputs', requiredInputs: ['Load'] }), null, 'the saved result stays');
    await generate(page);
    const section = text(page.byId('rpt-voltageStability'));
    assert.match(section, /Up to date\. A later run on .* gave no usable result/);
    assert.doesNotMatch(section, /withheld/);
    await pause();
    save(page.store, 'voltageStability', stable(4));
    await generate(page);
    assert.doesNotMatch(text(page.byId('rpt-voltageStability')), /later run/, 'the next good run takes it away');
  },

  async 'the cover'() {
    const page = await openOnSample({ ...report, change: async store => { store.setProjectMeta({ name: 'Plant', number: 'P-1', client: 'Old client', site: 'North yard' }); } });
    const cover = async () => { await generate(page); return text(page.byId('rpt-cover')); };
    assert.match(await cover(), /Plant ?Project number: P-1 ?Client: Old client ?Site: North yard/);
    page.type('rpt-client', '');
    assert.doesNotMatch(await cover(), /Old client/);
    assert.equal(page.store.getProjectMeta().client, '');
  },

  async 'the name and number that an older Submittal page stored'() {
    const page = await openOnSample({ ...report, change: async store => { store.setProjectMeta({ name: 'Plant', projectName: 'Plant, phase 2', projectNumber: 'P-9' }); } });
    // Before: the report said "Plant", the Submittal said "Plant, phase 2", and one edit here dropped the second name.
    assert.equal(page.byId('rpt-project-name').value, 'Plant, phase 2');
    page.type('rpt-client', 'A client');
    const { name, number, projectName } = page.store.getProjectMeta();
    assert.deepEqual([name, number, projectName], ['Plant, phase 2', 'P-9', undefined]);
  },

  async 'the conduits of a ductbank in a released package'() {
    let id = '';
    const page = await openOnSample({
      ...report,
      change: async store => {
        store.setDuctbanks([{ tag: 'DB-9', conduits: [{ conduit_id: 'C9', type: 'PVC Sch 40', trade_size: '4' }] }]);
        const { readReleaseData } = await import('../src/releasePackage.mjs');
        const { buildLifecyclePackage } = await import('../analysis/lifecyclePackage.mjs');
        const released = buildLifecyclePackage({ revisionLabel: 'A' }, readReleaseData());
        store.addLifecyclePackage(released);
        id = released.id;
        store.setDuctbanks([]);
        location.search = `?pkg=${id}`;
      },
    });
    await generate(page);
    assert.match(text(page.byId('report-preview')), /\bC9\b/);
  },

  async 'a submittal issued on paper'() {
    const page = await openOnSample({ html: 'submittal.html', scripts: ['site.js', 'src/pages/submittal.js'], change: async store => { store.setProjectMeta({ name: 'Plant', number: 'P-1', projectNumber: 'P-0' }); } });
    let printed = 0;
    globalThis.print = () => { printed += 1; };
    page.type('sub-project-number', 'P-2');
    assert.deepEqual([page.store.getProjectMeta().number, page.store.getProjectMeta().projectNumber], ['P-2', undefined], 'one number, the one the Project Report reads');
    page.byId('sub-package-status').value = 'issued';
    page.byId('print-btn').click();
    await page.wait(400);
    assert.match(text(page.document.body), /Issue this package with open items\?/);
    assert.equal(printed, 0, 'nothing is printed before the answer');
    page.document.querySelectorAll('button').find(button => text(button) === 'Issue it anyway').click();
    await page.wait(1200);
    assert.equal(printed, 1);
    assert.match(text(page.byId('submittal-preview')), /Status ?Issued/);
  },
});
