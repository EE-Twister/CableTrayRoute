/**
 * One reading of a load's power and current. One pump showed 28.61, 26.4, 26.3, 26.32 and 24.8 A, because some
 * pages took the Load List kW as shaft output, others as electrical input, and some never found its power factor.
 */
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { enteredPowerFactor, loadCurrent, loadPower, plantLoad, PLANT_LOAD_MEASURES } from '../analysis/loadPower.mjs';
import { circuitVoltage, readSystemVoltage } from '../analysis/systemVoltage.mjs';
import { buildBatteryProjectInputs, buildGeneratorProjectInputs, buildProjectScopeOptions, resolveProjectScope } from '../analysis/projectIntegration.mjs';
import { buildMotorStartProjectInputs } from '../analysis/motorStartProjectInputs.mjs';
import { runVoltageDropStudy } from '../analysis/voltageDropStudy.mjs';
import { buildDemandSchedule } from '../analysis/demandSchedule.mjs';
import { buildLoadFlowModel } from '../analysis/loadFlowModel.js';
import { calculateDerived } from '../src/pages/loadlist.mjs';
import { openCoreSample } from './helpers/coreSampleProject.mjs';

const near = (actual, expected, tolerance, label) => assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: expected ${expected}, got ${actual}`);
const store = await openCoreSample();
const pump = store.getLoads().find(load => load.tag === 'PMP-101');
const project = () => ({ equipment: store.getEquipment(), loads: store.getLoads(), cables: store.getCables(), studies: {}, studyAssessments: {} });

it('gives the pump one current on every page', () => {
  // 18.6 kW at the shaft / 0.92 = 20.22 kW drawn; 20,217 / (1.732 x 480 x 0.85) = 28.61 A. The Load List shows it.
  const amps = 28.61;
  near(loadCurrent(pump).amps, amps, 0.005, 'reader');
  near(calculateDerived(pump).current, amps, 0.005, 'Load List');
  const scope = value => resolveProjectScope(buildProjectScopeOptions(project()).find(option => option.label.includes(value)).value, project());
  near(scope('CBL-MCC-PMP-101').currentA, amps, 0.005, 'Bus Duct, from the cable');
  near(scope('Cooling water pump').currentA, amps, 0.005, 'Bus Duct, from the load');
  const drop = runVoltageDropStudy(store.getCables(), { loads: store.getLoads(), loadFlow: null });
  near(drop.results.find(row => row.tag === 'CBL-MCC-PMP-101').currentA, amps, 0.005, 'Voltage Drop');
  const network = buildLoadFlowModel(store.getOneLine(), { cables: store.getCables() });
  const bus = network.buses.find(item => item.load && /PMP-101/.test(item.label || item.id));
  near(bus.load.kw, 20.217, 0.001, 'Load Flow kW');
});

it('does not change the current once the Load List has saved the row again', () => {
  // The Load List shows the current at full load, 82.2 A for the compressor. A row saved before December 2026 holds
  // it at the load factor of 75%, 61.7 A, which nothing may size a cable from.
  const compressor = store.getLoads().find(load => load.tag === 'CMP-101');
  const saved = { ...compressor, ...calculateDerived(compressor) };
  near(saved.current, 82.22, 0.01, 'shown current');
  near(loadCurrent(saved).amps, 82.22, 0.01, 'full-load current');
  near(loadCurrent({ ...saved, current: 61.66 }).amps, 82.22, 0.01, 'from an older row');
  // An import that names a current keeps it.
  assert.equal(loadCurrent({ kw: 18.6, voltage: 480, current: 34 }).amps, 34);
});

it('reads kW, kVA and hp, and an electrical input as it stands', () => {
  // 25 hp x 0.746 = 18.65 kW at the shaft, / 0.92 = 20.27 kW.
  near(loadPower({ hp: 25, efficiency: 92 }).inputKw, 20.272, 0.001, 'hp');
  assert.deepEqual(loadPower({ hp: 25 }).assumptions, ['Motor efficiency is taken as 0.90 because none is entered.', 'Power factor is taken as 0.90 because none is entered.']);
  // The Load List holds kW and hp of one motor side by side; Load Flow used to add them up.
  near(loadPower({ kw: 18.6, hp: 25, efficiency: 92 }).inputKw, 20.217, 0.001, 'kW beside hp');
  assert.equal(loadPower({ kva: 100, powerFactor: 0.8 }).inputKw, 80);
  assert.equal(loadPower({ kw: 10, efficiency: 0.8, ratingsBasis: 'electrical-input-kW' }).inputKw, 10);
  assert.equal(loadPower({ kw: 10, efficiency: 80 }, { basis: 'input' }).outputKw, 8);
  assert.equal(loadPower({}).inputKw, 0);
  assert.deepEqual([0.85, '85', '85%'].map(powerFactor => enteredPowerFactor({ powerFactor })), [0.85, 0.85, 0.85]);
  assert.equal(enteredPowerFactor({ props: { power_factor: 0.8 } }), 0.8);
  assert.equal(enteredPowerFactor({ powerFactor: '' }), null);
});

it('counts a motor with kW and hp once in Load Flow', () => {
  const oneLine = { sheets: [{ components: [
    { id: 'u', type: 'utility', subtype: 'utility', voltage: 480, connections: [{ target: 'b' }] },
    { id: 'b', type: 'bus', subtype: 'bus', voltage: 480, connections: [{ target: 'm' }] },
    { id: 'm', type: 'motor_load', subtype: 'motor_load', voltage: 480, kw: '18.6', hp: '25', efficiency: '92', powerFactor: '0.85', connections: [] },
  ] }] };
  const total = buildLoadFlowModel(oneLine).buses.reduce((sum, bus) => sum + (bus.load?.kw || 0), 0);
  near(total, 20.217, 0.001, 'one motor, not 37.25 kW');
});

it('names each plant total and matches the pages that show it', () => {
  const totals = plantLoad(store.getLoads());
  // 18.6 + 3.2 + 3.24 + 37.3 + 11.2 + 22.4 + 55.9 + 6.8 + 2.16 + 3.3 = 164.1 kW, the Load List's connected kW.
  near(totals.ratedKw, 164.1, 0.001, 'connected');
  // The motors divided by 0.92, 0.94, 0.91, 0.93, 0.94 and 0.85: 159.64; the rest 15.4.
  near(totals.inputKw, 175.04, 0.01, 'full-load input');
  const schedule = buildDemandSchedule(store.getLoads()).summary;
  near(totals.runningKw, schedule.totalConnectedKw, 0.01, 'running load is what the Demand Schedule calls connected');
  near(totals.demandKw, store.getLoads().reduce((sum, load) => sum + calculateDerived(load).demandKw, 0), 1e-9, 'demand, as on the Load List');
  assert.deepEqual(Object.keys(PLANT_LOAD_MEASURES), ['rated', 'input', 'running', 'demand']);
});

it('sizes a battery and a generator for what the loads draw', () => {
  // Full-load input x demand factor, the motors' 125% taken as 100%: 175.04 - 1.62 - 1.08 - 0.97 = 171.37 kW. It was
  // 160.6 kW from the shaft outputs.
  near(buildBatteryProjectInputs(project()).inputs.averageLoadKw, 171.37, 0.01, 'battery');
  const generator = buildGeneratorProjectInputs(project()).inputs;
  near(generator.loads.reduce((sum, load) => sum + load.kw * load.demandFactor, 0), 171.37, 0.01, 'generator');
  // 55.9 kW / 0.746 = 74.9: the 75 hp compressor, not 70.4 hp.
  assert.equal(generator.motorHp, 74.9);
});

it('fills Motor Start from the Load List, the nameplate and Short Circuit', async () => {
  const { runShortCircuitStudy } = await import('../studies/shortCircuit.js');
  const saved = await runShortCircuitStudy({ method: 'ANSI' });
  const equipment = store.getEquipment().map(item => (item.tag === 'PMP-101' ? { ...item, motorLockedRotorCurrentA: 183, motorNameplateCurrentA: 30.5 } : item));
  const inputs = buildMotorStartProjectInputs({ oneLine: store.getOneLine(), equipment, loads: store.getLoads(), studies: store.getStudies(), studyAssessments: store.getStudyAssessments() });
  const motor = inputs.motors.find(item => item.tag === 'PMP-101');
  assert.equal(motor.hp, 24.9, '18.6 / 0.746');
  assert.equal(motor.pf, 0.85);
  assert.equal(motor.inrushMultiple, 6, '183 / 30.5');
  // The supply with cables at running temperature, not the path of the fault with its cool ones.
  const path = saved['comp-pmp-101'].provenance.impedance.supply;
  near(motor.thevenin_r, path.r, 1e-5, 'R from the source to the pump');
  near(motor.thevenin_x, path.x, 1e-5, 'X from the source to the pump');
  assert.ok(motor.projectSources.some(source => source.label === 'Short Circuit'));
});

it('keeps the load of equipment that was given another tag', () => {
  const cables = store.getCables().map(cable => (cable.tag === 'CBL-MCC-PMP-101' ? { ...cable, to: 'P-1A', to_tag: 'P-1A' } : cable));
  const row = runVoltageDropStudy(cables, { loads: store.getLoads(), loadFlow: null }).results.find(item => item.tag === 'CBL-MCC-PMP-101');
  near(row.currentA, 28.61, 0.005, 'it was 0 A and not evaluated');
});

it('reads what a voltage is measured between', () => {
  assert.deepEqual(readSystemVoltage('480/277'), { volts: 480, lineToLineV: 480, lineToGroundV: 277, measured: 'line to line' });
  assert.deepEqual(readSystemVoltage('480Y/277', 1), { volts: 277, lineToLineV: 480, lineToGroundV: 277, measured: 'line to ground' });
  assert.deepEqual(readSystemVoltage('120', 1), { volts: 120, lineToLineV: 208, lineToGroundV: 120, measured: 'line to ground' });
  assert.equal(readSystemVoltage('13.8 kV').volts, 13800);
  near(readSystemVoltage(4160).lineToGroundV, 2401.8, 0.1, '4160 / 1.732');
  assert.equal(readSystemVoltage('480/208').lineToLineV, 480, 'the two sides of a transformer');
  assert.equal(readSystemVoltage('').volts, null);
  // The cable's own voltage decides for the cable, whatever the load says.
  const circuit = circuitVoltage({ operating_voltage: 4160 }, { load: { voltage: 480 } });
  assert.deepEqual([circuit.volts, circuit.source], [4160, 'Cable Schedule']);
  assert.equal(circuitVoltage({}, { load: { voltage: 480 } }).source, 'Load List');
  const cables = store.getCables().map(cable => (cable.tag === 'CBL-MCC-PMP-101' ? { ...cable, operating_voltage: 4160 } : cable));
  const id = cables.find(cable => cable.tag === 'CBL-MCC-PMP-101').id;
  const scope = resolveProjectScope(`circuit:${id}`, { ...project(), cables });
  assert.deepEqual([scope.voltageV, scope.sources.voltage], [4160, 'Cable Schedule']);
});
