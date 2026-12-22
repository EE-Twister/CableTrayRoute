/**
 * Tests for analysis/dcShortCircuit.mjs
 *
 * Reference calculations:
 *
 * Golden path — 48 V lead-acid battery room:
 *   V_oc = 48 V, R_bat = 0.010 Ω, R_cable = 0.005 Ω, R_bus = 0.001 Ω
 *   The cable resistance input is one-way, so R_total = R_bat + 2R_cable + R_bus.
 *   R_total = 0.010 + 2(0.005) + 0.001 = 0.021 Ω
 *   I_bf = 48 / 0.021 = 2285.7 A
 *
 *   Arc flash (gap = 25 mm, D = 455 mm, t = 50 ms, open_air):
 *   Stokes–Oppenlander / Ammerman: R_arc = (20 + 0.534·G) / I_arc^0.88, so
 *     V_arc = (20 + 0.534 × 25) × I_arc^0.12 = 33.35 × I_arc^0.12
 *   solved with V_oc = I_arc × R_total + V_arc:
 *     I_arc ≈ 19.4 A, V_arc ≈ 47.6 V — just above the 15 A transition current
 *     (10 + 0.2 × 25), so an arc is barely sustained at 48 V, 25 mm.
 *
 *   Higher-voltage golden path — 125 V DC station battery:
 *   V_oc = 125 V, R_total = 0.030 Ω → I_bf = 4166.7 A
 *     I_arc ≈ 1494 A, V_arc = 33.35 × 1494^0.12 ≈ 33.35 × 2.404 ≈ 80.2 V
 *     check: 1494 × 0.030 + 80.2 ≈ 125 V
 *     P_arc ≈ 1494 × 80.2 ≈ 119,800 W
 *   Incident energy is independently checked below using the Ammerman open-air
 *   energy-density equation E = E_arc / (4πd²), followed by unit conversion.
 */

import assert from 'assert';
import {
  calcDcFaultCurrent,
  calcDcArcFlash,
  calcDcArcingCurrent,
  selectDcProtection,
  dcDeviceStatus,
  runDcShortCircuitStudy,
  totalCircuitResistance,
  openCircuitVoltage,
  ppeCategoryForEnergy,
  CELL_VOLTAGE,
  PPE_CATEGORIES,
  STANDARD_DC_VOLTAGES,
} from '../analysis/dcShortCircuit.mjs';

function describe(name, fn) {
  console.log(name);
  fn();
}

function it(name, fn) {
  try {
    fn();
    console.log('  \u2713', name);
  } catch (err) {
    console.error('  \u2717', name, err.message || err);
    process.exitCode = 1;
  }
}

function approx(actual, expected, tol = 0.05, msg = '') {
  const diff = Math.abs(actual - expected);
  const rel = diff / (Math.abs(expected) || 1);
  assert.ok(
    rel <= tol || diff < 0.5,
    `${msg}Expected ~${expected}, got ${actual} (rel error ${(rel * 100).toFixed(2)}%)`
  );
}

// ---------------------------------------------------------------------------
// totalCircuitResistance
// ---------------------------------------------------------------------------
describe('totalCircuitResistance', () => {
  it('sums battery, cable, and bus resistances', () => {
    const R = totalCircuitResistance({
      batteryInternalResistanceOhm: 0.010,
      cableResistanceOhm: 0.005,
      busbarResistanceOhm: 0.001,
    });
    approx(R, 0.021, 0.001);
  });

  it('uses zero for omitted cable/bus resistance', () => {
    const R = totalCircuitResistance({ batteryInternalResistanceOhm: 0.020 });
    approx(R, 0.020, 0.001);
  });

  it('throws for non-positive battery resistance', () => {
    assert.throws(() => totalCircuitResistance({ batteryInternalResistanceOhm: 0 }));
  });

  it('throws for negative cable resistance', () => {
    assert.throws(() => totalCircuitResistance({
      batteryInternalResistanceOhm: 0.01,
      cableResistanceOhm: -0.001,
    }));
  });
});

// ---------------------------------------------------------------------------
// openCircuitVoltage
// ---------------------------------------------------------------------------
describe('openCircuitVoltage', () => {
  it('calculates from cell count and chemistry', () => {
    const V = openCircuitVoltage({ batteryCells: 24, chemistry: 'lead-acid' });
    assert.strictEqual(V, 48); // 24 × 2.0 V
  });

  it('accepts direct batteryVoltage override', () => {
    const V = openCircuitVoltage({ batteryVoltage: 125 });
    assert.strictEqual(V, 125);
  });

  it('throws for unknown chemistry', () => {
    assert.throws(() => openCircuitVoltage({ batteryCells: 10, chemistry: 'magic-cells' }));
  });

  it('throws for fractional cell count', () => {
    assert.throws(() => openCircuitVoltage({ batteryCells: 5.5, chemistry: 'lead-acid' }));
  });

  it('supports lithium-ion chemistry', () => {
    const V = openCircuitVoltage({ batteryCells: 10, chemistry: 'lithium-ion' });
    approx(V, 36, 0.001); // 10 × 3.6 V
  });
});

// ---------------------------------------------------------------------------
// ppeCategoryForEnergy
// ---------------------------------------------------------------------------
describe('ppeCategoryForEnergy', () => {
  it('does not infer a task-based PPE category from incident energy', () => {
    [0, 0.5, 1.2, 4, 8, 25, 40, 45].forEach(energy => {
      assert.strictEqual(ppeCategoryForEnergy(energy).category, null);
    });
  });

  it('reports the calculated energy as the minimum arc-rating basis', () => {
    assert.strictEqual(ppeCategoryForEnergy(0.5).minimumArcRatingCalCm2, 0);
    assert.strictEqual(ppeCategoryForEnergy(2).minimumArcRatingCalCm2, 2);
    assert.strictEqual(ppeCategoryForEnergy(45).minimumArcRatingCalCm2, 45);
  });
});

// ---------------------------------------------------------------------------
// calcDcFaultCurrent
// ---------------------------------------------------------------------------
describe('calcDcFaultCurrent', () => {
  it('computes bolted fault current for 48 V system', () => {
    const r = calcDcFaultCurrent({
      batteryVoltageV: 48,
      batteryInternalResistanceOhm: 0.010,
      cableResistanceOhm: 0.005,
      busbarResistanceOhm: 0.001,
    });
    approx(r.boltedFaultCurrentA, 48 / 0.021, 0.01);
    assert.strictEqual(r.openCircuitVoltageV, 48);
    approx(r.totalResistanceOhm, 0.021, 0.001);
  });

  it('computes bolted fault current for 125 V station battery', () => {
    const r = calcDcFaultCurrent({
      batteryVoltageV: 125,
      batteryInternalResistanceOhm: 0.020,
      cableResistanceOhm: 0.005,
    });
    approx(r.boltedFaultCurrentA, 125 / 0.030, 0.02);
  });

  it('computes time constant when inductance is provided', () => {
    const r = calcDcFaultCurrent({
      batteryVoltageV: 48,
      batteryInternalResistanceOhm: 0.010,
      inductanceMH: 1.0,
    });
    // τ = L/R = 1e-3 / 0.010 = 100 ms
    approx(r.timeConstantMs, 100, 0.01);
  });

  it('returns zero time constant when no inductance', () => {
    const r = calcDcFaultCurrent({
      batteryVoltageV: 24,
      batteryInternalResistanceOhm: 0.005,
    });
    assert.strictEqual(r.timeConstantMs, 0);
  });

  it('throws for non-positive voltage', () => {
    assert.throws(() => calcDcFaultCurrent({
      batteryVoltageV: 0,
      batteryInternalResistanceOhm: 0.01,
    }));
  });

  it('throws for negative inductance', () => {
    assert.throws(() => calcDcFaultCurrent({
      batteryVoltageV: 48,
      batteryInternalResistanceOhm: 0.01,
      inductanceMH: -1,
    }));
  });
});

// ---------------------------------------------------------------------------
// calcDcArcingCurrent
// ---------------------------------------------------------------------------
describe('calcDcArcingCurrent', () => {
  it('returns arcing current less than bolted fault current', () => {
    const I_bf = 5000;
    const R_total = 0.025;
    const V_oc = 125;
    const { arcCurrentA } = calcDcArcingCurrent(V_oc, R_total, I_bf, 25);
    assert.ok(arcCurrentA > 0, 'Arc current should be positive');
    assert.ok(arcCurrentA <= I_bf, 'Arc current should not exceed bolted fault current');
  });

  it('higher voltage produces higher arcing current', () => {
    const gap = 25;
    const R = 0.025;
    const { arcCurrentA: lowV } = calcDcArcingCurrent(125, R, 125 / R, gap);
    const { arcCurrentA: highV } = calcDcArcingCurrent(600, R, 600 / R, gap);
    assert.ok(highV > lowV, 'Higher system voltage → higher arc current');
  });

  it('larger gap reduces arcing current', () => {
    const V = 600;
    const R = 0.05;
    const I_bf = V / R;
    const { arcCurrentA: small } = calcDcArcingCurrent(V, R, I_bf, 13);
    const { arcCurrentA: large } = calcDcArcingCurrent(V, R, I_bf, 50);
    assert.ok(small >= large, 'Larger gap should not increase arc current');
  });

  it('arc voltage satisfies Stokes–Oppenlander formula', () => {
    const V_oc = 250;
    const R_total = 0.05;
    const I_bf = 5000;
    const gap = 25;
    const { arcCurrentA, arcVoltageV } = calcDcArcingCurrent(V_oc, R_total, I_bf, gap);
    if (arcCurrentA > 0) {
      const V_arc_expected = (20 + 0.534 * gap) * Math.pow(arcCurrentA, 0.12);
      approx(arcVoltageV, V_arc_expected, 0.001);
    }
  });

  it('matches a hand calculation: 600 V, 0.02 Ω, 25 mm gap', () => {
    // V_arc = 33.35 × I^0.12 and 600 = 0.02·I + V_arc  →  I ≈ 24 395 A, V_arc ≈ 112.1 V
    // check: 0.02 × 24395.4 = 487.91 V; 33.35 × 24395.4^0.12 = 33.35 × 3.3611 = 112.09 V; sum 600.0 V
    const r = calcDcArcingCurrent(600, 0.02, 30000, 25);
    assert.ok(Math.abs(r.arcCurrentA - 24395.4) <= 1, `I_arc ${r.arcCurrentA}`);
    assert.ok(Math.abs(r.arcVoltageV - 112.09) <= 0.02, `V_arc ${r.arcVoltageV}`);
    assert.ok(Math.abs(r.arcCurrentA * 0.02 + r.arcVoltageV - 600) < 0.05, 'circuit equation');
    assert.strictEqual(r.arcSustained, true);
  });

  it('reproduces the published 256 V battery example (I_arc ≈ 11 434 A, R_arc ≈ 0.00895 Ω)', () => {
    // batterydesign.net "DC Arc Flash Hazard Calculations": 256 V, 0.01150 + 0.00194 Ω, G = 25 mm
    const R = 0.01150 + 0.00194;
    const r = calcDcArcingCurrent(256, R, 256 / R, 25);
    assert.ok(Math.abs(r.arcCurrentA - 11433.7) / 11433.7 < 0.001, `I_arc ${r.arcCurrentA}`);
    assert.ok(Math.abs(r.arcVoltageV / r.arcCurrentA - 0.00895) < 0.00002, 'R_arc');
  });

  it('converges near the sustain limit and reports a non-sustaining arc clearly', () => {
    // 48 V, 0.016 Ω: operating point ≈ 19.7 A, above the 15 A transition current
    const near = calcDcArcingCurrent(48, 0.016, 3000, 25);
    assert.strictEqual(near.arcSustained, true);
    assert.ok(Math.abs(near.arcCurrentA * 0.016 + near.arcVoltageV - 48) < 0.01, 'circuit equation near the limit');
    // 24 V, 0.05 Ω: operating point far below 15 A
    const none = calcDcArcingCurrent(24, 0.05, 480, 25);
    assert.strictEqual(none.arcSustained, false);
    assert.strictEqual(none.arcCurrentA, 0);
    assert.strictEqual(none.arcVoltageV, 0);
    assert.strictEqual(none.transitionCurrentA, 15);
  });
});

// ---------------------------------------------------------------------------
// calcDcArcFlash
// ---------------------------------------------------------------------------
describe('calcDcArcFlash', () => {
  const baseParams = {
    batteryVoltageV: 125,
    batteryInternalResistanceOhm: 0.020,
    cableResistanceOhm: 0.005,
    gapMm: 25,
    workingDistanceMm: 455,
    arcDurationMs: 50,
    enclosureType: 'open_air',
  };

  it('returns valid incident energy for 125 V system', () => {
    const r = calcDcArcFlash(baseParams);
    assert.ok(Number.isFinite(r.incidentEnergyCalCm2), 'incidentEnergyCalCm2 must be finite');
    assert.ok(r.incidentEnergyCalCm2 >= 0, 'incident energy must be non-negative');
    assert.ok(r.arcFlashBoundaryMm >= 0, 'arc flash boundary must be non-negative');
    assert.strictEqual(r.ppeCategory, null);
    assert.strictEqual(r.ppeSelectionMethod, 'incident-energy');
    assert.strictEqual(r.minimumArcRatingCalCm2, 0);
  });

  it('matches the Ammerman open-air energy-density equation', () => {
    const r = calcDcArcFlash(baseParams);
    const arcEnergyJ = r.arcPowerW * (baseParams.arcDurationMs / 1000);
    const expectedCalCm2 = arcEnergyJ
      / (4 * Math.PI * Math.pow(baseParams.workingDistanceMm, 2))
      * 100 / 4.184;
    const expectedBoundaryMm = Math.sqrt(
      arcEnergyJ / (4 * Math.PI * (1.2 * 4.184 / 100))
    );
    approx(r.incidentEnergyCalCm2, expectedCalCm2, 0.005);
    approx(r.arcFlashBoundaryMm, expectedBoundaryMm, 0.005);
  });

  it('longer arc duration increases incident energy', () => {
    const short = calcDcArcFlash({ ...baseParams, arcDurationMs: 50 });
    const long = calcDcArcFlash({ ...baseParams, arcDurationMs: 200 });
    assert.ok(long.incidentEnergyCalCm2 > short.incidentEnergyCalCm2);
  });

  it('shorter working distance increases incident energy', () => {
    const far = calcDcArcFlash({ ...baseParams, workingDistanceMm: 900 });
    const near = calcDcArcFlash({ ...baseParams, workingDistanceMm: 300 });
    assert.ok(near.incidentEnergyCalCm2 > far.incidentEnergyCalCm2);
  });

  it('enclosed box increases incident energy vs open air', () => {
    const open = calcDcArcFlash({ ...baseParams, enclosureType: 'open_air' });
    const enclosed = calcDcArcFlash({ ...baseParams, enclosureType: 'enclosed_box' });
    assert.ok(enclosed.incidentEnergyCalCm2 > open.incidentEnergyCalCm2);
    const expectedEnclosedCalCm2 = enclosed.arcPowerW
      * (baseParams.arcDurationMs / 1000)
      * 0.312
      / (Math.pow(400, 2) + Math.pow(baseParams.workingDistanceMm, 2))
      * 100 / 4.184;
    approx(enclosed.incidentEnergyCalCm2, expectedEnclosedCalCm2, 0.005);
    approx(
      enclosed.enclosureCorrectionFactor,
      0.312 * 4 * Math.PI * Math.pow(baseParams.workingDistanceMm, 2)
        / (Math.pow(400, 2) + Math.pow(baseParams.workingDistanceMm, 2)),
      0.005
    );
    assert.strictEqual(open.enclosureCorrectionFactor, 1.0);
  });

  it('higher voltage produces higher incident energy', () => {
    const low = calcDcArcFlash({ ...baseParams, batteryVoltageV: 48, batteryInternalResistanceOhm: 0.02 });
    const high = calcDcArcFlash({ ...baseParams, batteryVoltageV: 600, batteryInternalResistanceOhm: 0.02 });
    assert.ok(high.incidentEnergyCalCm2 >= low.incidentEnergyCalCm2);
  });

  it('matches a hand calculation of incident energy: 600 V, 0.02 Ω, 100 ms, 455 mm, open air', () => {
    // I_arc 24 395.4 A × V_arc 112.09 V = 2.7345 MW; × 0.1 s = 273 448 J
    // E = 273 448 / (4π × 455²) = 0.10511 J/mm² × 100 / 4.184 = 2.512 cal/cm²
    const r = calcDcArcFlash({ batteryVoltageV: 600, batteryInternalResistanceOhm: 0.02, gapMm: 25, workingDistanceMm: 455, arcDurationMs: 100 });
    assert.ok(Math.abs(r.arcVoltageV - 112.09) <= 0.02, `V_arc ${r.arcVoltageV}`);
    assert.ok(Math.abs(r.incidentEnergyCalCm2 - 2.51) <= 0.01, `E ${r.incidentEnergyCalCm2}`);
    assert.strictEqual(r.arcSustained, true);
  });

  it('notes a non-sustaining arc with zero incident energy', () => {
    const r = calcDcArcFlash({ batteryVoltageV: 24, batteryInternalResistanceOhm: 0.05, gapMm: 25, workingDistanceMm: 455, arcDurationMs: 100 });
    assert.strictEqual(r.arcSustained, false);
    assert.strictEqual(r.incidentEnergyCalCm2, 0);
    assert.ok(r.notes.some(note => /No sustained arc is predicted/.test(note)));
  });

  it('throws for missing arcDurationMs', () => {
    assert.throws(() => calcDcArcFlash({
      batteryVoltageV: 125,
      batteryInternalResistanceOhm: 0.02,
      arcDurationMs: 0,
    }));
  });

  it('returns incident-energy PPE-selection data without a category', () => {
    const r = calcDcArcFlash({
      ...baseParams,
      batteryVoltageV: 600,
      batteryInternalResistanceOhm: 0.005,
      arcDurationMs: 500,
      enclosureType: 'enclosed_box',
    });
    assert.strictEqual(r.ppeCategory, null);
    assert.strictEqual(r.ppeSelectionMethod, 'incident-energy');
    assert.ok(r.minimumArcRatingCalCm2 >= r.incidentEnergyCalCm2);
    assert.ok(r.minimumArcRatingCalCm2 - r.incidentEnergyCalCm2 <= 0.01);
  });

  it('adds warning note when incident energy exceeds 40 cal/cm²', () => {
    const r = calcDcArcFlash({
      batteryVoltageV: 600,
      batteryInternalResistanceOhm: 0.003,
      arcDurationMs: 2000,
      enclosureType: 'enclosed_box',
      gapMm: 13,
    });
    if (r.incidentEnergyCalCm2 > 40) {
      assert.ok(r.notes.some(n => n.includes('40 cal/cm²')));
    }
  });
});

// ---------------------------------------------------------------------------
// selectDcProtection
// ---------------------------------------------------------------------------
describe('selectDcProtection', () => {
  it('passes device with interrupt rating above fault current', () => {
    const results = selectDcProtection({
      availableFaultCurrentA: 3000, systemVoltageV: 125,
      devices: [{ tag: 'F1', type: 'fuse', ratedCurrentA: 100, interruptRatingA: 10000, voltageRatingV: 250, clearingTimeMs: 10 }],
    });
    assert.strictEqual(results[0].pass, true);
    assert.ok(results[0].marginA > 0);
  });

  it('fails device with interrupt rating below fault current', () => {
    const results = selectDcProtection({
      availableFaultCurrentA: 8000,
      devices: [{ tag: 'CB1', type: 'breaker', ratedCurrentA: 200, interruptRatingA: 5000 }],
    });
    assert.strictEqual(results[0].pass, false);
    assert.ok(results[0].note.includes('insufficient'));
  });

  it('handles multiple devices', () => {
    const results = selectDcProtection({
      availableFaultCurrentA: 4000, systemVoltageV: 125,
      devices: [
        { tag: 'F1', type: 'fuse', ratedCurrentA: 60, interruptRatingA: 10000, voltageRatingV: 250 },
        { tag: 'CB1', type: 'breaker', ratedCurrentA: 100, interruptRatingA: 3000 },
      ],
    });
    assert.strictEqual(results.length, 2);
    assert.strictEqual(results[0].pass, true);
    assert.strictEqual(results[1].pass, false);
  });

  it('returns null pass for device without interrupt rating', () => {
    const results = selectDcProtection({
      availableFaultCurrentA: 2000,
      devices: [{ tag: 'F2', type: 'fuse', ratedCurrentA: 60 }],
    });
    assert.strictEqual(results[0].pass, null);
  });

  it('warns when clearing time exceeds 100 ms', () => {
    const results = selectDcProtection({
      availableFaultCurrentA: 1000,
      devices: [{ tag: 'CB2', type: 'breaker', interruptRatingA: 5000, clearingTimeMs: 200 }],
    });
    assert.ok(results[0].note.includes('long'));
  });

  it('throws for non-positive fault current', () => {
    assert.throws(() => selectDcProtection({ availableFaultCurrentA: -1, devices: [] }));
  });

  it('throws when devices is not an array', () => {
    assert.throws(() => selectDcProtection({ availableFaultCurrentA: 1000, devices: null }));
  });
});

// ---------------------------------------------------------------------------
// runDcShortCircuitStudy (integration)
// ---------------------------------------------------------------------------
describe('runDcShortCircuitStudy', () => {
  it('returns fault current results for minimal inputs', () => {
    const r = runDcShortCircuitStudy({
      batteryVoltageV: 48,
      batteryInternalResistanceOhm: 0.016,
    });
    assert.ok(r.faultCurrent);
    approx(r.faultCurrent.boltedFaultCurrentA, 3000, 0.02);
    assert.strictEqual(r.arcFlash, undefined);
    assert.strictEqual(r.protectionCheck, undefined);
  });

  it('includes arc flash results when runArcFlash is true', () => {
    const r = runDcShortCircuitStudy({
      batteryVoltageV: 125,
      batteryInternalResistanceOhm: 0.025,
      runArcFlash: true,
      arcDurationMs: 50,
    });
    assert.ok(r.arcFlash);
    assert.ok(Number.isFinite(r.arcFlash.incidentEnergyCalCm2));
  });

  it('includes protection results when devices are provided', () => {
    const r = runDcShortCircuitStudy({
      batteryVoltageV: 48,
      batteryInternalResistanceOhm: 0.016,
      devices: [{ tag: 'F1', ratedCurrentA: 100, interruptRatingA: 10000 }],
    });
    assert.ok(Array.isArray(r.protectionCheck));
    assert.strictEqual(r.protectionCheck.length, 1);
  });

  it('throws when runArcFlash is true but arcDurationMs is missing', () => {
    assert.throws(() => runDcShortCircuitStudy({
      batteryVoltageV: 48,
      batteryInternalResistanceOhm: 0.016,
      runArcFlash: true,
    }));
  });

  it('includes study metadata', () => {
    const r = runDcShortCircuitStudy({
      batteryVoltageV: 48,
      batteryInternalResistanceOhm: 0.01,
      studyLabel: 'Battery Room A',
    });
    assert.strictEqual(r.studyLabel, 'Battery Room A');
    assert.ok(r.studyDate);
  });

  it('exports module constants with correct values', () => {
    assert.strictEqual(CELL_VOLTAGE['lead-acid'], 2.0);
    assert.strictEqual(CELL_VOLTAGE['lithium-ion'], 3.6);
    assert.strictEqual(CELL_VOLTAGE['nickel-cadmium'], 1.2);
    assert.ok(Array.isArray(PPE_CATEGORIES));
    assert.strictEqual(PPE_CATEGORIES.length, 2);
    assert.ok(Array.isArray(STANDARD_DC_VOLTAGES));
    assert.ok(STANDARD_DC_VOLTAGES.includes(48));
  });
});

describe('review regressions: parallel strings and DC voltage rating', () => {
  it('two identical parallel strings halve the source resistance and double the fault current', () => {
    const one = calcDcFaultCurrent({ batteryVoltageV: 125, batteryInternalResistanceOhm: 0.04, cableResistanceOhm: 0.002 });
    const two = calcDcFaultCurrent({ batteryVoltageV: 125, batteryInternalResistanceOhm: 0.04, cableResistanceOhm: 0.002, parallelStrings: 2 });
    // 125 / (0.04 + 0.004) = 2840.9 A; 125 / (0.02 + 0.004) = 5208.3 A
    assert.strictEqual(one.boltedFaultCurrentA, 2840.9);
    assert.strictEqual(two.boltedFaultCurrentA, 5208.3);
  });
  it('rejects a non-integer string count', () => {
    assert.throws(() => totalCircuitResistance({ batteryInternalResistanceOhm: 0.01, parallelStrings: 0 }), /parallelStrings/);
    assert.throws(() => totalCircuitResistance({ batteryInternalResistanceOhm: 0.01, parallelStrings: 1.5 }), /parallelStrings/);
  });
  it('the study passes parallelStrings through to the arc flash and protection check', () => {
    const r = runDcShortCircuitStudy({
      batteryVoltageV: 125, batteryInternalResistanceOhm: 0.04, cableResistanceOhm: 0.002, parallelStrings: 2,
      runArcFlash: true, arcDurationMs: 50,
      devices: [{ tag: 'F1', interruptRatingA: 5000 }],
    });
    assert.strictEqual(r.faultCurrent.boltedFaultCurrentA, 5208.3);
    assert.strictEqual(r.arcFlash.boltedFaultCurrentA, 5208.3);
    assert.strictEqual(r.protectionCheck[0].pass, false); // 5208 A > 5 kA
  });
  it('a device whose DC voltage rating is below the system voltage fails', () => {
    const [d] = selectDcProtection({
      availableFaultCurrentA: 1000, systemVoltageV: 125,
      devices: [{ tag: 'CB1', interruptRatingA: 10000, voltageRatingV: 80 }],
    });
    assert.strictEqual(d.pass, false);
    assert.match(d.note, /DC voltage rating 80 V is below the 125 V/);
  });
  it('a device with no DC voltage rating is not checked, and says why', () => {
    const [d] = selectDcProtection({ availableFaultCurrentA: 1000, systemVoltageV: 125, devices: [{ type: 'fuse', interruptRatingA: 10000 }] });
    assert.strictEqual(d.pass, null); // was true: a green Pass for a fuse that may only be rated for AC
    assert.match(d.note, /Enter the DC voltage rating from the nameplate\. An AC rating does not count/);
  });
  it('a rating known to be too low fails even when the voltage rating is missing', () => {
    const [d] = selectDcProtection({ availableFaultCurrentA: 5000, systemVoltageV: 125, devices: [{ type: 'fuse', interruptRatingA: 3000 }] });
    assert.strictEqual(d.pass, false);
  });
  it('a voltage failure does not claim that the interrupt rating is too low', () => {
    const [d] = selectDcProtection({ availableFaultCurrentA: 1000, systemVoltageV: 125, devices: [{ interruptRatingA: 10000, voltageRatingV: 80 }] });
    assert.doesNotMatch(d.note, /insufficient/);
  });
  it('compares the circuit time constant with the L/R the rating is based on', () => {
    // R = 20 + 2 x 5 = 30 mOhm; L = 0.6 mH; L/R = 0.6 / 0.030 = 20 ms. I = 125 / 0.030 = 4167 A.
    const run = ratedTimeConstantMs => runDcShortCircuitStudy({
      batteryVoltageV: 125, batteryInternalResistanceOhm: 0.020, cableResistanceOhm: 0.005, inductanceMH: 0.6,
      devices: [{ type: 'fuse', interruptRatingA: 10000, voltageRatingV: 250, ratedTimeConstantMs }],
    });
    assert.strictEqual(run(25).faultCurrent.timeConstantMs, 20);
    assert.strictEqual(run(25).protectionCheck[0].pass, true);
    assert.strictEqual(run(10).protectionCheck[0].pass, null);
    assert.match(run(10).protectionCheck[0].note, /20\.0 ms is above the 10\.0 ms/);
    assert.strictEqual(run(null).protectionCheck[0].pass, null);
  });
  it('a disconnect is not passed or failed on an interrupt rating it does not have', () => {
    const [d] = selectDcProtection({ availableFaultCurrentA: 1000, systemVoltageV: 125, devices: [{ type: 'disconnect', voltageRatingV: 250 }] });
    assert.strictEqual(d.pass, null);
    assert.match(d.note, /does not clear a fault/);
  });
  it('a pass saved before voltage ratings were required reads as not checked, and is not rewritten', () => {
    const saved = Object.freeze({ tag: 'F1', type: 'fuse', interruptRatingA: 10000, voltageRatingV: null, pass: true, note: '' });
    assert.strictEqual(dcDeviceStatus(saved).pass, null);
    assert.match(dcDeviceStatus(saved).note, /DC voltage rating not provided/);
    assert.strictEqual(dcDeviceStatus({ ...saved, voltageRatingV: 250 }).pass, true);
    assert.strictEqual(dcDeviceStatus({ ...saved, voltageRatingV: 250 }, 20).pass, null);
    assert.strictEqual(dcDeviceStatus({ ...saved, pass: false }).pass, false);
  });
});

console.log('\nAll DC short-circuit tests complete.');
