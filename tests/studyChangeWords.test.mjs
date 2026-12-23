/**
 * One change, the same words everywhere: the study page, the report, its exports, the scenario comparison, Design
 * Coach and the pages that take a value from the study. Each of them reads describeStudyChanges().
 */
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { describeStudyChanges } from '../analysis/studyChanges.mjs';
import { buildStudyContextIndex, decorateStudyRows, studyMetadataColumns } from '../analysis/studyResultContext.mjs';
import { studyExportMetadata, unsavedRunAssessment } from '../analysis/studyExportMetadata.mjs';
import { isStudyResultStale, staleResultWords } from '../analysis/studyResultReadiness.mjs';
import { savedStudyState } from '../analysis/savedStudyValues.mjs';
import { summarizeStudyResult } from '../analysis/scenarioComparison.mjs';
import { renderPackageHTML } from '../analysis/projectReport.mjs';
import { buildReportPackage } from '../analysis/reportPackage.mjs';

const LENGTH = 'CBL-1 length went from 95 to 300 ft.';
const provenance = { capturedAt: '2026-12-20T15:04:00.000Z', inputRecord: { version: 1, parts: {}, values: {} } };
const stale = {
  studyKey: 'shortCircuit', present: true, freshness: 'stale', eligible: false, validity: { state: 'evaluated' },
  reasons: ['project_inputs_changed'], provenance, changes: { items: [LENGTH, 'b.', 'c.', 'd.', 'e.'], total: 7, unnamed: false }
};
const current = { ...stale, freshness: 'current', eligible: true, reasons: [], changes: undefined };
const TEXT = `Out of date. ${LENGTH} b. c. And 4 more changes.`;
const studies = { shortCircuit: { 'BUS-1': { threePhaseKA: 20 } } };

it('says it the same way in the report, its rows and an export', () => {
  assert.equal(describeStudyChanges(stale).text, TEXT);
  const index = buildStudyContextIndex(studies, { shortCircuit: provenance }, { precomputedAssessments: { shortCircuit: stale } });
  assert.deepEqual([index.shortCircuit.label, index.shortCircuit.statusReason], ['Out of date', TEXT]);

  const [row] = decorateStudyRows([{ id: 'BUS-1', threePhaseKA: 20 }], index.shortCircuit);
  assert.deepEqual([row.threePhaseKA, row.resultStatus, row.resultStatusReason], ['—', 'Out of date', TEXT]);
  assert.ok(studyMetadataColumns().includes('resultStatusReason'), 'a spreadsheet shows the reason');

  const metadata = studyExportMetadata(studies.shortCircuit, { assessment: stale });
  assert.deepEqual([metadata.resultStatus, metadata.resultStatusReason, metadata.resultEligibility], ['Out of date', TEXT, 'withheld']);

  const pkg = buildReportPackage({ sections: ['shortCircuit'] }, { shortCircuit: { key: 'shortCircuit', title: 'Short Circuit Analysis', rows: [row], metadata: index.shortCircuit } });
  pkg.studyContextIndex = index;
  const html = renderPackageHTML(pkg, {});
  assert.match(html, /<td>Short Circuit<\/td><td>Out of date<\/td>\s*<td>CBL-1 length went from 95 to 300 ft\. b\. c\. And 4 more changes\.<\/td><td>Withheld<\/td>/);
});

it('gives a current result no reason', () => {
  const index = buildStudyContextIndex(studies, { shortCircuit: provenance }, { precomputedAssessments: { shortCircuit: current } });
  assert.deepEqual([index.shortCircuit.label, index.shortCircuit.statusReason], ['Up to date', '']);
  const metadata = studyExportMetadata(studies.shortCircuit, { assessment: current });
  assert.deepEqual([metadata.resultStatus, metadata.resultStatusReason], ['Up to date', '']);
});

it('says it the same way in a scenario comparison and where another page reads the study', () => {
  const summary = summarizeStudyResult('shortCircuit', studies.shortCircuit, {}, null, { shortCircuit: stale });
  // This comparison was given no current inputs, so it can't call the result out of date by itself.
  assert.equal(summary.resultStatus, 'Not confirmed');
  assert.match(summary.resultStatusReason, /^Not confirmed\. The app can't tell/);
  assert.equal(savedStudyState('shortCircuit', studies, { shortCircuit: stale }).reason,
    `The saved Short Circuit study is out of date, so its values are not used. ${LENGTH} And 6 more changes.`);
  assert.match(savedStudyState('shortCircuit', studies, {}).reason, /^The saved Short Circuit study is not confirmed, so its values are not used\. The app can't tell/);
});

it('takes the record of the run over the fingerprint of the whole drawing, and that alone for older results', () => {
  const saved = { runMetadata: { sourceFingerprint: 'before' } };
  assert.equal(isStudyResultStale(saved, 'after', current), false, 'a moved symbol changes the fingerprint only');
  assert.equal(isStudyResultStale(saved, 'before', stale), true, 'a cable the fingerprint leaves out');
  assert.equal(isStudyResultStale(saved, 'after', { ...current, provenance: { capturedAt: provenance.capturedAt } }), true, 'no record: the fingerprint decides');
  assert.equal(isStudyResultStale(saved, 'after'), true);
  assert.equal(isStudyResultStale(saved, 'before'), false);
  assert.equal(staleResultWords(stale).text, TEXT);
  assert.equal(staleResultWords(current).text, 'Out of date. The project data changed after this result was saved.');
});

it('says in an export that a run was never saved', () => {
  assert.equal(unsavedRunAssessment(stale).label, 'Out of date (this run is not saved)');
  assert.equal(studyExportMetadata({}, { assessment: unsavedRunAssessment(null) }).resultStatusReason, 'Not confirmed. The page has no record of this run. Run it again.');
});
