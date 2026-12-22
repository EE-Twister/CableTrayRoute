/**
 * Tests for analysis/supportSpan.mjs
 *
 * Verifies the NEMA VE 1 span calculation against hand-calculated reference
 * values and boundary conditions.
 */
import assert from 'assert';
import {
  NEMA_LOAD_CLASSES,
  CABLE_WEIGHT_LB_FT,
  calcMaxSpan,
  cableUnitWeight,
  estimateTraySelfWeight,
  sumCableWeights,
  trayCableLoad,
  evaluateTrays,
} from '../analysis/supportSpan.mjs';
import { cablesAssignedToTray } from '../analysis/trayFill.mjs';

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
// NEMA_LOAD_CLASSES data integrity
// ---------------------------------------------------------------------------
describe('NEMA_LOAD_CLASSES', () => {
  it('defines the traditional span/load class combinations', () => {
    const expected = ['8A', '8B', '8C', '12A', '12B', '12C', '16A', '16B', '16C', '20A', '20B', '20C'];
    expected.forEach(cls => {
      assert.ok(NEMA_LOAD_CLASSES[cls], `Class ${cls} should exist`);
    });
  });

  it('has positive ratedLoad and ratedSpan for every class', () => {
    Object.entries(NEMA_LOAD_CLASSES).forEach(([cls, def]) => {
      assert.ok(def.ratedLoad > 0, `${cls}: ratedLoad must be > 0`);
      assert.ok(def.ratedSpan > 0, `${cls}: ratedSpan must be > 0`);
    });
  });

  it('maps numeric prefixes to spans and letters to 50/75/100 lb/ft', () => {
    Object.entries(NEMA_LOAD_CLASSES).forEach(([cls, def]) => {
      assert.strictEqual(def.ratedSpan, parseInt(cls, 10), `${cls}: numeric prefix should be the span`);
      assert.strictEqual(def.ratedLoad, { A: 50, B: 75, C: 100 }[cls.at(-1)]);
    });
  });
});

// ---------------------------------------------------------------------------
// calcMaxSpan — at-rated-load returns the rated span
// ---------------------------------------------------------------------------
describe('calcMaxSpan — rated-load identity', () => {
  Object.entries(NEMA_LOAD_CLASSES).forEach(([cls, def]) => {
    it(`class ${cls}: span at rated load equals ratedSpan`, () => {
      const result = calcMaxSpan(def.ratedLoad, cls);
      assert.strictEqual(result.maxSpan, def.ratedSpan,
        `Expected maxSpan=${def.ratedSpan}, got ${result.maxSpan}`);
    });
  });
});

// ---------------------------------------------------------------------------
// calcMaxSpan — reference values (hand-calculated)
// A NEMA VE 1 class is a strength rating on one span, so a light load gets the
// rated span and an overload keeps wL² constant.
// Class 16A: ratedLoad=50, ratedSpan=16
//   @ 25 lbs/ft  → 16
//   @ 100 lbs/ft → 16 × √(50/100) = 11.31
// ---------------------------------------------------------------------------
describe('calcMaxSpan — hand-calculated reference values (Class 16A)', () => {
  it('half load → still the rated span', () => {
    assert.strictEqual(calcMaxSpan(25, '16A').maxSpan, 16);
  });

  it('double load → span decreases by √2', () => {
    assert.strictEqual(calcMaxSpan(100, '16A').maxSpan, 11.31);
  });

  it('never exceeds the rated span, however light the load', () => {
    // 0.613 lb/ft is the page's default row, one 3/C #4 (was 79.34 ft at 0.41 lb/ft).
    assert.strictEqual(calcMaxSpan(0.613, '16A').maxSpan, 16);
    Object.entries(NEMA_LOAD_CLASSES).forEach(([cls, def]) => {
      [0.01, 0.41, 5, def.ratedLoad / 2].forEach(load => {
        assert.strictEqual(calcMaxSpan(load, cls).maxSpan, def.ratedSpan, `${cls} at ${load} lb/ft`);
      });
    });
  });

  it('follows a published load table above the rated load', () => {
    // B-Line 24A: 71 lb/ft at 16 ft and 126 lb/ft at 12 ft. Loads scale as 1/L²:
    // 16 × √(71/126) = 12.01 ft. The old cube root gave 13.22 ft.
    const ratio = 126 / 71;
    const { maxSpan } = calcMaxSpan(50 * ratio, '16A');
    assert.ok(Math.abs(maxSpan - 12) < 0.02, `Expected ≈12, got ${maxSpan}`);
  });

  it('suggests a class rated for at least the same span', () => {
    // 60 lb/ft on 16A: 16B (75 lb/ft at 16 ft), not 8B (75 lb/ft at 8 ft).
    assert.match(calcMaxSpan(60, '16A').recommendation, /Class 16B/);
  });

  it('load > rated → status is OVERLOADED', () => {
    const result = calcMaxSpan(60, '16A');
    assert.strictEqual(result.status, 'OVERLOADED');
  });

  it('load ≤ rated → status is OK', () => {
    const result = calcMaxSpan(50, '16A');
    assert.strictEqual(result.status, 'OK');
  });

  it('load < rated → status is OK', () => {
    const result = calcMaxSpan(40, '16A');
    assert.strictEqual(result.status, 'OK');
  });
});

// ---------------------------------------------------------------------------
// calcMaxSpan — utilization ratio
// ---------------------------------------------------------------------------
describe('calcMaxSpan — utilizationRatio', () => {
  it('equals 1.0 exactly at rated load', () => {
    const { utilizationRatio } = calcMaxSpan(50, '16A');
    assert.strictEqual(utilizationRatio, 1.0);
  });

  it('equals 0.5 at half rated load', () => {
    const { utilizationRatio } = calcMaxSpan(25, '16A');
    assert.strictEqual(utilizationRatio, 0.5);
  });

  it('equals 2.0 at double rated load', () => {
    const { utilizationRatio } = calcMaxSpan(100, '16A');
    assert.strictEqual(utilizationRatio, 2.0);
  });
});

// ---------------------------------------------------------------------------
// calcMaxSpan — error handling
// ---------------------------------------------------------------------------
describe('calcMaxSpan — error handling', () => {
  it('throws for unknown load class', () => {
    assert.throws(() => calcMaxSpan(10, 'UNKNOWN'), /Unknown NEMA load class/);
  });

  it('throws for zero load', () => {
    assert.throws(() => calcMaxSpan(0, '16A'), /positive/);
  });

  it('throws for negative load', () => {
    assert.throws(() => calcMaxSpan(-5, '16A'), /positive/);
  });

  it('throws for NaN load', () => {
    assert.throws(() => calcMaxSpan(NaN, '16A'), /positive/);
  });
});

// ---------------------------------------------------------------------------
// calcMaxSpan — return shape
// ---------------------------------------------------------------------------
describe('calcMaxSpan — return shape', () => {
  it('returns all expected fields', () => {
    const result = calcMaxSpan(10, '16A');
    assert.ok('maxSpan' in result, 'missing maxSpan');
    assert.ok('ratedSpan' in result, 'missing ratedSpan');
    assert.ok('ratedLoad' in result, 'missing ratedLoad');
    assert.ok('utilizationRatio' in result, 'missing utilizationRatio');
    assert.ok('status' in result, 'missing status');
    assert.ok('recommendation' in result, 'missing recommendation');
  });

  it('maxSpan is a non-negative finite number', () => {
    const result = calcMaxSpan(10, '16A');
    assert.ok(Number.isFinite(result.maxSpan) && result.maxSpan > 0);
  });
});

// ---------------------------------------------------------------------------
// CABLE_WEIGHT_LB_FT — basic sanity
// ---------------------------------------------------------------------------
describe('CABLE_WEIGHT_LB_FT', () => {
  it('has entries for common cable types', () => {
    const required = ['3C-#4 AWG', '3C-4/0 AWG', '1C-500 kcmil'];
    required.forEach(k => {
      assert.ok(CABLE_WEIGHT_LB_FT[k] > 0, `Missing or zero weight for ${k}`);
    });
  });

  it('larger conductors are heavier (3C power cables)', () => {
    assert.ok(CABLE_WEIGHT_LB_FT['3C-4/0 AWG'] > CABLE_WEIGHT_LB_FT['3C-#4 AWG'],
      '3C-4/0 should outweigh 3C-#4');
    assert.ok(CABLE_WEIGHT_LB_FT['3C-500 kcmil'] > CABLE_WEIGHT_LB_FT['3C-4/0 AWG'],
      '3C-500kcmil should outweigh 3C-4/0');
  });
});

// ---------------------------------------------------------------------------
// Cable weights against bare copper
// ---------------------------------------------------------------------------
describe('cable weights', () => {
  // Copper: 0.3213 lb/in³ × 12 in × π/4 × 10⁻³ in² per kcmil = 0.003028 lb/ft per kcmil.
  const LB_FT_PER_KCMIL = 0.3213 * 12 * Math.PI / 4 / 1000;
  const KCMIL = {
    '#18 AWG': 1.62, '#16 AWG': 2.58, '#14 AWG': 4.11, '#12 AWG': 6.53, '#10 AWG': 10.38, '#8 AWG': 16.51,
    '#6 AWG': 26.24, '#4 AWG': 41.74, '#3 AWG': 52.62, '#2 AWG': 66.36, '#1 AWG': 83.69,
    '1/0 AWG': 105.6, '2/0 AWG': 133.1, '3/0 AWG': 167.8, '4/0 AWG': 211.6,
  };
  const copper = (conductors, size) => conductors * (KCMIL[size] ?? parseFloat(size)) * LB_FT_PER_KCMIL;

  it('every published entry is heavier than its bare copper', () => {
    Object.entries(CABLE_WEIGHT_LB_FT).forEach(([key, weight]) => {
      const [, conductors, size] = key.match(/^(\d+)C-(.*)$/);
      const bare = copper(Number(conductors), size);
      assert.ok(weight > bare, `${key}: ${weight} lb/ft is under the bare copper, ${bare.toFixed(3)}`);
    });
  });

  it('every estimate is heavier than its bare copper and rises with size and count', () => {
    const sizes = [...Object.keys(KCMIL), '250 kcmil', '300 kcmil', '350 kcmil', '400 kcmil', '500 kcmil',
      '600 kcmil', '700 kcmil', '750 kcmil', '1000 kcmil'];
    [2, 3, 4, 5, 6, 7, 9, 12, 19, 24, 37, 50].forEach(conductors => {
      let previous = 0;
      sizes.forEach(size => {
        const { weightLbFt } = cableUnitWeight({ conductors, conductor_size: size });
        assert.ok(weightLbFt > copper(conductors, size), `${conductors}/C ${size}: ${weightLbFt}`);
        assert.ok(weightLbFt > previous, `${conductors}/C ${size} is not heavier than the size below it`);
        previous = weightLbFt;
      });
    });
  });

  it('uses the published 3/C 500 kcmil weight, with other size spellings', () => {
    ['500 kcmil', '500 MCM', '500'].forEach(size => {
      assert.deepStrictEqual(cableUnitWeight({ conductors: 3, conductor_size: size }),
        { weightLbFt: 5.728, basis: 'published', note: '' });
    });
  });

  it('marks a size between two listed ones as an estimate', () => {
    // 3/C 300 kcmil, half way between 250 (2.939) and 350 (4.088): 3.5135 lb/ft.
    const unit = cableUnitWeight({ conductors: 3, conductor_size: '300 kcmil' });
    assert.ok(Math.abs(unit.weightLbFt - 3.5135) < 1e-9);
    assert.strictEqual(unit.basis, 'estimate');
  });

  it('has no weight for a cable over 2000 V, a metric size or an unlisted small size', () => {
    [
      { conductors: 3, conductor_size: '500 kcmil', cable_rating: '15 kV' },
      { conductors: 3, conductor_size: '95 mm²' },
      { conductors: 2, conductor_size: '#22 AWG' },
      { conductors: 3 },
    ].forEach(cable => {
      const unit = cableUnitWeight(cable);
      assert.strictEqual(unit.weightLbFt, null);
      assert.strictEqual(unit.basis, 'missing');
      assert.ok(unit.note);
    });
  });

  it('prefers the weight on the cable record, under either field name', () => {
    assert.strictEqual(cableUnitWeight({ conductors: 3, conductor_size: '500 kcmil', weight: '6.4' }).weightLbFt, 6.4);
    assert.strictEqual(cableUnitWeight({ conductors: 3, conductor_size: '500 kcmil', weight_lb_ft: 6.2, weight: 6.4 }).weightLbFt, 6.2);
    // 0 and blank mean not entered.
    assert.strictEqual(cableUnitWeight({ conductors: 3, conductor_size: '500 kcmil', weight_lb_ft: '', weight: 0 }).weightLbFt, 5.728);
  });
});

describe('estimateTraySelfWeight', () => {
  it('uses the published 24 in weights and scales wider trays', () => {
    assert.strictEqual(estimateTraySelfWeight({ inside_width: 24, material: 'Steel' }), 5.93);
    assert.strictEqual(estimateTraySelfWeight({ inside_width: 12, material: 'Aluminum' }), 3.34);
    // 5.93 × 36/24 = 8.895
    assert.ok(Math.abs(estimateTraySelfWeight({ inside_width: 36 }) - 8.895) < 1e-9);
  });
});

// ---------------------------------------------------------------------------
// sumCableWeights
// ---------------------------------------------------------------------------
describe('sumCableWeights', () => {
  it('returns 0 for an empty array', () => {
    assert.strictEqual(sumCableWeights([]), 0);
  });

  it('uses explicit weight_lb_ft when provided', () => {
    const cables = [{ weight_lb_ft: 1.5, quantity: 2 }];
    assert.strictEqual(sumCableWeights(cables), 3.0);
  });

  it('looks up weight by conductors+size', () => {
    const w = CABLE_WEIGHT_LB_FT['3C-#4 AWG'];
    assert.ok(w > 0, 'precondition: 3C-#4 AWG must be in table');
    const cables = [{ conductors: 3, size: '#4 AWG', quantity: 1 }];
    assert.strictEqual(sumCableWeights(cables), w);
  });

  it('multiplies by quantity', () => {
    const w = CABLE_WEIGHT_LB_FT['3C-#4 AWG'];
    const cables = [{ conductors: 3, size: '#4 AWG', quantity: 4 }];
    assert.strictEqual(sumCableWeights(cables), w * 4);
  });

  it('sums multiple cable types', () => {
    const w1 = CABLE_WEIGHT_LB_FT['3C-#4 AWG'];
    const w2 = CABLE_WEIGHT_LB_FT['1C-500 kcmil'];
    const cables = [
      { conductors: 3, size: '#4 AWG', quantity: 2 },
      { conductors: 1, size: '500 kcmil', quantity: 3 },
    ];
    const expected = w1 * 2 + w2 * 3;
    assert.ok(Math.abs(sumCableWeights(cables) - expected) < 1e-9,
      `Expected ${expected}, got ${sumCableWeights(cables)}`);
  });

  it('refuses a total for an unknown cable instead of counting it as 0', () => {
    const cables = [{ tag: 'P-1', conductors: 99, size: 'UNKNOWN', quantity: 1 }];
    assert.throws(() => sumCableWeights(cables), /Weight missing for P-1/);
  });

  it('defaults quantity to 1 when omitted', () => {
    const w = CABLE_WEIGHT_LB_FT['3C-#4 AWG'];
    const cables = [{ conductors: 3, size: '#4 AWG' }];
    assert.strictEqual(sumCableWeights(cables), w);
  });

  it('defaults missing conductors to 3 when conductor_size is present', () => {
    const w = CABLE_WEIGHT_LB_FT['3C-500 kcmil'];
    const cables = [{ conductor_size: '500 kcmil', quantity: 2 }];
    assert.strictEqual(sumCableWeights(cables), w * 2);
  });

  it('throws for negative explicit weight_lb_ft', () => {
    const cables = [{ weight_lb_ft: -2, quantity: 1 }];
    assert.throws(() => sumCableWeights(cables), /positive finite/);
  });

  it('throws for non-finite explicit weight_lb_ft', () => {
    const cables = [{ weight_lb_ft: 'NaN', quantity: 1 }];
    assert.throws(() => sumCableWeights(cables), /positive finite/);
  });

  it('throws for negative quantity', () => {
    const cables = [{ conductors: 3, size: '#4 AWG', quantity: -1 }];
    assert.throws(() => sumCableWeights(cables), /quantity/);
  });
});

// ---------------------------------------------------------------------------
// evaluateTrays
// ---------------------------------------------------------------------------
describe('evaluateTrays', () => {

  it('flags trays with invalid cable data', () => {
    const trays = [{ tray_id: 'T1', cables: [{ weight_lb_ft: -5, quantity: 1 }] }];
    const [r] = evaluateTrays(trays, '16A');
    assert.strictEqual(r.result.status, 'INVALID');
  });

  it('returns one result per tray', () => {
    const trays = [
      { tray_id: 'T1', inside_width: 12, cables: [] },
      { tray_id: 'T2', inside_width: 24, cables: [] },
    ];
    const results = evaluateTrays(trays, '16A');
    assert.strictEqual(results.length, 2);
  });

  it('rejects 12 cables of 3/C 500 kcmil in a 20A tray', () => {
    // 12 × 5.728 = 68.7 lb/ft against 50 lb/ft. Bare copper alone is
    // 12 × 3 × 500 × 0.003028 = 54.5 lb/ft. The old table gave 35.3 lb/ft, OK.
    const trays = [{ tray_id: 'T1', inside_width: 24, cables: [{ conductors: 3, size: '500 kcmil', quantity: 12 }] }];
    const [r] = evaluateTrays(trays, '20A');
    assert.ok(Math.abs(r.loadPerFt - 68.736) < 1e-9);
    assert.strictEqual(r.result.status, 'OVERLOADED');
    // 20 × √(50/68.736) = 17.06 ft
    assert.strictEqual(r.result.maxSpan, 17.06);
  });

  it('counts cables assigned only through raceway_ids, and parallel cables', () => {
    const tray = { tray_id: 'TR-1', inside_width: 24 };
    const cables = [
      { tag: 'A', conductors: 4, conductor_size: '500 kcmil', raceway_ids: ['TR-1'], parallel_count: 3 },
      { tag: 'B', conductors: 3, conductor_size: '#2 AWG', route_preference: 'TR-1' },
      { tag: 'C', conductors: 3, conductor_size: '#2 AWG', raceway_ids: ['TR-2'] },
    ];
    const [r] = evaluateTrays([{ ...tray, cables: cablesAssignedToTray(tray, cables) }], '16A');
    // 3 × 7.324 + 0.923 = 22.895 lb/ft
    assert.ok(Math.abs(r.loadPerFt - 22.895) < 1e-9, `got ${r.loadPerFt}`);
    assert.strictEqual(r.cableCount, 4);
    assert.strictEqual(r.result.status, 'OK');
  });

  it('withholds OK and the span while a cable weight is missing', () => {
    const trays = [{ tray_id: 'T1', cables: [
      { tag: 'P-1', conductors: 3, size: '#12 AWG' },
      { tag: 'MV-1', conductors: 3, size: '500 kcmil', cable_rating: 15000 },
    ] }];
    const [r] = evaluateTrays(trays, '12B');
    assert.strictEqual(r.result.status, 'INCOMPLETE');
    assert.strictEqual(r.result.maxSpan, 0);
    assert.match(r.result.recommendation, /MV-1/);
    assert.deepStrictEqual(trayCableLoad(trays[0].cables).missing.map(entry => entry.cable), ['MV-1']);
  });

  it('stays OVERLOADED when the known weights alone exceed the class', () => {
    const trays = [{ tray_id: 'T1', cables: [
      { conductors: 3, size: '500 kcmil', quantity: 12 },
      { conductors: 3, size: '95 mm²' },
    ] }];
    assert.strictEqual(evaluateTrays(trays, '20A')[0].result.status, 'OVERLOADED');
  });

  it('returns OK status with rated span for a tray with no cables', () => {
    const trays = [{ tray_id: 'T1', inside_width: 12, cables: [] }];
    const [r] = evaluateTrays(trays, '16A');
    assert.strictEqual(r.result.status, 'OK');
    assert.strictEqual(r.result.maxSpan, 16); // rated span
    assert.strictEqual(r.loadPerFt, 0);
  });

  it('calculates span for a tray with cables', () => {
    const w = CABLE_WEIGHT_LB_FT['3C-#4 AWG'];
    const trays = [{
      tray_id: 'T1',
      inside_width: 12,
      cables: [{ conductors: 3, size: '#4 AWG', quantity: 10 }],
    }];
    const [r] = evaluateTrays(trays, '16A');
    const expectedLoad = w * 10;
    assert.ok(Math.abs(r.loadPerFt - expectedLoad) < 1e-9);
    const expected = calcMaxSpan(expectedLoad, '16A');
    assert.strictEqual(r.result.maxSpan, expected.maxSpan);
  });

  it('flags OVERLOADED when cables exceed load class', () => {
    // 100 × 3C-4/0 cables should easily exceed Class 8A (50 lbs/ft)
    const trays = [{
      tray_id: 'T1',
      inside_width: 24,
      cables: [{ conductors: 3, size: '4/0 AWG', quantity: 100 }],
    }];
    const [r] = evaluateTrays(trays, '8A');
    assert.strictEqual(r.result.status, 'OVERLOADED');
  });
});
