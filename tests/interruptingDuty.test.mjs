/**
 * C22: interrupting duty on the X/R the rating was tested at, and one answer from every duty check.
 *
 * Published factors: https://www.wbdg.org/FFC/DOD/STC/twewg_tp6.pdf Tables 3 (UL 489) and 4 (C37.13),
 * and IEEE C37.13-2015 Table A.1. Hand example, 30 kA at X/R 15 on a 35 kA molded case breaker (tested
 * at X/R 4.9): (1 + e^(-pi/15)) / (1 + e^(-pi/4.9)) = 1.81104 / 1.52672 = 1.1862, so the duty is
 * 35.59 kA and the 35 kA breaker is over its rating.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { interruptingDuty, interruptingDutyClass, systemXR, xrMultiplyingFactor } from '../analysis/interruptingDuty.mjs';
import { buildEquipmentReport, evaluateEquipment, evaluateOneItem } from '../analysis/equipmentEvaluation.mjs';
import { faultDutyState } from '../src/one-line/dataStateOverlayModel.mjs';
import { buildStudyAlerts } from '../src/one-line/studyAlertsModel.mjs';
import { buildClosedTieDuty } from '../analysis/closedTieDuty.mjs';
import { nextStandardRatingKA } from '../analysis/alertFixProposals.mjs';

const near = (actual, expected, tolerance, label) => assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} vs ${expected}`);
const breaker = (rating, extra = {}) => ({ id: 'CB', type: 'breaker', subtype: 'lv_cb', tag: 'CB', interrupt_rating_ka: rating, rated_voltage_kv: 0.48, connections: [], ...extra });
const fault = (threePhaseKA, asymXR, extra = {}) => ({ threePhaseKA, asymXR, prefaultKV: 0.48, ...extra });

describe('X/R multiplying factors', () => {
  it('match TP-6 Table 3 for molded case breakers', () => {
    // system X/R, then the factor for ratings to 10 kA, to 20 kA and above
    const rows = [[2.29, 1.078, 1, 1], [3.18, 1.180, 1, 1], [3.87, 1.242, 1.052, 1], [4.9, 1.313, 1.112, 1], [6.59, 1.394, 1.181, 1.062], [9.95, 1.487, 1.260, 1.133], [19.98, 1.595, 1.351, 1.215]];
    for (const [xr, low, middle, high] of rows) {
      near(interruptingDuty(fault(1, xr), { component: breaker(10), ratingKA: 10 }).factor, low, 0.001, `10 kA at ${xr}`);
      near(interruptingDuty(fault(1, xr), { component: breaker(18), ratingKA: 18 }).factor, middle, 0.001, `18 kA at ${xr}`);
      near(interruptingDuty(fault(1, xr), { component: breaker(65), ratingKA: 65 }).factor, high, 0.001, `65 kA at ${xr}`);
    }
  });

  it('match C37.13 Table A.1 for power breakers and fuses', () => {
    const rows = [[6.6, 1, 1.07], [8.27, 1.04, 1.12], [9.95, 1.07, 1.15], [11.7, 1.09, 1.18], [14.3, 1.11, 1.21], [20, 1.14, 1.26]];
    for (const [xr, unfused, fused] of rows) {
      near(xrMultiplyingFactor('peak', xr, 6.6), unfused, 0.006, `unfused at ${xr}`);
      near(xrMultiplyingFactor('rms', xr, 4.9), fused, 0.006, `fused at ${xr}`);
    }
    // ECM worked example: X/R 7.0 gives 1.012 unfused, 1.073 molded case, 1.078 fuse.
    near(xrMultiplyingFactor('peak', 7, 6.6), 1.012, 0.002, 'ECM unfused');
    near(xrMultiplyingFactor('peak', 7, 4.9), 1.073, 0.001, 'ECM molded case');
    near(xrMultiplyingFactor('rms', 7, 4.9), 1.078, 0.003, 'ECM fuse');
  });

  it('knows how each device is rated', () => {
    assert.equal(interruptingDutyClass(breaker(65), null, 0.48), 'ul489-breaker', 'unsaid construction takes the larger factor');
    assert.equal(interruptingDutyClass(breaker(65, { props: { breaker_type: 'Power (UL 1066)' } }), null, 0.48), 'power-breaker');
    assert.equal(interruptingDutyClass(breaker(65, { breaker_type: 'Molded case (UL 489)' }), { subtype: 'air_circuit_breaker' }, 0.48), 'power-breaker', 'the linked device wins over the default');
    assert.equal(interruptingDutyClass(breaker(65, { breaker_type: 'Fused power (UL 1066)' }), null, 0.48), 'fused-power-breaker');
    assert.equal(interruptingDutyClass(breaker(65), { subtype: 'insulated_case_circuit_breaker' }, 0.48), 'ul489-breaker');
    assert.equal(interruptingDutyClass({ type: 'fuse' }, null, 0.48), 'lv-fuse');
    assert.equal(interruptingDutyClass({ type: 'panel', props: { main_interrupting_ka: 35 } }, null, 0.48), 'ul489-breaker');
    assert.equal(interruptingDutyClass({ type: 'switchboard', props: { interrupting_ka: 65 } }, null, 0.48), 'other');
    assert.equal(interruptingDutyClass(breaker(25), null, 13.8), 'mv-breaker');
  });

  it('reads X/R from the result or its impedance', () => {
    assert.equal(systemXR({ asymXR: 12 }), 12);
    assert.equal(systemXR({ impedanceProvenance: { totalR: 0.001, totalX: 0.008 } }), 8);
    assert.equal(systemXR({ impedanceProvenance: { totalR: 0, totalX: 0.008 } }), Infinity);
    assert.equal(systemXR({}), null);
    // No resistance at all: (1 + 1) / 1.5267 = 1.310.
    near(interruptingDuty({ threePhaseKA: 10, prefaultKV: 0.48, impedanceProvenance: { totalR: 0, totalX: 0.0277 } }, { component: breaker(65), ratingKA: 65 }).factor, 1.31, 0.001, 'no resistance');
  });
});

describe('every duty check gives the same answer', () => {
  const evaluate = (component, result) => evaluateEquipment([component], [], { shortCircuit: { CB: result } })[0].checks.aic;
  const colour = (component, rating, result) => faultDutyState(result, rating, state => state, component);

  it('a 35 kA molded case breaker on 30 kA at X/R 15 is over its rating', () => {
    const component = breaker(35);
    const aic = evaluate(component, fault(30, 15));
    assert.equal(aic.status, 'fail');
    assert.equal(aic.faultKA, 30);
    near(aic.dutyKA, 35.59, 0.01, 'duty');
    near(aic.marginKA, -0.59, 0.01, 'margin');
    assert.match(aic.note, /X\/R 15 is above the 4\.9/);
    assert.equal(colour(component, 35, fault(30, 15)).key, 'fail');
    const alerts = buildStudyAlerts([component], { shortCircuit: { CB: fault(30, 15) } });
    const duty = alerts.find(alert => alert.kind === 'faultDuty');
    assert.equal(duty.severity, 'critical');
    assert.equal(duty.fix.to, 42, 'the proposed rating covers the 35.59 kA duty');
    const [row] = buildEquipmentReport(evaluateEquipment([component], [], { shortCircuit: { CB: fault(30, 15) } }));
    assert.equal(row[7], '-0.59');
    // The same breaker at X/R 4.9 or less has no factor.
    assert.equal(evaluate(component, fault(30, 4.9)).status, 'pass');
    assert.equal(colour(component, 35, fault(30, 4.9)).key, 'pass');
  });

  it('uses the largest fault type in both', () => {
    // Dyn secondary from the review: line-to-ground 4.65 kA, three-phase 4.55 kA, rating 4.6 kA.
    const result = fault(4.55, 1.5, { lineToGroundKA: 4.65 });
    assert.equal(evaluate(breaker(4.6), result).status, 'fail');
    assert.equal(evaluate(breaker(4.6), result).faultKA, 4.65);
    assert.equal(colour(breaker(4.6), 4.6, result).key, 'fail');
  });

  it('uses the lowest of two different entered ratings in both', () => {
    const component = breaker(14, { interrupting_rating_ka: 65 });
    const alerts = buildStudyAlerts([component], { shortCircuit: { CB: fault(20, 3) } });
    assert.equal(alerts.find(alert => alert.kind === 'faultDuty').severity, 'critical');
    assert.equal(evaluate(component, fault(20, 3)).status, 'fail');
  });

  it('asks for a review above X/R 17 on a medium-voltage breaker, and fails one over its rating', () => {
    const mv = { ...breaker(25), subtype: 'mv_cb', rated_voltage_kv: 15 };
    const at = (kA, xr) => ({ threePhaseKA: kA, asymXR: xr, prefaultKV: 13.8 });
    assert.equal(evaluate(mv, at(20, 15)).status, 'pass');
    assert.equal(evaluate(mv, at(20, 25)).status, 'incomplete');
    assert.match(evaluate(mv, at(20, 25)).note, /C37\.010/);
    assert.equal(colour(mv, 25, at(20, 25)).key, 'warn');
    assert.equal(evaluate(mv, at(26, 25)).status, 'fail');
  });

  it('does not pass a rating that has no voltage, or a lower one than the system', () => {
    for (const [volts, note] of [[null, /rated voltage is not entered/], [0.24, /rated 0\.24 kV on a 0\.48 kV system/]]) {
      const component = breaker(65, { rated_voltage_kv: volts });
      const aic = evaluate(component, fault(10, 3));
      assert.equal(aic.status, 'incomplete');
      assert.match(aic.note, note);
      assert.equal(colour(component, 65, fault(10, 3)).key, 'warn');
      assert.equal(evaluate(component, fault(80, 3)).status, 'fail', 'over the rating is still a failure');
    }
    assert.equal(evaluate(breaker(65, { rated_voltage_kv: 0.6 }), fault(10, 3)).status, 'pass');
    assert.equal(evaluate(breaker(65, { rated_voltage_kv: null, voltage: 480 }), fault(10, 3)).status, 'pass', 'volts count too');
  });

  it('does not pass on a saved study that holds no system voltage', () => {
    const noVoltage = { threePhaseKA: 10, asymXR: 3 };
    const component = breaker(65, { rated_voltage_kv: 0.48 });
    const aic = evaluate(component, noVoltage);
    assert.equal(aic.status, 'incomplete');
    assert.match(aic.note, /gives no system voltage here.*Run Short Circuit again/);
    assert.equal(colour(component, 65, noVoltage).key, 'warn');
    assert.equal(evaluate(component, { threePhaseKA: 80, asymXR: 3 }).status, 'fail', 'over the rating is still a failure');
    assert.equal(evaluateOneItem({ faultKA: 10, xr: 3, ratingKA: 65 })[0].checks.aic.status, 'pass', 'a current typed beside its rating needs no study');
  });

  it('does not pass on a lower rated voltage held beside the system voltage', () => {
    const aic = evaluate(breaker(65, { rated_voltage_kv: null, kV: 0.48, rated_voltage: 240 }), fault(10, 3));
    assert.equal(aic.status, 'incomplete');
    assert.match(aic.note, /rated 0\.24 kV/);
  });

  it('does not let a linked device without a rating at this voltage stand for one', () => {
    const at240 = { id: 'D', type: 'breaker', interruptingRatings: [{ voltageVac: 240, currentKA: 100 }] };
    const linked = (extra, device) => evaluateEquipment([{ ...breaker(65, extra), tccId: 'D' }], [], { shortCircuit: { CB: fault(10, 3) } }, [device])[0].checks;
    // 65 kA is typed on the drawing, and the library lists the linked breaker up to 240 V only.
    assert.equal(linked({ rated_voltage_kv: 0.48 }, at240).aic.status, 'incomplete');
    assert.match(linked({ rated_voltage_kv: 0.48 }, at240).aic.note, /no interrupting rating at this voltage/);
    // A linked record with no rating at all leaves the typed one, which is for 240 V.
    assert.equal(linked({ rated_voltage_kv: 0.24 }, { id: 'D', type: 'breaker' }).aic.status, 'incomplete');
    const at480 = { id: 'D', type: 'breaker', interruptingRatings: [{ voltageVac: 480, currentKA: 65 }] };
    assert.equal(linked({ rated_voltage_kv: null }, at480).aic.status, 'pass');
    // A typed SCCR has only the drawing's rated voltage behind it.
    assert.equal(linked({ rated_voltage_kv: null, sccr_ka: 65 }, at480).sccr.status, 'incomplete');
  });

  it('does not pass a tight rating when the X/R is not known', () => {
    // Rated over 20 kA, so tested at X/R 4.9. The largest factor, with no resistance: 2 / (1 + e^(-pi/4.9)) = 1.310.
    // 20 kA x 1.310 = 26.2 kA, so 25 kA is not proven and 30 kA is.
    assert.equal(evaluate(breaker(25), fault(20, null)).status, 'incomplete');
    assert.equal(evaluate(breaker(30), fault(20, null)).status, 'pass');
  });

  it('applies the factor to a closed tie and to the proposed rating', () => {
    // 10 kA at X/R 15 on a 10 kA breaker: 1.8110 / (1 + e^(-pi/1.73)) = 1.5573, so 14 kA rated at X/R
    // 3.18 needs 1.8110 / 1.3723 x 10 = 13.2 kA.
    near(interruptingDuty(fault(10, 15), { component: breaker(10), ratingKA: 10 }).dutyKA, 15.57, 0.01, '10 kA class');
    assert.equal(nextStandardRatingKA(10, { dutyAt: rating => interruptingDuty(fault(10, 15), { component: breaker(rating), ratingKA: rating }).dutyKA }), 14);
    const bus = (id, target) => ({ id, type: 'bus', tag: id, connections: target ? [{ target }] : [] });
    const parts = [
      bus('A', 'TIE'),
      { id: 'TIE', type: 'breaker', tag: 'TIE', props: { normal_position: 'open', normally_open: true, state: 'open' }, normally_open: true, state: 'open', connections: [{ target: 'B' }] },
      bus('B', 'CB'),
      breaker(42)
    ];
    const [duty] = buildClosedTieDuty(parts, { A: fault(20, 15), B: fault(20, 15) });
    assert.ok(duty, 'the tie is studied');
    // 40 kA is within 42 kA, but 40 x 1.1862 = 47.4 kA is not.
    near(duty.overDuty.find(item => item.componentId === 'CB').dutyKA, 47.45, 0.02, 'closed-tie duty');
  });
});
