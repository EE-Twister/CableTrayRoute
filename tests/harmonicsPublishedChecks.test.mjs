/** The harmonic studies against published examples and hand calculations. Each check names its source. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const storage = new Map();
globalThis.localStorage = {
  getItem: key => (storage.has(key) ? storage.get(key) : null),
  setItem: (key, value) => { storage.set(key, String(value)); },
  removeItem: key => { storage.delete(key); },
};

const { parseSpectrum, spectrumWarnings } = await import('../analysis/harmonicSpectrum.mjs');
const { parseHarmonicSpectrum } = await import('../analysis/harmonicNetwork.mjs');
const { parseHarmonicSpectrumPoints } = await import('../src/one-line/harmonicProfiles.mjs');

describe('a typed harmonic spectrum', () => {
  it('reads a space after the colon as part of the pair, in every study and in the One-Line preview', () => {
    for (const text of ['5: 20, 7: 14', '5 : 20%; 7 : 14%', '5= 20 7= 14', '5:20 7:14']) {
      assert.deepEqual(parseSpectrum(text), { 5: 20, 7: 14 }, text);
      assert.deepEqual(parseHarmonicSpectrum(text), { 5: 20, 7: 14 }, text);
      assert.deepEqual(parseHarmonicSpectrumPoints(text), [{ order: 5, pct: 20 }, { order: 7, pct: 14 }], text);
    }
  });

  it('never takes a percent for an order, and says what it left out', () => {
    assert.deepEqual(parseSpectrum('5th 20%, 7th 14%'), {});
    assert.deepEqual(parseSpectrum('5:20, 7 14'), { 5: 20 });
    assert.match(spectrumWarnings({ 5: 20 }, '5:20, 7 14')[0], /could not be read and was left out: 7, 14/);
    assert.deepEqual(spectrumWarnings({ 5: 20 }, '1:100, 5:20'), []);
  });
});

const der = await import('../analysis/derInterconnect.mjs');

describe('DER interconnection limits', () => {
  it('ANSI C84.1 Range B ends at 127 V on 120 V, 1.058 pu (USDA RUS Bulletin 1724D-113; Pacific Power 1C.2.1)', () => {
    const rangeB = v => der.checkPCCVoltage({ v_pcc_pu: v, der_rated_kW: 1, sc_MVA: 100 }).rangeB_pass;
    assert.deepEqual([1.05, 1.058, 1.06, 1.07, 1.083].map(rangeB), [true, true, false, false, false]);
  });

  it('an inverter that meets the even limits of IEEE 1547-2018 passes (AEP requirements, Table 20; EPRI 3002010422)', () => {
    const check = (order, pct) => der.checkHarmonicsCompliance({ thd_pct: 3, individual_harmonics: [{ order, pct }] }).pass;
    // The older 25% rule allowed 1.0% for each of these.
    assert.deepEqual([check(4, 1.5), check(6, 2), check(8, 1.2)], [true, true, true]);
    assert.deepEqual([check(2, 1.1), check(4, 2.1), check(6, 3.1), check(12, 2.1)], [false, false, false, false]);
  });
});
