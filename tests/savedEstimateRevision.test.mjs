import assert from 'node:assert/strict';
import test from 'node:test';
import { countPullsWithoutWeightCorrection, createPullPlanArtifact } from '../analysis/pullCards.mjs';
import { COST_ESTIMATE_CALCULATION_REVISION, assessSavedRouteCostArtifact } from '../analysis/routeCostAssurance.mjs';

const assurance = extra => ({ schemaVersion: 1, inputFingerprint: 'f1', issues: [], ...extra });

test('a cost estimate saved before parallel runs were counted must be regenerated', () => {
  const old = assessSavedRouteCostArtifact({ routeCostAssurance: assurance() }, 'f1');
  assert.equal(old.status, 'blocked');
  assert.ok(old.issues.some(item => item.code === 'ROUTE-COST-CALCULATION-CHANGED'));

  const current = assessSavedRouteCostArtifact({
    routeCostAssurance: assurance({ calculationRevision: COST_ESTIMATE_CALCULATION_REVISION }),
  }, 'f1');
  assert.equal(current.status, 'pass');
});

test('only pulls of several cables saved without a weight correction count as out of date', () => {
  const saved = { pulls: {
    several: { cableTags: ['C1', 'C2'], results: { maximumTensionLbf: 1544 } },
    single: { cableTags: ['C3'], results: { maximumTensionLbf: 500 } },
  } };
  assert.equal(countPullsWithoutWeightCorrection(saved), 1);
  // Saved with the weight correction but before the sidewall pressure was that of the worst cable.
  saved.pulls.several.results.weightCorrection = { factor: 1.32 };
  assert.equal(countPullsWithoutWeightCorrection(saved), 1);
  assert.equal(countPullsWithoutWeightCorrection(null), 0);

  const fresh = createPullPlanArtifact([{ pull_plan_id: 'p1', cable_tags: ['C1', 'C2'] }]);
  assert.equal(countPullsWithoutWeightCorrection(JSON.parse(JSON.stringify(fresh))), 0);
});
