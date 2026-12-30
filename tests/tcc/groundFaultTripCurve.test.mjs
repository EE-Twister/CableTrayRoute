/** The ground-fault trips of the breakers follow the maker's chart, and are curves of their own on the Ground Fault Plane. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { scaleCurve } from '../../analysis/tccUtils.js';
import { evaluateOperatingTime, generateFaultCurrents, greedyCoordinateGFP } from '../../analysis/tccAutoCoord.mjs';
import { movedTripDials, tripSettings } from '../../analysis/tripUnitCurve.mjs';
import { describeCurveSource } from '../../analysis/tcc/curveSourceModel.mjs';
import { plottedDeviceDuty } from '../../analysis/tcc/plottedDutyModel.mjs';
import { describeSettingFields, refuseTypedSetting } from '../../analysis/tcc/settingFieldModel.mjs';
import { deviceQuickFilters } from '../../analysis/tcc/deviceFilters.mjs';
import { groundTripEntries } from '../../analysis/tcc/groundTripEntries.mjs';
import { mergeTripSettings } from '../../analysis/tcc/tripSettingsModel.mjs';
import { decodeProtectiveDeviceIndex } from '../../src/protectiveDevices/catalogLoader.mjs';
import { withGroundTrips } from '../../src/protectiveDevices/groundTrips.mjs';
import { createTccCatalogHydrator } from '../../src/protectiveDevices/tccCatalogHydrator.mjs';
import { withGroundFaultTrips } from '../../scripts/importGroundFaultTripCurves.mjs';

const read = name => JSON.parse(fs.readFileSync(new URL(`../../data/${name}.json`, import.meta.url), 'utf8'));
const [devices, readings, eatonPhase, index] = ['protectiveDevices', 'groundFaultTripCurves', 'eatonPowerDefenseTripCurves', 'protectiveDeviceIndex'].map(read);
const all = withGroundTrips(devices);
const byId = id => all.find(item => item.id === id);
const longest = (scaled, current) => evaluateOperatingTime(scaled.maxCurve, current, { boundary: 'upper' });
const shortest = (scaled, current) => evaluateOperatingTime(scaled.minCurve, current);
const near = (actual, expected, share, label) => assert.ok(Math.abs(actual / expected - 1) < share, `${label}: ${actual}, not ${expected}`);
const isRising = curve => curve.slice(1).every((point, i) => point.current >= curve[i].current && point.time <= curve[i].time * (1 + 1e-9));

assert.deepEqual(withGroundFaultTrips(devices, readings, eatonPhase), devices, 'run scripts/importGroundFaultTripCurves.mjs again');

const trips = all.filter(device => device.groundTripOf);
assert.deepEqual(['Schneider', 'ABB', 'Siemens', 'Eaton'].map(vendor => trips.filter(device => device.vendor.startsWith(vendor)).length), [40, 5, 12, 34]);
for (const device of trips) {
  const { id, settings, settingOptions, tripModel } = device;
  assert.equal(device.groundFault, true);
  assert.ok(byId(device.groundTripOf).groundFault !== true, `${device.groundTripOf} stays on the phase plane`);
  const source = describeCurveSource(device);
  assert.match(source.reference, /^(Schneider Electric 061[12]CT\d0?\d01|ABB 9AKK108468A0815|Siemens tripping curve 3VA6\d{3}, ground fault|Eaton TD0120\d\dEN, Power Defense frame \d, ground fault)/);
  assert.match(source.links[0].url, /^https:\/\/(download\.se\.com|library\.e\.abb\.com|cache\.industry\.siemens\.com|www\.eaton\.com)\//);
  assert.deepEqual(tripSettings(device), settings, `${id} starts at settings that it has`);
  // A dial with a range is tried at its ends and in the middle.
  const values = field => {
    const options = settingOptions[field];
    return Array.isArray(options) ? options.map(option => option.value ?? option) : [options.min, (options.min + options.max) / 2, options.max];
  };
  for (const pickup of values('pickup')) {
    for (const shortTimeDelay of values('shortTimeDelay')) {
      for (const shortTimeCurve of settingOptions.shortTimeCurve ? ['Flat', 'I2t'] : [undefined]) {
        const scaled = scaleCurve(device, { pickup, shortTimeDelay, shortTimeCurve });
        const label = `${id} at ${pickup} A, ${shortTimeDelay} s ${shortTimeCurve}`;
        assert.ok(isRising(scaled.minCurve) && isRising(scaled.maxCurve), `${label} runs down and to the right`);
        assert.equal(shortest(scaled, pickup * 0.84).status, 'no-trip', `${label} carries less than the pickup`);
        assert.equal(longest(scaled, pickup * 1.16).status === 'no-trip', false, `${label} trips above the pickup`);
        for (const current of generateFaultCurrents(pickup * 1.16, Math.min(tripModel.endA, pickup * 1.9), 8)) {
          assert.ok(shortest(scaled, current).time <= longest(scaled, current).time * 1.0001, `${label}, ${current} A`);
        }
      }
    }
  }
}

// 0611CT1001 page 298: the flat delays, and 0.4 s with I2t on, which falls with the square of the current to 1 x In.
{
  const device = byId('schneider_powerpact_l_600_ml56::ground');
  const flat = scaleCurve(device, { pickup: 120, shortTimeDelay: 0.4, shortTimeCurve: 'Flat' });
  near(shortest(flat, 3000).time, 0.35, 0.01, '0.4 off, shortest');
  near(longest(flat, 3000).time, 0.5, 0.01, '0.4 off, longest');
  const inverse = scaleCurve(device, { pickup: 120, shortTimeDelay: 0.4, shortTimeCurve: 'I2t' });
  near(shortest(inverse, 300).time, 0.3333 * 4, 0.01, '0.4 on, shortest at half of In');
  near(longest(inverse, 3000).time, 0.5, 0.01, '0.4 on, longest far above In');
  // There is no 0 s with I2t.
  assert.equal(scaleCurve(device, { shortTimeDelay: 0, shortTimeCurve: 'I2t' }).settings.shortTimeDelay, 0.1);
  assert.deepEqual(describeSettingFields(device, {}).filter(field => field.moves).map(field => field.label), ['Ground-fault pickup, Ig (A)', 'Ground-fault delay, tg (s)', 'Ground-fault curve']);
}
// Above 1,200 A the pickups are in A, and none is above the 1,200 A of NEC 230.95.
{
  const device = byId(trips.find(item => item.continuousCurrentA === 2000 && item.vendor.startsWith('Schneider')).id);
  assert.deepEqual([device.settingOptions.pickup.at(0), device.settingOptions.pickup.at(-1)].map(option => option.value ?? option), [500, 1200]);
}
// ABB: 0.8 x the delay - 0.02 s to 1.2 x + 0.025 s, up to 4 x In at a pickup of 0.25 x In.
{
  const scaled = scaleCurve(byId('abb_tmax_xt5_400_ekip_touch::ground'), { pickup: 100, shortTimeDelay: 0.25 });
  near(shortest(scaled, 800).time, 0.18, 0.001, 'shortest');
  near(longest(scaled, 800).time, 0.325, 0.001, 'longest');
  near(scaled.maxCurve.at(-1).current, 1600, 0.001, 'where the trip is switched off');
}

// Siemens 3VA6340: the sheet draws 0.2 s at 2 x Ig, and prints +/-10% for Ig, +30% with I2t and +10% without.
{
  const device = byId('siemens_3va6340_400_etu5_8::ground');
  const inverse = scaleCurve(device, { pickup: 80, shortTimeDelay: 0.2, shortTimeCurve: 'I2t' });
  near(shortest(inverse, 80).time, 0.8, 0.001, 'I2t, shortest at Ig');
  near(longest(inverse, 100).time, 0.2 * 2.56 * 1.3, 0.005, 'I2t, longest');
  for (const [scaled, label] of [[inverse, 'I2t'], [scaleCurve(device, { pickup: 80, shortTimeDelay: 0.2, shortTimeCurve: 'Flat' }), 'flat']]) {
    near(shortest(scaled, 5000).time, 0.2, 0.001, `${label}, shortest above 2 x Ig`);
    near(longest(scaled, 5000).time, 0.23, 0.001, `${label}, longest above 2 x Ig: at least 30 ms`);
    assert.equal(shortest(scaled, 71.9).status, 'no-trip');
    assert.equal(longest(scaled, 87.9).status, 'no-trip');
  }
  assert.deepEqual(tripSettings(device, { pickup: 900, shortTimeDelay: 2 }), { ...device.settings, pickup: 400, shortTimeDelay: 0.8 });
}
// Eaton TD012064EN page 20: 0.15 s with I2t from 0.45 x In up, and page 19: the flat delays. The PXR 20 has steps.
{
  const device = byId('eaton_pdg2_225_pxr20::ground');
  const inverse = scaleCurve(device, { pickup: 0.4 * 225, shortTimeDelay: 0.15, shortTimeCurve: 'I2t' });
  near(shortest(inverse, 0.45 * 225).time, 0.4441, 0.005, 'I2t, shortest');
  near(longest(inverse, 0.55 * 225).time, 0.4955, 0.005, 'I2t, longest');
  near(shortest(inverse, 3000).time, 0.09, 0.001, 'I2t, shortest above In');
  near(longest(inverse, 3000).time, 0.15, 0.001, 'I2t, longest above In');
  const flat = scaleCurve(device, { pickup: 45, shortTimeDelay: 0.15, shortTimeCurve: 'Flat' });
  near(shortest(flat, 3000).time, 0.09, 0.001, 'flat, shortest');
  near(longest(flat, 3000).time, 0.18, 0.001, 'flat, longest');
  assert.equal(scaleCurve(device, { shortTimeDelay: 1, shortTimeCurve: 'I2t' }).settings.shortTimeDelay, 0.3);
  // A pickup of 1 x In is where the line is flat already.
  near(shortest(scaleCurve(device, { pickup: 225, shortTimeDelay: 0.3, shortTimeCurve: 'I2t' }), 0.91 * 225).time, 0.24, 0.001, 'I2t at 1 x In');
}
// Eaton frame 6 gives the pickup in multiples of 1,200 A at every rating, and the PXR 25 has ranges.
{
  const device = byId('eaton_pdg6_2500_pxr25::ground');
  assert.deepEqual([device.settingOptions.pickup.min, device.settingOptions.pickup.max], [240, 1200]);
  const scaled = scaleCurve(device, { pickup: 240, shortTimeDelay: 0.067, shortTimeCurve: 'I2t' });
  near(shortest(scaled, 217).time, 0.0335 * (1200 / 217) ** 2, 0.001, '0.067 s, shortest');
  near(longest(scaled, 20000).time, 0.0804, 0.001, '0.067 s, longest above 1,200 A');
  // The range starts between two of its 10 ms steps, and the round ones can be typed.
  const delay = describeSettingFields(device, {}).find(field => field.field === 'shortTimeDelay');
  assert.deepEqual(['0.067', '0.1', '0.35', '0.105'].map(text => refuseTypedSetting(delay, text) === ''), [true, true, true, false]);
  // Dragging keeps the 10 ms steps, and does not go below the shortest delay.
  assert.deepEqual([0.347, 0.01].map(delay => movedTripDials(device, { pickup: 600, shortTimeCurve: 'Flat' }, delay).shortTimeDelay), [0.35, 0.1]);
}
// Only a trip unit with the ground-fault trip has one.
assert.equal(devices.find(device => device.catalogNumber === 'PJA36080U33AYP').groundTrip, undefined);
for (const number of ['PDF53M1200E2MN', 'PDG23K0100P2MJ', '3VA6440-6JP31-2AA0', '3VA6340-5KP31-0AA0', '3VA6325-6HN31-0AA0']) {
  assert.equal(devices.find(device => device.catalogNumber === number).groundTrip, undefined, number);
}
for (const number of ['PDF53M1200E3MN', 'PDG23G0225P3MN', '3VA6225-7KQ31-0AA0']) assert.ok(devices.find(device => device.catalogNumber === number).groundTrip, number);
assert.ok(devices.filter(device => /ETU350|3VA6712|3VA6920/.test(device.name)).every(device => !device.groundTrip));

// The index says which breakers have one, and the trip is loaded with the breaker.
{
  const light = decodeProtectiveDeviceIndex(index);
  assert.deepEqual(light.filter(device => device.hasGroundTrip).map(device => device.id), devices.filter(device => device.groundTrip).map(device => device.id));
  const id = 'schneider_powerpact_l_600_ml56';
  let library = withGroundTrips(light);
  assert.equal(library.find(device => device.id === `${id}::ground`).hasCurve, true);
  const asked = [];
  const hydrate = createTccCatalogHydrator({
    catalog: { loadDevices: async ids => { asked.push(...ids); return devices.filter(device => ids.includes(device.id)); } },
    getLibraryDevices: () => library, setLibraryDevices: next => { library = next; },
    getBaseDevices: () => light, setBaseDevices: () => {}, getReviews: () => ({}), mergeReview: device => device,
    getDeviceEntries: () => [], assess: () => null
  });
  await hydrate([`${id}::ground`]);
  assert.deepEqual(asked, [id]);
  assert.deepEqual(library.find(device => device.id === `${id}::ground`), byId(`${id}::ground`));
}

// The ground-fault trips are coordinated with each other, not with the phase trips. The upstream delay is raised.
{
  const entry = (id, overrides) => ({ id, device: byId(id), overrides });
  const chain = [entry('schneider_powerpact_h_100_ml56::ground', { pickup: 20, shortTimeDelay: 0.1 }), entry('schneider_powerpact_l_600_ml56::ground', { pickup: 300, shortTimeDelay: 0.1 })];
  const result = greedyCoordinateGFP(chain, 3000, { margin: 0.05 });
  assert.equal(result.error, undefined);
  assert.equal(result.allCoordinated, true);
  assert.deepEqual(result.results.map(item => item.timeDial), [0.1, 0.3]);
  assert.ok(greedyCoordinateGFP([chain[0], entry('schneider_powerpact_l_600_ml56', {})], 3000).error, 'a phase trip is refused');
}

// The settings of the ground-fault trip of a One-Line breaker are its own, and its rating is not checked twice.
{
  const device = byId('schneider_powerpact_l_600_ml56::ground');
  const breaker = { uid: 'component:cb1', kind: 'component', name: 'CB-1', componentId: 'cb1', baseDeviceId: device.groundTripOf, baseDevice: byId(device.groundTripOf) };
  const other = { ...breaker, uid: 'component:cb2', componentId: 'cb2', baseDeviceId: 'abb_tmax_160' };
  const trip = groundTripEntries([breaker, other], all, { chartSettings: { 'ground:cb1': { pickup: 240 } } });
  assert.deepEqual(trip.map(item => [item.uid, item.name, item.overrideSource.pickup]), [['ground:cb1', 'CB-1, ground-fault trip', 240]]);
  const [entry] = trip;
  // The picker starts with the devices around the chosen breaker, and its ground-fault trip is one of them.
  const list = [breaker, other, entry];
  const filters = deviceQuickFilters({ deviceEntries: list, deviceMap: new Map(list.map(item => [item.uid, item])), contextRelationshipMap: new Map([[breaker.uid, 'selected']]), getLibraryAssessment: () => null });
  assert.equal(filters[0].count, 2);
  assert.deepEqual(list.filter(filters[0].predicate), [breaker, entry]);
  const merged = mergeTripSettings({}, [{ entry, overrides: { pickup: 300 } }]);
  assert.deepEqual(Object.keys(merged.chartSettings), ['ground:cb1']);
  assert.deepEqual(plottedDeviceDuty({ selection: entry, scaled: {} }), { violation: null, unchecked: null });
}
// Delays with a range are raised in the same way.
{
  const entry = (id, overrides) => ({ id, device: byId(id), overrides });
  const chain = [entry('siemens_3va6110_100_etu5_8::ground', { pickup: 20, shortTimeDelay: 0.1 }), entry('eaton_pdg5_1200_pxr25::ground', { pickup: 600, shortTimeDelay: 0.1 })];
  const result = greedyCoordinateGFP(chain, 10000, { margin: 0.05 });
  assert.equal(result.allCoordinated, true);
  const delay = result.results[1].timeDial;
  assert.ok(delay * 0.8 - 0.13 >= 0.0499 && delay < 0.3, `${delay} s`);
}
console.log('Ground-fault trip curve tests passed');
