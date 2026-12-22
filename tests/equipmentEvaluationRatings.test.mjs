/**
 * Equipment Evaluation reads the ratings the One-Line saves (snake_case, on the component and in its
 * props), the older camelCase names, the linked protective device, and the arc-flash clearing time.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import fs from 'node:fs';

import { evaluateEquipment, buildEquipmentReport, summariseEvaluation } from '../analysis/equipmentEvaluation.mjs';
import { deviceInterruptingRating, deviceWithstand, enteredInterruptingRatingKA } from '../analysis/equipmentRatings.mjs';
import { normalizeComponentElectricalProperties } from '../src/one-line/componentElectricalSchema.mjs';

const library = JSON.parse(fs.readFileSync(new URL('../componentLibrary.json', import.meta.url), 'utf8'));
const templates = Array.isArray(library) ? library : (library.components || Object.values(library).flat());
/** A component as the One-Line saves it: the library props, with the entered values on top. */
function placed(subtype, id, entered = {}) {
  const template = templates.find(item => item.subtype === subtype);
  const props = { ...structuredClone(template.props), ...entered };
  return normalizeComponentElectricalProperties({ id, type: template.type, subtype, label: id, props: { ...props }, ...props, connections: [] });
}
const fault = (id, threePhaseKA = 31.3, prefaultKV = 0.48) => ({ [id]: { threePhaseKA, prefaultKV, asymXR: 3 } }); // X/R 3: no factor on any rating used here
const clears = (id, clearingTime, clearingTimeSource = 'protective-device-total-clearing-curve') => ({ [id]: { clearingTime, calculationInputs: { clearingTimeSeconds: clearingTime, clearingTimeSource } } });
const evaluate = (component, studies, catalog = []) => evaluateEquipment([component], [], studies, catalog)[0];

describe('ratings saved by the One-Line', () => {
  it('fails a 14 kA breaker and a 10 kA MCC on a 31.3 kA bus', () => {
    // The breaker is entered through either of its two rating fields; the other keeps the 65 kA default.
    for (const field of ['interrupt_rating_ka', 'interrupting_rating_ka']) {
      const breaker = evaluate(placed('lv_cb', 'CB', { [field]: 14 }), { shortCircuit: fault('CB') });
      assert.equal(breaker.status, 'fail', field);
      assert.equal(breaker.checks.aic.ratingKA, 14);
      assert.equal(breaker.checks.aic.marginKA, -17.3); // 14 - 31.3
      assert.match(breaker.checks.aic.note, /entered 14 and 65 kA/);
    }
    const mcc = placed('mcc', 'MCC', { sccr_ka: 10 });
    assert.equal(mcc.type, 'panel', 'the library MCC is a panel');
    const result = evaluate(mcc, { shortCircuit: fault('MCC') });
    assert.equal(result.status, 'fail');
    assert.equal(result.checks.sccr.sccrKA, 10);
    assert.equal(result.checks.sccr.marginKA, -21.3); // 10 - 31.3
    const totals = summariseEvaluation(evaluateEquipment([placed('lv_cb', 'CB', { interrupt_rating_ka: 14 }), mcc], [], { shortCircuit: { ...fault('CB'), ...fault('MCC') } }));
    assert.deepEqual({ fail: totals.fail, incomplete: totals.incomplete }, { fail: 2, incomplete: 0 });
  });

  it('passes the same items at 65 kA, and an MCC needs only its SCCR', () => {
    const breaker = evaluate(placed('lv_cb', 'CB'), { shortCircuit: fault('CB') });
    assert.equal(breaker.checks.aic.status, 'pass');
    assert.equal(breaker.checks.aic.note, undefined);
    assert.equal(evaluate(placed('mcc', 'MCC'), { shortCircuit: fault('MCC') }).status, 'pass');
  });

  it('reads the older camelCase names, and values only on the component', () => {
    const old = { id: 'CB', type: 'breaker', props: { interruptRatingKA: 14, sccrKA: 5, withstandRatingKA: 20, withstandCycles: 30 } };
    const result = evaluate(old, { shortCircuit: fault('CB'), arcFlash: { CB: { clearingTimeSeconds: 0.1 } } });
    assert.equal(result.checks.aic.ratingKA, 14);
    assert.equal(result.checks.sccr.sccrKA, 5);
    assert.equal(result.checks.withstand.ratingKA, 20);
    assert.equal(evaluate({ id: 'CB', type: 'breaker', interrupt_rating_ka: 14 }, { shortCircuit: fault('CB') }).checks.aic.status, 'fail');
    assert.equal(evaluate({ id: 'M', type: 'mcc', props: { sccr_ka: 10 } }, { shortCircuit: fault('M') }).status, 'fail');
  });

  it('shows a blank or zero rating as incomplete, not as 0 kA', () => {
    for (const blank of ['', null, 0]) {
      const result = evaluate({ id: 'CB', type: 'breaker', props: { interrupt_rating_ka: blank, interrupting_rating_ka: blank } }, { shortCircuit: fault('CB') });
      assert.equal(result.checks.aic.status, 'incomplete', String(blank));
      assert.equal(result.checks.aic.ratingKA, null);
    }
    const mcc = evaluate({ id: 'M', type: 'panel', subtype: 'mcc', props: { sccr_ka: '' } }, { shortCircuit: fault('M') });
    assert.equal(mcc.checks.sccr.status, 'incomplete');
    const [row] = buildEquipmentReport([mcc]);
    assert.equal(row[8], 'SCCR not specified.');
  });

  it('gives the Short Circuit chart the same rating', () => {
    assert.equal(enteredInterruptingRatingKA(placed('lv_cb', 'CB', { interrupt_rating_ka: 14 })), 14);
    assert.equal(enteredInterruptingRatingKA({ props: { interruptRatingKA: 22 } }), 22);
    assert.equal(enteredInterruptingRatingKA({ props: { main_interrupting_ka: 35 } }), 35);
    assert.equal(enteredInterruptingRatingKA({ props: { interrupt_rating_ka: '' } }), null);
  });
});

describe('linked protective device', () => {
  // Published UL 489 rows: 25 kA at 240 V, 18 kA at 480 V, 14 kA at 600 V.
  const jda = { id: 'JDA', type: 'breaker', interruptRating: null, interruptingRatings: [
    { voltageVac: 240, currentKA: 25, currentType: 'AC' }, { voltageVac: 480, currentKA: 18, currentType: 'AC' },
    { voltageVac: 600, currentKA: 14, currentType: 'AC' }, { voltageVdc: 250, currentKA: 20, currentType: 'DC' }] };

  it('uses its rating at the system voltage when it is below the entered one', () => {
    const result = evaluate({ ...placed('lv_cb', 'CB'), tccId: 'JDA' }, { shortCircuit: fault('CB', 20) }, [jda]);
    assert.equal(result.checks.aic.ratingKA, 18);
    assert.equal(result.checks.aic.status, 'fail');
    assert.match(result.checks.aic.note, /entered 65 kA, linked device 18 kA/);
    assert.equal(deviceInterruptingRating(jda, 0.208).ratingKA, 25);
    assert.equal(deviceInterruptingRating(jda, 0.6).ratingKA, 14);
    assert.equal(deviceInterruptingRating(jda, null).ratingKA, 14, 'unknown voltage: the lowest');
  });

  it('says so when the device is not rated for the voltage', () => {
    const result = evaluate({ id: 'CB', type: 'breaker', tccId: 'JDA', props: {} }, { shortCircuit: fault('CB', 5, 4.16) }, [jda]);
    assert.equal(result.checks.aic.status, 'incomplete');
    assert.match(result.checks.aic.note, /no interrupting rating at this voltage/);
  });

  it('takes the short-time withstand and its duration', () => {
    // 42 kA for 0.5 s (30 cycles). Cleared in 1 s: 42 x sqrt(0.5 / 1) = 29.7 kA, below 31.3 kA.
    const mtz = { id: 'MTZ', type: 'breaker', interruptRating: 42, shortTimeWithstand: [{ voltageVac: 480, currentKA: 42, durationSeconds: 0.5 }] };
    assert.deepEqual(deviceWithstand(mtz, 0.48), { ratingKA: 42, cycles: 30 });
    const slow = evaluate({ id: 'CB', type: 'breaker', tccId: 'MTZ' }, { shortCircuit: fault('CB'), arcFlash: clears('CB', 1) }, [mtz]);
    assert.equal(slow.checks.withstand.adjustedRatingKA, 29.7);
    assert.equal(slow.checks.withstand.status, 'fail');
    const quick = evaluate({ id: 'CB', type: 'breaker', tccId: 'MTZ' }, { shortCircuit: fault('CB'), arcFlash: clears('CB', 0.3) }, [mtz]);
    assert.equal(quick.checks.withstand.status, 'pass');
    assert.equal(quick.status, 'pass');
  });
});

describe('clearing time', () => {
  const board = { id: 'SWB', type: 'switchboard', props: { interrupting_ka: 65, withstand_1s_ka: 30 } };

  it('comes from the saved arc-flash result', () => {
    // 1 s rating of 30 kA held for 2 s: 30 x sqrt(1 / 2) = 21.2 kA.
    const result = evaluate(board, { shortCircuit: fault('SWB', 25), arcFlash: clears('SWB', 2, 'equipment-explicit') });
    assert.equal(result.clearingTimeS, 2);
    assert.equal(result.checks.withstand.adjustedRatingKA, 21.21);
    assert.equal(result.checks.withstand.status, 'fail');
  });

  it('is not taken from a time arc flash only assumed', () => {
    const result = evaluate(board, { shortCircuit: fault('SWB', 25), arcFlash: clears('SWB', 0.2, 'default-assumption') });
    assert.equal(result.clearingTimeS, null);
    assert.equal(result.checks.withstand.status, 'incomplete');
    assert.match(result.checks.withstand.note, /Arc flash assumed 0\.2 s/);
    // A time entered on the equipment still counts.
    const entered = evaluate({ ...board, props: { ...board.props, clearing_time: '0.5' } }, { shortCircuit: fault('SWB', 25), arcFlash: clears('SWB', 0.2, 'default-assumption') });
    assert.equal(entered.clearingTimeS, 0.5);
    assert.equal(entered.checks.withstand.status, 'pass');
  });

  it('reaches the cable thermal check, on the drawing and in the schedule', () => {
    // 1/0 copper XLPE is 53.5 mm2. 25 kA for 0.25 s needs 25000 x 0.5 / 142 = 88 mm2 (ICEA, 90 to 250 °C).
    const studies = { shortCircuit: fault('B', 25), arcFlash: clears('B', 0.25) };
    const drawn = { id: 'CBL', type: 'cable', props: { from_id: 'B', size_awg_kcmil: '1/0', material: 'copper', insulation_type: 'xlpe' } };
    const [segment, scheduled] = evaluateEquipment([drawn], [{ id: 'W1', from_id: 'B', conductor_size: '1/0', insulation_type: 'XLPE' }], studies);
    for (const entry of [segment, scheduled]) {
      assert.equal(entry.checks.thermal.minMm2, 88);
      assert.equal(entry.checks.thermal.status, 'fail');
    }
  });
});
