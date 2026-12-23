import assert from 'node:assert/strict';
import { runBatterySizingAnalysis } from '../analysis/batterySizing.mjs';
import { buildBatteryProjectInputs, buildGeneratorProjectInputs } from '../analysis/projectIntegration.mjs';
import {
  buildMotorStartProjectInputs,
  summarizeMotorStartDemand,
} from '../analysis/motorStartProjectInputs.mjs';

const projectInputs = buildMotorStartProjectInputs({
  oneLine: {
    sheets: [{
      components: [{
        id: 'MTR-101',
        type: 'motor',
        tag: 'MTR-101',
        voltage: 480,
        props: { thevenin_r: 0.01, thevenin_x: 0.04 },
      }],
    }],
  },
  equipment: [
    { id: 'eq-1', tag: 'MTR-101', category: 'Motor', hp: 100, efficiency: 0.93 },
    { id: 'eq-2', tag: 'P-202', category: 'Motor pump', hp: 50, voltage: 480 },
  ],
  loads: [
    { id: 'load-1', equipmentId: 'eq-1', tag: 'MTR-101', loadType: 'Motor', hp: 100, pf: 0.86 },
    { id: 'load-2', equipmentId: 'eq-2', tag: 'P-202', loadType: 'Motor', hp: 50, pf: 0.84, voltage: '' },
    { id: 'load-3', tag: 'FAN-303', description: 'Exhaust fan motor', hp: 25, voltage: 480 },
  ],
  studies: { loadFlow: { converged: true } },
});

assert.equal(projectInputs.motors.length, 3, 'linked schedule records should merge instead of duplicating motors');
const linked = projectInputs.motors.find(motor => motor.tag === 'MTR-101');
assert.equal(linked.hp, 100, 'equipment horsepower should fill the One-Line record');
assert.equal(linked.pf, 0.86, 'load power factor should fill the One-Line record');
assert.equal(linked.voltage, 480, 'One-Line voltage should be retained');
assert.deepEqual(
  linked.projectSources.map(source => source.label),
  ['Equipment List', 'Load List', 'One-Line'],
  'source provenance should identify every merged project record'
);
assert.ok(projectInputs.motors.some(motor => motor.tag === 'P-202'), 'equipment motors not placed on the One-Line should remain available');
assert.equal(projectInputs.motors.find(motor => motor.tag === 'P-202').voltage, 480, 'blank load fields must not erase populated equipment values');
assert.ok(projectInputs.motors.some(motor => motor.tag === 'FAN-303'), 'load-only motors should remain available');
assert.equal(projectInputs.sourceCounts.loadFlow, 1, 'available Load Flow context should be disclosed');
assert.deepEqual(projectInputs.missing, ['Source R and X for P-202, FAN-303. No Short Circuit study is saved. Run Short Circuit, or enter the available fault current.'],
  'names the motors with no source impedance, not the one that has it');

const empty = buildMotorStartProjectInputs();
assert.deepEqual(empty.motors, []);
assert.equal(empty.missing.length, 1);

const demand = summarizeMotorStartDemand([
  { id: 'M1', label: 'Motor 1', volts: 480, powerFactor: 0.85, hp: 100, efficiency: 0.92 },
  { id: 'M2', label: 'Motor 2', volts: 480, powerFactor: 0.90, hp: 50, efficiency: 0.91 },
], [
  { id: 'M1', label: 'Motor 1', inrushKA: 0.75 },
  { id: 'M2', label: 'Motor 2', inrushKA: 0.40 },
]);

assert.equal(demand.controllingMotor.id, 'M1');
assert.equal(demand.startingKva, 623.54);
// The kW of a start comes from the motor's power factor at standstill, 0.3 where none is entered: 623.54 x 0.3 = 187.06. It was
// 623.54 x the running 0.85 = 530.01.
assert.equal(demand.startingKw, 187.06);
assert.equal(demand.peakLoadKw, demand.startingKw);
assert.equal(demand.motorDemandSummaries.length, 2);

// https://www.ecmweb.com/basics/article/20885994/sizing-gen-sets-for-large-motor-starting : 200 hp code G, 1180 kVA at a starting
// power factor of 0.25 is 295 kW. 1180 kVA at 480 V is 1.41933 kA.
const published = { id: 'M', volts: 480, powerFactor: 0.91, startingPowerFactor: 0.25, hp: 200, efficiency: 0.92 };
const ecm = summarizeMotorStartDemand([published], [{ id: 'M', inrushKA: 1.41933 }]);
assert.ok(Math.abs(ecm.startingKva - 1180) < 0.1 && Math.abs(ecm.startingKw - 295) < 0.1, JSON.stringify(ecm));
assert.equal(ecm.controllingMotor.startingPowerFactor, 0.25);
// A drive starts its motor at about the running power factor.
assert.ok(Math.abs(summarizeMotorStartDemand([published], [{ id: 'M', inrushKA: 0.26, starterType: 'vfd' }]).startingKw - Math.sqrt(3) * 480 * 0.26 * 0.91) < 0.01);

// The UPS still carries the starting kVA: 295 kW / 0.9 would be a 328 kVA UPS for a 1180 kVA start.
const battery = buildBatteryProjectInputs({ loads: [], studies: { motorStart: ecm }, allowUnassessedStudies: true });
assert.deepEqual([battery.inputs.peakLoadKw, battery.inputs.peakStartingKva], [ecm.startingKw, ecm.startingKva]);
const ups = runBatterySizingAnalysis({ ...battery.inputs, averageLoadKw: 100, runtimeHours: 1, chemistry: 'lead-acid-agm', ambientTempC: 25, upsPowerFactor: 0.9 });
assert.ok(Math.abs(ups.kvaRequired - 1180) < 0.1 && ups.standardKva === null, `${ups.kvaRequired} kVA`);
assert.equal(runBatterySizingAnalysis({ averageLoadKw: 45, peakLoadKw: 45, runtimeHours: 1, chemistry: 'lead-acid-agm', upsPowerFactor: 0.9 }).kvaRequired, 50, 'as before with no motor start');
assert.equal(buildGeneratorProjectInputs({ studies: { motorStart: ecm }, allowUnassessedStudies: true }).inputs.motorStartPf, 0.25);
// On a drive the running power factor is no starting power factor: 6 times the current at 0.91 would be five times the engine power.
const driven = summarizeMotorStartDemand([published], [{ id: 'M', inrushKA: 0.26, starterType: 'vfd' }]);
assert.equal(buildGeneratorProjectInputs({ studies: { motorStart: driven }, allowUnassessedStudies: true }).inputs.motorStartPf, null);
const inTable = loads => buildGeneratorProjectInputs({ loads, studies: { motorStart: ecm }, allowUnassessedStudies: true }).inputs.motorLoadKw;
assert.equal(inTable([{ id: 'M', hp: 200, kw: 149.2, efficiency: 92, demandFactor: 0.5 }, { id: 'L', kw: 10 }]), Number((149.2 / 0.92 / 2).toFixed(3)));
assert.equal(inTable([{ id: 'L', kw: 10 }]), null, 'the motor is not in the Load List');
assert.equal(inTable([{ id: 'A', tag: 'M', kw: 10 }, { id: 'B', description: 'M', kw: 20 }]), null, 'two loads could be it');

console.log('motor start project input tests passed');
