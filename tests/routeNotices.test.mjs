import assert from 'node:assert/strict';
import test from 'node:test';

import {
  containedText, countFieldJumps, describeRouteNotices, enteredPointText, localizeBreakdown, localizeDistances, pointText, routingOutcomeText
} from '../src/routing/routeNotices.mjs';

const metric = {
  distanceToDisplay: feet => feet * 0.3048,
  formatDistance: (feet, digits = 2) => `${(feet * 0.3048).toFixed(digits)} m`
};

test('a route with any run in the field never reads 100% contained', () => {
  assert.equal(containedText(120, 0), '100% contained');
  // 1 ft of 1,000 ft is 99.9% contained, which rounded to 100%.
  assert.equal(containedText(1000, 1), '>99% contained');
  assert.equal(containedText(120, 20), '83% contained');
  assert.equal(containedText(1000, 999), '<1% contained');
  assert.equal(containedText(50, 50), '0% contained');
  assert.equal(containedText(0, 0), '0% contained');
});

test('a run in the field counts once, however many legs it has', () => {
  const route = types => ({ segments: types.map(type => ({ type })) });
  // Out of the start in x, y and z, into the tray, then out again to the end: 2 jumps, not 5.
  assert.equal(countFieldJumps([route(['field', 'field', 'field', 'tray', 'tray', 'field', 'field'])]), 2);
  assert.equal(countFieldJumps([route(['field']), route(['tray']), route([])]), 1);
  // Saved routes name conduits and ductbanks too. Each of them used to count as a jump.
  assert.equal(countFieldJumps([route(['conduit', 'ductbank', 'raceway']), route(['conduit', 'field', 'conduit'])]), 1);
  assert.equal(countFieldJumps([{ segments: [{ tray_id: 'TR-1' }, {}] }]), 1, 'without a type the raceway tells');
});

test('the reasons cables failed and slots with mixed groups are spelled out', () => {
  const notices = describeRouteNotices([
    { cable: 'C1', status: 'Routed' },
    { cable: 'C2', status: 'Failed', message: 'No raceway has room for this cable: T1 is at the fill limit.' }
  ], [
    { tray_id: 'T1', mixedGroups: ['CONTROL', 'POWER'] },
    { tray_id: 'T2', mixedGroups: [] }
  ]);
  assert.equal(notices.length, 2);
  assert.match(notices[0], /^C2: No raceway has room/);
  assert.match(notices[1], /^T1 holds cables of more than one group \(CONTROL, POWER\)/);
  assert.equal(routingOutcomeText([{ status: 'Routed', total_length: '10' }, { status: 'Failed' }]), 'Routing complete: 1 of 2 cables routed, 1 failed.');
});

test('distances in router messages follow the unit setting (LR-ROUTE-METRIC)', () => {
  // 100 ft x 0.3048 = 30.48 m; 72.0 ft = 21.9456 m.
  assert.equal(localizeDistances('100.0 ft > Max 72.0 ft', metric.formatDistance), '30.5 m > Max 21.9 m');
  assert.equal(localizeDistances('T1 has 4 ft² left', metric.formatDistance), 'T1 has 4 ft² left');
  assert.equal(localizeDistances('100.0 ft', undefined), '100.0 ft');
});

test('the route breakdown shows points and lengths in one unit, and keeps its keys in feet', () => {
  const [row] = localizeBreakdown([{
    segment: 1, from: '(0.0, 0.0, 0.0)', to: '(100.0, 0.0, 0.0)', length: '100.00', segment_key: '(0.0, 0.0, 0.0)|(100.0, 0.0, 0.0)',
    sourceSegment: { start: [0, 0, 0], end: [100, 0, 0] }
  }], metric);
  assert.equal(row.length, '30.48 m');
  assert.equal(row.to, '(30.5, 0.0, 0.0)');
  assert.equal(row.segment_key, '(0.0, 0.0, 0.0)|(100.0, 0.0, 0.0)');
  assert.equal(pointText([1, 2, 3]), '(1.0, 2.0, 3.0)');
});

test('a raceway end with a coordinate missing is named, not shown as NaN', () => {
  assert.equal(enteredPointText([0, 10.5, -2]), '(0, 10.5, -2)');
  assert.equal(enteredPointText([0, NaN, 2]), 'not entered');
});
