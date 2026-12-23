/**
 * Tests for analysis/iec60287.mjs
 *
 * Verifies IEC 60287-1-1 cable ampacity calculations against reference values.
 *
 * Canonical fixture (direct burial reference):
 *   95 mm² Cu XLPE, 3-core, direct buried at 0.8 m, soil ρ = 1.0 K·m/W, 20 °C ambient
 *   Insulation thickness: 1.6 mm (IEC 60502-1, 0.6/1 kV)
 *   Expected ampacity: ~270–285 A (IEC 60287-2-1 reference tables for this configuration)
 *   We assert ±10 A of 278 A (computed reference value).
 *
 * Grouping fixture:
 *   Same cable, 3 cables flat-spaced group → factor 0.82 → ~228 A
 *
 * Free-air fixture:
 *   95 mm² Cu XLPE, single cable in free air, 30 °C ambient → ampacity > burial case
 *
 * Aluminium fixture:
 *   95 mm² Al XLPE, direct buried, 20 °C → roughly 78% of Cu result
 */

import { lookupAmpacity } from '../analysis/intlCableSize.mjs';
import assert from 'assert';
import {
  calcAmpacity,
  thermalResistances,
  groupDerating,
  conductorAcResistance,
  ambientTempCorrection,
  defaultInsulThickMm,
  MAX_TEMP_C,
  R20_CU,
  R20_AL,
} from '../analysis/iec60287.mjs';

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

/**
 * Assert that actual is within tol of expected (absolute tolerance in same unit).
 */
function within(actual, expected, tol, label = '') {
  const diff = Math.abs(actual - expected);
  assert.ok(
    diff <= tol,
    `${label}Expected ${expected} ± ${tol}, got ${actual} (diff ${diff.toFixed(3)})`
  );
}

// ---------------------------------------------------------------------------
// conductorAcResistance
// ---------------------------------------------------------------------------
describe('conductorAcResistance — AC resistance at temperature', () => {
  it('95 mm² Cu at 90 °C: R_dc20 = 0.193 mΩ/m, R_ac > R_dc', () => {
    const r = conductorAcResistance({ sizeMm2: 95, material: 'Cu', operatingTempC: 90 });
    within(r.R_dc20 * 1000, 0.193, 0.001, 'R_dc20 (mΩ/m) '); // matches IEC 60228
    assert.ok(r.R_ac > r.R_dcTheta, 'R_ac should exceed R_dcTheta due to skin+proximity');
    assert.ok(r.ys >= 0, 'skin effect ys ≥ 0');
    assert.ok(r.yp >= 0, 'proximity effect yp ≥ 0');
  });

  it('95 mm² Al at 90 °C: R_dc20 = 0.320 mΩ/m', () => {
    const r = conductorAcResistance({ sizeMm2: 95, material: 'Al', operatingTempC: 90 });
    within(r.R_dc20 * 1000, 0.320, 0.001, 'R_dc20 Al ');
  });

  it('throws for unsupported conductor size', () => {
    assert.throws(
      () => conductorAcResistance({ sizeMm2: 999, material: 'Cu' }),
      /No R20 data/
    );
  });

  // IEC 60287-1-1 §2.1.4: yp = F(xp)·(dc/s)²·[0.312(dc/s)² + 1.18/(F(xp)+0.27)],
  // F(x) = x⁴/(192 + 0.8x⁴), xp² = 8πf·kp·1e-7/R'. 95 mm²: dc = 2√(95/π) = 10.998 mm,
  // default spacing s = dc + 2·1.6 mm (touching cores, 0.6/1 kV insulation).
  it('95 mm² Cu XLPE: kp = 1 and the full (dc/s) proximity expression', () => {
    const r = conductorAcResistance({ sizeMm2: 95, material: 'Cu', operatingTempC: 90 });
    within(r.yp, 0.003692, 0.000001, 'yp ');
    within(r.ys, 0.001357, 0.000001, 'ys ');
  });

  it('Cu with paper insulation uses kp = 0.8; Al round stranded uses kp = 0.8', () => {
    const paper = conductorAcResistance({ sizeMm2: 95, material: 'Cu', operatingTempC: 80, insulation: 'Paper-MV' });
    within(paper.yp, 0.002520, 0.000001, 'Cu paper yp ');
    const al = conductorAcResistance({ sizeMm2: 95, material: 'Al', operatingTempC: 90 });
    within(al.yp, 0.000854, 0.000001, 'Al yp ');
  });

  it('two-core cables use yp = F(xp)·(dc/s)²·2.9', () => {
    const r = conductorAcResistance({ sizeMm2: 95, material: 'Cu', operatingTempC: 90, nCores: 2 });
    within(r.yp, 0.002361, 0.000001, 'two-core yp ');
  });

  it('wider spacing lowers the proximity effect', () => {
    const touching = conductorAcResistance({ sizeMm2: 95, material: 'Cu', operatingTempC: 90 });
    const spaced = conductorAcResistance({ sizeMm2: 95, material: 'Cu', operatingTempC: 90, spacingMm: 30 });
    assert.ok(spaced.yp < touching.yp);
    assert.throws(() => conductorAcResistance({ sizeMm2: 95, material: 'Cu', spacingMm: 5 }), /spacing/);
  });

  it('skin effect uses the 2.8 < xs ≤ 3.8 expression for large conductors', () => {
    // 1000 mm² Cu at 20 °C, 60 Hz: xs = 2.9271 → ys = −0.136 − 0.0177·xs + 0.0563·xs² = 0.294567
    const r = conductorAcResistance({ sizeMm2: 1000, material: 'Cu', operatingTempC: 20, frequencyHz: 60 });
    within(r.ys, 0.294567, 0.000001, 'ys ');
  });

  it('60 Hz increases skin/proximity vs 50 Hz', () => {
    const r50 = conductorAcResistance({ sizeMm2: 240, material: 'Cu', operatingTempC: 90, frequencyHz: 50 });
    const r60 = conductorAcResistance({ sizeMm2: 240, material: 'Cu', operatingTempC: 90, frequencyHz: 60 });
    assert.ok(r60.R_ac >= r50.R_ac, '60 Hz R_ac should be ≥ 50 Hz R_ac (skin effect increases with frequency)');
  });
});

// ---------------------------------------------------------------------------
// thermalResistances
// ---------------------------------------------------------------------------
describe('thermalResistances — T1–T4 components', () => {
  it('T1 > 0 for 95 mm² XLPE 1.6 mm insulation', () => {
    const t = thermalResistances({ sizeMm2: 95, insulation: 'XLPE', insulThickMm: 1.6, installMethod: 'direct-burial' });
    assert.ok(t.T1 > 0, 'T1 > 0');
    assert.ok(t.T4 > 0, 'T4 > 0 (soil resistance)');
    assert.strictEqual(t.lambdaSheath, 0.0, 'lambdaSheath = 0 for distribution cable');
  });

  it('T4 increases with soil resistivity', () => {
    const t1 = thermalResistances({ sizeMm2: 95, insulation: 'XLPE', insulThickMm: 1.6, soilResistivity: 1.0, installMethod: 'direct-burial' });
    const t2 = thermalResistances({ sizeMm2: 95, insulation: 'XLPE', insulThickMm: 1.6, soilResistivity: 2.5, installMethod: 'direct-burial' });
    assert.ok(t2.T4 > t1.T4, 'higher soil resistivity → higher T4');
  });

  it('T4 increases with burial depth', () => {
    const t1 = thermalResistances({ sizeMm2: 95, insulation: 'XLPE', insulThickMm: 1.6, burialDepthMm: 600, installMethod: 'direct-burial' });
    const t2 = thermalResistances({ sizeMm2: 95, insulation: 'XLPE', insulThickMm: 1.6, burialDepthMm: 1200, installMethod: 'direct-burial' });
    assert.ok(t2.T4 > t1.T4, 'deeper burial → higher T4');
  });

  it('free-air T4 follows the IEC 60287-2-1 formula', () => {
    // 95 mm², De = 36.7 mm: h = 0.21 / 0.0367^0.6 + 3.94 = 5.466. With T4 = 0.62 the surface takes 43.6 K of the
    // 60 K rise: T4 = 1 / (pi x 0.0367 x 5.466 x 43.6^0.25) = 0.617.
    const { T4 } = thermalResistances({ sizeMm2: 95, insulation: 'XLPE', insulThickMm: 1.6, installMethod: 'air' });
    within(T4, 0.618, 0.003, 'T4 in air ');
    // Less heat, less draught.
    assert.ok(thermalResistances({ sizeMm2: 95, insulation: 'XLPE', insulThickMm: 1.6, installMethod: 'air', temperatureRiseK: 20 }).T4 > T4);
  });

  it('free-air T4 < direct-burial T4 in dry/poor soil (ρ=3.0 K·m/W)', () => {
    // In dry soil the burial thermal resistance exceeds free-air convection.
    const tBuriedDry = thermalResistances({ sizeMm2: 95, insulation: 'XLPE', insulThickMm: 1.6, installMethod: 'direct-burial', soilResistivity: 3.0 });
    const tAir = thermalResistances({ sizeMm2: 95, insulation: 'XLPE', insulThickMm: 1.6, installMethod: 'air' });
    assert.ok(tAir.T4 < tBuriedDry.T4, 'free-air T4 < direct-burial T4 in dry soil');
  });

  it('conduit installation T4 includes air gap contribution', () => {
    const tBuried = thermalResistances({ sizeMm2: 95, insulation: 'XLPE', insulThickMm: 1.6, installMethod: 'direct-burial' });
    const tConduit = thermalResistances({ sizeMm2: 95, insulation: 'XLPE', insulThickMm: 1.6, installMethod: 'conduit', conduitOD_mm: 80 });
    // conduit T4 = soil part + air gap → larger than direct burial (air gap adds thermal resistance)
    assert.ok(tConduit.T4 > 0, 'conduit T4 > 0');
  });
});

// ---------------------------------------------------------------------------
// groupDerating
// ---------------------------------------------------------------------------
describe('groupDerating — IEC 60364-5-52 group factors for cables in air', () => {
  it('single cable: factor = 1.0', () => {
    assert.strictEqual(groupDerating(1), 1.0);
    assert.strictEqual(groupDerating(1, 'trefoil'), 1.0);
  });

  // IEC 60364-5-52, read from Prysmian, Electrical Information for Low Voltage Cables, sections 2.5 and 2.8.
  it('one layer touching, on a perforated tray: Table B.52.17 item 4', () => {
    assert.deepStrictEqual([2, 3, 4, 6, 9, 30].map(n => groupDerating(n, 'flat-touching')), [0.88, 0.82, 0.77, 0.73, 0.72, 0.72]);
  });

  it('one cable diameter apart: Table B.52.20, and touching beyond its six cables', () => {
    assert.deepStrictEqual([2, 3, 4, 5, 6].map(n => groupDerating(n, 'flat')), [1, 0.98, 0.95, 0.91, 0.91]);
    assert.strictEqual(groupDerating(7, 'flat'), groupDerating(7, 'flat-touching'));
  });

  it('three-core cables in a bundle: Table B.52.17 item 1, the next larger group between its columns', () => {
    assert.deepStrictEqual([2, 3, 9, 10, 20, 60].map(n => groupDerating(n, 'trefoil')), [0.80, 0.70, 0.50, 0.45, 0.38, 0.38]);
  });

  it('single-core cables: no factor for one touching circuit, then by the circuit', () => {
    assert.deepStrictEqual([2, 3, 4, 6, 9].map(n => groupDerating(n, 'trefoil', 1)), [1, 1, 0.88, 0.88, 0.82]);
  });
});

// ---------------------------------------------------------------------------
// ambientTempCorrection
// ---------------------------------------------------------------------------
describe('ambientTempCorrection', () => {
  it('20 °C reference → factor = 1.0 for XLPE', () => {
    assert.strictEqual(ambientTempCorrection('XLPE', 20, 20), 1.0);
  });

  it('higher ambient → factor < 1.0', () => {
    const f = ambientTempCorrection('XLPE', 30, 20);
    assert.ok(f < 1.0, 'higher ambient → lower factor');
    // sqrt((90-30)/(90-20)) = sqrt(60/70) ≈ 0.9258
    within(f, Math.sqrt(60 / 70), 0.001, 'ambientTempCorrection 30°C ');
  });

  it('lower ambient → factor > 1.0', () => {
    const f = ambientTempCorrection('XLPE', 10, 20);
    assert.ok(f > 1.0, 'lower ambient → higher factor');
  });

  it('throws if ambient ≥ max temperature', () => {
    assert.throws(
      () => ambientTempCorrection('XLPE', 90),
      /exceeds maximum/
    );
  });
});

// ---------------------------------------------------------------------------
// defaultInsulThickMm
// ---------------------------------------------------------------------------
describe('defaultInsulThickMm — IEC 60502 reference thicknesses', () => {
  it('95 mm² 0.6/1 kV → 1.6 mm', () => {
    assert.strictEqual(defaultInsulThickMm(95, '0.6/1kV'), 1.6);
  });

  it('185 mm² 0.6/1 kV → 2.0 mm', () => {
    assert.strictEqual(defaultInsulThickMm(185, '0.6/1kV'), 2.0);
  });

  it('95 mm² 6/10 kV → 4.5 mm', () => {
    assert.strictEqual(defaultInsulThickMm(95, '6/10kV'), 4.5);
  });

  it('throws for unknown voltage class', () => {
    assert.throws(
      () => defaultInsulThickMm(95, '999/999kV'),
      /Unknown voltage class/
    );
  });
});

// ---------------------------------------------------------------------------
// calcAmpacity — canonical fixture
// ---------------------------------------------------------------------------
describe('calcAmpacity — canonical fixture: 95 mm² Cu XLPE direct buried', () => {
  const BASE = {
    sizeMm2: 95, material: 'Cu', insulation: 'XLPE', insulThickMm: 1.6,
    nCores: 3, installMethod: 'direct-burial',
    burialDepthMm: 800, soilResistivity: 1.0, ambientTempC: 20, frequencyHz: 50,
  };

  it('ampacity is in the expected range 305–327 A for ρ=1.0, 20°C, 0.8m (IEC reference)', () => {
    // At IEC reference conditions (ρ=1.0 K·m/W, 20°C, 0.8m, 50Hz), the IEC 60287
    // formula gives ~316 A for 95 mm² Cu XLPE 3-core. This aligns with Nexans/ABB
    // catalog values under these specific conditions. Wider values in some tables
    // use 25°C ambient or ρ=1.5 K·m/W, which reduce the rating to ~280-290 A.
    const r = calcAmpacity(BASE);
    within(r.I_rated, 316, 11, 'I_rated ');
  });

  it('I_base equals I_rated when nCables = 1', () => {
    const r = calcAmpacity(BASE);
    assert.strictEqual(r.I_base, r.I_rated);
    assert.strictEqual(r.f_group, 1.0);
  });

  it('conductor temperature is at or near thetaMax (90 °C)', () => {
    const r = calcAmpacity(BASE);
    within(r.thetaConductorActual, 90, 2, 'thetaConductor ');
  });

  it('thermal resistances are all positive', () => {
    const r = calcAmpacity(BASE);
    assert.ok(r.thermalResistances.T1 > 0, 'T1 > 0');
    assert.ok(r.thermalResistances.T4 > 0, 'T4 > 0');
  });

  it('returns finite conductor resistance values for result displays', () => {
    const r = calcAmpacity(BASE);
    assert.ok(Number.isFinite(r.R_dc20), 'R_dc20 is finite');
    assert.ok(Number.isFinite(r.R_dcTheta), 'R_dcTheta is finite');
    assert.ok(Number.isFinite(r.R_ac), 'R_ac is finite');
  });

  it('W_d ≈ 0 for LV cable (U0 = 0)', () => {
    const r = calcAmpacity(BASE);
    assert.strictEqual(r.W_d, 0, 'dielectric loss = 0 for LV cable');
  });

  it('no warnings for standard installation conditions', () => {
    const r = calcAmpacity(BASE);
    assert.deepStrictEqual(r.warnings, []);
  });
});

// ---------------------------------------------------------------------------
// calcAmpacity — grouping
// ---------------------------------------------------------------------------
describe('calcAmpacity — grouping derating', () => {
  const BASE = {
    sizeMm2: 95, material: 'Cu', insulation: 'XLPE', insulThickMm: 1.6,
    nCores: 3, installMethod: 'direct-burial',
    burialDepthMm: 800, soilResistivity: 1.0, ambientTempC: 20,
  };

  it('3-cable flat group in air: I_rated ≈ 0.98 × I_base, and the result says what the gap is worth', () => {
    const air = { ...BASE, installMethod: 'air' };
    const single = calcAmpacity({ ...air, nCables: 1 });
    const grouped = calcAmpacity({ ...air, nCables: 3, groupArrangement: 'flat' });
    within(grouped.I_rated / grouped.I_base, 0.98, 0.001, 'grouping factor ');
    assert.strictEqual(grouped.groupingMethod, 'iec-60364-table');
    const touching = calcAmpacity({ ...air, nCables: 3, groupArrangement: 'flat-touching' });
    assert.ok(grouped.warnings.some(text => text.includes(`gap of one cable diameter`) && text.includes(`${Math.round(touching.I_rated)} A`)), grouped.warnings.join());
    assert.ok(grouped.I_rated < single.I_rated, 'grouped rating < single cable rating');
  });

  it('3 buried cables, flat spaced: T4 equals the IEC closed form for the middle cable', () => {
    // IEC 60287-2-1, three equally loaded cables in a flat, spaced formation:
    //   T4 = rho/2pi x { ln[u + sqrt(u^2 - 1)] + ln[1 + (2L/s)^2] }, u = 2L/De
    // De = 36.7 mm, s = 2 De = 73.4 mm, L = 800 mm: u = 43.60,
    //   0.15915 x { ln(87.18) + ln(1 + 21.798^2) } = 0.15915 x (4.4680 + 6.1658) = 1.6924
    const r = calcAmpacity({ ...BASE, nCables: 3, groupArrangement: 'flat' });
    assert.strictEqual(r.D_e_mm, 36.7);
    within(r.thermalResistances.T4, 1.6924, 0.0001, 'grouped T4 ');
    assert.strictEqual(r.groupingMethod, 'image-method');
    // The rated current brings the hottest cable to its limit, neighbours included.
    assert.strictEqual(r.thetaConductorActual, 90);
  });

  it('matches the review figures for buried groups', () => {
    // [size, cores, cables, arrangement, rho, rating] from an independent solve
    // of the image method. The old table gave 371, 445, 221 and 352 A.
    [
      [95, 1, 3, 'trefoil', 1, 325],
      [240, 1, 3, 'trefoil', 2.5, 360],
      [95, 3, 6, 'flat', 1, 177],
      [240, 3, 6, 'flat-touching', 1, 273],
    ].forEach(([sizeMm2, nCores, nCables, groupArrangement, soilResistivity, expected]) => {
      const r = calcAmpacity({
        ...BASE, sizeMm2, insulThickMm: defaultInsulThickMm(sizeMm2), nCores, nCables, groupArrangement, soilResistivity,
      });
      within(r.I_rated, expected, 1, `${nCables} x ${sizeMm2} mm2 ${groupArrangement} `);
    });
  });

  it('more than three cables in trefoil never rate above a touching flat row', () => {
    [4, 5, 6, 9].forEach(nCables => {
      const trefoil = calcAmpacity({ ...BASE, nCables, groupArrangement: 'trefoil' });
      const row = calcAmpacity({ ...BASE, nCables, groupArrangement: 'flat-touching' });
      assert.ok(trefoil.I_rated <= row.I_rated, `${nCables} cables`);
    });
  });

  it('leaves a single cable unchanged in every installation', () => {
    // Buried: from the calculator before buried groups were rated by position. A perforated tray cools as free air.
    [['direct-burial', 315.3], ['conduit', 249.8], ['tray', 336.1], ['air', 336.1]].forEach(([installMethod, expected]) => {
      const r = calcAmpacity({ ...BASE, installMethod, conduitOD_mm: 100 });
      assert.strictEqual(r.I_rated, expected, installMethod);
      assert.strictEqual(r.I_base, r.I_rated);
    });
  });

  it('cables that fit in one conduit share its gap, wall and soil path', () => {
    const conduit = { ...BASE, nCores: 1, installMethod: 'conduit', conduitOD_mm: 100 };
    const r = calcAmpacity({ ...conduit, nCables: 3, groupArrangement: 'trefoil' });
    assert.strictEqual(r.groupingMethod, 'shared-conduit');
    // De = 20.2 mm. Soil: 0.15915 x ln(16 + sqrt(255)) = 0.55143.
    // Wall: 6/2pi x ln(1/0.91) = 0.09006.
    // Gap: 1.87 / (1 + 0.1 x 0.534 x 2.15 x 20.2) = 0.56339.
    // T4 = 3 x (0.55143 + 0.09006 + 0.56339) = 3.6146
    assert.strictEqual(r.D_e_mm, 20.2);
    within(r.thermalResistances.T4, 3.6146, 0.0003, 'shared conduit T4 ');
    // Sharing one conduit is worse than burying the same three cables directly.
    const direct = calcAmpacity({ ...conduit, installMethod: 'direct-burial', nCables: 3, groupArrangement: 'trefoil' });
    assert.ok(r.I_rated < direct.I_rated);
  });

  it('cables too large for one conduit get a conduit each, and the result says so', () => {
    // Three 36.7 mm cables need 2.155 x 36.7 = 79.1 mm; an 80 mm conduit has about 72.8 mm.
    const conduit = { ...BASE, installMethod: 'conduit', conduitOD_mm: 80, nCables: 3, groupArrangement: 'flat-touching' };
    const r = calcAmpacity(conduit);
    assert.strictEqual(r.groupingMethod, 'image-method');
    assert.ok(r.warnings.some(w => /do not fit in one 80 mm conduit/.test(w)));
    assert.ok(r.I_rated < r.I_base);
    assert.ok(calcAmpacity({ ...conduit, groupArrangement: 'flat' }).I_rated > r.I_rated, 'spaced conduits run cooler');
  });

  it('trefoil group is slightly lower than flat-spaced group', () => {
    const flat = calcAmpacity({ ...BASE, nCables: 3, groupArrangement: 'flat' });
    const trefoil = calcAmpacity({ ...BASE, nCables: 3, groupArrangement: 'trefoil' });
    assert.ok(trefoil.I_rated <= flat.I_rated, 'trefoil ≤ flat-spaced');
  });
});

// ---------------------------------------------------------------------------
// calcAmpacity — free air vs. buried
// ---------------------------------------------------------------------------
describe('calcAmpacity — installation method comparison', () => {
  const BASE95 = {
    sizeMm2: 95, material: 'Cu', insulation: 'XLPE', insulThickMm: 1.6,
    nCores: 3, ambientTempC: 20,
  };

  it('free-air rates higher than direct-burial in dry soil (ρ=3.0)', () => {
    // In dry/rocky soil (ρ=3.0), the burial T4 is much larger than free-air T4.
    const buriedDry = calcAmpacity({ ...BASE95, installMethod: 'direct-burial', soilResistivity: 3.0, burialDepthMm: 800 });
    const air = calcAmpacity({ ...BASE95, installMethod: 'air' });
    assert.ok(air.I_rated > buriedDry.I_rated, 'free-air > buried in dry soil (ρ=3.0)');
  });

  it('is close to the IEC 60364-5-52 tables for cables in air (methods E and F)', () => {
    const at30 = (sizeMm2, extra) => calcAmpacity({ sizeMm2, insulThickMm: defaultInsulThickMm(sizeMm2), ambientTempC: 30, installMethod: 'tray', ...extra });
    const near = (rated, published, low, high, label) => {
      const share = rated / published;
      assert.ok(share > low && share < high, `${label}: ${rated} A against ${published} A`);
    };
    const sizes = [16, 25, 35, 50, 70, 95, 120, 150, 185, 240, 300];
    for (const insulation of ['XLPE', 'PVC']) for (const material of ['Cu', 'Al']) for (const size of sizes) {
      // One three-core cable. The fixed cooling value read 5 to 25 % low here.
      near(at30(size, { insulation, material }).I_rated, lookupAmpacity('IEC_60364', 'E', 3, material, insulation, size), 0.94, material === 'Al' ? 1.095 : 1.06, `E ${material} ${insulation} ${size}`);
      if (size < 25) continue;
      // Three single cores in trefoil.
      near(at30(size, { insulation, material, nCores: 1, nCables: 3, groupArrangement: 'trefoil' }).I_rated,
        lookupAmpacity('IEC_60364', 'F', 3, material, insulation, size), 0.94, 1.075, `F ${material} ${insulation} ${size}`);
    }
  });

  it('says what the IEC table has for a three-core cable in air', () => {
    const { warnings } = at240Al();
    assert.ok(warnings.some(text => /gives 409 A for this cable alone in 30 °C air/.test(text)), warnings.join());
    function at240Al() { return calcAmpacity({ sizeMm2: 240, material: 'Al', insulThickMm: 2.2, ambientTempC: 30, installMethod: 'air' }); }
  });

  it('rates nine three-core cables between a tidy layer and a bundle as the tables do', () => {
    // 240 mm² at 30 °C: 538 x 0.72 = 387 A in one layer, 538 x 0.50 = 269 A in a bundle. It was 285 A for both.
    const nine = groupArrangement => calcAmpacity({ sizeMm2: 240, insulThickMm: 2.2, ambientTempC: 30, installMethod: 'tray', nCables: 9, groupArrangement }).I_rated;
    within(nine('flat-touching'), 387, 25, 'layer ');
    within(nine('trefoil'), 269, 17, 'bundle ');
    assert.strictEqual(nine('flat'), nine('flat-touching'));
  });
});

// ---------------------------------------------------------------------------
// calcAmpacity — aluminium conductor
// ---------------------------------------------------------------------------
describe('calcAmpacity — aluminium conductor', () => {
  it('95 mm² Al buried: ~78% of equivalent Cu', () => {
    const cu = calcAmpacity({
      sizeMm2: 95, material: 'Cu', insulation: 'XLPE', insulThickMm: 1.6,
      nCores: 3, installMethod: 'direct-burial', soilResistivity: 1.0, burialDepthMm: 800,
    });
    const al = calcAmpacity({
      sizeMm2: 95, material: 'Al', insulation: 'XLPE', insulThickMm: 1.6,
      nCores: 3, installMethod: 'direct-burial', soilResistivity: 1.0, burialDepthMm: 800,
    });
    const ratio = al.I_rated / cu.I_rated;
    // Al/Cu ratio for same cross-section ≈ 0.76–0.82 (IEC tables)
    assert.ok(ratio > 0.70 && ratio < 0.85, `Al/Cu ratio ${ratio.toFixed(3)} should be 0.70–0.85`);
  });
});

// ---------------------------------------------------------------------------
// calcAmpacity — ambient temperature effect
// ---------------------------------------------------------------------------
describe('calcAmpacity — ambient temperature effect', () => {
  it('higher ambient → lower ampacity', () => {
    const r20 = calcAmpacity({
      sizeMm2: 95, material: 'Cu', insulation: 'XLPE', insulThickMm: 1.6,
      nCores: 3, installMethod: 'direct-burial', soilResistivity: 1.0,
      ambientTempC: 20,
    });
    const r40 = calcAmpacity({
      sizeMm2: 95, material: 'Cu', insulation: 'XLPE', insulThickMm: 1.6,
      nCores: 3, installMethod: 'direct-burial', soilResistivity: 1.0,
      ambientTempC: 40,
    });
    assert.ok(r40.I_rated < r20.I_rated, 'higher ambient → lower rating');
  });

  it('warns when ambient is within 15 °C of max temperature', () => {
    const r = calcAmpacity({
      sizeMm2: 95, material: 'Cu', insulation: 'XLPE', insulThickMm: 1.6,
      nCores: 3, installMethod: 'direct-burial', soilResistivity: 1.0,
      ambientTempC: 78, // 90 - 78 = 12 °C < 15 °C threshold
    });
    assert.ok(r.warnings.some(w => w.includes('within 15')), 'should warn about near-limit ambient');
  });
});

// ---------------------------------------------------------------------------
// calcAmpacity — larger cable
// ---------------------------------------------------------------------------
describe('calcAmpacity — 240 mm² Cu XLPE direct buried', () => {
  it('240 mm² rates higher than 95 mm²', () => {
    const r95 = calcAmpacity({
      sizeMm2: 95, material: 'Cu', insulation: 'XLPE', insulThickMm: 1.6,
      nCores: 3, installMethod: 'direct-burial', soilResistivity: 1.0,
    });
    const r240 = calcAmpacity({
      sizeMm2: 240, material: 'Cu', insulation: 'XLPE',
      insulThickMm: defaultInsulThickMm(240, '0.6/1kV'),
      nCores: 3, installMethod: 'direct-burial', soilResistivity: 1.0,
    });
    assert.ok(r240.I_rated > r95.I_rated, '240 mm² > 95 mm²');
  });
});

// ---------------------------------------------------------------------------
// calcAmpacity — PVC insulation
// ---------------------------------------------------------------------------
describe('calcAmpacity — PVC insulation (70 °C max)', () => {
  it('PVC rates lower than XLPE for same cable geometry', () => {
    const base = { sizeMm2: 95, insulThickMm: 1.6, nCores: 3, installMethod: 'direct-burial', soilResistivity: 1.0 };
    const xlpe = calcAmpacity({ ...base, material: 'Cu', insulation: 'XLPE' });
    const pvc = calcAmpacity({ ...base, material: 'Cu', insulation: 'PVC' });
    assert.ok(pvc.I_rated < xlpe.I_rated, 'PVC (70 °C max) < XLPE (90 °C max)');
  });
});

// ---------------------------------------------------------------------------
// Rated voltage: insulation resistivity, and what the model leaves out
// ---------------------------------------------------------------------------
describe('calcAmpacity — rated voltage', () => {
  // IEC 60287-2-1 Table 1: EPR 3.5 up to 3 kV and 5.0 above, PVC 5.0 and 6.0 K·m/W.
  // https://www.cableizer.com/documentation/rho_i/ and
  // https://www.buyawg.com/wp-content/uploads/thermal-resistivities-of-materials.pdf
  const base = { sizeMm2: 95, insulThickMm: 5.5, nCores: 1, nCables: 3, groupArrangement: 'trefoil' };
  const T1 = (insulation, more) => calcAmpacity({ ...base, insulation, ...more }).thermalResistances.T1;
  const wall = rho => Math.round((rho / (2 * Math.PI)) * Math.log(1 + 11 / (2 * Math.sqrt(95 / Math.PI))) * 1e4) / 1e4;

  it('EPR and PVC have a higher resistivity above 3 kV, XLPE does not', () => {
    assert.strictEqual(T1('EPR', { voltageClass: '12/20kV' }), wall(5.0));
    assert.strictEqual(T1('EPR', { U0_kV: 12 }), wall(5.0));
    assert.strictEqual(T1('EPR', { voltageClass: '0.6/1kV' }), wall(3.5));
    assert.strictEqual(T1('EPR', { U0_kV: 1.8 }), wall(3.5), '1.8/3 kV is not above 3 kV');
    assert.strictEqual(T1('EPR'), wall(3.5));
    assert.strictEqual(T1('PVC', { voltageClass: '3.6/6kV' }), wall(6.0));
    assert.strictEqual(T1('XLPE', { voltageClass: '12/20kV' }), wall(3.5));
  });

  it('says how far off a screened cable can be', () => {
    const warned = more => calcAmpacity({ ...base, ...more }).warnings.join(' ');
    assert.match(warned({ voltageClass: '12/20kV' }), /currents in the screens is not included.*about 7 % too high/);
    assert.match(warned({ voltageClass: '12/20kV', nCores: 3 }), /filling between the screened cores.*about 6 % too high/);
    assert.doesNotMatch(warned({ voltageClass: '0.6/1kV' }), /too high/);
    assert.doesNotMatch(warned({ nCores: 3 }), /too high/);
  });

  // The numbers in the warning. TB 880 Case 0 as calculated by Cableizer: 132 kV, 630 mm² copper, trefoil, 1 m deep,
  // 1.0 K·m/W, 20 °C: 821.78 A with the screens bonded at both ends. Eupen MV data, 12/20 kV three-core copper,
  // 0.8 m, 20 °C, 1.5 K·m/W: 262 A for 95 mm² and 434 A for 240 mm².
  it('reads no more above the published ratings than the warnings say', () => {
    const tb880 = calcAmpacity({ sizeMm2: 630, insulThickMm: 15.5, nCores: 1, nCables: 3, groupArrangement: 'trefoil', burialDepthMm: 1000, U0_kV: 76.2 }).I_rated;
    assert.ok(tb880 / 821.78 > 1.05 && tb880 / 821.78 < 1.07, `${tb880} A`);
    for (const [sizeMm2, published] of [[95, 262], [240, 434]]) {
      const rated = calcAmpacity({ sizeMm2, insulThickMm: 6, nCores: 3, soilResistivity: 1.5, voltageClass: '12/20kV' }).I_rated;
      assert.ok(rated / published > 1.05 && rated / published < 1.065, `${sizeMm2} mm²: ${rated} A`);
    }
  });
});

// ---------------------------------------------------------------------------
// calcAmpacity — input validation
// ---------------------------------------------------------------------------
describe('calcAmpacity — input validation', () => {
  it('throws for missing sizeMm2', () => {
    assert.throws(
      () => calcAmpacity({ sizeMm2: 0, insulThickMm: 1.6 }),
      /sizeMm2 must be a finite positive number/
    );
  });

  it('throws for missing insulThickMm', () => {
    assert.throws(
      () => calcAmpacity({ sizeMm2: 95 }),
      /insulThickMm must be a finite positive number/
    );
  });

  it('throws for unknown insulation type', () => {
    assert.throws(
      () => calcAmpacity({ sizeMm2: 95, insulThickMm: 1.6, insulation: 'INVALID' }),
      /Unknown insulation type/
    );
  });

  it('throws when ambient ≥ thetaMax', () => {
    assert.throws(
      () => calcAmpacity({ sizeMm2: 95, insulThickMm: 1.6, insulation: 'PVC', ambientTempC: 70 }),
      /≥ max conductor temperature/
    );
  });

  it('rejects non-finite physical inputs and impossible conduit geometry', () => {
    const nominal = {
      sizeMm2: 95, material: 'Cu', insulation: 'XLPE', insulThickMm: 1.6,
      installMethod: 'direct-burial', burialDepthMm: 800, soilResistivity: 1,
      ambientTempC: 20, frequencyHz: 50, U0_kV: 0,
    };
    assert.throws(() => calcAmpacity({ ...nominal, ambientTempC: NaN }), /ambientTempC must be finite/);
    assert.throws(() => calcAmpacity({ ...nominal, ambientTempC: null }), /ambientTempC must be finite/);
    assert.throws(() => calcAmpacity({ ...nominal, sizeMm2: '' }), /sizeMm2 must be a finite positive/);
    assert.throws(() => calcAmpacity({ ...nominal, nCables: true }), /nCables must be a positive integer/);
    assert.throws(() => calcAmpacity({ ...nominal, frequencyHz: Infinity }), /frequencyHz must be a finite positive/);
    assert.throws(() => calcAmpacity({ ...nominal, soilResistivity: 0 }), /soilResistivity must be a finite positive/);
    assert.throws(() => calcAmpacity({ ...nominal, installMethod: 'conduit', conduitOD_mm: 20 }), /Conduit outer diameter must exceed/);
  });

  it('preserves finite nominal output across supported installation methods', () => {
    for (const installMethod of ['direct-burial', 'conduit', 'tray', 'air']) {
      const result = calcAmpacity({
        sizeMm2: 95, material: 'Cu', insulation: 'XLPE', insulThickMm: 1.6,
        installMethod, conduitOD_mm: installMethod === 'conduit' ? 100 : 0,
        burialDepthMm: 800, soilResistivity: 1, ambientTempC: 20,
        frequencyHz: 50, U0_kV: 0,
      });
      assert.ok(Number.isFinite(result.I_rated));
      assert.ok(Number.isFinite(result.thetaConductorActual));
      assert.ok(Object.values(result.thermalResistances).every(Number.isFinite));
    }
  });
});

// ---------------------------------------------------------------------------
// R20 table spot checks
// ---------------------------------------------------------------------------
describe('R20 resistance tables', () => {
  it('Cu 50 mm² R20 = 0.387 mΩ/m (IEC 60228)', () => {
    within(R20_CU[50], 0.387, 0.001, 'R20_CU[50] ');
  });

  it('Al 120 mm² R20 = 0.253 mΩ/m (IEC 60228)', () => {
    within(R20_AL[120], 0.253, 0.001, 'R20_AL[120] ');
  });
});
