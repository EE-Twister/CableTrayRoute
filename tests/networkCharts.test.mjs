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

import { equalAreaCriterion, initialRotorAngle, simulateSwingEquation } from '../analysis/transientStability.mjs';
import { runReliability } from '../analysis/reliability.js';
import { transferLimits } from '../analysis/transferLimits.mjs';
import { drawPowerAngle, drawTransferPath, swingAngles } from '../src/network-studies/powerAngle.mjs';
import { drawFleet } from '../src/network-studies/dispatchView.mjs';
import { causeBars, chainNetwork, drawChain, hoursText } from '../src/network-studies/reliabilityView.mjs';
import { angleChart, savedSwing } from '../src/network-studies/swingChart.mjs';
import { readSketchField, sketchNode } from '../src/components/inputSketch.mjs';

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
  // Five days of quarter hours: a cell for each hour, with the worst of its four rows.
  const quarters = Array.from({ length: 480 }, (_, i) => ({ hour: i / 4, loadScale: 1, genScale: 1, converged: true, totalLoadKw: 100, minVm: i === 57 ? 0.94 : 0.98, maxVm: 1 }));
  const fine = voltageMap({ timeSeries: quarters });
  assert.deepEqual([fine.cells.size, fine.counts.fail, fine.counts.pass], [120, 1, 119]);
  assert.equal(fine.cells.get('14|0'), 'fail');
  const quarterDay = seriesCharts({ timeSeries: quarters.slice(0, 96) });
  assert.equal(quarterDay.load.x.digits, 2, 'the times in the table under the chart keep their quarters');
  Object.values(quarterDay).forEach(chart => clean(chart, chart.title));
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

const swing = { H: 5, f: 60, Pm: 0.8, Pmax_pre: 2.1, Pmax_fault: 0.6, Pmax_post: 1.75, t_clear: 0.1, t_end: 2 };
const values = given => Object.fromEntries(Object.entries(given).map(([key, value]) => [key, readSketchField(key, { label: key, unit: 'pu', value })]));

it('draws power against angle from the same swing as the study', () => {
  const angles = swingAngles(swing);
  const { deltaMax_deg, stable } = simulateSwingEquation({ ...swing, delta0: initialRotorAngle(0.8, 2.1), t_fault: 0 });
  assert.equal(angles.stable, stable);
  assert.ok(Math.abs(angles.turns * 180 / Math.PI - deltaMax_deg) < 0.2, 'equal areas turn it back where the simulation does');
  assert.ok(Math.abs(angles.limit * 180 / Math.PI - equalAreaCriterion(swing).deltaMax_deg) < 0.01);
  assert.equal(swingAngles({ ...swing, t_clear: 0.6 }).stable, false);
  assert.equal(swingAngles({ ...swing, Pmax_post: 0.5 }).limit, null);
  assert.equal(swingAngles({ ...swing, Pm: 3 }), null);
  const named = more => { const all = { ...swing, ...more }; return values({ pre: all.Pmax_pre, fault: all.Pmax_fault, post: all.Pmax_post, power: all.Pm, clear: all.t_clear, inertia: all.H, frequency: all.f }); };
  const inputs = [{}, { t_clear: 0.4 }, { t_clear: 1.5 }, { Pmax_post: 0.5 }, { Pmax_fault: 0 }, { Pmax_pre: 123456.78, Pmax_post: 98765.43 }, { Pmax_pre: '', Pmax_fault: '', Pmax_post: '', Pm: '', t_clear: '', H: '' }];
  for (const more of inputs) for (const width of WIDTHS) assert.deepEqual(findLayoutProblems(sketchNode({ title: 'Power against rotor angle', draw: drawPowerAngle, width }, named(more))), [], `${JSON.stringify(more)} at ${width} px`);
});

it('works the transfer limits out from the reactances', () => {
  // 0.30 + 0.15 = 0.45 in series, then 0.5 beside 0.93: 0.465 / 1.43 = 0.32517. X = 0.77517 before and 0.95 after.
  const network = { ePrime: 1.1626, gridVoltage: 0.90081, xGenerator: 0.3, xTransformer: 0.15, xLine1: 0.5, xLine2: 0.93, faultPlace: 0 };
  const limits = transferLimits(network);
  assert.ok(Math.abs(limits.pre - 1.04728 / 0.775175) < 1e-4);
  assert.equal(limits.fault, 0, 'a fault at the bus lets nothing through');
  assert.ok(Math.abs(limits.post - 1.04728 / 0.95) < 1e-4);
  // Half way along line 2: X = 0.45 + 0.5 + 0.45 x 0.5 / 0.465 = 1.43387.
  assert.ok(Math.abs(transferLimits({ ...network, faultPlace: 0.5 }).reactances.fault - 1.433871) < 1e-5);
  assert.deepEqual([transferLimits({ ...network, reclosed: true }).post, transferLimits({ ...network, xLine2: null }).post], [limits.pre, 0]);
  const sketches = [{ xGenerator: 0.3, xTransformer: 0.15, xLine1: 0.5, xLine2: 0.93, faultPlace: 0.5, ePrime: 1.05, gridVoltage: 1 }, { xGenerator: '', xTransformer: '', xLine1: '', xLine2: '', faultPlace: '', ePrime: '', gridVoltage: '' }, { xGenerator: 123.456, xTransformer: 123.456, xLine1: 123.456, xLine2: 123.456, faultPlace: 1, ePrime: 1.23456, gridVoltage: 1.23456 }];
  for (const given of sketches) for (const width of WIDTHS) assert.deepEqual(findLayoutProblems(sketchNode({ title: 'From the generator to the grid', draw: drawTransferPath, width }, values(given))), [], `${JSON.stringify(given)} at ${width} px`);
});

it('draws the swing again from a result that storage turned into an object', () => {
  const simulation = simulateSwingEquation({ ...swing, delta0: initialRotorAngle(0.8, 2.1), t_fault: 0 });
  const equalArea = equalAreaCriterion(swing);
  const kept = JSON.parse(JSON.stringify({ inputs: swing, equalArea, simulation: savedSwing(simulation) }));
  const old = JSON.parse(JSON.stringify({ inputs: swing, equalArea, simulation }));
  const bare = { inputs: swing, equalArea, simulation: { stable: true } };
  for (const result of [kept, old, bare]) {
    const chart = angleChart(result);
    assert.equal(chart.limits[0].value, equalArea.deltaMax_deg, 'the line is at the limit that was used');
    assert.ok(Math.max(...chart.series[0].points.map(point => point[1])) > 40);
    clean(chart, 'the swing');
  }
  const lost = { ...swing, t_clear: 0.8 };
  const away = angleChart({ inputs: lost, equalArea: equalAreaCriterion(lost), simulation: savedSwing(simulateSwingEquation({ ...lost, delta0: initialRotorAngle(0.8, 2.1), t_fault: 0 })) });
  assert.ok(Math.max(...away.series[0].points.map(point => point[1])) < 230, 'it stops once it is out of step');
  clean(away, 'out of step');
});

it('draws a typed supply and works it out as series and parallel', () => {
  const item = (name, mtbf, mttr, beside = false) => ({ name, mtbf, mttr, beside });
  const load = { name: 'Pump house', kw: 120 };
  const rows = [item('Utility', 4000, 4), item('Transformer 1', 500000, 200), item('Transformer 2', 500000, 200, true), item('Switchboard', 300000, 24)];
  const { components, loads } = chainNetwork(rows, load);
  const result = runReliability(components, { loads });
  // In line: 4/4004 + 24/300024. Beside each other: (200/500200) squared. Together 0.0010791, and 9.453 h of 8,760.
  const exact = 8760 * (1 - (4000 / 4004) * (300000 / 300024) * (1 - (200 / 500200) ** 2));
  assert.ok(Math.abs(result.serviceInterruptionHours - exact) < 0.01, `${result.serviceInterruptionHours} against ${exact}`);
  assert.equal(result.componentStats['typed-load-end'], undefined, 'the end of the chain never fails');
  assert.match(causeBars(result), /Transformer 1 and Transformer 2/);
  assert.ok(!/typed-/.test(causeBars(result)));
  assert.deepEqual([hoursText(0.000123), hoursText(8.7512), hoursText(1234.5)], ['0.00012 h a year', '8.75 h a year', '1,235 h a year']);
  // A cycle is the time to failure and the repair: 8760 x 200 / (900 + 200) = 1,593 h. Without the repair in it 1,947 h, which no bar shows.
  const drawnWords = node => (typeof node === 'string' ? node : Array.isArray(node) ? node.map(drawnWords).join(' ') : node ? drawnWords(node.children || []) : '');
  assert.match(drawnWords(drawChain([item('Old transformer', 900, 200)], load, { width: 500 })), /down 1,593 h a year/);
  const many = [item('A very long name for the incoming utility supply', '', ''), ...Array.from({ length: 4 }, (_, index) => item(`Transformer with a long name ${index}`, 1, 99999, index > 0))];
  for (const chain of [rows, [item('', '', '')], many]) for (const width of WIDTHS) assert.deepEqual(findLayoutProblems(drawChain(chain, load, { width })), [], `${chain.length} items at ${width} px`);
});

it('draws the demand against the generators, also when they can\'t meet it', () => {
  const units = [{ name: 'Gas engine 1', pmin: 0.5, pmax: 2, output: 1.8 }, { name: 'Diesel 2', pmin: 0, pmax: 1.5, output: 0.7 }];
  const plain = units.map(({ output, ...unit }) => unit);
  const told = example => JSON.stringify(drawFleet({ units: plain, required: 2.5, example }, { width: 500 }));
  assert.match(told(true), /Example, all together/, 'the numbers of the textbook are not taken for the project');
  assert.doesNotMatch(told(false), /Example/);
  const long = Array.from({ length: 5 }, (_, index) => ({ name: `Combined heat and power unit number ${index}`, pmin: 1234.567, pmax: 98765.432, output: 5000 }));
  const fleets = [{ units, required: 2.5 }, { units: plain, required: 9 }, { units: plain, required: 0.1 }, { units: plain, required: null }, { units: [], required: 5 }, { units: long, required: 25000 }, { units: [{ name: '', pmin: 0, pmax: null }], required: 0 }];
  for (const fleet of fleets) for (const width of WIDTHS) assert.deepEqual(findLayoutProblems(drawFleet(fleet, { width })), [], `${JSON.stringify(fleet).slice(0, 80)} at ${width} px`);
});
