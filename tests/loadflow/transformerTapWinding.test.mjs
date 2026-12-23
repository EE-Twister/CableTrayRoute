// The tap review read a range in secondary volts as Load Flow's ratio, which sits on the high-voltage winding, so it
// advised a lower secondary tap to raise a low bus. More turns on the loaded side raise its voltage:
// https://www.site.uottawa.ca/~rhabash/ELG4125Lab2_solution (13.8/345 kV, 345 kV tap 1.0 / 1.1 / 0.9 gives 341.07 / 375.18 / 306.97 kV).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runLoadFlow } from '../../analysis/loadFlow.js';
import { buildLoadFlowModel } from '../../analysis/loadFlowModel.js';
import { applyTapRatioToOneLine, evaluateTransformerTapOptimization } from '../../analysis/transformerTapOptimization.mjs';
import { tapReviewDetails, tapReviewRecommendation } from '../../src/one-line/transformerTapReviewModel.mjs';
import { placeBus, placeTransformer, placeUtility } from '../helpers/oneLinePlacementFixture.mjs';

const solve = (oneLine, options) => runLoadFlow(buildLoadFlowModel(oneLine, { cables: [] }), options);
const load = { id: 'L', type: 'static_load', load: { kw: 1900, kvar: 1500 }, connections: [] };
const drawing = (primaryKV, secondaryKV, ltc) => ({
  activeSheet: 0,
  sheets: [{ name: 'S', components: [
    placeUtility('U', primaryKV, 500, ['A']), placeBus('A', primaryKV, ['T']),
    placeTransformer('T', { kva: 2500, z: 6, xr: 10, primaryKV, secondaryKV }, 'B', {
      volts_primary: primaryKV * 1000, volts_secondary: secondaryKV * 1000, ltc: { enabled: true, step_percent: 0.625, setpoint_pu: 1, controlled_bus_id: 'B', ...ltc }
    }),
    placeBus('B', secondaryKV, ['L']), load
  ] }]
});
const loadBusVoltage = result => result.buses.find(bus => bus.id === 'B').Vm;

async function review(oneLine) {
  const result = await evaluateTransformerTapOptimization(oneLine, { baseMVA: 2.5, runStudy: async (snapshot, options) => solve(snapshot, options) });
  const [record] = result.transformers;
  const recommended = record.cases?.find(item => item.tapRatio === record.recommendedTapRatio);
  return { record, recommended };
}

describe('transformer tap review through the real load flow', () => {
  for (const [name, primaryKV, secondaryKV, ltc, side, raises] of [
    ['the library range, 460 to 500 V', 13.8, 0.48, { min_tap_volts: 460, max_tap_volts: 500 }, 'secondary', volts => volts > 480],
    ['a raise-only range, 480 to 528 V', 13.8, 0.48, { min_tap_volts: 480, max_tap_volts: 528 }, 'secondary', volts => volts > 480],
    ['primary taps, 13,110 to 14,490 V', 13.8, 0.48, { min_tap_volts: 13110, max_tap_volts: 14490, step_percent: 2.5 }, 'primary', volts => volts < 13800],
    ['a step-up unit with secondary taps', 0.48, 13.8, { min_tap_volts: 13110, max_tap_volts: 14490, step_percent: 2.5 }, 'secondary', volts => volts > 13800],
    ['a step-up unit with primary taps', 0.48, 13.8, { min_tap_volts: 456, max_tap_volts: 504, step_percent: 2.5 }, 'primary', volts => volts < 480],
    ['a 1:1 unit whose tapped winding is named', 13.8, 13.8, { tap_winding: 'secondary', min_tap_volts: 13110, max_tap_volts: 14490, step_percent: 2.5 }, 'secondary', volts => volts > 13800],
  ]) {
    it(`raises a low bus with ${name}`, async () => {
      const oneLine = drawing(primaryKV, secondaryKV, ltc);
      const { record, recommended } = await review(oneLine);
      assert.equal(record.tapWinding, side);
      assert.ok(recommended && !recommended.isCurrent, JSON.stringify(record));
      assert.ok(raises(recommended.tapVolts), `${recommended.tapVolts} V`);
      // The advice, set on the drawing and run through Load Flow, gives the voltage it promises.
      const before = loadBusVoltage(solve(oneLine, { baseMVA: 2.5 }));
      const after = loadBusVoltage(solve(applyTapRatioToOneLine(oneLine, 'T', record.recommendedTapRatio), { baseMVA: 2.5 }));
      assert.ok(Math.abs(after - recommended.targetVoltagePu) < 1e-6, `${after} for ${recommended.targetVoltagePu}`);
      assert.ok(before < 0.965 && after > before && Math.abs(after - 1) < 0.013, `${before} to ${after}`);
    });
  }

  it('finds nothing better when the taps can only lower the secondary', async () => {
    const { recommended } = await review(drawing(13.8, 0.48, { min_tap_volts: 432, max_tap_volts: 480 }));
    assert.equal(recommended.isCurrent, true);
  });

  it('gives a 462 V secondary tap the low voltage it really gives', async () => {
    // Rated volts 480: 462 / 480 = 0.9625 of the turns, so the 0.957 pu bus falls to about 0.957 x 0.9625 = 0.921 less a little for the larger current.
    const { record } = await review(drawing(13.8, 0.48, { min_tap_volts: 460, max_tap_volts: 500 }));
    const low = record.cases.find(item => item.tapVolts === 462);
    assert.ok(low.targetVoltagePu > 0.91 && low.targetVoltagePu < 0.921, `${low.targetVoltagePu}`);
  });

  it('names the winding and the volts of its advice', async () => {
    const { record } = await review(drawing(13.8, 0.48, { min_tap_volts: 480, max_tap_volts: 528 }));
    assert.match(tapReviewDetails(record), /^Permitted range 480–528 V on the secondary winding · step 0\.625%/);
    assert.match(tapReviewRecommendation(record).text, /^Recommendation: tap 4\.375% \(501 V\) on the secondary winding\./);
  });

  it('does not guess the winding', async () => {
    const same = (await review(drawing(13.8, 13.8, { min_tap_volts: 13110, max_tap_volts: 14490 }))).record;
    assert.deepEqual([same.eligible, same.reason], [false, 'tap_winding_unknown']);
    const neither = (await review(drawing(13.8, 0.48, { min_tap_volts: 2300, max_tap_volts: 2500 }))).record;
    assert.deepEqual([neither.eligible, neither.reason], [false, 'tap_volts_match_no_winding']);
  });
});
