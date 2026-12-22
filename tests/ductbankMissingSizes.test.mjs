/**
 * Duct bank ratings of the sizes that were missing from the conductor table (300, 400 and 600 kcmil), of
 * sizes written other ways, and the finite-difference ampacity that replaced a search of up to 18 solves a cable.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import conductorProperties from '../data/conductor_properties.js';
import { createDuctbankAmpacityModel } from '../src/ductbank-route/ampacityModel.js';
import { solveFiniteAmpacities } from '../src/ductbank-route/finiteAmpacity.mjs';

const workerSource = fs.readFileSync(new URL('../thermalWorker.js', import.meta.url), 'utf8');
const { solve } = new Function('self', `${workerSource}\n;return { solve };`)({});

const conduits = [
  { conduit_id: 'C1', conduit_type: 'PVC Sch 40', trade_size: '4', x: 0, y: 0 },
  { conduit_id: 'C2', conduit_type: 'PVC Sch 40', trade_size: '4', x: 8, y: 0 },
];
const model = createDuctbankAmpacityModel({
  getConductorProperties: () => conductorProperties,
  findConduit: id => conduits.find(conduit => conduit.conduit_id === id) || {},
  getConductorRating: () => 90,
  normalizeConduitId: value => String(value || ''),
  ductResistanceTable: { PVC: { '4': 0.08 }, steel: {}, concrete: {} }
});
const params = { soilResistivity: 90, ductbankDepth: 36, earthTemp: 20, airTemp: 20, moistureContent: 0 };
const cable = (size, extra = {}) => ({ tag: size, conduit_id: 'C1', conductor_size: size, conductor_material: 'Copper', conductors: 3, insulation_rating: 90, voltage_rating: '600V', est_load: 300, ...extra });
const rate = (size, extra) => model.ampacityDetails(cable(size, extra), params).ampacity;

describe('duct bank rating of 300, 400 and 600 kcmil', () => {
  it('rises with every size, between its neighbours', () => {
    // 300 kcmil was rated 458 A, above 350 kcmil at 344 A, because its insulation and air gap were left out.
    const sizes = ['250 kcmil', '300 kcmil', '350 kcmil', '400 kcmil', '500 kcmil', '600 kcmil', '750 kcmil', '1000 kcmil'];
    const amps = sizes.map(size => rate(size));
    amps.slice(1).forEach((value, index) => assert.ok(value > amps[index], `${sizes[index + 1]} ${value} is not above ${amps[index]}`));
    // Between 250 and 350 kcmil the rating follows the area closely: within 1 % of the average of the two.
    assert.ok(Math.abs(amps[1] / ((amps[0] + amps[2]) / 2) - 1) < 0.01, `${amps}`);
  });

  it('gives a size without a table row a full rating too', () => {
    assert.ok(rate('700 kcmil') > rate('600 kcmil') && rate('700 kcmil') < rate('750 kcmil'));
    assert.ok(model.cableSelfThermalResistance(cable('700 kcmil')) > 0);
    assert.ok(model.ductAirGapResistance(conduits[0], [cable('700 kcmil')]) > 0.1);
  });

  it('reads "3-#4/0 CU" and refuses what it cannot read', () => {
    assert.equal(rate('3-#4/0 CU', { conductors: '', conductor_material: '' }), rate('4/0 AWG'));
    const metric = model.ampacityDetails(cable('95 mm²'), params).ampacity;
    // 95 mm² is 187.5 kcmil, between 3/0 (167.8) and 4/0 (211.6). It was read as no size at all.
    assert.ok(metric > rate('3/0 AWG') && metric < rate('4/0 AWG'), `${metric}`);
    const unknown = model.ampacityDetails(cable('10 mm'), params);
    assert.ok(Number.isNaN(unknown.ampacity));
    assert.match(unknown.problem, /isn't a size/);
    assert.match(model.conductorProblem(cable('2.5 mm²', { conductor_material: 'Aluminum' })), /no aluminum resistance/);
  });
});

describe('finite-difference ampacity', () => {
  it('gives no rating when the solver did not use the heat it was sent', async () => {
    // A browser can still hold the earlier thermalWorker.js, which reads only the load: the probe then shows no
    // rise, and the rating came out as if the bank could not warm up: sqrt((90 - 40) / (1e-4 x 0.5)) = 1000 A.
    const [amps] = await solveFiniteAmpacities({
      cables: [cable('4/0 AWG')], present: { conduitTemps: { C1: 40 } }, solve: () => ({ conduitTemps: { C1: 40 } }),
      heatLoss: (_, current = 300) => 1e-4 * current ** 2, selfResistance: () => 0.5, rating: () => 90,
    });
    assert.ok(Number.isNaN(amps), `${amps}`);
    // So the page asks for the worker under its own version.
    const page = fs.readFileSync(new URL('../src/pages/ductbankroute.js', import.meta.url), 'utf8');
    assert.match(page, /'thermalWorker\.js\?v=2'/);
  });

  const R = Math.sqrt(12.554 / Math.PI);
  const width = (8 + 2 * R) * 40;
  let solves = 0;
  const run = cables => {
    solves += 1;
    const withHeat = cables.map(c => ({ heat_loss_w_per_m: model.cableHeatLoss(c), ...c }));
    return solve(conduits, withHeat, params, width, 2 * R * 40, 20, 0, null, []);
  };
  const cables = [cable('300 kcmil'), cable('#2 AWG', { est_load: 100 }), cable('500 kcmil', { conduit_id: 'C2', est_load: 0 }), cable('10 mm', { conduit_id: 'C2' })];

  it('matches a direct search on the solver, with one solve for each conduit', async () => {
    const present = run(cables);
    solves = 0;
    const progress = [];
    const amps = await solveFiniteAmpacities({
      cables, present, solve: run,
      heatLoss: model.cableHeatLoss, selfResistance: model.cableSelfThermalResistance, rating: () => 90,
      onProgress: (done, total) => progress.push(`${done}/${total}`)
    });
    assert.equal(solves, 2, 'two conduits, two solves');
    assert.deepEqual(progress, ['0/2', '1/2', '2/2']);
    assert.ok(Number.isNaN(amps[3]), 'a cable whose size cannot be read is not rated');
    // At the answer the solver itself must put the conductor at its 90 °C rating.
    amps.slice(0, 3).forEach((value, index) => {
      const at = cables.map((c, i) => (i === index ? { ...c, est_load: value } : c));
      const temperature = model.cableConductorTemperature(at[index], run(at).conduitTemps[at[index].conduit_id], value);
      assert.ok(Math.abs(temperature - 90) < 0.05, `${cables[index].tag}: ${value.toFixed(1)} A gives ${temperature.toFixed(2)} °C`);
    });
  });
});
