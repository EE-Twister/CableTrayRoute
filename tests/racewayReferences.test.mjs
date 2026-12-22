// How cables name raceways, and how a rename is carried into each kind of reference.
import assert from 'node:assert/strict';
import test from 'node:test';
import { cableRacewayUses, createRacewayNameTracker, renameCableRaceways } from '../analysis/racewayReferences.mjs';

const tray = id => ({ kind: 'tray', id });
const conduit = (id, parent) => ({ kind: 'conduit', id, ...(parent ? { parent } : {}) });
const names = [tray('T 1'), tray('T2'), tray('10'), conduit('C1', 'DB-1'), conduit('C1', 'DB-2'), conduit('C5', 'DB-2'), { kind: 'ductbank', id: 'DB-2' }];
const rename = (cable, ...renames) => renameCableRaceways([cable], renames, names).cables[0];

test('every way a cable names a raceway follows it', () => {
  const renames = [{ from: tray('T 1'), to: tray('T-01') }, { from: tray('T2'), to: tray('T 2') }];
  assert.deepEqual(rename({ raceway_ids: 'T 1, T2 ; X' }, ...renames).raceway_ids, 'T-01, T 2 ; X');
  assert.deepEqual(rename({ raceway_ids: ['t 1'], route_preference: 'T2' }, ...renames), { raceway_ids: ['T-01'], route_preference: 'T 2' });
  assert.equal(rename({ manual_path: 'T 1 > T2' }, ...renames).manual_path, 'T-01 > T 2');
  assert.equal(rename({ manual_path: 'T2 10' }, ...renames).manual_path, 'T 2 > 10', 'an id with a space needs the arrow');
  assert.equal(rename({ manual_path: '10,0,5; 20,0,5' }, { from: tray('10'), to: tray('11') }).manual_path, '10,0,5; 20,0,5', 'waypoints are not ids');
  assert.equal(rename({ manual_path: '10' }, { from: tray('10'), to: tray('11') }).manual_path, '11');
});

test('conduits are renamed within their ductbank', () => {
  const renames = [{ from: conduit('C1', 'DB-2'), to: conduit('C9', 'DB-2') }, { from: conduit('C5', 'DB-2'), to: conduit('C6', 'DB-2') }];
  assert.deepEqual(rename({ raceway_ids: ['DB-1-C1', 'DB-2-C1', 'C1', 'C5'] }, ...renames).raceway_ids, ['DB-1-C1', 'DB-2-C9', 'C1', 'C6'], 'C1 alone can mean either ductbank');
  const segment = parent => ({ type: 'conduit', tray_id: `${parent}-C1`, conduit_id: 'C1', ductbankTag: parent });
  assert.deepEqual(rename({ route_segments: [segment('DB-1'), segment('DB-2')] }, ...renames).route_segments,
    [segment('DB-1'), { type: 'conduit', tray_id: 'DB-2-C9', conduit_id: 'C9', ductbankTag: 'DB-2' }]);
});

test('two trays that shared an id: separating them moves no cable', () => {
  const rows = (first, second) => [{ key: 1, name: tray(first) }, { key: 2, name: tray(second) }];
  const tracker = createRacewayNameTracker(rows('T-1', 'T-1'));
  assert.deepEqual(tracker.settle(rows('T-1', 'T-2')), []);
  assert.deepEqual(tracker.settle(rows('T-3', 'T-2')).map(({ from, to }) => [from.id, to.id]), [['T-1', 'T-3']]);
  assert.deepEqual(tracker.settle(rows('', 'T-2')), [], 'a cleared id keeps its cables');
  assert.deepEqual(tracker.settle(rows('T-4', 'T-2')).map(({ from, to }) => [from.id, to.id]), [['T-3', 'T-4']]);
});

test('a cable that only has a saved route or a manual path counts as using the raceway', () => {
  const uses = cable => cableRacewayUses(cable, [tray('T2'), conduit('C1', 'DB-2')], names).map(use => [use.name.id, use.field]);
  assert.deepEqual(uses({ manual_path: 'T 1 > T2' }), [['T2', 'manual_path']]);
  assert.deepEqual(uses({ route_segments: [{ type: 'tray', tray_id: 'DB-2-C1', conduit_id: 'C1', ductbankTag: 'DB-2' }] }), [['C1', 'route_segments']]);
  assert.deepEqual(uses({ route_segments: [{ type: 'tray', tray_id: 'DB-1-C1', conduit_id: 'C1', ductbankTag: 'DB-1' }], raceway_ids: ['C1'] }), []);
});
