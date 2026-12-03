import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildClosedTieDuty, isNormallyOpenTie } from '../analysis/closedTieDuty.mjs';
import { buildStudyAlerts } from '../src/one-line/studyAlertsModel.mjs';

const parts = (ratingA = 30, ratingB = 65) => [
  { id: 'BA', type: 'bus', tag: 'BUS-A', interrupt_rating_ka: ratingA, connections: [{ target: 'TIE' }] },
  { id: 'TIE', type: 'breaker', tag: 'TIE', props: { state: 'open', normally_open: true }, connections: [{ target: 'BB' }] },
  { id: 'BB', type: 'bus', tag: 'BUS-B', interrupt_rating_ka: ratingB, connections: [] },
  { id: 'CB', type: 'breaker', tag: 'CB-A', interrupt_rating_ka: 25, connections: [] }
];
const results = { shortCircuit: { BA: { threePhaseKA: 20 }, BB: { threePhaseKA: 18 } } };

describe('Closed-tie fault duty', () => {
  it('recognises a normally-open breaker', () => {
    assert.equal(isNormallyOpenTie(parts()[1]), true);
    assert.equal(isNormallyOpenTie(parts()[3]), false);
  });
  it('adds both sides and flags equipment rated below the total', () => {
    const [duty] = buildClosedTieDuty(parts(), results.shortCircuit);
    assert.equal(duty.closedKA, 38);
    assert.deepEqual(duty.overDuty.map(item => item.tag), ['BUS-A']);
  });
  it('reports nothing when every rating covers the closed-tie total', () => {
    const [duty] = buildClosedTieDuty(parts(65, 65), results.shortCircuit);
    assert.deepEqual(duty.overDuty, []);
  });
  it('skips a tie without two studied buses', () => {
    assert.deepEqual(buildClosedTieDuty(parts(), { BA: { threePhaseKA: 20 } }), []);
  });
  it('appears in the study alerts', () => {
    const alerts = buildStudyAlerts(parts(), results).filter(alert => alert.kind === 'closedTie');
    assert.equal(alerts.length, 1);
    assert.match(alerts[0].message, /TIE closed/);
  });
});
