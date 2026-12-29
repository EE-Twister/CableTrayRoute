/** The ABB TMA and Schneider J-frame breakers trip on the band of their makers' charts, at any setting of the magnetic trip. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { scaleCurve } from '../../analysis/tccUtils.js';
import { evaluateOperatingTime, generateFaultCurrents } from '../../analysis/tccAutoCoord.mjs';
import { tripSettings } from '../../analysis/tripUnitCurve.mjs';
import { describeCurveSource } from '../../analysis/tcc/curveSourceModel.mjs';
import { describeSettingFields } from '../../analysis/tcc/settingFieldModel.mjs';
import { chartOfOrderNumber, withThermalMagneticCurves } from '../../scripts/importThermalMagneticTripCurves.mjs';

const read = name => JSON.parse(fs.readFileSync(new URL(`../../data/${name}.json`, import.meta.url), 'utf8'));
const [devices, readings] = [read('protectiveDevices'), read('thermalMagneticTripCurves')];
const byId = id => devices.find(item => item.id === id);
const longest = (scaled, current) => evaluateOperatingTime(scaled.maxCurve, current, { boundary: 'upper' });
const shortest = (scaled, current) => evaluateOperatingTime(scaled.minCurve, current);
const near = (actual, expected, share, label) => assert.ok(Math.abs(actual / expected - 1) < share, `${label}: ${actual}, not ${expected}`);
const isRising = curve => curve.slice(1).every((point, i) => point.current >= curve[i].current && point.time <= curve[i].time * (1 + 1e-9));

assert.deepEqual(withThermalMagneticCurves(devices, readings), devices, 'run scripts/importThermalMagneticTripCurves.mjs again');

const modelled = devices.filter(device => device.tripModel && (/_tma$/.test(device.id) || (device.manufacturer === 'Schneider Electric' && device.tripUnitModel === 'thermal-magnetic')));
assert.equal(modelled.length, 16);
for (const device of modelled) {
  const { id, settings, settingOptions, tripModel } = device;
  const source = describeCurveSource(device);
  assert.match(source.reference, /^(ABB 9AKK108468A0\d{3}, Tmax XT[4-6] TMA|Schneider Electric 0611CT1001, PowerPacT J thermal-magnetic)/, id);
  assert.match(source.links[0].url, /^https:\/\/(library\.e\.abb\.com|download\.se\.com)\//);
  for (const pickup of [settings.pickup, settingOptions.pickup?.[0].value ?? settings.pickup]) {
    for (const instantaneous of [settingOptions.instantaneous.min, settingOptions.instantaneous.max]) {
      const scaled = scaleCurve(device, { pickup, instantaneous });
      assert.ok(isRising(scaled.minCurve) && isRising(scaled.maxCurve), `${id} runs down and to the right`);
      assert.equal(shortest(scaled, pickup * 0.99).status, 'no-trip', `${id} carries its setting`);
      for (const current of generateFaultCurrents(pickup * 1.95, tripModel.endA, 80)) {
        assert.ok(shortest(scaled, current).time <= longest(scaled, current).time * 1.0001, `${id} at ${current} A`);
      }
    }
  }
  // The overload trip carries on above the magnetic one, but doesn't make the longest time shorter than the drawn one.
  const drawnEnd = tripModel.instantaneous.override?.maximum.at(-1)[1] ?? tripModel.instantaneous.maximumInPickup.at(-1)[1];
  near(longest(scaleCurve(device, { pickup: 1, instantaneous: 1 }), tripModel.endA).time, drawnEnd, 1e-6, `${id}, end`);
  assert.deepEqual(tripSettings(device), settings, `${id} starts at settings that it has`);
}

/**
 * Points on ABB's lines for the lowest settings, 70% and 5 x In, in multiples of In: [In, how far the lines are drawn
 * beside the grid, left edge, right edge]. The readings use only the lines of the highest settings.
 */
const LOWEST = {
  abb_tmax_xt4_175_tma: [175, 1, [[1.005, 453.6], [1.635, 73.41], [2.689, 20.79], [3.977, 8.291]], [[1.519, 352.1], [1.937, 162.6], [3.578, 35.75], [5.946, 11.02], [6.02, 0.0803], [7.043, 0.06374], [19.9, 0.04992], [20.1, 0.02497], [39.8, 0.02497], [40.2, 0.01659]]],
  abb_tmax_xt4_225_tma: [225, 0.989, [[1, 453.6], [1.618, 73.4], [2.661, 20.7], [3.936, 8.291]], [[1.503, 352.1], [1.927, 162.6], [3.56, 35.75], [5.915, 11.02], [7.006, 0.06373], [15.3, 0.04992], [15.6, 0.02496]]],
  abb_tmax_xt5_300_tma: [300, 0.989, [[0.9636, 451.6], [1.44, 72.44], [2.086, 26.08], [3.813, 5.735]], [[1.688, 461.8], [2.258, 216.1], [3.773, 61.2], [5.915, 21.07], [7.006, 0.06374], [32.7, 0.04992], [33.3, 0.03998], [65, 0.03998], [67, 0.01659]]],
  abb_tmax_xt5_600_tma: [600, 1.021, [[0.9894, 451.6], [1.487, 72.45], [2.153, 26.08], [3.936, 5.735]], [[1.743, 461.8], [2.319, 215.1], [3.894, 61.19], [6.073, 21.07], [7.194, 0.06374], [16.9, 0.04992], [17.2, 0.03998]]],
  abb_tmax_xt6_800_tma: [800, 1.039, [[1.032, 453.7], [1.78, 74.41], [2.82, 27.63], [4.128, 13.52]], [[1.584, 465.9], [2.258, 221.9], [3.813, 84.25], [6.203, 38.38], [7.347, 0.06374], [14.2, 0.04992], [14.4, 0.02497]]]
};
for (const [id, [In, shift, left, right]] of Object.entries(LOWEST)) {
  const scaled = scaleCurve(byId(id), { pickup: 0.7 * In, instantaneous: 5 * In });
  const beside = (edge, multiple, time, label) => {
    const [before, after] = [0.985, 1.015].map(share => edge(scaled, share * multiple / shift * In).time);
    assert.ok(before >= time && after <= time, `${id}, ${label} at ${multiple} x In: ${before} to ${after}, not ${time}`);
  };
  for (const [multiple, time] of left) beside(shortest, multiple, time, 'shortest');
  for (const [multiple, time] of right) {
    // The longest magnetic trip is the outermost of all the charts, which is up to 9% above some lines.
    if (time < 0.1) near(longest(scaled, multiple / shift * In).time, time, 0.1, `${id}, longest at ${multiple} x In`);
    // The 225 A breaker also covers the slower line of the 250 A one, so it is never faster than its own line.
    else if (id === 'abb_tmax_xt4_225_tma') {
      const slower = longest(scaled, Math.min(multiple / shift, 5.99) * In).time / time;
      assert.ok(slower >= 0.99 && slower < 1.35, `${id}, longest at ${multiple} x In: ${slower} times ABB's line`);
    }
    else beside(longest, multiple, time, 'longest');
  }
}

// Schneider draws the lowest and the highest magnetic setting. The band is never narrower than its lines.
{
  const device = byId('schneider_powerpact_j_200_tm');
  const at = instantaneous => scaleCurve(device, { instantaneous });
  for (const [multiple, time] of [[1.144, 928.8], [2.109, 135.6], [3.448, 37.81]]) near(shortest(at(1000), multiple * 200).time, time, 0.01, `shortest at ${multiple} x In`);
  for (const [multiple, time] of [[1.483, 1566], [3.063, 169.4], [4.722, 70.33]]) near(longest(at(1000), multiple * 200).time, time, 0.01, `longest at ${multiple} x In`);
  assert.ok(shortest(at(1000), 4.03 * 200).time < 0.0101 && longest(at(1000), 5.98 * 200).time >= 25);
  assert.ok(shortest(at(2000), 7.96 * 200).time < 0.0101 && longest(at(2000), 12.55 * 200).time >= 12.35);
  near(longest(at(2000), 40 * 200).time, 0.0162, 0.001, 'longest clearing time');
  assert.deepEqual(describeSettingFields(device, {}).map(field => [field.label, field.kind]), [['Overload pickup, Ir (A)', 'fixed'], ['Instantaneous pickup, Ii (A)', 'range']]);
  assert.equal(tripSettings(device, { pickup: 150, instantaneous: 5000 }).instantaneous, 2000);
}

// The overload dial of the TMA has five steps.
assert.deepEqual(describeSettingFields(byId('abb_tmax_xt4_200_tma'), {})[0].options.map(option => option.label), ['140 (0.7 × In)', '155 (0.775 × In)', '170 (0.85 × In)', '185 (0.925 × In)', '200 (1 × In)']);

// An order number gets the chart of its rating. A U and two digits are those of an electronic trip unit.
const chartOf = catalogNumber => chartOfOrderNumber(readings, { vendor: 'Schneider Electric', catalogNumber })?.ratingA ?? null;
assert.deepEqual(['JDA36250', 'JGL26150', 'JJL36225C', 'JGL36250U33X', 'HGL36150', 'JGL36100'].map(chartOf), [250, 150, 225, null, null, null]);
assert.deepEqual(devices.find(item => item.catalogNumber === 'JDA36250').tripModel, byId('schneider_powerpact_j_250_tm').tripModel);
console.log('Thermal-magnetic trip curve tests passed');
