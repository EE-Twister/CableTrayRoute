/**
 * Under an hour the energy screen gives no battery size.
 * C&D UPS12-350MR, 12 V, 93.2 Ah at 20 h, watts per cell to 1.67 V at 25 °C:
 * https://mitsubishicritical.com/wp-content/uploads/2025/02/cd-12_1029_0915-brochure.pdf
 * 100 kW for t needs 100,000 / W cells of 2 V x 93.2 Ah, times 1.25 for aging and 1.10 margin.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildAnswer } from '../analysis/answerModel.mjs';
import { describeBatterySizing } from '../analysis/answers/batteryAnswer.mjs';
import { designCapacityKwh, energyScreenCovers, runBatterySizingAnalysis, runtimeCurve } from '../analysis/batterySizing.mjs';
import { buildBessHazardProjectInputs } from '../analysis/projectIntegration.mjs';
import { createProjectValues } from '../analysis/projectValues.mjs';
import { getStudyKeyResults } from '../analysis/studyKeyResults.mjs';
import { batteryBuildUp, batteryRuntimeChart } from '../src/sizing/batteryCharts.mjs';

const MAKER = { 5: 619, 10: 440, 15: 350, 30: 216, 60: 123 };
const fromMaker = minutes => 100000 / MAKER[minutes] * 2 * 93.2 / 1000 * 1.25 * 1.1;
const run = more => runBatterySizingAnalysis({ averageLoadKw: 100, peakLoadKw: 100, runtimeHours: 1, chemistry: 'lead-acid-agm', ambientTempC: 25, designMarginPct: 10, upsPowerFactor: 0.9, ...more });

describe('battery energy screen under an hour', () => {
  it('stops where the published block needs clearly more than the screen gives', () => {
    for (const [minutes, low] of [[5, 0.59], [10, 0.42], [15, 0.31], [30, 0.15], [60, 0.03]]) {
      const screen = designCapacityKwh(100 * minutes / 60, 'lead-acid-agm', 25, 10).kwhFinal;
      assert.ok(Math.abs(1 - screen / fromMaker(minutes) - low) < 0.01, `${minutes} min: ${screen} against ${fromMaker(minutes)} kWh`);
      assert.equal(run({ runtimeHours: minutes / 60 }).selectedBankKwh, minutes === 60 ? 250 : null);
    }
  });

  it('gives no size, no energy and no runtime for any chemistry, and still sizes the UPS', () => {
    for (const chemistry of ['lead-acid-flooded', 'lead-acid-agm', 'lithium-ion', 'nickel-cadmium']) {
      const result = run({ runtimeHours: 0.25, chemistry });
      assert.deepEqual([result.selectedBankKwh, result.kwhFinal, result.runtimeCurvePoints, result.exceedsStandard], [null, null, [], false]);
      assert.deepEqual([result.calculationStatus, result.kwhNet, result.standardKva], ['incomplete', 25, 120]);
      const answer = buildAnswer(describeBatterySizing(result));
      assert.deepEqual([answer.label, answer.status], ['Incomplete', 'na']);
      assert.match(answer.headline, /A discharge of 15 min needs the maker’s discharge table/);
      assert.match(answer.meaning, /a 120 kVA UPS is enough/);
      assert.equal(batteryBuildUp(result), null);
    }
  });

  it('judges several periods on their highest power', () => {
    // 100 kW for 15 min and 10 kW for 90 min is 40 kWh: 24 minutes at 100 kW.
    const short = run({ loadProfilePeriods: [{ powerKw: 100, durationHours: 0.25 }, { powerKw: 10, durationHours: 1.5 }] });
    assert.deepEqual([short.dischargeHours, short.selectedBankKwh], [0.4, null]);
    const long = run({ loadProfilePeriods: [{ powerKw: 100, durationHours: 0.5 }, { powerKw: 60, durationHours: 2 }] });
    assert.deepEqual([long.dischargeHours, energyScreenCovers(long)], [1.7, true]);
  });

  it('says Incomplete for a result saved before the limit', () => {
    const { dischargeHours, ...old } = { ...run({}), runtimeHours: 0.25, selectedBankKwh: 60, kwhFinal: 50.55 };
    assert.equal(buildAnswer(describeBatterySizing(old)).label, 'Incomplete');
    // Nor do the lists of key results, the BESS page and the pages that ask for the bank show its 60 kWh.
    assert.deepEqual(getStudyKeyResults('batterySizing', old).map(item => item.label), ['UPS size', 'Runtime']);
    assert.equal(getStudyKeyResults('batterySizing', run({}))[0].value, 250);
    assert.equal(buildBessHazardProjectInputs({ studies: { batterySizing: { ...old, rackLayoutSummary: { installedKwh: 64 } } }, allowUnassessedStudies: true }).inputs.ratedKwh, null);
    assert.equal(createProjectValues({ studies: { batterySizing: old }, allowUnassessedStudies: true }).battery().bankKwh.value, null);
  });

  it('leaves out loads that would empty the bank in under an hour', () => {
    // 250 kWh x 0.8 x 0.85 / 1.25 = 136 kWh: 1.36 h at 100 kW, 1.088 h at 125 kW, and 0.97 h at 140 kW.
    assert.deepEqual(runtimeCurve(250, 100, 'lead-acid-agm', 25).map(point => point.runtimeHours), [5.44, 2.72, 1.813, 1.36, 1.088]);
    assert.equal(runtimeCurve(200, 100, 'lead-acid-agm', 25).at(-1).runtimeHours, null);
    const points = batteryRuntimeChart(run({})).series[0].points;
    assert.deepEqual(points.at(-1), [125, 1.088]);
  });
});
