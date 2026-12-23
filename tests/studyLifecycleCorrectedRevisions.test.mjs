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
// Corrected again by the second half of the UI and UX review, or given better inputs from the project.
const secondHalf = {
  shortCircuit: 'short-circuit-calculation-v4',
  duty: 'duty-calculation-v4',
  arcFlash: 'arc-flash-calculation-v4',
  reliability: 'reliability-calculation-v3',
  hazAreaClassification: 'hazardous-area-calculation-v3',
  harmonicNetwork: 'harmonic-network-calculation-v4',
  harmonics: 'harmonics-calculation-v2',
  motorStart: 'motor-start-calculation-v2',
  voltageStability: 'voltage-stability-calculation-v3',
  busDuctSizing: 'bus-duct-calculation-v3',
  voltageDropStudy: 'voltage-drop-calculation-v3',
  voltageFlicker: 'voltage-flicker-calculation-v2',
  frequencyScan: 'frequency-scan-calculation-v2',
  derInterconnect: 'der-interconnection-calculation-v2',
  demandSchedule: 'demand-schedule-calculation-v2',
  insulationCoordination: 'insulation-coordination-calculation-v2',
  substationLayout: 'substation-layout-calculation-v2',
  batterySizing: 'battery-calculation-v2',
  cathodicProtection: 'cathodic-protection-calculation-v2',
  generatorSizing: 'calculation-v1',
  optimalPowerFlow: 'calculation-v1',
  bessHazard: 'calculation-v1',
  capacitorBank: 'calculation-v1',
  harmonicScan: 'calculation-v1',
  dissimilarMetals: 'calculation-v1',
  loadFlow: 'load-flow-calculation-v8',
  contingency: 'contingency-calculation-v8',
  probabilisticLoadFlow: 'probabilisticLoadFlow-calculation-v8',
  quasiDynamic: 'quasiDynamic-calculation-v8',
  transformerTapOptimization: 'transformer-tap-calculation-v7',
  iec60287: 'iec60287-calculation-v3',
  cableThermalEnvironment: 'cable-thermal-environment-calculation-v2',
};
// Corrected again when the faults left open by those reviews were closed.
const leftovers = {
  loadFlow: 'load-flow-calculation-v9',
  contingency: 'contingency-calculation-v9',
  probabilisticLoadFlow: 'probabilisticLoadFlow-calculation-v9',
  quasiDynamic: 'quasiDynamic-calculation-v9',
  transformerTapOptimization: 'transformer-tap-calculation-v8',
  voltageStability: 'voltage-stability-calculation-v4',
  iec60287: 'iec60287-calculation-v4',
  cableThermalEnvironment: 'cable-thermal-environment-calculation-v3',
  harmonicNetwork: 'harmonic-network-calculation-v5',
  harmonics: 'harmonics-calculation-v3',
};
// Corrected again after the studies were run against published worked examples.
const publishedExamples = {
  shortCircuit: 'short-circuit-calculation-v5',
  iec60909: 'iec60909-calculation-v4',
  duty: 'duty-calculation-v5',
  arcFlash: 'arc-flash-calculation-v5',
  harmonicNetwork: 'harmonic-network-calculation-v6',
  harmonics: 'harmonics-calculation-v4',
  voltageStability: 'voltage-stability-calculation-v5',
  voltageDropStudy: 'voltage-drop-calculation-v4',
  frequencyScan: 'frequency-scan-calculation-v3',
  loadFlow: 'load-flow-calculation-v10',
  contingency: 'contingency-calculation-v10',
  probabilisticLoadFlow: 'probabilisticLoadFlow-calculation-v10',
  quasiDynamic: 'quasiDynamic-calculation-v10',
  transformerTapOptimization: 'transformer-tap-calculation-v9',
  iec60287: 'iec60287-calculation-v5',
  cableThermalEnvironment: 'cable-thermal-environment-calculation-v4',
};
// Arc flash took the 1.05 or c of Short Circuit into its fault current up to here.
const arcFlashVoltage = { arcFlash: 'arc-flash-calculation-v6' };
// Changed again by the choices made after the check against published examples.
const studyChoices = {
  groundGrid: 'ground-grid-calculation-v3',
  heatTraceSizing: 'heat-trace-calculation-v2',
  heatTraceSizingCircuits: 'heat-trace-circuits-calculation-v2',
  bessHazard: 'bess-hazard-calculation-v2',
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

for (const [studyKey, calculationRevision] of Object.entries(secondHalf)) {
  test(`${studyKey} results from before the second half of the UI and UX review read as out of date`, () => {
    const current = captureStudyRunContext(studyKey, base);
    const before = captureStudyRunContext(studyKey, { ...base, calculationRevision });
    const old = assessStudyResult(studyKey, result, buildStudyProvenance(studyKey, result, before), current);
    assert.ok(old.reasons.includes('calculation_revision_changed'));
  });
}

for (const [studyKey, calculationRevision] of Object.entries(leftovers)) {
  test(`${studyKey} results from before the leftover corrections read as out of date`, () => {
    const current = captureStudyRunContext(studyKey, base);
    const before = captureStudyRunContext(studyKey, { ...base, calculationRevision });
    const old = assessStudyResult(studyKey, result, buildStudyProvenance(studyKey, result, before), current);
    assert.ok(old.reasons.includes('calculation_revision_changed'));
  });
}

for (const [studyKey, calculationRevision] of [...Object.entries(publishedExamples), ...Object.entries(arcFlashVoltage), ...Object.entries(studyChoices)]) {
  test(`${studyKey} results of ${calculationRevision}, from before the check against published examples, read as out of date`, () => {
    const current = captureStudyRunContext(studyKey, base);
    const before = captureStudyRunContext(studyKey, { ...base, calculationRevision });
    const old = assessStudyResult(studyKey, result, buildStudyProvenance(studyKey, result, before), current);
    assert.ok(old.reasons.includes('calculation_revision_changed'));
  });
}
