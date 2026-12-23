/**
 * An arc on the 480 V side is cleared by a device on the 13.8 kV side at the arc current
 * referred through the transformer (x 0.48/13.8), not at the 480 V arcing current itself.
 * Also: the model voltage falls back to the component's own voltage before the 0.48 kV default.
 * Also: total clearing time = relay operate time + breaker opening time, the instantaneous
 * pickup tolerance band, and the 2 s arc duration when the arc is below the device curve.
 */
import assert from 'node:assert';

const store = {};
global.localStorage = {
  getItem: key => (key in store ? store[key] : null),
  setItem: (key, value) => { store[key] = value; },
  removeItem: key => { delete store[key]; }
};

const { setOneLine, setItem } = await import('../../dataStore.mjs');
const { runArcFlash, currentAtDeviceKA } = await import('../../analysis/arcFlash.mjs');
const { arcingCurrents, incidentEnergy } = await import('../../analysis/ieee1584.mjs');

assert.ok(Math.abs(currentAtDeviceKA(15, 0.48, 13.8) - 15 * 0.48 / 13.8) < 1e-12);
assert.strictEqual(currentAtDeviceKA(15, undefined, 13.8), 15, 'unknown voltage leaves the current unchanged');
assert.strictEqual(currentAtDeviceKA(15, 0.48, 0.48), 15);

setItem('tccSettings', { devices: ['abb_tmax_160'], settings: { abb_tmax_160: { pickup: 160, delay: 0.2, instantaneous: 800 } } });
const busProps = { id: 'bus', type: 'bus', subtype: 'Bus', kV: 0.48, enclosure: 'Box', gap: 32, working_distance: 455, electrode_config: 'VCB',
  enclosure_height: 508, enclosure_width: 508, enclosure_depth: 508 };
const withPrimaryDevice = {
  activeSheet: 0,
  sheets: [{ name: 'S', components: [
    { id: 'src', type: 'utility_source', voltage: 13800, thevenin_mva: 500, connections: [{ target: 'cb', sourcePort: 0, targetPort: 0 }] },
    { id: 'cb', type: 'breaker', subtype: 'breaker', tccId: 'abb_tmax_160', voltage: 13800, connections: [{ target: 'xf', sourcePort: 0, targetPort: 0 }] },
    { id: 'xf', type: 'transformer', subtype: 'two_winding', percent_secondary: 5.75, kva_secondary: 1500, volts_primary: 13800, volts_secondary: 480, connections: [{ target: 'bus', sourcePort: 1, targetPort: 0 }] },
    busProps,
  ] }],
};
setOneLine(withPrimaryDevice);
const res = await runArcFlash();
const af = res.bus;
// 480 V arcing current is >10 kA; through the 13.8 kV device it is < 0.5 kA, below the 800 A
// instantaneous setting, so the device must clear on its time-delay curve, not instantaneously.
assert.ok(af.calculationInputs.arcingCurrentKA > 5, `arcing ${af.calculationInputs.arcingCurrentKA}`);
assert.notStrictEqual(af.calculationInputs.clearingTimeSource, 'protective-device-instantaneous-setting');
assert.ok(af.clearingTime > 0.05, `clearing time ${af.clearingTime}`);

// Model voltage falls back to the component voltage (4160 V equipment with no kV property)
setOneLine({ activeSheet: 0, sheets: [{ name: 'S2', components: [
  { id: 'mv', type: 'bus', subtype: 'Bus', voltage: 4160, enclosure: 'Box', gap: 104, working_distance: 914, electrode_config: 'VCB',
    z1: { r: 0, x: 0.3 }, z2: { r: 0, x: 0.3 }, z0: { r: 0, x: 0.3 },
    sources: [{ z1: { r: 0, x: 0.3 }, z2: { r: 0, x: 0.3 }, z0: { r: 0, x: 0.3 } }], clearing_time: 0.1 },
] }] });
const mv = (await runArcFlash()).mv;
assert.ok(Math.abs(mv.calculationInputs.voltageKVUsed - 4.16) < 1e-6, `model voltage ${mv.calculationInputs.voltageKVUsed}`);
assert.ok(!(mv.notes || []).some(n => /defaulted to 0\.48 kV/.test(n)));

// ---- Total clearing time: relay operate time + breaker opening time ----
const close = (actual, expected, tol, label) => assert.ok(Math.abs(actual - expected) <= tol, `${label}: ${actual} vs ${expected}`);
// Worst case of the full and reduced arcing currents at clearing time T, from the IEEE 1584 model directly.
const expectedEnergy = (params, box, T) => {
  const ac = arcingCurrents({ ...params, ...box });
  return Math.max(incidentEnergy(params, ac, 'full', T).E_cal, incidentEnergy(params, ac, 'reduced', T).E_cal);
};
const mvBox = { height_mm: 1143, width_mm: 762, depth_mm: 762 };
// 13.8 kV switchgear, about 20 kA bolted (at the voltage before the fault, without the c = 1.1 of the short-circuit study), 914 mm.
const mvLine = (tccId, cbExtra = {}) => ({ activeSheet: 0, sheets: [{ name: 'MV', components: [
  { id: 'src', type: 'utility_source', voltage: 13800, thevenin_mva: Math.sqrt(3) * 13.8 * 20, connections: [{ target: 'cb', sourcePort: 0, targetPort: 0 }] },
  { id: 'cb', type: 'breaker', subtype: 'breaker', tccId, voltage: 13800, connections: [{ target: 'swgr', sourcePort: 0, targetPort: 0 }], ...cbExtra },
  { id: 'swgr', type: 'bus', subtype: 'Bus', kV: 13.8, enclosure: 'Box', gap: 152, working_distance: 914, electrode_config: 'VCB',
    enclosure_height: mvBox.height_mm, enclosure_width: mvBox.width_mm, enclosure_depth: mvBox.depth_mm },
] }] });
const mvParams = Ibf => ({ EC: 'VCB', Voc_kV: 13.8, Ibf_kA: Ibf, G_mm: 152, D_mm: 914 });
const relayCurve = [{ current: 600, time: 100 }, { current: 6000, time: 1 }, { current: 60000, time: 0.5 }];
setItem('tccSettings', { devices: [], settings: {} });

// Relay with a recorded breaker opening time (3 cycles) and output-contact time (8 ms).
const relayWithOpening = { id: 'test_relay_opening', type: 'relay', voltageClass: 'MV', name: 'Test relay with opening time',
  settings: { pickup: 600, time: 1, instantaneous: 2000 }, curve: relayCurve,
  openingTime: { breakerOpeningCycles: 3, relayOutputPickupSecondsMax: 0.008, basis: 'test' } };
setOneLine(mvLine(relayWithOpening.id));
const relayRes = (await runArcFlash({ deviceCatalog: [relayWithOpening] })).swgr;
close(relayRes.calculationInputs.boltedFaultCurrentKA, 20, 0.05, 'MV bolted fault kA');
// 1 cycle relay instantaneous (> the 10 ms setting) + 8 ms output + 3 cycles = 0.0747 s.
close(relayRes.clearingTime, 1 / 60 + 0.008 + 3 / 60, 0.0005, 'relay + recorded opening time');
assert.strictEqual(relayRes.calculationInputs.clearingTimeSource, 'protective-device-instantaneous-setting');
assert.strictEqual(relayRes.calculationInputs.clearingTimeComponents.rule, 'relay-operate-plus-breaker-opening');
assert.strictEqual(relayRes.calculationInputs.clearingTimeComponents.breakerOpeningSource, 'device-opening-time');
close(relayRes.incidentEnergy, 1.67, 0.02, 'relay + recorded opening energy');
close(relayRes.incidentEnergy, expectedEnergy(mvParams(relayRes.calculationInputs.boltedFaultCurrentKA), mvBox, relayRes.clearingTime), 0.02, 'relay energy vs model');

// A component opening_time overrides the library record.
setOneLine(mvLine(relayWithOpening.id, { opening_time: 0.05 }));
const overrideRes = (await runArcFlash({ deviceCatalog: [relayWithOpening] })).swgr;
close(overrideRes.clearingTime, 1 / 60 + 0.008 + 0.05, 0.0005, 'component opening_time override');

// No openingTime: IEEE 1584-2002 Table 1 default of 5 cycles for a 1-35 kV breaker.
// The old 10 ms instantaneous result was 0.22 cal/cm²; 0.1 s gives about 2.2 cal/cm².
const relayNoOpening = { ...relayWithOpening, id: 'test_relay_default_opening', openingTime: null };
setOneLine(mvLine(relayNoOpening.id));
const defaultRes = (await runArcFlash({ deviceCatalog: [relayNoOpening] })).swgr;
close(defaultRes.clearingTime, 1 / 60 + 5 / 60, 0.0005, 'relay + default 5-cycle opening');
assert.strictEqual(defaultRes.calculationInputs.clearingTimeComponents.breakerOpeningSource, 'ieee-1584-2002-table-1-default');
close(defaultRes.incidentEnergy, 2.24, 0.03, 'relay + default opening energy');
close(defaultRes.incidentEnergy, expectedEnergy(mvParams(defaultRes.calculationInputs.boltedFaultCurrentKA), mvBox, defaultRes.clearingTime), 0.02, 'default energy vs model');
// At 50 Hz the same cycles take longer: 1/50 + 5/50 = 0.12 s.
const res50 = (await runArcFlash({ deviceCatalog: [relayNoOpening], frequencyHz: 50 })).swgr;
close(res50.clearingTime, 0.12, 0.0005, '50 Hz cycles');

// The relay time-delay curve is operate time only, so the breaker opening is added there too.
const relayCurveOnly = { ...relayNoOpening, id: 'test_relay_curve_region', settings: { pickup: 600, time: 1, instantaneous: 0 } };
setOneLine(mvLine(relayCurveOnly.id));
const curveRes = (await runArcFlash({ deviceCatalog: [relayCurveOnly] })).swgr;
assert.strictEqual(curveRes.calculationInputs.clearingTimeSource, 'protective-device-total-clearing-curve');
const curveParts = curveRes.calculationInputs.clearingTimeComponents;
close(curveParts.breakerOpeningSeconds, 5 / 60, 1e-9, 'curve-region opening time');
close(curveRes.clearingTime, curveParts.tripSeconds + 5 / 60, 0.0005, 'curve region = relay curve + opening');

// ---- Instantaneous pickup tolerance ----
// Both arcing currents (about 18.6 and 18.4 kA) are 2-4% above an 18 kA nominal pickup,
// inside the default +10% tolerance, so the device may not trip instantaneously: the
// flat 0.3 s time-delay curve applies, plus 5 cycles for this relay-operated MV breaker.
const mvBreaker = { id: 'test_mv_breaker_band', type: 'breaker', voltageClass: 'MV', name: 'Test MV breaker',
  settings: { pickup: 1200, time: 0.3, instantaneous: 18000 }, tolerance: { timeLower: 1, timeUpper: 1 },
  curve: [{ current: 1200, time: 100 }, { current: 6000, time: 0.3 }, { current: 60000, time: 0.3 }] };
setOneLine(mvLine(mvBreaker.id));
const bandRes = (await runArcFlash({ deviceCatalog: [mvBreaker] })).swgr;
assert.ok(bandRes.calculationInputs.arcingCurrentKA * 1000 >= 18000 && bandRes.calculationInputs.arcingCurrentKA * 1000 < 18000 * 1.1,
  `arcing ${bandRes.calculationInputs.arcingCurrentKA} kA is in the tolerance band`);
assert.strictEqual(bandRes.calculationInputs.clearingCurveStatus, 'instantaneous-tolerance-band');
close(bandRes.clearingTime, 0.3 + 5 / 60, 0.0005, 'tolerance band uses time-delay curve');
assert.ok(bandRes.notes.some(note => /within the \+10% tolerance of the 18000\.0 A instantaneous pickup/.test(note)), bandRes.notes.join(' | '));
close(bandRes.incidentEnergy, expectedEnergy(mvParams(bandRes.calculationInputs.boltedFaultCurrentKA), mvBox, bandRes.clearingTime), 0.05, 'band energy vs model');
// With a recorded 0% tolerance the same currents are instantaneous: 1 cycle + 5 cycles.
setOneLine(mvLine(mvBreaker.id, { tccOverrides: { instantaneousTolerance: 0 } }));
const zeroTolRes = (await runArcFlash({ deviceCatalog: [mvBreaker] })).swgr;
assert.strictEqual(zeroTolRes.calculationInputs.clearingCurveStatus, 'instantaneous');
close(zeroTolRes.clearingTime, 6 / 60, 0.0005, 'zero tolerance is instantaneous');

// ---- Arcing current below the device curve ----
// The curve starts at 30 kA; a 480 V arc of about 13-15 kA may never be cleared, so the
// energy uses the 2 s maximum arc duration and the result stays incomplete.
const lvBox = { height_mm: 508, width_mm: 508, depth_mm: 508 };
const highPickup = { id: 'test_lv_high_pickup', type: 'breaker', voltageClass: 'LV', subtype: 'molded_case_circuit_breaker', name: 'Test high-pickup breaker',
  settings: { pickup: 30000, time: 0.5 }, curve: [{ current: 30000, time: 0.5 }, { current: 60000, time: 0.1 }] };
setOneLine({ activeSheet: 0, sheets: [{ name: 'LV', components: [
  { id: 'lvbus', kV: 0.48, z1: { r: 0, x: 0.05 }, z2: { r: 0, x: 0.05 }, z0: { r: 0, x: 0.05 },
    sources: [{ z1: { r: 0, x: 0.02 }, z2: { r: 0, x: 0.02 }, z0: { r: 0, x: 0.02 } }],
    enclosure: 'Box', gap: 32, working_distance: 455, electrode_config: 'VCB', tccId: highPickup.id,
    enclosure_height: 508, enclosure_width: 508, enclosure_depth: 508 },
] }] });
const belowRes = (await runArcFlash({ deviceCatalog: [highPickup] })).lvbus;
assert.strictEqual(belowRes.clearingTime, 2);
assert.strictEqual(belowRes.calculationInputs.clearingTimeSource, 'maximum-arc-duration-assumption');
assert.strictEqual(belowRes.calculationInputs.clearingCurveStatus, 'below-domain');
assert.strictEqual(belowRes.calculationStatus, 'incomplete');
assert.ok(belowRes.notes.some(note => /may not clear this arc; incident energy uses the 2 s maximum arc duration/.test(note)), belowRes.notes.join(' | '));
const lvParams = { EC: 'VCB', Voc_kV: 0.48, Ibf_kA: belowRes.calculationInputs.boltedFaultCurrentKA, G_mm: 32, D_mm: 455 };
close(belowRes.incidentEnergy, expectedEnergy(lvParams, lvBox, 2), 0.5, 'below-pickup energy at 2 s');
assert.ok(belowRes.incidentEnergy > 70, `below-pickup energy ${belowRes.incidentEnergy}`);

console.log('arc flash primary-device and voltage fallback tests passed');
