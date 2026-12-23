/**
 * Real study runs in the Core sample project, through everything that stores, copies or restores them: the input
 * record has to come along, the verdict has to hold without it, and an old project has to open as it was.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeStudyChanges } from '../analysis/studyChanges.mjs';
import { forgetSeenRows } from '../analysis/studyInputRecord.mjs';
import { openCoreSample } from './helpers/coreSampleProject.mjs';

const store = await openCoreSample();
const { undoProjectChange, redoProjectChange } = await import('../projectStorage.js');
const { runShortCircuitStudy } = await import('../studies/shortCircuit.js');
const { runLoadFlowStudy } = await import('../studies/loadFlow.js');
const { runArcFlashStudy } = await import('../studies/arcFlash.js');
const { getCanonicalStudySourceSnapshot, validateAndNormalizeCanonicalProject } = await import('../src/canonicalProject.mjs');

const clone = value => JSON.parse(JSON.stringify(value));
const words = (studyKey, options) => describeStudyChanges(store.getStudyAssessment(studyKey, options));
const setLength = length => store.setCables(store.getCables().map(cable => (cable.tag === 'CBL-MCC-PMP-101' ? { ...cable, length } : cable)));
const LENGTH = 'CBL-MCC-PMP-101 length went from 95 to 300 ft.';
/** As after opening another page: nothing is left of what this page has seen. */
const openAnotherPage = () => forgetSeenRows();

await runShortCircuitStudy({ method: 'IEC' });
runLoadFlowStudy({ baseMVA: 100, balanced: true });
await runArcFlashStudy();
const save = (studyKey, { value = 1, ...context } = {}) => store.saveStudyResult(studyKey, { status: 'pass', value }, store.captureStudyRunContext(studyKey, { inputs: {}, options: {}, ...context }));
/** Voltage Drop without Load Flow, as its page runs it when there is none to use. */
const saveVoltageDrop = value => save('voltageDropStudy', { value, dependencies: [] });
saveVoltageDrop();
['sagTension', 'generatorSizing'].forEach(studyKey => save(studyKey));

test('typing the client\'s name changes nothing, a cable length names itself in every study that uses it', () => {
  store.setProjectMeta({ ...store.getProjectMeta(), client: 'A new client', revision: '3' });
  Object.entries(store.getStudyAssessments()).forEach(([studyKey, assessment]) => assert.equal(assessment.freshness, 'current', studyKey));
  setLength(300);
  openAnotherPage();
  ['shortCircuit', 'loadFlow', 'arcFlash', 'voltageDropStudy'].forEach(studyKey => assert.deepEqual(words(studyKey).items, [LENGTH], studyKey));
  assert.equal(store.getStudyAssessment('sagTension').freshness, 'current');
  setLength(95);
  assert.equal(store.getStudyAssessment('shortCircuit').freshness, 'current', 'the same data again, so the result is right again');
});

test('one copy of the rows serves all studies', () => {
  const records = store.getItem('studyInputRecords');
  const parts = Object.values(records.parts).map(entry => entry.part);
  assert.equal(new Set(parts).size, parts.length, `one entry for each part: ${parts}`);
  assert.ok(JSON.stringify(records).length < 40_000, 'small beside this 54 kB sample');
});

test('undo, redo, export, import and a copied scenario keep the record', () => {
  setLength(300);
  saveVoltageDrop();
  assert.equal(store.getStudyAssessment('voltageDropStudy').freshness, 'current');
  undoProjectChange();
  openAnotherPage();
  assert.deepEqual(words('voltageDropStudy').items, [LENGTH], 'undoing the run brings back the older one with its rows');
  redoProjectChange();
  assert.equal(store.getStudyAssessment('voltageDropStudy').freshness, 'current');

  const file = clone(store.exportProject());
  assert.ok(file.settings.studyInputRecords.parts);
  assert.equal(store.importProject(file), true);
  openAnotherPage();
  assert.deepEqual(words('shortCircuit').items, [LENGTH], 'a file that was opened again names it too');
  assert.equal(store.getStudyAssessment('voltageDropStudy').freshness, 'current');

  const first = store.getCurrentScenario();
  store.cloneScenario('B', first);
  store.switchScenario('B');
  const copied = store.getStudyAssessment('shortCircuit');
  assert.equal(copied.freshness, 'stale');
  assert.deepEqual(describeStudyChanges(copied).items, [`This result was run in another scenario, ${first}.`]);
  saveVoltageDrop();
  store.setCables(store.getCables().filter(cable => cable.tag !== 'CBL-MCC-PMP-101'));
  store.switchScenario(first);
  // The comparison reads another scenario than the open one, with the same words.
  const other = store.getScenarioSnapshot('B').studyContext.assessments.voltageDropStudy;
  assert.deepEqual(describeStudyChanges(other).items, ['CBL-MCC-PMP-101 was removed from the Cable Schedule.']);
  assert.equal(store.getScenarioSnapshot(first).studyContext.assessments.voltageDropStudy.freshness, 'current', 'and agrees with the open scenario');
  setLength(95);
});

test('a project saved before this change opens as it was, and nothing in it reads as current by guesswork', async () => {
  await runShortCircuitStudy({ method: 'IEC' });
  assert.equal(store.getStudyAssessment('shortCircuit').freshness, 'current');
  const old = clone(store.exportProject());
  const strip = project => {
    delete project.settings.studyInputRecords;
    Object.values(project.settings.studyProvenance).forEach(record => { delete record.inputRecord; });
  };
  strip(old);
  Object.values(old.scenarioData).forEach(strip);
  const provenance = clone(old.settings.studyProvenance);
  assert.equal(store.importProject(old), true);
  openAnotherPage();
  assert.deepEqual(clone(store.getStudyProvenance()), provenance, 'saved records are not rewritten');
  assert.equal(store.getItem('studyInputRecords'), null);
  assert.equal(store.getStudyAssessment('shortCircuit').freshness, 'current', 'nothing changed since its run');
  setLength(300);
  const { state, items } = words('shortCircuit');
  assert.equal(state, 'stale');
  assert.deepEqual(items, ['The project data changed after this result was saved. The app kept no list of its inputs then, so it can\'t say what changed.']);
  saveVoltageDrop();
  setLength(95);
  assert.deepEqual(words('voltageDropStudy').items, ['CBL-MCC-PMP-101 length went from 300 to 95 ft.'], 'from its next run on, a study names its changes');
  // A result with no record of its run at all stays unknown.
  store.setStudies({ ...store.getStudies(), sagTension: { value: 2 } });
  const unknown = store.getStudyAssessment('sagTension');
  assert.equal(unknown.freshness, 'unknown');
  assert.match(describeStudyChanges(unknown).text, /^Not confirmed\. The app can't tell/);
});

test('a study that is run again with the same answer leaves the studies that use it up to date', async () => {
  const shortCircuitAt = () => store.getStudies().shortCircuit._meta.updatedAt;
  await runShortCircuitStudy({ method: 'IEC' });
  await runArcFlashStudy();
  save('duty');
  const first = shortCircuitAt();
  await new Promise(resolve => { setTimeout(resolve, 5); });
  await runShortCircuitStudy({ method: 'IEC' });
  assert.notEqual(shortCircuitAt(), first, 'the run has another date');
  assert.deepEqual(['arcFlash', 'duty'].map(studyKey => store.getStudyAssessment(studyKey).freshness), ['current', 'current']);
  assert.equal(store.getScenarioSnapshot(store.getCurrentScenario()).studyContext.assessments.duty.freshness, 'current', 'the comparison of scenarios agrees');
  // A record saved before this was compared by its whole result, date included: it can only be too careful.
  save('duty');
  const provenance = clone(store.getStudyProvenance());
  provenance.duty.dependencies.forEach(entry => { delete entry.valueHash; });
  store.setStudies(store.getStudies(), { provenance });
  assert.equal(store.getStudyAssessment('duty').freshness, 'current');
  await new Promise(resolve => { setTimeout(resolve, 5); });
  await runShortCircuitStudy({ method: 'IEC' });
  assert.equal(store.getStudyAssessment('duty').freshness, 'stale');
  assert.equal(store.getStudyAssessment('arcFlash').freshness, 'current');
});

test('Arc Flash is up to date after its run, also when the saved Short Circuit is not', async () => {
  setLength(300);
  assert.equal(store.getStudyAssessment('shortCircuit').freshness, 'stale');
  await runArcFlashStudy();
  // It worked out the fault currents itself, with the new length.
  assert.equal(store.getStudyAssessment('arcFlash').freshness, 'current');
  assert.deepEqual(store.getStudyProvenance().arcFlash.dependencies, []);
  setLength(95);
  assert.deepEqual(words('arcFlash').items, ['CBL-MCC-PMP-101 length went from 300 to 95 ft.']);
  await runShortCircuitStudy({ method: 'IEC' });
  await runArcFlashStudy();
});

test('what opening a project fills in by itself does not put a study out of date', () => {
  const schedule = store.getCables();
  // As Auto-Build and older files write a cable: `voltage` only. Opening the project copies it to the Cable Schedule's column.
  store.setCables(schedule.map(({ operating_voltage: volts, ...cable }) => ({ ...cable, voltage: volts || cable.voltage })));
  saveVoltageDrop();
  assert.equal(store.importProject(clone(store.exportProject())), true);
  assert.ok(store.getCables().every(cable => cable.operating_voltage));
  assert.deepEqual(words('voltageDropStudy').text, 'Up to date.');
  store.setCables(schedule);
});

test('two studies that take values from each other can both be up to date', () => {
  const using = (...keys) => ({ dependencies: store.getStudyDependencySnapshots('', store.getStudies(), store.getStudyProvenance(), keys) });
  const states = () => ['windLoad', 'seismicBracing', 'capacitorBank'].map(studyKey => store.getStudyAssessment(studyKey).freshness);
  const compared = () => {
    const { assessments } = store.getScenarioSnapshot(store.getCurrentScenario()).studyContext;
    return ['windLoad', 'seismicBracing', 'capacitorBank'].map(studyKey => assessments[studyKey].freshness);
  };
  // As in the browser, where every run records the open project's name.
  globalThis.window = { currentProjectId: 'Core sample' };
  try {
    // Seismic Bracing takes the span of Wind Load, which then takes the height of Seismic Bracing.
    save('windLoad');
    save('seismicBracing', using('windLoad'));
    save('windLoad', using('seismicBracing'));
    save('capacitorBank', using('seismicBracing')); // stands before the study it used in the alphabet
    assert.deepEqual(states(), ['current', 'current', 'current']);
    assert.deepEqual(compared(), ['current', 'current', 'current'], 'Scenario Comparison agrees');
    save('seismicBracing', { value: 9, ...using('windLoad') });
    assert.deepEqual(states(), ['stale', 'stale', 'stale']);
    assert.deepEqual(compared(), ['stale', 'stale', 'stale']);
    assert.deepEqual(words('windLoad').items, ['Seismic Bracing was run again after this study.']);
  } finally {
    delete globalThis.window;
  }
});

test('names a study that was run again, and the change behind a study it uses', async () => {
  await runShortCircuitStudy({ method: 'IEC' });
  await runArcFlashStudy();
  save('duty');
  await runShortCircuitStudy({ method: 'ANSI' });
  assert.deepEqual(words('duty').items, ['Short Circuit was run again after this study.']);
  assert.equal(store.getStudyAssessment('arcFlash').freshness, 'current', 'it never read the saved Short Circuit');
  save('motorStart');
  save('generatorSizing');
  const motorChange = store.getOneLine();
  motorChange.sheets[0].components[1].closed = false;
  store.setOneLine(motorChange);
  assert.match(words('generatorSizing').items[0], /^Motor Starting, which this study uses, is out of date: .+ closed was blank and is now no\.$/);
});

test('assesses a run that is not the active one, as the cases of a study are', () => {
  const active = store.getStudyAssessment('voltageDropStudy');
  const record = clone(saveVoltageDrop());
  const result = clone(store.getStudies().voltageDropStudy);
  const stop = store.addStudyRuns(() => [record]);
  assert.equal(stop, undefined);
  setLength(300);
  saveVoltageDrop(2);
  openAnotherPage();
  assert.equal(store.getStudyAssessment('voltageDropStudy').freshness, 'current');
  const other = store.getStudyRunAssessment('voltageDropStudy', result, record);
  assert.equal(other.freshness, 'stale');
  assert.deepEqual(describeStudyChanges(other).items, [LENGTH], 'its rows were kept because it was told about');
  assert.equal(store.getStudyRunAssessment('voltageDropStudy', { status: 'pass', value: 9 }, record).freshness, 'stale', 'a result that is not the one of the run');
  assert.ok(active);
});

test('a run that ends after an edit of its data is refused, after an edit of the cover sheet it is not', () => {
  const context = store.captureStudyRunContext('shortCircuit', { inputs: {}, options: {} });
  store.setProjectMeta({ ...store.getProjectMeta(), client: 'Someone else' });
  assert.doesNotThrow(() => store.assertStudyRunContextCurrent(context));
  assert.equal(store.haveRunInputsChanged(context), false);
  setLength(120);
  assert.throws(() => store.assertStudyRunContextCurrent(context), /shortCircuit project inputs changed while the study was running/);
  assert.equal(store.haveRunInputsChanged(context), true);
  assert.equal(store.haveRunInputsChanged(store.rebaseStudyRunContext(context)), false);
});

test('the server compares a stored project the same way', () => {
  const project = validateAndNormalizeCanonicalProject(clone(store.exportProject()));
  const context = store.captureStudyRunContext('voltageDropStudy', { inputs: {}, options: {}, projectSnapshot: getCanonicalStudySourceSnapshot(project, 'voltageDropStudy') });
  assert.deepEqual(context.inputRecord.parts.cables, store.captureStudyRunContext('voltageDropStudy').inputRecord.parts.cables);
  assert.deepEqual(context.inputRecord.parts.loads, store.captureStudyRunContext('voltageDropStudy').inputRecord.parts.loads);
});

test('a teammate\'s save and a share link keep what the verdict needs', async () => {
  const { buildSharedProject, withoutStudyInputRows } = await import('../src/projectShareLink.js');
  const { encodeProjectForUrl } = await import('../src/projectShareLinkCodec.mjs');
  runLoadFlowStudy({ baseMVA: 100, balanced: true });
  await runShortCircuitStudy({ method: 'IEC' });
  save('sagTension');
  const file = clone(store.exportProject());

  // A teammate changed a cable and saved. This browser shows what changed since the run.
  const theirs = clone(file);
  theirs.cables = theirs.cables.map(cable => (cable.tag === 'CBL-MCC-PMP-101' ? { ...cable, length: 777 } : cable));
  store.applyRemoteSnapshot(theirs);
  openAnotherPage();
  assert.match(words('shortCircuit').text, /CBL-MCC-PMP-101 length went from .* to 777 ft\./);

  // Without the rows a link is shorter. The verdict is the same and only the names are fewer.
  const whole = buildSharedProject();
  const light = withoutStudyInputRows(whole);
  assert.ok(whole.settings.studyInputRecords && !light.settings.studyInputRecords);
  assert.ok(Object.values(light.scenarioData || {}).every(part => !part.settings?.studyInputRecords));
  assert.deepEqual(light.settings.studyProvenance, whole.settings.studyProvenance);
  assert.ok((await encodeProjectForUrl(light)).length < (await encodeProjectForUrl(whole)).length);
  assert.equal(store.importProject(clone({ ...light, name: undefined })), true);
  openAnotherPage();
  const assessment = store.getStudyAssessment('shortCircuit');
  assert.equal(assessment.freshness, 'stale');
  assert.match(describeStudyChanges(assessment).text, /Cable Schedule/);
  assert.equal(store.getStudyAssessment('sagTension').freshness, 'current');
});

test('Arc Flash run from the One-Line stays up to date when Short Circuit is run again by another method', async () => {
  const { createStudyExecutionController } = await import('../src/one-line/studyExecutionController.mjs');
  const { buildStudyProvenance } = await import('../analysis/studyLifecycle.mjs');
  const nothing = () => {};
  const controller = createStudyExecutionController({
    ...store, buildStudyProvenance, buttons: {}, getStudySettings: () => ({ shortCircuit: { method: 'ANSI' } }), getActiveSheet: () => 0,
    getProtectiveDeviceCatalog: () => [], loadReferencedProtectiveDevices: async () => [], getSheetsRevision: () => 1, assertSheetsUnchanged: store.getOneLine,
    runShortCircuit: () => ({ 'comp-mcc-101': { threePhaseKA: 20 } }), runArcFlash: async () => ({ 'comp-mcc-101': { incidentEnergy: 4 } }),
    generateArcFlashReport: nothing, renderStudyResults: nothing, render: nothing,
  });
  await controller.runArcFlashStudy();
  assert.equal(store.getStudies().shortCircuit['comp-mcc-101'].threePhaseKA, 20);
  assert.equal(store.getStudyAssessment('arcFlash').freshness, 'current');
  await runShortCircuitStudy({ method: 'IEC' });
  // The page of Arc Flash already recorded no Short Circuit. The One-Line still did.
  assert.equal(store.getStudyAssessment('arcFlash').freshness, 'current');
  assert.deepEqual(store.getStudyProvenance().arcFlash.dependencies, []);
});
