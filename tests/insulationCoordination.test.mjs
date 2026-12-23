import assert from 'node:assert/strict';
import {
  getStandardLevels,
  atmosphericCorrectionFactor,
  coordinationWithstandVoltage,
  protectiveMargin,
  surgeArresterMcov,
  temporaryOvervoltage,
  selectStandardBil,
  statisticalRiskOfFailure,
  insulationVerdict,
  voltageAtEquipment,
  runInsulationCoordinationStudy,
  IEC60071_RANGE_I,
  IEC60071_RANGE_II,
  TOV_FACTOR,
  MIN_PROTECTIVE_MARGIN_LI_PCT,
  MIN_PROTECTIVE_MARGIN_SI_PCT,
  SAFETY_FACTOR,
} from '../analysis/insulationCoordination.mjs';
import { describeInsulationCoordination } from '../analysis/answers/insulationCoordinationAnswer.mjs';

// ---------------------------------------------------------------------------
// Module constants
// ---------------------------------------------------------------------------
(function testConstants() {
  assert.equal(MIN_PROTECTIVE_MARGIN_LI_PCT, 20, 'LI margin requirement is 20%');
  assert.equal(MIN_PROTECTIVE_MARGIN_SI_PCT, 15, 'SI margin requirement is 15%');
  // ABB Switchgear Manual, chapter 4, and IEC 60071-2: "for internal insulation: Ks = 1.15, for external insulation: Ks = 1.05".
  assert.deepEqual(SAFETY_FACTOR, { internal: 1.15, external: 1.05 });
  assert.ok(IEC60071_RANGE_I.length >= 13, 'Range I has at least 13 entries');
  assert.ok(IEC60071_RANGE_II.length >= 6, 'Range II has at least 6 entries');
  assert.ok(Object.keys(TOV_FACTOR).includes('solidly_grounded'), 'TOV_FACTOR has solidly_grounded');
  assert.ok(Object.keys(TOV_FACTOR).includes('isolated'), 'TOV_FACTOR has isolated');
  console.log('✓ module constants');
})();

// ---------------------------------------------------------------------------
// getStandardLevels — Range I exact matches
// ---------------------------------------------------------------------------
(function testGetStandardLevels() {
  // Um = 145 kV — standard transformer class for 138 kV systems
  const r145 = getStandardLevels(145);
  assert.ok(r145, 'finds 145 kV entry');
  assert.equal(r145.um, 145, 'um = 145');
  assert.ok(r145.liwv.includes(550), '145 kV has 550 kV BIL option');
  assert.ok(r145.liwv.includes(650), '145 kV has 650 kV BIL option');
  assert.ok(r145.pfwv.includes(275), '145 kV has 275 kV PFWV option');
  assert.equal(r145.rangeII, false, '145 kV is Range I');

  // Um = 245 kV
  const r245 = getStandardLevels(245);
  assert.ok(r245.liwv.includes(1050), '245 kV has 1050 kV BIL');

  // Um = 72.5 kV
  const r72 = getStandardLevels(72.5);
  assert.equal(r72.liwv[0], 325, '72.5 kV BIL = 325 kV');
  assert.equal(r72.pfwv[0], 140, '72.5 kV PFWV = 140 kV rms');

  // Range II
  const r362 = getStandardLevels(362);
  assert.equal(r362.rangeII, true, '362 kV is Range II');
  assert.ok(r362.siwv.includes(850), '362 kV has 850 kV SIL');

  // Non-standard Um → next higher
  const rNext = getStandardLevels(150);
  assert.equal(rNext.um, 170, 'Um=150 (non-standard) maps to next higher Um=170');

  // Invalid input
  assert.throws(() => getStandardLevels(-1), /positive/, 'negative Um throws');
  console.log('✓ getStandardLevels');
})();

// ---------------------------------------------------------------------------
// atmosphericCorrectionFactor — IEC 60071-2 §3.3
// ---------------------------------------------------------------------------
(function testAtmosphericCorrection() {
  // Sea level → Ka = 1.0
  assert.equal(atmosphericCorrectionFactor(0), 1, 'Ka = 1.0 at sea level');

  // 1000 m, m = 1.0 → Ka = e^(1000/8150) ≈ 1.1290
  const ka1000 = atmosphericCorrectionFactor(1000, 1.0);
  assert.ok(ka1000 > 1.12 && ka1000 < 1.14, `Ka(1000m) ≈ 1.13, got ${ka1000}`);

  // 2000 m, m = 1.0 → Ka = e^(2000/8150) ≈ 1.2746
  const ka2000 = atmosphericCorrectionFactor(2000, 1.0);
  assert.ok(ka2000 > 1.27 && ka2000 < 1.29, `Ka(2000m) ≈ 1.27, got ${ka2000}`);

  // A lower exponent (a polluted insulator) corrects less.
  assert.ok(atmosphericCorrectionFactor(1000, 0.75) < ka1000);
  assert.ok(atmosphericCorrectionFactor(1000, 0.75) > 1.0);

  // Invalid inputs
  assert.throws(() => atmosphericCorrectionFactor(-10), /non-negative/, 'negative altitude throws');
  assert.throws(() => atmosphericCorrectionFactor(1000, 0), /positive/, 'zero exponent throws');
  console.log('✓ atmosphericCorrectionFactor');
})();

// ---------------------------------------------------------------------------
// coordinationWithstandVoltage — Ucw = Urp × Ks × Ka
// ---------------------------------------------------------------------------
(function testCoordinationWithstand() {
  // Urp = 416 kV, Ks = 1.15, Ka = 1.0 → Ucw = 478.4 kV
  const ucw = coordinationWithstandVoltage(416, 1.15, 1.0);
  assert.ok(Math.abs(ucw - 478.4) < 0.1, `Ucw = 478.4 kV, got ${ucw}`);

  // At altitude 1000m, Ka ≈ 1.129 → Ucw should be larger
  const ka = atmosphericCorrectionFactor(1000);
  const ucwAlt = coordinationWithstandVoltage(416, 1.15, ka);
  assert.ok(ucwAlt > ucw, 'altitude increases Ucw');

  // External insulation, Ks = 1.05
  const ucwStat = coordinationWithstandVoltage(416, 1.05, 1.0);
  assert.ok(ucwStat < ucw, 'external Ucw < internal Ucw');
  assert.ok(Math.abs(ucwStat - 436.8) < 0.5, `external Ucw ≈ 436.8, got ${ucwStat}`);

  // Invalid inputs
  assert.throws(() => coordinationWithstandVoltage(0, 1.15, 1.0), /greater than zero/);
  assert.throws(() => coordinationWithstandVoltage(416, 0.9, 1.0), /≥ 1.0/);
  assert.throws(() => coordinationWithstandVoltage(416, 1.15, 0.5), /≥ 1.0/);
  console.log('✓ coordinationWithstandVoltage');
})();

// ---------------------------------------------------------------------------
// protectiveMargin — Mp = (selected withstand/Ures − 1) × 100
// ---------------------------------------------------------------------------
(function testProtectiveMargin() {
  // Selected BIL = 550, Ures = 416 → Mp = 32.2% → PASS.
  const mp1 = protectiveMargin(550, 416, 'li');
  assert.ok(mp1.marginPct > 32 && mp1.marginPct < 33, `Mp ≈ 32.2%, got ${mp1.marginPct}`);
  assert.equal(mp1.pass, true, 'equipment-to-arrester margin ≥ 20% → PASS for LI');
  assert.equal(mp1.minMarginPct, 20, 'LI min margin = 20%');

  // Same BIL with a 500 kV arrester protective level gives only 10% → FAIL.
  const mp2 = protectiveMargin(550, 500, 'li');
  assert.equal(mp2.marginPct, 10);
  assert.equal(mp2.pass, false, 'margin < 20% → FAIL for LI');

  // Switching impulse — min margin = 15%
  const mp3 = protectiveMargin(900, 800, 'si');
  assert.ok(mp3.marginPct > 12 && mp3.marginPct < 13, `SI Mp ≈ 12.5%, got ${mp3.marginPct}`);
  assert.equal(mp3.pass, false, 'SI margin < 15% → FAIL');
  assert.equal(mp3.minMarginPct, 15, 'SI min margin = 15%');

  const mp4 = protectiveMargin(900, 750, 'si');
  assert.equal(mp4.pass, true, 'SI margin ≥ 15% → PASS');

  // Invalid inputs
  assert.throws(() => protectiveMargin(0, 416, 'li'), /greater than zero/);
  assert.throws(() => protectiveMargin(478, 0, 'li'), /greater than zero/);
  console.log('✓ protectiveMargin');
})();

// ---------------------------------------------------------------------------
// surgeArresterMcov — minimum MCOV by earthing type
// ---------------------------------------------------------------------------
(function testSurgeArresterMcov() {
  // Solidly earthed: MCOV ≥ Um / √3
  const m145solid = surgeArresterMcov(145, 'solidly_grounded');
  assert.ok(Math.abs(m145solid.mcovMinKv - 83.72) < 0.1, `MCOV = 83.7 kV, got ${m145solid.mcovMinKv}`);

  // Isolated: MCOV ≥ Um
  const m145iso = surgeArresterMcov(145, 'isolated');
  assert.equal(m145iso.mcovMinKv, 145, 'isolated MCOV = Um = 145 kV');

  // High resistance: same as isolated
  const m36hr = surgeArresterMcov(36, 'high_resistance');
  assert.equal(m36hr.mcovMinKv, 36, 'high-R MCOV = Um for Um=36 kV');

  // Low resistance: treated as effectively earthed
  const m72lr = surgeArresterMcov(72.5, 'low_resistance');
  assert.ok(m72lr.mcovMinKv < 72.5, 'low-R MCOV < Um');

  // Invalid
  assert.throws(() => surgeArresterMcov(0, 'solidly_grounded'), /greater than zero/);
  console.log('✓ surgeArresterMcov');
})();

// ---------------------------------------------------------------------------
// temporaryOvervoltage — TOV magnitude by earthing type
// ---------------------------------------------------------------------------
(function testTemporaryOvervoltage() {
  // Solidly earthed: the healthy phases rise by up to 1.4 during an earth fault (Hinrichsen, Metal-Oxide Surge Arrester
  // Fundamentals 2024, hst.tu-darmstadt.de: "earth-fault factor k ≤ 1.4"). 1.4 x 145 / √3 = 117.2 kV.
  const tov145 = temporaryOvervoltage(145, 'solidly_grounded');
  assert.ok(Math.abs(tov145.tovKvRms - 117.2) < 0.1, `TOV rms ≈ 117.2 kV, got ${tov145.tovKvRms}`);
  assert.equal(tov145.factor, 1.4, 'solidly earthed factor = 1.4');
  // A neutral resistor doesn't hold the healthy phases down, so never less than solidly earthed.
  assert.equal(temporaryOvervoltage(145, 'low_resistance').factor, 1.73);

  // Isolated (factor 1.73): TOV = Um
  const tov145iso = temporaryOvervoltage(145, 'isolated');
  assert.ok(tov145iso.tovKvRms > 144 && tov145iso.tovKvRms < 146, `TOV ≈ Um for isolated`);
  assert.equal(tov145iso.factor, 1.73, 'isolated factor = 1.73');

  // Peak = rms × √2
  assert.ok(Math.abs(tov145.tovKvPeak - tov145.tovKvRms * Math.sqrt(2)) < 0.01, 'peak = rms × √2');

  // Invalid Um
  assert.throws(() => temporaryOvervoltage(-1, 'solidly_grounded'), /greater than zero/);
  console.log('✓ temporaryOvervoltage');
})();

// ---------------------------------------------------------------------------
// selectStandardBil — lowest BIL ≥ Ucw from IEC table
// ---------------------------------------------------------------------------
(function testSelectStandardBil() {
  // Um = 145 kV, Ucw = 478.4 → lowest BIL ≥ 478.4 is 550 kV
  const r = selectStandardBil(145, 478.4);
  assert.equal(r.selectedBilKv, 550, 'selected BIL = 550 kV');
  assert.ok(r.availableBilKv.includes(550), 'available includes 550');
  assert.ok(r.availableBilKv.includes(650), 'available includes 650');

  // Ucw very high → no standard BIL found
  const rHigh = selectStandardBil(145, 9999);
  assert.equal(rHigh.selectedBilKv, null, 'no BIL for Ucw=9999 kV');

  // Ucw below lowest BIL → lowest BIL is selected
  const rLow = selectStandardBil(145, 100);
  assert.equal(rLow.selectedBilKv, 550, 'lowest BIL selected when Ucw < all options');

  // Range I — Um = 72.5 kV: only one BIL option (325 kV)
  const r72 = selectStandardBil(72.5, 300);
  assert.equal(r72.selectedBilKv, 325, '72.5 kV → 325 kV BIL');
  console.log('✓ selectStandardBil');
})();

// ---------------------------------------------------------------------------
// statisticalRiskOfFailure — Gaussian convolution approximation
// ---------------------------------------------------------------------------
(function testStatisticalRisk() {
  // When mean overvoltage << BIL, risk should be very low
  const lowRisk = statisticalRiskOfFailure({
    meanOvervoltageKv: 300,
    covStress: 0.20,
    selectedWithstandKv: 650,
    covWithstand: 0.03,
    stressClass: 'li',
  });
  assert.ok(lowRisk.riskOfFailure < 1e-4, `low risk < 1e-4, got ${lowRisk.riskOfFailure}`);
  assert.ok(Number.isFinite(lowRisk.u50) && lowRisk.u50 > 0, 'u50 is positive finite');

  // When mean ≈ withstand, risk should be higher
  const highRisk = statisticalRiskOfFailure({
    meanOvervoltageKv: 600,
    covStress: 0.15,
    selectedWithstandKv: 650,
    covWithstand: 0.03,
    stressClass: 'li',
  });
  assert.ok(highRisk.riskOfFailure > lowRisk.riskOfFailure, 'higher stress → higher risk');

  // Risk is between 0 and 1
  assert.ok(lowRisk.riskOfFailure >= 0 && lowRisk.riskOfFailure <= 1, 'risk ∈ [0,1]');

  // Invalid inputs
  assert.throws(() => statisticalRiskOfFailure({
    meanOvervoltageKv: 0, covStress: 0.2, selectedWithstandKv: 650, covWithstand: 0.03,
  }), /greater than zero/);
  assert.throws(() => statisticalRiskOfFailure({
    meanOvervoltageKv: 300, covStress: 1.5, selectedWithstandKv: 650, covWithstand: 0.03,
  }), /between 0 and 1/);
  console.log('✓ statisticalRiskOfFailure');
})();

// ---------------------------------------------------------------------------
// runInsulationCoordinationStudy — integration
// ---------------------------------------------------------------------------
(function testIntegration() {
  // Base 138 kV system, deterministic, solidly earthed, LI only
  const base = {
    studyLabel: 'Test 138 kV Substation',
    nominalVoltageKv: 138,
    umKv: 145,
    altitudeM: 0,
    groundingType: 'solidly_grounded',
    approach: 'deterministic',
    lightningImpulse: {
      representativeKvPeak: 416,
      arresterResidualKvPeak: 340,
    },
    surgeArresterMcovKv: 84,
  };

  const result = runInsulationCoordinationStudy(base);

  // Structure checks
  assert.ok(result.inputs, 'has inputs');
  assert.ok(result.standardRow, 'has standardRow');
  assert.ok(result.atmosphericCorrection, 'has atmosphericCorrection');
  assert.ok(result.liResult, 'has liResult');
  assert.ok(result.tovResult, 'has tovResult');
  assert.ok(Array.isArray(result.warnings), 'has warnings array');
  assert.ok(typeof result.timestamp === 'string', 'has timestamp');

  // Sea-level Ka = 1.0
  assert.equal(result.atmosphericCorrection.kaLI, 1, 'Ka = 1.0 at sea level');

  // internal insulation Ks = 1.15
  assert.equal(result.safetyFactor, 1.15, 'Ks = 1.15');

  // BIL selection: Ucw = 416 × 1.15 × 1.0 = 478.4 → BIL = 550 kV
  assert.equal(result.liResult.ucwKvPeak, 478.4, 'Ucw = 478.4 kV');
  assert.equal(result.liResult.selectedBilKv, 550, 'selected BIL = 550 kV');

  // Margin at the arrester: 550/340 − 1 = 61.8%. The distance isn't entered, so there is none at the equipment yet.
  assert.deepEqual([result.liResult.arresterMargin.marginPct, result.liResult.protectiveMargin], [61.8, null]);

  // MCOV check: 84 ≥ 83.7 → PASS
  assert.ok(result.mcovCheck, 'mcovCheck performed');
  assert.ok(result.mcovCheck.pass, 'MCOV = 84 kV passes for solidly earthed Um=145');

  // TOV check should be present for Range I
  assert.ok(result.tovResult, 'TOV result present for Range I');
  assert.ok(result.tovResult.selectedPfwvKv != null, 'PFWV selected');

  // Without the distance and the steepness the margin at the equipment is missing.
  assert.equal(result.status, 'incomplete');
  // With them, no standard switching level exists at Um = 145 kV: nothing failed but not everything was checked.
  // 340 + 2 x 1000 x 5 / 300 = 373.3 kV, and 550 / 373.3 - 1 = 47.3%.
  const placed = runInsulationCoordinationStudy({ ...base, lightningImpulse: { ...base.lightningImpulse, distanceM: 5, steepnessKvPerUs: 1000 } });
  assert.equal(placed.liResult.protectiveMargin.marginPct, 47.3);
  assert.equal(placed.status, 'not-fully-checked');
  assert.equal(result.allPassed, false, 'a check that was not made is not a pass');

  console.log('✓ runInsulationCoordinationStudy — 138 kV base case');
})();

(function testIntegrationAltitude() {
  // At 1500 m altitude, Ka is larger, so Ucw is larger
  const r0 = runInsulationCoordinationStudy({
    nominalVoltageKv: 138, umKv: 145, altitudeM: 0, groundingType: 'solidly_grounded',
    approach: 'deterministic',
    lightningImpulse: { representativeKvPeak: 416, arresterResidualKvPeak: 340 },
  });
  const r1500 = runInsulationCoordinationStudy({
    nominalVoltageKv: 138, umKv: 145, altitudeM: 1500, groundingType: 'solidly_grounded',
    approach: 'deterministic',
    lightningImpulse: { representativeKvPeak: 416, arresterResidualKvPeak: 340 },
  });
  assert.ok(r1500.liResult.ucwKvPeak > r0.liResult.ucwKvPeak, 'altitude increases Ucw');
  assert.ok(r1500.atmosphericCorrection.kaLI > 1, 'Ka > 1 at 1500 m');
  console.log('✓ runInsulationCoordinationStudy — altitude correction');
})();

(function testIntegrationIsolated() {
  // Isolated system has higher MCOV requirement
  const r = runInsulationCoordinationStudy({
    nominalVoltageKv: 34.5, umKv: 36, altitudeM: 0, groundingType: 'isolated',
    approach: 'deterministic',
    lightningImpulse: { representativeKvPeak: 170, arresterResidualKvPeak: 130 },
    surgeArresterMcovKv: 30,  // Too low for isolated system (needs 36 kV)
  });
  assert.equal(r.mcovCheck.pass, false, 'MCOV = 30 kV fails for isolated Um=36 kV system');
  assert.ok(r.warnings.some(w => w.toLowerCase().includes('mcov')), 'MCOV warning generated');
  console.log('✓ runInsulationCoordinationStudy — isolated system MCOV check');
})();

(function testIntegrationStatistical() {
  // Statistical approach with risk estimation
  const r = runInsulationCoordinationStudy({
    nominalVoltageKv: 138, umKv: 145, altitudeM: 0, groundingType: 'solidly_grounded',
    approach: 'statistical',
    lightningImpulse: { representativeKvPeak: 416, arresterResidualKvPeak: 340 },
    statisticalLI: { meanKvPeak: 350, cov: 0.20 },
  });
  assert.equal(r.safetyFactor, 1.15, 'the approach does not lower the safety factor');
  assert.ok(r.liResult.risk, 'risk estimate present');
  assert.ok(r.liResult.risk.riskOfFailure >= 0, 'risk is non-negative');
  assert.ok(r.liResult.risk.riskOfFailure < 1e-2, 'risk is low for well-coordinated system');
  console.log('✓ runInsulationCoordinationStudy — statistical approach');
})();

(function testIntegrationRangeII() {
  // 345 kV system (Um = 362 kV, Range II) with switching impulse
  const r = runInsulationCoordinationStudy({
    nominalVoltageKv: 345, umKv: 362, altitudeM: 0, groundingType: 'solidly_grounded',
    approach: 'deterministic',
    lightningImpulse: { representativeKvPeak: 900, arresterResidualKvPeak: 750 },
    switchingImpulse: { representativeKvPeak: 800, arresterResidualKvPeak: 680 },
  });
  assert.equal(r.standardRow.rangeII, true, 'Um=362 kV is Range II');
  assert.equal(r.tovResult, null, 'no PFWV result for Range II');
  assert.ok(r.siResult, 'SI result present for Range II');
  assert.ok(Array.isArray(r.siResult.availableSiwv) && r.siResult.availableSiwv.length > 0, 'Range II has SIWV options');
  console.log('✓ runInsulationCoordinationStudy — Range II (345 kV)');
})();

(function testValidationErrors() {
  // Missing required fields
  assert.throws(() => runInsulationCoordinationStudy({}), /nominalVoltageKv/);
  assert.throws(() => runInsulationCoordinationStudy({ nominalVoltageKv: 138 }), /umKv/);
  assert.throws(() => runInsulationCoordinationStudy({ nominalVoltageKv: 138, umKv: -5 }), /greater than zero/);
  assert.throws(() => runInsulationCoordinationStudy({
    nominalVoltageKv: 138, umKv: 145, altitudeM: -100
  }), /non-negative/);
  assert.throws(() => runInsulationCoordinationStudy({
    nominalVoltageKv: 138, umKv: 145, approach: 'invalid'
  }), /approach/);
  console.log('✓ validation errors');
})();

(function testReviewRegressions() {
  const fail = runInsulationCoordinationStudy({
    nominalVoltageKv: 6.9, umKv: 7.2, groundingType: 'isolated', altitudeM: 12000,
  });
  // Ka = e^(0.75*12000/8150) = 3.0166 -> 7.2 * 1.15 * 3.0166 = 24.98 kV rms > 20 kV PFWV
  assert.equal(fail.tovResult.selectedPfwvKv, null);
  assert.equal(fail.allPassed, false, 'an uncovered TOV must fail the study');
  assert.ok(fail.warnings.some(w => /PFWV/.test(w)));

  const ok = runInsulationCoordinationStudy({ nominalVoltageKv: 6.9, umKv: 7.2, groundingType: 'isolated' });
  assert.equal(ok.tovResult.selectedPfwvKv, 20);
  assert.equal(ok.status, 'incomplete', 'the TOV check alone does not select a BIL');

  // Switching stress on a Range I system cannot be checked against a standard level.
  const si = runInsulationCoordinationStudy({
    nominalVoltageKv: 13.8, umKv: 17.5,
    switchingImpulse: { representativeKvPeak: 40, arresterResidualKvPeak: 35 },
  });
  assert.ok(si.warnings.some(w => /no standard switching impulse/.test(w)));
  console.log('✓ review regressions');
})();

(function testBlankChecksNeverPass() {
  const base = { nominalVoltageKv: 138, umKv: 145, groundingType: 'solidly_grounded', approach: 'deterministic' };
  // The page sends NaN for a blank box.
  const blank = runInsulationCoordinationStudy({
    ...base,
    lightningImpulse: { representativeKvPeak: NaN, arresterResidualKvPeak: NaN },
    switchingImpulse: { representativeKvPeak: NaN, arresterResidualKvPeak: NaN },
  });
  assert.equal(blank.allPassed, false, 'checks that are on but blank must not pass');
  assert.equal(blank.status, 'incomplete');
  assert.equal(blank.missingInputs.length, 6);
  assert.ok(blank.warnings.some(w => /Not enough input/.test(w)));
  assert.deepEqual(blank.inputs.lightningImpulse, { representativeKvPeak: null, arresterResidualKvPeak: null, distanceM: null, steepnessKvPerUs: null });

  // A BIL without the arrester voltage leaves the protective margin unchecked.
  const noMargin = runInsulationCoordinationStudy({
    ...base, lightningImpulse: { representativeKvPeak: 416, arresterResidualKvPeak: NaN },
  });
  assert.equal(noMargin.liResult.selectedBilKv, 550);
  assert.equal(noMargin.status, 'incomplete');

  // A real failure still reads as a failure: 650/600 - 1 = 8.3 % < 20 %.
  const failed = runInsulationCoordinationStudy({
    ...base,
    lightningImpulse: { representativeKvPeak: 550, arresterResidualKvPeak: 600 },
    switchingImpulse: { representativeKvPeak: NaN, arresterResidualKvPeak: NaN },
  });
  assert.equal(failed.status, 'fail');

  // Switching governs in Range II, so lightning alone is not a finished study.
  const rangeII = runInsulationCoordinationStudy({
    ...base, nominalVoltageKv: 345, umKv: 362,
    lightningImpulse: { representativeKvPeak: 900, arresterResidualKvPeak: 750 },
  });
  assert.equal(rangeII.status, 'incomplete');

  // The impulse inputs are saved, so a reopened study shows what was entered.
  const done = runInsulationCoordinationStudy({
    ...base, lightningImpulse: { representativeKvPeak: 416, arresterResidualKvPeak: 340, distanceM: 5, steepnessKvPerUs: 1000 },
  });
  assert.equal(done.status, 'not-fully-checked', 'an overall pass stood above "Not checked: Surge arrester MCOV"');
  assert.deepEqual(done.inputs.lightningImpulse, { representativeKvPeak: 416, arresterResidualKvPeak: 340, distanceM: 5, steepnessKvPerUs: 1000 });
  assert.ok(done.notChecked.some(c => /MCOV/.test(c)));
  // A study saved with the old rule keeps its values, but no longer reads as a pass.
  assert.equal(insulationVerdict({ ...done, status: 'pass', allPassed: true }), 'not-fully-checked');
  assert.equal(insulationVerdict({ ...done, status: 'pass', notChecked: undefined, mcovCheck: null }), 'not-fully-checked');

  // Above 245 kV every check has a standard level. Ucw = 900 x 1.15 = 1035 -> BIL 1050 kV;
  // 750 + 2 x 1000 x 5 / 300 = 783.3 kV at the equipment, 1050/783.3 - 1 = 34 %;
  // switching 700 x 1.15 = 805 -> SIL 850 kV, 805/600 - 1 = 34 %.
  const every = runInsulationCoordinationStudy({
    ...base, nominalVoltageKv: 345, umKv: 362, surgeArresterMcovKv: 220,
    lightningImpulse: { representativeKvPeak: 900, arresterResidualKvPeak: 750, distanceM: 5, steepnessKvPerUs: 1000 },
    switchingImpulse: { representativeKvPeak: 700, arresterResidualKvPeak: 600 },
  });
  assert.deepEqual([every.status, every.allPassed, every.notChecked], ['pass', true, []]);
  assert.equal(insulationVerdict(every), 'pass');
  // The same pass saved before the distance counted held only the margin at the arrester.
  const { equipmentKvPeak, arresterMargin, ...old } = every.liResult;
  assert.ok(equipmentKvPeak && arresterMargin);
  assert.equal(insulationVerdict({ ...every, liResult: old }), 'not-fully-checked');
  assert.match(describeInsulationCoordination({ ...every, liResult: old }).headline, /margin at the equipment is not checked/);

  console.log('✓ blank checks are incomplete, never a pass');
})();

// The safety factor follows the insulation. 138 kV, 520 kV peak: internal 520 x 1.15 = 598 -> BIL 650;
// external 520 x 1.05 = 546 -> BIL 550. The statistical approach used to give a transformer 1.05 and BIL 550.
(function testSafetyFactorFollowsInsulation() {
  const study = extra => runInsulationCoordinationStudy({
    nominalVoltageKv: 138, umKv: 145, lightningImpulse: { representativeKvPeak: 520, arresterResidualKvPeak: 400 }, ...extra,
  });
  for (const approach of ['deterministic', 'statistical']) {
    const inside = study({ approach, insulationType: 'internal' });
    assert.deepEqual([inside.liResult.ucwKvPeak, inside.liResult.selectedBilKv], [598, 650]);
    const outside = study({ approach, insulationType: 'external' });
    assert.deepEqual([outside.liResult.ucwKvPeak, outside.liResult.selectedBilKv], [546, 550]);
  }
  // Not stated counts as internal, and the saved study says so.
  assert.deepEqual([study({ approach: 'statistical' }).safetyFactor, study({}).inputs.insulationType], [1.15, 'internal']);
  assert.throws(() => study({ insulationType: 'other' }), /insulationType/);
  // Power frequency on clean insulators has exponent 1.0: e^(3000 / 8150) = 1.4449, not 1.3178.
  assert.ok(Math.abs(study({ altitudeM: 3000 }).atmosphericCorrection.kaPF - 1.4449) < 0.0002);
  console.log('✓ the safety factor follows the insulation');
})();

// An arrester protects less the further it stands from the equipment.
// IS/IEC 60071-2:1996, 2.3.4.5: Urp = Upl + 2 S T, at most 2 Upl, T = L / 300 m/µs (law.resource.org/pub/in/bis/S05/is.iec.60071.2.1996.pdf).
// Electrical Engineering Book, example 18.4 (www.electricalengineering-book.com/pdf/chapter-391027.pdf): 844 kV residual voltage,
// 2000 kV/µs, 8 m: 844 + 107 = 951 kV, and a BIL of at least 1.20 x 951 = 1141 kV.
(function testArresterDistanceCounts() {
  assert.ok(Math.abs(voltageAtEquipment(844, 2000, 8) - 951) < 0.5);
  assert.equal(voltageAtEquipment(844, 2000, 200), 1688, 'never more than twice the residual voltage');
  for (const wrong of [[0, 2000, 8], [844, 0, 8], [844, 2000, 0], [844, NaN, 8]]) assert.throws(() => voltageAtEquipment(...wrong), /greater than zero/);

  const study = (lightning = {}, extra = {}) => runInsulationCoordinationStudy({
    nominalVoltageKv: 380, umKv: 420, surgeArresterMcovKv: 268, insulationType: 'external',
    lightningImpulse: { representativeKvPeak: 951, arresterResidualKvPeak: 844, distanceM: 8, steepnessKvPerUs: 2000, ...lightning },
    switchingImpulse: { representativeKvPeak: 700, arresterResidualKvPeak: 700 }, ...extra,
  });
  // BIL 1050 stands 24.4% above the arrester, which passed. At the equipment it is 10.4%.
  const near = study();
  assert.deepEqual([near.liResult.selectedBilKv, near.liResult.arresterMargin.marginPct, near.liResult.protectiveMargin.marginPct], [1050, 24.4, 10.4]);
  assert.equal(near.status, 'fail');
  assert.match(describeInsulationCoordination(near).headline, /^The lightning margin at the equipment is 10\.4%, below 20%\./);

  // One of the two missing: no margin at the equipment, and never a pass.
  for (const gap of [{ distanceM: NaN }, { steepnessKvPerUs: NaN }, { distanceM: 0 }]) {
    const open = study(gap);
    assert.deepEqual([open.status, open.liResult.protectiveMargin, open.missingInputs.length], ['incomplete', null, 1]);
    const answer = describeInsulationCoordination(open);
    assert.match(answer.headline, /The lightning margin at the equipment is not checked\./);
    assert.ok(answer.coverage.missed.some(({ label }) => label === 'Lightning'));
    assert.ok(answer.next.some(({ action }) => action === 'distance'));
  }
  // A margin that is too small at the arrester itself fails without them.
  assert.equal(study({ representativeKvPeak: 951, arresterResidualKvPeak: 900, distanceM: NaN }).status, 'fail');

  // A surge entered without the rise doesn't choose too low a level: 951 x 1.15 = 1093 -> 1175, not 844 x 1.15 = 971 -> 1050.
  const raised = study({ representativeKvPeak: 844 }, { insulationType: 'internal' });
  assert.deepEqual([raised.liResult.selectedBilKv, raised.liResult.surgeKvPeak, raised.status], [1175, 950.67, 'pass']);
  assert.ok(raised.warnings.some(text => /more than the 844 kV entered/.test(text)));
  console.log('✓ the distance from the arrester counts');
})();

// Standard levels above 245 kV, from two published tables:
//   ABB Switchgear Manual, chapter 4, table 4-2 (from IEC 60071-1), files.engineering.com/files/e177fa9f-1694-479d-a95d-ad354d39b263/Chapter_4.pdf
//     525 kV: switching 950, 1050, 1175. 765 kV: switching 1300, 1425, 1550 with lightning 1675, 1800, 1950, 2100.
//   IS/IEC 60071-1:2006 with amendment 1, law.resource.org/pub/in/bis/S05/is.iec.60071.1.2006.pdf
//     550 kV: switching up to 1175. 800 kV: switching 1300, 1425, 1550 with lightning up to 2100.
(function testLevelsAbove245kV() {
  const study = (nominalVoltageKv, umKv, lightning, switching) => runInsulationCoordinationStudy({
    nominalVoltageKv, umKv, surgeArresterMcovKv: umKv,
    lightningImpulse: { representativeKvPeak: lightning, arresterResidualKvPeak: lightning - 100, distanceM: 5, steepnessKvPerUs: 1000 },
    switchingImpulse: { representativeKvPeak: switching, arresterResidualKvPeak: switching },
  });
  // 1000 x 1.15 = 1150 kV: 1175 exists at 550 kV, and nothing under 1300 exists at 800 kV.
  assert.equal(study(500, 550, 1200, 1000).siResult.selectedSilKv, 1175);
  const at765 = study(765, 800, 1200, 1000);
  assert.equal(at765.siResult.selectedSilKv, 1300);
  // 1200 x 1.15 = 1380 kV: the lowest lightning level at 800 kV is 1675.
  assert.equal(at765.liResult.selectedBilKv, 1675);
  assert.equal(at765.status, 'pass');
  // The higher stress has a level too: 1650 x 1.15 = 1897.5 and 1230 x 1.15 = 1414.5.
  const high = study(765, 800, 1650, 1230);
  assert.deepEqual([high.liResult.selectedBilKv, high.siResult.selectedSilKv], [1950, 1425]);

  // At 1200 kV no level is held, so the study chooses none and is incomplete, not failed and not passed.
  for (const um of [1100, 1200]) {
    const uhv = study(1150, um, 1200, 1000);
    assert.deepEqual([uhv.liResult.selectedBilKv, uhv.siResult.selectedSilKv, uhv.status, uhv.allPassed], [null, null, 'incomplete', false]);
    assert.ok(uhv.missingInputs.some(text => /Um = 1200 kV/.test(text)));
    assert.ok(!uhv.warnings.some(text => /No standard/.test(text)));
    const answer = describeInsulationCoordination(uhv);
    assert.equal(answer.status, 'na');
    assert.match(answer.headline, /does not hold the standard levels for Um 1200 kV/);
    assert.equal(answer.coverage.done, 1, 'only the arrester rating was checked');
  }
  console.log('✓ standard levels above 245 kV');
})();

console.log('\nAll insulationCoordination tests passed.');
