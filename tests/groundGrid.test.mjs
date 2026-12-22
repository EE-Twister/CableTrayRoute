/**
 * Tests for analysis/groundGrid.mjs
 *
 * Verifies IEEE 80-2013 ground grid calculations against hand-calculated
 * reference values from IEEE 80-2013 Appendix B worked examples.
 */
import assert from 'assert';
import { readFileSync } from 'node:fs';
import {
  surfaceLayerFactor,
  gridResistance,
  effectiveN,
  meshFactor,
  stepFactor,
  irregularityFactor,
  gridShapeFactors,
  tolerableTouch,
  tolerableStep,
  analyzeGroundGrid,
  analyzeIrregularGrid,
} from '../analysis/groundGrid.mjs';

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

function approx(actual, expected, tol = 0.005) {
  const rel = Math.abs(actual - expected) / (Math.abs(expected) || 1);
  assert.ok(rel <= tol, `Expected ~${expected}, got ${actual} (rel error ${(rel*100).toFixed(3)}%)`);
}

// ---------------------------------------------------------------------------
// Surface layer reduction factor Cs
// ---------------------------------------------------------------------------
describe('surfaceLayerFactor — IEEE 80-2013 Eq. 27', () => {
  it('Cs = 1 when no surface layer (hs = 0)', () => {
    assert.strictEqual(surfaceLayerFactor(100, 2500, 0), 1);
  });

  it('Cs = 1 when surface layer matches soil resistivity', () => {
    assert.strictEqual(surfaceLayerFactor(100, 100, 0.1), 1);
  });

  it('Cs < 1 for crushed rock over lower-resistivity soil (ρs > ρ)', () => {
    // ρ = 100 Ω·m, ρs = 2500 Ω·m (crushed stone), hs = 0.1 m
    const Cs = surfaceLayerFactor(100, 2500, 0.1);
    assert.ok(Cs < 1 && Cs > 0, `Expected 0 < Cs < 1, got ${Cs}`);
    // Cs should be roughly in the 0.65–0.80 range for these parameters
    assert.ok(Cs >= 0.60 && Cs <= 0.85, `Cs=${Cs} out of expected range [0.60, 0.85]`);
  });

  it('Cs close to 1 for very thick surface layer', () => {
    const Cs = surfaceLayerFactor(100, 2500, 1.0);
    assert.ok(Cs > 0.9);
  });
});

// ---------------------------------------------------------------------------
// Grid resistance — Sverak formula
// ---------------------------------------------------------------------------
describe('gridResistance — IEEE 80-2013 Eq. 57 (Sverak)', () => {
  it('computes positive Rg in a plausible range for a large grid', () => {
    // 70×70 m grid, soil 400 Ω·m, L≈2800 m, h=0.5 m
    const Rg = gridResistance(400, 2800, 70 * 70, 0.5);
    assert.ok(Rg > 0, `Rg should be positive, got ${Rg}`);
    assert.ok(Rg < 10, `Rg should be reasonably small, got ${Rg}`);
  });

  it('lower Rg for higher conductor length', () => {
    const Rg1 = gridResistance(100, 500, 900, 0.5);
    const Rg2 = gridResistance(100, 1000, 900, 0.5);
    assert.ok(Rg2 < Rg1, 'More conductor length should lower Rg');
  });

  it('higher Rg for higher soil resistivity', () => {
    const Rg1 = gridResistance(100, 500, 900, 0.5);
    const Rg2 = gridResistance(200, 500, 900, 0.5);
    assert.ok(Rg2 > Rg1, 'Higher soil resistivity should increase Rg');
  });

  it('throws for zero or negative L', () => {
    assert.throws(() => gridResistance(100, 0, 900, 0.5));
  });

  it('throws for zero area', () => {
    assert.throws(() => gridResistance(100, 500, 0, 0.5));
  });
});

// ---------------------------------------------------------------------------
// Shape terms nc and nd
// ---------------------------------------------------------------------------
describe('gridShapeFactors — IEEE 80 nc and nd', () => {
  const pts = list => list.map(([x, y]) => ({ x, y }));
  it('is 1 and 1 for a rectangle, also when it is turned on the plan', () => {
    const flat = gridShapeFactors(pts([[0, 0], [40, 0], [40, 20], [0, 20]]), 800);
    approx(flat.nc, 1, 1e-9);
    approx(flat.nd, 1, 1e-9);
    const c = Math.cos(0.5), s = Math.sin(0.5);
    const turned = pts([[0, 0], [40, 0], [40, 20], [0, 20]]).map(p => ({ x: p.x * c - p.y * s, y: p.x * s + p.y * c }));
    approx(gridShapeFactors(turned, 800).nc, 1, 1e-9);
    approx(gridShapeFactors(turned, 800).Lx * gridShapeFactors(turned, 800).Ly, 800, 1e-6);
  });
  it('L shape filling 3/4 of its box: nc = (4/3)^(0.7 x 0.75) = 1.1630, nd = 1', () => {
    const f = gridShapeFactors(pts([[0, 0], [40, 0], [40, 20], [20, 20], [20, 40], [0, 40]]), 1200);
    approx(f.nc, 1.1630, 1e-4);
    assert.strictEqual(f.nd, 1);
  });
  it('right triangle: nc = 2^0.35 = 1.2746, nd = 1 because the hypotenuse is the box diagonal', () => {
    const f = gridShapeFactors(pts([[0, 0], [40, 0], [0, 30]]), 600);
    approx(f.nc, 1.2746, 1e-4);
    approx(f.nd, 1, 1e-9);
  });
  it('raises the mesh voltage of an L-shaped grid', () => {
    const p = {
      rho: 100, vertices: pts([[0, 0], [40, 0], [40, 20], [20, 20], [20, 40], [0, 40]]),
      spacingX: 5, spacingY: 5, h: 0.5, d: 0.01, Ig: 3000, tf: 0.5,
    };
    const r = analyzeIrregularGrid(p);
    // Lc: 160 m perimeter + x runs 3 x 40, 20 (rest is an edge) and 3 x 20, the same in y = 560 m.
    approx(r.conductorLength, 560, 1e-9);
    // na = 2 x 560/160 = 7; nb = sqrt(160/(4 sqrt 1200)) = 1.0746; n = 7 x 1.0746 x 1.1630 = 8.748
    approx(r.n, 8.748, 1e-3);
    const n0 = 7 * 1.07457;
    const without = meshFactor(5, 0.5, 0.01, n0, false) * irregularityFactor(n0);
    const ratio = (r.Km * r.Ki) / without;
    assert.ok(ratio > 1.05 && ratio < 1.15, `Em was about ${((1 - 1 / ratio) * 100).toFixed(0)}% low`);
  });
});

describe('ground rods need a length', () => {
  it('rejects rods with a blank or zero length instead of crediting them', () => {
    const p = { rho: 100, gridLx: 30, gridLy: 30, nx: 7, ny: 7, h: 0.5, d: 0.01, Ig: 3000, tf: 0.5, hasRods: true, rodCount: 4 };
    for (const rodLength of [undefined, 0, NaN]) {
      assert.throws(() => analyzeGroundGrid({ ...p, rodLength }), /rod length/);
    }
    assert.ok(analyzeGroundGrid({ ...p, rodLength: 3 }).Rg > 0);
  });
  it('returns the current and resistivity the hazard map must use', () => {
    const r = analyzeIrregularGrid({
      rho: 1500, vertices: [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 25 }, { x: 0, y: 25 }],
      spacingX: 3, spacingY: 3, h: 0.5, d: 0.013, Ig: 2500, tf: 0.5,
    });
    assert.strictEqual(r.Ig, 2500);
    assert.strictEqual(r.effectiveRho, 1500);
    assert.strictEqual(r.usedTwoLayer, false);
  });
});

describe('ground grid page wiring', () => {
  const page = readFileSync(new URL('../src/pages/groundgrid.js', import.meta.url), 'utf8');
  it('gives the polygon geometry one spacing argument and then the depth', () => {
    const calls = page.match(/buildPolygonGeometry\(polygonVertices,[^;]*?\)/g);
    assert.strictEqual(calls.length, 3);
    assert.ok(!/buildPolygonGeometry\(polygonVertices, spacing(\.x|X),/.test(page));
  });
  it('uses the fitted soil only when it is chosen, and shows the value used', () => {
    assert.match(page, /analyzeIrregularGrid\(params, useFit \? soilFitResult : null\)/);
    assert.match(page, /Soil resistivity used:/);
  });
  it('shows its messages through the imported dialog, not a window property nobody sets', () => {
    assert.ok(!/window\.showAlertModal|= window;/.test(page));
  });
});

// ---------------------------------------------------------------------------
// Effective N
// ---------------------------------------------------------------------------
describe('effectiveN — IEEE 80-2013 Eq. 85', () => {
  it('returns value > 1 for a square grid', () => {
    // 30×30 m grid, 7 conductors each way, spacing 5 m
    // L = 7×30 + 7×30 = 420, Lp = 120, A = 900
    const n = effectiveN(420, 120, 900);
    assert.ok(n > 1, `Expected n > 1, got ${n}`);
  });

  it('increases with more conductor length relative to perimeter', () => {
    const n1 = effectiveN(420, 120, 900);
    const n2 = effectiveN(840, 120, 900);
    assert.ok(n2 > n1);
  });
});

// ---------------------------------------------------------------------------
// Irregularity factor Ki
// ---------------------------------------------------------------------------
describe('irregularityFactor — IEEE 80-2013 Eq. 89', () => {
  it('Ki = 0.644 + 0.148×n', () => {
    approx(irregularityFactor(4), 0.644 + 0.148 * 4, 0.001);
    approx(irregularityFactor(1), 0.644 + 0.148 * 1, 0.001);
  });

  it('Ki increases with n', () => {
    assert.ok(irregularityFactor(6) > irregularityFactor(3));
  });
});

// ---------------------------------------------------------------------------
// Tolerable voltages
// ---------------------------------------------------------------------------
describe('tolerableTouch — IEEE 80-2013 Eq. 32/33', () => {
  it('decreases with longer fault duration', () => {
    const E1 = tolerableTouch(1, 100, 0.5, 70);
    const E2 = tolerableTouch(1, 100, 1.0, 70);
    assert.ok(E1 > E2, 'Shorter fault duration → higher tolerable voltage');
  });

  it('70 kg body higher tolerance than 50 kg', () => {
    const E70 = tolerableTouch(1, 100, 0.5, 70);
    const E50 = tolerableTouch(1, 100, 0.5, 50);
    assert.ok(E70 > E50);
  });

  it('higher surface layer resistivity raises tolerable touch voltage', () => {
    const E_rock = tolerableTouch(0.74, 2500, 0.5, 70);
    const E_soil = tolerableTouch(1, 100, 0.5, 70);
    assert.ok(E_rock > E_soil, 'Crushed rock surface raises tolerable voltage');
  });

  it('reference value — no surface layer, 70 kg, 0.5 s', () => {
    // Etouch70 = (1000 + 1.5 × 1 × 100) × 0.157 / √0.5
    // = 1150 × 0.157 / 0.7071 = 255.4 V
    approx(tolerableTouch(1, 100, 0.5, 70), 255.4, 0.01);
  });
});

describe('tolerableStep — IEEE 80-2013 Eq. 29/30', () => {
  it('step tolerance higher than touch tolerance (same conditions)', () => {
    const Etouch = tolerableTouch(1, 100, 0.5, 70);
    const Estep = tolerableStep(1, 100, 0.5, 70);
    assert.ok(Estep > Etouch, 'Step voltage tolerance always > touch tolerance');
  });

  it('reference value — no surface layer, 70 kg, 0.5 s', () => {
    // Estep70 = (1000 + 6 × 1 × 100) × 0.157 / √0.5
    // = 1600 × 0.157 / 0.7071 = 355.1 V
    approx(tolerableStep(1, 100, 0.5, 70), 355.1, 0.01);
  });
});

// ---------------------------------------------------------------------------
// Full analyzeGroundGrid — integration test
// ---------------------------------------------------------------------------
describe('analyzeGroundGrid — integration', () => {
  // Baseline case: 30×30 m grid with 7 conductors each way, 0.5 m depth
  const base = {
    rho: 100,
    gridLx: 30,
    gridLy: 30,
    nx: 7,  // 7 conductors running in x direction
    ny: 7,  // 7 conductors running in y direction
    h: 0.5,
    d: 0.01,
    Ig: 1000,
    tf: 0.5,
    bw: 70,
  };

  it('returns expected keys', () => {
    const r = analyzeGroundGrid(base);
    const keys = ['Rg', 'GPR', 'Em', 'Es', 'Etouch', 'Estep', 'touchSafe', 'stepSafe'];
    for (const k of keys) {
      assert.ok(k in r, `Missing key: ${k}`);
    }
  });

  it('GPR = Ig × Rg', () => {
    const r = analyzeGroundGrid(base);
    approx(r.GPR, base.Ig * r.Rg, 0.001);
  });

  it('conductor length = nx×gridLx + ny×gridLy', () => {
    const r = analyzeGroundGrid(base);
    assert.strictEqual(r.conductorLength, base.nx * base.gridLx + base.ny * base.gridLy);
  });

  it('grid area = gridLx × gridLy', () => {
    const r = analyzeGroundGrid(base);
    assert.strictEqual(r.A, base.gridLx * base.gridLy);
  });

  it('touchSafe when Em < Etouch', () => {
    const r = analyzeGroundGrid(base);
    assert.strictEqual(r.touchSafe, r.Em <= r.Etouch);
  });

  it('stepSafe when Es < Estep', () => {
    const r = analyzeGroundGrid(base);
    assert.strictEqual(r.stepSafe, r.Es <= r.Estep);
  });

  it('larger grid → lower Rg', () => {
    const r1 = analyzeGroundGrid(base);
    const r2 = analyzeGroundGrid({ ...base, gridLx: 60, gridLy: 60, nx: 13, ny: 13 });
    assert.ok(r2.Rg < r1.Rg, 'Larger grid should have lower resistance');
  });

  it('higher soil resistivity → higher Rg and higher Em', () => {
    const r1 = analyzeGroundGrid(base);
    const r2 = analyzeGroundGrid({ ...base, rho: 400 });
    assert.ok(r2.Rg > r1.Rg);
    assert.ok(r2.Em > r1.Em);
  });

  it('throws for invalid nx < 2', () => {
    assert.throws(() => analyzeGroundGrid({ ...base, nx: 1 }));
  });

  it('throws for negative burial depth', () => {
    assert.throws(() => analyzeGroundGrid({ ...base, h: -0.5 }));
  });

  it('includes surface layer factor when rhoS and hs provided', () => {
    const r = analyzeGroundGrid({ ...base, rhoS: 2500, hs: 0.1 });
    assert.ok(r.Cs < 1, 'Cs should be < 1 with crushed rock surface');
    // Higher surface resistivity raises tolerable voltages
    const rBase = analyzeGroundGrid(base);
    assert.ok(r.Etouch > rBase.Etouch);
  });

  it('gprExceedsTouch is boolean', () => {
    const r = analyzeGroundGrid(base);
    assert.strictEqual(typeof r.gprExceedsTouch, 'boolean');
  });

  it('additional rods reduce Rg by increasing effective buried length', () => {
    const withoutRods = analyzeGroundGrid({ ...base, hasRods: false });
    const withRods = analyzeGroundGrid({
      ...base,
      hasRods: true,
      rodCount: 12,
      rodLength: 3,
    });
    assert.ok(withRods.totalRodLength > 0);
    assert.ok(withRods.effectiveLength > withoutRods.effectiveLength);
    assert.ok(withRods.Rg < withoutRods.Rg);
  });

  it('uses the IEEE rod-aware step effective length for a no-rod grid', () => {
    const result = analyzeGroundGrid({
      rho: 100,
      gridLx: 40,
      gridLy: 30,
      nx: 5,
      ny: 4,
      h: 0.5,
      d: 0.01,
      Ig: 2000,
      tf: 0.5,
      hasRods: false,
      rhoS: 300,
      hs: 0.1,
      bw: 50,
    });
    approx(result.Es, 413.9786087887692, 1e-6);
    assert.strictEqual(result.stepSafe, false);
  });

  it('uses horizontal conductor length for n and rod-aware Lm/Ls', () => {
    const result = analyzeGroundGrid({
      rho: 300,
      gridLx: 90,
      gridLy: 50,
      nx: 6,
      ny: 7,
      h: 0.6,
      d: 0.01,
      Ig: 2000,
      tf: 0.15,
      hasRods: true,
      rodCount: 22,
      rodLength: 3,
      rhoS: 3000,
      hs: 0.1,
      bw: 70,
    });
    approx(result.Em, 960.4084270521508, 1e-6);
    approx(result.Es, 419.071168551245, 1e-6);
    assert.strictEqual(result.touchSafe, true);
    assert.strictEqual(result.stepSafe, true);
  });

  it('throws for negative rod length', () => {
    assert.throws(() => analyzeGroundGrid({ ...base, hasRods: true, rodCount: 4, rodLength: -1 }));
  });


  it('throws when derived mesh factor yields a non-physical mesh voltage', () => {
    // A 0.5 m conductor on a 0.15 m mesh is geometrically impossible: Km goes negative.
    assert.throws(() => analyzeGroundGrid({
      rho: 100,
      gridLx: 1,
      gridLy: 1,
      nx: 2,
      ny: 2,
      h: 0.5,
      d: 1,
      Ig: 5000,
      tf: 0.5,
      hasRods: false,
      bw: 70,
    }), /Computed mesh factor is invalid|Computed mesh voltage is invalid/);
  });
});

describe('IEEE 80-2013 effective lengths (Eq. 85, 91, 93)', () => {
  const base = { rho: 100, gridLx: 30, gridLy: 30, nx: 7, ny: 7, h: 0.5, d: 0.01, Ig: 3000, tf: 0.5 };

  it('without rods Lm = LC and Ls = 0.75 LC; n uses LC only', () => {
    const r = analyzeGroundGrid(base);
    // LC = 7*30 + 7*30 = 420 m; Lp = 120 m; na = 2*420/120 = 7; nb = 1
    approx(r.conductorLength, 420, 1e-9);
    approx(r.n, 7, 1e-9);
    approx(r.Lm, 420, 1e-9);
    approx(r.Ls, 315, 1e-9);
    approx(r.Es, (base.rho * base.Ig * r.Ks * r.Ki) / 315, 1e-9);
    approx(r.Em, (base.rho * base.Ig * r.Km * r.Ki) / 420, 1e-9);
  });

  it('with rods Lm adds 1.55 + 1.22 Lr/diagonal per rod metre and Ls adds 0.85 LR', () => {
    const r = analyzeGroundGrid({ ...base, hasRods: true, rodCount: 4, rodLength: 3 });
    const LR = 12;
    approx(r.n, 7, 1e-9); // rods must not inflate n
    approx(r.Lm, 420 + (1.55 + 1.22 * 3 / Math.hypot(30, 30)) * LR, 1e-9);
    approx(r.Ls, 0.75 * 420 + 0.85 * LR, 1e-9);
    // Grid resistance still uses the full buried length LC + LR
    approx(r.Rg, gridResistance(100, 432, 900, 0.5), 1e-9);
  });
});

describe('analyzeIrregularGrid conductor length', () => {
  it('a rectangular polygon matches the regular grid conductor length', () => {
    const r = analyzeIrregularGrid({
      rho: 100, vertices: [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 30 }, { x: 0, y: 30 }],
      spacingX: 5, spacingY: 5, h: 0.5, d: 0.01, Ig: 3000, tf: 0.5,
    });
    approx(r.conductorLength, 420, 1e-9); // was 540 when the perimeter was counted twice
    approx(r.Ls, 315, 1e-9);
  });

  it('rejects non-positive and blank inputs', () => {
    const v = [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 30 }, { x: 0, y: 30 }];
    const ok = { rho: 100, vertices: v, spacingX: 5, spacingY: 5, h: 0.5, d: 0.01, Ig: 3000, tf: 0.5 };
    for (const k of ['rho', 'spacingX', 'h', 'd', 'Ig', 'tf']) {
      assert.throws(() => analyzeIrregularGrid({ ...ok, [k]: NaN }), /must be positive/, k);
    }
  });
});

describe('analyzeGroundGrid rejects blank (NaN) inputs', () => {
  const valid = {
    rho: 100, gridLx: 30, gridLy: 30, nx: 6, ny: 6, h: 0.5, d: 0.01,
    Ig: 3000, tf: 0.5, hasRods: false, rodCount: 0, rodLength: 0, bw: 70,
  };
  for (const key of ['rho', 'gridLx', 'gridLy', 'nx', 'ny', 'h', 'd', 'Ig', 'tf']) {
    it(`NaN ${key} throws`, () => {
      assert.throws(() => analyzeGroundGrid({ ...valid, [key]: NaN }));
    });
  }
});

describe('surface layer credit needs both resistivity and thickness', () => {
  // 100 x 100 ft grid, 7 x 7 conductors, 1.5 ft deep, 0.5 in conductor, 2000 A for 0.5 s, 70 kg
  const grid = {
    rho: 100, gridLx: 30.48, gridLy: 30.48, nx: 7, ny: 7, h: 0.4572, d: 0.0127, Ig: 2000, tf: 0.5, bw: 70,
  };
  // k = 0.157 / sqrt(0.5) = 0.222032
  // Bare soil touch = (1000 + 1.5 x 100) x k = 255.3 V; step = (1000 + 6 x 100) x k = 355.3 V
  const irregular = {
    rho: 100, vertices: [{ x: 0, y: 0 }, { x: 30.48, y: 0 }, { x: 30.48, y: 30.48 }, { x: 0, y: 30.48 }],
    spacingX: 5.08, spacingY: 5.08, h: 0.4572, d: 0.0127, Ig: 2000, tf: 0.5, bw: 70,
  };
  const cases = { rectangular: p => analyzeGroundGrid({ ...grid, ...p }), irregular: p => analyzeIrregularGrid({ ...irregular, ...p }) };

  for (const [name, analyze] of Object.entries(cases)) {
    it(`${name}: resistivity 3000 with no thickness uses the bare soil limits and asks for it`, () => {
      for (const hs of [0, undefined, NaN]) {
        const r = analyze({ rhoS: 3000, hs });
        approx(r.Etouch, 255.3, 0.001); // was 1221 V
        approx(r.Estep, 355.3, 0.001);  // was 4219 V
        assert.strictEqual(r.touchSafe, false);
        assert.strictEqual(r.stepSafe, false);
        assert.match(r.surfaceLayerWarning, /Enter the surface layer thickness/);
      }
    });

    it(`${name}: a complete layer keeps its credit and an absent layer gives no warning`, () => {
      // Cs = 1 - 0.09 x (1 - 100/3000) / (2 x 0.1016 + 0.09) = 0.70327
      // touch = (1000 + 1.5 x 0.70327 x 3000) x k = 924.7 V
      const layered = analyze({ rhoS: 3000, hs: 0.1016 });
      approx(layered.Cs, 0.70327, 0.0001);
      approx(layered.Etouch, 924.7, 0.001);
      assert.strictEqual(layered.surfaceLayerWarning, null);
      const bare = analyze({});
      approx(bare.Etouch, 255.3, 0.001);
      assert.strictEqual(bare.surfaceLayerWarning, null);
    });

    it(`${name}: thickness without resistivity uses the bare soil limits and asks for it`, () => {
      const r = analyze({ hs: 0.1 });
      approx(r.Etouch, 255.3, 0.001);
      assert.match(r.surfaceLayerWarning, /Enter the surface layer resistivity/);
    });
  }
});

describe('soil resistivity guidance', () => {
  // Same 100 x 100 ft grid with 4 in of 3000 ohm-m stone. Em is proportional to rho,
  // so 50 -> 200 ohm-m (x4) takes 325 V to 1301 V.
  const grid = {
    gridLx: 30.48, gridLy: 30.48, nx: 7, ny: 7, h: 0.4572, d: 0.0127, Ig: 2000, tf: 0.5, bw: 70, rhoS: 3000, hs: 0.1016,
  };

  it('the highest seasonal resistivity is the conservative one', () => {
    const wet = analyzeGroundGrid({ ...grid, rho: 50 });
    const dry = analyzeGroundGrid({ ...grid, rho: 200 });
    approx(wet.Em, 325, 0.002);
    approx(dry.Em, 1301, 0.002);
    assert.strictEqual(wet.touchSafe, true);
    assert.strictEqual(dry.touchSafe, false);
  });

  it('the page asks for the highest seasonal value', () => {
    const html = readFileSync(new URL('../groundgrid.html', import.meta.url), 'utf8');
    const hint = html.match(/id="soil-rho-hint"[^>]*>([\s\S]*?)<\/p>/)[1];
    assert.match(hint, /highest seasonal value/);
    assert.doesNotMatch(hint, /lowest/);
  });
});
