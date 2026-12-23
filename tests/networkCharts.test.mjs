/** Every drawing of the network studies keeps its texts apart, at each width and with small, usual and extreme values. */
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { chartNode } from '../src/components/chartKit.mjs';
import { findLayoutProblems } from '../src/components/svgLayoutCheck.mjs';
import { builtinAnnualProfile, builtinDailyProfile, compactQuasiDynamic, runQuasiDynamic } from '../analysis/quasiDynamic.mjs';
import { histogram, summarizeStats } from '../analysis/probabilisticLoadFlow.mjs';
import { exampleNetwork, typedNetworkModel } from '../analysis/typedNetwork.mjs';
import { distributionChart, distributionProblems, distributionWords, lossChart, lowestVoltageChart } from '../src/network-studies/chanceViews.mjs';
import { profileChart, profileWords, seriesCharts, stepVoltages, voltageMap, voltageMapNode } from '../src/network-studies/profileViews.mjs';

import { runVoltageStabilityStudy } from '../analysis/voltageStability.mjs';
import { networkPictureNode } from '../src/network-studies/networkPicture.mjs';
import { enteredPicture, loadCurve, reactiveCurve, reactiveRange } from '../src/network-studies/voltageStabilityView.mjs';

const WIDTHS = [280, 320, 500, 640];
export const clean = (model, name) => WIDTHS.forEach(width => assert.deepEqual(findLayoutProblems(chartNode(model, { width })), [], `${name} at ${width} px`));
const { model } = typedNetworkModel(exampleNetwork());

it('draws the profile for a day, a year, with generation, and for odd numbers', () => {
  clean(profileChart(builtinDailyProfile()), 'a day');
  clean(profileChart(builtinAnnualProfile()), 'a year');
  clean(profileChart(builtinDailyProfile().map(step => ({ ...step, genScale: step.hour / 24 }))), 'with generation');
  clean(profileChart([{ hour: 0, loadScale: 0, genScale: 1 }, { hour: 9999, loadScale: 123456, genScale: 1 }]), 'extreme');
  assert.equal(profileChart([]), null);
  assert.equal(profileWords([]), '');
});

it('draws load and voltage of a day and of a year, also from a result saved with every bus', () => {
  const day = runQuasiDynamic(model, builtinDailyProfile(), { baseMVA: 100, balanced: true });
  const small = compactQuasiDynamic(day);
  assert.ok(JSON.stringify(small.timeSeries).length < JSON.stringify(day.timeSeries).length / 2);
  assert.deepEqual(small.timeSeries.map(step => stepVoltages(step).min.toFixed(5)), day.timeSeries.map(step => stepVoltages(step).min.toFixed(5)));
  assert.deepEqual([small.busEnvelope, small.totalEnergyLossKwh, small.loadFactor], [day.busEnvelope, day.totalEnergyLossKwh, day.loadFactor], 'the results themselves are the same');
  Object.values(seriesCharts(small)).forEach(chart => clean(chart, chart.title));
  assert.deepEqual(seriesCharts(day).voltage.series[0].points.length, 24);
  assert.equal(voltageMap(small), null);
  // A year, half of its hours too low and one without a solution.
  const year = { timeSeries: builtinAnnualProfile().map(step => ({ ...step, converged: step.hour !== 5, totalLoadKw: 100 * step.loadScale, minVm: step.loadScale > 0.8 ? 0.94 : 0.98, maxVm: 1 })) };
  Object.values(seriesCharts(year)).forEach(chart => clean(chart, chart.title));
  const map = voltageMap(year);
  assert.equal(map.counts.fail + map.counts.pass + map.counts.na, 8760);
  assert.equal(map.counts.na, 1);
  WIDTHS.forEach(width => assert.deepEqual(findLayoutProblems(voltageMapNode(map, { width })), [], `the map at ${width} px`));
});

it('draws every kind of spread, and names the field that stops one', () => {
  const kinds = [{ type: 'normal', mean: 1, sd: 0.1 }, { type: 'normal', mean: 1, sd: 5 }, { type: 'uniform', min: 0.8, max: 1.2 }, { type: 'triangular', min: 0, mode: 1, max: 12 }, { type: 'beta', alpha: 2, beta: 5 }, { type: 'empirical', values: [1, 1, 1] }, { type: 'empirical', values: [0.8, 0.9, 120] }];
  kinds.forEach(kind => { clean(distributionChart(kind, 'load'), JSON.stringify(kind)); assert.match(distributionWords(kind, 'load'), /9 of 10 runs/); });
  assert.equal(distributionChart({ type: 'constant', value: 1 }, 'load'), null);
  assert.match(distributionWords({ type: 'constant', value: 1 }, 'load'), /100%/);
  assert.deepEqual(distributionProblems({ type: 'uniform', min: 1, max: 0 }).map(([field]) => field), ['max']);
  assert.deepEqual(distributionProblems({ type: 'beta', alpha: 0, beta: NaN }).map(([field]) => field), ['alpha', 'beta']);
  assert.deepEqual(distributionProblems({ type: 'empirical', values: [] }).map(([field]) => field), ['values']);
});

it('keeps the voltage limit on the axis wherever the runs are', () => {
  for (const middle of [0.99, 0.95, 0.7]) {
    const values = Array.from({ length: 200 }, (_, index) => middle + (index % 20) * 0.0005);
    const result = { minVoltageHistogram: histogram(values), minVoltageStats: summarizeStats(values), lossHistogram: histogram(values.map(value => value * 1000)), lossStats: summarizeStats(values.map(value => value * 1000)), belowLimitShare: values.filter(value => value < 0.95).length / 200 };
    const { chart } = lowestVoltageChart(result);
    clean(chart, `runs near ${middle}`);
    assert.ok(chart.x.min < 0.95 && chart.x.max > 0.95);
    clean(lossChart(result), 'loss');
  }
  assert.match(lowestVoltageChart({ minVoltageHistogram: [{ x0: 0.9, x1: 0.94, count: 3 }, { x0: 0.94, x1: 0.98, count: 1 }], minVoltageStats: { min: 0.9, max: 0.98 } }).words, /At least 75/);
});

it('draws the load and reactive power curves with today and both limits', () => {
  const buses = (scale, names = ['B1', 'B2', 'B3']) => [
    { id: names[0], type: 'slack', baseKV: 13.8, Pd: 0, Qd: 0, connections: [{ target: names[1], r: 0.3, x: 1 }] },
    { id: names[1], type: 'PQ', baseKV: 13.8, Pd: 2000 * scale, Qd: 800 * scale, connections: [{ target: names[2], r: 0.4, x: 1.2 }] },
    { id: names[2], type: 'PQ', baseKV: 13.8, Pd: 1500 * scale, Qd: 600 * scale, connections: [] },
  ];
  assert.deepEqual([145.4, 3500, 0].map(kw => reactiveRange(kw).max), [200, 5000, 100]);
  for (const [scale, names] of [[1], [0.01], [4, ['Utility service of the north substation', 'Switchgear lineup number 1 main bus', 'Chiller plant distribution panel']]]) {
    const range = reactiveRange(3500 * scale);
    const inputs = { buses: buses(scale, names), qMinMvar: range.min / 1000, qMaxMvar: range.max / 1000, qStepMvar: range.step / 1000 };
    const result = runVoltageStabilityStudy(inputs);
    const [load, reactive] = [loadCurve(result), reactiveCurve(result)];
    clean(load, `load curve at ${scale}`);
    clean(reactive, `reactive curve at ${scale}`);
    assert.deepEqual(load.limits.map(limit => limit.value.toFixed(2)).slice(1), ['0.90', '0.95']);
    WIDTHS.forEach(width => assert.deepEqual(findLayoutProblems(networkPictureNode(enteredPicture(inputs.buses), { width })), []));
  }
  // At four times the load B3 gets too low, and the room ends there and not where the steps end.
  const tight = runVoltageStabilityStudy({ buses: buses(4) });
  assert.ok(tight.summary.voltageLimitedMarginMW > 0);
  const band = loadCurve(tight).bands[0];
  assert.ok(Math.abs(band.to - band.from - tight.summary.voltageLimitedMarginMW) < 1e-9);
});
