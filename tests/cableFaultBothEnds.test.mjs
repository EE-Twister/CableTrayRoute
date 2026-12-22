// The cable damage check of Equipment Evaluation at both ends of a drawn cable.
//
// The short-circuit result on a cable is a fault at its far end, limited by the cable's own impedance.
// A fault just inside the end it is fed from draws the current of the point it is wired to, so that is
// the current the first length of the cable has to survive (NEC 110.10).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { evaluateEquipment } from '../analysis/equipmentEvaluation.mjs';
import { runShortCircuit } from '../analysis/shortCircuit.mjs';
import { place, placeBus, placeTransformer, placeUtility } from './helpers/oneLinePlacementFixture.mjs';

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

// 1500 kVA, 5.75% at 480 V: about 31 kA at the bus and 6.7 kA after 200 ft of #2.
const feeder = (props = {}) => [
  placeUtility('U', 13.8, 500, ['T']), transformer('B'), placeBus('B', 0.48, ['CB']),
  place('lv_cb', 'CB', {}, ['C']), cable('C', 'B2', props), placeBus('B2', 0.48)
];

describe('cable damage check at both ends', () => {
  it('uses the current at the end the cable is fed from', () => {
    const { shortCircuit, result } = check(feeder(), { CB: cleared(0.05), C: cleared(0.05) });
    const near = Math.max(shortCircuit.B.threePhaseKA, shortCircuit.B.lineToGroundKA, shortCircuit.B.doubleLineGroundKA);
    assert.ok(near > 31 && shortCircuit.C.threePhaseKA < 7, `${near} ${shortCircuit.C.threePhaseKA}`);
    assert.equal(result.faultKA, near);
    // THWN 75 to 150 °C, k = 104.5: about 31800 x sqrt(0.05) / 104.5 = 68 mm² against the 33.6 mm² of #2.
    // The far end alone needs 6700 x sqrt(0.05) / 104.5 = 14 mm², which used to pass the cable.
    assert.ok(Math.abs(result.checks.thermal.minMm2 - near * 1000 * Math.sqrt(0.05) / 104.5) < 0.2, String(result.checks.thermal.minMm2));
    assert.equal(result.status, 'fail');
    assert.match(result.checks.thermal.note, /wired to .+; the far end sees 6\.\d+ kA/);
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
