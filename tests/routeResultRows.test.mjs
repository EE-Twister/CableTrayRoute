import assert from 'node:assert/strict';
import test from 'node:test';

import { CONDUIT_INTERNAL_AREA_IN2 } from '../analysis/conduitFill.mjs';
import { mergeCanonicalCableRoutes } from '../src/routing/canonicalCableRouteMerge.mjs';
import { applyResultToCable, buildTrayCableMap, cableForRow, rowIndexForCable, sizeSharedRoutes } from '../src/routing/routeResultRows.mjs';

const pointText = point => point.join(',');
const segment = (tray_id, length) => ({ type: 'tray', tray_id, start: [0, 0, 0], end: [length, 0, 0], length });
const routed = (tray_id, length) => ({
  success: true, total_length: length, field_routed_length: 0, tray_segments: [tray_id], route_segments: [segment(tray_id, length)]
});

test('a row keeps to its cable after the cable table is sorted (84)', () => {
  const cables = [{ id: '7', name: 'B' }, { id: '8', name: 'A' }, { id: '9', name: 'C' }];
  const rows = cables.map(cable => ({ cable: cable.name, cable_id: cable.id }));
  const sorted = [...cables].sort((a, b) => a.name.localeCompare(b.name));
  // Row 0 is cable B. By position, the sorted table would lock cable A.
  assert.equal(sorted[0].name, 'A');
  assert.equal(cableForRow(rows[0], sorted).name, 'B');
  assert.equal(rowIndexForCable(sorted[0], rows, sorted), 1);
});

test('rows saved without ids go by tag, and never guess between two cables with one tag', () => {
  const cables = [{ name: 'A' }, { name: 'B' }, { name: 'B' }];
  assert.equal(cableForRow({ cable: 'A' }, cables), cables[0]);
  assert.equal(cableForRow({ cable: 'B' }, cables), null);
  const withIds = [{ id: '1', name: 'B' }, { id: '2', name: 'B' }];
  assert.equal(cableForRow({ cable: 'B', cable_id: 2 }, withIds), withIds[1]);
  assert.equal(cableForRow({ cable: 'B', cable_id: '3' }, withIds), null);
});

test('a moved route reaches the Cable Schedule (118)', () => {
  const schedule = [{ id: '1', tag: 'C1', route_segments: [segment('T1', 50)], notes: 'keep' }];
  const cable = { id: '1', name: 'C1', start: [0, 0, 0], end: [50, 0, 0], route_segments: [segment('T1', 50)] };
  const row = applyResultToCable(cable, routed('T2', 60), { voltageDrop: () => 1.234 });
  assert.equal(row.total_length, '60.00');
  assert.equal(row.voltage_drop_pct, '1.23');
  const saved = mergeCanonicalCableRoutes(schedule, [cable], { allowAdd: true, originalCables: schedule });
  assert.equal(saved.length, 1);
  assert.equal(saved[0].route_segments[0].tray_id, 'T2');
  assert.equal(saved[0].notes, 'keep');
});

test('a failed cable gives up its old route and keeps the reason', () => {
  const cable = { name: 'C1', route_segments: [segment('T1', 50)], voltage_drop_pct: 1 };
  const row = applyResultToCable(cable, { success: false, message: 'No raceway has room.' }, { voltageDrop: () => 1 });
  assert.equal(row.status, 'Failed');
  assert.equal(row.message, 'No raceway has room.');
  assert.equal(row.total_length, 'N/A');
  assert.deepEqual(cable.route_segments, []);
  assert.equal(cable.voltage_drop_pct, null);
});

test('the tray map lists each cable once per raceway, by row and not by position', () => {
  const cables = [{ name: 'A' }, { name: 'B' }];
  const rows = [
    { cable: 'B', route_segments: [segment('T1', 10), segment('T1', 20)] },
    { cable: 'A', route_segments: [segment('T2', 10)] }
  ];
  const map = buildTrayCableMap(rows, cables, pointText, item => item.type);
  assert.deepEqual(map.T1.map(cable => cable.name), ['B']);
  assert.deepEqual(map.T2.map(cable => cable.name), ['A']);
});

test('a shared field route counts parallel cables', () => {
  const cables = [{ name: 'A', diameter: 1, parallel_count: 3 }, { name: 'B', diameter: 1 }];
  // Four cables of 1 in: 4 x 0.7854 = 3.142 in2.
  const [route] = sizeSharedRoutes([{ cables: ['A', 'B'], total_area: Math.PI }], cables, {
    thresholds: { conduit: 3, channel: 6 }, conduitType: 'EMT', conduitSpecs: CONDUIT_INTERNAL_AREA_IN2
  });
  assert.equal(route.cable_count, 4);
  // More than three cables: a channel, not a conduit for two.
  assert.equal(route.recommendation, 'channel');
});
