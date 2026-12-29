/** The Schneider PowerPacT H, J and L breakers trip on the band of the maker's charts, at any setting that their MicroLogic trip units have. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { scaleCurve } from '../../analysis/tccUtils.js';
import { evaluateOperatingTime, generateFaultCurrents } from '../../analysis/tccAutoCoord.mjs';
import { tripSettings } from '../../analysis/tripUnitCurve.mjs';
import { describeCurveSource } from '../../analysis/tcc/curveSourceModel.mjs';
import { describeSettingFields } from '../../analysis/tcc/settingFieldModel.mjs';
import { chartOfOrderNumber, withSchneiderPowerPactCurves } from '../../scripts/importSchneiderPowerPactTripCurves.mjs';

const read = name => JSON.parse(fs.readFileSync(new URL(`../../data/${name}.json`, import.meta.url), 'utf8'));
const [devices, readings] = [read('protectiveDevices'), read('schneiderPowerPactTripCurves')];
const byId = id => devices.find(item => item.id === id);
const longest = (scaled, current) => evaluateOperatingTime(scaled.maxCurve, current, { boundary: 'upper' });
const shortest = (scaled, current) => evaluateOperatingTime(scaled.minCurve, current);
const near = (actual, expected, share, label) => assert.ok(Math.abs(actual / expected - 1) < share, `${label}: ${actual}, not ${expected}`);
const isRising = curve => curve.slice(1).every((point, i) => point.current >= curve[i].current && point.time <= curve[i].time * (1 + 1e-9));

assert.deepEqual(withSchneiderPowerPactCurves(devices, readings), devices, 'run scripts/importSchneiderPowerPactTripCurves.mjs again');

const modelled = devices.filter(device => device.tripModel && device.manufacturer === 'Schneider Electric' && device.tripUnitModel !== 'thermal-magnetic');
assert.equal(modelled.length, 21);
for (const device of modelled) {
  const { id, settings, settingOptions, tripModel } = device;
  const source = describeCurveSource(device);
  assert.match(source.reference, /^Schneider Electric 0611CT1001, PowerPacT H, J and L catalog/);
  assert.equal(source.links[0].url, readings.catalog.url);
  const end = last => Object.fromEntries(Object.entries(settingOptions).filter(([field]) => field !== 'shortTimeCurve').map(([field, options]) => [field, Array.isArray(options) ? options.at(last ? -1 : 0).value ?? options.at(last ? -1 : 0) : options[last ? 'max' : 'min']]));
  for (const asked of [{}, end(false), end(true)]) {
    for (const shortTimeCurve of ['Flat', 'I2t']) {
      const scaled = scaleCurve(device, { ...asked, shortTimeCurve });
      assert.ok(isRising(scaled.minCurve) && isRising(scaled.maxCurve), `${id} runs down and to the right`);
      assert.equal(longest(scaled, scaled.settings.pickup).status, 'no-trip', `${id} carries its setting`);
      for (const current of generateFaultCurrents(scaled.settings.pickup * 1.21, tripModel.endA, 60)) {
        assert.ok(shortest(scaled, current).time <= longest(scaled, current).time * 1.0001, `${id} at ${current} A`);
      }
    }
  }
  assert.deepEqual(tripSettings(device), settings, `${id} starts at settings that it has`);
}

// The catalog prints 16, 8 and 0.5 s at 6 x Ir and 400, 200 and 15 s at 1.5 x Ir, with -20%. The charts draw a little more.
{
  const device = byId('schneider_powerpact_l_400_ml3');
  for (const [longTimeDelay, atOneAndAHalf] of [[16, 400], [8, 200], [0.5, 15]]) {
    const scaled = scaleCurve(device, { longTimeDelay, instantaneous: 4800 });
    near(longest(scaled, 2400).time, longTimeDelay, 0.03, 'longest at 6 x Ir');
    near(shortest(scaled, 2400).time, longTimeDelay * 0.8, 0.09, 'shortest at 6 x Ir');
    assert.ok(longest(scaled, 600).time >= atOneAndAHalf && shortest(scaled, 600).time <= atOneAndAHalf * 0.8, 'the printed times at 1.5 x Ir are inside the band');
  }
  // Page 288: 12 x In trips between 0.85 and 1.18 of it, in 10 to 50 ms far above it.
  const highest = scaleCurve(device, { longTimeDelay: 16, instantaneous: 4800 });
  near(shortest(highest, 4090).time, 0.01, 0.001, 'instantaneous, shortest');
  assert.ok(shortest(highest, 4070).time > 1);
  near(longest(highest, 5700).time, 0.12, 0.05, 'instantaneous just above the pickup');
  near(longest(highest, 20000).time, 0.05, 0.001, 'instantaneous, longest');
}

// Page 282, short-time trip of the MicroLogic 5 and 6 in multiples of Ir.
{
  const device = byId('schneider_powerpact_j_250_ml56');
  const asked = { pickup: 100, longTimeDelay: 16, instantaneous: 3000 };
  const flat = scaleCurve(device, { ...asked, shortTimePickup: 3, shortTimeDelay: 0.4 });
  assert.equal(flat.settings.shortTimePickup, 300, 'the chart notes say the short-time pickup in A');
  assert.ok(shortest(flat, 265).time > 5);
  near(shortest(flat, 275).time, 0.35, 0.001, '0.4 off, shortest');
  near(longest(flat, 500).time, 0.5, 0.001, '0.4 off, longest');
  near(longest(flat, 336.1).time, 0.875, 0.01, '0.4 off just above the pickup');
  const inverse = scaleCurve(device, { ...asked, shortTimePickup: 1.5, shortTimeDelay: 0.1, shortTimeCurve: 'I2t' });
  near(shortest(inverse, 400).time, 0.541, 0.03, '0.1 on, shortest');
  near(longest(inverse, 400).time, 0.938, 0.03, '0.1 on, longest');
  near(longest(inverse, 1500).time, 0.14, 0.001, '0.1 on, flat from 10 x Ir');
  // There is no 0 s with I2t, and no trip time below 20 ms without it.
  assert.equal(scaleCurve(device, { shortTimeDelay: 0, shortTimeCurve: 'I2t' }).settings.shortTimeDelay, 0.1);
  const none = scaleCurve(device, { ...asked, shortTimePickup: 2, shortTimeDelay: 0 });
  assert.equal(none.settings.shortTimeDelay, 0);
  assert.deepEqual([shortest(none, 400).time, longest(none, 400).time].map(time => Number(time.toFixed(6))), [0.02, 0.08]);
}

// The MicroLogic 3.2S has no delay dials: 16 s at 6 x Ir, drawn from 13.2 to 18.7 s, and 20 to 80 ms.
{
  const device = byId('schneider_powerpact_h_100_ml3s');
  assert.deepEqual(describeSettingFields(device, {}).filter(field => field.moves).map(field => field.label), ['Overload pickup, Ir (A)', 'Short-time pickup, Isd (× Ir)', 'Instantaneous pickup, Ii (A)']);
  const scaled = scaleCurve(device, { longTimeDelay: 0.5, shortTimePickup: 10, instantaneous: 1500 });
  near(shortest(scaled, 600).time, 13.19, 0.005, 'shortest');
  near(longest(scaled, 600).time, 18.66, 0.005, 'longest');
  near(shortest(scaled, 1200).time, 0.02, 0.001, 'short-time, shortest');
}

// An order number gets the chart of its frame, rating and trip unit.
const chartOf = catalogNumber => { const match = chartOfOrderNumber(readings, { vendor: 'Schneider Electric', catalogNumber }); return match && `${match.frame.frame} ${match.frame.ratingA} ${match.unit}`; };
assert.equal(chartOf('LJA36400U44X'), 'L 400 ml56');
assert.equal(chartOf('HGL36060U31X'), 'H 60 ml3');
assert.equal(chartOf('JLL36250U33X'), 'J 250 ml3s');
assert.equal(chartOf('LGL36250U43X'), null);
assert.equal(chartOf('JDA36250'), null);
assert.deepEqual(byId('schneider_powerpact_l_lja36400u44x').tripModel, byId('schneider_powerpact_l_400_ml56').tripModel);
console.log('Schneider PowerPacT trip curve tests passed');
