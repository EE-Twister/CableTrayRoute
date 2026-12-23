/** The One-Line property fields for the short-time withstand rating that Equipment Evaluation asks for. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { evaluateEquipment } from '../analysis/equipmentEvaluation.mjs';
import { normalizeComponentElectricalProperties } from '../src/one-line/componentElectricalSchema.mjs';
import { withWithstandFields } from '../src/one-line/dutyRatingFields.mjs';
import { applyPropertyFieldFromForm } from '../src/one-line/propertyEditorModel.mjs';

const names = (schema, type) => withWithstandFields(schema.map(name => ({ name })), { type }).map(field => field.name);
const [ratingField, cyclesField] = withWithstandFields([], { type: 'breaker' });

function save(component, rating, cycles) {
  const form = new Map([['short_time_withstand_ka', rating], ['short_time_withstand_cycles', cycles]]);
  for (const field of [ratingField, cyclesField]) applyPropertyFieldFromForm(component, field, form);
  return normalizeComponentElectricalProperties(component);
}
const check = component => evaluateEquipment([component], [], {
  shortCircuit: { D: { threePhaseKA: 30, prefaultKV: 0.48, asymXR: 3 } }, arcFlash: { D: { clearingTime: 0.1 } }
})[0].checks.withstand;

describe('withstand rating fields', () => {
  it('stand beside the other ratings of equipment that is checked for them', () => {
    for (const type of ['breaker', 'fuse', 'switch']) {
      assert.deepEqual(names(['interrupt_rating_ka', 'peak_rating_ka', 'gap'], type), ['interrupt_rating_ka', 'peak_rating_ka', 'short_time_withstand_ka', 'short_time_withstand_cycles', 'gap']);
      assert.deepEqual(names(['gap', 'short_time_withstand_ka'], type), ['gap', 'short_time_withstand_ka', 'short_time_withstand_cycles'], 'never twice');
    }
    assert.deepEqual(names(['interrupting_ka', 'withstand_1s_ka'], 'switchboard'), ['interrupting_ka', 'withstand_1s_ka']);
    assert.deepEqual(names(['gap'], 'bus'), ['gap']);
  });

  it('save a rating that the evaluation then uses', () => {
    const component = normalizeComponentElectricalProperties({ id: 'D', type: 'breaker', rated_voltage_kv: 0.48, clearing_time: 0.1, props: {} });
    assert.equal(ratingField.getValue(component), '', 'nothing entered is shown blank');
    assert.equal(check(component).ratingKA, null);
    save(component, '35', '');
    assert.equal(check(component).durationMissing, true);
    save(component, '35', '30');
    assert.equal(check(component).status, 'pass');
    save(component, '25', '30');
    assert.equal(check(component).status, 'fail');
    save(component, '', '');
    assert.equal(ratingField.getValue(component), '');
    assert.equal(check(component).ratingKA, null);
  });

  it('replace a value saved under the older names', () => {
    const component = { id: 'D', type: 'breaker', clearing_time: 0.1, props: { withstandRatingKA: 20, withstandCycles: 3 } };
    assert.equal(ratingField.getValue(component), 20);
    assert.equal(cyclesField.getValue(component), 3);
    save(component, '42', '30');
    assert.equal(check(component).ratingKA, 42, 'the lower old value does not win');
    save(component, '', '');
    assert.equal(check(component).ratingKA, null, 'clearing does not bring it back');
  });
});
