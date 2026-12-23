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
    assert.deepEqual(spectrumWarnings({}, '5:0'), [], 'none is an answer');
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

  it('leaves out a bank that is switched off, and names one on another voltage', () => {
    const off = buildFrequencyScanProjectInputs(scanDrawing({ rated_kvar: 250, state: 'open' }), at30Mva);
    assert.equal(off.inputs.capacitorBanks.length, 0);
    assert.match(off.warnings.join(' '), /C is switched off, so it was left out/);
    const far = buildFrequencyScanProjectInputs(scanDrawing({ rated_kvar: 250 }, [
      { id: 'T', type: 'transformer', volts_primary: 480, volts_secondary: 4160, kva: 1000, percent_z: 5, connections: [{ target: 'B2' }] },
      { id: 'B2', type: 'bus', subtype: 'Bus', baseKV: 4.16, volts: 4160, connections: [{ target: 'C2' }] },
      { id: 'C2', type: 'shunt_capacitor_bank', props: { rated_kvar: 600, rated_kv: 4.16 } },
    ], ['T']), at30Mva);
    assert.match(far.warnings.join(' '), /C2 is on 4\.16 kV, not on the 0\.48 kV of the scanned bus/);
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

  it('is not found twice where the tuning falls on a round order', () => {
    // 1 / sqrt(1 / 49 + 0.00005 / 1.5) = 6.99, just below the 7th. Rounding also showed a peak at 7.35.
    assert.deepEqual(scan(4.16, 1500, { kvar: 50, reactorPct: 100 / 49 }).map(item => [item.type, item.h]), [['parallel', 6.99], ['series', 7]]);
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

const { runNetworkHarmonics } = await import('../analysis/harmonicNetwork.mjs');
const { runHarmonics, runHarmonicsUnbalanced } = await import('../analysis/harmonics.js');
const { describeHarmonicNetwork, describeHarmonicSources } = await import('../analysis/answers/harmonicsAnswer.mjs');
const { buildAnswer } = await import('../analysis/answerModel.mjs');
const { setOneLine } = await import('../dataStore.mjs');

/**
 * A 500 HP drive on a 1500 kVA, 6% transformer: 600 A at 480 V, j0.009216 ohm, and 500 kvar on the bus.
 * Electrotek, https://powerquality.blog/2023/02/14/industrial-harmonic-filter-design/
 */
const driveSpectrum = '5:28 7:12 11:7 13:4';
const plant = ({ bank = null, xr = 0, harmonics = driveSpectrum, more = [] } = {}) => ({ activeSheet: 0, sheets: [{ name: 's', components: [
  { id: 'PCC', type: 'bus', subtype: 'Bus', busType: 'slack', baseKV: 0.48, z1: { r: xr ? 0.009216 / xr : 0, x: 0.009216 }, connections: [] },
  { id: 'D', type: 'load', subtype: 'VFD', harmonicSource: true, amps: 600, voltage: 480, baseKV: 0.48, scMVA: 25, xrRatio: 1000, harmonics, connections: [{ target: 'PCC' }] },
  ...(bank ? [{ id: 'C1', type: 'shunt_capacitor_bank', subtype: 'shunt_capacitor_bank', props: bank, connections: [{ target: bank.at || 'PCC' }] }] : []),
  ...more,
] }] });
const near = (actual, expected, share, what) => assert.ok(Math.abs(actual - expected) <= Math.abs(expected) * share, `${what}: ${actual} against ${expected}`);
const answerFor = drawing => buildAnswer(describeHarmonicNetwork(runNetworkHarmonics({ oneLine: drawing })));

describe('a capacitor bank on the drawing', () => {
  it('without one, the drive gives the published 7.73, 4.64, 4.25 and 2.87 V, 3.74%', () => {
    const { harmonics, voltageThdPct } = runNetworkHarmonics({ oneLine: plant() }).pcc;
    [[5, 7.73], [7, 4.64], [11, 4.25], [13, 2.87]].forEach(([order, volts]) => near(harmonics[order].voltageV, volts, 0.005, `order ${order}`));
    near(voltageThdPct, 3.74, 0.005, 'total');
    assert.equal(answerFor(plant()).headline, 'Voltage distortion is within the limit at the supply and at the only bus.');
  });

  it('500 kvar multiplies each order by 1 / (1 - h² / 50) and breaks the limit, as published', () => {
    // Xc = 480² / 500e3 = 0.4608 ohm, 50 times the source, so the resonance is at order 7.07 (published 7.08).
    const network = runNetworkHarmonics({ oneLine: plant({ bank: { rated_kvar: 500, rated_kv: 0.48 } }) });
    [[5, 7.7414 / (1 - 25 / 50)], [7, 4.6449 / (1 - 49 / 50)], [11, 4.2577 / (121 / 50 - 1)], [13, 2.8754 / (169 / 50 - 1)]]
      .forEach(([order, volts]) => near(network.pcc.harmonics[order].voltageV, volts, 0.001, `order ${order}`));
    // Published: 11.5%, by a simulation whose damping isn't stated. By hand the 5th alone is 15.48 V, 5.6%. The app leaves
    // out the damping of the loads, so it is above that: about 540 kW beside the drive would give 11.5%.
    for (const xr of [5, 10, 50]) {
      const answer = answerFor(plant({ xr, bank: { rated_kvar: 500, rated_kv: 0.48 } }));
      assert.ok(answer.measures[0].value > 11.5);
      assert.equal(answer.status, 'fail');
      assert.match(answer.notes.join(' '), /1 capacitor bank is included/);
    }
    // The current into the supply is the amplified one: 0.12 x 600 A / (1 - 49 / 50) = 3600 A.
    near(network.pcc.harmonics[7].currentA, 3600, 0.001, 'current of the 7th');
  });

  it('agrees with nodal equations for a bank and a drive at the ends of two feeders', () => {
    // Bus voltages from Y V = I with buses PCC, A (drive) and B (bank), solved here by elimination.
    const [zs, za, zb] = [[0.0005, 0.009216], [0.002, 0.004], [0.001, 0.003]];
    const mul = (p, q) => [p[0] * q[0] - p[1] * q[1], p[0] * q[1] + p[1] * q[0]];
    const inv = p => { const m = p[0] ** 2 + p[1] ** 2; return [p[0] / m, -p[1] / m]; };
    const plus = (...items) => items.reduce((sum, item) => [sum[0] + item[0], sum[1] + item[1]]);
    const minus = p => [-p[0], -p[1]];
    const at = (h, z) => inv([z[0], z[1] * h]);
    const drawing = plant({ bank: { rated_kvar: 300, rated_kv: 0.48, reactor_pct: 7, detuned: false, at: 'B' } });
    const [pcc, drive] = drawing.sheets[0].components;
    pcc.z1 = { r: zs[0], x: zs[1] };
    pcc.connections = [{ target: 'A', impedance: { r: za[0], x: za[1] } }, { target: 'B', impedance: { r: zb[0], x: zb[1] } }];
    drive.connections = [{ target: 'A' }];
    drawing.sheets[0].components.push(...['A', 'B'].map(id => ({ id, type: 'bus', subtype: 'Bus', busType: 'PQ', baseKV: 0.48, connections: [] })));
    const { buses } = runNetworkHarmonics({ oneLine: drawing });
    for (const [h, percent] of [[5, 28], [7, 12], [11, 7], [13, 4]]) {
      const [ys, ya, yb] = [at(h, zs), at(h, za), at(h, zb)];
      const yc = [0, (h * 300e3) / 480 ** 2];
      const amps = [(600 * percent) / 100, 0];
      // B: (yb + yc) Vb = yb Vp. A: ya Va = ya Vp + I. PCC: (ys + ya + yb) Vp - ya Va - yb Vb = 0.
      const vb = mul(yb, inv(plus(yb, yc)));
      const vp = mul(amps, inv(plus(ys, yb, minus(mul(yb, vb)))));
      const va = plus(vp, mul(amps, inv(ya)));
      near(buses.PCC.harmonics[h].voltageV, Math.hypot(...vp), 1e-4, `PCC order ${h}`);
      near(buses.A.harmonics[h].voltageV, Math.hypot(...va), 1e-4, `A order ${h}`);
      near(buses.B.harmonics[h].voltageV, Math.hypot(...mul(vb, vp)), 1e-4, `B order ${h}`);
    }
  });

  it('a 7% reactor lowers the 5th, and 600 V units count with 64% of their kvar', () => {
    const fifth = bank => runNetworkHarmonics({ oneLine: plant({ bank }) }).pcc.harmonics[5].voltageV;
    assert.ok(fifth({ rated_kvar: 500, rated_kv: 0.48, detuned: true, reactor_pct: 7 }) < 7.74);
    near(fifth({ rated_kvar: 500, rated_kv: 0.6 }), 7.7414 / (1 - (25 * 0.64) / 50), 0.001, '320 kvar');
  });

  it('never passes with a bank that is incomplete, and says why', () => {
    for (const [bank, why] of [
      [{ rated_kv: 0.48 }, /The capacitor bank C1 has no rated kvar/],
      [{ rated_kvar: 500, rated_kv: 13.8 }, /C1 is rated 13\.8 kV, which doesn’t fit its 0\.48 kV bus/],
      [{ rated_kvar: 500, detuned: true }, /C1 has a detuned reactor without a percent or a tuning frequency/],
    ]) {
      const answer = answerFor(plant({ bank }));
      assert.deepEqual([answer.status, answer.label], ['na', 'Not checked']);
      assert.match(answer.headline, why);
      setOneLine(plant({ bank }));
      const sources = runHarmonics();
      assert.deepEqual([sources.D.vthd, sources.D.warning], [null, null]);
      assert.match(sources.D.requiredInputs[0], why);
      assert.equal(buildAnswer(describeHarmonicSources(sources)).status, 'na');
    }
  });

  it('counts beside a single source too, and not when it is switched off', () => {
    const alone = drawing => { setOneLine(drawing); return runHarmonics().D.vthd; };
    const bank = { rated_kvar: 500, rated_kv: 0.48 };
    near(alone(plant()), 3.74, 0.01, 'no bank');
    assert.ok(alone(plant({ bank })) > 11.5);
    const off = [{ id: 'S', type: 'switch', props: { state: 'open' }, connections: [{ target: 'PCC' }] }];
    near(alone(plant({ bank: { ...bank, at: 'S' }, more: off })), 3.74, 0.01, 'behind an open switch');
    near(runNetworkHarmonics({ oneLine: plant({ bank: { ...bank, at: 'S' }, more: off }) }).pcc.voltageThdPct, 3.74, 0.005, 'network, behind an open switch');
    near(runNetworkHarmonics({ oneLine: plant({ bank: { ...bank, service_status: 'out_of_service' } }) }).pcc.voltageThdPct, 3.74, 0.005, 'out of service');
  });
});

describe('a harmonic source without a readable spectrum', () => {
  it('is no pass', () => {
    assert.equal(answerFor(plant({ harmonics: '5th 28%, 7th 12%' })).status, 'na');
    const second = { id: 'E', type: 'load', harmonicSource: true, amps: 10, baseKV: 0.48, harmonics: '', connections: [{ target: 'PCC' }] };
    const answer = answerFor(plant({ more: [second] }));
    assert.equal(answer.label, 'Partly checked');
    assert.match(answer.coverage.text, /1 of 2 harmonic sources was checked/);
    setOneLine(plant({ harmonics: '5:28, 7 12' }));
    assert.equal(runHarmonics().D.vthd, null);
  });
});

describe('the neutral of an unbalanced load', () => {
  // Grady, sections 3.8 and 5.2: the three phase currents return through the neutral, and an unbalanced harmonic of any
  // order has a zero sequence part. https://web.ecs.baylor.edu/faculty/grady/understanding_power_system_harmonics_grady_april_2012.pdf
  const neutral = spectra => {
    setOneLine({ activeSheet: 0, sheets: [{ name: 'n', components: [{ id: 'P', type: 'load', harmonicSource: true, voltage: 208, amps: 100, scMVA: 10, ...spectra }] }] });
    return runHarmonicsUnbalanced().P.neutral;
  };
  it('carries the 5th of one phase whole: 40% of 100 A is 40 A', () => {
    const result = neutral({ harmonicsA: '5:40', harmonicsB: '5:0', harmonicsC: '5:0' });
    assert.deepEqual([result.rms_amps, result.dominant_order], [40, 5]);
  });
  it('carries what is left of unequal phases, like the phasor sum', () => {
    // 40, 30 and 20 A at 0, 120 and 240 degrees: sqrt(1600 + 900 + 400 - 1200 - 600 - 800) = 17.32 A.
    assert.equal(neutral({ harmonicsA: '7:40', harmonicsB: '7:30', harmonicsC: '7:20' }).rms_amps, 17.32);
  });
  it('still gives the published balanced cases: 80% 3rd is 240% (Grady), 30% 3rd is 90 A (Schneider), and no 5th', () => {
    assert.equal(neutral({ harmonics: '3:80' }).ithd_pct_of_phase, 240);
    assert.equal(neutral({ harmonics: '3:30, 5:20' }).rms_amps, 90);
  });
});

const { runCapacitorBankAnalysis } = await import('../analysis/capacitorBank.mjs');

describe('the reactor for a capacitor bank', () => {
  // Schneider, https://www.electrical-installation.org/enwiki/Possible_solutions_for_power-system_harmonics: tuned "below the
  // lowest harmonic frequency present in the system"; https://www.lk-ea.com/blogs/detuned-filters/: 3rd 14%, 5th 7%.
  const reactor = dominantHarmonics => runCapacitorBankAnalysis({ pKw: 2000, pfExisting: 0.75, pfTarget: 0.95, voltageKv: 4.16, kvaScMva: 25, dominantHarmonics }).detuning;
  it('is 14% when the 3rd is present, whatever order the bank is near', () => {
    // 1200 kvar on 25 MVA resonates at 4.56. With 14%: 1 / sqrt(0.14 + 0.048) = 2.31. With 5.67% it would be 3.09, on the 3rd.
    const { detuningPct, rationale } = reactor([3, 5, 7]);
    assert.equal(detuningPct, 14);
    assert.match(rationale, /at order 2\.3\./);
  });
  it('is as before without a 3rd', () => {
    const { detuningPct, rationale } = reactor([5, 7]);
    assert.equal(detuningPct, 5.67);
    assert.match(rationale, /at order 3\.1\./);
  });
});

describe('the battery', () => {
  it('loses the square root of the round trip one way, and the page prints that formula', async () => {
    // HOMER: "the storage discharge efficiency is equal to the square root of the storage round-trip efficiency",
    // https://support.ul-renewables.com/homer-manual-grid/battery_discharge_efficiency.html. sqrt(0.92) = 0.9592.
    const at = mode => ibr.bessDispatch({ sRated_kW: 1000, sRated_kVA: 1100, soc_pct: 50, mode, roundTripEff: 0.92 }).pAC_kW;
    assert.deepEqual([at('discharge'), at('charge')].map(Math.round), [959, -1043]);
    const { readFile } = await import('node:fs/promises');
    const page = await readFile(new URL('../ibr.html', import.meta.url), 'utf8');
    assert.match(page, /P<sub>setpoint<\/sub> &times; &radic;&eta;<sub>rt<\/sub>/);
    assert.match(page, /P<sub>setpoint<\/sub> \/ &radic;&eta;<sub>rt<\/sub>/);
  });
});
