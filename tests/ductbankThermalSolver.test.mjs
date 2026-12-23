/**
 * Ductbank finite-difference solver checked against exact solutions.
 *
 * A single conduit of uniformly generated heat P (W/m) with its centre at depth L in soil of
 * resistivity rho, with an isothermal grade, has the exact mean temperature
 * rise   dT = P rho / (2 pi) * [ ln(2 L / R) + 1/4 ]   (Kennelly line source
 * with image, plus the 1/4 for uniform generation inside the radius R).
 *
 * Before the fix the same conduit gave +20%, +8% and -47% error at the 20, 40
 * and 80 node settings (Jacobi loop stopped early; isothermal edges one burial
 * depth from the bank; heat not conserved on coarse grids).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createDuctbankAmpacityModel } from '../src/ductbank-route/ampacityModel.js';
import { ductWallResistance, solveDuctbankTemperatures } from '../src/ductbank-route/thermalSolver.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const workerSource = fs.readFileSync(path.join(root, 'thermalWorker.js'), 'utf8');
const { solve, getRduct, cableHeatLoss } = new Function(
  'self',
  `${workerSource}\n;return { solve, getRduct, cableHeatLoss };`
)({});

const AREA_IN2 = { '4': 12.554, '2': 3.291 };

function radiusIn(trade) { return Math.sqrt(AREA_IN2[trade] / Math.PI); }

function cableFor(id, load) {
  return { conduit_id: id, conductor_size: '500', conductor_material: 'Cu', conductors: 1, insulation_rating: 90, est_load: load };
}

// `coverIn` is to the top of the bank, `topClearIn` from there to the conduit.
function singleConduit({ coverIn, rhoCmW, load, grid = 20, trade = '4', topClearIn = 0 }) {
  const R = radiusIn(trade);
  const conduits = [{ conduit_id: 'C1', conduit_type: 'PVC Sch 40', trade_size: trade, x: 0, y: topClearIn }];
  const cable = cableFor('C1', load);
  const P = cableHeatLoss(cable, load, 90);
  const params = { ductbankDepth: coverIn, soilResistivity: rhoCmW, earthTemp: 20, airTemp: 20, moistureContent: 0 };
  const res = solve(conduits, [cable], params, 2 * R * 40, (topClearIn + 2 * R) * 40, grid, 0, null, []);
  const rise = res.conduitTemps.C1 - P * getRduct(conduits[0], params) - 20;
  const centerIn = coverIn + topClearIn + R;
  const exact = (P * (rhoCmW / 100) / (2 * Math.PI)) * (Math.log(2 * centerIn / R) + 0.25);
  return { rise, exact, P, res };
}

describe('single conduit against the exact solution', () => {
  for (const [coverIn, rhoCmW, trade] of [[36, 90, '4'], [30, 60, '4'], [48, 120, '4'], [36, 90, '2']]) {
    it(`cover ${coverIn} in, rho ${rhoCmW} C-cm/W, ${trade} in conduit is within 6%`, () => {
      const { rise, exact } = singleConduit({ coverIn, rhoCmW, load: 600, trade });
      const error = Math.abs(rise / exact - 1);
      assert.ok(error < 0.06, `rise ${rise.toFixed(2)} vs exact ${exact.toFixed(2)} (${(error * 100).toFixed(1)}%)`);
    });
  }

  it('measures cover to the top of the bank, so clear space above the conduit buries it deeper', () => {
    for (const coverIn of [4, 36]) {
      const { rise, exact } = singleConduit({ coverIn, topClearIn: 12, rhoCmW: 90, load: 600 });
      const shallow = singleConduit({ coverIn, rhoCmW: 90, load: 600 });
      assert.ok(Math.abs(rise / exact - 1) < 0.06, `cover ${coverIn} in: rise ${rise.toFixed(2)} vs exact ${exact.toFixed(2)}`);
      assert.ok(rise > shallow.rise, `cover ${coverIn} in: ${rise.toFixed(2)} vs ${shallow.rise.toFixed(2)} without clear space`);
    }
  });

  it('gives the same answer at every grid-resolution setting', () => {
    const rises = [20, 40, 80].map(grid => singleConduit({ coverIn: 36, rhoCmW: 90, load: 600, grid }).rise);
    const spread = (Math.max(...rises) - Math.min(...rises)) / rises[0];
    assert.ok(spread < 0.01, `rises ${rises.map(r => r.toFixed(2)).join(', ')}`);
  });

  it('relaxation converges (residual per sweep far below the tolerance of interest)', () => {
    const { res } = singleConduit({ coverIn: 36, rhoCmW: 90, load: 600 });
    assert.ok(res.residual < 1e-3, `residual ${res.residual}`);
  });

  it('temperature rise scales with the square of the current', () => {
    const low = singleConduit({ coverIn: 36, rhoCmW: 90, load: 300 });
    const high = singleConduit({ coverIn: 36, rhoCmW: 90, load: 600 });
    assert.ok(Math.abs(high.rise / low.rise - 4) < 0.04, `${high.rise / low.rise}`);
  });

  it('a higher soil resistivity raises the temperature in proportion', () => {
    const wet = singleConduit({ coverIn: 36, rhoCmW: 60, load: 600 });
    const dry = singleConduit({ coverIn: 36, rhoCmW: 120, load: 600 });
    assert.ok(Math.abs(dry.rise / wet.rise - 2) < 0.1, `${dry.rise / wet.rise}`);
  });
});

describe('two conduits heat each other', () => {
  it('adds the image-method mutual heating to the single-conduit rise (within 10%)', () => {
    const R = radiusIn('4');
    const centerSpacingIn = 12;
    const coverIn = 36;
    const centerIn = coverIn + R;
    const conduits = [
      { conduit_id: 'A', conduit_type: 'PVC Sch 40', trade_size: '4', x: 0, y: 0 },
      { conduit_id: 'B', conduit_type: 'PVC Sch 40', trade_size: '4', x: centerSpacingIn, y: 0 },
    ];
    const cables = [cableFor('A', 600), cableFor('B', 600)];
    const P = cableHeatLoss(cables[0], 600, 90);
    const params = { ductbankDepth: coverIn, soilResistivity: 90, earthTemp: 20, airTemp: 20, moistureContent: 0 };
    const res = solve(conduits, cables, params, (centerSpacingIn + 2 * R) * 40, 2 * R * 40, 20, 0, null, []);
    const rise = res.conduitTemps.A - P * getRduct(conduits[0], params) - 20;
    const single = (P * 0.9 / (2 * Math.PI)) * (Math.log(2 * centerIn / R) + 0.25);
    const mutual = (P * 0.9 / (2 * Math.PI)) * Math.log(Math.hypot(centerSpacingIn, 2 * centerIn) / centerSpacingIn);
    assert.ok(Math.abs(rise / (single + mutual) - 1) < 0.1, `rise ${rise.toFixed(2)} vs ${(single + mutual).toFixed(2)}`);
    assert.ok(rise > single * 1.2, 'the neighbour must add a clearly visible temperature rise');
  });
});

describe('cable-to-duct air gap is added to each conduit', () => {
  it('conduit temperature rises by P x gap when a gap resistance is supplied', () => {
    const R = radiusIn('4');
    const conduits = [{ conduit_id: 'C1', conduit_type: 'PVC Sch 40', trade_size: '4', x: 0, y: 0 }];
    const cable = cableFor('C1', 600);
    const P = cableHeatLoss(cable, 600, 90);
    const base = { ductbankDepth: 36, soilResistivity: 90, earthTemp: 20, airTemp: 20, moistureContent: 0 };
    const without = solve(conduits, [cable], base, 2 * R * 40, 2 * R * 40, 20, 0, null, []).conduitTemps.C1;
    const withGap = solve(conduits, [cable], { ...base, ductGapByConduit: { C1: 0.8 } }, 2 * R * 40, 2 * R * 40, 20, 0, null, []).conduitTemps.C1;
    assert.ok(Math.abs(withGap - without - P * 0.8) < 1e-6);
  });
});

describe('the two ampacities the page shows', () => {
  // The page's screening estimate and its solver search describe the same single conduit, so they
  // must agree. This replaces checks that ran on a private copy of an older solver in test.cjs.
  it('agree within 3% for a three-conductor cable in one conduit', () => {
    const properties = JSON.parse(fs.readFileSync(path.join(root, 'data', 'conductor_properties.json'), 'utf8'));
    const conduit = { conduit_id: 'C1', conduit_type: 'PVC Sch 40', trade_size: '4', x: 0, y: 0 };
    const model = createDuctbankAmpacityModel({
      getConductorProperties: () => properties,
      findConduit: () => conduit,
      getConductorRating: () => 90,
      normalizeConduitId: value => String(value),
      ductResistanceTable: { PVC: { '4': 0.08 }, steel: { '4': 0.055 }, concrete: { '4': 0.075 } }
    });
    const cable = {
      conduit_id: 'C1', conductor_size: '500 kcmil', conductor_material: 'Copper', insulation_type: 'THHN',
      insulation_rating: '90', voltage_rating: '600V', conductors: 3
    };
    const params = { soilResistivity: 90, ductbankDepth: 36, earthTemp: 20, airTemp: 20, moistureContent: 0 };
    const width = 2 * radiusIn('4') * 40;
    const conductorTemperature = current => {
      const loaded = { ...cable, est_load: current };
      const ductGapByConduit = { C1: model.ductAirGapResistance(conduit, [loaded]) };
      const { conduitTemps } = solve([conduit], [loaded], { ...params, ductGapByConduit }, width, width, 20, 0, null, []);
      return model.cableConductorTemperature(loaded, conduitTemps.C1, current);
    };
    let low = 0;
    let high = 1000;
    for (let i = 0; i < 16; i += 1) {
      const middle = (low + high) / 2;
      if (conductorTemperature(middle) > 90) high = middle; else low = middle;
    }
    const estimate = model.estimateAmpacity(cable, params).ampacity;
    assert.ok(Math.abs(low / estimate - 1) < 0.03, `solver ${low.toFixed(0)} A, estimate ${estimate.toFixed(0)} A`);
  });
});

describe('worker and main-thread solver share one numerical kernel', () => {
  const kernel = source => {
    const start = source.indexOf('// <relax-kernel>');
    const end = source.indexOf('// </relax-kernel>');
    assert.ok(start >= 0 && end > start, 'kernel markers present');
    return source.slice(start, end).replace(/\s+/g, ' ').trim();
  };
  it('the relaxation kernel is identical in thermalWorker.js and thermalSolver.mjs', () => {
    const page = fs.readFileSync(path.join(root, 'src', 'ductbank-route', 'thermalSolver.mjs'), 'utf8');
    assert.equal(kernel(page), kernel(workerSource));
  });

  it('a bank with other heat sources solves the same in both', () => {
    const conduits = [
      { conduit_id: 'A', conduit_type: 'PVC Sch 40', trade_size: '4', x: 0, y: 0 },
      { conduit_id: 'B', conduit_type: 'RMC', trade_size: '2', x: 9, y: 5 }
    ];
    const cables = [{ ...cableFor('A', 500), heat_loss_w_per_m: 40 }, { ...cableFor('B', 200), heat_loss_w_per_m: 12 }];
    const heatSourceData = [
      { shape: 'Circle', width: 6, height: 6, temperature: 150, x: 30, y: 2 },
      { shape: 'Square', width: 8, height: 4, temperature: 130, x: -6, y: 10 },
      { shape: 'Square', width: '', height: 4, temperature: 130, x: 0, y: 0 }
    ];
    const params = {
      ductbankDepth: 36, soilResistivity: 90, moistureContent: 10, earthTemp: 20, airTemp: 30, concreteEncasement: true,
      ductGapByConduit: { A: 0.4 }, ductThermRes: 0.02, gridSize: 20, heatSourceData
    };
    const width = 560;
    const height = 480;
    const worker = solve(conduits, cables, params, width, height, 20, 0.02, null, heatSourceData);
    const page = solveDuctbankTemperatures({ conduits, cables, params, width, height, heatLoss: () => assert.fail('the given loss is used') });
    assert.deepEqual(page.conduitTemps, worker.conduitTemps);
    assert.deepEqual(page.grid, worker.grid);
    assert.equal(ductWallResistance(conduits[1], params), getRduct(conduits[1], params));
  });
});
