import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  CP_STANDARD_BASIS as engineStandardBasis,
  buildCpProfileData,
  calculateIccpSourceSizing as engineCalculateIccpSourceSizing,
  calculatePredictedDesignLife as engineCalculatePredictedDesignLife,
  calculateRequiredAnodeMass as engineCalculateRequiredAnodeMass,
  calculateRequiredCurrent as engineCalculateRequiredCurrent,
  runCathodicProtectionAnalysis as runEngineAnalysis,
  validateCathodicProtectionInputs,
  withAnalysisInputDefaults
} from '../../src/studies/cp/analysisEngine.js';
import {
  CP_STANDARD_BASIS as entryStandardBasis,
  calculateIccpSourceSizing as entryCalculateIccpSourceSizing,
  calculatePredictedDesignLife as entryCalculatePredictedDesignLife,
  calculateRequiredAnodeMass as entryCalculateRequiredAnodeMass,
  calculateRequiredCurrent as entryCalculateRequiredCurrent,
  runCathodicProtectionAnalysis as runEntryAnalysis
} from '../../src/pages/cathodicprotection.js';
import {
  isUsingFallback,
  runCathodicProtectionAnalysis as runWorkerAnalysis,
  terminate as terminateWorkerClient
} from '../../src/workers/cathodicProtectionClient.js';
import { describeCathodicProtection } from '../../analysis/answers/cathodicAnswer.mjs';
import { CP_WORKER_OPERATIONS } from '../../src/studies/cp/workerOperations.js';

function baseInput(overrides = {}) {
  return {
    assetType: 'pipe',
    pipeMaterial: 'carbon-steel',
    soilResistivityOhmM: 100,
    soilPh: 7,
    moistureCategory: 'moderate',
    coatingModelType: 'fixed',
    coatingBreakdownFactor: 0.2,
    surfaceAreaM2: 100,
    currentDensityMethod: 'table',
    manualCurrentDensityMaM2: 0,
    anodeCapacityAhPerKg: 780,
    anodeUtilization: 0.85,
    designFactor: 1.1,
    availabilityFactor: 0.95,
    targetLifeYears: 20,
    installedMassKg: 200,
    anodeTypeSystem: 'galvanic',
    numberOfAnodes: 4,
    anodeSpacingM: 25,
    anodeDistanceToStructureM: 3,
    anodeBurialDepthM: 2,
    zoneResistivityOhmM: [100, 100, 100, 100],
    zoneResistivityInputValid: true,
    criteriaEvidenceEnabled: true,
    modeledReferencePotentialMv: -900,
    measuredInstantOffPotentialMv: -900,
    simulatedPolarizationShiftMv: 120,
    testPointCount: 4,
    passingTestPointCount: 4,
    nearbyForeignStructures: 'none',
    dcTractionSystem: 'none',
    knownInterferenceSources: 'none',
    mitigationProfile: 'baseline',
    mitigationActions: ['baseline survey', 'test station checks'],
    verificationTestDate: '2026-03-12',
    testMethod: 'instant-off',
    measurementContext: 'native-soil',
    referenceElectrodeLocation: 'local',
    irDropCompensationMethod: 'instant-off',
    measuredIrDropMv: 0,
    couponDepolarizationMv: 0,
    ...overrides
  };
}

function withoutGeneratedTimes(result) {
  const normalized = structuredClone(result);
  normalized.timestamp = '<generated>';
  normalized.profileData.generatedAt = '<generated>';
  return normalized;
}

(function testCompatibilityExportsAreDirectEngineBindings() {
  assert.strictEqual(entryStandardBasis, engineStandardBasis);
  assert.strictEqual(entryCalculateRequiredCurrent, engineCalculateRequiredCurrent);
  assert.strictEqual(entryCalculateRequiredAnodeMass, engineCalculateRequiredAnodeMass);
  assert.strictEqual(entryCalculatePredictedDesignLife, engineCalculatePredictedDesignLife);
  assert.strictEqual(entryCalculateIccpSourceSizing, engineCalculateIccpSourceSizing);
  assert.strictEqual(runEntryAnalysis, runEngineAnalysis);
})();

(function testRectifierIsSizedOnTheEndOfLifeCoating() {
  // 100 m2 at 10 mA/m2 with a coating that goes from 2% to 10% breakdown, one soil, availability 1.
  // DNV-RP-B401 (2005), 6.4.4: the final factor is a + b x tf = 0.10, the mean one 0.06. 7.8.4: the final demand
  // must be met too. https://www.engr.mun.ca/~sbruneau/teaching/8751ocean/DNV%20cathode%20design.pdf
  const curve = overrides => runEngineAnalysis(baseInput({
    currentDensityMethod: 'manual', manualCurrentDensityMaM2: 10, surfaceAreaM2: 100, availabilityFactor: 1,
    coatingModelType: 'degradation-curve', coatingInitialBreakdownFactor: 0.02, coatingEndOfLifeBreakdownFactor: 0.10, coatingDegradationExponent: 1,
    anodeTypeSystem: 'iccp', iccpRatedVoltageV: 50, iccpGroundbedResistanceOhm: 1.5, iccpVoltageAllowanceV: 5, iccpReserveFactor: 1.25,
    ...overrides
  }));
  const spread = curve({}).distributionModel.globalAttenuationFactor;
  const needed = 100 * 0.10 * 0.010 * spread * 1.25; // by hand; on the average factor it was 40% lower
  const small = curve({ iccpRatedCurrentA: needed * 0.75 });
  assert.ok(Math.abs(small.iccpSizing.requiredRectifierCurrentA - needed) < 1e-3);
  assert.equal(small.iccpSizing.overallStatus, 'fail'); // passed on the average, which needs 0.6 of it
  assert.equal(curve({ iccpRatedCurrentA: needed * 1.01 }).iccpSizing.overallStatus, 'pass');
  assert.equal(small.coatingBreakdownFactor, 0.1);
  // The table under the result agrees with it.
  const base = small.sensitivity.find(scenario => scenario.key === 'base');
  assert.equal(base.requiredRectifierCurrentA, small.iccpSizing.requiredRectifierCurrentA);
  assert.equal(base.approvalStatus, 'Review required');
  // A curve entered the wrong way round still counts at its highest.
  assert.equal(curve({ coatingInitialBreakdownFactor: 0.10, coatingEndOfLifeBreakdownFactor: 0.02 }).coatingBreakdownFactor, 0.1);

  // Anode mass keeps the average, and the current at the end of life is stated beside it.
  const galvanic = curve({ anodeTypeSystem: 'galvanic' });
  assert.equal(galvanic.coatingBreakdownFactor, 0.06);
  assert.ok(Math.abs(galvanic.highestRequiredCurrentA / galvanic.requiredCurrentA - 0.10 / 0.06) < 0.002);
  assert.match(describeCathodicProtection(galvanic).meaning, /average over the life\. With the coating at its worst it needs .* A\. This page does not check/);
  assert.match(describeCathodicProtection(small).meaning, /normally at the end of life/);
  const saved = structuredClone(small);
  delete saved.coatingModel.factorBasis; // a result saved before the rectifier went by the end of life
  assert.match(describeCathodicProtection(saved).meaning, /average coating over the life, from an earlier version/);
  assert.match(describeCathodicProtection(curve({ coatingModelType: 'fixed' })).meaning, /Enter the one expected at the end of life/);
})();

(function testValidationMessagesAndOrderingAreStable() {
  const errors = validateCathodicProtectionInputs(baseInput({
    soilResistivityOhmM: 0,
    coatingBreakdownFactor: 0,
    soilPh: 15,
    numberOfAnodes: 10001
  }));

  assert.deepEqual(errors, [
    'soilResistivityOhmM must be greater than zero.',
    'coatingBreakdownFactor must be between 0 and 1, exclusive of zero.',
    'soilPh must be between 0 and 14.',
    'numberOfAnodes must be a positive integer up to 10000.'
  ]);
})();

(function testDefaultsAndResultSemanticsArePreserved() {
  const defaulted = withAnalysisInputDefaults({ measuredInstantOffPotentialMv: -875 });
  assert.equal(defaulted.modeledReferencePotentialMv, -875);
  assert.equal(defaulted.iccpRatedCurrentA, 10);
  assert.equal(defaulted.iccpRatedVoltageV, 50);
  assert.equal(defaulted.iccpGroundbedResistanceOhm, 1.5);
  assert.equal(defaulted.iccpVoltageAllowanceV, 5);
  assert.equal(defaulted.iccpReserveFactor, 1.25);

  const result = runEngineAnalysis(baseInput());
  assert.deepEqual(Object.keys(result.profileData.scenarios), ['base', 'conservative', 'optimized']);
  assert.deepEqual(result.sensitivity.map((scenario) => scenario.key), ['low-coating', 'base', 'high-coating']);
  assert.equal(result.sensitivity.find((scenario) => scenario.key === 'base')?.approvalStatus, 'Preliminary margin met');
  assert.ok(result.sensitivity.every((scenario) => scenario.approvalStatus !== 'Approved'));
  assert.equal(result.profileData.thresholdBands.potentialMv.passWhenLessThanOrEqual, -850);
  // Attenuation = 1 / effectiveness, so the 75% effectiveness limit is a maximum of 1.333.
  assert.deepEqual(result.profileData.thresholdBands.attenuation, { passWhenLessThanOrEqual: 1.333 });
  assert.equal(
    result.outputBasis.requiredCurrentA,
    'Uses exposed-area current demand relation adjusted with per-segment distribution attenuation/effectiveness factors.'
  );
  assert.match(result.standardsBasis.engineeringJudgmentAssumptions.summary, /engineering validation/);

  const rebuiltProfile = buildCpProfileData({
    input: result,
    adjustedRequiredCurrentA: result.requiredCurrentA,
    distributionModel: result.distributionModel,
    modeledReferencePotentialMv: result.modeledReferencePotentialMv,
    baseCoatingFactor: result.coatingModel.effectiveFactor
  });
  assert.deepEqual(Object.keys(rebuiltProfile.scenarios), Object.keys(result.profileData.scenarios));
  assert.deepEqual(rebuiltProfile.attenuation, result.profileData.attenuation);
  assert.deepEqual(rebuiltProfile.thresholdBands, result.profileData.thresholdBands);
  assert.deepEqual(rebuiltProfile.scenarios.base.potential, result.profileData.scenarios.base.potential);
})();

(function testEngineHasNoBrowserDependency() {
  const source = fs.readFileSync(new URL('../../src/studies/cp/analysisEngine.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /\b(?:document|window|HTMLElement|localStorage|sessionStorage)\b/);

  [
    new URL('../../cathodicProtectionWorker.js', import.meta.url),
    new URL('../../src/workers/cathodicProtectionClient.js', import.meta.url)
  ].forEach((moduleUrl) => {
    const workerBoundarySource = fs.readFileSync(moduleUrl, 'utf8');
    assert.doesNotMatch(workerBoundarySource, /from\s+['"][^'"]*cathodicprotection\.js['"]/i);
  });
})();

assert.ok(Object.isFrozen(CP_WORKER_OPERATIONS));
assert.deepEqual(Object.keys(CP_WORKER_OPERATIONS), [
  'computeDistributionBySegment',
  'parseZoneResistivityValues',
  'evaluateCriteriaChecks',
  'evaluateInterferenceAssessment',
  'parseMitigationActions',
  'parseConditionFactorValues',
  'resolveCoatingModel',
  'runCathodicProtectionAnalysis'
]);

const workerMessages = [];
const previousSelf = globalThis.self;
globalThis.self = { postMessage: message => workerMessages.push(message) };
try {
  await import(`../../cathodicProtectionWorker.js?boundary-test=${Date.now()}`);
  assert.equal(typeof globalThis.self.onmessage, 'function');
  globalThis.self.onmessage({
    data: { id: 73, op: 'runCathodicProtectionAnalysis', args: [baseInput()] }
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(workerMessages.length, 1);
  assert.equal(workerMessages[0].id, 73);
  assert.equal(workerMessages[0].type, 'result');
  assert.deepEqual(
    withoutGeneratedTimes(workerMessages[0].result),
    withoutGeneratedTimes(runEngineAnalysis(baseInput()))
  );
} finally {
  if (previousSelf === undefined) delete globalThis.self;
  else globalThis.self = previousSelf;
}

const input = baseInput();
const syncResult = runEngineAnalysis(input);
const workerResult = await runWorkerAnalysis(input);
assert.equal(isUsingFallback(), true, 'Node test environment should exercise the worker client fallback');
assert.deepEqual(withoutGeneratedTimes(workerResult), withoutGeneratedTimes(syncResult));
terminateWorkerClient();

console.log('✓ cathodic protection analysis engine boundary tests passed');

// Design factor is a reliability allowance: it must increase required mass and reduce credited life.
(function testDesignFactorDirection() {
  const base = engineCalculateRequiredAnodeMass(0.3, 8760 * 20, 780, 0.85, 1.0);
  // W = I * t / (Q * u) = 0.3 * 175200 / (780 * 0.85) = 79.276 kg
  assert.ok(Math.abs(base - (0.3 * 175200) / (780 * 0.85)) < 1e-9);
  assert.ok(Math.abs(engineCalculateRequiredAnodeMass(0.3, 8760 * 20, 780, 0.85, 1.25) - base * 1.25) < 1e-9);
  const life = engineCalculatePredictedDesignLife(base, 780, 0.85, 1.0, 0.3);
  assert.ok(Math.abs(life - 20) < 1e-9);
  assert.ok(Math.abs(engineCalculatePredictedDesignLife(base, 780, 0.85, 1.25, 0.3) - 16) < 1e-9);
})();
