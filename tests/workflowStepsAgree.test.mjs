/**
 * Home and the Project Dashboard count the same workflow steps as done, and neither counts a step whose
 * studies are out of date. Home used to leave out whether the saved studies still match the project, so it
 * said "6 of 8" where the Dashboard said "5 of 8".
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { it } from 'node:test';
import { collectHomepageSummary } from '../src/homepageSummary.js';
import { openCoreSample } from './helpers/coreSampleProject.mjs';

const store = await openCoreSample();
const { buildComplianceMatrix, buildWorkflowCoreDiagnostics } = await import('../analysis/projectWorkflowCore.mjs');
const { readWorkflowProject } = await import('../src/workflowProject.js');
const { countOneLineComponents, getCableReadiness, getStepStatus, getWorkflowPageModeContext, workflowOrder } = await import('../src/workflowStatus.js');
const { runLoadFlowStudy } = await import('../studies/loadFlow.js');
const { runShortCircuitStudy } = await import('../studies/shortCircuit.js');
await runShortCircuitStudy({ method: 'ANSI' });
runLoadFlowStudy({ baseMVA: 100, balanced: true });

const dashboard = () => buildWorkflowCoreDiagnostics(readWorkflowProject()).workflowSteps;
const home = () => collectHomepageSummary({
  readers: { ...store, getReconcilePending: () => false },
  services: { getCableReadiness, countOneLineComponents, getStepStatus, buildWorkflowDiagnostics: () => buildWorkflowCoreDiagnostics(readWorkflowProject()) },
  workflowSteps: workflowOrder,
});
const done = key => dashboard().find(step => step.key === key).complete;

it('reads the project for Home and the Dashboard in one place', async () => {
  for (const file of ['homeWorkflowDiagnostics.js', 'workflowDashboard.js']) {
    assert.match(await readFile(new URL(`../src/${file}`, import.meta.url), 'utf8'), /buildWorkflowCoreDiagnostics\(readWorkflowProject\(\)\)/, file);
  }
  assert.deepEqual(Object.keys(readWorkflowProject().studyAssessments).sort(), ['loadFlow', 'shortCircuit']);
  assert.deepEqual(home().stepStatuses.map(step => step.status.complete), dashboard().map(step => step.complete));
});

it('counts the studies step as done only while the saved studies match the project', () => {
  const basis = store.getDesignBasis() || {};
  store.setDesignBasis({ ...basis, studyPrerequisites: { ...basis.studyPrerequisites, requireUtilityFault: false, requireArcFlashInputs: false } });
  runLoadFlowStudy({ baseMVA: 100, balanced: true });
  store.setStudies({ loadFlow: store.getStudies().loadFlow });
  assert.equal(store.getStudyAssessment('loadFlow').eligible, true);
  assert.equal(done('studies'), true);
  assert.equal(getStepStatus('studies').complete, true);
  const before = home().completeCount;

  store.setCables(store.getCables().map(cable => (cable.tag === 'CBL-MCC-PMP-101' ? { ...cable, length: 300 } : cable)));
  assert.equal(store.getStudyAssessment('loadFlow').freshness, 'stale');
  assert.equal(done('studies'), false);
  assert.equal(getStepStatus('studies').complete, false);
  assert.equal(getStepStatus('studies').label, '0 of 1 study result current');
  assert.equal(home().completeCount, dashboard().filter(step => step.complete).length);
  assert.ok(home().completeCount < before);
  assert.equal(getWorkflowPageModeContext('workflowdashboard.html').nextRequiredStep !== null, true);

  // A result saved before the app recorded what it was run with can't be called done either.
  assert.equal(buildWorkflowCoreDiagnostics({ studies: { loadFlow: { converged: true } } }).workflowSteps.find(step => step.key === 'studies').complete, false);
});

it('does not call the one-line reconciled while there is nothing to compare', () => {
  const item = project => buildComplianceMatrix(project).groups.flatMap(group => group.items).find(entry => entry.id === 'one-line-reconcile').status;
  const oneLine = { sheets: [{ components: [{ id: 'BUS-1', type: 'bus' }] }] };
  const equipment = [{ tag: 'BUS-1' }];
  assert.equal(item({}), 'not-checked');
  assert.equal(item({ oneLine }), 'not-checked');
  assert.equal(item({ equipment }), 'not-checked');
  assert.equal(item({ oneLine, equipment }), 'pass');
  assert.equal(item({ oneLine, equipment, reconcilePending: true }), 'warn');
});
