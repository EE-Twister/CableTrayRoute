import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  getSampleById,
  migrateSampleProject,
  sampleProjectToImportPayload,
  validateSampleProject
} from '../analysis/sampleGallery.mjs';

const sample = getSampleById('project-workflow-core');
assert(sample, 'Project Workflow Core sample should be registered');
assert(sample.pagesUsed.includes('equipmentlist.html'));
assert(sample.pagesUsed.includes('workflowdashboard.html'));
assert.equal(sample.guidedChecklist.length, 8);

const raw = JSON.parse(await readFile(new URL('../samples/project-workflow-core.json', import.meta.url), 'utf8'));
const migrated = migrateSampleProject(raw);
const validation = validateSampleProject(migrated);
assert.equal(validation.valid, true, validation.errors.join(', '));

const payload = sampleProjectToImportPayload(migrated);
assert(Array.isArray(payload.equipment));
assert(Array.isArray(payload.loads));
assert(Array.isArray(payload.cables));
assert(Array.isArray(payload.trays));
assert.equal(payload.settings.oneLineScheduleReconcilePending, false);
assert(payload.settings.studies.demandSchedule);
assert.equal(payload.settings.latestRouteResults.batchResults.length, 14);
assert(payload.settings.latestRouteResults.batchResults.every(result => result.status === 'Routed'));
assert(payload.settings.latestRouteResults.batchResults.every(result => result.segments_count > 0));
assert.equal(payload.settings.latestRouteResults.routedCableNames.length, 14);
assert.equal(payload.settings.latestRouteResults.trayCableMap['TR-PWR-101'].length, 5);
const pumpCable = payload.cables.find(cable => cable.tag === 'CBL-MCC-PMP-101');
const pumpConduit = payload.ductbanks.flatMap(ductbank => ductbank.conduits || [])
  .find(conduit => conduit.conduit_id === 'CND-PMP-101');
assert.deepEqual(
  [pumpConduit.end_x, pumpConduit.end_y, pumpConduit.end_z],
  [pumpCable.end_x, pumpCable.end_y, pumpCable.end_z],
  'the pump cable endpoint must connect to its preferred conduit',
);
assert(payload.settings.reportSnapshots['workflow-core-report']);

const store = {};
global.localStorage = {
  getItem: key => (key in store ? store[key] : null),
  setItem: (key, value) => { store[key] = value; },
  removeItem: key => { delete store[key]; }
};

const { buildWorkflowCoreDiagnostics } = await import('../analysis/projectWorkflowCore.mjs?cache=' + Date.now());
const diagnostics = buildWorkflowCoreDiagnostics({
  equipment: payload.equipment,
  loads: payload.loads,
  oneLine: payload.oneLine,
  cables: payload.cables,
  trays: payload.trays,
  conduits: payload.conduits,
  ductbanks: payload.ductbanks,
  studies: payload.settings.studies,
  latestRouteResults: payload.settings.latestRouteResults,
  reportSnapshots: payload.settings.reportSnapshots,
  deliverables: payload.settings.lifecyclePackages,
  reconcilePending: payload.settings.oneLineScheduleReconcilePending,
  designBasis: payload.settings.designBasis,
  designGateApprovals: payload.settings.designGateApprovals
});

assert.equal(diagnostics.health.equipment, 13);
assert.equal(diagnostics.health.completeLoads, 10);
assert.equal(diagnostics.health.scheduleReady, 14);
assert.equal(diagnostics.health.routingReady, 14);
assert.equal(diagnostics.health.routeResults, 14);
assert(diagnostics.health.pullGroups > 0);
assert(diagnostics.health.spoolSheets > 0);
assert.equal(diagnostics.blockers.filter(item => item.severity === 'critical').length, 1);
assert.equal(diagnostics.blockers.filter(item => item.severity === 'warning').length, 1);
assert.equal(diagnostics.designRules.errors, 2);
// The sample's compartmented trays resolve cables by zone, so DRC-01 evaluates
// each compartment instead of warning that the assignment is unresolved.
// Six warnings: two DRC-09 for the transformer secondaries, #2 (95 A) on 100 A and #1 with four current-carrying
// conductors (116 A) on 125 A, where NEC 240.21(C) rules out the next size up. 500 kcmil on 400 A and 350 kcmil on
// 350 A no longer warn, because NEC 240.4(B) allows the next standard rating above 380 A and 310 A. Then two DRC-04, for phase conductors larger than the circuit needs with an EGC that did not
// grow (NEC 250.122(B)). Circuits over 100 A now use the 75 C column (NEC 110.14(C)(1)),
// so #1 on 125 A, 1/0 on 150 A and 2/0 on 175 A no longer warn. The #2 to VFD-101 is a motor
// circuit with no load entered, so its warning says it was not checked (NEC 430.22). The sixth is
// the same for the cable from the drive to PMP-102, whose type is "VFD Power".
assert.equal(diagnostics.designRules.warnings, 6);
assert.equal(diagnostics.cableDeliverables.ready, 14);
assert.equal(diagnostics.readyForDeliverables, false);
assert.equal(diagnostics.workflowSteps.length, 8);
// The sample's studies do not record the inputs they were run with, so the studies step is not done yet.
assert.equal(diagnostics.workflowSteps.filter(step => step.complete).length, 5);
assert.equal(diagnostics.workflowSteps.find(step => step.key === 'studies').complete, false);

console.log('✓ workflow core sample');
