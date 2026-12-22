import assert from 'node:assert/strict';
import test from 'node:test';
import { assessStudyResult, buildStudyProvenance, captureStudyRunContext } from '../analysis/studyLifecycle.mjs';

// Results saved before the review 3 corrections carry 'calculation-v1'.
// Network harmonics does since it reads the size of a drawn cable.
const corrected = [
  'shortCircuit', 'iec60909', 'duty', 'arcFlash', 'reliability',
  'groundGrid', 'hazAreaClassification', 'lightningProtection', 'windLoad', 'harmonicNetwork',
];
// Corrected again, or for the first time, when the remaining review items were closed.
const closeout = {
  loadFlow: 'load-flow-calculation-v6',
  contingency: 'contingency-calculation-v6',
  probabilisticLoadFlow: 'probabilisticLoadFlow-calculation-v6',
  quasiDynamic: 'quasiDynamic-calculation-v6',
  transformerTapOptimization: 'transformer-tap-calculation-v5',
  shortCircuit: 'short-circuit-calculation-v2',
  iec60909: 'iec60909-calculation-v2',
  duty: 'duty-calculation-v2',
  arcFlash: 'arc-flash-calculation-v2',
  reliability: 'reliability-calculation-v2',
  groundGrid: 'ground-grid-calculation-v2',
  lightningProtection: 'lightning-protection-calculation-v2',
  harmonicNetwork: 'harmonic-network-calculation-v2',
  ...Object.fromEntries([
    'tcc', 'harmonics', 'motorStart', 'voltageStability', 'busDuctSizing', 'voltageDropStudy',
    'sustainabilityFootprint', 'conduitBendSchedule', 'demandSchedule', 'insulationCoordination', 'lighting',
    'substationLayout', 'heatTraceSizing', 'heatTraceSizingCircuits', 'sagTension', 'batterySizing', 'cathodicProtection',
  ].map(key => [key, 'calculation-v1'])),
};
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

for (const [studyKey, calculationRevision] of Object.entries(closeout)) {
  test(`${studyKey} results from before the close-out corrections read as out of date`, () => {
    const current = captureStudyRunContext(studyKey, base);
    const before = captureStudyRunContext(studyKey, { ...base, calculationRevision });
    const old = assessStudyResult(studyKey, result, buildStudyProvenance(studyKey, result, before), current);
    assert.ok(old.reasons.includes('calculation_revision_changed'));
  });
}
