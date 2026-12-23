/** A ductbank's conduits count once, however many times an earlier version stored them. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { conduitsOutsideDuctbanks, listEveryConduit, locateConduit } from '../analysis/projectConduits.mjs';
import { buildCableThermalProjectInputs } from '../analysis/projectIntegration.mjs';
import { createProjectValues } from '../analysis/projectValues.mjs';
import { compareProjectScenarios } from '../analysis/scenarioComparison.mjs';
import { buildWorkflowCoreDiagnostics } from '../analysis/projectWorkflowCore.mjs';
import { racewaySummaryHtml } from '../src/components/scheduleSummary.mjs';
import { filterRouteResultsForProject } from '../analysis/routeResultFilter.mjs';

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

test('a cable is placed by the ductbank and the conduit it names', () => {
  // Ductbanks drawn in the app have a number as their id, and a tag that people see.
  const bank = (id, tag, size) => ({ id, tag, coverDepth: 36, conduits: [{ conduit_id: 'C1', type: 'EMT', trade_size: size }] });
  const banks = [bank(17.5, 'DB-1', '4'), bank(18.5, 'DB-2', '2')];
  const place = (ids, list = banks) => { const at = locateConduit(ids, { ductbanks: list }); return [at.conduit?.trade_size, at.ductbank?.tag, at.inConduit]; };
  assert.deepEqual(place(['DB-1-C1']), ['4', 'DB-1', true]);
  assert.deepEqual(place(['DB-2-C1', 'C1', 'DB-2']), ['2', 'DB-2', true], 'as a saved route names it');
  assert.deepEqual(place(['DB-2', 'C1']), ['2', 'DB-2', true]);
  assert.deepEqual(place(['C1']), [undefined, undefined, true], 'nobody can tell which, and it is in a conduit all the same');
  assert.deepEqual(place(['C1'], banks.slice(1)), ['2', 'DB-2', true]);
  assert.deepEqual(place(['T-9']), [undefined, undefined, false]);
  assert.deepEqual(locateConduit(['DB-1'], { ductbanks: banks }).ductbankPlace, ['db-1', '17.5', 'db-1-c1', '17.5-c1'], 'C1 alone does not say DB-1');
});

test('a cable in a ductbank is rated in its conduit and not in air', () => {
  const bank = (id, tag, size) => ({ id, tag, coverDepth: 36, conduits: [{ conduit_id: 'C1', type: 'EMT', trade_size: size }] });
  const cables = [{ tag: 'A', raceway_ids: ['DB-1-C1'], conductor_size: '4/0 AWG', conductors: 3 }, { tag: 'B', raceway_ids: ['DB-2-C1'], conductor_size: '#4 AWG', conductors: 3 }];
  const project = { cables, trays: [], conduits: [], ductbanks: [bank(17.5, 'DB-1', '4'), bank(18.5, 'DB-2', '2')] };
  const { inputs } = buildCableThermalProjectInputs({ cable: cables[1] }, project);
  // 2 in x 25.4 = 50.8 mm, 36 in x 25.4 = 914.4 mm. It was "air", 80 mm and 800 mm.
  assert.deepEqual([inputs.installMethod, inputs.conduitOD_mm, inputs.burialDepthMm, inputs.nCables], ['conduit', 50.8, 914.4, 1]);
  assert.equal(createProjectValues(project).cable('A').installation.value, 'conduit');
});

test('two scenarios are compared conduit by conduit, each in its ductbank', () => {
  const bank = (tag, size) => ({ tag, conduits: [{ conduit_id: 'C1', type: 'EMT', trade_size: size }] });
  const conduitsOf = (before, after) => compareProjectScenarios({ ductbanks: before }, { ductbanks: after }).domains.find(domain => domain.key === 'conduits');
  const changed = conduitsOf([bank('DB-1', '4'), bank('DB-2', '4')], [bank('DB-1', '3'), bank('DB-2', '4')]);
  // The change in DB-1 did not show: the C1 of DB-2 stood in its place.
  assert.deepEqual([changed.counts.before, changed.changes.map(change => [change.label, change.fields])], [2, [['DB-1-C1', ['trade_size']]]]);
  assert.deepEqual(conduitsOf([bank('DB-1', '4')], [bank('DB-1', '3')]).changes.map(change => change.label), ['C1']);
});

test('a saved route through a ductbank is kept, as Optimal Route names its conduits', () => {
  const route = segment => [{ cable: 'A', status: 'Success', total_length: 10, route_segments: [{ type: 'ductbank', length: 10, ...segment }] }];
  const project = { cables: [{ tag: 'A' }], ductbanks: [{ id: 17.5, tag: 'DB-1', conduits: [{ conduit_id: 'C1' }] }] };
  const kept = segment => filterRouteResultsForProject(route(segment), project).length;
  // Pull Cards showed 10 of the 14 routed cables of the core sample: these four were thrown away.
  assert.equal(kept({ tray_id: 'DB-1-C1', conduit_id: 'C1', ductbankTag: 'DB-1' }), 1);
  assert.equal(kept({ tray_id: 'DB-1-C2', conduit_id: 'C2', ductbankTag: 'DB-1' }), 0, 'a conduit that is gone');
});
