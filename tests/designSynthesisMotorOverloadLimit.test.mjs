import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { screenMotorOverloadLimit, evaluateMotorOverloadLimits } from '../analysis/designSynthesisMotorOverloadLimit.mjs';
import { validateDesignSynthesisMotorInputs } from '../analysis/designSynthesisMotors.mjs';
import { buildDesignSynthesisProjectEquipmentAdoption } from '../analysis/designSynthesisProjectEquipment.mjs';
import { generateDesignProposal } from '../analysis/designSynthesis.mjs';

const base = { nameplateCurrentA: 20, nameplateHorsepower: 15, dialSettingA: 20, tripCalibrationMultiplier: 1.25 };
const screen = changes => screenMotorOverloadLimit({ ...base, ...changes });

test('nameplate markings choose the 125% or 115% limit at their exact boundaries', () => {
  for (const [marks, percent, status] of [
    [{ serviceFactor: 1.15 }, 125, 'pass'], [{ serviceFactor: 1.149 }, 115, 'fail'], [{ serviceFactor: 1 }, 115, 'fail'],
    [{ temperatureRiseC: 40 }, 125, 'pass'], [{ temperatureRiseC: 40.1 }, 115, 'fail'], [{ serviceFactor: 1, temperatureRiseC: 40 }, 125, 'pass'],
    [{ serviceFactor: 1.15, temperatureRiseC: 80 }, 125, 'pass'],
  ]) {
    const result = screen(marks);
    assert.equal(result.limitPercent, percent, JSON.stringify(marks));
    assert.equal(result.status, status, JSON.stringify(marks));
  }
  const over = screen({ serviceFactor: 1 });
  assert.equal(over.nominalTripA, 25);
  assert.ok(Math.abs(over.limitA - 23) < 1e-9 && Math.abs(over.maximumDialA - 18.4) < 1e-9);
  assert.match(over.message, /18\.40 A or less/);
  assert.equal(screen({ serviceFactor: 1, dialSettingA: 18.4 }).status, 'pass');
  assert.equal(screen({ serviceFactor: 1, dialSettingA: 18.41 }).status, 'fail');
});

test('dial equal to nameplate passes at 125% for every current despite rounding', () => {
  for (let current = 0.11; current < 73; current += 0.01) assert.equal(screen({ nameplateCurrentA: current, dialSettingA: current, serviceFactor: 1.15 }).status, 'pass', String(current));
});

test('missing markings pass only when the lower limit is met', () => {
  assert.equal(screen({}).outcome, 'marking-not-supplied');
  assert.equal(screen({}).status, 'unevaluated');
  assert.equal(screen({ dialSettingA: 18 }).status, 'pass');
  for (const changes of [{ nameplateHorsepower: 1 }, { nameplateHorsepower: undefined }, { nameplateCurrentA: NaN }, { tripCalibrationMultiplier: null }, { dialSettingA: null }]) assert.equal(screen({ serviceFactor: 1.15, ...changes }).status, 'unevaluated');
});

test('advice flags a relay range or running current above the permitted dial', () => {
  assert.match(screen({ serviceFactor: 1, relayMinA: 19 }).message, /lower range is needed/);
  assert.match(screen({ serviceFactor: 1, runningCurrentA: 19 }).message, /may trip in normal operation/);
  assert.doesNotMatch(screen({ serviceFactor: 1, relayMinA: 14, runningCurrentA: 18 }).message, /needed|normal operation/);
});

function motorInput(marks, method = 'inverse-time-breaker') {
  const input = JSON.parse(fs.readFileSync(new URL('../samples/design-synthesis-industrial.json', import.meta.url), 'utf8'));
  Object.assign(input.equipment[0], {
    kw: 9, voltage: 480, phases: 3, powerFactor: 0.86, duty: 'continuous', ratingsBasis: 'electrical-input-kW',
    motor: { ratedVoltageV: 460, fullLoadCurrentA: 14, fullLoadCurrentBasis: { reference: 'Synthetic basis' }, nameplateCurrentA: 12.8, nameplateHorsepower: 10, nameplateFrequencyHz: 60, rotorType: 'squirrel-cage', starterType: 'dol', lockedRotorCurrentA: 90, lockedRotorPowerFactor: 0.3, ...marks },
  });
  input.supply.availableFaultCurrentKA = 20;
  input.supply.voltageSystem = { connection: 'wye', grounding: 'solid', lineToGroundVoltageV: 277, reference: 'Synthetic' };
  input.supply.motorStartingImpedance = { rOhm: 0.006, xOhm: 0.015, reference: 'Synthetic source study' };
  input.criteria.code = 'NEC';
  input.criteria.motorStarting = { minimumVoltagePu: 0.7 };
  input.criteria.motorStarter = { branchProtectionMethod: method, controlVoltageV: 24, controlCurrentType: 'DC' };
  return input;
}

for (const method of ['inverse-time-breaker', 'manual-controller']) for (const [marks, status] of [[{ serviceFactor: 1.15 }, 'pass'], [{ serviceFactor: 1 }, 'fail'], [{}, 'unevaluated']]) {
  test(`${method} proposal reports ${status} for ${JSON.stringify(marks)} and stays blocked`, () => {
    const proposal = generateDesignProposal(motorInput(marks, method));
    assert.equal(proposal.motorOverloadLimits.status, status, JSON.stringify(proposal.motorOverloadLimits.cases));
    assert.equal(proposal.checks.filter(item => item.id === 'motorOverloadLimit').length, 1);
    assert.deepEqual(proposal.issues.filter(item => item.code === 'MOTOR_OVERLOAD_TRIP_LIMIT_EXCEEDED').map(item => item.severity), status === 'fail' ? ['warning'] : []);
    assert.equal(proposal.status, 'blocked');
    assert.ok(proposal.issues.some(item => item.code === 'MOTOR_PROTECTION_UNRESOLVED' && item.severity === 'blocking'));
    assert.equal(evaluateMotorOverloadLimits(proposal, { code: 'IEC' }).status, 'unevaluated');
  });
}

test('invalid markings block input and valid Equipment List values reach the motor', () => {
  for (const [key, code] of [['serviceFactor', 'INVALID_MOTOR_SERVICE_FACTOR'], ['temperatureRiseC', 'INVALID_MOTOR_TEMPERATURE_RISE']]) for (const value of [0, -1, NaN, '1.15', null, 500]) {
    assert.ok(validateDesignSynthesisMotorInputs(motorInput({ [key]: value })).inputIssues.some(item => item.code === code), `${key} ${value}`);
  }
  assert.ok(!validateDesignSynthesisMotorInputs(motorInput({ serviceFactor: 1.15, temperatureRiseC: 40 })).inputIssues.some(item => /SERVICE_FACTOR|TEMPERATURE_RISE/.test(item.code)));
  const equipment = [{ id: 'M10', tag: 'M10', category: 'Motor', kw: 8, voltage: 480, phases: 3, powerFactor: 0.8, duty: 'continuous', x: 0, y: 0, z: 0, motorRatedVoltageV: 460, motorFullLoadCurrentA: 14, motorFullLoadCurrentReference: 'Synthetic', motorNameplateCurrentA: 12.8, motorLockedRotorCurrentA: 90, motorLockedRotorPowerFactor: 0.3, motorStarterType: 'dol', motorServiceFactor: '1.15', motorTemperatureRiseC: '40' }];
  const adoption = buildDesignSynthesisProjectEquipmentAdoption({ equipment, loads: [], selectedEquipmentIds: ['M10'], projectId: 'P', scenario: 'base', projectFingerprint: 'f', acknowledgements: { electricalInputKW: true, voltageLineToLine: true, coordinatesFeet: true } });
  assert.equal(adoption.ok, true, JSON.stringify(adoption.issues));
  assert.equal(adoption.selectedRows[0].motor.serviceFactor, 1.15);
  assert.equal(adoption.selectedRows[0].motor.temperatureRiseC, 40);
});
