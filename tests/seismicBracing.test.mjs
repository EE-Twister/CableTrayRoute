/**
 * Tests for analysis/seismicBracing.mjs
 *
 * Verifies the implemented ASCE 7-16 §13.3.1 component seismic force calculations,
 * SDC determination, and brace force outputs against hand-calculated values.
 */
import assert from 'assert';
import {
  sdcFromSds,
  sdcFromSd1,
  calcSeismicDesignCategory,
  maxBraceSpacing,
  calcComponentForceFactor,
  calcBraceForces,
  evaluateTraysBracing,
  editionOf,
} from '../analysis/seismicBracing.mjs';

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
// SDC determination from SDS
// ---------------------------------------------------------------------------
describe('sdcFromSds — ASCE 7-22 Table 11.6-1', () => {
  it('SDC A for low SDS (Risk Cat II)', () => {
    assert.strictEqual(sdcFromSds(0.1, 'II'), 'A');
  });

  it('SDC B for SDS in [0.167, 0.33) (Risk Cat II)', () => {
    assert.strictEqual(sdcFromSds(0.20, 'II'), 'B');
  });

  it('SDC C for SDS in [0.33, 0.50) (Risk Cat II)', () => {
    assert.strictEqual(sdcFromSds(0.40, 'II'), 'C');
  });

  it('SDC D for SDS >= 0.50 (Risk Cat II)', () => {
    assert.strictEqual(sdcFromSds(0.75, 'II'), 'D');
  });

  it('Risk Cat IV jumps directly to C at SDS >= 0.167', () => {
    assert.strictEqual(sdcFromSds(0.20, 'IV'), 'C');
  });
});

// ---------------------------------------------------------------------------
// SDC determination from SD1
// ---------------------------------------------------------------------------
describe('sdcFromSd1 — ASCE 7-22 Table 11.6-2', () => {
  it('SDC A for SD1 < 0.067 (Risk Cat II)', () => {
    assert.strictEqual(sdcFromSd1(0.05, 'II'), 'A');
  });

  it('SDC B for SD1 in [0.067, 0.133) (Risk Cat II)', () => {
    assert.strictEqual(sdcFromSd1(0.10, 'II'), 'B');
  });

  it('SDC E for SD1 in [0.30, 0.50) (Risk Cat II)', () => {
    assert.strictEqual(sdcFromSd1(0.40, 'II'), 'E');
  });

  it('SDC F for SD1 >= 0.50 (Risk Cat II)', () => {
    assert.strictEqual(sdcFromSd1(0.60, 'II'), 'F');
  });
});

// ---------------------------------------------------------------------------
// calcSeismicDesignCategory — takes the more severe of SDS/SD1 tables
// ---------------------------------------------------------------------------
describe('calcSeismicDesignCategory', () => {
  it('returns D when SDS gives D and SD1 gives C', () => {
    // SDS=0.6 → D; SD1=0.15 → C
    assert.strictEqual(calcSeismicDesignCategory(0.6, 0.15, 'II'), 'D');
  });

  it('returns E when SD1 gives E and SDS gives D', () => {
    // SDS=0.6 → D; SD1=0.40 → E
    assert.strictEqual(calcSeismicDesignCategory(0.6, 0.40, 'II'), 'E');
  });

  it('returns A for very low seismicity', () => {
    assert.strictEqual(calcSeismicDesignCategory(0.05, 0.02, 'II'), 'A');
  });

  it('same SDC regardless of which value is higher when both give same result', () => {
    // Both tables give C
    assert.strictEqual(calcSeismicDesignCategory(0.40, 0.15, 'II'), 'C');
  });
});

// ---------------------------------------------------------------------------
// maxBraceSpacing
// ---------------------------------------------------------------------------
describe('maxBraceSpacing', () => {
  it('SDC A — bracing not required', () => {
    const { required, lateral, longitudinal } = maxBraceSpacing('A');
    assert.strictEqual(required, false);
    assert.strictEqual(lateral, null);
    assert.strictEqual(longitudinal, null);
  });

  it('SDC B — bracing not required', () => {
    assert.strictEqual(maxBraceSpacing('B').required, false);
  });

  it('SDC C — 12 ft lateral, 40 ft longitudinal', () => {
    const { required, lateral, longitudinal } = maxBraceSpacing('C');
    assert.strictEqual(required, true);
    assert.strictEqual(lateral, 12);
    assert.strictEqual(longitudinal, 40);
  });

  it('SDC D — 12 ft lateral, 40 ft longitudinal', () => {
    const { required, lateral, longitudinal } = maxBraceSpacing('D');
    assert.strictEqual(required, true);
    assert.strictEqual(lateral, 12);
    assert.strictEqual(longitudinal, 40);
  });

  it('SDC F — 12 ft lateral, 40 ft longitudinal', () => {
    const { required, lateral, longitudinal } = maxBraceSpacing('F');
    assert.strictEqual(required, true);
    assert.strictEqual(lateral, 12);
    assert.strictEqual(longitudinal, 40);
  });
});

// ---------------------------------------------------------------------------
// calcComponentForceFactor — implemented ASCE 7-16 §13.3.1 equation
// Hand calculations:
//   ap=1.0, Rp=2.5, Ip=1.0, SDS=0.5, z=10, h=20
//   heightFactor = 1 + 2*(10/20) = 2.0
//   fp = (0.4 * 1.0 * 0.5) / (2.5/1.0) * 2.0 = (0.2/2.5) * 2.0 = 0.16
//   fpMin = 0.3 * 0.5 * 1.0 = 0.15
//   fpMax = 1.6 * 0.5 * 1.0 = 0.80
//   fp clamped = 0.16 (within [0.15, 0.80])
// ---------------------------------------------------------------------------
describe('calcComponentForceFactor — hand-calculated reference', () => {
  const params = { sds: 0.5, z: 10, h: 20, ap: 1.0, rp: 2.5, ip: 1.0 };

  it('height factor = 2.0 at z=h/2', () => {
    const { heightFactor } = calcComponentForceFactor(params);
    assert.strictEqual(heightFactor, 2.0);
  });

  it('fp = 0.16 for reference case', () => {
    const { fp } = calcComponentForceFactor(params);
    assert.ok(Math.abs(fp - 0.16) < 1e-9, `Expected 0.16, got ${fp}`);
  });

  it('fpMin = 0.15 for reference case', () => {
    const { fpMin } = calcComponentForceFactor(params);
    assert.ok(Math.abs(fpMin - 0.15) < 1e-9, `Expected 0.15, got ${fpMin}`);
  });

  it('fpMax = 0.80 for reference case', () => {
    const { fpMax } = calcComponentForceFactor(params);
    assert.ok(Math.abs(fpMax - 0.80) < 1e-9, `Expected 0.80, got ${fpMax}`);
  });

  it('fp is clamped to fpMin when force would be below minimum', () => {
    // Very low SDS and z/h → fp below fpMin
    const low = calcComponentForceFactor({ sds: 0.2, z: 0, h: 100, ap: 1.0, rp: 2.5, ip: 1.0 });
    // fp = 0.4*1*0.2/2.5 * 1 = 0.032; fpMin = 0.3*0.2*1 = 0.06
    assert.ok(low.fp >= low.fpMin, 'fp should be clamped to at least fpMin');
  });

  it('fp is clamped to fpMax when force would exceed maximum', () => {
    // Very high z/h ratio → fp above fpMax
    const high = calcComponentForceFactor({ sds: 2.0, z: 100, h: 100, ap: 1.0, rp: 2.5, ip: 1.5 });
    assert.ok(high.fp <= high.fpMax, 'fp should be clamped to at most fpMax');
  });

  it('height factor = 1.0 at base (z=0)', () => {
    const { heightFactor } = calcComponentForceFactor({ ...params, z: 0 });
    assert.strictEqual(heightFactor, 1.0);
  });

  it('height factor = 3.0 at roof (z=h)', () => {
    const { heightFactor } = calcComponentForceFactor({ ...params, z: 20, h: 20 });
    assert.strictEqual(heightFactor, 3.0);
  });
});

// Cable tray in ASCE 7-16 Table 13.6-1 has ap 2.5 and Rp 6. Eaton's bracing guideline approved by the State of California
// (OPM-0052, page MRH 1-18) quotes them for conduit and cable tray: https://hcai.ca.gov/document/OPM-0052
// Worked cable tray of Eaton's seismic training: 20 lb/ft x 40 ft, SDS 0.825, z/h 2/3, Ip 1, allowable stress (x 0.7): 180 lb.
// https://www.thedonedept.com/wp-content/uploads/2019/12/Middle-East-Seismic-Training-a1111d98c61a29e1b361c3b3f68c9e46.pdf
describe('the factors of cable tray', () => {
  it('gives the published 180 lb', () => {
    // 0.4 x 2.5 x 0.825 / 6 x (1 + 2 x 2/3) = 0.32083; x 20 = 6.42 lb/ft; x 40 x 0.7 = 179.7 lb. ap 1.0 and Rp 2.5 gave 172.5.
    const r = calcBraceForces({ sds: 0.825, sd1: 0.6, riskCategory: 'II', wp: 20, z: 20, h: 30 });
    assert.strictEqual(r.lateralForce, 6.42);
    assert.ok(Math.abs(r.lateralForce * 40 * 0.7 - 180) < 0.5);
    assert.deepStrictEqual([r.ap, r.rp], [2.5, 6]);
  });
});

// ---------------------------------------------------------------------------
// calcComponentForceFactor — error handling
// ---------------------------------------------------------------------------
describe('calcComponentForceFactor — error handling', () => {
  it('throws for negative SDS', () => {
    assert.throws(
      () => calcComponentForceFactor({ sds: -0.1, z: 10, h: 20 }),
      /sds/
    );
  });

  it('throws for negative z', () => {
    assert.throws(
      () => calcComponentForceFactor({ sds: 0.5, z: -1, h: 20 }),
      /z/
    );
  });

  it('throws when z > h', () => {
    assert.throws(
      () => calcComponentForceFactor({ sds: 0.5, z: 25, h: 20 }),
      /z.*h|attachment.*roof/i
    );
  });

  it('throws for zero building height', () => {
    assert.throws(
      () => calcComponentForceFactor({ sds: 0.5, z: 0, h: 0 }),
      /h/
    );
  });
});

// ---------------------------------------------------------------------------
// calcBraceForces — integration
// ---------------------------------------------------------------------------
describe('calcBraceForces — SDC A/B (no bracing required)', () => {
  const params = {
    sds: 0.10, sd1: 0.04, riskCategory: 'II',
    wp: 15, z: 10, h: 30,
  };

  it('bracingRequired = false', () => {
    const r = calcBraceForces(params);
    assert.strictEqual(r.bracingRequired, false);
  });

  it('lateral and longitudinal forces are 0', () => {
    const r = calcBraceForces(params);
    assert.strictEqual(r.lateralForce, 0);
    assert.strictEqual(r.longitudinalForce, 0);
  });

  it('vertical force is still computed (±0.2 × SDS × Wp)', () => {
    const r = calcBraceForces(params);
    const expected = Math.round(0.2 * 0.10 * 15 * 100) / 100;
    assert.strictEqual(r.verticalForce, expected);
  });
});

describe('calcBraceForces — SDC D (bracing required)', () => {
  // SDS=0.8, SD1=0.4 → SDC D/E (SD1=0.4 → E for Risk Cat II)
  const params = {
    sds: 0.8, sd1: 0.40, riskCategory: 'II',
    wp: 20, z: 15, h: 30, ip: 1.0,
  };

  it('bracingRequired = true', () => {
    const r = calcBraceForces(params);
    assert.strictEqual(r.bracingRequired, true);
  });

  it('sdc is E (SD1=0.40 governs over D from SDS)', () => {
    const r = calcBraceForces(params);
    assert.strictEqual(r.sdc, 'E');
  });

  it('lateral force is positive', () => {
    const r = calcBraceForces(params);
    assert.ok(r.lateralForce > 0, `lateralForce=${r.lateralForce} should be > 0`);
  });

  it('longitudinal force is the full Fp, the same per foot as lateral', () => {
    // ASCE 7 §13.3.1 applies Fp independently in each horizontal direction.
    // SDS = 1.0, Ip = 1.5, z/h = 1: Fp/Wp = 0.4 x 2.5 x 1 / (6 / 1.5) x (1 + 2) = 0.75
    // (above the 0.3 x 1 x 1.5 = 0.45 minimum). 0.75 x 30 lbs/ft = 22.5 lbs/ft.
    const r = calcBraceForces({ sds: 1, sd1: 0.6, riskCategory: 'IV', wp: 30, z: 30, h: 30, ip: 1.5 });
    assert.strictEqual(r.lateralForce, 22.5);
    assert.strictEqual(r.longitudinalForce, 22.5);
    // One longitudinal brace restrains 40 ft: 22.5 x 40 = 900 lbs
    assert.ok(Math.abs(r.longitudinalForce * r.maxLongSpacing - 900) < 0.01);
  });

  it('maxLateralSpacing = 12 ft', () => {
    const r = calcBraceForces(params);
    assert.strictEqual(r.maxLateralSpacing, 12);
  });

  it('maxLongSpacing = 40 ft', () => {
    const r = calcBraceForces(params);
    assert.strictEqual(r.maxLongSpacing, 40);
  });

  it('recommendation string contains SDC', () => {
    const r = calcBraceForces(params);
    assert.ok(r.recommendation.includes(r.sdc), 'recommendation should mention SDC');
  });
});

describe('calcBraceForces — Ip=1.5 increases forces', () => {
  const base = {
    sds: 0.6, sd1: 0.25, riskCategory: 'II', wp: 10, z: 10, h: 30,
  };

  it('Ip=1.5 yields higher lateral force than Ip=1.0', () => {
    const r10 = calcBraceForces({ ...base, ip: 1.0 });
    const r15 = calcBraceForces({ ...base, ip: 1.5 });
    assert.ok(r15.lateralForce > r10.lateralForce,
      `Ip=1.5 (${r15.lateralForce}) should exceed Ip=1.0 (${r10.lateralForce})`);
  });
});

describe('calcBraceForces — wp validation', () => {
  const base = {
    sds: 0.6, sd1: 0.25, riskCategory: 'II', z: 10, h: 30,
  };

  it('throws for negative wp', () => {
    assert.throws(
      () => calcBraceForces({ ...base, wp: -1 }),
      /wp/i
    );
  });

  it('throws for non-finite wp', () => {
    assert.throws(
      () => calcBraceForces({ ...base, wp: Number.POSITIVE_INFINITY }),
      /wp/i
    );
  });
});

// ---------------------------------------------------------------------------
// The edition of ASCE 7
// ---------------------------------------------------------------------------
describe('ASCE 7-22', () => {
  const near = (actual, expected, tolerance, what) => assert.ok(Math.abs(actual - expected) <= tolerance, `${what}: ${actual}, not ${expected}`);
  const site = { sds: 1, sd1: 0.6, riskCategory: 'II', wp: 100, h: 30, ip: 1 };
  const force = (z, more) => calcBraceForces({ ...site, z, ...more }).lateralForce / 100;
  const newer = { edition: 'ASCE 7-22' };

  // HCAI's webinar on ASCE 7-22: above grade Hf / Rμ is at most 3.5 / 1.3 = 2.69, braces have CAR 1.0 and Rpo 1.5.
  // https://hcai.ca.gov/document/scu-webinar-handout-cbc-2025-changes-to-the-hcai-preapprovals
  // By hand at the roof: 0.4 x 1.0 x 1.0 x 2.692 x 1.0 / 1.5 = 0.718.
  it('a brace at the roof takes 0.718 of the weight, where ASCE 7-16 has 0.5', () => {
    const { heightFactor, rmu } = calcComponentForceFactor({ sds: 1, z: 30, h: 30, ...newer });
    near(heightFactor / rmu, 2.69, 0.005, 'Hf / Rμ');
    near(force(30, newer), 0.718, 0.0005, 'ASCE 7-22');
    near(force(30), 0.5, 0.0005, 'ASCE 7-16');
  });

  // Simpson Strong-Tie's example: 12 ft up a 60 ft building with the period not known gives Hf 1.5.
  // https://seblog.strongtie.com/2026/05/asce-7-22-shakes-things-up-changes-to-seismic-calculations-for-anchorage-of-equipment/
  it('Hf is 1.5 at a fifth of the height', () => {
    assert.strictEqual(calcComponentForceFactor({ sds: 0.8, z: 12, h: 60, ip: 1.5, ...newer }).heightFactor, 1.5);
  });

  it('at grade the minimum governs in both editions, and in between the newer one asks for more', () => {
    // At grade Hf and Rμ are 1.0: 0.4 / 1.5 = 0.267, less than 0.3.
    assert.deepStrictEqual([force(0, newer), force(0)], [0.3, 0.3]);
    // Half way: 0.4 x 2.25 / 1.3 / 1.5 = 0.4615 against 0.4 x 2.5 / 6 x 2 = 0.3333.
    near(force(15, newer), 0.4615, 0.0001, 'half way, ASCE 7-22');
    near(force(15), 0.3333, 0.0001, 'half way, ASCE 7-16');
    for (let z = 0; z <= 30; z += 1) assert.ok(force(z, newer) >= force(z), `never less at ${z} ft`);
  });

  it('supports without braces take CAR 2.2, up to the maximum', () => {
    near(force(15, { ...newer, car: 2.2 }), 1.0154, 0.0001, '0.4615 x 2.2');
    assert.strictEqual(force(30, { ...newer, car: 2.8 }), 1.6);
  });

  it('nothing chosen means ASCE 7-16, for a new result and a saved one', () => {
    assert.strictEqual(calcBraceForces({ ...site, z: 15 }).edition, 'ASCE 7-16');
    assert.strictEqual(editionOf({ lateralForce: 3 }), 'ASCE 7-16');
    assert.match(calcBraceForces({ ...site, z: 15, ...newer }).recommendation, /per ASCE 7-22/);
  });
});

// ---------------------------------------------------------------------------
// Anchors in concrete or masonry
// ---------------------------------------------------------------------------
describe('anchors in concrete or masonry', () => {
  // Overstrength factor 2.0 for conduit and cable trays: Eaton's OPM-0052, page MRH 1-18, https://hcai.ca.gov/document/OPM-0052
  // 20 lb/ft, SDS 0.825, z/h 2/3: Fp = 0.4 x 2.5 x 0.825 / 6 x 2.3333 x 20 = 6.42 lb/ft, and 12.84 for the anchor.
  const site = { sds: 0.825, sd1: 0.4, riskCategory: 'II', wp: 20, z: 20, h: 30 };
  it('take twice the force of the brace, which itself stays', () => {
    const { lateralForce, longitudinalForce, anchorForce } = calcBraceForces(site);
    assert.deepStrictEqual([lateralForce, longitudinalForce, anchorForce], [6.42, 6.42, 12.84]);
    // ASCE 7-22: 0.4 x 0.825 x 2.6667 / 1.3 / 1.5 x 20 = 9.03, and 18.06.
    const newer = calcBraceForces({ ...site, edition: 'ASCE 7-22' });
    assert.deepStrictEqual([newer.lateralForce, newer.anchorForce], [9.03, 18.06]);
  });
  it('are not needed where no bracing is', () => {
    assert.strictEqual(calcBraceForces({ ...site, sds: 0.1, sd1: 0.03 }).anchorForce, 0);
  });
});

// ---------------------------------------------------------------------------
// evaluateTraysBracing
// ---------------------------------------------------------------------------
describe('evaluateTraysBracing', () => {
  const siteParams = {
    sds: 0.6, sd1: 0.25, riskCategory: 'II', z: 10, h: 30, ip: 1.0,
  };

  it('returns one result per tray', () => {
    const trays = [
      { tray_id: 'TR-01', wp_per_ft: 10 },
      { tray_id: 'TR-02', wp_per_ft: 20 },
    ];
    const results = evaluateTraysBracing(trays, siteParams);
    assert.strictEqual(results.length, 2);
  });

  it('preserves tray IDs', () => {
    const trays = [{ tray_id: 'MY-TRAY', wp_per_ft: 5 }];
    const [r] = evaluateTraysBracing(trays, siteParams);
    assert.strictEqual(r.tray_id, 'MY-TRAY');
  });

  it('heavier tray has higher lateral force', () => {
    const trays = [
      { tray_id: 'light', wp_per_ft: 5 },
      { tray_id: 'heavy', wp_per_ft: 50 },
    ];
    const [light, heavy] = evaluateTraysBracing(trays, siteParams);
    assert.ok(heavy.result.lateralForce > light.result.lateralForce,
      'Heavier tray should have higher lateral force');
  });
});
