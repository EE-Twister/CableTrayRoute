import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { applyRatingFix, nextStandardRatingKA, proposeRatingFix } from '../analysis/alertFixProposals.mjs';
import { buildStudyAlerts } from '../src/one-line/studyAlertsModel.mjs';

describe('Alert fix proposals', () => {
  it('picks the smallest standard rating that covers the fault', () => {
    assert.equal(nextStandardRatingKA(31), 35);
    assert.equal(nextStandardRatingKA(35), 35);
    assert.equal(nextStandardRatingKA(35.01), 42);
    assert.equal(nextStandardRatingKA(26, { voltageKV: 13.8 }), 31.5);
    assert.equal(nextStandardRatingKA(500), null);
    assert.equal(nextStandardRatingKA(0), null);
  });

  it('proposes nothing when the rating already covers the fault', () => {
    assert.equal(proposeRatingFix({ componentId: 'x', tag: 'X', faultKA: 20, ratingKA: 25 }), null);
    const fix = proposeRatingFix({ componentId: 'x', tag: 'X', faultKA: 31, ratingKA: 25 });
    assert.equal(fix.to, 35);
    assert.equal(fix.from, 25);
    assert.match(fix.caveat, /Confirm a device/);
  });

  it('writes the rating to the field that already holds it', () => {
    const inProps = { props: { interrupting_rating_ka: 25 } };
    assert.equal(applyRatingFix(inProps, { to: 35 }), true);
    assert.equal(inProps.props.interrupting_rating_ka, 35);
    const onComponent = { interrupt_rating_ka: 25 };
    applyRatingFix(onComponent, { to: 42 });
    assert.equal(onComponent.interrupt_rating_ka, 42);
    const bare = { props: {} };
    applyRatingFix(bare, { to: 50 });
    assert.equal(bare.props.interrupting_rating_ka, 50);
    assert.equal(applyRatingFix(null, { to: 50 }), false);
  });

  it('puts a fix on an over-duty alert and none on one that is covered', () => {
    const components = [
      { id: 'bad', type: 'bus', tag: 'BAD', rated_voltage_kv: 0.48, interrupting_rating_ka: 25, props: { interrupting_rating_ka: 25 }, connections: [] },
      { id: 'good', type: 'bus', tag: 'GOOD', rated_voltage_kv: 0.48, interrupting_rating_ka: 65, props: { interrupting_rating_ka: 65 }, connections: [] }
    ];
    const alerts = buildStudyAlerts(components, { shortCircuit: { bad: { threePhaseKA: 31, prefaultKV: 0.48 }, good: { threePhaseKA: 12, prefaultKV: 0.48 } } });
    const bad = alerts.find(alert => alert.componentId === 'bad' && alert.kind === 'faultDuty');
    assert.equal(bad.fix.to, 35);
    assert.ok(!alerts.some(alert => alert.componentId === 'good'));
  });
});

describe('Alert diff', () => {
  it('reports resolved and new alerts between two lists', async () => {
    const { diffStudyAlerts } = await import('../src/one-line/studyAlertsModel.mjs');
    const a = { id: 'x:faultDuty', tag: 'X', kind: 'faultDuty' };
    const b = { id: 'y:faultDuty', tag: 'Y', kind: 'faultDuty' };
    assert.deepEqual(diffStudyAlerts(null, [a]), { resolved: [], added: [], changed: false });
    assert.deepEqual(diffStudyAlerts([a], [a]).changed, false);
    const swapped = diffStudyAlerts([a], [b]);
    assert.deepEqual(swapped.resolved, [a]);
    assert.deepEqual(swapped.added, [b]);
    assert.equal(swapped.changed, true);
    assert.deepEqual(diffStudyAlerts([a], []).resolved, [a]);
  });
});
