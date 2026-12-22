/** A ductbank's conduits count once, however many times an earlier version stored them. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { conduitsOutsideDuctbanks, listEveryConduit } from '../analysis/projectConduits.mjs';
import { buildWorkflowCoreDiagnostics } from '../analysis/projectWorkflowCore.mjs';
import { racewaySummaryHtml } from '../src/components/scheduleSummary.mjs';

const ductbanks = [
  { id: 'DB-001', tag: 'DB-01', from: 'A', to: 'B', conduits: [{ conduit_id: 'C1', type: 'PVC Sch 40', trade_size: '4', material: '' }, { conduit_id: 'C2', type: 'PVC Sch 40', trade_size: '4' }] }
];
const copies = [
  { conduit_id: 'C1', ductbankTag: 'DB-01', type: 'PVC Sch 40', trade_size: '3', material: 'PVC' },
  { conduit_id: 'c2', ductbank_id: 'DB-001', type: 'PVC Sch 40', trade_size: '4' }
];
const alone = { conduit_id: 'S1', type: 'EMT', trade_size: '1' };
const duplicateIds = conduits => buildWorkflowCoreDiagnostics({ conduits, ductbanks }).racewayIntegrity.duplicateIds;

test('a list row that repeats a ductbank conduit is the same conduit', () => {
  assert.deepEqual(conduitsOutsideDuctbanks([...copies, alone], ductbanks), [alone]);
  const every = listEveryConduit({ conduits: [...copies, alone], ductbanks });
  assert.deepEqual(every.map(row => `${row.ductbankTag ?? ''}/${row.conduit_id}`), ['DB-01/C1', 'DB-01/C2', '/S1']);
  // The ductbank's 4 in counts, and the material it leaves blank comes from the list.
  assert.deepEqual([every[0].trade_size, every[0].material], ['4', 'PVC']);
});

test('the dashboard reports real duplicates and not copies', () => {
  assert.equal(duplicateIds([...copies, alone]), 0);
  assert.equal(duplicateIds([...copies, alone, { ...alone }]), 2);
  assert.equal(duplicateIds([{ conduit_id: 'C1', type: 'EMT', trade_size: '1' }]), 2, 'a conduit outside the ductbank with the same ID');
  assert.equal(duplicateIds([{ conduit_id: 'C1', ductbankTag: 'DB-09' }]), 2, 'a conduit of another ductbank with the same ID');
});

test('the raceway counts are the same with and without copies', () => {
  const strip = conduits => racewaySummaryHtml({ conduits, ductbanks });
  assert.equal(strip([...copies, alone]), strip([alone]));
  assert.match(strip([...copies, alone]), /1 standalone · 2 in ductbanks/);
});
