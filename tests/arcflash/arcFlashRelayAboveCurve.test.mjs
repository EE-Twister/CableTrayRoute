/**
 * An arcing current above 20 times a formula relay's pickup is past the end of the drawn curve.
 * The relay still trips, no slower than at 20 times pickup, so that time is held. It used to fall
 * back to the 0.2 s screening time, about a sixth of the real energy.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';

const store = {};
global.localStorage = {
  getItem: key => (key in store ? store[key] : null),
  setItem: (key, value) => { store[key] = value; },
  removeItem: key => { delete store[key]; }
};

const { setOneLine, setItem } = await import('../../dataStore.mjs');
const { runArcFlash } = await import('../../analysis/arcFlash.mjs');
const { arcingCurrents, incidentEnergy } = await import('../../analysis/ieee1584.mjs');
const { scaleCurve } = await import('../../analysis/tccUtils.js');
const { evaluateOperatingTime, checkCoordination } = await import('../../analysis/tccAutoCoord.mjs');
const { summarizeArcFlashResults, formatArcFlashClearingBasis } = await import('../../studies/arcFlashReadiness.mjs');
const catalog = JSON.parse(fs.readFileSync(new URL('../../data/protectiveDevices.json', import.meta.url), 'utf8'));

const close = (actual, expected, tol, label) => assert.ok(Math.abs(actual - expected) <= tol, `${label}: ${actual} vs ${expected}`);
const box = { height_mm: 1143, width_mm: 762, depth_mm: 762 };

// 13.8 kV switchgear, about 22.7 kA bolted and 21 kA arcing.
async function study(device, tccOverrides) {
  setItem('tccSettings', { devices: [], settings: {}, componentOverrides: {} });
  setOneLine({ activeSheet: 0, sheets: [{ name: 'MV', components: [
    { id: 'src', type: 'utility_source', voltage: 13800, thevenin_mva: 500, connections: [{ target: 'cb', sourcePort: 0, targetPort: 0 }] },
    { id: 'cb', type: 'breaker', subtype: 'breaker', tccId: device.id, voltage: 13800, tccOverrides, connections: [{ target: 'swgr', sourcePort: 0, targetPort: 0 }] },
    { id: 'swgr', type: 'bus', subtype: 'Bus', kV: 13.8, enclosure: 'Box', gap: 152, working_distance: 914, electrode_config: 'VCB',
      enclosure_height: box.height_mm, enclosure_width: box.width_mm, enclosure_depth: box.depth_mm }
  ] }] });
  return runArcFlash({ deviceCatalog: [device] });
}

function modelEnergy(result, seconds) {
  const params = { EC: 'VCB', Voc_kV: 13.8, Ibf_kA: result.calculationInputs.boltedFaultCurrentKA, G_mm: 152, D_mm: 914 };
  const ac = arcingCurrents({ ...params, ...box });
  return Math.max(incidentEnergy(params, ac, 'full', seconds).E_cal, incidentEnergy(params, ac, 'reduced', seconds).E_cal);
}

const iecNi = catalog.find(device => device.id === 'iec_ni_relay');
const ieeeVi = catalog.find(device => device.id === 'ieee_vi_relay');

// IEC NI, TMS 0.5, pickup 400 A: 21 kA is 53 times pickup. At 20 times,
// t = 0.5 x 0.14 / (20^0.02 - 1) = 1.1337 s; +5% class tolerance = 1.1904 s; + 5 cycles of breaker
// opening (0.0833 s) = 1.2737 s.
const ni = (await study(iecNi, { tms: 0.5, pickup: 400 })).swgr;
assert.ok(ni.calculationInputs.arcingCurrentKA > 20 && ni.calculationInputs.arcingCurrentKA < 22, `arcing ${ni.calculationInputs.arcingCurrentKA} kA`);
close(ni.clearingTime, 1.2737, 0.001, 'NI clearing time above 20 times pickup');
close(ni.incidentEnergy, modelEnergy(ni, 1.2737), 0.05, 'NI energy');
assert.ok(ni.incidentEnergy > 30, `NI energy ${ni.incidentEnergy} (was 5.1 at 0.2 s)`);
assert.equal(ni.calculationInputs.clearingTimeSource, 'protective-device-total-clearing-curve');
assert.ok(ni.notes.some(note => /above the end of the relay curve \(8000\.0 A, 20 times pickup\)/.test(note)), ni.notes.join(' | '));
assert.ok(!ni.notes.some(note => /0\.2 s/.test(note)), ni.notes.join(' | '));

// IEEE VI, TD 2, pickup 400 A: 2 x (19.61 / (20^2 - 1) + 0.491) = 1.0803 s; x 1.05 + 0.0833 = 1.2176 s.
const vi = (await study(ieeeVi, { td: 2, pickup: 400 })).swgr;
close(vi.clearingTime, 1.2176, 0.001, 'IEEE VI clearing time above 20 times pickup');

// Continuity: just below 20 times pickup (pickup 1100 A, M about 19.2) the curve itself gives nearly the same time.
const inside = (await study(iecNi, { tms: 0.5, pickup: 1100 })).swgr;
assert.equal(inside.calculationInputs.clearingCurveStatus, 'interpolated');
assert.ok(inside.clearingTime >= ni.clearingTime && inside.clearingTime < ni.clearingTime + 0.03, `continuous at 20x: ${inside.clearingTime} vs ${ni.clearingTime}`);

// A tabulated curve that ends early is still a screening result, but never quicker than its last point.
const tabulated = { id: 'tab_relay', type: 'relay', voltageClass: 'MV', name: 'Tabulated relay', settings: { pickup: 400, time: 1 },
  tolerance: { timeLower: 1, timeUpper: 1 }, curve: [{ current: 400, time: 60 }, { current: 4000, time: 1.5 }] };
const tab = await study(tabulated, {});
close(tab.swgr.clearingTime, 1.5 + 5 / 60, 0.001, 'tabulated relay past its last point');
assert.equal(tab.swgr.calculationStatus, 'incomplete');
assert.equal(tab.swgr.calculationInputs.clearingTimeSource, 'end-of-curve-assumption');
assert.equal(summarizeArcFlashResults({ swgr: tab.swgr }).assumedClearingTime, 1);
assert.match(formatArcFlashClearingBasis(tab.swgr), /Screening assumption/);
const fast = { ...tabulated, id: 'tab_fast', curve: [{ current: 400, time: 6 }, { current: 4000, time: 0.05 }] };
const fastRes = (await study(fast, {})).swgr;
assert.equal(fastRes.clearingTime, 0.2, 'the 0.2 s screening time stays the floor');
assert.equal(fastRes.calculationInputs.clearingTimeSource, 'default-assumption');

// Coordination keeps its own rule above 20 times pickup: a held time would overstate the upstream
// relay's delay, so the pair is unevaluated and never reported as coordinated.
const upstream = scaleCurve(iecNi, { tms: 0.5, pickup: 400 });
const downstream = scaleCurve(iecNi, { tms: 0.1, pickup: 200 });
assert.equal(evaluateOperatingTime(upstream.minCurve, 21000, { boundary: 'lower' }).status, 'above-domain');
const above = checkCoordination(upstream, downstream, [21000], 0.3);
assert.equal(above.coordinated, false);
assert.equal(above.unevaluated.length, 1);
// Below 20 times pickup both studies read the same relay time (nominal 0.5 x 0.14 / (10^0.02 - 1) = 1.4852 s).
close(evaluateOperatingTime(upstream.curve, 4000, { boundary: 'upper' }).time, 1.4852, 0.001, 'NI at 10 times pickup');

console.log('arc flash relay above-curve tests passed');
