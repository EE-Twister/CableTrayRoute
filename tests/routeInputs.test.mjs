import assert from 'node:assert/strict';
import test from 'node:test';

import { ROUTE_FIELDS, captureRouteInputs, madeWithEarlierTrayLimit } from '../analysis/routeInputs.mjs';
import { filterRouteResultsForProject } from '../analysis/routeResultFilter.mjs';
import { CONDUIT_SPECS } from '../src/ductbank-route/thermalPrimitives.js';
import { BatchRun } from '../src/routing/batchRouter.mjs';
import {
  buildRoutingRacewayData, expandScheduledRaceways, normalizeCableSchedule, normalizeDuctbankSchedule, normalizeTraySchedule
} from '../src/routing/routingProjectAdapter.mjs';
import { openCoreSample } from './helpers/coreSampleProject.mjs';

const store = await openCoreSample();
const { getLatestRouteResults, currentRouteInputs, routeAge } = await import('../src/savedRoutes.js');
const { getStepStatus } = await import('../src/workflowStatus.js');
const { buildWorkflowCoreDiagnostics } = await import('../analysis/projectWorkflowCore.mjs');
const { readWorkflowProject } = await import('../src/workflowProject.js');

/** The Core sample routed by the app's own router, as Optimal Route does it. */
function route() {
  const { ductbanks, conduits } = expandScheduledRaceways(store.getDuctbanks(), store.getConduits());
  const raceways = normalizeDuctbankSchedule(ductbanks, conduits);
  const { trayData } = buildRoutingRacewayData({
    manualTrays: normalizeTraySchedule(store.getTrays()), ductbankData: raceways.ductbankData, conduitData: raceways.standaloneConduits, conduitSpecs: CONDUIT_SPECS,
  });
  const cables = normalizeCableSchedule(store.getCables());
  const run = new BatchRun({ trays: trayData, cables, options: { fillLimit: 0.4, proximityThreshold: 72, fieldPenalty: 3, sharedPenalty: 0.5, maxFieldEdge: 1000, maxFieldNeighbors: 8 } });
  while (!run.done) run.step();
  return run.finish().results.map((result, index) => ({ cable: cables[index].name, status: result.success ? 'Routed' : 'Failed', ...result }));
}
const batchResults = route();
const save = (extra = { routeInputs: currentRouteInputs() }) => store.setItem('latestRouteResults', { batchResults, updatedAt: '2026-12-23T10:00:00.000Z', inputFingerprint: store.getProjectInputFingerprint(), ...extra });
const label = () => getStepStatus('fillRouting').label;
const dashboardRoutes = () => buildWorkflowCoreDiagnostics(readWorkflowProject()).health.routeResults;
const age = () => { const saved = getLatestRouteResults(); return routeAge(saved).status; };
const place = breaker => store.setPanels(store.getPanels().map(panel => ({ ...panel, breakers: Array.from({ length: 42 }, (_, index) => (index === breaker ? 'LTG-101' : null)) })));

test('a run counts as done, also for cables in the conduits of a ductbank (N20)', () => {
  save();
  assert.equal(batchResults.filter(row => row.success).length, 14);
  // The router names a conduit DB-102-CND-MCC-102; four cables were dropped for that and the bar said "Run routing again".
  assert.equal(filterRouteResultsForProject({ batchResults }, { cables: store.getCables(), trays: store.getTrays(), conduits: store.getConduits(), ductbanks: store.getDuctbanks() }).length, 14);
  assert.equal(label(), '14 route results');
});

test('a breaker on a panel leaves the routes current everywhere (N28)', () => {
  save();
  place(2);
  assert.notEqual(store.getItem('latestRouteResults').inputFingerprint, store.getProjectInputFingerprint(), 'the project did change');
  assert.deepEqual([label(), dashboardRoutes(), age()], ['14 route results', 14, 'current']);
  // A current and a length are no routing input either.
  store.setCables(store.getCables().map((cable, index) => (index ? cable : { ...cable, est_load: 77, length: 500 })));
  assert.deepEqual([label(), age()], ['14 route results', 'current']);
});

test('what routing reads still makes them old (N28)', () => {
  const changes = {
    'cable size': () => store.setCables(store.getCables().map((cable, index) => (index ? cable : { ...cable, conductor_size: '#1 AWG' }))),
    'cable OD': () => store.setCables(store.getCables().map((cable, index) => (index ? cable : { ...cable, cable_od: 9 }))),
    'cable end': () => store.setCables(store.getCables().map((cable, index) => (index ? cable : { ...cable, end_x: 999 }))),
    'cable raceway': () => store.setCables(store.getCables().map((cable, index) => (index ? cable : { ...cable, raceway_ids: ['TR-PWR-103'] }))),
    'tray width': () => store.setTrays(store.getTrays().map((tray, index) => (index ? tray : { ...tray, inside_width: 6 }))),
    'conduit in a ductbank': () => store.setDuctbanks(store.getDuctbanks().map((bank, index) => (index ? bank : { ...bank, conduits: bank.conduits.map((conduit, place) => (place ? conduit : { ...conduit, trade_size: '2' })) }))),
    'fill limit': () => store.setDesignBasis({ ...store.getDesignBasis(), routingDefaults: { ...store.getDesignBasis()?.routingDefaults, fillLimitPct: 25 } }),
  };
  for (const [name, change] of Object.entries(changes)) {
    save();
    assert.equal(label(), '14 route results', `${name}: before`);
    change();
    assert.equal(age(), 'changed', name);
    assert.equal(dashboardRoutes(), 0, name);
    assert.equal(label(), 'Run routing again', name);
  }
});

test('routes saved before this record are compared with the whole project, as before (N28)', () => {
  save({ routeInputs: { trayLimit: 'nec' } });
  assert.equal(age(), 'current');
  place(5);
  assert.equal(age(), 'changed');
  assert.equal(label(), 'Run routing again');
  save({ routeInputs: { ...currentRouteInputs(), version: 99 } });
  place(7);
  assert.equal(age(), 'changed', 'a record of another version is not trusted');
});

test('every schedule field the router reads is in the list', () => {
  const read = { trays: new Set(), cables: new Set(), conduits: new Set(), ductbanks: new Set() };
  const spy = (kind, row = {}) => new Proxy(row, { get(target, field) { if (typeof field === 'string') read[kind].add(field); return target[field]; } });
  normalizeTraySchedule([spy('trays')]);
  const expanded = expandScheduledRaceways([spy('ductbanks', { conduits: [spy('conduits')] })], [spy('conduits')]);
  normalizeDuctbankSchedule([spy('ductbanks')], [spy('conduits')]);
  buildRoutingRacewayData({ ductbankData: { ductbanks: expanded.ductbanks }, conduitData: [spy('conduits')] });
  normalizeCableSchedule([spy('cables')]);
  // `conduits` holds rows of its own, and the estimate of an OD is worked out from fields in the list.
  const own = new Set(['conduits', 'diameter_estimate']);
  for (const [kind, fields] of Object.entries(read)) assert.deepEqual([...fields].filter(field => !own.has(field) && !ROUTE_FIELDS[kind].includes(field)), [], kind);
});

test('a value stored as text or as a number is the same input, and so is another row order', () => {
  const trays = [{ tray_id: 'A', inside_width: 12 }, { tray_id: 'B', inside_width: '24' }];
  assert.deepEqual(captureRouteInputs({ trays }), captureRouteInputs({ trays: [{ tray_id: 'B', inside_width: 24, notes: 'x' }, { tray_id: 'A', inside_width: '12', path: [] }] }));
});

test('routes from before trays kept to their NEC allowance are old where that makes a difference', () => {
  const { trayLimit, ...earlier } = currentRouteInputs();
  assert.equal(trayLimit, 'nec');
  save({ routeInputs: earlier });
  assert.equal(age(), 'changed');
  assert.match(routeAge(getLatestRouteResults()).text, /keeps each tray to its NEC 392\.22 allowance/);
  assert.equal(store.getItem('latestRouteResults').batchResults.length, batchResults.length, 'the saved routes stay as they are');
  // A 24 x 6 in ladder tray may hold 28 in². At 40% of its section it held 57.6 in², and at 15% it held 21.6 in² then as now.
  const trays = [{ tray_id: 'T', inside_width: 24, tray_depth: 6, tray_type: 'Ladder' }];
  const at = fillLimitPct => madeWithEarlierTrayLimit({ routeInputs: earlier }, { trays, designBasis: { routingDefaults: { fillLimitPct } } });
  assert.deepEqual([at(40), at(15), madeWithEarlierTrayLimit({ routeInputs: earlier }, { trays: [] })], [true, false, false]);
});
