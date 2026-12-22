import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { generateDesignProposal } from '../analysis/designSynthesis.mjs';
import { moldedCaseTestXr, screenBreakerPeakDuty } from '../analysis/designSynthesisMotorFaultDuty.mjs';
import { reviewProjectEligibility } from '../src/design-synthesis/reviewProject.mjs';

const MOTOR_ID = 'L-03';
const kappa = xr => 1.02 + 0.98 * Math.exp(-3 / xr);

function motorInput({ availableFaultCurrentKA = 20, utility = { rOhm: 0.006, xOhm: 0.015 }, motorInService = true } = {}) {
  const input = JSON.parse(fs.readFileSync(new URL('../samples/design-synthesis-tray-congestion.json', import.meta.url), 'utf8'));
  input.equipment = Array.from({ length: 3 }, (_, index) => ({ ...input.equipment[0], id: `L-0${index + 1}`, tag: `L-0${index + 1}` }));
  Object.assign(input.equipment[2], { kw: 9, powerFactor: 0.86, duty: 'continuous', ratingsBasis: 'electrical-input-kW', motor: {
    ratedVoltageV: 460, fullLoadCurrentA: 14, fullLoadCurrentBasis: { reference: 'Synthetic referenced motor current' },
    nameplateCurrentA: 12.8, nameplateHorsepower: 10, nameplateFrequencyHz: 60,
    lockedRotorCurrentA: 90, lockedRotorPowerFactor: 0.3, starterType: 'dol', rotorType: 'squirrel-cage',
  } });
  input.supply.availableFaultCurrentKA = availableFaultCurrentKA;
  input.supply.motorStartingImpedance = { ...utility, reference: 'Test starting source' };
  input.criteria.motorStarting = { minimumVoltagePu: 0.8 };
  input.criteria.motorStarter = { controlVoltageV: 24, controlCurrentType: 'DC', branchProtectionMethod: 'inverse-time-breaker', instantaneousPickupA: 150 };
  input.faultStudy = {
    networkBaseMVA: 1,
    sourceInventory: { status: 'complete', reference: 'Test source inventory; not field verified' },
    sources: [
      { equipmentId: 'S', emfPhaseV: { re: 480 / Math.sqrt(3), im: 0 }, impedance: { ...utility }, inService: true, reference: 'Test utility equivalent' },
      { equipmentId: MOTOR_ID, emfPhaseV: { re: 460 / Math.sqrt(3), im: 0 }, impedance: { rOhm: 1, xOhm: 3 }, inService: motorInService, reference: 'Test motor equivalent' },
    ],
  };
  return input;
}

const blockers = proposal => proposal.issues.filter(item => item.severity === 'blocking').map(item => item.code);
const dutyCheck = proposal => proposal.checks.filter(item => item.id === 'motorFaultDuty').map(item => item.status);

test('test-circuit X/R follows the interrupting rating range', () => {
  assert.deepEqual([5, 10, 10.1, 20, 20.1, 65].map(moldedCaseTestXr), [1.7, 1.7, 3.2, 3.2, 4.9, 4.9]);
});

test('peaks match the published factors of 2.2 at X/R 4.9 and 2.3 at X/R 6.6', () => {
  assert.equal((screenBreakerPeakDuty({ faultCurrentKA: 1, xr: 4.9, ratingKA: 65 }).peakKA).toFixed(1), '2.2');
  assert.equal((screenBreakerPeakDuty({ faultCurrentKA: 1, xr: 6.6, ratingKA: 65 }).peakKA).toFixed(1), '2.3');
});

test('a fault at the full rating passes up to the test X/R and fails above it', () => {
  for (const [ratingKA, testXr] of [[10, 1.7], [18, 3.2], [35, 4.9]]) {
    assert.equal(screenBreakerPeakDuty({ faultCurrentKA: ratingKA, xr: testXr, ratingKA }).status, 'pass');
    assert.equal(screenBreakerPeakDuty({ faultCurrentKA: ratingKA, xr: testXr + 0.1, ratingKA }).outcome, 'peak-exceeded');
  }
  assert.equal(screenBreakerPeakDuty({ faultCurrentKA: 36, xr: 1, ratingKA: 35 }).outcome, 'symmetrical-rating-exceeded');
  assert.equal(screenBreakerPeakDuty({ faultCurrentKA: 10, xr: Infinity, ratingKA: 35 }).peakKA, 20 * Math.SQRT2);
  assert.equal(screenBreakerPeakDuty({ faultCurrentKA: 10, xr: 5, ratingKA: null }).status, 'unevaluated');
  assert.equal(screenBreakerPeakDuty({ faultCurrentKA: 10, xr: undefined, ratingKA: 35 }).status, 'unevaluated');
});

test('a motor proposal without a fault study is blocked but can still be reviewed', () => {
  const input = motorInput();
  delete input.faultStudy;
  const proposal = generateDesignProposal(input);
  assert.deepEqual(blockers(proposal), ['MOTOR_PROTECTION_UNRESOLVED', 'MOTOR_FAULT_STUDY_REQUIRED']);
  assert.equal(proposal.summary.blockedCount, 2);
  assert.equal(proposal.motorFaultDuty.studyStatus, 'missing');
  assert.deepEqual(dutyCheck(proposal), ['unevaluated']);
  assert.equal(reviewProjectEligibility(proposal).ok, true);
});

test('a proposal without motors does not need a fault study', () => {
  const input = motorInput();
  delete input.faultStudy;
  delete input.equipment[2].motor;
  const proposal = generateDesignProposal(input);
  assert.equal(proposal.motorFaultDuty, undefined);
  assert.ok(!proposal.issues.some(item => item.code === 'MOTOR_FAULT_STUDY_REQUIRED'));
});

test('an evaluated study checks every breaker, using X/R from an independent network reduction', () => {
  const proposal = generateDesignProposal(motorInput());
  assert.deepEqual(blockers(proposal), ['MOTOR_PROTECTION_UNRESOLVED']);
  assert.deepEqual(dutyCheck(proposal), ['pass']);
  assert.equal(proposal.motorFaultDuty.cases.length, proposal.cables.length);
  const row = proposal.motorFaultDuty.cases.find(item => item.motorId === MOTOR_ID);

  // Two paths meet at the panel: utility + feeder, and motor + branch cable, with reactance at 24 Hz.
  const ohms = cable => [cable.r_ohm_per_kft * cable.lengthFt / 1000, cable.x_ohm_per_kft * cable.lengthFt / 1000];
  const branch = proposal.cables.find(item => item.to === MOTOR_ID);
  const feeder = proposal.cables.find(item => item.to === branch.from);
  const admittance = ([r, x], source) => {
    const re = r + source.rOhm; const im = 0.4 * (x + source.xOhm); const square = re ** 2 + im ** 2;
    return [re / square, im / square];
  };
  const sources = proposal.faultStudy.sources;
  const paths = [admittance(ohms(feeder), sources[0].impedance), admittance(ohms(branch), sources[1].impedance)];
  const xr = (paths[0][1] + paths[1][1]) / (paths[0][0] + paths[1][0]) / 0.4;
  assert.ok(Math.abs(row.xr - xr) < 1e-9 * xr, `${row.xr} vs ${xr}`);
  assert.ok(Math.abs(row.peakKA - Math.SQRT2 * kappa(xr) * row.faultCurrentKA) < 1e-9);
  assert.equal(row.busId, branch.from);
});

test('a breaker can pass its symmetrical rating and still fail on peak current', () => {
  const proposal = generateDesignProposal(motorInput({ availableFaultCurrentKA: 34.5, utility: { rOhm: 0.0003, xOhm: 0.0081 } }));
  const row = proposal.motorFaultDuty.cases.find(item => item.outcome === 'peak-exceeded');
  assert.ok(row, JSON.stringify(proposal.motorFaultDuty.cases));
  assert.ok(row.faultCurrentKA <= row.ratingKA);
  assert.deepEqual(dutyCheck(proposal), ['fail']);
  assert.ok(blockers(proposal).includes('MOTOR_BREAKER_PEAK_DUTY_EXCEEDED'));
  assert.ok(!blockers(proposal).includes('DEVICE_FAULT_SCREEN_RATING_EXCEEDED'));
  assert.equal(proposal.summary.blockedCount, blockers(proposal).length);
  assert.equal(reviewProjectEligibility(proposal).ok, false);
});

test('a motor modeled as out of service cannot give a pass', () => {
  const proposal = generateDesignProposal(motorInput({ motorInService: false }));
  assert.deepEqual(proposal.motorFaultDuty.motorsWithoutContribution, [MOTOR_ID]);
  assert.deepEqual(dutyCheck(proposal), ['unevaluated']);
  assert.ok(proposal.motorFaultDuty.cases.every(item => item.outcome === 'motor-contribution-excluded'));
});

test('a fault study that does not evaluate leaves the check open', () => {
  const input = motorInput();
  input.faultStudy.sources.pop();
  const proposal = generateDesignProposal(input);
  assert.equal(proposal.motorFaultDuty.studyStatus, 'blocked');
  assert.deepEqual(dutyCheck(proposal), ['unevaluated']);
  assert.ok(blockers(proposal).includes('FAULT_STUDY_SOURCE_COVERAGE_MISSING'));
  assert.ok(!blockers(proposal).includes('MOTOR_FAULT_STUDY_REQUIRED'));
});

test('fault scenarios satisfy the requirement and are each checked', () => {
  const input = motorInput();
  const running = input.faultStudy;
  const stopped = motorInput({ motorInService: false }).faultStudy;
  delete input.faultStudy;
  input.faultScenarios = [
    { id: 'running', reference: 'Motor running', study: running },
    { id: 'stopped', reference: 'Motor stopped', study: stopped },
  ];
  const proposal = generateDesignProposal(input);
  assert.deepEqual(blockers(proposal), ['MOTOR_PROTECTION_UNRESOLVED'], JSON.stringify(proposal.issues));
  assert.deepEqual(dutyCheck(proposal), ['pass']);
  assert.deepEqual([...new Set(proposal.motorFaultDuty.cases.map(item => item.scenarioId))], ['running', 'stopped']);
  assert.equal(proposal.motorFaultDuty.cases.length, 2 * proposal.cables.length);
});
