import assert from 'node:assert/strict';
import { applyMeasurementCorrections } from '../../src/studies/cp/measurementCorrections.js';

(function testOnPotentialCorrectionPath() {
  const result = applyMeasurementCorrections({
    measuredInstantOffPotentialMv: -780,
    simulatedPolarizationShiftMv: 105,
    measuredIrDropMv: 90,
    couponDepolarizationMv: null,
    testMethod: 'on-potential',
    measurementContext: 'native-soil',
    referenceElectrodeLocation: 'local',
    irDropCompensationMethod: 'calculated'
  });

  assert.equal(result.correctedValues.instantOffPotentialMv, -690);
  assert.equal(result.correctedValues.polarizationShiftMv, 105);
  assert.equal(result.warnings.length, 0);
})();

// 49 CFR 192, Appendix D, section III (law.cornell.edu/cfr/text/49/appendix-D_to_part_192): the reading right after the
// current is interrupted is the base reading, and the decay is measured from it. It is a polarized potential already, so
// -820 mV stays -820 mV. The decay used to be taken off it (-700 mV), which is the potential without protection.
(function testCouponFallbackForPolarizationShift() {
  const result = applyMeasurementCorrections({
    measuredInstantOffPotentialMv: -820,
    simulatedPolarizationShiftMv: null,
    measuredIrDropMv: null,
    couponDepolarizationMv: 120,
    testMethod: 'coupon',
    measurementContext: 'unknown',
    referenceElectrodeLocation: 'unknown',
    irDropCompensationMethod: 'none'
  });

  assert.equal(result.correctedValues.instantOffPotentialMv, -820);
  assert.equal(result.correctedValues.polarizationShiftMv, 120);
  assert.equal(result.warnings.length, 2);
})();

console.log('✓ cp measurement correction tests passed');
