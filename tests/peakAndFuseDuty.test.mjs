/**
 * Peak (close and latch) and momentary ratings, and asymmetry of fuses above 1 kV.
 *
 * Hand values, with r = X/R:
 *   peak = I x sqrt(2) x (1 + e^(-pi/r));  total rms = I x sqrt(1 + 2 e^(-2 pi/r))
 *   r = 15: total rms 1.5215;  r = 25: 1.5984, so the power-fuse factor at 25 is 1.0505
 *   r = 30: peak 2.6878
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildEquipmentReport, evaluateEquipment } from '../analysis/equipmentEvaluation.mjs';
import { interruptingDuty, interruptingDutyClass } from '../analysis/interruptingDuty.mjs';
import { firstCycleDuty } from '../analysis/peakDuty.mjs';
import { extractEquipmentEvalRecs } from '../analysis/designCoach.mjs';
import { faultDutyState } from '../src/one-line/dataStateOverlayModel.mjs';

const near = (actual, expected, tolerance, label) => assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} vs ${expected}`);
const at = (kA, xr, extra = {}) => ({ threePhaseKA: kA, asymXR: xr, prefaultKV: 13.8, ...extra });
const mv = (type, extra = {}) => ({ id: 'D', type, tag: 'D', rated_voltage_kv: 15, connections: [], ...extra });
const checks = (component, result, { others = [], devices = [] } = {}) => evaluateEquipment([component, ...others], [], { shortCircuit: { D: result } }, devices)[0].checks;

describe('peak rating of a breaker above 1 kV', () => {
  const breaker = (rating, extra) => mv('breaker', { subtype: 'mv_cb', interrupting_rating_ka: rating, ...extra });

  it('is 2.6 times the interrupting rating when none is entered', () => {
    const pass = checks(breaker(25), at(24, 30)).peak;
    assert.equal(pass.status, 'pass');
    assert.equal(pass.ratingKA, 65);
    near(pass.faultKA, 64.51, 0.02, 'peak');
    assert.match(pass.note, /2\.6 times the 25 kA/);
    const fail = checks(breaker(25), at(24.5, 30));
    assert.equal(fail.peak.status, 'fail');
    assert.ok(fail.peak.marginKA < 0);
    assert.notEqual(fail.aic.status, 'fail', 'the symmetrical current is within the rating');
  });

  it('never fails a breaker the standard covers', () => {
    for (const xr of [5, 10, 17]) assert.equal(checks(breaker(25), at(25, xr)).peak.status, 'pass', `60 Hz, X/R ${xr}`);
    // The IEC peak at X/R 14.1 is 1.8127 x sqrt(2) x 25 = 64.1 kA against 2.5 x 25 = 62.5 kA.
    const utility = { id: 'U', type: 'utility_source', frequency_hz: 50 };
    const at50 = checks(breaker(25), at(25, 14.1, { asymKA: 64.08 }), { others: [utility] }).peak;
    assert.equal(at50.ratingKA, 62.5);
    assert.equal(at50.status, 'pass');
    assert.equal(checks(breaker(25), at(25, 15, { asymKA: 64.4 }), { others: [utility] }).peak.status, 'fail');
  });

  it('uses the lowest entered or linked rating instead', () => {
    assert.equal(checks(breaker(25, { peak_rating_ka: '50' }), at(24, 10)).peak.status, 'fail');
    const linked = { id: 'L', type: 'breaker', makingCapacityKApeak: 60 };
    const both = checks(breaker(25, { peak_rating_ka: 70, tccId: 'L' }), at(24, 10), { devices: [linked] }).peak;
    assert.equal(both.ratingKA, 60);
    assert.match(both.note, /70 and 60/);
  });

  it('takes the peak of the study, raised where a ground fault is larger', () => {
    near(firstCycleDuty(at(10, 10, { asymKA: 25 }), 'peak').dutyKA, 25, 1e-9, 'study peak');
    near(firstCycleDuty(at(10, 10, { asymKA: 25, lineToGroundKA: 12 }), 'peak').dutyKA, 30, 1e-9, 'line to ground');
  });

  it('is incomplete without a study, a rating, a voltage or a needed X/R', () => {
    assert.equal(checks(breaker(25), undefined).peak.status, 'incomplete');
    assert.equal(checks(breaker(null), at(10, 10)).peak.status, 'incomplete');
    assert.equal(checks(breaker(25, { rated_voltage_kv: null }), at(10, 10)).peak.status, 'incomplete');
    // Highest peak 2 x sqrt(2) x 24 = 67.9 kA; at 20 kA it is 56.6 kA, within 65 kA.
    const unknown = checks(breaker(25), at(24, null)).peak;
    assert.equal(unknown.status, 'incomplete');
    assert.match(unknown.note, /67\.88/);
    assert.equal(checks(breaker(25), at(20, null)).peak.status, 'pass');
  });
});

describe('peak and momentary ratings elsewhere', () => {
  it('adds a low-voltage breaker only when its peak rating is known', () => {
    const lv = { id: 'D', type: 'breaker', interrupt_rating_ka: 42, rated_voltage_kv: 0.48 };
    const result = at(40, 6, { prefaultKV: 0.48 });
    assert.equal(checks(lv, result).peak, undefined);
    // 40 x sqrt(2) x (1 + e^(-pi/6)) = 90.1 kA against 90 kA.
    const linked = checks({ ...lv, tccId: 'L' }, result, { devices: [{ id: 'L', type: 'breaker', makingCapacityKApeak: 90 }] });
    assert.equal(linked.peak.status, 'fail');
  });

  it('compares a momentary rating with the total rms current', () => {
    const lbs = mv('switch', { subtype: 'load_break_switch', momentary_rating_ka: 40 });
    const pass = checks(lbs, at(25, 15)).momentary;
    assert.equal(pass.status, 'pass');
    near(pass.faultKA, 38.04, 0.01, 'total rms');
    assert.equal(checks(lbs, at(27, 15)).momentary.status, 'fail');
    assert.equal(checks(lbs, at(25, 15)).peak, undefined);
  });

  it('checks a switchboard and an MCC with a peak rating', () => {
    assert.equal(checks(mv('switchboard', { interrupting_ka: 25, peak_rating_ka: 65 }), at(25, 40)).peak.status, 'fail');
    assert.equal(checks(mv('switchboard', { interrupting_ka: 25 }), at(25, 40)).peak, undefined);
    assert.equal(checks(mv('mcc', { sccr_ka: 50, peak_rating_ka: 130 }), at(40, 15)).peak.status, 'pass');
  });

  it('is in the report and the design coach', () => {
    const component = mv('breaker', { interrupting_rating_ka: 25 });
    const studies = { shortCircuit: { D: at(24.5, 30) } };
    const row = buildEquipmentReport(evaluateEquipment([component], [], studies)).find(item => item[3] === 'peak');
    assert.equal(row[4], 'fail');
    assert.match(row[8], /Fault peak 65\.85 kA exceeds peak rating 65 kA/);
    const [advice] = extractEquipmentEvalRecs([component], [], studies).filter(item => item.id === 'equip:D:peak');
    assert.match(advice.title, /Peak \(close and latch\) failure/);
    assert.match(advice.detail, /65\.85 kA exceeds peak/);
    const missing = buildEquipmentReport(evaluateEquipment([component], [], {})).find(item => item[3] === 'peak');
    assert.match(missing[8], /Short-circuit study not run/);
  });
});

describe('fuses above 1 kV', () => {
  const fuse = (extra = {}) => mv('fuse', { subtype: 'class_rk1', interrupting_rating_ka: 14, ...extra });
  const power = extra => fuse({ fuse_type: 'Power fuse above 1 kV', ...extra });

  it('knows a power fuse from other types', () => {
    const device = extra => ({ type: 'fuse', voltageClass: 'MV', ...extra });
    assert.equal(interruptingDutyClass(power(), null, 13.8), 'mv-power-fuse');
    assert.equal(interruptingDutyClass(fuse(), null, 13.8), 'mv-fuse');
    assert.equal(interruptingDutyClass(fuse(), device({ subtype: 'power_fuse_expulsion' }), 13.8), 'mv-power-fuse');
    assert.equal(interruptingDutyClass(fuse(), device({}), 13.8), 'mv-power-fuse');
    for (const subtype of ['fuse_cutout', 'distribution_fuse_link_expulsion', 'cef_current_limiting_transformer_fuse_link']) {
      assert.equal(interruptingDutyClass(power(), device({ subtype }), 13.8), 'mv-fuse', `${subtype} wins over the drawing`);
    }
    assert.equal(interruptingDutyClass(power(), null, 0.48), 'lv-fuse');
  });

  it('multiplies the current of a power fuse above X/R 15', () => {
    const over = checks(power(), at(13.5, 25)).aic;
    assert.equal(over.status, 'fail');
    near(over.xrFactor, 1.0505, 0.001, 'factor');
    assert.match(over.note, /X\/R 25 is above the 15/);
    assert.equal(checks(power(), at(13.5, 15)).aic.status, 'pass');
    assert.equal(checks(power(), at(13.5, 8)).aic.xrFactor, 1, 'a low X/R never raises the rating');
    assert.equal(faultDutyState(at(13.5, 25), 14, state => state, power()).key, 'fail', 'the One-Line agrees');
  });

  it('asks for more where the test X/R is not known', () => {
    // At X/R 15 the total rms of 10 kA is 15.2 kA and of 9 kA is 13.7 kA.
    const tight = checks(fuse(), at(10, 15)).aic;
    assert.equal(tight.status, 'incomplete');
    assert.match(tight.note, /asymmetrical interrupting rating, or its fuse type/);
    assert.equal(checks(fuse(), at(9, 15)).aic.status, 'pass');
    assert.equal(checks(fuse(), at(15, 15)).aic.status, 'fail');
  });

  it('uses an entered asymmetrical rating', () => {
    // 22.4 / 14 = 1.6 covers X/R 25 (1.598); 20 / 14 = 1.429 does not cover X/R 15: 1.5215 / 1.4286 = 1.065.
    assert.equal(checks(fuse({ interrupting_rating_asym_ka: 22.4 }), at(13.9, 25)).aic.status, 'pass');
    const low = interruptingDuty(at(13.5, 15), { component: power({ interrupting_rating_asym_ka: 20 }), ratingKA: 14 });
    near(low.factor, 1.065, 0.001, 'factor');
    const wrong = checks(power({ interrupting_rating_asym_ka: 40 }), at(13.5, 25)).aic;
    assert.equal(wrong.status, 'fail', 'an impossible ratio falls back to X/R 15');
    assert.match(wrong.note, /not 1 to 1\.73 times/);
  });

  it('does not let a lower linked rating raise what the entered pair says', () => {
    const device = { id: 'L', type: 'fuse', voltageClass: 'MV', interruptRating: 10 };
    const duty = interruptingDuty(at(9.9, 25), { component: power({ interrupting_rating_asym_ka: 20, tccId: 'L' }), device, ratingKA: 10 });
    near(duty.factor, 1.5984 / (20 / 14), 0.001, 'factor');
  });

  it('is incomplete with no X/R unless the rating covers any', () => {
    // Largest factor for a power fuse: sqrt(3) / 1.5215 = 1.138.
    assert.equal(checks(power(), at(13, null)).aic.status, 'incomplete');
    assert.equal(checks(power(), at(12, null)).aic.status, 'pass');
  });
});
