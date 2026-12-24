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
const { applyDesignProposal, previewDesignProposal } = await import('../src/design-synthesis/applyProposal.mjs');
const { MOTOR_SIGNOFF_GATE_ID } = await import('../analysis/designSynthesisMotorSignoff.mjs');
const { buildWorkflowCoreDiagnostics } = await import('../analysis/projectWorkflowCore.mjs');
const { buildLifecyclePackage } = await import('../analysis/lifecyclePackage.mjs');
const { readWorkflowProject } = await import('../src/workflowProject.js');
const { readReleaseData } = await import('../src/releasePackage.mjs');
const { PRELIMINARY_MOTOR_NOTICE, motorReviewNotice, preliminaryMotorNotice } = await import('../src/design-synthesis/preliminaryProjectNotice.mjs');
const emptyProject = project.captureProjectTransactionSnapshot();

const MOTOR_ID = 'L-03';
const EXTERNAL = ['overloadTiming', 'cableWithstand', 'assemblyRating', 'installation'];
const motorRow = input => input.equipment.find(row => row.id === MOTOR_ID);
const motorCase = proposal => proposal.motorRequirements.cases.find(item => item.motorId === MOTOR_ID);
const motorCable = rows => rows.find(row => row.tag === `C-${MOTOR_ID}`);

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

const gate = (data = readWorkflowProject()) => buildWorkflowCoreDiagnostics(data).designReview.gates.find(item => item.id === MOTOR_SIGNOFF_GATE_ID);

/** Save the record the Project Dashboard saves. */
function signOff(overrides = {}) {
  const approvals = store.getDesignGateApprovals();
  store.setDesignGateApprovals({ ...approvals, [MOTOR_SIGNOFF_GATE_ID]: {
    ...approvals[MOTOR_SIGNOFF_GATE_ID], status: 'reviewed', reviewedBy: 'Pat Example, PE', approvedAt: '2026-12-23T00:00:00.000Z', signedDesign: gate().signoff.design, ...overrides,
  } });
}

/** Change stored records, check the gate, then put them back. */
function withEdit(read, write, edit, check) {
  const before = structuredClone(read());
  const next = structuredClone(before);
  edit(next);
  write(next);
  check(gate());
  write(before);
}

const applied = () => apply(generateDesignProposal(withReferences(motorInput())));

test('an engineer can sign off an applied motor design, and exports then name them', inProject('Sign-off', () => {
  applied();
  assert.equal(gate().status, 'open');
  assert.equal(gate().reviewable, true);
  assert.deepEqual(gate().signoff.motors[0].references.map(item => item.reference), EXTERNAL.map(id => `Test calculation ${id}`));
  assert.equal(motorReviewNotice(), PRELIMINARY_MOTOR_NOTICE);

  signOff();
  assert.equal(gate().status, 'reviewed');
  assert.equal(buildWorkflowCoreDiagnostics(readWorkflowProject()).designReview.deliverableBlockers.some(item => item.id === MOTOR_SIGNOFF_GATE_ID), false);
  assert.equal(motorReviewNotice(), 'Motor protection reviewed by Pat Example, PE on 2026-12-23. References not checked by the app.');
  assert.equal(preliminaryMotorNotice(), '');
  const { projectSnapshot } = buildLifecyclePackage({}, readReleaseData());
  assert.equal(gate(projectSnapshot).status, 'reviewed');

  assert.equal(store.saveProject('Sign-off'), true);
  assert.equal(store.loadProject('Sign-off'), true);
  assert.equal(gate().status, 'reviewed');
}));

test('a sign-off needs a name, a decision and the design it was made for', inProject('Sign-off record', () => {
  applied();
  for (const overrides of [{ status: 'flagged' }, { status: undefined }, { reviewedBy: ' ' }, { approvedAt: '' }, { signedDesign: undefined }, { signedDesign: 'fnv1a-00000000' }]) {
    signOff(overrides);
    assert.equal(gate().status, 'open', JSON.stringify(overrides));
    assert.equal(motorReviewNotice(), PRELIMINARY_MOTOR_NOTICE);
  }
}));

test('a change to the motor, its cable, its starter or a breaker above it blocks issue until the checks run again', inProject('Sign-off edits', () => {
  applied();
  signOff();
  const blocks = name => item => {
    assert.equal(item.status, 'open', name);
    assert.equal(item.reviewable, false, name);
    assert.ok(item.detail.includes(name), `${name}: ${item.detail}`);
  };
  const feeder = rows => rows.find(row => row.tag === 'F-DP-01');
  const motorOf = rows => rows.find(row => row.motor);
  withEdit(store.getCables, store.setCables, rows => { motorCable(rows).conductor_size = '#4 AWG'; }, blocks('Cable C-L-03'));
  withEdit(store.getCables, store.setCables, rows => { motorCable(rows).motor.starter.overloadRelay.dialSettingA = 14; }, blocks('Starter for L-03'));
  withEdit(store.getCables, store.setCables, rows => { feeder(rows).conductor_size = '#2 AWG'; }, blocks('Cable F-DP-01'));
  withEdit(store.getCables, store.setCables, rows => { feeder(rows).protectiveDevice.continuousCurrentA = 225; }, blocks('Breaker for F-DP-01'));
  withEdit(store.getLoads, store.setLoads, rows => { motorOf(rows).kw = 20; }, blocks('Motor L-03'));
  withEdit(store.getEquipment, store.setEquipment, rows => { motorOf(rows).motor.nameplateCurrentA = 30; }, blocks('Motor L-03'));
  withEdit(store.getEquipment, store.setEquipment, rows => { rows.find(row => row.tag === 'S').availableFaultCurrentKA = 60; }, blocks('Supply equipment S'));
  withEdit(store.getPanels, store.setPanels, rows => { rows[0].breakerDetails[7].rating = 60; }, blocks('Breaker for C-L-03'));
  withEdit(store.getOneLine, store.setOneLine, diagram => {
    for (const component of diagram.sheets.flatMap(sheet => sheet.components)) for (const item of component.connections || []) if (item.cable?.motor) item.cable.motor.starter.branchBreaker.instantaneousPickupA = 150;
    for (const item of diagram.sheets.flatMap(sheet => sheet.connections || [])) if (item.cable?.motor) item.cable.motor.starter.branchBreaker.instantaneousPickupA = 150;
  }, blocks('One-line circuit C-L-03'));
  assert.equal(gate().status, 'reviewed');
}));

test('a new cable length only needs a new signature', inProject('Sign-off length', () => {
  applied();
  signOff();
  withEdit(store.getCables, store.setCables, rows => { motorCable(rows).length = 35; }, item => {
    assert.equal(item.status, 'open');
    assert.equal(item.reviewable, true);
    assert.match(item.detail, /Length of cable C-L-03/);
    assert.match(item.detail, /Pat Example, PE no longer applies/);
    signOff();
    assert.equal(gate().status, 'reviewed');
  });
}));

test('edits outside the motor circuit keep the sign-off', inProject('Sign-off unrelated', () => {
  applied();
  signOff();
  const keeps = item => assert.equal(item.status, 'reviewed', item.detail);
  withEdit(store.getCables, store.setCables, rows => {
    Object.assign(rows.find(row => row.tag === 'C-L-01'), { conductor_size: '#6 AWG' });
    Object.assign(motorCable(rows), { insulation_type: 'XHHW-2', notes: 'Pull with C-L-01', length: String(motorCable(rows).length), parallel_count: '' });
  }, keeps);
  withEdit(store.getLoads, store.setLoads, rows => { Object.assign(rows.find(row => row.motor), { hp: '10', manufacturer: 'Example', notes: 'x' }); }, keeps);
}));

test('Apply keeps a sign-off for the same design and drops it for a new one', inProject('Sign-off apply', () => {
  applied();
  signOff();
  applied();
  assert.equal(gate().status, 'reviewed');
  apply(generateDesignProposal(withReferences(motorInput({ instantaneousPickupA: 270 }))));
  assert.equal(gate().status, 'open');
  assert.equal(gate().reviewable, true);
  assert.equal(store.getDesignGateApprovals()[MOTOR_SIGNOFF_GATE_ID].reviewedBy, undefined);
}));

test('incomplete records, a missing motor cable, an older Apply and a review copy cannot be signed off', inProject('Sign-off blocked', () => {
  applied();
  signOff();
  const closed = pattern => item => {
    assert.equal(item.status, 'open');
    assert.equal(item.reviewable, false);
    assert.match(item.detail, pattern);
  };
  withEdit(store.getCables, store.setCables, rows => { motorCable(rows).motor.starter.requirements.find(item => item.id === 'installation').reference = ''; }, closed(/L-03 still needs: Enclosure/));
  withEdit(store.getCables, store.setCables, rows => { delete motorCable(rows).motor.starter; }, closed(/no saved starter/));
  const project = readWorkflowProject();
  closed(/No motor cable with a saved starter covers: L-03/)(gate({ ...project, cables: project.cables.filter(cable => !cable.motor) }));
  const { checkedDesign: _checked, ...older } = project.designGateApprovals[MOTOR_SIGNOFF_GATE_ID];
  closed(/before motor sign-off was available/)(gate({ ...project, designGateApprovals: { [MOTOR_SIGNOFF_GATE_ID]: older } }));
  store.setItem('designSynthesisReviewDraft', { status: 'preliminary-review-only' });
  assert.equal(motorReviewNotice(), PRELIMINARY_MOTOR_NOTICE);
}));
