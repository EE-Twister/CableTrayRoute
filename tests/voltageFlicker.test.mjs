import assert from 'node:assert/strict';
import {
  calcVoltageDip,
  allowedRatePerHour,
  allowedStepPercent,
  pstOfSteps,
  pltFromPst,
  classifyFlickerRisk,
  runVoltageFlickerStudy,
  PST_LIMIT,
  PLT_LIMIT,
  PST_PASS_THRESHOLD,
  PLT_OBSERVATION_PERIODS,
} from '../analysis/voltageFlicker.mjs';
import { describeVoltageFlicker } from '../analysis/answers/voltageFlickerAnswer.mjs';
import { motorStartStep } from '../analysis/motorStartStep.mjs';
import { buildVoltageFlickerProjectInputs } from '../analysis/projectIntegration.mjs';

// ---------------------------------------------------------------------------
// Helper
// ---------------------------------------------------------------------------
function baseInputs(overrides = {}) {
  return {
    systemKva: 50000,
    xrRatio: 10,
    loadSteps: [{ label: 'Arc Furnace', loadKw: 5000, repetitionsPerHour: 120 }],
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Module constants
// ---------------------------------------------------------------------------
(function testConstants() {
  assert.equal(PST_PASS_THRESHOLD, 0.8, 'planning level = 0.8');
  assert.equal(PST_LIMIT, 1.0, 'mandatory limit = 1.0');
  assert.equal(PLT_OBSERVATION_PERIODS, 12, '12 × 10-min periods in 2-hr Plt');
})();

// ---------------------------------------------------------------------------
// calcVoltageDip
// ---------------------------------------------------------------------------
(function testCalcVoltageDip() {
  // Basic: ΔV% = (loadKw / systemKva) × 100
  const { deltaVPercent, dipPu } = calcVoltageDip(5000, 50000);
  assert.ok(Math.abs(deltaVPercent - 10) < 0.001, 'ΔV% = (5000/50000)×100 = 10%');
  assert.ok(Math.abs(dipPu - 0.1) < 0.0001, 'dipPu = 0.1 pu');

  // Scale check: doubling load doubles dip
  const { deltaVPercent: dv2 } = calcVoltageDip(10000, 50000);
  assert.ok(Math.abs(dv2 - 20) < 0.001, 'doubling load doubles ΔV%');

  // Strong source (large S_sc) gives small dip
  const { deltaVPercent: dvStrong } = calcVoltageDip(1000, 1000000);
  assert.ok(dvStrong < 0.2, 'strong source gives small voltage dip');

  // xrRatio default parameter accepted without error
  const r = calcVoltageDip(1000, 50000, 5);
  assert.ok(r.deltaVPercent > 0, 'custom xrRatio accepted');

  // Validation errors
  assert.throws(() => calcVoltageDip(0, 50000), /loadKw must be greater than zero/, 'zero loadKw throws');
  assert.throws(() => calcVoltageDip(-100, 50000), /loadKw must be greater than zero/, 'negative loadKw throws');
  assert.throws(() => calcVoltageDip(1000, 0), /systemKva must be greater than zero/, 'zero systemKva throws');
  assert.throws(() => calcVoltageDip(1000, 50000, -1), /xrRatio must be a positive number/, 'negative xrRatio throws');
})();

// ---------------------------------------------------------------------------
// Pst of steps: IEC 61000-3-3 clause 4.2.3 with the constant 2.4 of the D-A-CH-CZ Technical Rules, and the published curve
// ---------------------------------------------------------------------------
(function testPstOfSteps() {
  // Published points where Pst is 1 (230 V, 50 Hz lamp), as printed in the Fluke 5520A PQ Option manual, table 6, and the
  // lowest point of the curve, 0.29% at 1052 a minute. No point may come out below 1, nor far above it.
  for (const [perMinute, change] of [[1, 2.724], [2, 2.211], [7, 1.459], [39, 0.906], [110, 0.725], [1052, 0.29]]) {
    const pst = pstOfSteps(change, perMinute * 60);
    assert.ok(pst >= 1 && pst < 1.16, `${change}% at ${perMinute} a minute gives ${pst}`);
  }
  assert.ok(pstOfSteps(0.402, 1620 * 60) >= 1, 'past its lowest point the curve isn\'t used to allow more');
  // 1.5% three times a minute: 1.5 · (2.4 · 30 / 600)^(1/3.2) = 1.5 · 0.5155 = 0.773.
  assert.ok(Math.abs(pstOfSteps(1.5, 180) - 0.776) < 0.006, `got ${pstOfSteps(1.5, 180)}`);
  // It is linear in the step, and half as many changes lower it by about 20%: 0.5^(1/3.2) = 0.805.
  assert.ok(Math.abs(pstOfSteps(2, 120) - 2 * pstOfSteps(1, 120)) < 0.002);
  assert.ok(Math.abs(pstOfSteps(4, 15) / pstOfSteps(4, 30) - 0.805) < 0.002);
  // A rare start and its return still fall in one ten minutes: (2.4 · 2 / 600)^(1/3.2) = 0.221 for 1%, however rare.
  assert.equal(pstOfSteps(1, 6), 0.221);
  assert.equal(pstOfSteps(1, 0.01), 0.221);
  // The curve and its inverse agree, a step above 4.5% is too much even once, and one of 0.29% never is.
  assert.ok(Math.abs(allowedRatePerHour(allowedStepPercent(240)) - 240) < 1e-6);
  assert.equal(allowedRatePerHour(4.6), null);
  assert.equal(allowedRatePerHour(0.29), Infinity);
  // The curve never rises with the rate.
  for (let rate = 0.1; rate < 1e6; rate *= 1.1) assert.ok(allowedStepPercent(rate * 1.1) <= allowedStepPercent(rate) + 1e-12, `at ${rate}`);
})();

(function testArcFurnaceRates() {
  // 0.42% five times a second. The formula alone, held at one change a second, gave 0.55 and a pass. The curve allows 0.46%.
  const result = runVoltageFlickerStudy({ systemKva: 1e6, xrRatio: 10, loadPowerFactor: 0.8, loadSteps: [{ label: 'Furnace', loadKw: 5000, repetitionsPerHour: 18000 }] });
  assert.ok(result.combinedPst > 0.9, `got ${result.combinedPst}`);
  assert.ok(result.warnings.some(warning => /published flicker curve/.test(warning)));
})();

(function testStepsAddUp() {
  // Two equal steps are like one at twice the rate.
  const step = { label: 'Motor', loadKw: 1000, repetitionsPerHour: 60 };
  const both = runVoltageFlickerStudy(baseInputs({ loadSteps: [step, { ...step, label: 'Second' }] }));
  const doubled = runVoltageFlickerStudy(baseInputs({ loadSteps: [{ ...step, repetitionsPerHour: 120 }] }));
  assert.ok(Math.abs(both.combinedPst - doubled.worstPst) < 0.005, `${both.combinedPst} and ${doubled.worstPst}`);
  assert.ok(both.combinedPst > both.worstPst);
  // Rare steps are not all put in the same ten minutes.
  const rare = runVoltageFlickerStudy(baseInputs({ loadSteps: Array(5).fill({ ...step, repetitionsPerHour: 0.1 }) }));
  assert.equal(rare.combinedPst, rare.worstPst);
})();

// ---------------------------------------------------------------------------
// pltFromPst
// ---------------------------------------------------------------------------
(function testPltFromPst() {
  // Constant series: Plt = Pst
  const plt1 = pltFromPst([1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0]);
  assert.ok(Math.abs(plt1 - 1.0) < 0.001, '12 equal Pst values → Plt = same value');

  // Single value: Plt = that value
  const plt2 = pltFromPst([0.85]);
  assert.ok(Math.abs(plt2 - 0.85) < 0.001, 'single Pst value → Plt = that value');

  // All zeros → Plt = 0
  const plt3 = pltFromPst([0, 0, 0]);
  assert.ok(plt3 === 0, 'all-zero Pst values → Plt = 0');

  // Dominant high value drives Plt up
  const plt4 = pltFromPst([0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 5.0]);
  assert.ok(plt4 > 1.0, 'one high Pst drives Plt above 1.0 even when others are low');

  // cube-root of mean cube: [2, 2, 2] → Plt = 2
  const plt5 = pltFromPst([2, 2, 2]);
  assert.ok(Math.abs(plt5 - 2) < 0.001, 'uniform array [2,2,2] → Plt = 2');

  // Validation
  assert.throws(() => pltFromPst([]), /non-empty array/, 'empty array throws');
  assert.throws(() => pltFromPst([0.5, -0.1]), /invalid entry/, 'negative Pst throws');
})();

// ---------------------------------------------------------------------------
// classifyFlickerRisk
// ---------------------------------------------------------------------------
(function testClassifyFlickerRisk() {
  assert.equal(classifyFlickerRisk(0.0),  'pass',     '0.0 → pass');
  assert.equal(classifyFlickerRisk(0.5),  'pass',     '0.5 → pass');
  assert.equal(classifyFlickerRisk(0.8),  'pass',     '0.8 (boundary) → pass');
  assert.equal(classifyFlickerRisk(0.81), 'marginal', '0.81 → marginal');
  assert.equal(classifyFlickerRisk(1.0),  'marginal', '1.0 (boundary) → marginal');
  assert.equal(classifyFlickerRisk(1.01), 'fail',     '1.01 → fail');
  assert.equal(classifyFlickerRisk(2.5),  'fail',     '2.5 → fail');
  assert.equal(classifyFlickerRisk(50),   'fail',     '50 → fail');
})();

// ---------------------------------------------------------------------------
// runVoltageFlickerStudy — result structure
// ---------------------------------------------------------------------------
(function testRunStructure() {
  const result = runVoltageFlickerStudy(baseInputs());

  assert.ok(Array.isArray(result.loadStepResults), 'loadStepResults is an array');
  assert.equal(result.loadStepResults.length, 1, 'one step → one result');
  assert.ok(Number.isFinite(result.worstPst), 'worstPst is a finite number');
  assert.ok(['pass', 'marginal', 'fail'].includes(result.worstPstRisk), 'worstPstRisk is a valid category');
  assert.ok(Number.isFinite(result.plt), 'plt is a finite number');
  assert.ok(['pass', 'marginal', 'fail'].includes(result.pltRisk), 'pltRisk is a valid category');
  assert.ok(Array.isArray(result.warnings), 'warnings is an array');
  assert.ok(typeof result.timestamp === 'string', 'timestamp is a string');

  // Per-step fields
  const step = result.loadStepResults[0];
  assert.ok('label'               in step, 'step has label');
  assert.ok('loadKw'              in step, 'step has loadKw');
  assert.ok('repetitionsPerHour'  in step, 'step has repetitionsPerHour');
  assert.ok('deltaVPercent'       in step, 'step has deltaVPercent');
  assert.ok('pst'                 in step, 'step has pst');
  assert.ok('pstRisk'             in step, 'step has pstRisk');
  assert.ok('pstLimitPct'         in step, 'step has pstLimitPct');
})();

// ---------------------------------------------------------------------------
// runVoltageFlickerStudy — worst-case aggregation
// ---------------------------------------------------------------------------
(function testRunWorstCase() {
  const result = runVoltageFlickerStudy(baseInputs({
    loadSteps: [
      { label: 'Small', loadKw: 500,  repetitionsPerHour: 5   },
      { label: 'Large', loadKw: 8000, repetitionsPerHour: 120 },
    ],
  }));

  assert.equal(result.loadStepResults.length, 2, 'two steps → two results');
  const largePst = result.loadStepResults[1].pst;
  const smallPst = result.loadStepResults[0].pst;
  assert.ok(largePst > smallPst, 'larger load produces larger Pst');
  assert.ok(Math.abs(result.worstPst - largePst) < 0.001, 'worstPst equals the larger step Pst');
})();

// ---------------------------------------------------------------------------
// runVoltageFlickerStudy — pstLimitPct computation
// ---------------------------------------------------------------------------
(function testPstLimitPct() {
  const result = runVoltageFlickerStudy(baseInputs({
    loadSteps: [{ label: 'Test', loadKw: 1000, repetitionsPerHour: 10 }],
  }));
  const step = result.loadStepResults[0];
  const expected = Math.round((step.pst / PST_LIMIT) * 100 * 10) / 10;
  assert.ok(Math.abs(step.pstLimitPct - expected) < 0.2, `pstLimitPct = (pst/${PST_LIMIT})×100 (got ${step.pstLimitPct}, expected ${expected})`);
})();

// ---------------------------------------------------------------------------
// runVoltageFlickerStudy — measured Pst series for Plt
// ---------------------------------------------------------------------------
(function testMeasuredPstSeries() {
  const pstSeries = [0.7, 0.8, 0.9, 0.85, 0.75, 0.95, 0.88, 0.82, 0.78, 0.91, 0.86, 0.84];
  const result = runVoltageFlickerStudy(baseInputs({ pstSeriesForPlt: pstSeries }));
  assert.equal(result.pltSource, 'measured', 'pltSource = measured when series provided');
  // Plt should be cube-root of mean cube of the series
  const expected = Math.cbrt(pstSeries.reduce((s, p) => s + p ** 3, 0) / pstSeries.length);
  assert.ok(Math.abs(result.plt - expected) < 0.005, `Plt matches manual calculation (got ${result.plt}, expected ${expected.toFixed(3)})`);
})();

// ---------------------------------------------------------------------------
// runVoltageFlickerStudy — conservative Plt estimate (no series)
// ---------------------------------------------------------------------------
(function testEstimatedPlt() {
  const result = runVoltageFlickerStudy(baseInputs());
  assert.equal(result.pltSource, 'estimated', 'pltSource = estimated when no series given');
  assert.ok(result.warnings.some(w => /Plt is estimated/i.test(w)), 'warning emitted for estimated Plt');
  assert.ok(Math.abs(result.plt - result.worstPst) < 0.005, 'estimated Plt = worstPst (single-value cube-root)');
})();

// ---------------------------------------------------------------------------
// runVoltageFlickerStudy — validation errors
// ---------------------------------------------------------------------------
(function testValidationErrors() {
  assert.throws(
    () => runVoltageFlickerStudy({ ...baseInputs(), systemKva: 0 }),
    /systemKva must be greater than zero/,
    'zero systemKva throws'
  );

  assert.throws(
    () => runVoltageFlickerStudy({ ...baseInputs(), systemKva: -100 }),
    /systemKva must be greater than zero/,
    'negative systemKva throws'
  );

  assert.throws(
    () => runVoltageFlickerStudy({ ...baseInputs(), xrRatio: -1 }),
    /xrRatio must be a positive number/,
    'negative xrRatio throws'
  );

  assert.throws(
    () => runVoltageFlickerStudy({ ...baseInputs(), loadSteps: [] }),
    /loadSteps must be a non-empty array/,
    'empty loadSteps throws'
  );

  assert.throws(
    () => runVoltageFlickerStudy({ ...baseInputs(), loadSteps: [{ label: 'x', loadKw: 0, repetitionsPerHour: 10 }] }),
    /loadKw must be greater than zero/,
    'zero loadKw throws'
  );

  assert.throws(
    () => runVoltageFlickerStudy({ ...baseInputs(), loadSteps: [{ label: 'x', loadKw: 1000, repetitionsPerHour: -5 }] }),
    /repetitionsPerHour must be greater than zero/,
    'negative repetitionsPerHour throws'
  );

  assert.throws(
    () => runVoltageFlickerStudy({ ...baseInputs(), pstSeriesForPlt: [0.5, -0.1] }),
    /invalid value/,
    'negative Pst in series throws'
  );
})();

console.log('✓ voltage flicker tests passed');

// ---------------------------------------------------------------------------
// Review regressions: network-angle voltage change and Plt limit
// ---------------------------------------------------------------------------
(function testVoltageChangeUsesSourceAndLoadAngles() {
  // Independent form: d = (dP*R + dQ*X) / V^2 with R = Z cos(psi), X = Z sin(psi), Z = V^2/Ssc
  const dP = 1000, Ssc = 50000, xr = 10, pf = 0.9;
  const dQ = dP * Math.tan(Math.acos(pf));
  const cosPsi = 1 / Math.sqrt(1 + xr * xr);
  const sinPsi = xr * cosPsi;
  const expected = ((dP * cosPsi + dQ * sinPsi) / Ssc) * 100;
  const { deltaVPercent } = calcVoltageDip(dP, Ssc, xr, pf);
  assert.ok(Math.abs(deltaVPercent - expected) < 1e-3, `ΔV ${deltaVPercent} vs ${expected}`);

  // A resistive step on a stiff X/R = 10 source changes the voltage ~10x less than dP/Ssc
  const resistive = calcVoltageDip(1000, 50000, 10, 1).deltaVPercent;
  assert.ok(Math.abs(resistive - 2 * cosPsi) < 1e-3);
  // A motor start at pf 0.3 changes it ~3x more than dP/Ssc
  const motor = calcVoltageDip(1000, 50000, 10, 0.3).deltaVPercent;
  assert.ok(motor > 3 * 2 * 0.95 / 1.0 * 0.5 && motor > 6, `motor start ΔV ${motor}`);
  assert.throws(() => calcVoltageDip(1000, 50000, 10, 1.5), /powerFactor/);
  assert.throws(() => runVoltageFlickerStudy({ ...baseInputs(), loadPowerFactor: 0 }), /loadPowerFactor/);
})();

(function testStudyUsesLoadPowerFactorAndPltLimit() {
  const low = runVoltageFlickerStudy({ ...baseInputs(), loadPowerFactor: 0.3 });
  const high = runVoltageFlickerStudy({ ...baseInputs(), loadPowerFactor: 1 });
  assert.ok(low.loadStepResults[0].deltaVPercent > high.loadStepResults[0].deltaVPercent);
  // Plt limit is 0.65 (IEC 61000-3-3), not the Pst limit of 1.0
  assert.equal(PLT_LIMIT, 0.65);
  assert.equal(classifyFlickerRisk(0.7, PLT_LIMIT), 'fail');
  assert.equal(classifyFlickerRisk(0.6, PLT_LIMIT), 'marginal');
  assert.equal(classifyFlickerRisk(0.5, PLT_LIMIT), 'pass');
  const r = runVoltageFlickerStudy({ ...baseInputs(), pstSeriesForPlt: Array(12).fill(0.7) });
  assert.equal(r.pltRisk, 'fail');
  assert.ok(r.warnings.some(w => /long-term limit/.test(w)));
})();

(function testMotorStartIsNotTheRunningLoad() {
  // The review's pump: 20.217 kW at 0.85 runs at 23.78 kVA. Six times that is 142.7 kVA, at 0.3 that is 42.8 kW.
  const pump = { loadKw: 20.217, powerFactor: 0.85, voltageV: 480 };
  const typical = motorStartStep(pump);
  assert.deepEqual([Math.round(typical.kva * 10) / 10, typical.kw, typical.powerFactor, typical.how], [142.7, 42.81, 0.3, 'typical']);
  // 172 A at 480 V: 1.7321 x 480 x 172 / 1000 = 143.0 kVA, at the entered 0.35 that is 50.05 kW.
  const nameplate = motorStartStep({ ...pump, equipment: { motorLockedRotorCurrentA: '172', motorLockedRotorPowerFactor: '0.35' } });
  assert.deepEqual([nameplate.kw, nameplate.powerFactor, nameplate.how], [50.05, 0.35, 'nameplate']);
  assert.equal(motorStartStep({ ...pump, load: { loadType: 'Motor VFD' } }).kw, 20.217, 'a drive ramps it up');

  const { inputs, stepNote } = buildVoltageFlickerProjectInputs({ loads: [{ id: 'P-1', tag: 'P-1', description: 'Pump motor', loadType: 'Motor', kw: 20.217, ratingsBasis: 'input', powerFactor: 0.85, voltage: 480, phases: 3 }] });
  assert.deepEqual([inputs.loadSteps[0].loadKw, inputs.loadSteps[0].powerFactor, inputs.loadSteps[0].type], [42.81, 0.3, 'Motor Start']);
  assert.match(stepNote, /six times the running kVA/);
  // 142.7 kVA / 50,000 kVA x cos(atan 10 - acos 0.3) = 0.2854% x cos(84.29 - 72.54) = 0.2794%. The running load gave 0.0235%.
  const run = steps => runVoltageFlickerStudy({ systemKva: 50000, xrRatio: 10, loadPowerFactor: 0.9, loadSteps: steps });
  assert.ok(Math.abs(run(inputs.loadSteps).loadStepResults[0].deltaVPercent - 0.2794) < 2e-4);

  // A motor start at the running power factor is no clean pass, also in a result saved earlier.
  const old = describeVoltageFlicker(run([{ label: 'P-1', loadKw: 20.217, repetitionsPerHour: 10, type: 'Motor Start' }]));
  assert.equal(old.status, 'warn');
  assert.match(old.headline, /the start of P-1 was entered with a running power factor/);
  assert.match(describeVoltageFlicker(run(inputs.loadSteps)).headline, /^Flicker is not a problem here/);
})();
