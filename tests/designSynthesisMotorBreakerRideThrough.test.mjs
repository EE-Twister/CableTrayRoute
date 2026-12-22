import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { screenMotorBreakerRideThrough, evaluateMotorBreakerRideThrough } from '../analysis/designSynthesisMotorBreakerRideThrough.mjs';
import { generateDesignProposal } from '../analysis/designSynthesis.mjs';

const settings = [150, 180, 210, 240, 270, 300];
const base = { lockedRotorCurrentA: 90, lockedRotorPowerFactor: 0.3, ratedVoltageV: 460, circuitVoltageV: 480, allowedInstantaneousPickupA: settings };
const near = (actual, expected, tolerance = 1e-3) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);

test('hand-worked 10 hp case separates a likely trip, an open result and a pass', () => {
  // 90 A x 480/460 = 93.913 A; R/X = 0.3/0.953939 = 0.314485;
  // offset 1.02 + 0.98 e^(-0.943455) = 1.401483; peaks 131.617 A and 187.826 A.
  const low = screenMotorBreakerRideThrough({ ...base, instantaneousPickupA: 180 });
  near(low.startingCurrentA, 93.913);
  near(low.calculatedPeakEquivalentA, 131.617, 0.02);
  near(low.fullOffsetPeakEquivalentA, 187.826);
  near(low.lowestTripCurrentA, 126);
  assert.equal(low.status, 'fail');
  assert.equal(low.smallestPassingSettingA, 270);
  assert.equal(screenMotorBreakerRideThrough({ ...base, instantaneousPickupA: 210 }).outcome, 'between-peaks');
  assert.equal(screenMotorBreakerRideThrough({ ...base, instantaneousPickupA: 240 }).status, 'unevaluated');
  assert.equal(screenMotorBreakerRideThrough({ ...base, instantaneousPickupA: 270 }).status, 'pass');
});

test('the calculated offset stays within 3% of a point-on-wave simulation, and the simulation never reaches 2', () => {
  for (const powerFactor of [0.15, 0.2, 0.3, 0.45]) {
    const phi = Math.acos(powerFactor);
    let peak = 0;
    for (let a = 0; a < 180; a += 1) for (let t = 0; t <= 360; t += 1) {
      const alpha = a * Math.PI / 180; const wt = t * Math.PI / 180;
      peak = Math.max(peak, Math.abs(Math.sin(wt + alpha - phi) - Math.sin(alpha - phi) * Math.exp(-wt / Math.tan(phi))));
    }
    const { calculatedOffsetFactor } = screenMotorBreakerRideThrough({ ...base, lockedRotorPowerFactor: powerFactor });
    assert.ok(Math.abs(calculatedOffsetFactor / peak - 1) < 0.03, `${powerFactor}: ${calculatedOffsetFactor} vs ${peak}`);
    assert.ok(peak < 2);
  }
});

test('missing data and missing settings are never a pass', () => {
  for (const key of ['lockedRotorCurrentA', 'lockedRotorPowerFactor', 'ratedVoltageV', 'circuitVoltageV']) for (const value of [undefined, null, 0, -1, NaN, '90']) {
    assert.equal(screenMotorBreakerRideThrough({ ...base, instantaneousPickupA: 300, [key]: value }).status, 'unevaluated');
  }
  const unset = screenMotorBreakerRideThrough(base);
  assert.equal(unset.status, 'unevaluated');
  assert.equal(unset.smallestPassingSettingA, 270);
  assert.equal(screenMotorBreakerRideThrough({ ...base, lockedRotorCurrentA: 200 }).smallestPassingSettingA, null);
  near(screenMotorBreakerRideThrough({ ...base, lockedRotorPowerFactor: 1 }).calculatedOffsetFactor, 1.02);
  assert.equal(evaluateMotorBreakerRideThrough({ loads: [{ id: 'M', voltage: 480, motor: base }] }).status, 'unevaluated');
  assert.equal(evaluateMotorBreakerRideThrough({ loads: [] }).status, 'unevaluated');
});

function motorInput(pickup, method = 'inverse-time-breaker') {
  const input = JSON.parse(fs.readFileSync(new URL('../samples/design-synthesis-industrial.json', import.meta.url), 'utf8'));
  Object.assign(input.equipment[0], {
    kw: 9, voltage: 480, phases: 3, powerFactor: 0.86, duty: 'continuous', ratingsBasis: 'electrical-input-kW',
    motor: {
      ratedVoltageV: 460, fullLoadCurrentA: 14, fullLoadCurrentBasis: { reference: 'Synthetic basis' }, nameplateCurrentA: 12.8,
      nameplateHorsepower: 10, nameplateFrequencyHz: 60, rotorType: 'squirrel-cage', starterType: 'dol', lockedRotorCurrentA: 90, lockedRotorPowerFactor: 0.3,
    },
  });
  input.supply.availableFaultCurrentKA = 20;
  input.supply.motorStartingImpedance = { rOhm: 0.006, xOhm: 0.015, reference: 'Synthetic source study' };
  input.criteria.motorStarting = { minimumVoltagePu: 0.7 };
  input.criteria.motorStarter = { branchProtectionMethod: method, controlVoltageV: 24, controlCurrentType: 'DC', ...(pickup ? { instantaneousPickupA: pickup } : {}) };
  return input;
}

for (const [pickup, method, status] of [[150, undefined, 'fail'], [300, undefined, 'pass'], [undefined, undefined, 'unevaluated'], [undefined, 'manual-controller', 'unevaluated']]) {
  test(`generated proposal reports ${status} for ${method || 'branch breaker'} at ${pickup ?? 'no'} setting and stays blocked`, () => {
    const proposal = generateDesignProposal(motorInput(pickup, method));
    assert.equal(proposal.motorBreakerRideThrough.status, status);
    assert.deepEqual(proposal.checks.filter(item => item.id === 'motorBreakerRideThrough').map(item => item.status), [status]);
    const warnings = proposal.issues.filter(item => item.code === 'MOTOR_BREAKER_MAY_TRIP_ON_START');
    assert.deepEqual(warnings.map(item => item.severity), status === 'fail' ? ['warning'] : []);
    assert.equal(proposal.status, 'blocked');
    assert.ok(proposal.issues.some(item => item.code === 'MOTOR_PROTECTION_UNRESOLVED' && item.severity === 'blocking'));
  });
}
