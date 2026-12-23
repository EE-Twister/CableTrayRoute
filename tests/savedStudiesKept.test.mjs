/**
 * A page saves only its own study, and a blocked or failed run never takes the place of a usable saved result.
 * Opening TCC used to replace the Short Circuit study with its own ANSI run, and a Load Flow run without a
 * base MVA stored an empty result over the last good one.
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { it } from 'node:test';
import { resolveTccFaultStudy } from '../analysis/tcc/faultStudySource.mjs';
import { persistDutyPlotResult } from '../analysis/tcc/dutyLifecycle.mjs';
import { savedFrequencyScans } from '../analysis/savedFrequencyScans.mjs';
import { isFailedRunOverSavedResult, selectStudySettings } from '../analysis/studyLifecycle.mjs';
import { buildTccSettingsSnapshot } from '../analysis/tcc/persistenceModel.mjs';
import { runBusDuctStudy } from '../analysis/busDuctSizing.mjs';
import { createStudyExecutionController } from '../src/one-line/studyExecutionController.mjs';
import { openCoreSample } from './helpers/coreSampleProject.mjs';

const store = await openCoreSample();
const { runShortCircuitStudy } = await import('../studies/shortCircuit.js');
const { runLoadFlowStudy } = await import('../studies/loadFlow.js');
const { runShortCircuit } = await import('../analysis/shortCircuit.mjs');
const tccFaults = () => resolveTccFaultStudy({
  saved: store.getStudies().shortCircuit,
  assessment: store.getStudyAssessment('shortCircuit'),
  provenance: store.getStudyProvenance().shortCircuit,
  calculate: options => runShortCircuit(options),
});

it('keeps the last good Load Flow result when a run is blocked', () => {
  const good = runLoadFlowStudy({ baseMVA: 100, balanced: true });
  assert.equal(good.persisted, true);
  const saved = JSON.stringify(store.getStudies().loadFlow);
  const provenance = JSON.stringify(store.getStudyProvenance().loadFlow);
  const blocked = runLoadFlowStudy({ baseMVA: null, balanced: true });
  assert.equal(blocked.blocked, true);
  assert.equal(JSON.stringify(store.getStudies().loadFlow), saved);
  assert.equal(JSON.stringify(store.getStudyProvenance().loadFlow), provenance, 'its date and inputs too');
  assert.equal(store.getStudyAssessment('loadFlow').freshness, 'current');
});

it('refuses a failed result over a usable one for every study, and nothing else', () => {
  const save = (key, result) => store.saveStudyResult(key, result, store.captureStudyRunContext(key, { inputs: {}, options: {}, dependencies: [] }));
  const inputs = { currentA: 800, systemVoltageV: 480, phases: 3, lengthFt: 100, ambientC: 40, powerFactor: 0.85, faultCurrentKA: 30, material: 'Cu' };
  const good = runBusDuctStudy(inputs);
  const bad = runBusDuctStudy({ ...inputs, lengthFt: 0 });
  assert.equal(good.valid, true);
  assert.equal(bad.valid, false);
  assert.ok(save('busDuctSizing', bad), 'a first run that failed is still recorded');
  assert.ok(save('busDuctSizing', good));
  assert.equal(save('busDuctSizing', bad), null);
  assert.equal(store.getStudies().busDuctSizing.valid, true);
  assert.equal(isFailedRunOverSavedResult({ converged: true, buses: [{ Vm: 1 }] }, { converged: false }), true);
  assert.equal(isFailedRunOverSavedResult(undefined, { converged: false }), false);
  assert.equal(isFailedRunOverSavedResult({ converged: true, buses: [{ Vm: 1 }] }, { converged: true, buses: [{ Vm: 0.9 }] }), false);
});

it('saves an Arc Flash run that still needs inputs at every location, over an older usable study', async () => {
  // As in the gallery: an older study with 3.8 cal/cm2 at most. The run gives 9.57 at FDR-MCC-101 and was refused.
  store.setStudies({ ...store.getStudies(), arcFlash: { 'comp-mcc-101': { incidentEnergy: 3.8, calculationStatus: 'complete', status: 'pass' } } });
  const { runArcFlashStudy } = await import('../studies/arcFlash.js');
  const run = await runArcFlashStudy();
  assert.equal(run.persisted, true);
  const highest = Math.max(...Object.values(store.getStudies().arcFlash).map(entry => Number(entry?.incidentEnergy) || 0));
  assert.equal(highest, 9.57);
  assert.equal(isFailedRunOverSavedResult({ a: { incidentEnergy: 3.8, status: 'pass' } }, { a: { calculationStatus: 'missing-inputs', requiredInputs: ['Gap'] } }), true);
});

it('stores an empty list of heat trace circuits when the user removes the last one', () => {
  const save = circuits => store.saveStudyResult('heatTraceSizingCircuits', circuits, store.captureStudyRunContext('heatTraceSizingCircuits', { inputs: circuits, options: {} }));
  save([{ id: 'ht-1', name: 'HT-1', result: { status: 'pass', installedWatts: 500 } }]);
  assert.ok(save([]), 'the removed circuit came back when the page was opened again');
  assert.deepEqual(store.getStudies().heatTraceSizingCircuits, []);
});

it('gives TCC the saved fault currents while they match the project', async () => {
  await runShortCircuitStudy({ method: 'IEC' });
  const saved = JSON.stringify(store.getStudies());
  const faults = await tccFaults();
  assert.equal(faults.source, 'saved');
  assert.match(faults.message, /from the saved Short Circuit study \(IEC\)/);
  assert.equal(faults.results['comp-mcc-101'].threePhaseKA, store.getStudies().shortCircuit['comp-mcc-101'].threePhaseKA);
  assert.equal(JSON.stringify(store.getStudies()), saved, 'nothing is written');
});

it('does not put Short Circuit out of date when curves are chosen on TCC, only when a trip setting changes', () => {
  const stored = store.getItem('tccSettings');
  store.setItem('tccSettings', { ...stored, devices: ['component:x'], viewOptions: ['metrics'], rangePreset: 'full', annotations: [{ id: 1 }] });
  assert.equal(store.getStudyAssessment('shortCircuit').freshness, 'current');
  // Update Plot with one library breaker chosen, the page's own choice in this sample.
  const plotted = overrides => buildTccSettingsSnapshot({
    saved: stored, selectedIds: ['abb_tmax_160'],
    entryOverrides: [{ entry: { kind: 'library', baseDeviceId: 'abb_tmax_160', baseDevice: { settings: { pickup: 160 } } }, overrides }],
  }).snapshot;
  store.setItem('tccSettings', plotted({}));
  assert.deepEqual(store.getItem('tccSettings').settings['MAIN-SWBD-101'], stored.settings['MAIN-SWBD-101'], 'devices off the plot keep their settings');
  assert.equal(store.getStudyAssessment('shortCircuit').freshness, 'current', 'plotting a curve changes no study');
  store.setItem('tccSettings', plotted({ pickup: 125 }));
  assert.equal(store.getStudyAssessment('shortCircuit').freshness, 'current', 'a library device tried on the chart changes no study');
  store.setItem('tccSettings', { ...stored, settings: { ...stored.settings, abb_tmax_160: { pickup: 125 } } });
  assert.equal(store.getStudyAssessment('shortCircuit').freshness, 'stale', 'settings saved for the studies still count');
  store.setItem('tccSettings', { ...stored, componentOverrides: { 'comp-fuse-main': { pickup: 100 } } });
  assert.equal(store.getStudyAssessment('shortCircuit').freshness, 'stale');
  store.setItem('tccSettings', stored);
  assert.deepEqual(selectStudySettings('duty', key => (key === 'tccSettings' ? { devices: ['a'] } : null)).tccSettings, { devices: ['a'] }, 'the duty check still follows the chosen curves');
  assert.deepEqual(selectStudySettings('duty', key => (key === 'tccSettings' ? { devices: ['a'], typedInputs: { faultKA: 5 } } : null)).tccSettings, { devices: ['a'] }, 'and not the fault current typed for the line');
});

it('works TCC fault currents out itself when the saved study is old or missing, by the same method, and saves nothing', async () => {
  const before = store.getStudies().shortCircuit['comp-pmp-101'].threePhaseKA;
  store.setCables(store.getCables().map(cable => (cable.tag === 'CBL-MCC-PMP-101' ? { ...cable, length: 300 } : cable)));
  const saved = JSON.stringify(store.getStudies());
  const faults = await tccFaults();
  assert.equal(faults.source, 'calculated');
  assert.equal(faults.method, 'IEC');
  assert.match(faults.message, /out of date.*not saved/);
  assert.ok(faults.results['comp-pmp-101'].threePhaseKA < before, 'the longer cable counts at once');
  assert.equal(JSON.stringify(store.getStudies()), saved);
  assert.equal(persistDutyPlotResult({ contextId: 'a', dutyContextId: 'a', dutyRunContext: {}, saveStudyResult: null }), false, 'a duty check on them is not saved');

  const missing = await resolveTccFaultStudy({ calculate: options => runShortCircuit(options) });
  assert.equal(missing.source, 'calculated');
  assert.equal(missing.method, 'ANSI');
  assert.match(missing.message, /^No Short Circuit study is saved\./);
  const none = await resolveTccFaultStudy({ calculate: () => ({}) });
  assert.deepEqual([none.source, none.results], ['none', {}]);
});

it('never saves a Short Circuit study from the TCC page', async () => {
  const source = await readFile(new URL('../analysis/tcc.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /saveStudyResult\('shortCircuit'/);
  assert.doesNotMatch(source, /captureStudyRunContext\('shortCircuit'/);
});

it('keeps the drawing and the saved study when a One-Line run gives nothing usable', async () => {
  const oneLine = { activeSheet: 0, sheets: [{ components: [{ id: 'a', connections: [] }] }] };
  const writes = [];
  const shown = [];
  const failed = { converged: false, buses: [], lines: [] };
  const controller = createStudyExecutionController({
    buttons: {}, getOneLine: () => oneLine, setOneLine: () => writes.push('drawing'), setStudies: () => writes.push('studies'),
    getStudies: () => ({ shortCircuit: { a: { threePhaseKA: 10 } }, loadFlow: { converged: true, buses: [{ id: 'a', Vm: 1 }] } }),
    getStudySettings: () => ({ loadFlow: {}, shortCircuit: {} }), getActiveSheet: () => 0, getProtectiveDeviceCatalog: () => ({}),
    loadReferencedProtectiveDevices: async () => ({}), runLoadFlow: async () => failed,
    runShortCircuitOffMain: async () => ({ a: { threePhaseKA: null, requiredInputs: ['Add a source.'] } }),
    assertSheetsUnchanged: () => oneLine, getSheetsRevision: () => 'r', updateCableOperatingVoltages: () => {}, markScheduleReconcilePending: () => {},
    renderStudyResults: () => {}, renderLoadFlowResults: result => shown.push(result), render: () => {}, showAlertModal: title => shown.push(title),
  });
  await controller.runLoadFlowStudy();
  await controller.runShortCircuitStudy();
  assert.deepEqual(writes, []);
  assert.deepEqual(shown, [failed, 'Short Circuit not saved']);
});

it('gives each frequency scan page its own saved result, also in an older project', () => {
  const panel = { params: { hMax: 25 }, results: { sweep: [{ h: 1, zPu: 1 }], resonances: [] } };
  const page = { points: [{ h: 1, zMagOhm: 1 }], resonances: [] };
  assert.deepEqual(savedFrequencyScans({ frequencyScan: panel }), { frequencyScan: null, harmonicScan: panel, sharedRecord: true });
  assert.deepEqual(savedFrequencyScans({ frequencyScan: page, harmonicScan: panel }), { frequencyScan: page, harmonicScan: panel, sharedRecord: false });
  assert.deepEqual(savedFrequencyScans({ freqScan: panel }), { frequencyScan: null, harmonicScan: panel, sharedRecord: true });
});
