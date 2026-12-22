/**
 * Which raceways a cable lies in, and how large a tray is, read once for every page. After Optimal Route the
 * structural checks saw empty trays (2.40 lb/ft brace force instead of 13.56), Tray Fill kept the old width of a
 * tray, and Field View, the report and the submittal showed blanks for sizes that were in the schedule.
 */
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { cableRacewayPlaces } from '../analysis/racewayAssignments.mjs';
import { cablesAssignedToTray, evaluateProjectTrayFill, trayInsideWidthIn, trayUsableDepthIn } from '../analysis/trayFill.mjs';
import { buildConduitCableMap } from '../analysis/conduitFill.mjs';
import { powerCablesTogether } from '../analysis/cableGroupCount.mjs';
import { trayCableLoad } from '../analysis/supportSpan.mjs';
import { cableFacts, conduitFacts, trayFacts } from '../analysis/scheduleFacts.mjs';
import { mergeCanonicalCableRoutes } from '../src/routing/canonicalCableRouteMerge.mjs';
import { openCoreSample } from './helpers/coreSampleProject.mjs';

const store = await openCoreSample();
const TRAY = 'TR-PWR-101';
/** The sample as an auto-routed project has it: no raceway typed on any cable, and the routes saved on them. */
function autoRouted() {
  const routes = new Map(store.getItem('latestRouteResults').batchResults.map(row => [row.cable, row.route_segments]));
  const blank = store.getCables().map(({ raceway_ids: _ids, route_preference: _preference, ...cable }) => cable);
  return mergeCanonicalCableRoutes(blank, blank.map(cable => ({ id: cable.id, tag: cable.tag, route_segments: routes.get(cable.tag) || [] })));
}

it('finds the cables that Optimal Route put in a tray', () => {
  const typed = cablesAssignedToTray({ tray_id: TRAY }, store.getCables());
  const routed = cablesAssignedToTray({ tray_id: TRAY }, autoRouted());
  assert.equal(typed.length, 5);
  assert.deepEqual(routed.map(cable => cable.tag), typed.map(cable => cable.tag));
  // 5.6 + 1.9 + 2.4 + 3.0 + 2.6 = 15.5 lb/ft. It was 0 for the routed project.
  assert.equal(Number(trayCableLoad(routed).loadPerFt.toFixed(3)), 15.5);
  const fill = cables => evaluateProjectTrayFill(store.getTrays(), cables).find(row => row.tray.tray_id === TRAY).result.utilizationPercent;
  assert.equal(fill(autoRouted()), fill(store.getCables()));
  assert.equal(buildConduitCableMap([{ conduit_id: 'CND-PMP-101' }], autoRouted()).get('CND-PMP-101').length, 1, 'conduits too');
  const feeder = autoRouted().find(cable => cable.tag === 'CBL-SWBD-MCC-101');
  assert.equal(powerCablesTogether(feeder, autoRouted()).count, 5, 'and the group that a rating is worked out for');
});

it('keeps the schedule in charge where a route contradicts it', () => {
  const segments = ids => ids.map(id => ({ type: 'tray', tray_id: id }));
  assert.deepEqual(cableRacewayPlaces({ raceway_ids: ['A'], route_segments: segments(['A', 'B', 'Field Route']) }),
    { ids: ['A', 'B'], assigned: ['A'], routed: ['A', 'B'], source: 'Cable Schedule', conflict: false });
  // Moved from A to C after it was routed: the old route no longer counts.
  assert.deepEqual(cableRacewayPlaces({ raceway_ids: ['C'], route_segments: segments(['A', 'B']) }),
    { ids: ['C'], assigned: ['C'], routed: ['A', 'B'], source: 'Cable Schedule', conflict: true });
  assert.deepEqual(cableRacewayPlaces({ route_segments: [{ type: 'field', tray_id: 'Field Route' }] }).ids, []);
  assert.equal(cableRacewayPlaces({ route_segments: segments(['A']) }).source, 'Optimal Route');
});

it('reads the width and depth that the Raceway Schedule edits, and older names only where it is blank', () => {
  // The sample holds the width twice. After 24 in became 12 in, Tray Fill still opened at 24 in.
  const edited = { width: 24, height: 6, inside_width: '12', tray_depth: '4' };
  assert.deepEqual([trayInsideWidthIn(edited), trayUsableDepthIn(edited)], [12, 4]);
  assert.deepEqual([trayInsideWidthIn({ inside_width: '', width: 18 }), trayUsableDepthIn({ tray_depth: '', height: 6 })], [18, 6]);
  assert.equal(trayInsideWidthIn({}), null);
});

it('gives a deliverable what a row made on the schedule page holds', () => {
  const tray = {
    tray_id: 'T-1', inside_width: '24', tray_depth: '4', tray_type: 'Ladder (50 % fill)', material: 'Aluminum',
    start_x: '0', start_y: '0', start_z: '12', end_x: '30', end_y: '40', end_z: '12',
  };
  assert.deepEqual(trayFacts(tray), {
    id: 'T-1', type: 'Ladder (50 % fill)', widthIn: 24, depthIn: 4, size: '24 × 4', material: 'Aluminum',
    // 30 ft by 40 ft is 50 ft.
    from: '(0, 0, 12)', to: '(30, 40, 12)', lengthFt: 50,
  });
  assert.equal(conduitFacts({ conduit_id: 'C-1', type: 'EMT', trade_size: '2' }).size, '2');
  assert.deepEqual(trayFacts({ tray_id: 'T-2' }).widthIn, null, 'blank, not a guess');
  const cable = cableFacts({ tag: 'P-1', from_tag: 'A', to_tag: 'B', raceway_ids: ['T-1', 'T-2'], conductor_size: '#4 AWG', conductors: 3, length: '95', cable_od: '0.75' });
  assert.deepEqual([cable.raceways, cable.lengthFt, cable.diameterIn, cable.from], [['T-1', 'T-2'], 95, 0.75, 'A']);
});

it('plans a pull with the diameter, weight and conductor material that the schedule shows', async () => {
  const { buildCablePullPlan } = await import('../analysis/cablePullPlan.mjs');
  const route = [{ type: 'tray', start: [0, 0, 0], end: [100, 0, 0], length: 100 }, { type: 'tray', start: [100, 0, 0], end: [100, 50, 0], length: 50 }];
  const tension = cable => buildCablePullPlan(route, cable, { defaultBendRadiusFt: 3 }).maxTension;
  const base = { tag: 'C-1', cable_od: '1.5', diameter: '', weight_lb_ft: 2, max_tension: 5000, max_sidewall_pressure: 500, conductor_size: '500 kcmil' };
  assert.ok(tension(base) > 0);
  assert.equal(tension(base), tension({ ...base, cable_od: undefined, weight_lb_ft: undefined, diameter: 1.5, weight: 2 }), 'under the older names it is the same pull');
  assert.ok(tension({ ...base, conductor_material: 'Aluminum' }) < tension(base), 'aluminum is less stiff, and was planned as copper');
});
