/** The ABB Tmax XT breakers trip on the band of ABB's charts, at any setting that their trip units have. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { scaleCurve } from '../../analysis/tccUtils.js';
import { evaluateOperatingTime, generateFaultCurrents } from '../../analysis/tccAutoCoord.mjs';
import { tripSettings } from '../../analysis/tripUnitCurve.mjs';
import { describeCurveSource } from '../../analysis/tcc/curveSourceModel.mjs';
import { describeSettingFields } from '../../analysis/tcc/settingFieldModel.mjs';
import { chartOfOrderNumber, withAbbTmaxXtCurves } from '../../scripts/importAbbTmaxXtTripCurves.mjs';

const read = name => JSON.parse(fs.readFileSync(new URL(`../../data/${name}.json`, import.meta.url), 'utf8'));
const [devices, readings] = [read('protectiveDevices'), read('abbTmaxXtTripCurves')];
const byId = id => devices.find(item => item.id === id);
const longest = (scaled, current) => evaluateOperatingTime(scaled.maxCurve, current, { boundary: 'upper' });
const shortest = (scaled, current) => evaluateOperatingTime(scaled.minCurve, current);
const near = (actual, expected, share, label) => assert.ok(Math.abs(actual / expected - 1) < share, `${label}: ${actual}, not ${expected}`);
const isRising = curve => curve.slice(1).every((point, i) => point.current >= curve[i].current && point.time <= curve[i].time * (1 + 1e-9));

assert.deepEqual(withAbbTmaxXtCurves(devices, readings), devices, 'run scripts/importAbbTmaxXtTripCurves.mjs again');

const modelled = devices.filter(device => device.tripModel?.shortTime && device.manufacturer === 'ABB');
assert.equal(modelled.length, 30);
for (const device of modelled) {
  const { id, settings, settingOptions, tripModel } = device;
  const source = describeCurveSource(device);
  assert.match(source.reference, /^ABB 9AKK108468A0\d{3}, Tmax XT[4-7] Ekip .+April 2023/, id);
  assert.match(source.links[0].url, /^https:\/\/library\.e\.abb\.com\/public\/.+\.pdf$/);
  const end = last => Object.fromEntries(Object.entries(settingOptions).map(([field, options]) => [field, Array.isArray(options) ? options.at(last ? -1 : 0).value ?? options.at(last ? -1 : 0) : options[last ? 'max' : 'min']]));
  for (const asked of [{}, end(false), end(true)]) {
    const scaled = scaleCurve(device, asked);
    assert.ok(isRising(scaled.minCurve) && isRising(scaled.maxCurve), `${id} runs down and to the right`);
    assert.equal(longest(scaled, scaled.settings.pickup * 1.04).status, 'no-trip', `${id} carries its setting`);
    for (const current of generateFaultCurrents(scaled.settings.pickup * 1.31, tripModel.endA, 60)) {
      assert.ok(shortest(scaled, current).time <= longest(scaled, current).time * 1.0001, `${id} at ${current} A`);
    }
  }
  assert.ok(Math.max(...device.interruptingRatings.filter(row => row.voltageVac === 480).map(row => row.currentKA)) * 1000 <= tripModel.endA);
  assert.deepEqual(tripSettings(device), settings, `${id} starts at settings that it has`);
}

/**
 * Points on the lines of ABB's charts, read from the PDFs in multiples of In, for the dials that the chart is labelled
 * with: [In, dials in multiples of In, points on the left edge, points on the right edge]. The lines of the XT5 and XT6
 * Ekip Dip charts are moved back by the 2.15% that they are drawn to the right of the grid.
 * The first point of an edge is the corner at the pickup, and is checked 1% further along the I2t line.
 */
const SHIFT = 1.0215;
const DRAWN = {
  abb_tmax_xt4_100_ekip_dip: [100, 1, [[[1, 60, 10, 0.4, 10], [[1.047, 391.7], [8.4, 6.12]], [[1.301, 383.1], [10.9, 5.463]]], [[0.74, 36, 3.5, 0.4, 5.59], [[0.7788, 235], [3.13, 14.48], [3.2, 0.3003]], [[0.9623, 229.9], [3.8, 14.74], [6.4, 0.505], [6.6, 0.05989]]]]],
  abb_tmax_xt5_400_ekip_dip: [400, SHIFT, [[[0.74, 36, 3.5, 0.4, 6.5], [[0.7912, 235], [3.2, 14.45], [3.3, 0.3003]], [[0.9829, 229.9], [3.9, 14.61], [7.5, 0.505], [7.7, 0.05989]]], [[0.54, 12, 1.5, 0.2, 3], [[0.5791, 78.11], [1.37, 14], [1.5, 0.1399]], [[0.7156, 76.74], [1.67, 14.15], [3.4, 0.2652], [3.6, 0.05989]]]]],
  abb_tmax_xt6_600_ekip_dip: [600, SHIFT, [[[1, 72, 10, 0.4, 10], [[1.07, 470]], [[1.33, 458.9], [18.6, 0.05989], [18.8, 0.02496], [37.3, 0.02496], [37.6, 0.012]]], [[0.7, 36, 3.5, 0.4, 6.5], [[0.7504, 235], [3.2, 12.93], [3.3, 0.3003]], [[0.9273, 229.9], [3.9, 13.07], [7.5, 0.505]]]]],
  abb_tmax_xt7_1200_ekip_dip: [1200, 1, [[[1, 144, 10, 0.8, 15], [[1.047, 939.9], [8.9, 13.01], [9.1, 0.6196], [12.6, 0.6196]], [[1.294, 919.2], [10.9, 13.04], [11.1, 0.9834], [17, 0.9834], [17.4, 0.0599], [24.8, 0.0599], [25.1, 0.02497]]], [[0.4, 3, 0.6, 0.1, 1.5], [[0.4193, 19.46], [0.55, 0.0599]], [[0.5182, 19.28], [0.67, 0.145], [1.7, 0.145], [1.75, 0.0599], [24.8, 0.0599], [25.1, 0.02497], [80, 0.02497]]]]],
  abb_tmax_xt4_100_ekip_touch: [100, 1, [[[0.75, 40, 4, 0.3, 6.5], [[0.787, 261.5], [3.58, 12.56], [3.7, 0.2201]], [[0.8983, 300.1], [4.38, 12.6], [4.5, 0.3852], [7.4, 0.3852], [7.6, 0.05989], [34.9, 0.05989], [35.1, 0.02497], [71, 0.01659]]], [[0.4, 3, 0.6, 0.05, 1.5], [[0.4193, 19.45], [0.55, 0.01999]], [[0.4812, 22.62], [0.67, 0.08507], [1.7, 0.08507], [1.75, 0.05989], [34.9, 0.05989], [35.1, 0.02497], [999, 0.01659]]]]],
  abb_tmax_xt5_600_ekip_touch: [600, 1, [[[1, 48, 10, 0.5, 10], [[1.053, 313.8], [8.4, 4.905]], [[1.202, 360.1]]], [[0.75, 24, 3, 0.4, 5.1], [[0.7871, 156.9], [2.69, 13.44], [2.8, 0.3003]], [[0.9031, 180.1], [3.29, 13.49], [3.4, 0.505], [5.8, 0.505], [6, 0.05989], [16.6, 0.05989], [16.8, 0.03998], [33.2, 0.03998], [33.5, 0.01659]]]]]
};
for (const [id, [In, shift, bands]] of Object.entries(DRAWN)) {
  // The steps of a dial are left out, because ABB draws one band at 5.59 x In.
  const device = { ...byId(id), settingOptions: Object.fromEntries(Object.keys(byId(id).settings).map(field => [field, { min: 0.001, max: 1e6 }])) };
  for (const [[pickup, longTimeDelay, shortTimePickup, shortTimeDelay, instantaneous], left, right] of bands) {
    const scaled = scaleCurve(device, { pickup: pickup * In, longTimeDelay, shortTimePickup: shortTimePickup * In, shortTimeDelay, instantaneous: instantaneous * In });
    for (const [edge, points] of [[shortest, left], [longest, right]]) {
      for (const [i, [multiple, time]] of points.entries()) near(edge(scaled, multiple / shift * In * (i ? 1 : 1.01)).time, i ? time : time / 1.01 ** 2, 0.012, `${id} at ${multiple} x In`);
    }
  }
}

// The Ekip Dip has steps and the Ekip Touch ranges. Pickups are in A.
{
  const device = byId('abb_tmax_xt5_400_ekip_dip');
  const fields = describeSettingFields(device, {});
  assert.deepEqual(fields.map(field => [field.label, field.kind, field.moves]), [
    ['Overload pickup, Ir (A)', 'choice', true], ['Overload delay (s)', 'choice', true], ['Short-time pickup, Isd (A)', 'choice', true],
    ['Short-time delay, tsd (s)', 'choice', true], ['Instantaneous pickup, Ii (A)', 'choice', true]
  ]);
  assert.equal(fields[2].options.at(-1).label, '4,000 (10 × In)');
  assert.equal(tripSettings(device, { pickup: 330 }).pickup, 328);
  assert.equal(tripSettings(device, { longTimeDelay: 100 }).longTimeDelay, 48);
  const touch = byId('abb_tmax_xt4_250_ekip_touch');
  assert.equal(describeSettingFields(touch, {})[0].kind, 'range');
  assert.equal(tripSettings(touch, { instantaneous: 9000 }).instantaneous, 2500);
}

// A fast overload trip doesn't make the longest time shorter than that of the short-time trip.
near(longest(scaleCurve(byId('abb_tmax_xt5_400_ekip_dip'), { pickup: 200, longTimeDelay: 3, shortTimePickup: 800, shortTimeDelay: 0.4, instantaneous: 2600 }), 2900).time, 0.505, 1e-6, 'longest time before the instantaneous trip');

// The override trips whatever is set.
near(shortest(scaleCurve(byId('abb_tmax_xt5_600_ekip_dip'), { instantaneous: 6000 }), 6760).time, 0.01, 1e-6, 'override at -15.62%');

// Only the order numbers that are listed with a chart get its curve.
const chartOf = catalogNumber => { const match = chartOfOrderNumber(readings, { vendor: 'ABB', catalogNumber }); return match && `${match.chart.frame} ${match.chart.unit} ${match.ratingA}`; };
assert.equal(chartOf('XT5HU440AQFF000XXX'), 'XT5 touch 400');
assert.equal(chartOf('XT5HU340AEFF000XXX'), null);
for (const catalogNumber of Object.keys(readings.orderNumbers)) {
  const device = devices.find(item => item.catalogNumber === catalogNumber);
  const { frame, unit, ratingA } = readings.orderNumbers[catalogNumber];
  assert.equal(device.continuousCurrentA, ratingA);
  assert.match(device.tripUnitModel, unit === 'dip' ? /^Ekip DIP LSIG?$/ : /^Ekip (Hi-)?Touch LSIG?$/);
  assert.ok(`${device.name}`.includes(frame));
}
console.log('ABB Tmax XT trip curve tests passed');
