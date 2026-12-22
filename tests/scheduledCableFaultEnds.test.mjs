// The cable damage check of Equipment Evaluation for Cable Schedule rows.
//
// A row has no short-circuit result of its own. It used to be given the highest fault current in the
// project and the clearing time at that place. The time of another device says nothing about how long
// this cable carries its fault, so each row is now found on the One-Line first.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { evaluateEquipment } from '../analysis/equipmentEvaluation.mjs';
import { runShortCircuit } from '../analysis/shortCircuit.mjs';
import { place, placeBus, placeTransformer, placeUtility } from './helpers/oneLinePlacementFixture.mjs';

const cleared = (seconds, extra = {}) => ({ clearingTime: seconds, calculationInputs: { clearingTimeSource: 'protective-device-total-clearing-curve', ...extra } });
const kA = value => ({ threePhaseKA: value });
const row = (extra = {}) => ({ id: 'row-1', tag: 'C-1', from_tag: 'MCC-1', to_tag: 'M-1', conductor_size: '#2 AWG', conductor_material: 'Copper', insulation_type: 'THWN', insulation_rating: 75, ...extra });
const breaker = (id, target, extra = {}) => ({ id, type: 'breaker', label: id, tccId: 'curve', connections: target ? [{ target }] : [], ...extra });
const bus = (id, targets = [], extra = {}) => ({ id, type: 'bus', label: id, connections: targets.map(target => ({ target })), ...extra });
const load = (id, extra = {}) => ({ id, type: 'motor_load', label: id, connections: [], ...extra });
const evaluate = (components, cables, shortCircuit, arcFlash) => evaluateEquipment(components, cables, { shortCircuit, arcFlash }).filter(entry => cables.some(cable => cable.id === entry.id));

describe('cable damage check for Cable Schedule rows', () => {
  // SWGR has the most current and the fastest device. The cable leaves MCC-1 through CB-1 to M-1.
  const plant = [bus('SWGR', ['CB-M']), breaker('CB-M', 'MCC-1'), bus('MCC-1', ['CB-1']), breaker('CB-1', 'M-1'), load('M-1')];
  const faults = { SWGR: kA(30), 'CB-M': kA(30), 'MCC-1': kA(15), 'CB-1': kA(15), 'M-1': kA(4) };
  const times = { SWGR: cleared(0.01), 'CB-M': cleared(0.02), 'MCC-1': cleared(0.02), 'CB-1': cleared(0.5), 'M-1': cleared(0.6) };

  it("uses the time of the cable's own breaker, not of the place with the most current", () => {
    const [result] = evaluate(plant, [row()], faults, times);
    // THWN 75 to 150 °C, k = 104.5: 15000 x sqrt(0.5) / 104.5 = 101.5 mm² against the 33.6 mm² of #2.
    // With SWGR's 30 kA for 0.01 s it needed 28.7 mm² and passed.
    assert.equal(result.faultKA, 15);
    assert.equal(result.clearingTimeS, 0.5);
    assert.equal(result.checks.thermal.minMm2, 101.5);
    assert.equal(result.status, 'fail');
    assert.match(result.checks.thermal.note, /Fault at CB-1, where the cable is fed/);
  });

  it('checks the far end with its own time as well', () => {
    // 4 kA for 9 s: 4000 x 3 / 104.5 = 114.8 mm², more than the fed end's 15 kA for 0.02 s (20.3 mm²).
    const [result] = evaluate(plant, [row()], faults, { ...times, 'CB-1': cleared(0.02), 'M-1': cleared(9) });
    assert.equal(result.faultKA, 4);
    assert.ok(Math.abs(result.checks.thermal.minMm2 - 114.8) < 0.2, String(result.checks.thermal.minMm2));
    assert.equal(result.status, 'fail');
    const [assumed] = evaluate(plant, [row()], faults, { ...times, 'CB-1': cleared(0.02), 'M-1': cleared(2, { clearingTimeSource: 'maximum-arc-duration-assumption' }) });
    assert.equal(assumed.status, 'incomplete');
  });

  it("does not take the time of the far end's own breaker for the cable's", () => {
    const panel = [bus('MCC-1', ['CB-1']), breaker('CB-1', 'M-1'), breaker('M-1', 'P'), bus('P')];
    const [result] = evaluate(panel, [row()], { ...faults, P: kA(4) }, { 'CB-1': cleared(0.02), 'M-1': cleared(0.01), P: cleared(0.01) });
    assert.equal(result.status, 'pass');
    assert.equal(result.clearingTimeS, 0.02);
    assert.match(result.checks.thermal.note, /The far end was not checked: Arc Flash has no time for the cable's own device at M-1/);
  });

  it('follows the wire that names the cable, whatever its tags say', () => {
    const wired = [bus('MCC-1', ['CB-1']), { ...breaker('CB-1'), connections: [{ target: 'M-1', cable: { tag: 'C-1' } }] }, load('M-1')];
    const [result] = evaluate(wired, [row({ from_tag: 'somewhere', to_tag: '' })], faults, times);
    assert.deepEqual([result.faultKA, result.clearingTimeS], [15, 0.5]);
  });

  it('gives a drawn cable and its row the same answer', () => {
    const cable = place('cable', 'C-1', { size_awg_kcmil: '#2 AWG', conductor_size: '#2 AWG', length: 200, length_ft: 200, material: 'copper', insulation_type: 'THWN', insulation_rating: 75 }, ['B2']);
    const components = [
      placeUtility('U', 13.8, 500, ['T']), placeTransformer('T', { kva: 1500, z: 5.75, xr: 6, primaryKV: 13.8, secondaryKV: 0.48 }, 'B'),
      placeBus('B', 0.48, ['CB']), place('lv_cb', 'CB', {}, ['C-1']), cable, placeBus('B2', 0.48)
    ];
    const cables = [row({ from_tag: 'B', to_tag: 'B2', length: 200, raceway_material: 'PVC' })];
    const shortCircuit = runShortCircuit(components, { cables, tccSettings: null });
    const results = evaluateEquipment(components, cables, { shortCircuit, arcFlash: { CB: cleared(0.05), 'C-1': cleared(0.05) } }).filter(entry => entry.type === 'cable');
    assert.equal(results.length, 2);
    assert.ok(results[0].faultKA > 31);
    assert.equal(results[1].faultKA, results[0].faultKA);
    assert.equal(results[1].checks.thermal.minMm2, results[0].checks.thermal.minMm2);
  });

  it('takes the primary of a transformer for a cable that ends there and the secondary for one that starts there', () => {
    const components = [bus('SWGR', ['T']), { id: 'T', type: 'transformer', label: 'T', connections: [{ target: 'LP', sourcePort: 1 }] }, bus('LP')];
    const windings = [{ side: 'primary', port: 0, threePhaseKA: 12 }, { side: 'secondary', port: 1, threePhaseKA: 25 }];
    const shortCircuit = { SWGR: kA(13), T: { ...kA(25), reportedSide: 'secondary', windings }, LP: kA(20) };
    const arcFlash = { SWGR: cleared(0.1), T: { ...cleared(0.2), transformerSide: 'primary' }, LP: cleared(0.3) };
    const [primary, secondary] = evaluate(components, [row({ from_tag: 'SWGR', to_tag: 'T' }), row({ id: 'row-2', tag: 'C-2', from_tag: 'T', to_tag: 'LP' })], shortCircuit, arcFlash);
    // 12 kA for 0.2 s heats the cable more than 13 kA for 0.1 s; the 25 kA is on the other winding.
    assert.deepEqual([primary.faultKA, primary.clearingTimeS], [12, 0.2]);
    // The time at T is for its primary, so the 25 kA takes the time at LP, which is no shorter.
    assert.deepEqual([secondary.faultKA, secondary.clearingTimeS], [25, 0.3]);
  });

  it('says why a row cannot be checked instead of borrowing a result', () => {
    const note = cable => {
      const [result] = evaluate([...plant, load('X1', { label: 'TWIN' }), load('X2', { label: 'TWIN' })], [row(cable)], faults, times);
      assert.equal(result.status, 'incomplete');
      assert.equal(result.faultKA, null);
      return result.checks.thermal.note;
    };
    assert.match(note({ from_tag: 'MCC-9' }), /MCC-9 is not on the One-Line/);
    assert.match(note({ from_tag: 'TWIN' }), /TWIN is on the One-Line more than once/);
    assert.match(note({ from_tag: '' }), /no From tag/);
    const [noFar] = evaluate(plant, [row({ to_tag: 'elsewhere' })], faults, times);
    assert.deepEqual([noFar.faultKA, noFar.clearingTimeS], [15, 0.02]);
    assert.match(noFar.checks.thermal.note, /The far end was not checked: elsewhere is not on the One-Line/);
  });
});
