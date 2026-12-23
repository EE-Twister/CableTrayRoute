/** A value close to its limit is written with enough decimals to see on which side it is. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import '../analysis/answers/network.mjs';
import { buildMeasure, pairWithUnit } from '../analysis/answerModel.mjs';
import { runDcShortCircuitStudy } from '../analysis/dcShortCircuit.mjs';
import { checkCableThermalDuty, checkInterruptingRating, checkSccr, checkWithstand } from '../analysis/equipmentEvaluation.mjs';
import { checkNotes } from '../analysis/equipmentChecks.mjs';
import { describeStudyAnswer } from '../analysis/studyAnswers.mjs';
import { digitsApart, roundApart } from '../analysis/roundApart.mjs';
import { shortCircuitBarRows } from '../src/components/resultViz.mjs';
import { faultDutyState } from '../src/one-line/dataStateOverlayModel.mjs';

describe('rounding beside a limit', () => {
  it('adds decimals only when the two would read the same or the wrong way round', () => {
    assert.deepEqual(roundApart(65.0031, 65), [65.003, 65]);
    assert.deepEqual(roundApart(42.123, 65), [42.12, 65]);
    assert.deepEqual(roundApart(64.996, 65), [64.996, 65]);
    assert.deepEqual(roundApart(65, 65), [65, 65]);
    assert.equal(digitsApart(65.00000000001, 65, 2), 2, 'a difference nobody can read adds nothing');
    assert.deepEqual(pairWithUnit(65.03, 65, 'kA', 1), ['65.03 kA', '65 kA']);
    assert.deepEqual(pairWithUnit(64.97, 65, 'kA', 1), ['64.97 kA', '65 kA']);
    assert.deepEqual(pairWithUnit(20.4, 65, 'kA', 1), ['20.4 kA', '65 kA']);
    assert.deepEqual(pairWithUnit(20000.4, 20000, 'A', 0), ['20,000.4 A', '20,000 A']);
    assert.deepEqual(pairWithUnit(null, 65, 'kA', 1), ['–', '65 kA']);
  });

  it('holds for every measure of an answer', () => {
    const high = buildMeasure({ label: 'Duty', value: 65.03, unit: 'kA', digits: 1, max: 65, limitName: 'rating' });
    assert.deepEqual([high.status, high.valueText, high.limitText], ['fail', '65.03 kA', 'rating 65 kA']);
    const low = buildMeasure({ label: 'Voltage', value: 0.9497, unit: 'pu', digits: 3, min: 0.95, max: 1.05 });
    assert.deepEqual([low.status, low.valueText, low.limitText], ['fail', '0.9497 pu', 'limit 0.95 to 1.05 pu']);
    const usual = buildMeasure({ label: 'Duty', value: 30, unit: 'kA', digits: 1, max: 65 });
    assert.deepEqual([usual.valueText, usual.limitText], ['30.0 kA', 'limit 65 kA']);
  });

  it('holds for the checks of Equipment Evaluation', () => {
    const over = checkInterruptingRating(65, 65.003);
    assert.deepEqual([over.status, over.faultKA, over.ratingKA, over.marginKA], ['fail', 65.003, 65, -0.003]);
    assert.equal(checkNotes('aic', { ...over, dutyKA: over.faultKA }), 'Fault 65.003 kA exceeds device rating 65 kA.');
    const sccr = checkSccr(10, 9.999);
    assert.deepEqual([sccr.status, sccr.faultKA, sccr.sccrKA, sccr.marginKA], ['pass', 9.999, 10, 0.001]);
    // 65 kA for 3 cycles (0.05 s) cleared in 0.0501 s: 65 x sqrt(0.05 / 0.0501) = 64.935 kA.
    const withstand = checkWithstand(65, 3, 64.937, 0.0501);
    assert.equal(withstand.status, 'fail');
    assert.ok(withstand.faultKA > withstand.adjustedRatingKA, `${withstand.faultKA} on ${withstand.adjustedRatingKA}`);
    // 10 kA for 0.1 s at k = 143: 10,000 x sqrt(0.1) / 143 = 22.114 mm2.
    const thermal = checkCableThermalDuty(22.1, 143, 10, 0.1);
    assert.equal(thermal.status, 'fail');
    assert.ok(thermal.minMm2 > thermal.actualMm2, `${thermal.minMm2} on ${thermal.actualMm2}`);
  });

  it('holds on the fault pages and the One-Line', () => {
    const components = [{ id: 'b', type: 'bus', label: 'B', interrupting_rating_ka: 65, rated_voltage_kv: 0.48 }];
    const study = { b: { equipmentTag: 'B', threePhaseKA: 65.003, prefaultKV: 0.48, asymXR: 3 } };
    assert.match(describeStudyAnswer('shortCircuit', study, { components }).worst.text, /^65\.003 kA against a rating of 65 kA$/);
    const [bar] = shortCircuitBarRows(Object.entries(study), { b: 65 });
    assert.equal(bar.valueLabel, '65.003 kA');
    const [inside] = shortCircuitBarRows([['b', { threePhaseKA: 64.98 }]], { b: 65 });
    assert.match(inside.note, /\(0\.02 kA margin\)/);
    assert.match(faultDutyState(study.b, 65, state => state).label, /65\.003 kA exceeds 65\.000 kA rating/);
    // 48 V over 10 + 2 x 5 + 1 = 21 mohm is 2285.7 A.
    const dc = runDcShortCircuitStudy({ batteryVoltageV: 48, batteryInternalResistanceOhm: 0.01, cableResistanceOhm: 0.005, busbarResistanceOhm: 0.001, devices: [{ tag: 'F1', type: 'fuse', interruptRatingA: 2285.6, voltageRatingV: 60 }] });
    assert.match(dc.protectionCheck[0].note, /Interrupt rating 2285\.6 A is insufficient for available fault current 2285\.7 A/);
  });
});
