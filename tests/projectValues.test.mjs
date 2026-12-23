/**
 * One reader gives every page its project values with their source. The numbers come from the app's own study runs on
 * the gallery sample.
 */
import assert from 'node:assert/strict';
import { openCoreSample } from './helpers/coreSampleProject.mjs';

const store = await openCoreSample();
const { readProjectValues } = await import('../src/projectValues.js');
const { createProjectValues } = await import('../analysis/projectValues.mjs');
const { runShortCircuitStudy } = await import('../studies/shortCircuit.js');
const { runLoadFlowStudy } = await import('../studies/loadFlow.js');
const seen = record => [record.value, record.unit, record.state, record.source];
const near = (actual, expected, tolerance, label) => assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: expected ${expected}, got ${actual}`);

// With no study saved, nothing is filled and the tag's text says what to run.
let at = readProjectValues().location('MCC-101');
assert.deepEqual(seen(at.faultKA), [null, 'kA', 'missing', 'Short Circuit']);
assert.match(at.faultKA.detail, /Run Short Circuit/);
assert.match(at.loadKw.detail, /Run Load Flow/);
assert.match(at.clearingTimeS.detail, /Run Arc Flash/);
assert.deepEqual(seen(at.voltageV), [480, 'V', 'project', 'Equipment List']);

await runShortCircuitStudy({ method: 'ANSI' });
runLoadFlowStudy({ baseMVA: 100, balanced: true });
const values = readProjectValues();

// The pump: 18.6 kW delivered at 92% is 20.217 kW drawn; 20217 / (1.732 x 480 x 0.85) = 28.61 A.
const pump = values.cable('CBL-MCC-PMP-101');
assert.deepEqual(seen(pump.currentA), [28.61, 'A', 'project', 'Load List']);
assert.deepEqual(seen(pump.outsideDiameterIn), [0.75, 'in', 'project', 'Cable Schedule']);
assert.deepEqual(seen(pump.conductorSize), ['#4 AWG', '', 'project', 'Cable Schedule']);
assert.deepEqual(seen(values.load('PMP-101').inputKw).slice(1), ['kW', 'project', 'Load List']);
near(values.load('PMP-101').inputKw.value, 20.217, 0.001, 'pump input');

// A feeder has no load of its own. Its current is the one that Voltage Drop takes from the same Load Flow:
// 60.222 kW at 0.871 into MCC-101, 60222 / (1.732 x 480 x 0.871) = 83.2 A.
const feeder = values.cable('CBL-SWBD-MCC-101');
assert.deepEqual([feeder.currentA.value, feeder.currentA.state, feeder.currentA.source], [83.19, 'study', 'Load Flow']);
near(feeder.loadKw.value, 60.222, 0.01, 'power of the feeder');
assert.deepEqual([feeder.powerFactor.value, feeder.powerFactor.source], [0.871, 'Load Flow']);
{
  const { resolveCableStudyInputs } = await import('../analysis/voltageDropStudy.mjs');
  const rows = resolveCableStudyInputs(store.getCables(), store.getLoads(), store.getStudies().loadFlow);
  store.getCables().forEach((row, index) => {
    const same = values.cable(row.tag).currentA;
    const used = rows[index]._voltageDropInputSource.current;
    near(Number(same.value || 0), Number(rows[index].est_load || 0), 0.006, row.tag);
    assert.equal(used === 'missing' ? 'Cable Schedule' : used, same.source, row.tag);
  });
}
// Without a Load Flow it is the sum of the loads behind MCC-101, a little lower because the cables' own losses are not in it.
const withoutFlow = loads => createProjectValues({ cables: store.getCables(), loads, equipment: store.getEquipment() }).cable('CBL-SWBD-MCC-101').currentA;
const summed = withoutFlow(store.getLoads());
assert.deepEqual([summed.value, summed.state, summed.source], [82.81, 'project', 'Load List']);
assert.match(summed.detail, /^Sum of the \d+ loads it feeds\. Run Load Flow/);
// With no loads either, it says what to run and makes nothing up.
const nothing = withoutFlow([]);
assert.deepEqual([nothing.value, nothing.state], [null, 'missing']);
assert.match(nothing.detail, /Run Load Flow to get the current of a feeder/);

// What a sizing page needs beside the load: 18.6 kW is a 25 hp motor, and the pump cable is alone in its conduit.
const motor = values.load('PMP-101');
assert.deepEqual([motor.motorHp.value, motor.cableTag, motor.continuous.value, motor.continuous.source], [25, 'CBL-MCC-PMP-101', true, 'Load List']);
assert.deepEqual([pump.installation.value, pump.installation.source], ['conduit', 'Raceway Schedule']);
assert.deepEqual([pump.currentCarryingConductors.value, pump.currentCarryingConductors.detail], [3, '1 power cable in CND-PMP-101, 3 conductors each.']);
assert.equal(values.cable('CBL-SWBD-MCC-101').installation.value, 'tray');
assert.equal(pump.insulationRatingC.source, 'Design basis', 'the row has no rating of its own');

// The cable is braced for the fault at the end it is fed from, not the lower one at the pump.
const saved = store.getStudies().shortCircuit;
assert.equal(pump.faultKA.value, saved['comp-mcc-101'].threePhaseKA);
assert.match(pump.faultKA.detail, /at MCC-101\.$/);

// MCC-101 takes 20.2 kW for the pump and 39.7 kW for the drive, and the cable losses on top.
at = values.location('MCC-101');
near(at.loadKw.value, 20.217 + 39.681, 0.5, 'load through MCC-101');
assert.equal(at.loadKw.state, 'study');
// 1.732 x 0.48 kV x 16.89 kA = 14.04 MVA.
near(at.faultMva.value, 14.042, 0.005, 'fault MVA');
assert.equal(values.location('comp-mcc-101').faultKA.value, at.faultKA.value, 'by component id as well as by tag');

// Tray: five cables, weights from the Cable Schedule.
const tray = values.tray('TR-PWR-101');
assert.deepEqual(seen(tray.widthIn), [24, 'in', 'project', 'Raceway Schedule']);
assert.deepEqual(seen(tray.cableLoadLbPerFt), [15.5, 'lb/ft', 'project', 'Cable Schedule']);

// Plant totals keep their own names. Connected 164.1 kW is the Load List's own total.
const plant = values.plant();
near(plant.ratedKw.value, 164.1, 0.01, 'connected load');
assert.ok(plant.inputKw.value > plant.ratedKw.value && plant.runningKw.value < plant.inputKw.value);
assert.match(plant.ratedKw.detail, /^Connected load of 10 loads\./);

// An unknown cable or an empty project fills nothing and breaks nothing.
const empty = createProjectValues({});
for (const record of [empty.cable('x').currentA, empty.load('').inputKw, empty.tray('T').widthIn, empty.location('').faultKA, empty.plant().inputKw, empty.battery().chemistry]) {
  assert.equal(record.state, 'missing');
  assert.equal(record.value, null);
  assert.ok(record.detail, 'says what is missing');
}
assert.equal(empty.cable('x').conductorMaterial.state, 'default');

// A saved battery bank: 480 V of 2 V cells is 240 in series; 2 parallel strings as the duty cycle needs.
const bank = createProjectValues({
  allowUnassessedStudies: true,
  studies: { batterySizing: { chemistry: 'lead-acid-agm', chemistryLabel: 'Lead-Acid (AGM)', selectedBankKwh: 150, runtimeHours: 1, dutyCycleSizing: { requiredParallelStrings: 2 }, rackLayoutInputs: { dcBusVoltageV: 480, nominalCellVoltageV: 2, cellCapacityAh: 200 } } },
}).battery();
assert.deepEqual([bank.nominalVoltageV.value, bank.cellsInSeries.value, bank.parallelStrings.value], [480, 240, 2]);

// A time that Arc Flash only assumed is not a clearing time; one it read from a device is.
const arcProject = source => createProjectValues({
  allowUnassessedStudies: true,
  components: [{ id: 'b1', type: 'bus', props: { tag: 'BUS-1' } }],
  studies: { arcFlash: { b1: { clearingTime: 0.2, calculationInputs: { clearingTimeSource: source } } } },
}).location('BUS-1').clearingTimeS;
assert.equal(arcProject('default-assumption').state, 'missing');
assert.deepEqual(seen(arcProject('tcc')), [0.2, 's', 'study', 'Arc Flash']);
console.log('projectValues ok');
