/**
 * One change, the same words everywhere: the study page, the report, its exports, the scenario comparison, Design
 * Coach and the pages that take a value from the study. Each of them reads describeStudyChanges().
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'node:test';
import { describeStudyChanges, nameStudyChanges } from '../analysis/studyChanges.mjs';
import { captureInputRecord, changedInputParts } from '../analysis/studyInputRecord.mjs';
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

const core = JSON.parse(readFileSync(new URL('../samples/project-workflow-core.json', import.meta.url), 'utf8'));
const project = change => { const { equipment, loads, panels, cables, oneLine } = structuredClone(core); const data = { equipment, loads, panels, cables, oneLine }; change?.(data); return captureInputRecord(data); };
const changesOf = (studyKey, before, after) => nameStudyChanges({ studyKey, reasons: ['project_inputs_changed'], provenance: { inputRecord: before } }, { inputRecord: after }).items;
const loadOf = (data, tag) => data.loads.find(load => load.tag === tag);
/** What "Place them on 3 and 5" on the Panel Schedule stores, on the panel and on its symbol of the One-Line. */
const placeOnBreakers = data => {
  const circuits = { breakers: [null, null, 'ltg-101', null, 'rec-101', null], breakerLayout: [null, null, { start: 3, size: 1, position: 0 }, null, { start: 5, size: 1, position: 0 }], breakerDetails: { 3: { rating: '' } } };
  data.panels.filter(panel => /^LP-101$/i.test(panel.tag || panel.id)).forEach(panel => Object.assign(panel, circuits));
  data.oneLine.sheets.flatMap(sheet => sheet.components).filter(component => component.label === 'LP-101' || component.tag === 'LP-101').forEach(component => Object.assign(component, circuits));
  [['LTG-101', 3], ['REC-101', 5]].forEach(([tag, breaker]) => Object.assign(loadOf(data, tag), { panelId: 'lp-101', breaker, breakerPoles: 1 }));
};

it('is no news to a study which breaker feeds a load, as long as its panel stays the same (N28)', () => {
  const placed = project(placeOnBreakers);
  ['loadFlow', 'shortCircuit', 'voltageDropStudy', 'demandSchedule', 'motorStart'].forEach(key => assert.deepEqual(changedInputParts(key, project(), placed), [], key));
});

it('says once that loads were placed on another panel, and only to studies that read the loads (N28, N36)', () => {
  const placed = project(data => ['LTG-102', 'REC-102'].forEach((tag, index) => Object.assign(loadOf(data, tag), { panelId: 'LP-101', breaker: 7 + index, breakerPoles: 1 })));
  assert.deepEqual(changesOf('voltageDropStudy', project(), placed), ['2 loads were placed on LP-101: LTG-102 and REC-102.']);
  assert.deepEqual(changedInputParts('loadFlow', project(), placed), []);
});

it('tells the size, length, current and voltage of a cable first (N37)', () => {
  const after = project(data => {
    Object.assign(loadOf(data, 'LTG-102'), { panelId: 'LP-101', description: 'Other', kw: 9 });
    Object.assign(data.cables.find(cable => cable.tag === 'CBL-MCC-PMP-101'), { service_description: 'Other', length: 1200, operating_voltage: 460 });
  });
  const items = changesOf('voltageDropStudy', project(), after);
  assert.match(items[0], /^CBL-MCC-PMP-101 length went from 95 to 1200 ft\.$/);
  assert.match(items[1], /^CBL-MCC-PMP-101 operating voltage .*\b460 V\.$/);
  assert.match(items[2], /^LTG-102 power went from/);
  assert.equal(items.length, 6);
});

it('writes a list without its blank places, and no names of the program', () => {
  const list = (value, field = 'slotList') => project(data => { data.loads[0][field] = value; });
  assert.deepEqual(changesOf('demandSchedule', project(), list([null, 'a', null, 'b'])), [`${core.loads[0].tag} slot list was blank and is now a, b.`]);
  assert.deepEqual(changesOf('demandSchedule', project(), list([{ tag: 'X-1', kw: 3 }])), [`${core.loads[0].tag}: slot list X-1 was added.`]);
});

it('reads runs kept by an older version, which counted the breakers, as unchanged', () => {
  const store = { version: 1, parts: { old: { part: 'loads', rows: { id: ['L1'], f: { id: { c: 'id' }, tag: { c: 'id' }, source: ['LP-1'], kw: [5], breaker: [3], panelId: ['lp-1'], circuit: ['LP-1-03'] } } } } };
  const saved = { version: 1, parts: { loads: 'old' }, values: {} };
  const now = kw => captureInputRecord({ loads: [{ id: 'L1', tag: 'L1', source: 'LP-1', kw }] });
  assert.deepEqual(changedInputParts('demandSchedule', saved, now(5), store), []);
  assert.deepEqual(changedInputParts('demandSchedule', saved, now(6), store), ['loads']);
});
