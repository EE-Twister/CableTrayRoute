/** The Siemens 3VA breakers trip on the band of their maker's chart, at any setting that their trip units have. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { scaleCurve } from '../../analysis/tccUtils.js';
import { dialOverrideKey, evaluateOperatingTime, findCoordinatingTimeDial, generateFaultCurrents } from '../../analysis/tccAutoCoord.mjs';
import { movedTripDials } from '../../analysis/tripUnitCurve.mjs';
import { describeCurveSource } from '../../analysis/tcc/curveSourceModel.mjs';
import { describeSettingFields, refuseTypedSetting, settingsNote } from '../../analysis/tcc/settingFieldModel.mjs';
import { chartOfOrderNumber, withSiemens3vaCurves } from '../../scripts/importSiemens3vaTripCurves.mjs';

const read = name => JSON.parse(fs.readFileSync(new URL(`../../data/${name}.json`, import.meta.url), 'utf8'));
const [devices, readings] = [read('protectiveDevices'), read('siemens3vaTripCurves')];
const byId = id => devices.find(item => item.id === id);
const longest = (scaled, current) => evaluateOperatingTime(scaled.maxCurve, current, { boundary: 'upper' });
const shortest = (scaled, current) => evaluateOperatingTime(scaled.minCurve, current);
const near = (actual, expected, share, label) => assert.ok(Math.abs(actual / expected - 1) < share, `${label}: ${actual}, not ${expected}`);
const isRising = curve => curve.slice(1).every((point, i) => point.current >= curve[i].current && point.time <= curve[i].time * (1 + 1e-9));

// The library holds what the import makes of the readings.
assert.deepEqual(withSiemens3vaCurves(devices, readings), devices, 'run scripts/importSiemens3vaTripCurves.mjs again');

const modelled = devices.filter(device => device.tripModel && device.manufacturer === 'Siemens');
assert.equal(modelled.length, 79);
for (const device of modelled) {
  const { id, tripRatingA: rating, settings, settingOptions } = device;
  const source = describeCurveSource(device);
  assert.match(source.reference, /^Siemens tripping curve 3VA\d{4} · DS \d+ · L1V 300 40 \d{3} \d{3} A$/);
  assert.match(source.links[0].url, /^https:\/\/cache\.industry\.siemens\.com\/.+\.pdf$/);
  // The lowest, the highest and the listed settings all give a band that is in order.
  const ends = side => Object.fromEntries(Object.entries(settingOptions).filter(([, range]) => !Array.isArray(range)).map(([field, range]) => [field, range[side]]));
  for (const asked of [{}, ends('min'), ends('max')]) {
    const scaled = scaleCurve(device, asked);
    assert.ok(isRising(scaled.minCurve) && isRising(scaled.maxCurve), `${id} runs down and to the right`);
    assert.equal(longest(scaled, scaled.settings.pickup).status, 'no-trip', `${id} carries its setting`);
    assert.ok(scaled.maxCurve.at(-1).time <= 0.04 && scaled.maxCurve.at(-1).current === device.tripModel.endA);
    for (const current of generateFaultCurrents(scaled.settings.pickup * 1.35, device.tripModel.endA, 60)) {
      assert.ok(shortest(scaled, current).time <= longest(scaled, current).time * 1.0001, `${id} at ${current} A`);
    }
    assert.ok(Math.max(...device.interruptingRatings.filter(row => row.voltageVac === 480).map(row => row.currentKA)) * 1000 <= device.tripModel.endA);
  }
  const top = scaleCurve(device, {});
  near(longest(top, rating * 3).time, evaluateOperatingTime(device.curve, rating * 3, { boundary: 'upper' }).time, 0.001, `${id} stored curve`);
  Object.entries(settings).forEach(([field, value]) => assert.equal(top.settings[field], value));
}

// 3VA5180, 80 A thermal-magnetic, sheet 311aUD: the printed line has 200 s at 193.6 A, with -41%/+104% in time and +/-30% in current.
{
  const device = byId('siemens_3va5180_80_tm');
  const { line } = device.tripModel.longTime;
  const at = current => evaluateOperatingTime(line.map(([amps, time]) => ({ current: amps, time })), current).time;
  for (const pickup of [80, 64]) {
    const scaled = scaleCurve(device, { pickup });
    for (const multiple of [2.5, 4]) {
      const current = multiple * pickup;
      near(shortest(scaled, current).time, Math.min(at(multiple * 80) * 0.59, at(multiple * 80 / 0.7)), 0.02, `shortest at ${multiple} x ${pickup} A`);
      near(longest(scaled, current).time, Math.max(at(multiple * 80) * 2.04, at(multiple * 80 / 1.3)), 0.02, `longest at ${multiple} x ${pickup} A`);
    }
    assert.equal(longest(scaled, pickup * 1.29).status, 'no-trip');
    assert.ok(longest(scaled, pickup * 1.31).time <= 7200, 'trips within 2 h at 1.3 x Ir');
  }
  // The magnetic dial, +/-20%: 400 A trips at once from 480 A up, and never below 320 A.
  const low = scaleCurve(device, { instantaneous: 400 });
  assert.ok(shortest(low, 319).time > 0.5 && Math.abs(shortest(low, 321).time - 0.02) < 1e-9);
  assert.ok(longest(low, 479).time > 1 && Math.abs(longest(low, 481).time - 0.03) < 1e-9);
  assert.deepEqual(scaleCurve(device, { pickup: 10, instantaneous: 5000 }), scaleCurve(device, { pickup: 64, instantaneous: 800 }), 'held to the dials');
  assert.equal(dialOverrideKey(device), null);
}

// 3VA6225, 250 A with ETU550 to ETU860, sheet 223: 10 s at 6 x Ir is 90 s at 2 x Ir; the flat short-time delay is -0/+30 ms.
{
  const device = byId('siemens_3va6225_250_etu5_8');
  const asked = { pickup: 200, longTimeDelay: 10, shortTimePickup: 1000, shortTimeDelay: 0.1, instantaneous: 2000 };
  const flat = scaleCurve(device, asked);
  near(shortest(flat, 400).time, 90 * 0.81, 0.03, 'shortest overload');
  near(longest(flat, 400).time, 90 * 1.23, 0.01, 'longest overload');
  near(shortest(flat, 950).time, 0.1, 1e-6, 'short-time pickup -10%');
  near(longest(flat, 1050).time, 10 * (1200 / 1050) ** 2 * 1.23, 0.01, 'overload delay until +10%');
  near(longest(flat, 1150).time, 0.13, 1e-6, 'short-time delay +30 ms');
  near(shortest(flat, 1850).time, 0.02, 1e-6, 'instantaneous -10%');
  near(longest(flat, 2250).time, 0.03, 0.001, 'instantaneous +10%');
  // On I²t, 0.1 s is the time at 8 x Ir.
  const inverse = scaleCurve(device, { ...asked, shortTimeCurve: 'I2t' });
  near(shortest(inverse, 1200).time, 0.1 * (1600 / 1200) ** 2, 0.01, 'I2t short-time');
  near(longest(inverse, 1200).time, 0.1 * (1600 / 1200) ** 2 * 1.3, 0.01, 'I2t short-time +30%');

  const fields = describeSettingFields(device, { shortTimeCurve: 'I2t' });
  assert.deepEqual(fields.map(field => [field.label, field.kind, field.moves]), [
    ['Overload pickup, Ir (A)', 'range', true], ['Overload delay (s)', 'range', true], ['Short-time pickup, Isd (A)', 'range', true],
    ['Short-time delay, tsd (s)', 'range', true], ['Short-time curve', 'choice', true], ['Instantaneous pickup, Ii (A)', 'range', true]
  ]);
  assert.equal(fields[4].value, 'I2t');
  assert.match(refuseTypedSetting(fields[1], '14'), /goes from 0\.5 to 13 s/);
  // Dragging the curve ends on a setting that the trip unit has.
  assert.deepEqual(movedTripDials(device, { pickup: 187.4 }, 7.26), { pickup: 187, longTimeDelay: 7.3 });
  assert.deepEqual(movedTripDials(device, { pickup: 9000 }, 99), { pickup: 250, longTimeDelay: 13 });

  // Auto-Coordinate stays on the dial: 0.5 to 13 s in steps of 0.1 s.
  const downstream = scaleCurve(byId('siemens_3va5150_50_tm'), {});
  const result = findCoordinatingTimeDial(device, { pickup: 250, shortTimePickup: 2500, instantaneous: 2500 }, downstream, generateFaultCurrents(400, 550, 10), 0.3);
  assert.ok(result.found && result.timeDial >= 0.5 && result.timeDial <= 13);
  near(result.timeDial * 10, Math.round(result.timeDial * 10), 1e-9, 'a step of 0.1 s');
  assert.equal(findCoordinatingTimeDial(device, {}, downstream, [250, 60000], 0.3).timeDial, 13);
}

// 3VA6325 with ETU350, sheet 215aD: the short-time pickup is 1.5 to 10 x Ir, and a delay of 0 trips in 30 to 60 ms.
{
  const device = byId('siemens_3va6325_250_etu350');
  const scaled = scaleCurve(device, { pickup: 100, shortTimePickup: 2500, shortTimeDelay: 0 });
  assert.equal(scaled.settings.shortTimePickup, 1000);
  assert.deepEqual([shortest(scaled, 1200).time, longest(scaled, 1200).time].map(time => Number(time.toFixed(6))), [0.03, 0.06]);
  assert.equal(device.tripTimeOnly, true);
}

// An order number has the dials of its own trip unit only, and a chart for three poles is not used for one.
assert.deepEqual(Object.keys(byId('siemens_3va5_80_tm240').settingOptions), ['pickup', 'instantaneous']);
assert.deepEqual(Object.keys(byId('siemens_3va5_400_tm230_m').settingOptions), ['instantaneous']);
const fixed = byId('siemens_3va5_100_tm210_h');
assert.deepEqual(scaleCurve(fixed, { pickup: 80, instantaneous: 500 }), scaleCurve(fixed, {}));
assert.match(settingsNote(fixed, describeSettingFields(fixed, {})), /nothing to set/);
const onePole = byId('siemens_3va5_125_tm210_m_1p');
assert.equal(chartOfOrderNumber(readings, onePole), null);
assert.equal(onePole.curve.length, 0);

// Arc flash takes the longest clearing time of the chart, 0.04 s, not the 0.01 s assumed for a bare instantaneous setting.
{
  const store = {};
  global.localStorage = { getItem: key => store[key] ?? null, setItem: (key, value) => { store[key] = value; }, removeItem: key => { delete store[key]; } };
  const { setOneLine, setItem } = await import('../../dataStore.mjs');
  const { runArcFlash } = await import('../../analysis/arcFlash.mjs');
  const link = target => [{ target, sourcePort: 0, targetPort: 0 }];
  const tccId = 'siemens_3va6920_2000_etu5_8';
  setOneLine({ activeSheet: 0, sheets: [{ name: 'S', components: [
    { id: 'src', type: 'utility_source', voltage: 480, thevenin_mva: Math.sqrt(3) * 0.48 * 20, connections: link('cb') },
    { id: 'cb', type: 'breaker', subtype: 'breaker', tag: 'CB', voltage: 480, tccId, connections: link('bus') },
    { id: 'bus', type: 'bus', subtype: 'Bus', kV: 0.48, enclosure: 'Box', gap: 32, working_distance: 455, electrode_config: 'VCB', enclosure_height: 508, enclosure_width: 508, enclosure_depth: 508, connections: [] }
  ] }] });
  setItem('tccSettings', { devices: [], settings: { [tccId]: { instantaneous: 5000 } } });
  const { bus } = await runArcFlash({ deviceCatalog: [byId(tccId)] });
  near(bus.calculationInputs.deviceClearingTimeSeconds ?? bus.clearingTime, 0.038, 0.06, 'arc flash clearing time');
}
console.log('Trip unit curve tests passed');
