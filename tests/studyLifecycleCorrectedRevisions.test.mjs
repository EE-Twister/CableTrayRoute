import assert from 'node:assert/strict';
import test from 'node:test';
import { assessStudyResult, buildStudyProvenance, captureStudyRunContext } from '../analysis/studyLifecycle.mjs';

// Results saved before the review 3 corrections carry 'calculation-v1'.
// Network harmonics does since it reads the size of a drawn cable.
const corrected = [
  'shortCircuit', 'iec60909', 'duty', 'arcFlash', 'reliability',
  'groundGrid', 'hazAreaClassification', 'lightningProtection', 'windLoad', 'harmonicNetwork',
];
// Corrected again, or for the first time, when the remaining review items were closed, and by the UI and UX review.
const closeout = {
  hazAreaClassification: 'hazardous-area-calculation-v2',
  busDuctSizing: 'bus-duct-calculation-v2',
  voltageDropStudy: 'voltage-drop-calculation-v2',
  iec60287: 'iec60287-calculation-v2',
  loadFlow: 'load-flow-calculation-v7',
  contingency: 'contingency-calculation-v7',
  probabilisticLoadFlow: 'probabilisticLoadFlow-calculation-v7',
  quasiDynamic: 'quasiDynamic-calculation-v7',
  transformerTapOptimization: 'transformer-tap-calculation-v6',
  shortCircuit: 'short-circuit-calculation-v3',
  iec60909: 'iec60909-calculation-v3',
  duty: 'duty-calculation-v3',
  arcFlash: 'arc-flash-calculation-v3',
  reliability: 'reliability-calculation-v2',
  groundGrid: 'ground-grid-calculation-v2',
  lightningProtection: 'lightning-protection-calculation-v2',
  harmonicNetwork: 'harmonic-network-calculation-v3',
  voltageStability: 'voltage-stability-calculation-v2',
  sustainabilityFootprint: 'sustainability-calculation-v2',
  ...Object.fromEntries([
    'tcc', 'harmonics', 'motorStart', 'voltageFlicker', 'frequencyScan', 'dcShortCircuit', 'derInterconnect',
    'conduitBendSchedule', 'demandSchedule', 'insulationCoordination', 'lighting',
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
