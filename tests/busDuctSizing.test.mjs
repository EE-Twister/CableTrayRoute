/**
 * Tests for analysis/busDuctSizing.mjs
 *
 * Covers: orientation derating, ambient temperature correction, stacking
 * derating, combined ampacity derating, voltage drop (1-phase and 3-phase),
 * IEEE 605 fault force, maximum support span, standard busway selection,
 * runBusDuctStudy integration, and input-validation paths.
 */
import assert from 'assert';
import {
  STANDARD_BUSWAY_RATINGS,
  BUSWAY_LIBRARY,
  ORIENTATION_DERATING,
  ALLOWABLE_STRESS_PSI,
  necOrientationDerating,
  ambientTempCorrectionFactor,
  stackingDerating,
  necAmpacityDerating,
  voltageDropBusDuct,
  busStressForcePerFt,
  peakFactorForFault,
  maxSupportSpan,
  selectStandardBusway,
  runBusDuctStudy,
} from '../analysis/busDuctSizing.mjs';

function describe(name, fn) {
  console.log(name);
  fn();
}

function it(name, fn) {
  try {
    fn();
    console.log('  ✓', name);
  } catch (err) {
    console.error('  ✗', name, err.message || err);
    process.exitCode = 1;
  }
}

const approx = (a, b, tol = 0.01) => Math.abs(a - b) <= tol;

// ---------------------------------------------------------------------------
describe('STANDARD_BUSWAY_RATINGS constant', () => {
  it('contains expected ratings from 800 to 5000', () => {
    assert.ok(STANDARD_BUSWAY_RATINGS.includes(800));
    assert.ok(STANDARD_BUSWAY_RATINGS.includes(1200));
    assert.ok(STANDARD_BUSWAY_RATINGS.includes(2000));
    assert.ok(STANDARD_BUSWAY_RATINGS.includes(5000));
  });

  it('is sorted ascending', () => {
    for (let i = 1; i < STANDARD_BUSWAY_RATINGS.length; i++) {
      assert.ok(STANDARD_BUSWAY_RATINGS[i] > STANDARD_BUSWAY_RATINGS[i - 1]);
    }
  });
});

// ---------------------------------------------------------------------------
describe('BUSWAY_LIBRARY', () => {
  it('has entries for all standard ratings', () => {
    for (const r of STANDARD_BUSWAY_RATINGS) {
      assert.ok(BUSWAY_LIBRARY[r] !== undefined, `Missing entry for ${r} A`);
    }
  });

  it('each entry has Cu and Al resistance/reactance', () => {
    for (const [rating, entry] of Object.entries(BUSWAY_LIBRARY)) {
      assert.ok(typeof entry.Cu.r === 'number', `${rating}: Cu.r missing`);
      assert.ok(typeof entry.Cu.x === 'number', `${rating}: Cu.x missing`);
      assert.ok(typeof entry.Al.r === 'number', `${rating}: Al.r missing`);
      assert.ok(typeof entry.Al.x === 'number', `${rating}: Al.x missing`);
    }
  });

  it('Cu resistance is lower than Al resistance for same rating', () => {
    for (const [rating, entry] of Object.entries(BUSWAY_LIBRARY)) {
      assert.ok(entry.Cu.r < entry.Al.r, `${rating} A: Cu.r should be < Al.r`);
    }
  });
});

// ---------------------------------------------------------------------------
describe('necOrientationDerating()', () => {
  it('returns 1.0 for horizontal', () => {
    assert.strictEqual(necOrientationDerating('horizontal'), 1.0);
  });

  it('returns 1.0 for vertical', () => {
    assert.strictEqual(necOrientationDerating('vertical'), 1.0);
  });

  it('returns 0.80 for edge-on', () => {
    assert.strictEqual(necOrientationDerating('edgeon'), 0.80);
  });

  it('defaults to 1.0 for unknown orientation', () => {
    assert.strictEqual(necOrientationDerating('diagonal'), 1.0);
  });

  it('handles case-insensitive input', () => {
    assert.strictEqual(necOrientationDerating('HORIZONTAL'), 1.0);
    assert.strictEqual(necOrientationDerating('EdgeOn'), 0.80);
  });
});

// ---------------------------------------------------------------------------
describe('ambientTempCorrectionFactor()', () => {
  it('returns 1.0 at reference 40°C', () => {
    const f = ambientTempCorrectionFactor(40);
    assert.ok(approx(f, 1.0, 0.001), `Expected ~1.0, got ${f}`);
  });

  it('returns < 1.0 above 40°C', () => {
    const f = ambientTempCorrectionFactor(50);
    assert.ok(f < 1.0, `Expected < 1.0 at 50°C, got ${f}`);
  });

  it('returns > 1.0 below 40°C', () => {
    const f = ambientTempCorrectionFactor(25);
    assert.ok(f > 1.0, `Expected > 1.0 at 25°C, got ${f}`);
  });

  it('drops significantly near conductor temperature rating (75°C)', () => {
    const f = ambientTempCorrectionFactor(74);
    assert.ok(f < 0.25, `Expected < 0.25 at 74°C (only 1°C below rating), got ${f}`);
  });

  it('is clamped to minimum 0.01 at or above conductor rating', () => {
    const f = ambientTempCorrectionFactor(80);
    assert.ok(f >= 0.01, `Should be clamped to ≥ 0.01, got ${f}`);
  });
});

// ---------------------------------------------------------------------------
describe('stackingDerating()', () => {
  it('returns 1.0 for a single run', () => {
    assert.strictEqual(stackingDerating(1), 1.0);
  });

  it('returns 0.80 for 2 stacked runs', () => {
    assert.strictEqual(stackingDerating(2), 0.80);
  });

  it('returns 0.70 for 3 stacked runs', () => {
    assert.strictEqual(stackingDerating(3), 0.70);
  });

  it('returns 0.65 for 4 or more stacked runs', () => {
    assert.strictEqual(stackingDerating(4), 0.65);
    assert.strictEqual(stackingDerating(10), 0.65);
  });
});

// ---------------------------------------------------------------------------
describe('necAmpacityDerating()', () => {
  it('returns base ampacity unchanged at standard conditions', () => {
    const r = necAmpacityDerating(2000, { orientation: 'horizontal', ambientC: 40, stackedRuns: 1 });
    assert.ok(approx(r.deratedAmpacity, 2000, 5), `Expected ~2000, got ${r.deratedAmpacity}`);
    assert.ok(approx(r.combinedFactor, 1.0, 0.01));
  });

  it('reduces ampacity for edge-on installation', () => {
    const r = necAmpacityDerating(2000, { orientation: 'edgeon', ambientC: 40, stackedRuns: 1 });
    assert.ok(approx(r.deratedAmpacity, 1600, 5), `Expected ~1600, got ${r.deratedAmpacity}`);
    assert.strictEqual(r.orientationFactor, 0.80);
  });

  it('reduces ampacity for high ambient temperature', () => {
    const r = necAmpacityDerating(2000, { orientation: 'horizontal', ambientC: 50, stackedRuns: 1 });
    assert.ok(r.deratedAmpacity < 2000, 'Should derate for high ambient');
  });

  it('compounds all three factors', () => {
    const r = necAmpacityDerating(2000, { orientation: 'edgeon', ambientC: 50, stackedRuns: 2 });
    const expected = 2000 * 0.80 * r.ambientFactor * 0.80;
    assert.ok(approx(r.deratedAmpacity, expected, 10), `Expected ~${expected.toFixed(0)}, got ${r.deratedAmpacity}`);
  });
});

// ---------------------------------------------------------------------------
describe('voltageDropBusDuct()', () => {
  const baseParams = {
    currentA: 1000,
    rMohmPerFt: 0.175,
    xMohmPerFt: 0.055,
    lengthFt: 100,
    pf: 0.85,
    phases: 3,
    systemVoltageV: 480,
  };

  it('returns a vdPercent for a standard three-phase run', () => {
    const r = voltageDropBusDuct(baseParams);
    assert.ok(typeof r.vdPercent === 'number');
    assert.ok(r.vdPercent > 0);
  });

  it('calculates total resistance correctly', () => {
    const r = voltageDropBusDuct(baseParams);
    const expectedR = (0.175 * 100) / 1000;  // 0.0175 Ω
    assert.ok(approx(r.rOhmTotal, expectedR, 0.001), `rOhmTotal: expected ${expectedR}, got ${r.rOhmTotal}`);
  });

  it('passes NEC 3% recommendation for short low-current run', () => {
    const r = voltageDropBusDuct({ ...baseParams, currentA: 500, lengthFt: 50 });
    assert.ok(r.passNec, `Expected pass, vdPercent=${r.vdPercent}`);
  });

  it('fails NEC 3% recommendation for long high-current run', () => {
    const r = voltageDropBusDuct({ ...baseParams, currentA: 2000, lengthFt: 500 });
    assert.ok(!r.passNec, `Expected fail, vdPercent=${r.vdPercent}`);
  });

  it('single-phase run has higher VD than three-phase for same params', () => {
    const r3 = voltageDropBusDuct({ ...baseParams, phases: 3 });
    const r1 = voltageDropBusDuct({ ...baseParams, phases: 1 });
    assert.ok(r1.vdLineToNeutralV > r3.vdLineToNeutralV,
      `1-phase VD (${r1.vdLineToNeutralV}) should exceed 3-phase (${r3.vdLineToNeutralV})`);
  });

  it('single-phase drop uses the two-conductor loop without an extra √3 factor', () => {
    const r = voltageDropBusDuct({ ...baseParams, phases: 1 });
    const resistance = (baseParams.rMohmPerFt * baseParams.lengthFt) / 1000;
    const reactance = (baseParams.xMohmPerFt * baseParams.lengthFt) / 1000;
    const sinPhi = Math.sqrt(1 - baseParams.pf ** 2);
    const expected = 2 * baseParams.currentA * (resistance * baseParams.pf + reactance * sinPhi);
    assert.ok(Math.abs(r.vdLineToLineV - expected) < 0.001);
    assert.ok(Math.abs(r.vdPercent - (expected / baseParams.systemVoltageV) * 100) < 0.001);
  });

  it('does not round the run ohms before working out the drop', () => {
    // 5000 A copper duct, 0.004 + j0.00632 mohm/ft, 110 ft: R = 0.00044, X = 0.0006952 ohm, sin(phi) = 0.526783.
    // I x (R x 0.85 + X x sin) = 5000 x (0.000374 + 0.00036622) = 3.70110 V, x sqrt(3) = 6.41049 V, 3.0820 % of 208 V.
    // Ohms rounded to 0.0004 and 0.0007 first gave 2.951 % and a pass.
    const r = voltageDropBusDuct({ currentA: 5000, rMohmPerFt: 0.004, xMohmPerFt: 0.00632, lengthFt: 110, pf: 0.85, phases: 3, systemVoltageV: 208 });
    assert.ok(Math.abs(r.vdPercent - 3.0820) < 0.0002, `vd ${r.vdPercent}%`);
    assert.strictEqual(r.passNec, false);
    assert.strictEqual(r.rOhmTotal, 0.00044);
    assert.strictEqual(r.xOhmTotal, 0.0006952);
  });

  it('VD scales linearly with length', () => {
    const r100 = voltageDropBusDuct({ ...baseParams, lengthFt: 100 });
    const r200 = voltageDropBusDuct({ ...baseParams, lengthFt: 200 });
    assert.ok(approx(r200.vdPercent, r100.vdPercent * 2, 0.01),
      `VD should double with double length`);
  });
});

// ---------------------------------------------------------------------------
describe('busway weight', () => {
  // lb/ft, three phases without a neutral, from 800 to 5000 A.
  // Siemens Sentron, section 13 (assets.new.siemens.com ... s13-busway-systems.pdf) and ABB BuyLog, section 13
  // (electrification.us.abb.com/catalog/buylog/13_BuyLog_Busway.pdf). Neither lists aluminum at 5000 A.
  const siemens = { Cu: [9, 10, 12, 14, 17, 22, 30, 33, 43, 56], Al: [6, 7, 8, 9, 10, 13, 15, 17, 22] };
  const abb = { Cu: [8, 10, 12, 14, 16, 21, 26, 32, 42, 52], Al: [6, 7, 8, 9, 10, 12, 17, 19, 25] };
  it('is not lighter than either table, and copper takes the heavier one', () => {
    STANDARD_BUSWAY_RATINGS.forEach((rating, index) => {
      const { Cu, Al } = BUSWAY_LIBRARY[rating].weightLbPerFt;
      assert.strictEqual(Cu, Math.max(siemens.Cu[index], abb.Cu[index]), `${rating} A copper`);
      if (index < siemens.Al.length) assert.ok(Al >= Math.max(siemens.Al[index], abb.Al[index]), `${rating} A aluminum`);
      assert.ok(Al < Cu);
    });
  });
  it('follows the material in the study', () => {
    const weight = material => runBusDuctStudy({ label: 'R', systemVoltageV: 480, currentA: 4800, lengthFt: 50, material, faultCurrentKA: 65 }).selectedBusway.weightLbPerFt;
    assert.deepStrictEqual([weight('Cu'), weight('Al')], [56, 32]); // copper used to weigh 32 as well
  });
});

// ---------------------------------------------------------------------------
describe('busStressForcePerFt()', () => {
  it('returns 0 for zero spacing', () => {
    assert.strictEqual(busStressForcePerFt(65, 0), 0);
  });

  it('returns a positive force for valid inputs', () => {
    const f = busStressForcePerFt(65, 6);
    assert.ok(f > 0, `Expected positive force, got ${f}`);
  });

  it('scales with fault current squared', () => {
    const f1 = busStressForcePerFt(10, 6, 2.2);
    const f2 = busStressForcePerFt(20, 6, 2.2);
    assert.ok(approx(f2, f1 * 4, f1 * 0.1), `Force should scale as I², got f1=${f1}, f2=${f2}`);
  });

  it('scales inversely with spacing', () => {
    const f6  = busStressForcePerFt(65, 6);
    const f12 = busStressForcePerFt(65, 12);
    assert.ok(approx(f6, f12 * 2, f6 * 0.01), `Force should halve when spacing doubles`);
  });

  it('spot check: 65 kA symmetrical, 6-in spacing, peak factor 2.2', () => {
    // Independent SI derivation: Ip = 2.2 × 65 kA = 143 kA;
    // F = (√3/2) × 2e-7 × Ip² / d = 0.866 × 2e-7 × (143000)² / 0.1524 m = 23 242 N/m
    // → × 0.06852 lbf/ft per N/m = 1592.6 lbf/ft
    const Ip = 2.2 * 65000;
    const newtonsPerM = (Math.sqrt(3) / 2) * 2e-7 * Ip * Ip / (6 * 0.0254);
    const expected = newtonsPerM * 0.0685218;
    const f = busStressForcePerFt(65, 6);
    assert.ok(approx(f, expected, expected * 0.002), `Expected ~${expected.toFixed(1)} lbf/ft, got ${f}`);
  });

  // Schneider ECT162, chapter 4 (sti.eduscol.education.fr ... 3347-ect162.pdf): F/l = 0.87 (or 1) x 2e-7 x Ip² / d, "1 if the
  // fault is two phase". 10 kA, peak 17 kA, 6 in: 5.4e-7 x 17000² / 6 = 26.0 lbf/ft. The one-phase run used to get 22.5.
  it('a one-phase run has two conductors with the same current, so no √3/2', () => {
    assert.ok(approx(busStressForcePerFt(10, 6, undefined, 1), 26.01, 0.01));
    assert.ok(approx(busStressForcePerFt(10, 6), 22.53, 0.01));
    const run = phases => runBusDuctStudy({ label: 'R', phases, systemVoltageV: 480, currentA: 700, lengthFt: 50, material: 'Cu', faultCurrentKA: 10, conductorSpacingIn: 6, supportSpanFt: 5 }).faultStress;
    assert.ok(approx(run(1).forcePerFt, 26.01, 0.01));
    assert.ok(approx(run(3).forcePerFt, 22.53, 0.01));
    // The span goes with the square root of the force: 1 / sqrt(0.866) = 1.0746.
    assert.ok(approx(run(3).maxSupportSpanFt / run(1).maxSupportSpanFt, 1.0746, 0.002));
  });

  it('force follows the peak current: about 5x the old RMS-only value at 65 kA', () => {
    const rmsOnly = 0.54 * 65 * 65 / 6; // previous formula: 380 lbf/ft
    assert.ok(busStressForcePerFt(65, 6) / rmsOnly > 4, 'peak-current force must exceed the RMS-only value several-fold');
  });

  it('peak factors follow the UL 857 test levels', () => {
    assert.strictEqual(peakFactorForFault(8), 1.7);
    assert.strictEqual(peakFactorForFault(15), 2.0);
    assert.strictEqual(peakFactorForFault(65), 2.2);
  });
});

// ---------------------------------------------------------------------------
describe('maxSupportSpan()', () => {
  it('returns Infinity for zero force', () => {
    const s = maxSupportSpan(0, 10000, 0.5);
    assert.strictEqual(s, Infinity);
  });

  it('returns 0 for zero allowable stress', () => {
    const s = maxSupportSpan(100, 0, 0.5);
    assert.strictEqual(s, 0);
  });

  it('returns a positive span for valid inputs', () => {
    const s = maxSupportSpan(100, 10000, 0.5);
    assert.ok(s > 0);
  });

  it('span decreases as force increases', () => {
    const s1 = maxSupportSpan(100, 10000, 0.5);
    const s2 = maxSupportSpan(200, 10000, 0.5);
    assert.ok(s1 > s2, `Span should decrease as force increases`);
  });

  it('span increases with higher section modulus', () => {
    const s1 = maxSupportSpan(100, 10000, 0.5);
    const s2 = maxSupportSpan(100, 10000, 1.0);
    assert.ok(s2 > s1, `Higher section modulus should allow longer span`);
  });
});

// ---------------------------------------------------------------------------
describe('selectStandardBusway()', () => {
  it('selects 800 A for 750 A load', () => {
    const r = selectStandardBusway(750);
    assert.strictEqual(r.rating, 800);
    assert.ok(r.adequate);
  });

  it('selects exact match when load equals standard rating', () => {
    const r = selectStandardBusway(2000);
    assert.strictEqual(r.rating, 2000);
    assert.ok(r.adequate);
  });

  it('selects next size up for non-standard requirement', () => {
    const r = selectStandardBusway(1500);
    assert.strictEqual(r.rating, 1600);
  });

  it('returns adequate=false when requirement exceeds largest standard size', () => {
    const r = selectStandardBusway(6000);
    assert.ok(!r.adequate);
  });
});

// ---------------------------------------------------------------------------
describe('runBusDuctStudy() — validation', () => {
  it('returns errors for zero current', () => {
    const r = runBusDuctStudy({ currentA: 0, lengthFt: 100, systemVoltageV: 480, faultCurrentKA: 65 });
    assert.ok(!r.valid);
    assert.ok(r.errors.length > 0);
  });

  it('returns errors for zero length', () => {
    const r = runBusDuctStudy({ currentA: 1000, lengthFt: 0, systemVoltageV: 480, faultCurrentKA: 65 });
    assert.ok(!r.valid);
    assert.ok(r.errors.some(e => /length/i.test(e)));
  });

  it('returns errors for zero fault current', () => {
    const r = runBusDuctStudy({ currentA: 1000, lengthFt: 100, systemVoltageV: 480, faultCurrentKA: 0 });
    assert.ok(!r.valid);
    assert.ok(r.errors.some(e => /fault/i.test(e)));
  });
});

// ---------------------------------------------------------------------------
describe('runBusDuctStudy() — integration', () => {
  const standardInputs = {
    label: 'Main Feeder',
    systemVoltageV: 480,
    phases: 3,
    material: 'Al',
    currentA: 1500,
    lengthFt: 100,
    orientation: 'horizontal',
    ambientC: 40,
    stackedRuns: 1,
    faultCurrentKA: 65,
    conductorSpacingIn: 6,
    supportSpanFt: 10,
  };

  it('returns valid=true for standard inputs', () => {
    const r = runBusDuctStudy(standardInputs);
    assert.ok(r.valid, `Expected valid; errors: ${r.errors.join(', ')}`);
  });

  it('result has all required sections', () => {
    const r = runBusDuctStudy(standardInputs);
    assert.ok(r.ampacity,       'Missing ampacity section');
    assert.ok(r.selectedBusway, 'Missing selectedBusway section');
    assert.ok(r.voltageDrop,    'Missing voltageDrop section');
    assert.ok(r.faultStress,    'Missing faultStress section');
    assert.ok(Array.isArray(r.warnings), 'Missing warnings array');
  });

  it('selects a standard busway rating ≥ required current', () => {
    const r = runBusDuctStudy(standardInputs);
    assert.ok(r.selectedBusway.rating >= standardInputs.currentA,
      `Selected rating ${r.selectedBusway.rating} should be ≥ ${standardInputs.currentA}`);
  });

  it('voltage drop is positive', () => {
    const r = runBusDuctStudy(standardInputs);
    assert.ok(r.voltageDrop.vdPercent > 0);
  });

  it('fault stress force is positive', () => {
    const r = runBusDuctStudy(standardInputs);
    assert.ok(r.faultStress.forcePerFt > 0);
  });

  it('warns when support span exceeds IEEE 605 maximum', () => {
    const r = runBusDuctStudy({ ...standardInputs, faultCurrentKA: 65, supportSpanFt: 50 });
    const hasFaultWarn = r.warnings.some(w => /span/i.test(w));
    if (!r.faultStress.spanPass) {
      assert.ok(hasFaultWarn, 'Should warn when span exceeds maximum');
    }
  });

  it('upsizes busway when derating reduces below load current', () => {
    // edge-on + hot ambient forces derating; stacking further reduces
    const r = runBusDuctStudy({
      ...standardInputs,
      currentA: 1900,
      orientation: 'edgeon',
      ambientC: 55,
      stackedRuns: 2,
    });
    assert.ok(r.valid);
    // With combined derating < 1, a 2000 A base would derate below 1900 A
    // so the selected rating should be 2000 or above
    assert.ok(r.selectedBusway.rating >= 2000,
      `Expected upsized selection ≥ 2000 A, got ${r.selectedBusway.rating}`);
  });

  it('reports catalog-exceeded when no standard busway can meet the load', () => {
    const r = runBusDuctStudy({ ...standardInputs, currentA: 6000 });
    assert.ok(r.valid);
    assert.strictEqual(r.selectedBusway.adequate, false);
    assert.strictEqual(r.selectedBusway.catalogAdequate, false);
    assert.strictEqual(r.selectedBusway.adequacyStatus, 'catalog-exceeded');
    assert.ok(r.warnings.some(w => /no adequate standard busway/i.test(w)));
  });

  it('reports derating-insufficient when the catalog rating is finite but derated ampacity misses load', () => {
    const r = runBusDuctStudy({
      ...standardInputs,
      currentA: 4900,
      orientation: 'edgeon',
      ambientC: 70,
      stackedRuns: 4,
    });
    assert.ok(r.valid);
    assert.strictEqual(r.selectedBusway.catalogAdequate, true);
    assert.strictEqual(r.selectedBusway.deratingAdequate, false);
    assert.strictEqual(r.selectedBusway.adequate, false);
    assert.strictEqual(r.selectedBusway.adequacyStatus, 'derated-insufficient');
    assert.ok(r.warnings.some(w => /derated ampacity.*below/i.test(w)));
  });
});


// ---------------------------------------------------------------------------
describe('review regressions: impedance scale and adequacy', () => {
  it('a 2000 A copper duct does not have 4/0 AWG cable resistance (old table: 0.095 mΩ/ft)', () => {
    assert.ok(BUSWAY_LIBRARY[2000].Cu.r < 0.02, `R = ${BUSWAY_LIBRARY[2000].Cu.r} mΩ/ft`);
    // Resistance must fall roughly in proportion to the rating
    assert.ok(BUSWAY_LIBRARY[800].Cu.r / BUSWAY_LIBRARY[4000].Cu.r > 4);
  });

  it('a 2000 A copper run of 100 ft at full load drops about 1% (not ~7%)', () => {
    const e = BUSWAY_LIBRARY[2000].Cu;
    const r = voltageDropBusDuct({ currentA: 2000, rMohmPerFt: e.r, xMohmPerFt: e.x, lengthFt: 100, pf: 0.85, systemVoltageV: 480 });
    assert.ok(r.vdPercent > 0.5 && r.vdPercent < 2, `vd ${r.vdPercent}%`);
  });

  it('study reports adequate=false when the load exceeds the largest standard busway', () => {
    const r = runBusDuctStudy({ systemVoltageV: 480, material: 'Cu', currentA: 6500, lengthFt: 50, faultCurrentKA: 65 });
    assert.strictEqual(r.selectedBusway.adequate, false);
    const ok = runBusDuctStudy({ systemVoltageV: 480, material: 'Cu', currentA: 1500, lengthFt: 50, faultCurrentKA: 65 });
    assert.strictEqual(ok.selectedBusway.adequate, true);
  });

  it('a blank support span or conductor spacing is not checked, rather than assumed', () => {
    // Before: a blank span became 10 ft and a blank spacing 6 in, which passed at a low fault current.
    // Force goes with the square of the fault current, so at 1 kA it is small and 10 ft passes.
    const base = { systemVoltageV: 480, material: 'Cu', currentA: 1500, lengthFt: 50, faultCurrentKA: 1 };
    assert.strictEqual(runBusDuctStudy({ ...base, conductorSpacingIn: 6, supportSpanFt: 10 }).faultStress.spanPass, true);
    const noSpan = runBusDuctStudy({ ...base, conductorSpacingIn: 6, supportSpanFt: NaN });
    assert.strictEqual(noSpan.faultStress.spanPass, null);
    assert.ok(noSpan.faultStress.maxSupportSpanFt > 0, 'the maximum span is still shown');
    assert.ok(noSpan.warnings.some(w => /support span was not checked\. Enter the installed support span/i.test(w)));
    const noSpacing = runBusDuctStudy({ ...base, conductorSpacingIn: null, supportSpanFt: 10 });
    assert.strictEqual(noSpacing.faultStress.spanPass, null);
    assert.strictEqual(noSpacing.faultStress.forcePerFt, null);
  });
});
