/**
 * C14: one maximum arc duration for a slow device and for one that never trips.
 * C15: reclosers, contactors and switches, unknown voltage class, thermal-magnetic tolerance, and the
 *      line side of the main.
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
const { evaluateEquipment } = await import('../../analysis/equipmentEvaluation.mjs');
const { formatArcFlashClearingBasis } = await import('../../studies/arcFlashReadiness.mjs');
const close = (actual, expected, tol, label) => assert.ok(Math.abs(actual - expected) <= tol, `${label}: ${actual} vs ${expected}`);

const board = (id, extra = {}) => ({ id, type: 'bus', subtype: 'Bus', kV: 0.48, enclosure: 'Box', gap: 32, working_distance: 455, electrode_config: 'VCB',
  enclosure_height: 508, enclosure_width: 508, enclosure_depth: 508, connections: [], ...extra });
const link = (...targets) => targets.map(target => ({ target, sourcePort: 0, targetPort: 0 }));
// About 20 kA bolted at 480 V: arcing currents near 15 and 13 kA.
const source = target => ({ id: 'src', type: 'utility_source', voltage: 480, thevenin_mva: (Math.sqrt(3) * 0.48 * 20) / 1.1, connections: link(target) });
const draw = components => setOneLine({ activeSheet: 0, sheets: [{ name: 'S', components }] });
const radial = (tccId, bus = {}, cb = {}) => draw([source('cb'), { id: 'cb', type: 'breaker', subtype: 'breaker', tag: 'CB', voltage: 480, tccId, connections: link('bus'), ...cb }, board('bus', bus)]);
const lv = (id, extra) => ({ id, name: id, type: 'breaker', voltageClass: 'LV', subtype: 'molded_case_circuit_breaker', tolerance: { timeLower: 1, timeUpper: 1 }, ...extra });
setItem('tccSettings', { devices: [], settings: {} });

// ---- C14 ----
// The same bus with a breaker whose curve starts at 30 kA, and one that reaches the arc at 1000 s (2 kA)
// falling to 10 s at 20 kA. The second gave 496 cal/cm² against 77.8 for the one that never trips.
const never = lv('never-trips', { settings: { pickup: 30000, time: 0.5 }, curve: [{ current: 30000, time: 0.5 }, { current: 60000, time: 0.1 }] });
const slow = lv('slow', { settings: { pickup: 2000, time: 1 }, curve: [{ current: 2000, time: 1000 }, { current: 20000, time: 10 }] });
const quick = lv('quick', { settings: { pickup: 2000, time: 1 }, curve: [{ current: 2000, time: 100 }, { current: 10000, time: 0.5 }, { current: 60000, time: 0.5 }] });
const deviceCatalog = [never, slow, quick];
const energyOf = async (id, options = {}) => { radial(id); return (await runArcFlash({ deviceCatalog, ...options })).bus; };
const [neverRes, slowRes, quickRes] = [await energyOf('never-trips'), await energyOf('slow'), await energyOf('quick')];
assert.equal(neverRes.clearingTime, 2);
assert.equal(slowRes.clearingTime, 2);
assert.equal(slowRes.incidentEnergy, neverRes.incidentEnergy, 'slow and never-trips give the same energy');
assert.ok(quickRes.incidentEnergy < neverRes.incidentEnergy);
assert.equal(slowRes.calculationInputs.clearingTimeSource, 'maximum-arc-duration');
assert.ok(slowRes.notes.some(note => /takes 1\d\.\d s to clear.*2 s maximum arc duration.*IEEE 1584-2018/.test(note)), slowRes.notes.join(' | '));
assert.match(formatArcFlashClearingBasis(slowRes), /^2 s maximum arc duration \(device takes 1/);
// Straight log-log curve, t = 1000 (2000 / I)²: 17.7 s at 15 kA and 23 s at 13 kA.
const arcing = slowRes.calculationInputs.arcingCurrentKA * 1000;
close(slowRes.calculationInputs.deviceClearingTimeSeconds, 1000 * (2000 / arcing) ** 2, 0.05, 'the device time is kept');
// Energy is linear in time, so a 10 s maximum gives five times the 2 s energy, from the page setting or the option.
const tenSeconds = await energyOf('slow', { maxArcDurationS: 10 });
close(tenSeconds.incidentEnergy, slowRes.incidentEnergy * 5, 0.05, '10 s option');
setItem('studySettings', { arcFlash: { maxArcDurationS: 10 } });
assert.equal((await energyOf('never-trips')).incidentEnergy, tenSeconds.incidentEnergy, '10 s project setting, device that never trips');
setItem('studySettings', { arcFlash: { maxArcDurationS: '' } });
assert.equal((await energyOf('slow')).clearingTime, 2, 'a blank setting is the 2 s default');
setItem('studySettings', {});
// A time typed on the equipment is not cut.
radial('slow', { clearing_time: 5 });
assert.equal((await runArcFlash({ deviceCatalog })).bus.clearingTime, 5);
// Equipment Evaluation needs how long the current flows, not how long a person stays.
const evaluated = evaluateEquipment([{ id: 'bus', type: 'switchboard', props: { withstand_1s_ka: 25 } }], [], { shortCircuit: { bus: { threePhaseKA: 20 } }, arcFlash: { bus: slowRes } })[0];
close(evaluated.clearingTimeS, slowRes.calculationInputs.deviceClearingTimeSeconds, 1e-9, 'withstand uses the device time');
assert.equal(evaluated.checks.withstand.status, 'fail');

// ---- C15: an instantaneous setting is not a clearing time ----
const inst = (type, extra = {}) => ({ id: `inst-${type}`, name: type, type, settings: { pickup: 400, time: 1, instantaneous: 4000 }, tolerance: { timeLower: 1, timeUpper: 1 },
  curve: [{ current: 400, time: 100 }, { current: 4000, time: 0.5 }, { current: 60000, time: 0.5 }], ...extra });
const cleared = async (device, cb = {}) => { radial(device.id, {}, { type: device.type, ...cb }); return (await runArcFlash({ deviceCatalog: [device] })).bus; };
for (const type of ['contactor', 'switch', 'recloser']) {
  const result = await cleared(inst(type));
  // 480 V: 1 cycle to trip + 3 cycles to open = 0.0667 s. It was 0.01 s.
  close(result.clearingTime, 4 / 60, 0.0005, type);
  assert.equal(result.calculationInputs.clearingTimeComponents.breakerOpeningSource, 'ieee-1584-2002-table-1-default');
}
close((await cleared(inst('recloser', { id: 'recorded', openingTime: { breakerOpeningCycles: 2 } }))).clearingTime, 3 / 60, 0.0005, 'recorded opening time');

// A breaker record with no voltage class or construction, on a drawing with no voltage: 1 + 5 cycles.
draw([
  { id: 'cb', type: 'breaker', subtype: 'breaker', tccId: 'inst-breaker', connections: [] , enclosure: 'Box', gap: 32, working_distance: 455, electrode_config: 'VCB',
    enclosure_height: 508, enclosure_width: 508, enclosure_depth: 508, z1: { r: 0, x: 0.05 }, z2: { r: 0, x: 0.05 }, z0: { r: 0, x: 0.05 },
    sources: [{ z1: { r: 0, x: 0.02 }, z2: { r: 0, x: 0.02 }, z0: { r: 0, x: 0.02 } }] }
]);
const unknown = (await runArcFlash({ deviceCatalog: [inst('breaker')] })).cb;
close(unknown.clearingTime, 6 / 60, 0.0005, 'unknown voltage');
// The same record at 480 V is a molded case breaker: 1.5 cycles.
close((await cleared(inst('breaker'))).clearingTime, 1.5 / 60, 0.0005, 'known voltage');

// ---- C15: thermal-magnetic tolerance ----
// Arcing currents are near 15 and 13 kA. With an 11 kA pickup, the lower one is 13 to 19% above it: inside the ±25% of
// a thermal-magnetic trip (time-delay curve, 0.5 s) and outside the 10% of an electronic one.
const band = extra => lv('band', { settings: { pickup: 400, time: 1, instantaneous: 11000, ...extra }, curve: [{ current: 400, time: 100 }, { current: 4000, time: 0.5 }, { current: 60000, time: 0.5 }] });
const thermalMagnetic = await cleared(band({}));
assert.equal(thermalMagnetic.calculationInputs.clearingCurveStatus, 'instantaneous-tolerance-band');
close(thermalMagnetic.clearingTime, 0.5, 0.0005, 'thermal-magnetic trip');
assert.ok(thermalMagnetic.notes.some(note => /\+25% tolerance/.test(note)));
close((await cleared(band({}), { trip_unit: 'LSIG' })).clearingTime, 1.5 / 60, 0.0005, 'electronic trip');
close((await cleared(band({ instantaneousTolerance: 0.05 }))).clearingTime, 1.5 / 60, 0.0005, 'recorded tolerance');

// ---- C15: line side of the main ----
const main = lv('main', { settings: { pickup: 800, time: 0.05 }, curve: [{ current: 800, time: 0.05 }, { current: 60000, time: 0.05 }] });
const feeder = lv('feeder', { settings: { pickup: 1600, time: 0.4 }, curve: [{ current: 1600, time: 0.4 }, { current: 60000, time: 0.4 }] });
const lineUp = (side, above = true) => draw([
  source(above ? 'F' : 'M'),
  ...(above ? [{ id: 'F', type: 'breaker', subtype: 'breaker', tag: 'F-1', voltage: 480, tccId: 'feeder', connections: link('M') }] : []),
  { id: 'M', type: 'breaker', subtype: 'breaker', tag: 'MAIN', voltage: 480, tccId: 'main', connections: link('bus') },
  board('bus', side ? { arc_flash_side: side } : {})
]);
const run = async () => (await runArcFlash({ deviceCatalog: [main, feeder] })).bus;
lineUp('');
const loadSide = await run();
close(loadSide.clearingTime, 0.05, 1e-9, 'load side: the main clears');
lineUp('Line side of main');
const lineSide = await run();
close(lineSide.clearingTime, 0.4, 1e-9, 'line side: the feeder above clears');
close(lineSide.incidentEnergy, loadSide.incidentEnergy * 8, 0.1, 'eight times the time, eight times the energy');
assert.equal(lineSide.calculationInputs.mainDeviceSide, 'line');
assert.ok(lineSide.notes.some(note => /MAIN is not counted/.test(note)), lineSide.notes.join(' | '));
assert.match(lineSide.upstreamDevice, /feeder/);
lineUp('Line side of main', false);
const noneAbove = await run();
assert.equal(noneAbove.clearingTime, 2, 'nothing above the main: the maximum arc duration, not 0.2 s');
assert.equal(noneAbove.calculationStatus, 'incomplete');
console.log('arc flash duration and clearing tests passed');
