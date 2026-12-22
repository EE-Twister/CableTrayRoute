import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ROUTE_CACHE_PREFIX, ROUTING_VERSION, routingCacheKey, routingInputsHash, routingResultHash
} from '../src/routing/projectHash.mjs';

const trays = [
  { tray_id: 'T1', start_x: 0, end_x: 50, width: 12, height: 4, current_fill: 0 },
  { tray_id: 'T2', start_x: 50, end_x: 90, width: 12, height: 4, current_fill: 0 }
];
const cables = [
  { id: '1', name: 'C-1', start: [0, 0, 0], end: [50, 0, 0], diameter: 1 },
  { id: '2', name: 'C-2', start: [0, 0, 0], end: [90, 0, 0], diameter: 2 }
];
const options = { fillLimit: 0.4, proximityThreshold: 72 };
const inputs = routingInputsHash({ trays, cables });
const edited = change => {
  const copy = structuredClone({ trays, cables });
  change(copy);
  return routingInputsHash(copy);
};

test('writing results back, sorting a table or locking a route leaves the results current', () => {
  assert.equal(edited(({ cables: list }) => Object.assign(list[0], { route_segments: [{ length: 20 }], voltage_drop_pct: 1.2 })), inputs);
  assert.equal(edited(({ cables: list, trays: rows }) => { list.reverse(); rows.reverse(); }), inputs);
  assert.equal(edited(({ cables: list }) => { list[0].locked = true; }), inputs);
});

test('editing any input or option makes the results out of date (121)', () => {
  assert.notEqual(edited(({ trays: rows }) => { rows[0].width = 24; }), inputs);
  assert.notEqual(edited(({ trays: rows }) => { rows[1].allowed_cable_group = 'HV'; }), inputs);
  assert.notEqual(edited(({ cables: list }) => { list[1].end[0] = 91; }), inputs);
  assert.notEqual(edited(({ cables: list }) => { list[1].manual_path = 'T1>T2'; }), inputs);
  assert.notEqual(edited(({ cables: list }) => { list.pop(); }), inputs);
  assert.notEqual(routingResultHash(inputs, { ...options, fillLimit: 0.5 }), routingResultHash(inputs, options));
});

test('a cached result belongs to one version of the router (85)', () => {
  const key = routingCacheKey(inputs, options, cables);
  assert.ok(key.startsWith(ROUTE_CACHE_PREFIX));
  assert.ok(ROUTE_CACHE_PREFIX.includes(ROUTING_VERSION));
  // The version before, as its pages wrote it: route-<hash>.
  assert.ok(!`route-${inputs}`.startsWith(ROUTE_CACHE_PREFIX));
});

test('a cached result belongs to the locked routes it was run with', () => {
  const lockedTo = length => cables.map((cable, i) => (i ? cable : { ...cable, locked: true, route_segments: [{ length }] }));
  assert.notEqual(routingCacheKey(inputs, options, lockedTo(20)), routingCacheKey(inputs, options, cables));
  assert.notEqual(routingCacheKey(inputs, options, lockedTo(20)), routingCacheKey(inputs, options, lockedTo(21)));
});
