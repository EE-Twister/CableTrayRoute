/**
 * Where several sources feed an arc, each protective device carries only its own share of the arcing
 * current and is timed on that share. The arc lasts until the last one clears, on the current that is
 * left after each one opens.
 */
import assert from 'node:assert/strict';

const store = {};
global.localStorage = {
  getItem: key => (key in store ? store[key] : null),
  setItem: (key, value) => { store[key] = value; },
  removeItem: key => { delete store[key]; }
};

const { setOneLine, setItem } = await import('../../dataStore.mjs');
const { runArcFlash } = await import('../../analysis/arcFlash.mjs');
const { runShortCircuit } = await import('../../analysis/shortCircuit.mjs');
const { arcingCurrents, incidentEnergy } = await import('../../analysis/ieee1584.mjs');

const close = (actual, expected, tol, label) => assert.ok(Math.abs(actual - expected) <= tol, `${label}: ${actual} vs ${expected}`);
const to = (target, sourcePort = 0) => ({ target, sourcePort, targetPort: 0 });
setItem('tccSettings', { devices: [], settings: {}, componentOverrides: {} });

// Electronic-trip power breaker: short time 0.3 s (+20% curve tolerance = 0.36 s), instantaneous 16 kA
// (certain only above 17.6 kA) at 0.05 s, which is 3 cycles.
const lvpcb = { id: 'LVPCB', type: 'breaker', subtype: 'power', name: 'LVPCB 2000', voltageClass: 'LV', interruptRating: 65,
  settings: { longTimePickup: 2000, longTimeDelay: 10, shortTimePickup: 8000, shortTimeDelay: 0.3, instantaneous: 16000, instantaneousDelay: 0.05 },
  curve: [{ current: 2000, time: 1000 }, { current: 4000, time: 100 }, { current: 8000, time: 20 }, { current: 100000, time: 2 }] };
const catalog = [lvpcb];

const utility = (id, target, mva = 500, kv = 13.8) => ({ id, type: 'utility_source', voltage: kv * 1000, thevenin_mva: mva, connections: [].concat(target).map(item => (typeof item === 'string' ? to(item) : item)) });
const transformer = (id, target, kva = 1500) => ({ id, type: 'transformer', subtype: 'two_winding', percent_z: 5.75, xr_ratio: 6, kva, volts_primary: 13800, volts_secondary: 480, connections: [to(target, 1)] });
const main = (id, target, extra = {}) => ({ id, type: 'breaker', subtype: 'lv_cb', tccId: 'LVPCB', voltage: 480, connections: [].concat(target).map(item => to(item)), ...extra });
const board = (id = 'SWGR', targets = []) => ({ id, type: 'bus', subtype: 'Bus', kV: 0.48, baseKV: 0.48, voltage: 480, gap: 32, working_distance: 610, enclosure: 'box', electrode_config: 'VCB',
  enclosure_height: 508, enclosure_width: 508, enclosure_depth: 508, connections: targets.map(target => to(target)) });

async function study(components, devices = catalog) {
  setOneLine({ activeSheet: 0, sheets: [{ name: 'S', components }] });
  return runArcFlash({ deviceCatalog: devices });
}
const box = { height_mm: 508, width_mm: 508, depth_mm: 508 };
/** IEEE 1584 energy for a list of [bolted kA, seconds] steps; the worse of the full and reduced cases. */
function modelEnergy(...steps) {
  const total = which => steps.reduce((sum, [Ibf, seconds]) => {
    const params = { EC: 'VCB', Voc_kV: 0.48, Ibf_kA: Ibf, G_mm: 32, D_mm: 610 };
    return sum + incidentEnergy(params, arcingCurrents({ ...params, ...box }), which, seconds).E_cal;
  }, 0);
  return Math.max(total('full'), total('reduced'));
}
// Every bolted current here is at the voltage before the fault: 29.8 kA is the 31.3 kA of Short Circuit without its 1.05.
const share = (result, device) => result.calculationInputs.clearingBySource?.find(item => item.device === device);

// ---- One source ----
const single = (await study([utility('U', 'T1'), transformer('T1', 'M1'), main('M1', 'SWGR'), board()])).SWGR;
close(single.calculationInputs.boltedFaultCurrentKA, 29.82, 0.02, 'one transformer bolted');
close(single.clearingTime, 0.05, 1e-9, 'one main carries all 21 kA and trips instantaneously');
close(single.incidentEnergy, 1.76, 0.005, 'one main energy');
assert.equal(single.upstreamDevice, 'LVPCB 2000');
assert.equal(single.calculationInputs.clearingBySource, undefined);
assert.ok(!single.notes.some(note => /split/.test(note)), single.notes.join(' | '));

// ---- Double-ended board, one utility, both mains closed ----
// 56.8 kA bolted, 32.6 kA arcing. Two equal transformers: 16.3 kA through each main, under the 17.6 kA
// where the instantaneous is certain, so each clears on short time at 0.36 s, not 0.05 s.
const doubleEnded = (extra1 = {}, extra2 = {}, kva2 = 1500) => [
  utility('U', ['T1', 'T2']), transformer('T1', 'M1'), transformer('T2', 'M2', kva2), main('M1', 'SWGR', extra1), main('M2', 'SWGR', extra2), board()];
const both = await study(doubleEnded());
const two = both.SWGR;
close(two.calculationInputs.boltedFaultCurrentKA, 56.84, 0.02, 'two transformers bolted');
close(two.calculationInputs.arcingCurrentKA, 32.59, 0.02, 'total arcing current');
close(share(two, 'M1').arcingCurrentKA, 16.29, 0.01, 'M1 share');
close(share(two, 'M2').arcingCurrentKA, 16.29, 0.01, 'M2 share');
close(two.clearingTime, 0.36, 0.0005, 'short-time clearing');
close(two.incidentEnergy, 20.35, 0.05, 'energy (2.9 when timed on the total)');
close(two.incidentEnergy, modelEnergy([56.84, 0.36]), 0.01, 'both open together, so the full arcing current throughout');
assert.equal(two.upstreamDevice, 'M1 + M2');
assert.ok(two.notes.some(note => /split.*M1 16\.29 kA \(50%, 0\.360 s\); M2 16\.29 kA \(50%, 0\.360 s\)/.test(note)), two.notes.join(' | '));
assert.ok(two.notes.some(note => /until the last of these clears/.test(note)), two.notes.join(' | '));
// The fault at a main's own load terminals is the same point as the board.
close(both.M1.clearingTime, 0.36, 0.0005, 'main breaker row');

// The drawing direction must not matter: M2 drawn from the board as well as from its transformer.
const mirrored = (await study([utility('U', ['T1', 'T2']), transformer('T1', 'M1'), transformer('T2', 'M2'), main('M1', 'SWGR'), main('M2', []), board('SWGR', ['M2'])])).SWGR;
close(share(mirrored, 'M2').sharePct, 50, 0.1, 'M2 share when drawn from the board');
close(mirrored.clearingTime, 0.36, 0.0005, 'time when drawn from the board');

// ---- Unequal shares and settings ----
// 1500 and 1000 kVA at the same %Z and X/R split 60/40: 1/Z is proportional to kVA.
const uneven = (await study(doubleEnded({}, {}, 1000))).SWGR;
close(share(uneven, 'M1').sharePct, 60, 0.1, '1500 kVA share');
close(share(uneven, 'M2').sharePct, 40, 0.1, '1000 kVA share');
// M1 set to trip at 4 kA instantaneous (0.05 s); M2 stays on short time (0.36 s). M2 keeps feeding the
// arc after M1 opens. Its own transformer then gives the single-ended 29.83 kA bolted, more than the
// 28.42 kA that was its half of 56.84 kA, so the energy is E(56.84 kA, 0.05 s) + E(29.83 kA, 0.31 s).
const staggered = (await study(doubleEnded({ tccOverrides: { instantaneous: 4000 } }))).SWGR;
close(share(staggered, 'M1').clearingTimeSeconds, 0.05, 1e-9, 'M1 fast');
close(share(staggered, 'M2').clearingTimeSeconds, 0.36, 0.0005, 'M2 slow');
close(staggered.clearingTime, 0.36, 0.0005, 'last to clear sets the duration');
assert.deepEqual(staggered.calculationInputs.arcStages.map(stage => [stage.startSeconds, stage.endSeconds, stage.boltedFaultCurrentKA]), [[0, 0.05, 56.84], [0.05, 0.36, 29.83]]);
close(staggered.incidentEnergy, modelEnergy([56.84, 0.05], [29.83, 0.31]), 0.02, 'energy added up over the two steps');
assert.ok(staggered.incidentEnergy > modelEnergy([56.84, 0.05], [28.42, 0.31]), 'not understated by freezing M2 at its first share');
assert.ok(staggered.incidentEnergy < two.incidentEnergy, 'less than both mains held to 0.36 s');
assert.ok(staggered.notes.some(note => /energy adds up the arcing current left after each one opens: 32\.59 kA to 0\.050 s, then 21\.35 kA to 0\.360 s/.test(note)), staggered.notes.join(' | '));
// The boundary is where the two steps together give 1.2 cal/cm².
const atBoundary = [[56.84, 0.05], [29.83, 0.31]].reduce((sum, [Ibf, seconds]) => {
  const params = { EC: 'VCB', Voc_kV: 0.48, Ibf_kA: Ibf, G_mm: 32, D_mm: staggered.boundary };
  return sum + incidentEnergy(params, arcingCurrents({ ...params, ...box }), 'full', seconds).E_cal;
}, 0);
close(atBoundary, 1.2, 0.002, 'energy at the arc-flash boundary');

// ---- Open devices carry nothing ----
const open = (await study(doubleEnded({}, { props: { state: 'open' }, state: 'open' }))).SWGR;
close(open.clearingTime, 0.05, 1e-9, 'M2 open: M1 carries everything');
close(open.incidentEnergy, single.incidentEnergy, 0.005, 'same as a single-ended board');
assert.equal(open.upstreamDevice, 'LVPCB 2000');

// ---- Two services, tie closed ----
const tied = (await study([utility('UA', 'T1'), utility('UB', 'T2'), transformer('T1', 'M1'), transformer('T2', 'M2'),
  main('M1', 'A'), main('M2', 'B'), board('A', ['TIE']), main('TIE', 'B'), board('B')]));
// At A: M1 carries its own half, and the tie carries what comes from M2.
assert.deepEqual(tied.A.calculationInputs.clearingBySource.map(item => item.device).sort(), ['M1', 'TIE']);
close(share(tied.A, 'M1').sharePct, 50, 0.1, 'M1 half');
close(share(tied.A, 'TIE').sharePct, 50, 0.1, 'tie half');
close(tied.A.clearingTime, 0.36, 0.0005, 'tied board');

// The same tie with both of its wires drawn to it.
const tieInward = (await study([utility('UA', 'T1'), utility('UB', 'T2'), transformer('T1', 'M1'), transformer('T2', 'M2'),
  main('M1', 'A'), main('M2', 'B'), board('A', ['TIE']), main('TIE', []), board('B', ['TIE'])]));
for (const id of ['A', 'B']) close(tieInward[id].clearingTime, 0.36, 0.0005, `tie drawn inward, board ${id}`);
close(share(tieInward.B, 'TIE').sharePct, 50, 0.1, 'tie half at B');

// ---- A feeder still carries everything downstream of a double-ended board ----
const feeder = await study([...doubleEnded().slice(0, 5), board('SWGR', ['F1']), main('F1', 'MCC'), board('MCC')]);
close(feeder.MCC.clearingTime, 0.05, 1e-9, 'feeder breaker sees the whole arcing current');
assert.equal(feeder.MCC.calculationInputs.clearingBySource, undefined);
close(feeder.SWGR.clearingTime, 0.36, 0.0005, 'the board above it is unchanged by a dead feeder');

// ---- Motors ----
// Motor current reaches the arc without passing the main, and its feeder breaker is not a source.
const withMotor = await study([utility('U', 'T1'), transformer('T1', 'M1'), main('M1', 'SWGR'), board('SWGR', ['F1']), main('F1', 'MTR'),
  { id: 'MTR', type: 'motor_load', subtype: 'motor_load', voltage: 480, hp: 1000, efficiency: 95, pf: 0.9, props: { hp: 1000 }, connections: [] }]);
const motor = withMotor.SWGR;
assert.deepEqual(motor.calculationInputs.clearingBySource.map(item => item.device), ['M1']);
const m1 = share(motor, 'M1');
// The transformer path alone gives 29.83 kA, so the main carries 29.83 kA out of the total.
close(m1.sharePct, 100 * 29.83 / motor.calculationInputs.boltedFaultCurrentKA, 0.6, 'main share with motors');
close(m1.sharePct + motor.calculationInputs.motorSharePct, 100, 0.2, 'shares add up');
assert.ok(motor.notes.some(note => /Running motors supply/.test(note)), motor.notes.join(' | '));

// ---- Inverters ----
// An inverter gives about its rated current, below its own breaker's pickup, so that breaker does not
// clear it: 2 s at the inverter's current alone once the main has opened at 0.05 s.
const inverter = kva => ({ id: 'PV', type: 'pv_inverter', subtype: 'pv_inverter', voltage: 480, kva, props: { kva }, connections: [to('MPV')] });
const solar = kva => [utility('U', 'T1'), transformer('T1', 'M1'), main('M1', 'SWGR'), inverter(kva), main('MPV', 'SWGR'), board()];
// 1000 kVA: 1.1 x 1000 / (sqrt3 x 0.48) = 1323 A.
const pv = (await study(solar(1000))).SWGR;
close(pv.calculationInputs.arcStages[1].boltedFaultCurrentKA, 1.32, 0.01, 'inverter current alone');
close(pv.clearingTime, 2, 1e-9, 'inverter breaker does not trip');
close(pv.incidentEnergy, modelEnergy([pv.calculationInputs.boltedFaultCurrentKA, 0.05], [1.323, 1.95]), 0.05, 'inverter energy');
assert.equal(pv.calculationStatus, 'incomplete');
// 100 kVA: 0.13 kA is below the 0.5 kA range of the model on its own, so the main sets the duration.
const smallPv = (await study(solar(100))).SWGR;
close(smallPv.clearingTime, 0.05, 1e-9, 'small inverter');
assert.ok(smallPv.notes.some(note => /only 0\.13 kA \(bolted\) is left, from MPV/.test(note)), smallPv.notes.join(' | '));
assert.ok(!smallPv.notes.some(note => /maximum arc duration/.test(note)), smallPv.notes.join(' | '));

// ---- A second source with no linked device ----
const unlinked = (await study(doubleEnded({ tccOverrides: { instantaneous: 4000 } }, { tccId: '' }))).SWGR;
assert.equal(unlinked.calculationStatus, 'incomplete');
close(unlinked.clearingTime, 0.2, 1e-9, 'the unlinked path is timed at the 0.2 s screening time');
close(unlinked.incidentEnergy, modelEnergy([56.84, 0.05], [29.83, 0.15]), 0.02, 'unlinked path energy');
assert.ok(unlinked.requiredInputs.some(text => /every source path/.test(text)), unlinked.requiredInputs.join(' | '));
assert.ok(unlinked.notes.some(note => /no linked device/.test(note)), unlinked.notes.join(' | '));

// ---- The short-circuit results themselves are untouched ----
const plain = runShortCircuit({ oneLine: { activeSheet: 0, sheets: [{ name: 'S', components: doubleEnded() }] }, deviceCatalog: catalog });
assert.equal(plain.SWGR.faultCurrentSplit, undefined);
const asked = runShortCircuit({ oneLine: { activeSheet: 0, sheets: [{ name: 'S', components: doubleEnded() }] }, deviceCatalog: catalog, splitCurrentAt: comp => Boolean(comp.tccId) });
assert.equal(asked.SWGR.threePhaseKA, plain.SWGR.threePhaseKA);
close(asked.SWGR.faultCurrentSplit.paths.reduce((sum, path) => sum + path.share, 0), 1, 1e-4, 'shares add to one');

console.log('arc flash current split tests passed');
