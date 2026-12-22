import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const values = new Map();
const storage = {
  getItem: key => values.get(key) ?? null,
  setItem: (key, value) => values.set(key, String(value)),
  removeItem: key => values.delete(key),
  key: index => [...values.keys()][index] ?? null,
  get length() { return values.size; },
};
globalThis.localStorage = storage;
globalThis.sessionStorage = storage;

const project = await import('../projectStorage.js');
await project.initializeProjectStorage();
const store = await import('../dataStore.mjs');
const { generateDesignProposal } = await import('../analysis/designSynthesis.mjs');
const { MOTOR_REQUIREMENT_LABELS, evaluateMotorRequirements, validateMotorProtectionReferences } = await import('../analysis/designSynthesisMotorRequirements.mjs');
const { applyDesignProposal, previewDesignProposal, resolveDesignSynthesisDeviceEvidence, resolveDesignSynthesisDeviceFaultValidation } = await import('../src/design-synthesis/applyProposal.mjs');
const { fingerprintStudyValue } = await import('../analysis/studyLifecycle.mjs');
const { buildDesignSynthesisProjectEquipmentAdoption, validateDesignSynthesisProjectEquipmentAdoption } = await import('../analysis/designSynthesisProjectEquipment.mjs');
const { buildPreliminaryCableSchedule } = await import('../src/design-synthesis/preliminaryCableSchedule.mjs');
const { buildPreliminaryPanelSchedule } = await import('../src/design-synthesis/preliminaryPanelSchedule.mjs');
const { buildDesignSynthesisOneLinePreview } = await import('../src/design-synthesis/oneLinePreview.mjs');
const emptyProject = project.captureProjectTransactionSnapshot();

const MOTOR_ID = 'L-03';
const EXTERNAL = ['overloadTiming', 'cableWithstand', 'assemblyRating', 'installation'];
const motorRow = input => input.equipment.find(row => row.id === MOTOR_ID);
const motorCase = proposal => proposal.motorRequirements.cases.find(item => item.motorId === MOTOR_ID);
const requirement = (proposal, id) => motorCase(proposal).requirements.find(item => item.id === id);
const motorCable = rows => rows.find(row => row.tag === `C-${MOTOR_ID}`);
const blockers = proposal => proposal.issues.filter(item => item.severity === 'blocking').map(item => item.code);

function motorInput({ instantaneousPickupA = 300 } = {}) {
  const input = JSON.parse(fs.readFileSync(new URL('../samples/design-synthesis-tray-congestion.json', import.meta.url), 'utf8'));
  input.equipment = Array.from({ length: 3 }, (_, index) => ({ ...input.equipment[0], id: `L-0${index + 1}`, tag: `L-0${index + 1}` }));
  Object.assign(input.equipment[2], { kw: 9, powerFactor: 0.86, duty: 'continuous', ratingsBasis: 'electrical-input-kW', motor: {
    ratedVoltageV: 460, fullLoadCurrentA: 14, fullLoadCurrentBasis: { reference: 'Synthetic referenced motor current' },
    nameplateCurrentA: 12.8, nameplateHorsepower: 10, nameplateFrequencyHz: 60, serviceFactor: 1.15,
    lockedRotorCurrentA: 90, lockedRotorPowerFactor: 0.3, starterType: 'dol', rotorType: 'squirrel-cage',
  } });
  input.supply.availableFaultCurrentKA = 20;
  input.supply.motorStartingImpedance = { rOhm: 0.006, xOhm: 0.015, reference: 'Test starting source' };
  input.criteria.motorStarting = { minimumVoltagePu: 0.8 };
  input.criteria.motorStarter = { controlVoltageV: 24, controlCurrentType: 'DC', branchProtectionMethod: 'inverse-time-breaker', instantaneousPickupA };
  input.faultStudy = {
    networkBaseMVA: 1,
    sourceInventory: { status: 'complete', reference: 'Test source inventory; not field verified' },
    sources: [
      { equipmentId: 'S', emfPhaseV: { re: 480 / Math.sqrt(3), im: 0 }, impedance: { rOhm: 0.006, xOhm: 0.015 }, inService: true, reference: 'Test utility equivalent' },
      { equipmentId: MOTOR_ID, emfPhaseV: { re: 460 / Math.sqrt(3), im: 0 }, impedance: { rOhm: 1, xOhm: 3 }, inService: true, reference: 'Test motor equivalent' },
    ],
  };
  return input;
}

/** Record a reference for each named requirement against the design the app proposes now. */
function withReferences(input, ids = EXTERNAL) {
  const { basis } = motorCase(generateDesignProposal(input));
  motorRow(input).motor.protectionReferences = { basis, ...Object.fromEntries(ids.map(id => [id, `Test calculation ${id}`])) };
  return input;
}

const canonical = () => structuredClone({ equipment: store.getEquipment(), loads: store.getLoads(), panels: store.getPanels(), cables: store.getCables(), oneLine: store.getOneLine() });

/** Each Apply test starts from an empty named project. */
function inProject(name, run) {
  return () => {
    project.restoreProjectTransactionSnapshot(emptyProject);
    project.setProjectState(project.defaultProject(), { captureUndo: false });
    globalThis.window = { currentProjectId: name, dispatchEvent() {} };
    store.setProjectMeta({ name });
    try { run(); } finally { delete globalThis.window; }
  };
}

function apply(proposal) {
  const preview = previewDesignProposal(proposal);
  assert.equal(preview.ok, true, JSON.stringify({ errors: preview.errors, conflicts: preview.conflicts }));
  const result = applyDesignProposal(proposal, { previewContext: preview.context });
  assert.equal(result.applied, true, JSON.stringify(result.errors));
}

test('the motor blocker lists only what is still open', () => {
  const proposal = generateDesignProposal(motorInput());
  assert.equal(proposal.status, 'blocked');
  assert.deepEqual(blockers(proposal), ['MOTOR_PROTECTION_UNRESOLVED']);
  assert.deepEqual(motorCase(proposal).openRequirementIds, EXTERNAL);
  const message = proposal.issues.find(item => item.code === 'MOTOR_PROTECTION_UNRESOLVED').message;
  for (const [id, label] of Object.entries(MOTOR_REQUIREMENT_LABELS)) assert.equal(message.includes(label), EXTERNAL.includes(id), label);
  assert.equal(motorCable(proposal.cables).motor.starter, undefined);
  assert.equal(proposal.distributionBaseline, null);
});

test('references for every open requirement release the proposal with its starter', () => {
  const input = withReferences(motorInput());
  const before = structuredClone(input);
  const proposal = generateDesignProposal(input);
  assert.deepEqual(input, before);
  assert.equal(proposal.status, 'proposal', JSON.stringify(proposal.issues));
  assert.ok(proposal.distributionBaseline);
  assert.equal(proposal.summary.generatedLoadCount, 3);
  assert.ok(proposal.loadDispositions.every(item => item.status === 'accepted'));
  for (const id of ['motorProtection', 'motorStarterAssembly', 'protectiveDevices']) assert.equal(proposal.checks.find(item => item.id === id).status, 'pass', id);
  const cable = motorCable(proposal.cables);
  assert.equal(cable.motor.starter.contactor.catalogNumber, '3RT2027-1BB40');
  assert.deepEqual(cable.motor.starter.overloadRelay, { catalogNumber: '3RU2126-4AB0', dialSettingA: 12.8, tripClass: 10 });
  assert.deepEqual(cable.motor.starter.branchBreaker, { catalogNumber: '3VA5125-6EC31-0AA0', tripUnit: 'TM230', fixedTripA: 25, instantaneousPickupA: 300 });
  assert.equal(cable.motor.starter.requirements.find(item => item.id === 'installation').reference, 'Test calculation installation');
  const drawn = proposal.oneLine.sheets.flatMap(sheet => sheet.connections).map(item => item.cable).find(item => item?.id === cable.id);
  assert.deepEqual(drawn.motor, cable.motor);
  assert.deepEqual(generateDesignProposal(input), proposal);
});

test('preliminary schedules and the one-line say whether the starter is selected', () => {
  for (const [input, expected, other] of [[motorInput(), /motor protection unresolved/i, /motor starter selected/i], [withReferences(motorInput()), /motor starter selected/i, /motor protection unresolved/i]]) {
    const proposal = generateDesignProposal(input);
    for (const text of [buildPreliminaryCableSchedule(proposal).csv, buildPreliminaryPanelSchedule(proposal).csv, buildDesignSynthesisOneLinePreview(proposal).svg]) {
      assert.match(text, expected);
      assert.doesNotMatch(text, other);
    }
  }
});

test('one missing reference keeps the proposal blocked', () => {
  for (const missing of EXTERNAL) {
    const proposal = generateDesignProposal(withReferences(motorInput(), EXTERNAL.filter(id => id !== missing)));
    assert.equal(proposal.status, 'blocked');
    assert.deepEqual(motorCase(proposal).openRequirementIds, [missing]);
  }
});

test('a reference cannot clear a failed check', () => {
  const proposal = generateDesignProposal(withReferences(motorInput({ instantaneousPickupA: 150 }), [...EXTERNAL, 'breakerRideThrough']));
  assert.equal(proposal.status, 'blocked');
  assert.deepEqual(motorCase(proposal).openRequirementIds, ['breakerRideThrough']);
  assert.match(requirement(proposal, 'breakerRideThrough').message, /cannot clear a failed check/);
});

test('a reference can close a check the app could not finish', () => {
  const input = motorInput({ instantaneousPickupA: 210 });
  assert.equal(requirement(generateDesignProposal(input), 'breakerRideThrough').checkStatus, 'unevaluated');
  const proposal = generateDesignProposal(withReferences(input, [...EXTERNAL, 'breakerRideThrough']));
  assert.equal(proposal.status, 'proposal', JSON.stringify(proposal.issues));
});

test('references stop counting when the starter setting changes', () => {
  const input = withReferences(motorInput());
  motorRow(input).motor.instantaneousPickupA = 270;
  const proposal = generateDesignProposal(input);
  assert.equal(proposal.status, 'blocked');
  assert.deepEqual(motorCase(proposal).openRequirementIds, EXTERNAL);
  assert.match(requirement(proposal, 'installation').message, /made for a different design/);
});

test('references do not replace the fault study', () => {
  const input = withReferences(motorInput(), [...EXTERNAL, 'faultDuty']);
  delete input.faultStudy;
  motorRow(input).motor.protectionReferences.basis = motorCase(generateDesignProposal(input)).basis;
  const proposal = generateDesignProposal(input);
  assert.deepEqual(blockers(proposal).sort(), ['MOTOR_FAULT_STUDY_REQUIRED', 'MOTOR_PROTECTION_UNRESOLVED']);
  assert.deepEqual(motorCase(proposal).openRequirementIds, ['faultDuty']);
});

test('required coordination that fails stays blocked', () => {
  const input = motorInput();
  input.criteria.coordinationRequirement = 'selective';
  const { records } = JSON.parse(fs.readFileSync(new URL('../data/designSynthesisDevices.json', import.meta.url), 'utf8'));
  input.protectiveDevices = records;
  const proposal = generateDesignProposal(withReferences(input, [...EXTERNAL, 'coordination']));
  assert.equal(proposal.status, 'blocked');
  assert.deepEqual(blockers(proposal).sort(), ['MOTOR_COORDINATION_REQUIRED', 'MOTOR_PROTECTION_UNRESOLVED']);
});

test('only passing results from real data close the timing and cable requirements', () => {
  const proposal = generateDesignProposal(motorInput());
  const cableId = motorCable(proposal.cables).id;
  const outcome = (id, overrides) => evaluateMotorRequirements({ ...proposal, ...overrides }).cases[0].requirements.find(item => item.id === id);
  const timing = (status, evidenceClass) => outcome('overloadTiming', { motorProtectionTimingValidation: { cases: [{ motorId: MOTOR_ID, status, evidenceClass }] } });
  assert.equal(timing('pass', 'manufacturer').closedBy, 'check');
  assert.equal(timing('pass', 'synthetic').state, 'open');
  assert.equal(timing('fail', 'manufacturer').referenceAllowed, false);
  assert.equal(timing('blocked').checkStatus, 'unevaluated');
  const cable = (comparison, evidenceClass, id = cableId) => outcome('cableWithstand', {
    cableFaultWithstandValidation: { status: 'evaluated', comparison, cases: [{ cableId: id, comparison }] }, faultEvolution: { profiles: [{ source: { evidenceClass } }] },
  });
  assert.equal(cable('pass', 'external-study').closedBy, 'check');
  assert.equal(cable('pass', 'synthetic').state, 'open');
  assert.equal(cable('pass', 'external-study', 'another-cable').state, 'open');
  assert.equal(cable('fail', 'external-study').checkStatus, 'fail');
});

test('a reference can close required coordination that has no published data', () => {
  const input = motorInput();
  input.criteria.coordinationRequirement = '0.1-seconds';
  input.protectiveDevices = JSON.parse(fs.readFileSync(new URL('../data/designSynthesisDevices.json', import.meta.url), 'utf8')).records;
  const open = generateDesignProposal(withReferences(input));
  assert.deepEqual(motorCase(open).openRequirementIds, ['coordination']);
  assert.ok(blockers(open).includes('MOTOR_COORDINATION_REQUIRED'));
  const proposal = generateDesignProposal(withReferences(input, [...EXTERNAL, 'coordination']));
  assert.equal(proposal.status, 'proposal', JSON.stringify(proposal.issues));
  const note = proposal.issues.find(item => item.code === 'MOTOR_COORDINATION_REQUIRED');
  assert.equal(note.severity, 'warning');
  assert.match(note.message, /Recorded reference: Test calculation coordination/);
});

test('malformed references are rejected', () => {
  assert.deepEqual(validateMotorProtectionReferences(undefined, 'motor'), []);
  assert.deepEqual(validateMotorProtectionReferences({ basis: 'Design', installation: 'Drawing E-101' }, 'motor'), []);
  for (const value of [null, 'text', [], {}, { basis: ' ' }, { basis: 'x', installation: '' }, { basis: 'x', installation: 5 }, { basis: 'x', installation: 'a'.repeat(501) }, { basis: 'x', starter: 'ref' }, { basis: 'x', other: 'ref' }]) {
    assert.ok(validateMotorProtectionReferences(value, 'motor').length, JSON.stringify(value));
  }
  const input = motorInput();
  motorRow(input).motor.protectionReferences = { basis: 'x', starter: 'ref' };
  assert.ok(blockers(generateDesignProposal(input)).includes('INVALID_MOTOR_PROTECTION_REFERENCE'));
});

test('Apply saves the starter, its settings and evidence through undo, redo, reload and regeneration', inProject('Motor apply', () => {
  const before = canonical();
  const input = withReferences(motorInput());
  const proposal = generateDesignProposal(input);
  apply(proposal);
  const after = canonical();
  const cable = motorCable(after.cables);
  const starter = motorCable(proposal.cables).motor.starter;
  assert.deepEqual(cable.motor.starter, starter);
  const evidence = store.getItem('designSynthesisDeviceEvidence', {});
  assert.deepEqual(evidence[starter.evidenceRef], proposal.motorStarterCandidates.cases[0].candidate);
  assert.equal(fingerprintStudyValue(evidence[starter.evidenceRef]), starter.evidenceRef);
  assert.deepEqual(resolveDesignSynthesisDeviceEvidence(cable), motorCable(proposal.cables).protectiveDevice);
  assert.ok(resolveDesignSynthesisDeviceFaultValidation(store.getItem('designSynthesisDeviceFaultValidation', null), store.getItem('designSynthesisFaultStudyValidation', null)));

  project.undoProjectChange();
  assert.deepEqual(canonical(), before);
  project.redoProjectChange();
  assert.deepEqual(canonical(), after);
  assert.equal(store.loadProject('Motor apply'), true);
  assert.deepEqual(canonical(), after);

  apply(generateDesignProposal(input));
  assert.deepEqual(canonical(), after);

  const changed = motorInput({ instantaneousPickupA: 270 });
  apply(generateDesignProposal(withReferences(changed)));
  assert.equal(motorCable(store.getCables()).motor.starter.branchBreaker.instantaneousPickupA, 270);
}));

test('regeneration does not overwrite a starter the user edited', inProject('Motor edit', () => {
  const input = withReferences(motorInput());
  apply(generateDesignProposal(input));
  const cables = store.getCables();
  motorCable(cables).motor.starter.overloadRelay.dialSettingA = 12;
  store.setCables(cables);
  const next = generateDesignProposal(withReferences(motorInput({ instantaneousPickupA: 270 })));
  const preview = previewDesignProposal(next);
  assert.equal(preview.ok, false);
  assert.ok(preview.conflicts.some(item => item.code === 'generated_record_modified'), JSON.stringify(preview.conflicts));
  assert.equal(applyDesignProposal(next, { previewContext: preview.context }).applied, false);
  assert.equal(motorCable(store.getCables()).motor.starter.overloadRelay.dialSettingA, 12);
}));

test('Apply rejects a motor proposal whose status, starter or references were changed by hand', inProject('Motor tamper', () => {
  const before = canonical();
  const blocked = generateDesignProposal(motorInput());
  const complete = generateDesignProposal(withReferences(motorInput()));
  const editedStarter = structuredClone(complete);
  motorCable(editedStarter.cables).motor.starter.branchBreaker.instantaneousPickupA = 150;
  const editedReference = structuredClone(complete);
  delete editedReference.inputs.original.equipment[2].motor.protectionReferences.installation;
  for (const proposal of [{ ...blocked, status: 'proposal', issues: [] }, editedStarter, editedReference]) {
    const preview = previewDesignProposal(proposal);
    assert.ok(preview.errors.some(item => item.code === 'motor_proposal_not_reproducible'));
    assert.equal(applyDesignProposal(proposal, { previewContext: preview.context }).applied, false);
  }
  assert.deepEqual(canonical(), before);
}));

test('recording references does not make a reviewed project motor stale', () => {
  const { motor } = motorRow(motorInput());
  const context = {
    projectId: 'P', scenario: 'base', projectFingerprint: 'fp',
    equipment: [{ id: 'M-1', tag: 'M-1', voltage: 480, phases: 3, x: 1, y: 2, z: 3, motor }],
    loads: [{ id: 'LD-1', equipmentId: 'M-1', tag: 'M-1', kw: 9, powerFactor: 0.86, duty: 'continuous', ratingsBasis: 'electrical-input-kW', voltage: 480, phases: 3, motor }],
  };
  const built = buildDesignSynthesisProjectEquipmentAdoption({ ...context, selectedEquipmentIds: ['M-1'], acknowledgements: { electricalInputKW: true, voltageLineToLine: true, coordinatesFeet: true } });
  assert.ok(built.selectedRows?.[0]?.motor, JSON.stringify(built.issues));
  const rows = structuredClone(built.selectedRows);
  rows[0].motor.protectionReferences = { basis: 'Design', installation: 'Drawing E-101' };
  const stale = changed => validateDesignSynthesisProjectEquipmentAdoption({ ...context, adoption: built.adoption, rows: changed }).issues.map(item => item.code);
  assert.deepEqual(stale(rows), stale(built.selectedRows));
  rows[0].motor.nameplateCurrentA = 13;
  assert.notDeepEqual(stale(rows), stale(built.selectedRows));
});
