import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { attachGeneratorRatingSync, generatorInputFaultMVA } from '../src/one-line/generatorRatingFields.mjs';

const fakeInput = value => {
  const listeners = [];
  return { value, addEventListener: (type, fn) => listeners.push(fn), type(next) { this.value = next; listeners.forEach(fn => fn()); } };
};
const parseNumber = raw => { const value = Number.parseFloat(raw); return Number.isFinite(value) ? value : null; };
const formatNumber = (value, digits) => String(Number(value.toFixed(digits)));

const dialog = saved => {
  const inputs = new Map(['rated_mva', 'kva', 'mva', 'xdpp_pu', 'xd_double_prime_pu'].map(name => [name, fakeInput(String(saved[name]))]));
  const component = { type: 'generator', subtype: 'synchronous' };
  const faultMVA = () => generatorInputFaultMVA(inputs, component, { parseNumber, readSaved: name => saved[name] ?? null });
  let calculated = faultMVA();
  attachGeneratorRatingSync(inputs, { parseNumber, formatNumber, onChange: () => { calculated = faultMVA(); } });
  return { inputs, values: () => Object.fromEntries([...inputs].map(([name, input]) => [name, input.value])), calculated: () => calculated };
};
const LIBRARY = { rated_mva: 2.5, kva: 2500, mva: 2.5, xdpp_pu: 0.2, xd_double_prime_pu: 0.2, thevenin_mva: 2.5 };

describe('generator rating fields in the property dialog', () => {
  it('copies an edit to the other names of the same value and recalculates the fault MVA', () => {
    const form = dialog(LIBRARY);
    assert.equal(form.calculated(), 12.5); // 2.5 MVA / 0.20
    form.inputs.get('rated_mva').type('10');
    assert.deepEqual(form.values(), { rated_mva: '10', kva: '10000', mva: '10', xdpp_pu: '0.2', xd_double_prime_pu: '0.2' });
    assert.equal(form.calculated(), 50); // 10 / 0.20
    form.inputs.get('xd_double_prime_pu').type('0.1');
    assert.equal(form.inputs.get('xdpp_pu').value, '0.1');
    assert.equal(form.calculated(), 100); // 10 / 0.10
  });

  it('opens a project saved with one edited field on that field', () => {
    assert.equal(dialog({ ...LIBRARY, rated_mva: 10 }).calculated(), 50);
  });

  it('shows nothing calculated once the rating is cleared', () => {
    const form = dialog(LIBRARY);
    form.inputs.get('kva').type('');
    assert.equal(form.inputs.get('rated_mva').value, '');
    assert.equal(form.calculated(), null);
  });
});
