/** The Eaton Power Defense breakers trip on the band of Eaton's charts, at any setting that their trip units have. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { scaleCurve } from '../../analysis/tccUtils.js';
import { evaluateOperatingTime, generateFaultCurrents } from '../../analysis/tccAutoCoord.mjs';
import { movedTripDials, tripSettings } from '../../analysis/tripUnitCurve.mjs';
import { describeCurveSource } from '../../analysis/tcc/curveSourceModel.mjs';
import { describeSettingFields } from '../../analysis/tcc/settingFieldModel.mjs';
import { chartOfOrderNumber, withEatonPowerDefenseCurves } from '../../scripts/importEatonPowerDefenseTripCurves.mjs';

const read = name => JSON.parse(fs.readFileSync(new URL(`../../data/${name}.json`, import.meta.url), 'utf8'));
const [devices, readings] = [read('protectiveDevices'), read('eatonPowerDefenseTripCurves')];
const byId = id => devices.find(item => item.id === id);
const longest = (scaled, current) => evaluateOperatingTime(scaled.maxCurve, current, { boundary: 'upper' });
const shortest = (scaled, current) => evaluateOperatingTime(scaled.minCurve, current);
const near = (actual, expected, share, label) => assert.ok(Math.abs(actual / expected - 1) < share, `${label}: ${actual}, not ${expected}`);
const isRising = curve => curve.slice(1).every((point, i) => point.current >= curve[i].current && point.time <= curve[i].time * (1 + 1e-9));

assert.deepEqual(withEatonPowerDefenseCurves(devices, readings), devices, 'run scripts/importEatonPowerDefenseTripCurves.mjs again');

const modelled = devices.filter(device => device.tripModel && device.manufacturer === 'Eaton');
assert.equal(modelled.length, 40);
for (const device of modelled) {
  const { id, settings, settingOptions, tripModel } = device;
  const source = describeCurveSource(device);
  assert.match(source.reference, /^Eaton TD0120\d\dEN, Power Defense frame \d · \w+ \d{4} · Figures \d+, \d+ and \d+$/);
  assert.match(source.links[0].url, /^https:\/\/www\.eaton\.com\/.+-td0120\d\den\.pdf$/);
  const end = last => Object.fromEntries(Object.entries(settingOptions).filter(([field]) => field !== 'shortTimeCurve').map(([field, options]) => [field, Array.isArray(options) ? options.at(last ? -1 : 0).value ?? options.at(last ? -1 : 0) : options[last ? 'max' : 'min']]));
  for (const asked of [{}, end(false), end(true)]) {
    for (const shortTimeCurve of ['Flat', 'I2t']) {
      const scaled = scaleCurve(device, { ...asked, shortTimeCurve });
      assert.ok(isRising(scaled.minCurve) && isRising(scaled.maxCurve), `${id} runs down and to the right`);
      assert.equal(longest(scaled, scaled.settings.pickup).status, 'no-trip', `${id} carries its setting`);
      for (const current of generateFaultCurrents(scaled.settings.pickup * 1.16, tripModel.endA, 60)) {
        assert.ok(shortest(scaled, current).time <= longest(scaled, current).time * 1.0001, `${id} at ${current} A`);
      }
    }
  }
  assert.ok(Math.max(...device.interruptingRatings.filter(row => row.voltageVac === 480).map(row => row.currentKA)) * 1000 <= tripModel.endA);
  assert.deepEqual(tripSettings(device), settings, `${id} starts at settings that it has`);
  // The highest setting is where the override starts, within the rounding of the dial.
  near(end(true).instantaneous, tripModel.instantaneous.override.maximum[0][0] / 1.15, id === 'eaton_pdg3_125_pxr20' ? 0.22 : 0.01, `${id} override`);
}

// PDG2, 60 A. Eaton draws the whole band of the PXR 10 at 10 s in figure 34, and its long delay and instantaneous trip have the same tolerances.
{
  const scaled = scaleCurve(byId('eaton_pdg2_60_pxr20'), { longTimeDelay: 10, shortTimePickup: 12, instantaneous: 180 });
  near(shortest(scaled, 64).time, 228.6 * (62.99 / 64) ** 2, 0.002, 'long delay, shortest');
  near(longest(scaled, 70).time, 272.3 * (68.99 / 70) ** 2, 0.002, 'long delay, longest');
  near(shortest(scaled, 150).time, 52.06 * (132 / 150) ** 2, 0.002, 'long delay near the instantaneous trip');
  assert.equal(longest(scaled, 68).status, 'no-trip');
  near(shortest(scaled, 163).time, 0.02, 1e-6, 'instantaneous -10%');
  near(longest(scaled, 199).time, 0.05, 1e-6, 'instantaneous +10%');
}

// PDG2, 225 A, PXR 20D/25, figures 2 and 6: the corners of the printed bands, in multiples of Ir.
{
  const device = byId('eaton_pdg2_225_pxr25');
  const asked = { pickup: 100, longTimeDelay: 0.5, shortTimePickup: 1.5, instantaneous: 2092.5 };
  const flat = scaleCurve(device, { ...asked, shortTimeDelay: 0.05 });
  near(shortest(flat, 142).time, 6.204, 0.01, 'long delay to the short-time pickup');
  near(shortest(flat, 143).time, 0.02501, 0.001, 'short delay -50%');
  near(longest(flat, 158).time, 0.06003, 0.001, 'short delay +20%');
  const inverse = scaleCurve(device, { ...asked, shortTimeDelay: 0.067, shortTimeCurve: 'I2t' });
  near(shortest(inverse, 143).time, 1.056, 0.01, 'I2t -50%');
  near(longest(inverse, 158).time, 1.729, 0.01, 'I2t');
  near(shortest(inverse, 900).time, 0.0335, 0.001, 'flat after 8 x Ir, -50%');
  near(longest(inverse, 900).time, 0.06701, 0.001, 'flat after 8 x Ir');
  // 0.3 s on I2t: -30% on the slope, -20% where it is flat.
  const slow = scaleCurve(device, { ...asked, longTimeDelay: 24, shortTimeDelay: 0.3, shortTimeCurve: 'I2t' });
  near(shortest(slow, 320).time, 1.312, 0.01, 'I2t -30%');
  near(shortest(slow, 850).time, 0.24, 0.001, 'flat -20%');
  // The overload trip is not faster than the short delay: 0.5 s at 6 x Ir would be 0.125 s at 12 x Ir.
  const held = scaleCurve(device, { ...asked, shortTimePickup: 12, shortTimeDelay: 0.5 });
  assert.deepEqual([shortest(held, 1130).time, longest(held, 1130).time].map(time => Number(time.toFixed(6))), [0.4, 0.5]);
  // The short delay is held to what the curve has, and the chart notes say the short-time pickup in A.
  assert.equal(scaleCurve(device, { shortTimeDelay: 0.5, shortTimeCurve: 'I2t' }).settings.shortTimeDelay, 0.3);
  assert.equal(flat.settings.shortTimePickup, 150);
  // Figure 17: the override trips from 2100 A -/+15% whatever is set.
  near(longest(flat, 2416).time, 0.025, 0.01, 'override');
  near(longest(flat, 5000).time, 0.0145, 0.001, 'override at 5 kA');
  assert.deepEqual(movedTripDials(device, { pickup: 187.4 }, 7.26), { pickup: 187, longTimeDelay: 7.3 });
}

// The PXR 20 has steps. The I2t delays are 0.067, 0.15 and 0.3 s.
{
  const device = byId('eaton_pdg5_800_pxr20');
  const fields = describeSettingFields(device, {});
  assert.deepEqual(fields.map(field => [field.label, field.kind, field.moves]), [
    ['Overload pickup, Ir (A)', 'choice', true], ['Overload delay (s)', 'choice', true], ['Short-time pickup, Isd (× Ir)', 'choice', true],
    ['Short-time delay, tsd (s)', 'choice', true], ['Short-time curve', 'choice', true], ['Instantaneous pickup, Ii (A)', 'choice', true]
  ]);
  assert.equal(fields[5].options.at(-1).label, '14,400 (18 × In)');
  const settings = asked => tripSettings(device, asked);
  assert.equal(settings({ longTimeDelay: 24 }).longTimeDelay, 14);
  assert.equal(settings({ shortTimeDelay: 0.2, shortTimeCurve: 'I2t' }).shortTimeDelay, 0.15);
  assert.equal(settings({ shortTimeDelay: 0.067 }).shortTimeDelay, 0.05);
  assert.deepEqual(movedTripDials(device, { pickup: 560 }, 9.2), { pickup: 550, longTimeDelay: 10 });
}

// An order number gets the chart of its frame and trip unit. The charts are for 3 and 4 poles.
const chartOf = catalogNumber => { const match = chartOfOrderNumber(readings, { vendor: 'Eaton', catalogNumber }); return match && `${match.frame.frame} ${match.frame.code} ${match.unit}`; };
assert.equal(chartOf('PDF53M1200D2MN'), '5 1200 pxr25');
assert.equal(chartOf('PDG33MH250E2MJ'), '3 H250 pxr20');
assert.equal(chartOf('PDG32G0250P4MJ'), null);
assert.equal(chartOf('PDG23M0225B2NN'), null);
assert.deepEqual(byId('eaton_power_defense_pd5_pxr20_lsi').tripModel, byId('eaton_pdg5_1200_pxr20').tripModel);
console.log('Eaton Power Defense trip curve tests passed');
