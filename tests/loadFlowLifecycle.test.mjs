import assert from 'node:assert/strict';
import test from 'node:test';
import { openCoreSample } from './helpers/coreSampleProject.mjs';

await openCoreSample();
const { exportLoadFlowResult, runLoadFlowStudy } = await import('../studies/loadFlow.js');

test('computed but unsaved Load Flow results cannot be exported', () => {
  const result = {
    persisted: false,
    converged: true,
    buses: [{ id: 'SOURCE', Vm: 1, Va: 0 }],
  };
  assert.equal(exportLoadFlowResult(result), false);
});

test('a saved Load Flow result can be exported', () => {
  // The export stopped on a name that was no longer imported, so the button did nothing.
  assert.equal(exportLoadFlowResult(runLoadFlowStudy({ baseMVA: 100, balanced: true })), true);
});
