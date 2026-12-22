/**
 * Harmonic distortion screening checked against hand calculations, plus the
 * spectrum-entry problems that used to produce a misleading 0% distortion.
 */
import assert from 'assert';

const store = {};
global.localStorage = {
  getItem: key => (key in store ? store[key] : null),
  setItem: (key, value) => { store[key] = value; },
  removeItem: key => { delete store[key]; }
};

const { estimateHarmonicDistortion, parseSpectrum, runHarmonicsUnbalanced, runHarmonics } = await import('../analysis/harmonics.js');
const { parseHarmonicSpectrum } = await import('../analysis/harmonicNetwork.mjs');
const { setOneLine } = await import('../dataStore.mjs');

function it(name, fn) { fn(); console.log('  ✓', name); }

const V = 480;
const scMva = (Math.sqrt(3) * V * 30000) / 1e6; // 30 kA bus
const I1 = 500e3 / (Math.sqrt(3) * V * 0.9);
const spectrum = '5:20,7:14,11:9,13:7';
const orders = [[5, 0.2], [7, 0.14], [11, 0.09], [13, 0.07]];

it('current THD is the root-sum-square of the harmonic magnitudes', () => {
  const r = estimateHarmonicDistortion({ lineVoltageV: V, fundamentalCurrentA: I1, spectrum, shortCircuitMva: scMva });
  const expected = Math.sqrt(orders.reduce((s, [, p]) => s + p * p, 0)) * 100;
  assert(Math.abs(r.ithd - expected) < 0.01, `${r.ithd} vs ${expected}`);
});

it('voltage THD equals sum of (I_h x |R + j h X|) over the phase voltage', () => {
  const r = estimateHarmonicDistortion({ lineVoltageV: V, fundamentalCurrentA: I1, spectrum, shortCircuitMva: scMva, xrRatio: 10 });
  const z = (V * V) / (scMva * 1e6);
  const rs = z / Math.sqrt(101);
  const xs = 10 * rs;
  const sumSq = orders.reduce((s, [h, p]) => s + (I1 * p * Math.hypot(rs, h * xs)) ** 2, 0);
  const expected = (Math.sqrt(sumSq) / (V / Math.sqrt(3))) * 100;
  assert(Math.abs(r.vthd - expected) < 0.02, `${r.vthd} vs ${expected}`);
});

it('a capacitor near a characteristic harmonic amplifies voltage distortion', () => {
  const none = estimateHarmonicDistortion({ lineVoltageV: V, fundamentalCurrentA: I1, spectrum, shortCircuitMva: scMva }).vthd;
  const cap = estimateHarmonicDistortion({ lineVoltageV: V, fundamentalCurrentA: I1, spectrum, shortCircuitMva: scMva, capacitorBanks: [{ kvar: 300 }] }).vthd;
  assert(cap > 1.5 * none, `${cap} vs ${none}`);
});

it('percent signs and alternative separators are read, not silently dropped', () => {
  assert.deepStrictEqual(parseSpectrum('5:20%,7:14%'), { 5: 20, 7: 14 });
  assert.deepStrictEqual(parseSpectrum('5=20; 7=14'), { 5: 20, 7: 14 });
  assert.deepStrictEqual(parseHarmonicSpectrum('5:20%,7:14%'), { 5: 20, 7: 14 });
});

it('an empty or unreadable spectrum is flagged instead of reported as clean', () => {
  const empty = estimateHarmonicDistortion({ lineVoltageV: V, fundamentalCurrentA: I1, spectrum: '', shortCircuitMva: scMva });
  assert(empty.warnings?.some(w => /No harmonic spectrum/.test(w)));
  const garbled = estimateHarmonicDistortion({ lineVoltageV: V, fundamentalCurrentA: I1, spectrum: 'five twenty', shortCircuitMva: scMva });
  assert(garbled.warnings?.some(w => /could not be read/.test(w)));
});

it('fraction-style values (0.2 for 20%) are flagged', () => {
  const r = estimateHarmonicDistortion({ lineVoltageV: V, fundamentalCurrentA: I1, spectrum: '5:0.2,7:0.14', shortCircuitMva: scMva });
  assert(r.warnings?.some(w => /percent of the fundamental/.test(w)));
});

it('a valid spectrum produces no warnings', () => {
  const r = estimateHarmonicDistortion({ lineVoltageV: V, fundamentalCurrentA: I1, spectrum, shortCircuitMva: scMva });
  assert.strictEqual(r.warnings, undefined);
});

it('runHarmonics surfaces a spectrum problem as a required input', () => {
  setOneLine({ activeSheet: 0, sheets: [{ name: 'H', components: [
    { id: 'DRV', type: 'load', harmonicSource: true, voltage: 480, kw: 100, pf: 0.9, scMVA: 25, harmonics: '5:20%' },
    { id: 'BAD', type: 'load', harmonicSource: true, voltage: 480, kw: 100, pf: 0.9, scMVA: 25, harmonics: '' }
  ] }] });
  const r = runHarmonics();
  assert(r.DRV.ithd === 20, `percent-sign spectrum read as ${r.DRV.ithd}`);
  assert(r.DRV.requiredInputs.length === 0);
  assert(r.BAD.requiredInputs.some(m => /No harmonic spectrum/.test(m)));
});

it('triplen harmonics add arithmetically in the neutral (3 x 60% = 180% of phase current)', () => {
  setOneLine({ activeSheet: 0, sheets: [{ name: 'N', components: [
    { id: 'PC', type: 'load', harmonicSource: true, voltage: 480, kw: 100, pf: 0.9, scMVA: 25, harmonics: '3:60' }
  ] }] });
  const n = runHarmonicsUnbalanced().PC.neutral;
  assert(Math.abs(n.ithd_pct_of_phase - 180) < 0.1, `${n.ithd_pct_of_phase}`);
  assert.strictEqual(n.overload_warning, true);
  assert.strictEqual(n.dominant_order, 3);
});

it('a tuned filter draws its harmonic by order x Q x kvar / V^2, and resonates with the source below its tuning', () => {
  // 480 V, 10 MVA source, taken as pure reactance: Xs = 480^2 / 10e6 = 0.02304 ohm, 0.11520 ohm at the 5th.
  // 300 kvar filter: XC = 480^2 / 300e3 = 0.768 ohm.
  const run = filters => estimateHarmonicDistortion({
    lineVoltageV: 480, fundamentalCurrentA: 100, spectrum: '5:20', shortCircuitMva: 10, xrRatio: 1e6, filters
  }).vthd;
  const percent = ohm => (20 * ohm) / (480 / Math.sqrt(3)) * 100;
  const near = (actual, expected, what) => assert(Math.abs(actual - expected) < 0.006, `${what}: ${actual} vs ${expected}`);
  near(run([]), percent(0.1152), 'no filter'); // 0.83 %
  // Tuned to the 5th with Q = 2: R = 0.768 / (2 x 5) = 0.0768 ohm beside j0.1152, so |Z| = 0.0768 x 0.1152 / 0.138453 = 0.063901.
  near(run([{ order: 5, kvar: 300, q: 2 }]), percent(0.063901), 'tuned to the 5th');
  // Tuned to the 7th it is a capacitor at the 5th: 5 x 0.768 / 49 - 0.768 / 5 = -0.075233 ohm. In parallel with
  // +0.1152 that is 0.1152 x 0.075233 / 0.039967 = 0.21685 ohm: 1.88 times the distortion of no filter at all.
  near(run([{ order: 7, kvar: 300, q: 1e6 }]), percent(0.21685), 'tuned to the 7th'); // 1.56 %
});

console.log('harmonicsHandCheck tests passed');
