import assert from 'node:assert/strict';
import {
  buildBatteryProjectInputs,
  buildOneLineProjectView,
  buildBusDuctProjectInputs,
  buildBessHazardProjectInputs,
  buildCableThermalProjectInputs,
  buildProjectScopeOptions,
  buildVoltageFlickerProjectInputs,
  buildGeneratorProjectInputs,
  createStudyInputSnapshot,
  getStudyStaleness,
  hashProjectInputs,
  normalizeProjectMeta,
  normalizeProjectEntities,
  normalizeOneLineReferences,
  resolveProjectScope,
  projectLoadRows,
  withStudyProvenance,
} from '../analysis/projectIntegration.mjs';

const loads = [
  { id: 'L-1', description: 'Critical lighting', kw: 20, quantity: 4, demandFactor: 1 },
  { id: 'L-2', description: 'HVAC', kw: 75, demandFactor: 0.8 },
  { id: 'L-3', description: 'Pump', hp: 100, efficiency: 0.9, demandFactor: 0.5 },
];

const normalizedLoads = projectLoadRows(loads);
assert.equal(normalizedLoads.length, 3);
assert.equal(normalizedLoads[0].kw, 20, 'legacy quantity must not multiply a uniquely tagged project load');
assert.equal(normalizedLoads[2].kw, 82.889);
assert.equal(normalizedLoads[2].sourcePath, 'loads.L-3');

const meta = normalizeProjectMeta({
  projectNumber: 'P-2401',
  owner: 'Example Owner',
  location: 'Plant 1',
  altitudeFt: '1250',
  ambientTempC: '46',
}, 'Fallback Project');
assert.equal(meta.name, 'Fallback Project');
assert.equal(meta.number, 'P-2401');
assert.equal(meta.client, 'Example Owner');
assert.equal(meta.altitudeFt, 1250);
assert.equal(meta.ambientTempC, 46);

const battery = buildBatteryProjectInputs({
  loads,
  studies: { motorStart: { peakLoadKw: 180 } },
  allowUnassessedStudies: true,
  designBasis: { sizingDefaults: { defaultPowerFactor: 0.92 } },
  projectMeta: { name: 'Project Alpha', batteryRuntimeHours: 1.5, ambientTempC: 30 },
});
assert.equal(battery.inputs.systemLabel, 'Project Alpha');
assert.equal(battery.inputs.averageLoadKw, 121.445);
// The study names no motor, so all of the running load counts beside its start: 180 + 121.445 kW.
assert.equal(battery.inputs.peakLoadKw, 301.445);
assert.equal(battery.inputs.runtimeHours, 1.5);
assert.equal(battery.inputs.upsPowerFactor, 0.92);
assert.equal(battery.missing.length, 0);

// 100 kW and 50 kW run, and the start of the 50 kW motor takes 121.55 kW: 121.55 + 100 = 221.55 kW, not 121.55.
const startAndRest = buildBatteryProjectInputs({
  loads: [{ id: 'A', tag: 'HTR-1', kw: 100, powerFactor: 1 }, { id: 'B', tag: 'CMP-101', kw: 50, powerFactor: 1 }],
  studies: { motorStart: { peakLoadKw: 121.55, controllingMotor: { id: 'comp-cmp-101', label: 'CMP-101', startingKva: 143, startingKw: 121.55 } } },
  allowUnassessedStudies: true,
});
assert.equal(startAndRest.inputs.averageLoadKw, 150);
assert.equal(startAndRest.inputs.peakLoadKw, 221.55);
assert.deepEqual(startAndRest.startingPeak, { motor: 'CMP-101', startKw: 121.55, startKva: 143, restKw: 100, peakKw: 221.55 });
assert.equal(startAndRest.bindings.peakLoadKw.detail, '121.55 kW while CMP-101 starts + 100 kW for everything else that runs = 221.55 kW.');
// The largest motor isn't on this UPS, the second one is: 60 + 100 kW.
const second = buildBatteryProjectInputs({
  loads: [{ id: 'A', tag: 'HTR-1', kw: 100, powerFactor: 1 }, { id: 'B', tag: 'CMP-101', kw: 50, powerFactor: 1 }, { id: 'C', tag: 'FAN-1', kw: 20, powerFactor: 1 }],
  servedLoadIds: ['A', 'C'], allowUnassessedStudies: true,
  studies: { motorStart: { peakLoadKw: 121.55, controllingMotor: { id: 'B', label: 'CMP-101' }, motorDemandSummaries: [{ id: 'B', label: 'CMP-101', startingKw: 121.55 }, { id: 'C', label: 'FAN-1', startingKw: 60 }] } },
});
assert.equal(second.inputs.peakLoadKw, 160);

const withheldMotorStart = buildBatteryProjectInputs({
  loads,
  studies: { motorStart: { peakLoadKw: 180 } },
});
assert.equal(withheldMotorStart.inputs.peakLoadKw, withheldMotorStart.inputs.averageLoadKw,
  'unassessed motor-start results must not drive battery sizing');

const staleMotorStart = buildBatteryProjectInputs({
  loads: [],
  studies: { motorStart: { peakLoadKw: 180 } },
  studyAssessments: { motorStart: { eligible: false, freshness: 'stale', validity: { state: 'evaluated' } } },
});
assert.equal(staleMotorStart.inputs.peakLoadKw, null,
  'stale motor-start values must not remain in an unoverridden battery field');

const generator = buildGeneratorProjectInputs({
  loads,
  equipment: [{ id: 'M-200', description: 'Fire pump', horsepower: 200, powerFactor: 0.86, efficiency: 0.94 }],
  projectMeta: { name: 'Project Alpha', site: 'North Utility Yard', altitudeFt: 1250, ambientTempC: 46 },
});
assert.equal(generator.inputs.projectLabel, 'North Utility Yard');
assert.equal(generator.inputs.loads.length, 3);
assert.equal(generator.inputs.motorHp, 200);
assert.equal(generator.inputs.motorPf, 0.86);
assert.equal(generator.inputs.motorEff, 0.94);

const generatorFromMotorStart = buildGeneratorProjectInputs({
  loads,
  equipment: [{ id: 'M-200', description: 'Fire pump', horsepower: 200, powerFactor: 0.86, efficiency: 0.94 }],
  studies: {
    motorStart: {
      controllingMotor: { id: 'M-300', label: 'Cooling Water Pump', hp: 300, powerFactor: 0.82, efficiency: 0.95 },
    },
  },
  allowUnassessedStudies: true,
});
assert.equal(generatorFromMotorStart.inputs.motorHp, 300);
assert.equal(generatorFromMotorStart.inputs.motorPf, 0.82);
assert.equal(generatorFromMotorStart.bindings.motorHp.sourcePath, 'studyResults.motorStart.controllingMotor.hp');

const staleGeneratorMotor = buildGeneratorProjectInputs({
  loads: [],
  equipment: [],
  studies: { motorStart: { controllingMotor: { hp: 300, powerFactor: 0.82, efficiency: 0.95 } } },
  studyAssessments: { motorStart: { eligible: false, freshness: 'stale', validity: { state: 'evaluated' } } },
});
assert.equal(staleGeneratorMotor.inputs.motorHp, 0,
  'stale motor-start values must not remain in an unoverridden generator field');

const inferredMotor = buildGeneratorProjectInputs({
  loads: [{ tag: 'PMP-101', description: 'Cooling water pump motor', loadType: 'Motor', kw: 18.6, powerFactor: 85, efficiency: 92 }],
});
// The Load List kW is shaft output: 18.6 / 0.746 = 24.9, a 25 hp pump.
assert.equal(inferredMotor.inputs.motorHp, 24.9);
assert.equal(inferredMotor.inputs.motorPf, 0.85);
assert.equal(inferredMotor.inputs.motorEff, 0.92);

assert.equal(hashProjectInputs({ b: 2, a: 1 }), hashProjectInputs({ a: 1, b: 2 }));
const originalSnapshot = createStudyInputSnapshot('batterySizing', battery.inputs, battery.bindings, []);
const savedResult = withStudyProvenance({ selectedKwh: 250 }, originalSnapshot);
assert.equal(getStudyStaleness(savedResult, originalSnapshot).status, 'current');

const changedSnapshot = createStudyInputSnapshot(
  'batterySizing',
  { ...battery.inputs, averageLoadKw: battery.inputs.averageLoadKw + 10 },
  battery.bindings,
  []
);
const stale = getStudyStaleness(savedResult, changedSnapshot);
assert.equal(stale.status, 'stale');
assert.deepEqual(stale.changedFields, ['averageLoadKw']);

const emptyBattery = buildBatteryProjectInputs({ loads: [] });
assert.equal(emptyBattery.missing.length, 1);
assert.equal(emptyBattery.inputs.averageLoadKw, null);
assert.equal(emptyBattery.inputs.peakLoadKw, null);

const entities = normalizeProjectEntities({
  equipment: [{ tag: 'PMP-101', description: 'Pump' }, { tag: 'MCC-101' }],
  loads: [{ tag: 'PMP-101', source: 'MCC-101', kw: 18.6 }],
  cables: [{ tag: 'CBL-1', from: 'MCC-101', to: 'PMP-101' }],
});
assert.equal(entities.equipment[0].id, 'pmp-101');
assert.equal(entities.loads[0].equipmentId, 'pmp-101');
assert.equal(entities.cables[0].circuitId, 'cbl-1');
assert.equal(entities.cables[0].sourceEquipmentId, 'mcc-101');
assert.equal(entities.cables[0].targetEquipmentId, 'pmp-101');

const linkedOneLine = normalizeOneLineReferences({
  sheets: [{
    components: [{ id: 'visual-pump', ref: 'PMP-101' }],
    connections: [{ source: 'visual-mcc', target: 'visual-pump', cable: { tag: 'CBL-1', length: 95 } }],
  }],
}, entities);
assert.equal(linkedOneLine.sheets[0].components[0].entityId, 'pmp-101');
assert.equal(linkedOneLine.sheets[0].connections[0].circuitId, 'cbl-1');

const projectedOneLine = buildOneLineProjectView(linkedOneLine, {
  ...entities,
  cables: [{ ...entities.cables[0], length: 120, conductor_size: '#2 AWG' }],
});
assert.equal(projectedOneLine.sheets[0].components[0].projectEntity.description, 'Pump');
assert.equal(projectedOneLine.sheets[0].connections[0].cable.length, 120);
assert.equal(projectedOneLine.sheets[0].connections[0].cable.conductor_size, '#2 AWG');

const projectedBus = buildOneLineProjectView({
  sheets: [{ components: [{ id: 'visual-mcc', entityId: 'mcc-101', type: 'bus', width: 900, height: 20 }], connections: [] }],
}, {
  equipment: [{ id: 'mcc-101', tag: 'MCC-101', width: '', height: '' }],
});
assert.equal(projectedBus.sheets[0].components[0].width, 900);
assert.equal(projectedBus.sheets[0].components[0].height, 20);

const scopedProject = {
  equipment: [{ tag: 'MCC-101', voltage: 480 }, { tag: 'PMP-101', description: 'Cooling pump', voltage: 480, subCategory: 'Pump' }],
  loads: [{ tag: 'PMP-101', description: 'Cooling pump motor', loadType: 'Motor', kw: 18.6, powerFactor: 85, efficiency: 92, phases: 3, startsPerHour: 6 }],
  cables: [{ tag: 'CBL-1', from: 'MCC-101', to: 'PMP-101', conductor_size: '#4 AWG', conductor_material: 'Copper', conductors: 3, length_ft: 95, voltage: 480, raceway_ids: ['TR-1'] }],
  trays: [{ id: 'TR-1' }],
  conduits: [],
  studies: { shortCircuit: { availableFaultKa: 22.4, xrRatio: 12 } },
  allowUnassessedStudies: true,
  projectMeta: { maxAmbientTempC: 45 },
  designBasis: { sizingDefaults: { insulationType: 'THWN-2', installationType: 'conduit' } },
};
const scopeOptions = buildProjectScopeOptions(scopedProject, ['load', 'circuit']);
assert.equal(scopeOptions.length, 2);
const pumpScope = resolveProjectScope(scopeOptions.find(option => option.kind === 'load').value, scopedProject);
assert.equal(pumpScope.voltageV, 480);
assert.equal(pumpScope.lengthFt, 95);
assert.equal(pumpScope.faultCurrentKA, 22.4);
assert.ok(pumpScope.currentA > 25 && pumpScope.currentA < 30);

const fallbackFaultScope = resolveProjectScope(scopeOptions.find(option => option.kind === 'load').value, {
  ...scopedProject,
  studies: {
    shortCircuit: { availableFaultKa: 22.4 },
    iec60909: { availableFaultKa: 18.2 },
  },
  studyAssessments: {
    shortCircuit: { eligible: false, validity: { state: 'evaluated' }, freshness: 'stale' },
    iec60909: { eligible: true, validity: { state: 'evaluated' }, freshness: 'current' },
  },
});
assert.equal(fallbackFaultScope.faultCurrentKA, 18.2,
  'a current IEC 60909 result must be selected when short-circuit is stale');
assert.equal(resolveProjectScope(scopeOptions.find(option => option.kind === 'load').value, {
  ...scopedProject,
  studies: { shortCircuit: { availableFaultKa: 22.4 } },
  allowUnassessedStudies: false,
}).faultCurrentKA, null, 'missing lifecycle assessment must withhold fault current');

const busInputs = buildBusDuctProjectInputs(pumpScope, scopedProject.projectMeta);
assert.equal(busInputs.inputs.systemVoltageV, 480);
assert.equal(busInputs.inputs.lengthFt, 95);
assert.equal(busInputs.inputs.ambientC, 45);
assert.equal(busInputs.inputs.faultCurrentKA, 22.4);

const flickerInputs = buildVoltageFlickerProjectInputs(scopedProject);
assert.equal(flickerInputs.inputs.loadSteps.length, 1);
assert.equal(flickerInputs.inputs.loadSteps[0].repetitionsPerHour, 6);
assert.equal(flickerInputs.inputs.nominalVoltageKv, 0.48);
assert.ok(flickerInputs.inputs.systemKva > 18000);
const blankFlickerInputs = buildVoltageFlickerProjectInputs({}).inputs;
assert.deepEqual([blankFlickerInputs.systemKva, blankFlickerInputs.nominalVoltageKv, blankFlickerInputs.xrRatio], [null, null, null]);

const cableScope = resolveProjectScope(scopeOptions.find(option => option.kind === 'circuit').value, scopedProject);
const thermalInputs = buildCableThermalProjectInputs(cableScope, scopedProject);
// #4 AWG is 21.2 mm²; it must not be rounded up to the 25 mm² IEC size.
assert.equal(thermalInputs.inputs.sizeMm2, 21.2);
assert.equal(thermalInputs.inputs.material, 'Cu');
assert.equal(thermalInputs.inputs.insulation, 'PVC');
assert.equal(thermalInputs.inputs.installMethod, 'tray');
assert.equal(thermalInputs.inputs.ambientTempC, 45);

const ductbankProject = {
  equipment: [{ tag: 'SW-1', voltage: 13800 }, { tag: 'XFMR-1', voltage: 13800 }],
  loads: [{ tag: 'LOAD-1', source: 'XFMR-1', voltage: 13800, kw: 7200, powerFactor: 0.95, phases: 3 }],
  cables: [
    { tag: 'UG-1', from: 'SW-1', to: 'XFMR-1', conductor_size: '500 kcmil', conductor_material: 'Copper', conductors: 3, operating_voltage: 13800, voltage_rating: 15000, raceway_ids: ['DB-1'], conduit_id: 'DB-1-C1' },
    { tag: 'UG-2', from: 'SW-1', to: 'XFMR-1', conductor_size: '500 kcmil', conductor_material: 'Copper', conductors: 3, operating_voltage: 13800, voltage_rating: 15000, raceway_ids: ['DB-1'], conduit_id: 'DB-1-C2' },
  ],
  conduits: [],
  ductbanks: [{ ductbank_id: 'DB-1', coverDepth: 36, soilThermalResistivity: 90, conduits: [
    { conduit_id: 'DB-1-C1', type: 'PVC Sch 40', trade_size: '5' },
    { conduit_id: 'DB-1-C2', type: 'PVC Sch 40', trade_size: '5' },
  ] }],
  trays: [],
  sampleStudyInputs: { iec60287: { installationDepth: 1.05, soilThermalResistivity: 0.9, ambientSoilTemp: 20, frequencyHz: 60, voltageClass: '8.7/15kV' } },
};
const ductbankScope = resolveProjectScope('circuit:ug-1', ductbankProject);
const ductbankThermalInputs = buildCableThermalProjectInputs(ductbankScope, ductbankProject);
// 500 kcmil is 253 mm²; it must not be rounded up to the 300 mm² IEC size.
assert.equal(ductbankThermalInputs.inputs.sizeMm2, 253);
assert.equal(ductbankThermalInputs.inputs.voltageClass, '8.7/15kV');
assert.equal(ductbankThermalInputs.inputs.installMethod, 'conduit');
assert.equal(ductbankThermalInputs.inputs.burialDepthMm, 1050);
assert.equal(ductbankThermalInputs.inputs.soilResistivity, 0.9);
assert.equal(ductbankThermalInputs.inputs.ambientTempC, 20);
assert.equal(ductbankThermalInputs.inputs.frequencyHz, 60);
assert.equal(ductbankThermalInputs.inputs.U0_kV, 7.967);
assert.equal(ductbankThermalInputs.inputs.nCables, 2);

// 300 A over two parallel sets is 150 A in the cable that is rated.
const twoSets = { cables: [{ id: 'c2', tag: 'C-2', conductor_size: '#4/0 AWG', conductors: 3, parallel_count: 2, operating_voltage: 480, est_load: 300 }] };
const twoSetInputs = buildCableThermalProjectInputs(resolveProjectScope('circuit:c2', twoSets), twoSets);
assert.equal(twoSetInputs.inputs.loadCurrentA, 150);
assert.match(twoSetInputs.bindings.loadCurrentA.detail, /300 A shared by 2 parallel sets/);

const bessInputs = buildBessHazardProjectInputs({
  equipment: [],
  projectMeta: { maxAmbientTempC: 42 },
  studies: { batterySizing: { selectedBankKwh: 250, chemistry: 'lead-acid-agm', rackLayoutInputs: { cellsPerModule: 12, modulesPerRack: 40 } } },
  allowUnassessedStudies: true,
});
assert.equal(bessInputs.inputs.ratedKwh, 250);
assert.equal(bessInputs.inputs.chemistry, 'lead-acid');
assert.equal(bessInputs.inputs.cellsPerModule, 12);
assert.equal(bessInputs.inputs.modulesPerRack, 40);
assert.equal(bessInputs.inputs.ambientC, 42);
const missingBessInputs = buildBessHazardProjectInputs({
  equipment: [],
  studies: {},
  studyAssessments: {},
});
assert.equal(missingBessInputs.inputs.chemistry, null);
// No battery in the project is no value, not zero: the page keeps what is typed.
assert.equal(missingBessInputs.inputs.ratedKwh, null);
assert.equal(missingBessInputs.inputs.cellsPerModule, null);
assert.equal(missingBessInputs.inputs.modulesPerRack, null);

console.log('✓ project integration derives shared inputs and detects stale study results');
