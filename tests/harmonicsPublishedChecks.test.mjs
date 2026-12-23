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
