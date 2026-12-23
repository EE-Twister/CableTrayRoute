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

const ibr = await import('../analysis/ibrModeling.mjs');
const { describeIbr } = await import('../analysis/answers/ibrAnswer.mjs');

describe('Volt-VAR near full output', () => {
  // NREL 72701: "the IEEE Standard 1547-2018 revision requires reactive power priority", up to 44% of the kVA rating.
  const inputs = pOutput_kW => ({ sRated_kVA: 1000, pOutput_kW, vBus_pu: 1.08, voltVarCategory: 'B' });
  const at = kw => ibr.ibrPQCapability({ ...inputs(kw), reactivePriority: true });

  it('follows the curve and gives up active power: sqrt(1000² - 440²) = 898 kW', () => {
    for (const kw of [1000, 950]) {
      const result = at(kw);
      assert.ok(Math.abs(result.qDroop_kvar + 440) < 1e-6);
      assert.ok(Math.abs(result.operatingPoint.pOutput_kW - 897.998) < 0.001);
      assert.ok(Math.abs(result.pCut_kW - (kw - 897.998)) < 0.001);
      assert.ok(Math.abs(result.operatingPoint.sApparent_kVA - 1000) < 1e-6);
    }
    assert.equal(at(800).pCut_kW, 0);
  });

  it('says so in the answer', () => {
    const answer = describeIbr({ voltVarInputs: inputs(1000), voltVarResult: at(1000) }, { tab: 'voltVar' });
    assert.match(answer.headline, /absorbs 440 kvar to lower the voltage, and gives up 102 kW of active power/);
  });

  it('cuts the output of an array the same way in the combined study', () => {
    const study = ibr.runIBRStudy({ resourceType: 'pv', sRated_kVA: 1000, vLL_kV: 12.47, Pstc_kW: 1200, vBus_pu: 1.08 });
    assert.ok(Math.abs(study.pvOutput.qAC_kvar + 440) < 1e-6);
    assert.ok(Math.abs(study.pvOutput.pAC_kW - 897.998) < 0.001);
  });
});
