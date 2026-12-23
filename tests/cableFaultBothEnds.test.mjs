// The cable damage check of Equipment Evaluation at both ends of a drawn cable.
//
// The short-circuit result on a cable is a fault at its far end, limited by the cable's own impedance.
// A fault just inside the end it is fed from draws the current of the point it is wired to, so that is
// the current the first length of the cable has to survive (NEC 110.10).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as evaluation from '../analysis/equipmentEvaluation.mjs';
import { runShortCircuit } from '../analysis/shortCircuit.mjs';
import { place, placeBus, placeTransformer, placeUtility } from './helpers/oneLinePlacementFixture.mjs';

const { evaluateEquipment } = evaluation;
const options = { tccSettings: null };
const cable = (id, target, props = {}) => place('cable', id, {
  size_awg_kcmil: '#2 AWG', conductor_size: '#2 AWG', length: 200, length_ft: 200, material: 'copper', insulation_type: 'THWN', insulation_rating: 75, ...props
}, target ? [target] : []);
const transformer = target => placeTransformer('T', { kva: 1500, z: 5.75, xr: 6, primaryKV: 13.8, secondaryKV: 0.48 }, target);
const cleared = (seconds, extra = {}) => ({ clearingTime: seconds, calculationInputs: { clearingTimeSource: 'protective-device-total-clearing-curve', ...extra } });
const check = (components, arcFlash, id = 'C', shortCircuit = runShortCircuit(components, options)) => ({
  shortCircuit,
  result: evaluateEquipment(components, [], { shortCircuit, arcFlash }).find(entry => entry.id === id)
});

// 1500 kVA, 5.75% at 480 V: about 31 kA at the bus and 7.8 kA after 200 ft of #2.
const feeder = (props = {}) => [
  placeUtility('U', 13.8, 500, ['T']), transformer('B'), placeBus('B', 0.48, ['CB']),
  place('lv_cb', 'CB', {}, ['C']), cable('C', 'B2', props), placeBus('B2', 0.48)
];

describe('cable damage check at both ends', () => {
  it('uses the current at the end the cable is fed from', () => {
    const { shortCircuit, result } = check(feeder(), { CB: cleared(0.05), C: cleared(0.05) });
    const near = Math.max(shortCircuit.B.threePhaseKA, shortCircuit.B.lineToGroundKA, shortCircuit.B.doubleLineGroundKA);
    assert.ok(near > 31 && shortCircuit.C.threePhaseKA < 8, `${near} ${shortCircuit.C.threePhaseKA}`);
    assert.equal(result.faultKA, near);
    // THWN 75 to 150 °C, k = 104.5: about 31800 x sqrt(0.05) / 104.5 = 68 mm² against the 33.6 mm² of #2.
    // The far end alone needs 7800 x sqrt(0.05) / 104.5 = 17 mm², which used to pass the cable.
    assert.ok(Math.abs(result.checks.thermal.minMm2 - near * 1000 * Math.sqrt(0.05) / 104.5) < 0.2, String(result.checks.thermal.minMm2));
    assert.equal(result.status, 'fail');
    assert.match(result.checks.thermal.note, /wired to .+; the far end sees 7\.\d+ kA/);
  });

  it('pairs each end with its own clearing time and reports the worse', () => {
    // 250 kcmil is 126.7 mm². Near end 0.02 s: about 43 mm². Far end 2 s: 1.41 x I / 104.5, much more.
    const { shortCircuit, result } = check(feeder({ size_awg_kcmil: '250 kcmil', conductor_size: '250 kcmil' }), { CB: cleared(0.02), C: cleared(2) });
    assert.equal(result.clearingTimeS, 2);
    assert.ok(result.faultKA < shortCircuit.B.threePhaseKA);
    assert.equal(result.status, 'fail');
  });

  it('is incomplete when the far end has no usable time, even if the fed end passes', () => {
    const assumed = cleared(2, { clearingTimeSource: 'maximum-arc-duration-assumption' });
    const { result } = check(feeder({ size_awg_kcmil: '500 kcmil', conductor_size: '500 kcmil' }), { CB: cleared(0.02), C: assumed });
    assert.equal(result.status, 'incomplete');
    assert.match(result.checks.thermal.note, /Arc flash assumed 2 s/);
  });

  it('uses the far-end time where the fed end has none, and a time entered on the cable for both', () => {
    assert.equal(check(feeder(), { C: cleared(0.05) }).result.clearingTimeS, 0.05);
    // A time typed on the bus is for an arc at the bus: its relay may not see the cable.
    const wired = [placeUtility('U', 0.48, 20, ['B']), placeBus('B', 0.48, ['C']), cable('C', 'B2'), placeBus('B2', 0.48)];
    const { result } = check(wired, { B: cleared(0.01, { clearingTimeSource: 'equipment-explicit' }), C: cleared(0.3) });
    assert.equal(result.clearingTimeS, 0.3);
    assert.equal(check(feeder({ clearing_time: 0.4 }), { CB: cleared(0.05) }).result.clearingTimeS, 0.4);
  });

  it('takes the winding the cable is on', () => {
    // Secondary cable: the 480 V winding. Primary cable: fed by the utility at 13.8 kV, and the 31 kA of the
    // transformer's 480 V side is not its current.
    const secondary = check([placeUtility('U', 13.8, 500, ['T']), transformer('C'), cable('C', 'B2'), placeBus('B2', 0.48)], { C: cleared(0.1) });
    assert.ok(secondary.result.faultKA > 31, String(secondary.result.faultKA));
    const primary = check([placeUtility('U', 13.8, 500, ['C']), cable('C', 'T'), transformer('B2'), placeBus('B2', 0.48)], { C: cleared(0.1) });
    assert.equal(primary.result.faultKA, primary.shortCircuit.U.threePhaseKA);
    assert.ok(primary.result.faultKA < 24);
  });

  it('follows an off-page link to the bus on the other sheet', () => {
    const link = (subtype, id, target) => place(subtype, id, { link_id: 'L1' }, target ? [target] : []);
    const components = [
      placeUtility('U', 0.48, 20, ['B']), placeBus('B', 0.48, ['OUT']), link('link_source', 'OUT'),
      link('link_target', 'IN', 'C'), cable('C', 'B2'), placeBus('B2', 0.48)
    ].map(component => (component.type === 'sheet_link' ? { ...component, link_id: 'L1' } : component));
    const { shortCircuit, result } = check(components, { C: cleared(0.1) });
    assert.ok(shortCircuit.B.threePhaseKA > shortCircuit.C.threePhaseKA);
    assert.equal(result.faultKA, shortCircuit.B.threePhaseKA);
  });

  it('does not pass a cable whose fed end has no result', () => {
    const components = [{ id: 'B', type: 'bus', connections: [{ target: 'C' }] }, { id: 'C', type: 'cable', props: { size_awg_kcmil: '500 kcmil', insulation_type: 'XLPE' }, connections: [] }];
    const { result } = check(components, { C: cleared(0.1) }, 'C', { C: { threePhaseKA: 5 } });
    assert.equal(result.status, 'incomplete');
    assert.match(result.checks.thermal.note, /No fault current at B/);
  });
});

describe('parallel sets', () => {
  // Two sets of 4/0, 107.2 mm² each. The far end sees more than 20 kA.
  const sets = (parallel_count, near, far, props = {}) => check(
    feeder({ size_awg_kcmil: '4/0 AWG', conductor_size: '4/0 AWG', length: 50, length_ft: 50, parallel_count, ...props }), { CB: cleared(near), C: cleared(far) }
  );

  it('share the current of a fault at the far end', () => {
    // Slow at the far end, so that end decides.
    const { shortCircuit, result } = sets(2, 0.02, 0.6);
    const thermal = result.checks.thermal;
    const far = Math.max(shortCircuit.C.threePhaseKA, shortCircuit.C.lineToGroundKA, shortCircuit.C.doubleLineGroundKA);
    assert.equal(thermal.sharedBy, 2);
    assert.ok(Math.abs(thermal.minMm2 - far * 1000 / 2 * Math.sqrt(0.6) / 104.5) < 0.2, `${thermal.minMm2} ${far}`);
    assert.equal(result.status, 'pass');
    assert.match(thermal.note, /beyond the cable, so its 2 sets share the current/);
    // The same cable as a single set.
    assert.equal(sets(1, 0.02, 0.6).result.status, 'fail');
  });

  it('do not share a fault inside one set, at the end they are fed from', () => {
    const { shortCircuit, result } = sets(2, 0.2, 0.2);
    const thermal = result.checks.thermal;
    assert.equal(thermal.sharedBy, undefined);
    assert.ok(thermal.faultKA >= shortCircuit.B.threePhaseKA - 0.01);
    assert.ok(Math.abs(thermal.minMm2 - thermal.faultKA * 1000 * Math.sqrt(0.2) / 104.5) < 0.2);
    assert.equal(result.status, 'fail');
    assert.match(thermal.note, /inside one of the 2 sets, which carries the whole current/);
  });

  it('are still checked one by one where the drawing shows no larger current at the fed end', () => {
    const components = [{ id: 'C', type: 'cable', props: { size_awg_kcmil: '4/0 AWG', insulation_type: 'THWN', parallel_count: 2 }, connections: [] }];
    const { result } = check(components, { C: cleared(0.2) }, 'C', { C: { threePhaseKA: 30 } });
    assert.equal(result.status, 'fail');
    assert.match(result.checks.thermal.note, /inside one of the 2 sets/);
  });

  it('works for a Cable Schedule row', () => {
    const drawn = [placeUtility('U', 13.8, 500, ['T']), transformer('B'), placeBus('B', 0.48, ['CB']), place('lv_cb', 'CB', {}, ['B2']), placeBus('B2', 0.48)];
    const row = { tag: 'C-1', from_tag: 'B', to_tag: 'B2', conductor_size: '4/0 AWG', insulation_type: 'THWN', parallel_count: 2, clearing_time: 0.1 };
    const shortCircuit = { ...runShortCircuit(drawn, options), B2: { threePhaseKA: 20 } };
    const { checks } = evaluateEquipment(drawn, [row], { shortCircuit, arcFlash: {} }).find(entry => entry.label === 'C-1');
    assert.match(checks.thermal.note, /inside one of the 2 sets/);
  });
});

describe('a device that clears within one cycle', () => {
  it('counts the current 1.3 times (Eaton Bussmann)', () => {
    const { checkCableThermalDuty } = evaluation;
    // 10 AWG copper THW, 40 kA, half a cycle: 1.3 x 40 000 x sqrt(1/120) / 104.5 = 45.4 mm² against 5.26.
    const half = checkCableThermalDuty(5.26, 104.5, 40, 1 / 120);
    assert.equal(half.asymmetryFactor, 1.3);
    assert.equal(half.minMm2, 45.4);
    assert.equal(half.faultKA, 40); // shown as the symmetrical current
    assert.equal(checkCableThermalDuty(5.26, 104.5, 40, 1 / 60).asymmetryFactor, 1.3);
    assert.equal(checkCableThermalDuty(5.26, 104.5, 40, 0.018).asymmetryFactor, undefined);
    assert.equal(checkCableThermalDuty(5.26, 104.5, 40, 0.018, { frequencyHz: 50 }).asymmetryFactor, 1.3);
  });

  it('fails a cable that the symmetrical current alone would pass', () => {
    // 31.8 kA for 0.015 s: 37.3 mm² without the factor, 48.5 with it. #1 AWG has 42.4 mm².
    const { result } = check(feeder({ size_awg_kcmil: '#1 AWG', conductor_size: '#1 AWG' }), { CB: cleared(0.015), C: cleared(0.015) });
    assert.equal(result.status, 'fail');
    assert.match(result.checks.thermal.note, /clears within one cycle, so the current counts 1\.3 times/);
  });
});
