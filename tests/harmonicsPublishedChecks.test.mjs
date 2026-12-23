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

const { buildFrequencyScanProjectInputs } = await import('../analysis/frequencyScanProjectInputs.mjs');
const { runFrequencyScan } = await import('../analysis/frequencyScan.mjs');

/** One 480 V bus at 30 MVA with a capacitor bank, and three 100 hp motors. EC&M, https://www.ecmweb.com/archive/power-factor-correction-and-harmonic-resonance-volatile-mix */
const scanDrawing = (bank, extra = [], feeds = []) => ({ activeSheet: 0, sheets: [{ name: 's', components: [
  { id: 'U', type: 'utility_source', subtype: 'utility_source', baseKV: 0.48, volts: 480, thevenin_mva: 30, connections: [{ target: 'B' }] },
  { id: 'B', type: 'bus', subtype: 'Bus', baseKV: 0.48, volts: 480, connections: [{ target: 'C' }, ...feeds.map(target => ({ target }))] },
  { id: 'C', type: 'shunt_capacitor_bank', subtype: 'shunt_capacitor_bank', baseKV: 0.48, volts: 480, props: bank },
  ...extra,
] }] });
const at30Mva = { shortCircuit: { B: { threePhaseKA: 30 / Math.sqrt(3) / 0.48, xrRatio: 10 } } };
const orderOf = inputs => runFrequencyScan(inputs).resonances.find(item => item.type === 'parallel').h;

describe('the project import of Frequency Scan', () => {
  it('puts no feeder in series with the source: 30 MVA and 250 kvar resonate near the 11th', () => {
    // sqrt(30000 / 250) = 10.95. EC&M: "near the 11th". The cables below the bus moved it to 5.26.
    const schedule = [1, 2, 3].map(i => ({ tag: `C${i}`, from_tag: 'B', to_tag: `M${i}`, length: 200, r_ohm_per_kft: 0.16, x_ohm_per_kft: 0.04 }));
    const drawnFeeders = [1, 2].flatMap(i => [
      { id: `W${i}`, type: 'cable', subtype: 'cable', props: { length_ft: 200, r_ohm_per_kft: 0.0216, x_ohm_per_kft: 0.015 }, connections: [{ target: `M${i}` }] },
      { id: `M${i}`, type: 'motor', subtype: 'motor', volts: 480, hp: 100 },
    ]);
    for (const [drawing, cables] of [[scanDrawing({ rated_kvar: 250 }), schedule], [scanDrawing({ rated_kvar: 250 }, drawnFeeders, ['W1', 'W2']), []]]) {
      const imported = buildFrequencyScanProjectInputs(drawing, at30Mva, cables);
      assert.deepEqual(imported.inputs.cables, []);
      assert.ok(Math.abs(orderOf(imported.inputs) - 10.95) < 0.05);
      assert.equal(runFrequencyScan(imported.inputs).resonances[0].risk, 'danger');
    }
  });

  it('takes a bank at the voltage of its bus: 600 V units give 64% on 480 V', () => {
    // (480 / 600)^2 = 0.64, so 250 kvar gives 160 and sqrt(30000 / 160) = 13.69.
    const imported = buildFrequencyScanProjectInputs(scanDrawing({ rated_kvar: 250, rated_kv: 0.6 }), at30Mva);
    assert.deepEqual(imported.inputs.capacitorBanks, [{ kvar: 160, label: 'C' }]);
    assert.ok(Math.abs(orderOf(imported.inputs) - 13.69) < 0.05);
    assert.deepEqual(imported.warnings, []);
    const wrong = buildFrequencyScanProjectInputs(scanDrawing({ rated_kvar: 250, rated_kv: 13.8 }), at30Mva);
    assert.equal(wrong.inputs.capacitorBanks[0].kvar, 250);
    assert.match(wrong.warnings.join(' '), /C is rated 13\.8 kV, which doesn’t fit its 0\.48 kV bus/);
  });

  it('turns a tuning frequency into a percent at the frequency of the project: 189 Hz at 50 Hz is 7%', () => {
    // 100 x (50 / 189)^2 = 7.0%, order 3.78 (Schneider guide). At 60 Hz the same 189 Hz is 10.08%.
    const reactor = hz => buildFrequencyScanProjectInputs(scanDrawing({ rated_kvar: 250, detuned: true, tuning_hz: 189 }), at30Mva, [], { siteFrequencyHz: hz }).inputs.filters[0].reactorPct;
    assert.deepEqual([reactor(50), reactor(60)], [7, 10.08]);
  });

  it('takes a cleared reactor box as no reactor', () => {
    const { inputs } = buildFrequencyScanProjectInputs(scanDrawing({ rated_kvar: 250, detuned: false, reactor_pct: 7 }), at30Mva);
    assert.deepEqual([inputs.filters.length, inputs.capacitorBanks.length], [0, 1]);
  });
});

describe('the resonance below a tuned filter', () => {
  const scan = (systemKv, scMva, filter) => runFrequencyScan({ systemKv, scMva, filters: [filter] }).resonances;
  /** Source h X in parallel with the filter h p Xc - Xc / h, so the peak is where h² (p + kvar / kVAsc) = 1. */
  const byHand = (scMva, { kvar, reactorPct }) => 1 / Math.sqrt(reactorPct / 100 + kvar / (scMva * 1000));

  it('matches the published 4.8 and 3.8 of a 16.2 Mvar bank at 24 kV and 16.85 kA', () => {
    // Electrotek PQS0702, https://powerquality.blog/2023/08/16/substation-resonance-and-harmonic-filter-application/
    const scMva = Math.sqrt(3) * 24 * 16.85;
    const peak = tuning => scan(24, scMva, { kvar: 16200, reactorPct: 100 / tuning ** 2 }).find(item => item.type === 'parallel').h;
    assert.deepEqual([peak(7).toFixed(1), peak(4.7).toFixed(1)], ['4.8', '3.8']);
  });

  it('is found for a filter that is small against the fault level', () => {
    // 50 kvar at 4.53% on 250 MVA: 1 / sqrt(0.0453 + 0.0002) = 4.69, 0.31 from the 5th.
    const [peak, trough] = scan(13.8, 250, { kvar: 50, reactorPct: 4.53 });
    assert.deepEqual([peak.type, peak.h, peak.risk], ['parallel', 4.69, 'danger']);
    assert.deepEqual([trough.type, trough.h], ['series', 4.7]);
  });

  it('is found once, at the right order, for every ordinary single filter', () => {
    for (const [kv, scMva] of [[0.48, 20], [0.48, 65], [4.16, 100], [13.8, 250], [13.8, 500], [34.5, 1500]]) {
      for (const kvar of [10, 50, 200, 1200]) {
        for (const reactorPct of [4.53, 5.67, 7, 14]) {
          const peaks = scan(kv, scMva, { kvar, reactorPct }).filter(item => item.type === 'parallel');
          assert.equal(peaks.length, 1, `${kv} kV ${scMva} MVA ${kvar} kvar ${reactorPct}%`);
          assert.ok(Math.abs(peaks[0].h - byHand(scMva, { kvar, reactorPct })) < 0.05, `${kv} kV ${scMva} MVA ${kvar} kvar ${reactorPct}%: ${peaks[0].h}`);
        }
      }
    }
  });
});
