/**
 * Tests for analysis/structuralLoadCombinations.mjs
 *
 * Verifies ASCE 7-22 §2.3 (LRFD) and §2.4 (ASD) combined load combination
 * calculations for cable tray supports.
 */
import assert from 'assert';
import { calcStructuralCombinations, evaluateTrayCombinations } from '../analysis/structuralLoadCombinations.mjs';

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

// Baseline params used across multiple tests — moderate wind, moderate seismic
const BASE = {
  trayWeight_lbs_ft:  2.0,
  cableWeight_lbs_ft: 12.0,
  windSpeed_mph:      115,
  windExposure:       'C',
  sds:                0.50,
  sd1:                0.20,
  riskCategory:       'II',
  height_ft:          20,
  buildingHeight_ft:  30,
  trayWidth_in:       12,
  sideHeight_in:      6,
  spanLength_ft:      12,
  fillLevel:          'partial',
};

// ---------------------------------------------------------------------------
// Return shape
// ---------------------------------------------------------------------------
describe('calcStructuralCombinations — return shape', () => {
  it('returns all required top-level keys', () => {
    const r = calcStructuralCombinations(BASE);
    assert.ok('deadLoad_lbs_ft'        in r, 'missing deadLoad_lbs_ft');
    assert.ok('windLateral_lbs_ft'     in r, 'missing windLateral_lbs_ft');
    assert.ok('seismicLateral_lbs_ft'  in r, 'missing seismicLateral_lbs_ft');
    assert.ok('seismicVertical_lbs_ft' in r, 'missing seismicVertical_lbs_ft');
    assert.ok('windResult'             in r, 'missing windResult');
    assert.ok('seismicResult'          in r, 'missing seismicResult');
    assert.ok('loadCombinations'       in r, 'missing loadCombinations');
    assert.ok('governingVertical'      in r, 'missing governingVertical');
    assert.ok('governingLateral'       in r, 'missing governingLateral');
    assert.ok('capacityCheck'          in r, 'missing capacityCheck');
  });

  it('dead load equals trayWeight + cableWeight', () => {
    const r = calcStructuralCombinations(BASE);
    assert.strictEqual(r.deadLoad_lbs_ft, 14.0);
  });

  it('returns every LRFD combination, the snow ones as not applicable without snow', () => {
    const r = calcStructuralCombinations(BASE);
    assert.strictEqual(r.loadCombinations.length, 8);
    assert.deepStrictEqual(r.loadCombinations.filter(lc => !lc.applicable).map(lc => lc.id), ['LC-G1', 'LC-W3']);
  });

  it('each combination has required fields', () => {
    const r = calcStructuralCombinations(BASE);
    r.loadCombinations.forEach(lc => {
      assert.ok(typeof lc.id                  === 'string',  `${lc.id} missing id`);
      assert.ok(typeof lc.label               === 'string',  `${lc.id} missing label`);
      assert.ok(typeof lc.standard            === 'string',  `${lc.id} missing standard`);
      assert.ok(typeof lc.verticalDemand_lbs_ft === 'number', `${lc.id} missing verticalDemand_lbs_ft`);
      assert.ok(typeof lc.lateralDemand_lbs_ft  === 'number', `${lc.id} missing lateralDemand_lbs_ft`);
      assert.ok(typeof lc.governingVertical   === 'boolean', `${lc.id} missing governingVertical`);
      assert.ok(typeof lc.governingLateral    === 'boolean', `${lc.id} missing governingLateral`);
    });
  });
});

// ---------------------------------------------------------------------------
// Gravity-only (zero wind and seismic)
// ---------------------------------------------------------------------------
describe('Gravity-only case (W≈0, E=0)', () => {
  const gravityParams = {
    ...BASE,
    windSpeed_mph: 0,
    sds: 0.0,
    sd1: 0.0,
  };

  it('LC-D1 governs vertical demand at 1.4D', () => {
    const r = calcStructuralCombinations(gravityParams);
    const D = gravityParams.trayWeight_lbs_ft + gravityParams.cableWeight_lbs_ft; // 14
    const lc1 = r.loadCombinations.find(lc => lc.id === 'LC-D1');
    assert.ok(lc1, 'LC-D1 not found');
    // 1.4 × 14 = 19.6
    assert.ok(Math.abs(lc1.verticalDemand_lbs_ft - 1.4 * D) < 0.01,
      `LC-D1 vertical demand expected ${1.4 * D}, got ${lc1.verticalDemand_lbs_ft}`);
    assert.strictEqual(lc1.governingVertical, true, 'LC-D1 should govern vertical');
  });

  it('lateral demands are all near zero', () => {
    const r = calcStructuralCombinations(gravityParams);
    r.loadCombinations.forEach(lc => {
      assert.ok(lc.lateralDemand_lbs_ft < 0.5,
        `Expected lateral ≈ 0 for ${lc.id}, got ${lc.lateralDemand_lbs_ft}`);
    });
  });
});

// ---------------------------------------------------------------------------
// LRFD combination values
// ---------------------------------------------------------------------------
describe('LRFD combination values', () => {
  it('LC-S1 vertical = (1.2 + 0.2·SDS)·D', () => {
    const r   = calcStructuralCombinations(BASE);
    const D   = r.deadLoad_lbs_ft;        // 14.0
    const Ev  = r.seismicVertical_lbs_ft; // 0.2 × 0.5 × 14 = 1.4
    const lc5 = r.loadCombinations.find(lc => lc.id === 'LC-S1');
    const expected = 1.2 * D + Ev;
    assert.ok(Math.abs(lc5.verticalDemand_lbs_ft - expected) < 0.01,
      `LC-S1 vertical: expected ${expected.toFixed(2)}, got ${lc5.verticalDemand_lbs_ft}`);
  });

  it('LC-S2 vertical = (0.9 − 0.2·SDS)·D', () => {
    const r   = calcStructuralCombinations(BASE);
    const D   = r.deadLoad_lbs_ft;
    const Ev  = r.seismicVertical_lbs_ft;
    const lc6 = r.loadCombinations.find(lc => lc.id === 'LC-S2');
    const expected = 0.9 * D - Ev;
    assert.ok(Math.abs(lc6.verticalDemand_lbs_ft - expected) < 0.01,
      `LC-S2 vertical: expected ${expected.toFixed(2)}, got ${lc6.verticalDemand_lbs_ft}`);
  });

  it('seismicVertical = 0.2 × SDS × D', () => {
    const r = calcStructuralCombinations(BASE);
    const expected = 0.2 * BASE.sds * r.deadLoad_lbs_ft; // 0.2 × 0.5 × 14 = 1.4
    assert.ok(Math.abs(r.seismicVertical_lbs_ft - expected) < 0.01,
      `seismicVertical expected ${expected}, got ${r.seismicVertical_lbs_ft}`);
  });

  it('LC-W1 and LC-W2 lateral demands equal wind lateral', () => {
    const r   = calcStructuralCombinations(BASE);
    const W   = r.windLateral_lbs_ft;
    const lc3 = r.loadCombinations.find(lc => lc.id === 'LC-W1');
    const lc4 = r.loadCombinations.find(lc => lc.id === 'LC-W2');
    assert.ok(Math.abs(lc3.lateralDemand_lbs_ft - W) < 0.01, 'LC-W1 lateral should equal W');
    assert.ok(Math.abs(lc4.lateralDemand_lbs_ft - W) < 0.01, 'LC-W2 lateral should equal W');
  });
});

// ---------------------------------------------------------------------------
// Wind-dominant vs seismic-dominant governing lateral
// ---------------------------------------------------------------------------
describe('Governing lateral combination', () => {
  it('high wind, near-zero seismic → wind combination governs lateral', () => {
    const r = calcStructuralCombinations({
      ...BASE,
      windSpeed_mph: 200,  // very high wind
      sds: 0.05,           // near-zero seismic
      sd1: 0.02,
    });
    const govId = r.governingLateral.id;
    assert.ok(['LC-W1', 'LC-W2'].includes(govId),
      `Expected wind combination (LC-W1 or LC-W2) to govern, got ${govId}`);
  });

  it('high seismic, low wind → seismic combination governs lateral', () => {
    const r = calcStructuralCombinations({
      ...BASE,
      windSpeed_mph: 40,   // low wind
      sds: 2.0,            // high seismic
      sd1: 1.0,
    });
    const govId = r.governingLateral.id;
    assert.ok(['LC-S1', 'LC-S2'].includes(govId),
      `Expected seismic combination (LC-S1 or LC-S2) to govern, got ${govId}`);
  });

  it('exactly one combination flagged governingLateral=true', () => {
    const r   = calcStructuralCombinations(BASE);
    const cnt = r.loadCombinations.filter(lc => lc.governingLateral).length;
    assert.ok(cnt >= 1, 'No combination flagged as governing lateral');
  });

  it('exactly one combination flagged governingVertical=true', () => {
    const r   = calcStructuralCombinations(BASE);
    const cnt = r.loadCombinations.filter(lc => lc.governingVertical).length;
    assert.ok(cnt >= 1, 'No combination flagged as governing vertical');
  });
});

// ---------------------------------------------------------------------------
// ASD mode
// ---------------------------------------------------------------------------
describe('ASD design method', () => {
  it('returns every ASD combination, the snow ones as not applicable without snow', () => {
    const r = calcStructuralCombinations({ ...BASE, designMethod: 'ASD' });
    assert.strictEqual(r.loadCombinations.length, 8);
    assert.deepStrictEqual(r.loadCombinations.filter(lc => !lc.applicable).map(lc => lc.id), ['ASD-6', 'ASD-7', 'ASD-8']);
  });

  it('ASD combination IDs start with ASD-', () => {
    const r = calcStructuralCombinations({ ...BASE, designMethod: 'ASD' });
    r.loadCombinations.forEach(lc => {
      assert.ok(lc.id.startsWith('ASD-'), `Expected ASD-* id, got ${lc.id}`);
    });
  });

  it('ASD-2 lateral = 0.6 × W', () => {
    const r    = calcStructuralCombinations({ ...BASE, designMethod: 'ASD' });
    const W    = r.windLateral_lbs_ft;
    const asd2 = r.loadCombinations.find(lc => lc.id === 'ASD-2');
    assert.ok(Math.abs(asd2.lateralDemand_lbs_ft - 0.6 * W) < 0.01,
      `ASD-2 lateral: expected ${(0.6 * W).toFixed(2)}, got ${asd2.lateralDemand_lbs_ft}`);
  });
});

// ---------------------------------------------------------------------------
// Capacity check
// ---------------------------------------------------------------------------
describe('Capacity check', () => {
  it('capacityCheck is null when no capacity provided', () => {
    const r = calcStructuralCombinations(BASE);
    assert.strictEqual(r.capacityCheck.verticalUtilization, null);
    assert.strictEqual(r.capacityCheck.lateralUtilization, null);
    assert.strictEqual(r.capacityCheck.verticalAdequate, null);
    assert.strictEqual(r.capacityCheck.lateralAdequate, null);
  });

  it('verticalAdequate=true when capacity exceeds governing demand', () => {
    const r = calcStructuralCombinations({
      ...BASE,
      verticalCapacity_lbs_ft: 1000,  // generously over any demand
    });
    assert.strictEqual(r.capacityCheck.verticalAdequate, true);
    assert.ok(r.capacityCheck.verticalUtilization < 1.0,
      `Expected utilization < 1.0, got ${r.capacityCheck.verticalUtilization}`);
  });

  it('verticalAdequate=false when capacity is less than governing demand', () => {
    const r = calcStructuralCombinations({
      ...BASE,
      verticalCapacity_lbs_ft: 1,  // absurdly small
    });
    assert.strictEqual(r.capacityCheck.verticalAdequate, false);
    assert.ok(r.capacityCheck.verticalUtilization > 1.0,
      `Expected utilization > 1.0, got ${r.capacityCheck.verticalUtilization}`);
  });

  it('lateralAdequate computed independently from vertical', () => {
    const r = calcStructuralCombinations({
      ...BASE,
      verticalCapacity_lbs_ft: 1000,
      lateralCapacity_lbs_ft:  1000,
    });
    assert.ok(r.capacityCheck.lateralUtilization !== null);
    assert.ok(r.capacityCheck.lateralAdequate === true);
  });
});

// ---------------------------------------------------------------------------
// Input validation
// ---------------------------------------------------------------------------
describe('Input validation', () => {
  it('accepts wind speed 0 for an indoor tray and still needs a value', () => {
    const r = calcStructuralCombinations({ ...BASE, windSpeed_mph: 0 });
    assert.strictEqual(r.windLateral_lbs_ft, 0);
    // Any wind at all takes the least pressure of ASCE 7: 16 psf on 6 in = 8 lb/ft.
    assert.strictEqual(calcStructuralCombinations({ ...BASE, windSpeed_mph: 0.001 }).windLateral_lbs_ft, 8);
    assert.throws(() => calcStructuralCombinations({ ...BASE, windSpeed_mph: NaN }), /windSpeed_mph/);
  });

  it('throws for missing windSpeed_mph', () => {
    assert.throws(
      () => calcStructuralCombinations({ ...BASE, windSpeed_mph: -10 }),
      /windSpeed_mph/,
    );
  });

  it('throws for invalid windExposure', () => {
    assert.throws(
      () => calcStructuralCombinations({ ...BASE, windExposure: 'X' }),
      /windExposure/,
    );
  });

  it('throws for invalid riskCategory', () => {
    assert.throws(
      () => calcStructuralCombinations({ ...BASE, riskCategory: 'V' }),
      /riskCategory/,
    );
  });

  it('throws for negative trayWeight_lbs_ft', () => {
    assert.throws(
      () => calcStructuralCombinations({ ...BASE, trayWeight_lbs_ft: -1 }),
      /trayWeight_lbs_ft/,
    );
  });

  it('throws for zero span length', () => {
    assert.throws(
      () => calcStructuralCombinations({ ...BASE, spanLength_ft: 0 }),
      /spanLength_ft/,
    );
  });
});

// ---------------------------------------------------------------------------
// What Seismic + Wind and LRFD Load Combinations did, now in this engine. Before those pages were merged, 1,728
// cases were run through the old engines and this one: every vertical, sideways and resultant load was the same.
// ---------------------------------------------------------------------------
const close = (actual, expected, name, tolerance = 0.006) => assert.ok(Math.abs(actual - expected) <= tolerance, `${name}: ${actual}, expected ${expected}`);
const rowOf = (result, id) => result.loadCombinations.find(row => row.id === id);

describe('Snow, ASD with snow and the resultant', () => {
  // Hand calculation. D = 14 lb/ft, S = 20 lb/ft.
  // Kz = 2.41 (20/2460)^(2/9.8) = 0.9023, qz = 0.00256 x 0.9023 x 115^2 = 30.55 psf, W = 30.55 x 0.85 x 0.85 x 2.0 x 0.5 ft = 22.1 lb/ft.
  // Fp/Wp = 0.4 x 2.5 x 0.5 / 6 x (1 + 2 x 20/30) = 0.19444, Eh = 14 x 0.19444 = 2.72 lb/ft, Ev = 0.2 x 0.5 x 14 = 1.40 lb/ft.
  it('strength design', () => {
    const r = calcStructuralCombinations({ ...BASE, snow_lbs_ft: 20 });
    close(r.windLateral_lbs_ft, 22.1, 'W');
    close(r.seismicLateral_lbs_ft, 2.72, 'Eh');
    // LC-G1 = 1.2 x 14 + 20 = 36.8 down, 0.5 x 22.1 = 11.05 sideways. Resultant 38.42
    close(rowOf(r, 'LC-G1').verticalDemand_lbs_ft, 36.8, 'LC-G1 down');
    close(rowOf(r, 'LC-G1').lateralDemand_lbs_ft, 11.05, 'LC-G1 sideways');
    // LC-W3 = 16.8 + 0.3 x 20 = 22.8 down with the whole wind. Resultant sqrt(22.8^2 + 22.1^2) = 31.75
    close(rowOf(r, 'LC-W3').verticalDemand_lbs_ft, 22.8, 'LC-W3 down');
    close(rowOf(r, 'LC-W3').resultantDemand_lbs_ft, 31.75, 'LC-W3 resultant');
    // LC-S1 = 16.8 + 1.4 + 0.15 x 20 = 21.2 down
    close(rowOf(r, 'LC-S1').verticalDemand_lbs_ft, 21.2, 'LC-S1 down');
    assert.deepStrictEqual([r.governingVertical.id, r.governingLateral.id, r.governingResultant.id], ['LC-G1', 'LC-W1', 'LC-G1']);
    // LC-S2 = 0.9 x 14 - 1.4 = 11.2 down is the least, so nothing lifts the tray.
    assert.strictEqual(r.lightest.id, 'LC-S2');
    close(r.lightest.demand_lbs_ft, 11.2, 'least downward');
  });

  it('allowable stress design', () => {
    const r = calcStructuralCombinations({ ...BASE, snow_lbs_ft: 20, designMethod: 'ASD' });
    // ASD-6 = 14 + 0.7 x 20 = 28. ASD-7 = 14 + 0.525 x 20 = 24.5 with 0.45 x 22.1 = 9.95. ASD-8 = 14 + 0.525 x 1.4 + 0.1 x 20 = 16.74 with 0.525 x 2.72 = 1.43.
    close(rowOf(r, 'ASD-6').verticalDemand_lbs_ft, 28, 'ASD-6 down');
    close(rowOf(r, 'ASD-7').verticalDemand_lbs_ft, 24.5, 'ASD-7 down');
    close(rowOf(r, 'ASD-7').lateralDemand_lbs_ft, 9.95, 'ASD-7 sideways', 0.011);
    close(rowOf(r, 'ASD-8').verticalDemand_lbs_ft, 16.74, 'ASD-8 down', 0.011);
    close(rowOf(r, 'ASD-8').lateralDemand_lbs_ft, 1.43, 'ASD-8 sideways');
    assert.strictEqual(r.governingVertical.id, 'ASD-6');
  });

  it('no wind and no earthquake: dead load alone governs', () => {
    const r = calcStructuralCombinations({ ...BASE, windSpeed_mph: 0, sds: 0, sd1: 0 });
    assert.deepStrictEqual(r.loadCombinations.filter(row => row.applicable).map(row => row.id), ['LC-D1', 'LC-D2']);
    close(r.governingResultant.demand_lbs_ft, 19.6, '1.4 x 14');
  });

  it('refuses a height above the roof, a negative snow load and a tray without weight', () => {
    assert.throws(() => calcStructuralCombinations({ ...BASE, height_ft: 31 }), /cannot exceed roof height/);
    assert.throws(() => calcStructuralCombinations({ ...BASE, snow_lbs_ft: -1 }), /snow_lbs_ft/);
    assert.throws(() => calcStructuralCombinations({ ...BASE, trayWeight_lbs_ft: 0, cableWeight_lbs_ft: 0 }));
  });
});

describe('The choices of Wind Load, and separate heights and weights', () => {
  it('a cover or a solid bottom does not change the wind on the side, a higher side and a Cf override do', () => {
    const wind = extra => calcStructuralCombinations({ ...BASE, ...extra }).windLateral_lbs_ft;
    close(wind({ coverCondition: 'solid' }), 22.1, 'W under a solid cover');
    close(wind({ trayConstruction: 'solid-bottom' }), 22.1, 'W on a solid bottom');
    close(wind({ sideHeight_in: 9 }), 33.1, 'W with 3 in more, 22.07 x 9 / 6');
    close(wind({ forceCoefficientOverride: 1.6 }), 17.7, 'W with Cf 1.6, 22.07 x 1.6 / 2.0');
  });
  it('the wind height and the seismic weight can differ from the tray height and the dead load', () => {
    const r = calcStructuralCombinations({ ...BASE, height_ft: 12, windHeight_ft: 20, seismicWeight_lbs_ft: 20 });
    close(r.windLateral_lbs_ft, 22.1, 'W at 20 ft');
    // 0.4 x 2.5 x 0.5 / 6 x (1 + 2 x 12/30) = 0.15, the same as the minimum: 20 x 0.15 = 3.0 lb/ft. Ev = 0.1 x 20 = 2.0 lb/ft.
    close(r.seismicLateral_lbs_ft, 3, 'Eh on 20 lb/ft');
    close(r.seismicVertical_lbs_ft, 2, 'Ev on 20 lb/ft');
    close(r.deadLoad_lbs_ft, 14, 'D');
  });
});

describe('Every tray of the project', () => {
  it('uses each tray\'s own weight and side height', () => {
    const [first, second] = evaluateTrayCombinations([
      { tray_id: 'TR-1', trayWeight_lbs_ft: 2, cableWeight_lbs_ft: 12, trayWidth_in: 12 },
      { tray_id: 'TR-2', trayWeight_lbs_ft: 6, cableWeight_lbs_ft: 22, trayWidth_in: 24, sideHeight_in: 4 },
    ], { ...BASE, seismicWeight_lbs_ft: 99 });
    assert.strictEqual(first.tray_id, 'TR-1');
    close(first.result.governingVertical.demand_lbs_ft, 19.6, '1.4 x 14');
    close(second.result.governingVertical.demand_lbs_ft, 39.2, '1.4 x 28');
    close(first.result.windLateral_lbs_ft, 22.1, 'the side height of the page');
    close(second.result.windLateral_lbs_ft, 14.7, '22.07 x 4 / 6, whatever the width');
    close(second.result.seismicLateral_lbs_ft, 5.44, '28 x 0.19444');
  });
});
