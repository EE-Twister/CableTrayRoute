import assert from 'node:assert/strict';
import { evaluateCriteriaChecks } from '../../src/studies/cp/criteriaChecks.js';
import { CP_STANDARDS_PROFILE } from '../../src/studies/cp/standardsProfile.js';

(function testCriteriaRemainUnevaluatedWithoutExplicitEvidence() {
  const result = evaluateCriteriaChecks({
    criteriaEvidenceEnabled: false
  }, CP_STANDARDS_PROFILE);

  assert.equal(result.overallStatus, 'not-run');
  assert.deepEqual(result.criteriaResults, []);
  assert.equal(result.measurementCorrections, null);
})();

(function testCriteriaPassesWithCorrectedData() {
  const result = evaluateCriteriaChecks({
    measuredInstantOffPotentialMv: -930,
    simulatedPolarizationShiftMv: 130,
    measuredIrDropMv: 0,
    couponDepolarizationMv: 0,
    testMethod: 'instant-off',
    measurementContext: 'native-soil',
    referenceElectrodeLocation: 'local',
    irDropCompensationMethod: 'instant-off',
    testPointCount: 5,
    passingTestPointCount: 5
  }, CP_STANDARDS_PROFILE);

  assert.equal(result.selectedCriteriaSet.id, 'buried-steel-default');
  assert.equal(result.overallStatus, 'pass');
  assert.ok(result.criteriaResults.every((entry) => entry.status === 'pass'));
})();

(function testCriteriaFailsWhenCoverageAndPotentialFail() {
  const result = evaluateCriteriaChecks({
    measuredInstantOffPotentialMv: -830,
    simulatedPolarizationShiftMv: 90,
    measuredIrDropMv: 0,
    couponDepolarizationMv: 0,
    testMethod: 'instant-off',
    measurementContext: 'native-soil',
    referenceElectrodeLocation: 'local',
    irDropCompensationMethod: 'instant-off',
    testPointCount: 5,
    passingTestPointCount: 4
  }, CP_STANDARDS_PROFILE);

  assert.equal(result.overallStatus, 'fail');
  assert.deepEqual(result.criteriaResults.map((entry) => entry.status), ['fail', 'fail', 'fail']);
})();

// 49 CFR 192.463(a), law.cornell.edu/cfr/text/49/192.463: "one or more of the applicable criteria" of Appendix D. For steel and
// ductile iron -850 mV and the 100 mV polarization are two of them. PHMSA's corrosion enforcement guidance quotes NACE SP0169-2007,
// 6.2.2.1, with the same rule. The check used to ask for both.
(function testOneCriterionIsEnoughAndMissingDataIsNoPass() {
  const check = (readings) => evaluateCriteriaChecks({
    assetType: 'pipe', pipeMaterial: 'carbon-steel', testMethod: 'instant-off', testPointCount: 5, passingTestPointCount: 5, ...readings
  }, CP_STANDARDS_PROFILE);
  const outcome = (readings) => check(readings).overallStatus;

  // -780 mV misses -850 mV, and a 150 mV shift meets 100 mV.
  assert.equal(outcome({ measuredInstantOffPotentialMv: -780, simulatedPolarizationShiftMv: 150 }), 'pass');
  assert.equal(outcome({ measuredInstantOffPotentialMv: -900, simulatedPolarizationShiftMv: 60 }), 'pass');
  assert.equal(outcome({ measuredInstantOffPotentialMv: -780, simulatedPolarizationShiftMv: 60 }), 'fail');
  // One reading is enough when it meets its criterion. When it doesn't, the other one is still open.
  assert.equal(outcome({ measuredInstantOffPotentialMv: -900 }), 'pass');
  assert.equal(outcome({ simulatedPolarizationShiftMv: 150 }), 'pass');
  assert.equal(outcome({ measuredInstantOffPotentialMv: -780 }), 'incomplete');
  assert.equal(outcome({ simulatedPolarizationShiftMv: 60 }), 'incomplete');
  assert.equal(outcome({}), 'incomplete');
  assert.deepEqual(check({ measuredInstantOffPotentialMv: -780 }).criteriaResults.map((row) => [row.status, row.rawValue]),
    [['fail', '-780 mV'], ['not-evaluated', 'Not entered'], ['pass', '5 / 5 points pass']]);
  // Every test point has to meet a criterion, and the count of them can't be missing.
  assert.equal(outcome({ measuredInstantOffPotentialMv: -900, passingTestPointCount: 4 }), 'fail');
  assert.equal(outcome({ measuredInstantOffPotentialMv: -900, testPointCount: NaN, passingTestPointCount: NaN }), 'incomplete');
  // An on-potential counts only with its IR drop (Appendix D, section II): -950 + 60 = -890 mV.
  assert.equal(outcome({ testMethod: 'on-potential', measuredInstantOffPotentialMv: -950 }), 'incomplete');
  assert.equal(outcome({ testMethod: 'on-potential', measuredInstantOffPotentialMv: -950, measuredIrDropMv: 0 }), 'incomplete');
  assert.equal(outcome({ testMethod: 'on-potential', measuredInstantOffPotentialMv: -950, measuredIrDropMv: 60 }), 'pass');
  // A coupon at -900 mV that decays by 120 mV meets both. At -780 mV the decay alone is enough.
  const coupon = check({ testMethod: 'coupon', measuredInstantOffPotentialMv: -900, couponDepolarizationMv: 120 });
  assert.deepEqual([coupon.overallStatus, coupon.dataUsed.correctedInstantOffPotentialMv, coupon.dataUsed.correctedPolarizationShiftMv], ['pass', -900, 120]);
  assert.equal(outcome({ testMethod: 'coupon', measuredInstantOffPotentialMv: -780, couponDepolarizationMv: 120 }), 'pass');

  // Copper has the 100 mV criterion only (Appendix D, section I.C). A metal the rule doesn't name keeps both.
  const copper = { pipeMaterial: 'copper', measuredInstantOffPotentialMv: -900 };
  assert.equal(outcome(copper), 'incomplete');
  assert.equal(outcome({ ...copper, simulatedPolarizationShiftMv: 60 }), 'fail');
  assert.equal(outcome({ ...copper, measuredInstantOffPotentialMv: -300, simulatedPolarizationShiftMv: 120 }), 'pass');
  assert.equal(outcome({ pipeMaterial: 'other', measuredInstantOffPotentialMv: -900, simulatedPolarizationShiftMv: 60 }), 'fail');
  assert.equal(outcome({ pipeMaterial: 'other', measuredInstantOffPotentialMv: -900 }), 'incomplete');
  assert.equal(outcome({ pipeMaterial: 'ductile-iron', measuredInstantOffPotentialMv: -780, simulatedPolarizationShiftMv: 150 }), 'pass');
  // The material field belongs to pipes. A tank keeps its own metal, steel, whatever that field still holds.
  assert.equal(outcome({ assetType: 'tank', pipeMaterial: 'copper', measuredInstantOffPotentialMv: -900 }), 'pass');
})();

console.log('✓ cp criteria checks tests passed');
