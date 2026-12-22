import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { generateDesignProposal } from '../analysis/designSynthesis.mjs';
import { evaluateMotorCoordination, screenBreakerPair } from '../analysis/designSynthesisMotorCoordination.mjs';
import selectivity from '../data/siemens3vaSelectivity.json' with { type: 'json' };
import devices from '../data/designSynthesisDevices.json' with { type: 'json' };
import { reviewProjectEligibility } from '../src/design-synthesis/reviewProject.mjs';

const MOTOR_ID = 'L-03';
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


const siemens = (catalogNumber, continuousCurrentA) => ({ catalogNumber, continuousCurrentA });
const motor25 = siemens('3VA5125-6EC31-0AA0', 25);
const blockers = proposal => proposal.issues.filter(item => item.severity === 'blocking').map(item => item.code);

test('each Siemens table row has one value for every upstream rating', () => {
  for (const [downstream, tables] of Object.entries(selectivity.downstream)) for (const [upstream, table] of Object.entries(tables)) {
    for (const [rating, row] of Object.entries(table.rows)) {
      assert.equal(row.length, table.ratings.length, `${downstream} ${rating} under ${upstream}`);
      assert.ok(row.every(value => value === 'y' || value === 'n' || value > 0));
    }
  }
});

test('published Siemens pairs follow the guide on page 12, 13 and 16', () => {
  const pair = (downstream, upstream, faultCurrentA) => screenBreakerPair({ downstream, upstream, faultCurrentA });
  const under80 = siemens('3VA5180-5EF31-0AA0', 80);
  assert.deepEqual([640, 641].map(current => pair(motor25, under80, current).selective), ['yes', 'no']);
  assert.equal(pair(motor25, under80, 641).to01s, 'yes');
  assert.equal(pair(motor25, under80, null).selective, 'not-established');
  assert.equal(pair(motor25, siemens('3VA6225-7KQ31-0AA0', 250), 50000).selective, 'yes');
  assert.equal(pair(siemens('3VA5170-6EC31-0AA0', 70), siemens('3VA6210-6HL31-0AA0', 100), 100).to01s, 'no');
  assert.equal(pair(siemens('3VA5290-6EC31-0AA0', 90), siemens('3VA6225-7KQ31-0AA0', 250), 2601).selective, 'no');
});

test('a pair outside the published data is not established', () => {
  assert.equal(screenBreakerPair({ downstream: motor25, upstream: siemens('3VA5199-5EF31-0AA0', 99), faultCurrentA: 500 }).selective, 'not-established');
  assert.equal(screenBreakerPair({ downstream: null, upstream: motor25 }).selective, 'not-established');
});

test('an Eaton feeder breaker fails only where its curve shows an instantaneous trip', () => {
  const upstream = devices.records.find(item => item.id === 'eaton_series_c_hfd3080');
  const at = upstreamCurrentA => screenBreakerPair({ downstream: motor25, upstream, faultCurrentA: upstreamCurrentA, upstreamCurrentA, voltageVac: 480 });
  assert.equal(at(5000).selective, 'no');
  assert.equal(at(17000).selective, 'no');
  assert.equal(at(5000).to01s, 'not-established');
  assert.equal(at(500).selective, 'not-established');
});

test('without a requirement the result is a warning, and with one it blocks but can be reviewed', () => {
  const plain = generateDesignProposal(motorInput());
  assert.equal(plain.motorCoordination.requirement, 'not-specified');
  assert.equal(plain.motorCoordination.status, 'fail');
  assert.deepEqual(blockers(plain), ['MOTOR_PROTECTION_UNRESOLVED']);
  assert.ok(plain.issues.some(item => item.code === 'MOTOR_BREAKERS_NOT_COORDINATED' && item.severity === 'warning'));
  assert.deepEqual(plain.checks.filter(item => item.id === 'motorCoordination').map(item => item.status), ['fail']);

  for (const coordinationRequirement of ['selective', '0.1-seconds']) {
    const input = motorInput();
    input.criteria.coordinationRequirement = coordinationRequirement;
    const proposal = generateDesignProposal(input);
    assert.deepEqual(blockers(proposal), ['MOTOR_PROTECTION_UNRESOLVED', 'MOTOR_COORDINATION_REQUIRED']);
    assert.equal(reviewProjectEligibility(proposal).ok, true);
  }
});

test('a required check blocks when no fault study is supplied', () => {
  const input = motorInput();
  delete input.faultStudy;
  input.criteria.coordinationRequirement = 'selective';
  assert.ok(blockers(generateDesignProposal(input)).includes('MOTOR_COORDINATION_REQUIRED'));
});

test('a coordinated Siemens feeder breaker clears the requirement', () => {
  const input = motorInput();
  input.criteria.coordinationRequirement = 'selective';
  const proposal = generateDesignProposal(input);
  const feeder = proposal.cables.find(item => item.to === proposal.cables.find(row => row.loadId === MOTOR_ID).from);
  feeder.protectiveDevice = { ...feeder.protectiveDevice, catalogNumber: '3VA6225-7KQ31-0AA0', continuousCurrentA: 250 };
  const result = evaluateMotorCoordination(proposal, input.criteria);
  assert.equal(result.status, 'pass');
  assert.deepEqual(result.issues, []);
});

test('an unknown requirement is rejected', () => {
  const input = motorInput();
  input.criteria.coordinationRequirement = 'sometimes';
  assert.ok(blockers(generateDesignProposal(input)).includes('INVALID_COORDINATION_REQUIREMENT'));
});
