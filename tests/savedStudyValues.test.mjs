/**
 * Bus Duct and Voltage Flicker read the fault level from Short Circuit, and Voltage Drop reads feeder currents
 * from Load Flow. The saved results used here come from the app's own study runs on the gallery sample, because
 * a typed fixture with the wrong field names is what hid that none of these values arrived.
 */
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { savedFaultAt, savedLoadFlow, savedStudyState } from '../analysis/savedStudyValues.mjs';
import {
  buildBusDuctProjectInputs, buildProjectScopeOptions, buildVoltageFlickerProjectInputs, resolveProjectScope,
} from '../analysis/projectIntegration.mjs';
import { runVoltageDropStudy } from '../analysis/voltageDropStudy.mjs';
import { openCoreSample } from './helpers/coreSampleProject.mjs';

const store = await openCoreSample();
const { runShortCircuitStudy } = await import('../studies/shortCircuit.js');
const { runLoadFlowStudy } = await import('../studies/loadFlow.js');
const project = () => ({
  equipment: store.getEquipment(), loads: store.getLoads(), cables: store.getCables(), studies: store.getStudies(), studyAssessments: store.getStudyAssessments(),
});
const scopeValue = label => buildProjectScopeOptions(project(), ['circuit']).find(option => option.label.includes(label)).value;
const busDuct = label => buildBusDuctProjectInputs(resolveProjectScope(scopeValue(label), project()));
const near = (actual, expected, tolerance, label) => assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: expected ${expected}, got ${actual}`);

it('says which study to run while there is none, and fills no number', () => {
  const inputs = busDuct('CBL-MCC-PMP-101');
  assert.equal(inputs.inputs.faultCurrentKA, null);
  assert.equal(inputs.faultNote, 'No Short Circuit study is saved. Run Short Circuit, or enter the available fault current.');
  const flicker = buildVoltageFlickerProjectInputs(project());
  assert.equal(flicker.inputs.systemKva, null, 'not 0, which wiped a typed value on the first run');
  assert.equal(flicker.inputs.xrRatio, null, 'not a made-up 10');
  const empty = buildVoltageFlickerProjectInputs({});
  assert.deepEqual([empty.inputs.systemKva, empty.inputs.nominalVoltageKv, empty.inputs.xrRatio], [null, null, null]);
});

for (const method of ['ANSI', 'IEC']) {
  it(`carries the ${method} fault level to Bus Duct and Voltage Flicker, at the bus that feeds the run`, async () => {
    const saved = await runShortCircuitStudy({ method });
    const mcc = saved['comp-mcc-101'];
    const inputs = busDuct('CBL-MCC-PMP-101');
    assert.equal(inputs.inputs.faultCurrentKA, mcc.threePhaseKA);
    assert.ok(inputs.inputs.faultCurrentKA > saved['comp-pmp-101'].threePhaseKA, 'the fed-from end, not the lower fault at the pump');
    assert.equal(inputs.bindings.faultCurrentKA.sourcePath, 'studyResults.shortCircuit');
    assert.equal(inputs.faultNote, 'From the saved Short Circuit study, at MCC-101, where this run is fed from.');
    assert.equal(inputs.missing.some(text => /Short Circuit/.test(text)), false);
  });
}

it('gives Voltage Flicker the strength of the supply without the running motors', async () => {
  const saved = await runShortCircuitStudy({ method: 'ANSI' });
  const flicker = buildVoltageFlickerProjectInputs(project());
  const at = resolveProjectScope(buildProjectScopeOptions(project(), ['load']).find(option => option.label.includes(flicker.inputs.loadSteps[0].label)).value, project()).fault.location;
  assert.equal(at, 'MCC-102', 'the bus that feeds the largest motor, the compressor');
  // The source path to MCC-102 is 9.126 + j19.863 mohm, 21.859 mohm in all: the utility's 1.146 + j11.463 and
  // 210 ft of 350 kcmil at 0.038 + j0.040 ohm per 1000 ft. 480² / 0.021859 = 10,540 kVA and X/R = 2.18.
  // With the motors the study reports 14.24 kA, which is 11,839 kVA. (14.26 before the Load List power factors
  // of 0.84 to 0.87 were read; each motor was taken at 0.85.)
  near(flicker.inputs.systemKva, 10540, 3, 'supply kVA');
  near(flicker.inputs.xrRatio, 2.18, 0.005, 'supply X/R');
  assert.equal(saved['comp-mcc-102'].threePhaseKA, 14.24);
  assert.equal(flicker.faultNote, 'From the saved Short Circuit study at MCC-102: the supply alone, without the running motors that are part of its 14.24 kA. The supply is weaker at VFD-101, LP-102, so a pass here does not cover the loads there. Run them on their own.');
});

it('takes the flicker point where one load dips the voltage most, whatever the order of the Load List', () => {
  const studies = { shortCircuit: {
    strong: { equipmentTag: 'SWGR', threePhaseKA: 50, prefaultKV: 0.48, asymXR: 8 },
    weak: { equipmentTag: 'PNL', threePhaseKA: 2, prefaultKV: 0.48, asymXR: 3 },
  } };
  const motor = (id, source, kw) => ({ id, tag: id, source, kw, voltage: 480, phases: 3, loadType: 'Motor', description: `${id} motor` });
  const inputs = buildVoltageFlickerProjectInputs({ loads: [motor('M1', 'SWGR', 100), motor('M2', 'PNL', 20)], studies, allowUnassessedStudies: true });
  // 100 kW on 1.732 x 0.48 x 50000 = 41,569 kVA dips 0.24%; 20 kW on 1,663 kVA dips 1.2%.
  near(inputs.inputs.systemKva, 1662.8, 0.1, 'the weak panel');
  assert.equal(inputs.inputs.xrRatio, 3);
});

it('sizes a bus duct for the earth fault where that is the higher one', () => {
  const studies = { shortCircuit: { a: { equipmentTag: 'SWBD', threePhaseKA: 20, lineToGroundKA: 23, doubleLineGroundKA: 22, prefaultKV: 0.48 } } };
  const cable = { id: 'w', tag: 'W', from_tag: 'SWBD', to_tag: 'P', operating_voltage: 480, length: 50 };
  const inputs = buildBusDuctProjectInputs(resolveProjectScope('circuit:w', { cables: [cable], studies, allowUnassessedStudies: true }));
  assert.equal(inputs.inputs.faultCurrentKA, 23);
  assert.match(inputs.faultNote, /line-to-ground fault, which is higher than the three-phase one/);
  // The strength of a supply is still its three-phase level.
  assert.equal(savedFaultAt(studies, ['SWBD'], { allowUnassessed: true }).kA, 20);
});

it('gives Voltage Drop the feeder currents of Load Flow', () => {
  runLoadFlowStudy({ baseMVA: 100, balanced: true });
  const { result, reason } = savedLoadFlow(store.getStudies(), store.getStudyAssessments());
  assert.equal(reason, '');
  const without = runVoltageDropStudy(store.getCables(), { loads: store.getLoads(), loadFlow: null });
  const study = runVoltageDropStudy(store.getCables(), { loads: store.getLoads(), loadFlow: result });
  assert.equal(without.summary.evaluated, 14);
  assert.equal(study.summary.evaluated, 14);
  const feeder = study.results.find(row => row.tag === 'CBL-SWBD-MCC-101');
  assert.equal(feeder.inputSource.current, 'Load Flow');
  // The two pumps draw 18.6 / 0.92 + 37.3 / 0.94 = 59.90 kW and the cables lose 0.4 kW. It was 55.9 kW and
  // 77.6 A while the shaft output was taken as the input: 77.6 x 59.90 / 55.9 = 83.2 A.
  near(feeder.currentA, 83.2, 0.1, 'MCC-101 feeder');
  // 0.54% in the feeder to MCC-102 and 0.82% in the cable of the compressor.
  near(study.results.find(row => row.tag === 'CBL-MCC2-CMP-101').combinedDropPct, 1.36, 0.01, 'worst path from source to load');
});

it('withholds every value once the source study is out of date, blocked or of another location', async () => {
  store.setCables(store.getCables().map(cable => (cable.tag === 'CBL-SWBD-MCC-101' ? { ...cable, length: 400 } : cable)));
  const inputs = busDuct('CBL-MCC-PMP-101');
  assert.equal(inputs.inputs.faultCurrentKA, null);
  assert.match(inputs.faultNote, /^The saved Short Circuit study is out of date/);
  assert.equal(buildVoltageFlickerProjectInputs(project()).inputs.systemKva, null);
  const flow = savedLoadFlow(store.getStudies(), store.getStudyAssessments());
  assert.equal(flow.result, null);
  assert.match(flow.reason, /^The saved Load Flow study is out of date/);

  assert.equal(savedStudyState('loadFlow', { loadFlow: { converged: false } }, { loadFlow: { eligible: false, freshness: 'current', validity: { state: 'unevaluated' } } }).state, 'incomplete');
  assert.equal(savedStudyState('shortCircuit', { shortCircuit: { _meta: {} } }, {}).state, 'missing');
  await runShortCircuitStudy({ method: 'ANSI' });
  const elsewhere = savedFaultAt(store.getStudies(), ['MCC-999'], { assessments: store.getStudyAssessments() });
  assert.equal(elsewhere.kA, null, 'no other location stands in');
  assert.match(elsewhere.reason, /no fault current at MCC-999/);
  // The first location a page looks for is the internal id of the symbol. People know it by its tag.
  const drawnOnly = savedFaultAt(store.getStudies(), ['comp-mcc-999', 'MCC-999'], { assessments: store.getStudyAssessments(), name: 'MCC-999' });
  assert.match(drawnOnly.reason, /no fault current at MCC-999\./);
  assert.equal(savedFaultAt(store.getStudies(), ['comp-swbd-101'], { assessments: store.getStudyAssessments() }).location, 'SWBD-101');
  const unsolved = { shortCircuit: { 'comp-x': { equipmentTag: 'LP-7', threePhaseKA: null } } };
  assert.match(savedFaultAt(unsolved, ['comp-x'], { allowUnassessed: true }).reason, /no fault current at LP-7\./);
});

it('gives Frequency Scan the fault level of the bus it scans, whatever was drawn first', async () => {
  const { buildFrequencyScanProjectInputs } = await import('../analysis/frequencyScanProjectInputs.mjs');
  const saved = await runShortCircuitStudy({ method: 'ANSI' });
  const scan = shortCircuit => buildFrequencyScanProjectInputs(store.getOneLine(), { shortCircuit }, store.getCables()).inputs;
  const board = saved['comp-swbd-101'];
  for (const study of [saved, Object.fromEntries(Object.entries(saved).reverse())]) {
    // 1.732 x 0.48 kV x 26.48 kA = 22.02 MVA. The panel at the end of the list has 4.39 kA and would give 3.65 MVA.
    near(scan(study).scMva, 22.02, 0.01, 'MVA at the switchboard');
    assert.equal(scan(study).xrRatio, board.asymXR);
  }
});
