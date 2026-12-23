// The Ductbank page's ratings against the NEC table for three-conductor cables in a duct bank, 500 kcmil copper, 90 C,
// 20 C earth, RHO 90, 100 % load factor: 430 A with one duct in use, 355 A with three and 290 A with six. AmpCalc's own
// figures beside them: 424.4, 350.6 and 287.2 A. https://www.calcware.com/wp-content/uploads/2019/01/nec-79.pdf
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createDuctbankAmpacityModel } from '../src/ductbank-route/ampacityModel.js';
import { ratingsWithAllLoads, solveFiniteAmpacities } from '../src/ductbank-route/finiteAmpacity.mjs';
import { conduitEquivalentDiameterMeters, resolveCableTemperatureRating } from '../src/ductbank-route/thermalPrimitives.js';

const read = path => fs.readFileSync(new URL(path, import.meta.url), 'utf8');
const properties = JSON.parse(read('../data/conductor_properties.json'));
const { solve } = new Function('self', `${read('../thermalWorker.js')}\n;return { solve };`)({});
const params = { ductbankDepth: 30, soilResistivity: 90, earthTemp: 20, airTemp: 20, moistureContent: 0, concreteEncasement: false };

const ducts = (columns, rows, trade = '5') => Array.from({ length: columns * rows }, (_, index) => ({
  conduit_id: `C${index}`, conduit_type: 'PVC Sch 40', trade_size: trade, x: (index % columns) * 7.5, y: Math.floor(index / columns) * 7.5
}));
const cable = (conduit_id, est_load, extra = {}) => ({
  tag: conduit_id, conduit_id, conductor_size: '500 kcmil', conductor_material: 'Copper', insulation_type: 'XLPE',
  insulation_rating: '90', voltage_rating: '600V', conductors: 3, est_load, ...extra
});

/** The two ratings of every cable, worked out as the page does. */
async function rate(conduits, cables, extra = {}) {
  const used = { ...params, ...extra };
  const model = createDuctbankAmpacityModel({
    getConductorProperties: () => properties, findConduit: id => conduits.find(item => item.conduit_id === id) || {}, getConductorRating: () => 90,
    normalizeConduitId: value => String(value).toUpperCase(), ductResistanceTable: { PVC: { 4: 0.08, 5: 0.078 } }, getCableTemperatureRating: resolveCableTemperatureRating
  });
  const ductGapByConduit = Object.fromEntries(conduits.map(item => [item.conduit_id, model.ductAirGapResistance(item, cables.filter(one => one.conduit_id === item.conduit_id))]));
  const inches = conduitEquivalentDiameterMeters(conduits[0]) / 0.0254;
  const across = key => Math.max(360, (Math.max(...conduits.map(item => item[key])) + inches) * 40 + 40);
  const run = list => solve(conduits, list.map(item => ({ heat_loss_w_per_m: model.cableHeatLoss(item), ...item })), { ...used, ductGapByConduit }, across('x'), across('y'), 20, 0, null, []);
  const present = run(cables);
  const others = await solveFiniteAmpacities({ cables, present, solve: run, heatLoss: model.cableHeatLoss, selfResistance: model.cableSelfThermalResistance, rating: resolveCableTemperatureRating });
  const finite = ratingsWithAllLoads({
    cables, present, others, unloaded: run(cables.map(item => ({ ...item, heat_loss_w_per_m: 0 }))), load: item => item.est_load,
    conductorTemperature: item => model.cableConductorTemperature(item, present.conduitTemps[item.conduit_id], item.est_load), rating: resolveCableTemperatureRating
  });
  return { finite, quick: cables.map(item => model.ampacityDetails(item, { ...used, bank: { conduits, cables } }).ampacity) };
}
const near = (value, expected, percent, what) => assert.ok(Math.abs(value / expected - 1) * 100 < percent, `${what}: ${value.toFixed(1)} A for ${expected} A`);

describe('Ductbank ratings with the heat of the whole bank', () => {
  for (const [columns, rows, published] of [[1, 1, 430], [3, 1, 355], [2, 3, 290]]) {
    it(`rates ${columns * rows} loaded ducts of 500 kcmil within 5 % of the ${published} A of the NEC table`, async () => {
      const bank = ducts(columns, rows);
      const { finite, quick } = await rate(bank, bank.map(item => cable(item.conduit_id, 200)));
      near(Math.min(...finite), published, 5, 'solver');
      near(Math.min(...quick), published, 5, 'quick estimate');
    });
  }

  it('rates the three phases of a circuit in one duct the same at any entered load', async () => {
    const phases = load => ['A', 'B', 'C'].map(tag => cable('C0', load, { tag, conductors: 1 }));
    const light = await rate(ducts(1, 1, '4'), phases(100), { ductbankDepth: 36 });
    const heavy = await rate(ducts(1, 1, '4'), phases(400), { ductbankDepth: 36 });
    [light, heavy].forEach(({ finite, quick }) => { near(finite[0], 430, 2.5, 'solver'); near(quick[0], 430, 4, 'quick estimate'); });
    near(light.finite[0], heavy.finite[0], 0.1, 'solver');
  });

  it('does not change a measured resistivity by the moisture field', async () => {
    const bank = ducts(1, 1);
    const [dry, wet] = await Promise.all([0, 40].map(moistureContent => rate(bank, [cable('C0', 200)], { moistureContent })));
    assert.equal(dry.finite[0], wet.finite[0]);
  });

  it('gives no quick rating where no cable has a load, and rates an idle cable beside the others', async () => {
    const bank = ducts(3, 1);
    const none = await rate(bank, bank.map(item => cable(item.conduit_id, 0)));
    assert.ok(none.quick.every(Number.isNaN) && none.finite.every(Number.isNaN));
    const { quick, finite } = await rate(bank, bank.map((item, index) => cable(item.conduit_id, index ? 300 : 0)));
    assert.ok(quick[0] > 300 && quick[0] < 430, `${quick[0]}`);
    assert.ok(finite[0] > 300 && finite[0] < 430, `${finite[0]}`);
  });
});
