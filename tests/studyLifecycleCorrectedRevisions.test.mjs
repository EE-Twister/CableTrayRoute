import assert from 'node:assert/strict';
import test from 'node:test';
import { assessStudyResult, buildStudyProvenance, captureStudyRunContext } from '../analysis/studyLifecycle.mjs';

// Results saved before the review 3 corrections carry 'calculation-v1'.
// Network harmonics does since it reads the size of a drawn cable.
const corrected = [
  'shortCircuit', 'iec60909', 'duty', 'arcFlash', 'reliability',
  'groundGrid', 'hazAreaClassification', 'lightningProtection', 'windLoad', 'harmonicNetwork',
];
const base = {
  projectSnapshot: { projectMeta: { projectId: 'p1' }, oneLine: { sheets: [] } },
  projectIdentity: { projectId: 'p1', projectName: 'P1' },
  scenario: 'default',
  inputs: {},
  options: {},
};
const result = { status: 'pass' };

for (const studyKey of corrected) {
  test(`${studyKey} results from before the corrected calculation read as out of date`, () => {
    const current = captureStudyRunContext(studyKey, base);
    const before = captureStudyRunContext(studyKey, { ...base, calculationRevision: 'calculation-v1' });
    const old = assessStudyResult(studyKey, result, buildStudyProvenance(studyKey, result, before), current);
    assert.equal(old.freshness, 'stale');
    assert.ok(old.reasons.includes('calculation_revision_changed'));

    const fresh = assessStudyResult(studyKey, result, buildStudyProvenance(studyKey, result, current), current);
    assert.ok(!fresh.reasons.includes('calculation_revision_changed'));
  });
}
