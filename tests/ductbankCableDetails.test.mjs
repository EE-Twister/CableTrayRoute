import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  cableAmpacityStatus, cableFillStatus, cableKey, cableProperties, cableTitle
} from '../src/ductbank-route/cableDetailsModel.mjs';

const entries = (conduits, perConduit = 1) => conduits.flatMap(conduitId =>
  Array.from({ length: perConduit }, (_, index) => ({ marker: index + 1, tag: `${conduitId}-${index + 1}`, diameter: 1, conduitId })));

describe('ductbank cable key', () => {
  it('lists conduits in natural order and opens them all when there are few cables', () => {
    const { summary, groups } = cableKey(entries(['C10', 'C2', 'C1']), '');
    assert.equal(summary, '3 cables across 3 conduits');
    assert.deepEqual(groups.map(group => group.conduitId), ['C1', 'C2', 'C10']);
    assert.ok(groups.every(group => group.open && !group.focused));
  });

  it('opens only the first of many, or the conduit opened from Routing Results, which comes first', () => {
    const many = entries(['C1', 'C2', 'C3'], 5);
    assert.deepEqual(cableKey(many, '').groups.map(group => group.open), [true, false, false]);
    const { groups } = cableKey(many, 'C3');
    assert.deepEqual(groups.map(group => [group.conduitId, group.focused, group.open]), [['C3', true, true], ['C1', false, false], ['C2', false, false]]);
  });

  it('says so when no cable is in a conduit', () => {
    assert.deepEqual(cableKey([], ''), { summary: 'No assigned cables', groups: [] });
    assert.equal(cableKey(entries(['C1']), '').summary, '1 cable across 1 conduit');
  });
});

describe('ductbank cable pop-up', () => {
  it('compares the fill with the limit for that many cables', () => {
    const status = (count, fillPct) => cableFillStatus({ conduit_id: 'C1' }, { cables: Array(count).fill({}), fillPct });
    assert.deepEqual(status(1, 53.1), { label: '53.1% fill', detail: 'C1 limit 53% with 1 cable', tone: 'error' });
    assert.equal(status(3, 33).tone, 'warning');
    assert.equal(status(3, 32).tone, 'success');
    assert.equal(cableFillStatus({ conduit_id: 'C9' }, undefined).label, 'No conduit fill data');
  });

  it('tells a cable within its limit from one not calculated yet', () => {
    assert.deepEqual([true, false, undefined].map(over => cableAmpacityStatus(over).tone), ['error', 'success', 'neutral']);
  });

  it('says what is missing', () => {
    const properties = Object.fromEntries(cableProperties({ cable_type: 'Power', est_load: null, insulation_rating: '90' }, '1.80 in'));
    assert.equal(properties.Type, 'Power');
    assert.equal(properties.Conduit, 'Unassigned');
    assert.equal(properties.Diameter, '1.80 in');
    assert.equal(properties.Load, 'Not provided');
    assert.equal(properties.Rating, '90 C');
    assert.equal(cableTitle('P1', 'C1', { cable_type: 'Power', conduit_id: 'C1' }), 'P1: Power cable in C1');
    assert.equal(cableTitle('P1', 'C1', null), 'P1: cable in C1');
  });
});
