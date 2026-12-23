/** When two raceways with one ID are one, two, or a mistake. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { listEveryConduit, repeatedDuctbankConduit } from '../analysis/projectConduits.mjs';
import { buildWorkflowCoreDiagnostics } from '../analysis/projectWorkflowCore.mjs';
import { summarizeRacewayWorkflow } from '../analysis/scheduleWorkflow.mjs';

test('C1 of two ductbanks is two conduits; C1 twice in one ductbank is a duplicate', () => {
  const count = (banks, more = {}) => {
    const found = [
      buildWorkflowCoreDiagnostics({ ductbanks: banks, ...more }).racewayIntegrity.duplicateIds,
      summarizeRacewayWorkflow({ ductbanks: banks, ...more, conduits: listEveryConduit({ ductbanks: banks, ...more }) }).duplicateIds
    ];
    assert.equal(found[0], found[1], 'the Dashboard and the Raceway Schedule agree');
    return found[0];
  };
  const bank = (tag, ...ids) => ({ tag, from: 'A', to: 'B', conduits: ids.map(id => ({ conduit_id: id })) });
  assert.equal(count([bank('DB-1', 'C1', 'C2'), bank('DB-2', 'C1', 'C2')]), 0);
  assert.equal(count([bank('DB-1', 'C1', 'c1'), bank('DB-2', 'C1')]), 2);
  assert.equal(count([bank('DB-1', 'C1'), bank('DB-2', 'C1')], { conduits: [{ conduit_id: 'C1' }] }), 3, 'a cable that names C1 could mean each of them');
  assert.equal(count([bank('DB-1', 'C1')], { trays: [{ tray_id: 'DB-1' }] }), 2);
  assert.equal(count([bank('DB-1'), bank('db-1')]), 2);
});

test('a conduit counts as used when a cable names it with its ductbank', () => {
  const used = assignedIds => summarizeRacewayWorkflow({ assignedIds, conduits: [{ conduit_id: 'C1', ductbankTag: 'DB-1' }, { conduit_id: 'C1', ductbankTag: 'DB-2' }, { conduit_id: 'S1' }] });
  assert.deepEqual([used(['DB-1-C1']).assignedRaceways, used(['DB-1-C1']).unusedRaceways], [1, 2]);
  assert.deepEqual([used(['S1']).assignedRaceways, used(['S1']).unusedRaceways], [1, 2]);
});

test('a row that names no ductbank is a copy only when it is the same conduit in the same place', () => {
  // As in the pump station sample: the service conduit is listed twice, and CND-PMP-201 is two conduits with one ID.
  const place = { start_x: 0, start_y: 24, start_z: -4, end_x: 180, end_y: 24, end_z: -4 };
  const inBank = { conduit_id: 'CND-SVC-200', type: 'PVC', trade_size: '4', ...place };
  const banks = [{ ductbank_id: 'DB-PMP-200', conduits: [inBank, { conduit_id: 'CND-PMP-201', type: 'PVC', trade_size: '3', ...place }] }];
  const service = { id: 'CND-SVC-200', conduit_id: 'CND-SVC-200', type: 'PVC', trade_size: '4', material: 'PVC', ...place, end_x: '180' };
  const pump = { conduit_id: 'CND-PMP-201', type: 'RMC', trade_size: '3', ...place };
  const every = listEveryConduit({ conduits: [service, pump], ductbanks: banks });
  assert.deepEqual(every.map(row => `${row.conduit_id} ${row.type}`), ['CND-SVC-200 PVC', 'CND-PMP-201 PVC', 'CND-PMP-201 RMC']);
  assert.equal(every[0].material, 'PVC', 'a value only the list holds is kept');
  for (const difference of [{ start_x: 1 }, { trade_size: '3' }, { type: 'RMC' }, { end_z: '' }]) {
    assert.equal(repeatedDuctbankConduit({ ...service, ...difference }, banks), null, `kept apart: ${JSON.stringify(difference)}`);
  }
  assert.equal(repeatedDuctbankConduit(service, banks).ductbank, banks[0]);
});
