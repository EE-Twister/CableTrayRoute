/**
 * Tests for analysis/windLoad.mjs
 *
 * Verifies ASCE 7-22 velocity pressure coefficients, wind force calculations,
 * and NEMA capacity checks against hand-calculated reference values.
 */
import assert from 'assert';
import {
  calcKz,
  calcVelocityPressure,
  trayForceCf,
  trayWindProfile,
  normalizeTrayConstruction,
  normalizeCoverCondition,
  calcWindForce,
  checkNemaCapacity,
  NEMA_LOAD_CLASSES,
} from '../analysis/windLoad.mjs';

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

// ---------------------------------------------------------------------------
describe('calcKz — velocity pressure exposure coefficient', () => {
  it('Exposure C at 33 ft returns ~1.0 (ASCE 7-22 Table 26.10-1)', () => {
    const kz = calcKz(33, 'C');
    // ASCE 7-22: K_z at 33 ft, Exposure C = 2.41 × (33/2460)^(2/9.8) ≈ 1.00
    assert.ok(kz > 0.95 && kz < 1.10, `Expected ~1.00, got ${kz.toFixed(4)}`);
  });

  it('Exposure D produces higher K_z than C at same height', () => {
    assert.ok(calcKz(40, 'D') > calcKz(40, 'C'));
  });

  it('Exposure B produces lower K_z than C at same height', () => {
    assert.ok(calcKz(40, 'B') < calcKz(40, 'C'));
  });

  it('Height below 15 ft is clamped to 15 ft minimum', () => {
    assert.strictEqual(calcKz(5, 'C'), calcKz(15, 'C'));
  });

  // Tables of ASCE 7-22, from the International Code Council. The ASCE 7-16 constants gave 0.70, 1.57, 1.14 and 1.78:
  // https://iccsafe.org/wp-content/uploads/Ever-changing-Structural-Provisions-of-our-Building-Codes-Wind.pdf
  it('gives the published ASCE 7-22 table values', () => {
    [['B', 30, 0.69], ['B', 500, 1.46], ['C', 60, 1.13], ['C', 500, 1.74], ['D', 100, 1.44], ['D', 500, 1.90]].forEach(([exposure, z, published]) => {
      assert.ok(Math.abs(calcKz(z, exposure) - published) <= 0.0055, `${exposure} at ${z} ft: ${calcKz(z, exposure)} for ${published}`);
    });
  });

  it('K_z increases with height', () => {
    assert.ok(calcKz(100, 'C') > calcKz(30, 'C'));
  });
});

// ---------------------------------------------------------------------------
describe('calcVelocityPressure — q_z', () => {
  it('returns positive value for valid inputs', () => {
    const q = calcVelocityPressure({ V: 115, z_ft: 33, exposure: 'C' });
    assert.ok(q > 0);
  });

  it('V=115 mph, z=33 ft, Exposure C gives ~25–30 lbs/ft²', () => {
    const q = calcVelocityPressure({ V: 115, z_ft: 33, exposure: 'C' });
    assert.ok(q > 20 && q < 40, `Expected ~25-30, got ${q.toFixed(2)}`);
  });

  // Hospital at 105 mph, Exposure B, Example 5.12 of the same Council's ASCE 7-22 course:
  // https://www.iccsafe.org/wp-content/uploads/DemystifyingLoads_24IBC_ASCE7-22_EC-85122-Part2.pdf
  it('gives the published pressures of a building at three heights', () => {
    [[9.5, 16.1], [47.5, 22.0], [142.5, 29.4]].forEach(([z_ft, published]) => {
      const q = calcVelocityPressure({ V: 105, z_ft, exposure: 'B' });
      assert.ok(Math.abs(q / published - 1) < 0.006, `${z_ft} ft: ${q} for ${published}`);
    });
  });

  it('higher wind speed → higher q_z', () => {
    const q1 = calcVelocityPressure({ V: 100, z_ft: 30, exposure: 'C' });
    const q2 = calcVelocityPressure({ V: 150, z_ft: 30, exposure: 'C' });
    assert.ok(q2 > q1);
  });

  it('q_z scales as V² (doubling speed quadruples pressure)', () => {
    const q1 = calcVelocityPressure({ V: 100, z_ft: 30, exposure: 'C' });
    const q2 = calcVelocityPressure({ V: 200, z_ft: 30, exposure: 'C' });
    assert.ok(Math.abs(q2 / q1 - 4.0) < 0.01, `Expected ratio ~4, got ${(q2/q1).toFixed(4)}`);
  });

  it('throws for invalid exposure', () => {
    assert.throws(
      () => calcVelocityPressure({ V: 115, z_ft: 30, exposure: 'A' }),
      /Exposure/
    );
  });

  it('throws for V <= 0', () => {
    assert.throws(
      () => calcVelocityPressure({ V: 0, z_ft: 30, exposure: 'C' }),
      /wind speed/i
    );
  });
});

// ---------------------------------------------------------------------------
describe('trayForceCf', () => {
  // The wind meets the side rail whatever lies in the tray. ASCE's guide for petrochemical plants, as quoted in
  // Drake and Walter, AISC Engineering Journal 2010, page 244: "Use a minimum force coefficient of Cf = 2.0 on cable trays."
  // https://ej.aisc.org/index.php/engj/article/download/991/990
  it('is 2.0 for every fill, construction and cover', () => {
    ['empty', 'partial', 'full', 'bogus', undefined].forEach(fill => assert.strictEqual(trayForceCf(fill), 2.0));
    ['ladder', 'ventilated', 'solid-bottom'].forEach(trayConstruction => assert.strictEqual(trayForceCf('empty', { trayConstruction }), 2.0));
    ['none', 'ventilated', 'solid'].forEach(coverCondition => assert.strictEqual(trayForceCf('empty', { coverCondition }), 2.0));
  });
});

// ---------------------------------------------------------------------------
describe('trayWindProfile', () => {
  it('normalizes tray type text from the Raceway Schedule', () => {
    assert.strictEqual(normalizeTrayConstruction('Ladder (50 % fill)'), 'ladder');
    assert.strictEqual(normalizeTrayConstruction('Wire Basket (40 % fill)'), 'ventilated');
    assert.strictEqual(normalizeTrayConstruction('Solid Bottom (40 % fill)'), 'solid-bottom');
  });

  it('normalizes cover condition text from schedules and imports', () => {
    assert.strictEqual(normalizeCoverCondition('No Cover'), 'none');
    assert.strictEqual(normalizeCoverCondition('Ventilated Cover'), 'ventilated');
    assert.strictEqual(normalizeCoverCondition('Solid Cover'), 'solid');
  });

  it('reports labels and source basis for the selected profile', () => {
    const profile = trayWindProfile({
      trayConstruction: 'solid-bottom',
      fillLevel: 'empty',
      coverCondition: 'none',
    });
    assert.strictEqual(profile.Cf, 2.0);
    assert.strictEqual(profile.trayConstructionLabel, 'Solid bottom');
    assert.ok(profile.forceCoefficientSource.includes('petrochemical'));
  });

  it('allows an engineer force-coefficient override', () => {
    const profile = trayWindProfile({
      fillLevel: 'empty',
      forceCoefficientOverride: 1.85,
    });
    assert.strictEqual(profile.Cf, 1.85);
    assert.ok(profile.forceCoefficientSource.includes('engineer override'));
  });
});

// ---------------------------------------------------------------------------
describe('calcWindForce', () => {
  const base = {
    V: 115, z_ft: 20, exposure: 'C',
    trayWidth_in: 12, sideHeight_in: 6, spanLength_ft: 12, fillLevel: 'partial',
  };

  it('returns all required fields', () => {
    const r = calcWindForce(base);
    assert.ok('Kz' in r);
    assert.ok('q_z_psf' in r);
    assert.ok('windForce_lbs' in r);
    assert.ok('windForce_per_ft' in r);
    assert.ok('windPressure_psf' in r);
  });

  it('force per ft = total force / span', () => {
    const r = calcWindForce(base);
    assert.ok(
      Math.abs(r.windForce_per_ft - r.windForce_lbs / base.spanLength_ft) < 0.2,
    );
  });

  // ABB: Wp = 0.00256 V² H / 12 with H the height of the side rail. 100 mph on 6 in: 25.6 × 6 / 12 = 12.8 lb/ft.
  // https://tnb.ca.abb.com/en/pdf-catalogues/cable-tray-systems/tnb-cable-tray/Technical_information.pdf
  it('takes the wind on the side rail, as the makers do', () => {
    const r = calcWindForce({ ...base, trayWidth_in: 24, spanLength_ft: 1 });
    assert.strictEqual(r.projectedArea_ft2, 0.5);  // 6 in × 1 ft. The width gave 2 ft².
    assert.ok(Math.abs(r.windForce_per_ft / r.windPressure_psf * 25.6 - 12.8) < 0.05);
  });

  it('does not depend on the width, and doubles with the side height', () => {
    const force = extra => calcWindForce({ ...base, ...extra }).windForce_lbs;
    assert.strictEqual(force({ trayWidth_in: 36 }), force({ trayWidth_in: 6 }));
    assert.ok(Math.abs(force({ sideHeight_in: 12 }) / force({}) - 2) < 0.001);
  });

  it('works the page defaults out by hand', () => {
    // Kz = 2.41 × (20/2460)^(2/9.8) = 0.9023; qz = 0.00256 × 0.9023 × 115² = 30.55 lb/ft²
    // p = 30.55 × 0.85 (Kd) × 0.85 (G) × 2.0 = 44.14 lb/ft²; on 6 in: 22.1 lb/ft. The width gave 41.5 lb/ft.
    const r = calcWindForce(base);
    assert.ok(Math.abs(r.windPressure_psf - 44.14) < 0.05, `${r.windPressure_psf}`);
    assert.strictEqual(r.windForce_per_ft, 22.1);
  });

  // Caltrans Temporary Structures Manual, Appendix A Example 1 (ASCE 7-16): 93 mph, Exposure B, 42 ft, Kz 0.77, Kd 0.85,
  // Ke 0.96, G 0.85, Cf 1.6, 630 ft²: 11,910 lb. Its Kz is of the 7-16 table, so the force is compared at that Kz.
  // https://dot.ca.gov/-/media/dot-media/programs/engineering/documents/structureconstruction/temp-str/temp-str-app-a1-a11y.pdf
  it('matches the Caltrans sign with the directionality factor', () => {
    const r = calcWindForce({ V: 93, z_ft: 42, exposure: 'B', K_e: 0.96, sideHeight_in: 180, spanLength_ft: 42, forceCoefficientOverride: 1.6 });
    assert.strictEqual(r.projectedArea_ft2, 630);
    assert.ok(Math.abs(r.windForce_lbs * 0.77 / r.Kz / 11910 - 1) < 0.005, `${r.windForce_lbs}`);
  });

  it('is never less than 16 lb/ft² on the projected area (ASCE 7 §29.7)', () => {
    // 80 mph, Exposure B, 20 ft: qz = 0.00256 × 0.618 × 80² = 10.1; × 0.85 × 0.85 × 2.0 = 14.6 lb/ft², less than 16.
    const low = calcWindForce({ V: 80, z_ft: 20, exposure: 'B', sideHeight_in: 6, spanLength_ft: 10, fillLevel: 'empty' });
    assert.strictEqual(low.windPressure_psf, 16);
    assert.strictEqual(low.minimumGoverns, true);
    assert.strictEqual(low.windForce_lbs, 80);  // 16 × 0.5 ft × 10 ft
    assert.ok(Math.abs(low.calculatedPressure_psf - 14.6) < 0.1);
    assert.strictEqual(calcWindForce(base).minimumGoverns, false);
  });

  it('says when nobody gave a side height, and refuses one that is not positive', () => {
    const assumed = calcWindForce({ ...base, sideHeight_in: undefined });
    assert.deepStrictEqual([assumed.sideHeight_in, assumed.sideHeightAssumed], [6, true]);
    assert.strictEqual(calcWindForce(base).sideHeightAssumed, false);
    assert.throws(() => calcWindForce({ ...base, sideHeight_in: 0 }), /side height/i);
  });

  it('projected area factor scales projected area and force', () => {
    const baseArea = calcWindForce(base);
    const adjusted = calcWindForce({ ...base, projectedAreaFactor: 1.25 });
    assert.strictEqual(adjusted.projectedAreaFactor, 1.25);
    assert.ok(adjusted.projectedArea_ft2 > baseArea.projectedArea_ft2);
    assert.ok(adjusted.windForce_lbs > baseArea.windForce_lbs);
  });

  it('throws for invalid force coefficient override', () => {
    assert.throws(() => calcWindForce({ ...base, forceCoefficientOverride: 0 }), /Force coefficient/);
  });

  it('throws for zero span', () => {
    assert.throws(() => calcWindForce({ ...base, spanLength_ft: 0 }), /span/i);
  });
});

// ---------------------------------------------------------------------------
describe('checkNemaCapacity', () => {
  it('returns OK when cable load < capacity', () => {
    const r = checkNemaCapacity({
      cableWeight_lbs_ft: 30,
      windForce_per_ft: 10,
      nemaClass: '12B',
      spanLength_ft: 12,
    });
    assert.strictEqual(r.overCapacity, false);
    assert.ok(r.verticalUtilization < 1.0);
  });

  it('returns overCapacity when load > capacity', () => {
    const r = checkNemaCapacity({
      cableWeight_lbs_ft: 200,
      windForce_per_ft: 10,
      nemaClass: '12A',
      spanLength_ft: 12,
    });
    assert.strictEqual(r.overCapacity, true);
    assert.ok(r.verticalUtilization > 1.0);
  });

  it('capacity scales with the inverse square of span below the rated span', () => {
    // 12B: 75 × (12/8)² = 168.75 lb/ft. The old cube gave 253.1, so 200 lb/ft passed.
    const r8 = checkNemaCapacity({ cableWeight_lbs_ft: 200, windForce_per_ft: 5, nemaClass: '12B', spanLength_ft: 8 });
    assert.strictEqual(r8.verticalCapacity_lbs_ft, 168.8);
    assert.strictEqual(r8.overCapacity, true);
    // Published check: B-Line 24A lists 71 lb/ft at 16 ft and 284 at 8 ft: 71 × (16/8)² = 284.
    const r16 = checkNemaCapacity({ cableWeight_lbs_ft: 10, windForce_per_ft: 5, nemaClass: '16A', spanLength_ft: 8 });
    assert.strictEqual(r16.verticalCapacity_lbs_ft, 200);
  });

  it('does not pass a span longer than the class is rated for', () => {
    const r = checkNemaCapacity({ cableWeight_lbs_ft: 5, windForce_per_ft: 5, nemaClass: '12B', spanLength_ft: 20 });
    assert.strictEqual(r.beyondRatedSpan, true);
    assert.match(r.note, /rated for spans up to 12 ft/);
    assert.strictEqual(checkNemaCapacity({ cableWeight_lbs_ft: 5, windForce_per_ft: 5, nemaClass: '12B', spanLength_ft: 12 }).beyondRatedSpan, false);
  });

  it('shows the L/100 deflection figure beyond the rated span', () => {
    const r12 = checkNemaCapacity({ cableWeight_lbs_ft: 30, windForce_per_ft: 5, nemaClass: '12B', spanLength_ft: 12 });
    const r20 = checkNemaCapacity({ cableWeight_lbs_ft: 30, windForce_per_ft: 5, nemaClass: '12B', spanLength_ft: 20 });
    assert.strictEqual(r12.verticalCapacity_lbs_ft, 75);
    assert.strictEqual(r20.verticalCapacity_lbs_ft, 16.2);
  });

  it('unknown nema class returns null capacity with note', () => {
    const r = checkNemaCapacity({ cableWeight_lbs_ft: 20, windForce_per_ft: 5, nemaClass: 'XX', spanLength_ft: 12 });
    assert.strictEqual(r.verticalCapacity_lbs_ft, null);
    assert.ok(r.note.includes('Unknown'));
  });
});

// ---------------------------------------------------------------------------
describe('NEMA_LOAD_CLASSES', () => {
  it('12B has 75 lbs/ft at 12 ft', () => {
    assert.strictEqual(NEMA_LOAD_CLASSES['12B'].designLoad_lbs_ft, 75);
    assert.strictEqual(NEMA_LOAD_CLASSES['12B'].referenceSpan_ft, 12);
  });

  it('all expected classes present', () => {
    ['8A','8B','8C','12A','12B','12C','16A','16B','16C','20A','20B','20C'].forEach(cls => {
      assert.ok(cls in NEMA_LOAD_CLASSES, `Missing class ${cls}`);
    });
  });

  it('maps numeric prefixes to spans and letters to 50/75/100 lbs/ft', () => {
    Object.entries(NEMA_LOAD_CLASSES).forEach(([id, def]) => {
      assert.strictEqual(def.referenceSpan_ft, Number.parseInt(id, 10));
      assert.strictEqual(def.designLoad_lbs_ft, { A: 50, B: 75, C: 100 }[id.at(-1)]);
    });
  });
});
