/** The Schneider PowerPacT M, P and R breakers trip on the band of the maker's charts, at any setting that their trip units have. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { scaleCurve } from '../../analysis/tccUtils.js';
import { evaluateOperatingTime, generateFaultCurrents } from '../../analysis/tccAutoCoord.mjs';
import { tripSettings } from '../../analysis/tripUnitCurve.mjs';
import { describeCurveSource } from '../../analysis/tcc/curveSourceModel.mjs';
import { describeSettingFields } from '../../analysis/tcc/settingFieldModel.mjs';
import { chartOfOrderNumber, withSchneiderPowerPactMprCurves } from '../../scripts/importSchneiderPowerPactMprTripCurves.mjs';

const read = name => JSON.parse(fs.readFileSync(new URL(`../../data/${name}.json`, import.meta.url), 'utf8'));
const [devices, readings] = [read('protectiveDevices'), read('schneiderPowerPactMprTripCurves')];
const byId = id => devices.find(item => item.id === `schneider_powerpact_${id}`);
const longest = (scaled, current) => evaluateOperatingTime(scaled.maxCurve, current, { boundary: 'upper' });
const shortest = (scaled, current) => evaluateOperatingTime(scaled.minCurve, current);
const near = (actual, expected, share, label) => assert.ok(Math.abs(actual / expected - 1) < share, `${label}: ${actual}, not ${expected}`);
const isRising = curve => curve.slice(1).every((point, i) => point.current >= curve[i].current && point.time <= curve[i].time * (1 + 1e-9));

assert.deepEqual(withSchneiderPowerPactMprCurves(devices, readings), devices, 'run scripts/importSchneiderPowerPactMprTripCurves.mjs again');

const modelled = devices.filter(device => device.tripModel && /0612CT0101/.test(device.curveEvidence.document));
assert.equal(modelled.length, 83, '75 breakers and 8 order numbers');
for (const device of modelled) {
  const { id, settings, settingOptions, tripModel } = device;
  const source = describeCurveSource(device);
  assert.match(source.reference, /^Schneider Electric 0612CT0101, PowerPacT M, P and R catalog/);
  assert.equal(source.links[0].url, readings.catalog.url);
  const end = last => Object.fromEntries(Object.entries(settingOptions).filter(([field]) => field !== 'shortTimeCurve').map(([field, options]) => [field, Array.isArray(options) ? options.at(last ? -1 : 0).value ?? options.at(last ? -1 : 0) : options[last ? 'max' : 'min']]));
  for (const asked of [{}, end(false), end(true)]) {
    for (const shortTimeCurve of ['Flat', 'I2t']) {
      for (const shortTimeDelay of [asked.shortTimeDelay ?? 0.2, 0.3]) {
        const scaled = scaleCurve(device, { ...asked, shortTimeCurve, shortTimeDelay });
        assert.ok(isRising(scaled.minCurve) && isRising(scaled.maxCurve), `${id} runs down and to the right`);
        assert.equal(longest(scaled, scaled.settings.pickup).status, 'no-trip', `${id} carries its setting`);
        for (const current of generateFaultCurrents(scaled.settings.pickup * 1.24, tripModel.endA, 60)) {
          assert.ok(shortest(scaled, current).time <= longest(scaled, current).time * 1.0001, `${id} at ${current} A`);
        }
        if (tripModel.instantaneous.override.maximum[0][0] < tripModel.endA) near(longest(scaled, tripModel.endA).time, 0.025, 1e-6, `${id}, end`);
      }
    }
  }
  assert.ok(Math.max(...device.interruptingRatings.filter(row => row.voltageVac === 480).map(row => row.currentKA)) * 1000 <= tripModel.endA);
  assert.deepEqual(tripSettings(device), settings, `${id} starts at settings that it has`);
}

// The dial tables print the longest overload times, with -20%: at 1.5, 6 and 7.2 x Ir.
{
  const device = byId('p_1200_ml3_gk');
  for (const [longTimeDelay, atOneAndAHalf, atSeven] of [[0.5, 12.5, 0.34], [4, 100, 2.7], [24, 600, 16.6]]) {
    const scaled = scaleCurve(device, { longTimeDelay, instantaneous: 14400 });
    near(longest(scaled, 7200).time, longTimeDelay, 0.05, 'longest at 6 x Ir');
    near(shortest(scaled, 7200).time, longTimeDelay * 0.8, 0.12, 'shortest at 6 x Ir');
    for (const [multiple, time] of [[1.5, atOneAndAHalf], [7.2, atSeven]]) {
      assert.ok(longest(scaled, multiple * 1200).time >= time && shortest(scaled, multiple * 1200).time <= time * 0.8, `the printed time at ${multiple} x Ir is inside the band`);
    }
  }
}

// Page 215, short-time trip without I2t, and page 216 with it, in multiples of Ir.
{
  const device = byId('r_2000_ml56_gk');
  const asked = { pickup: 800, longTimeDelay: 24, instantaneous: 30000 };
  const flat = scaleCurve(device, { ...asked, shortTimePickup: 10, shortTimeDelay: 0.4 });
  assert.equal(flat.settings.shortTimePickup, 8000, 'the chart notes say the short-time pickup in A');
  assert.ok(shortest(flat, 7000).time > 5);
  near(shortest(flat, 7300).time, 0.35, 0.001, '0.4 off, shortest');
  near(longest(flat, 15000).time, 0.5, 0.001, '0.4 off, longest');
  const at = (shortTimeDelay, multiple) => { const scaled = scaleCurve(device, { ...asked, shortTimePickup: 1.5, shortTimeDelay, shortTimeCurve: 'I2t' }); return [shortest(scaled, multiple * 800).time, longest(scaled, multiple * 800).time]; };
  for (const [delay, multiple, drawn] of [[0.1, 5.994, [0.2293, 0.4491]], [0.2, 2.538, [1.759 * 1.29, 4.5]], [0.3, 4.869, [0.93, 1.619]], [0.4, 8.076, [0.4901, 0.815]], [0.2, 12, [0.14, 0.2]], [0.4, 12, [0.347, 0.5]]]) {
    at(delay, multiple).forEach((time, i) => near(time, drawn[i], 0.05, `${delay} s with I2t at ${multiple} x Ir, ${i ? 'longest' : 'shortest'}`));
  }
  assert.equal(scaleCurve(device, { shortTimeDelay: 0, shortTimeCurve: 'I2t' }).settings.shortTimeDelay, 0.1, 'there is no 0 s with I2t');
}

// The fixed trip: 22 kA peak for class J and 55 for class G, divided by 2.1.
{
  const at = (id, current) => longest(scaleCurve(byId(id), { shortTimePickup: 10, shortTimeDelay: 0.4, instantaneous: 18000 }), current).time;
  near(at('p_1200_ml56_jl', 11600), 0.025, 0.001, 'class J or L');
  assert.ok(at('p_1200_ml56_gk', 11600) > 1, 'class G or K');
  near(at('p_1200_ml56_gk', 28900), 0.025, 0.001, 'class G or K');
}

// ET1.0I and ET1.0: points on the drawn overload lines, in multiples of In.
for (const [id, In, left, right] of [['p_1000_et1i_gk', 1000, [[1.126, 1306], [2.146, 141.4], [6.468 * 0.901, 18.41]], [[1.336, 1152], [2.711, 123.8], [6.468, 20.85]]], ['m_600_et1', 600, [[1.396, 276.3], [2.862, 47.09], [6.138, 10.37]], [[1.509, 384.7], [3.082, 59.85], [6.572, 15.42]]]]) {
  const scaled = scaleCurve(byId(id), { instantaneous: 12000 });
  for (const [multiple, time] of left) near(shortest(scaled, multiple * In).time, time, 0.02, `${id}, shortest at ${multiple} x In`);
  for (const [multiple, time] of right) near(longest(scaled, multiple * In).time, time, 0.02, `${id}, longest at ${multiple} x In`);
}

// The adjustable M-frame: its magnetic trip is 2 to 10 times the overload pickup.
{
  const device = byId('m_800_et1_adjustable');
  assert.deepEqual(describeSettingFields(device, {}).map(field => field.label), ['Overload pickup, Ir (A)', 'Instantaneous pickup, Ii (A)']);
  assert.equal(tripSettings(device, { pickup: 300, instantaneous: 8000 }).instantaneous, 3000);
  assert.equal(tripSettings(device, { pickup: 700, instantaneous: 600 }).instantaneous, 1400);
  assert.equal(tripSettings(device, { pickup: 500, instantaneous: 2500 }).instantaneous, 2500);
}

// An order number gets the chart of its frame, rating, trip unit and class.
const chartOf = catalogNumber => { const match = chartOfOrderNumber(readings, { vendor: 'Schneider Electric', catalogNumber }); return match && `${match.frame.frame} ${match.ratingA} ${match.unit} ${match.className}`; };
for (const [number, chart] of Object.entries({
  PJA36080U33AYP: 'P 800 ml56 J', RKF36300U31A: 'R 3000 ml3 K', PLL34060: 'P 600 et1i L', RGA36100CU41A: 'R 1000 ml3 G', MGL36400: 'M 400 et1 G',
  PGL36060U44B: null, MGL36800E10: null, PKF36000S12: null, PGL36025: null, JDA36250: null
})) assert.equal(chartOf(number), chart, number);
assert.equal(devices.find(item => item.catalogNumber === 'PJL36080U44A').tripModel.instantaneous.override.maximum[0][0], 11524);
console.log('Schneider PowerPacT M, P and R trip curve tests passed');
