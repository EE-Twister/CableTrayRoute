/** The ground-fault trips of the breakers follow the maker's chart, and are curves of their own on the Ground Fault Plane. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { scaleCurve } from '../../analysis/tccUtils.js';
import { evaluateOperatingTime, generateFaultCurrents, greedyCoordinateGFP } from '../../analysis/tccAutoCoord.mjs';
import { tripSettings } from '../../analysis/tripUnitCurve.mjs';
import { describeCurveSource } from '../../analysis/tcc/curveSourceModel.mjs';
import { plottedDeviceDuty } from '../../analysis/tcc/plottedDutyModel.mjs';
import { describeSettingFields } from '../../analysis/tcc/settingFieldModel.mjs';
import { deviceQuickFilters } from '../../analysis/tcc/deviceFilters.mjs';
import { groundTripEntries } from '../../analysis/tcc/groundTripEntries.mjs';
import { mergeTripSettings } from '../../analysis/tcc/tripSettingsModel.mjs';
import { decodeProtectiveDeviceIndex } from '../../src/protectiveDevices/catalogLoader.mjs';
import { withGroundTrips } from '../../src/protectiveDevices/groundTrips.mjs';
import { createTccCatalogHydrator } from '../../src/protectiveDevices/tccCatalogHydrator.mjs';
import { withGroundFaultTrips } from '../../scripts/importGroundFaultTripCurves.mjs';

const read = name => JSON.parse(fs.readFileSync(new URL(`../../data/${name}.json`, import.meta.url), 'utf8'));
const [devices, readings, index] = [read('protectiveDevices'), read('groundFaultTripCurves'), read('protectiveDeviceIndex')];
const all = withGroundTrips(devices);
const byId = id => all.find(item => item.id === id);
const longest = (scaled, current) => evaluateOperatingTime(scaled.maxCurve, current, { boundary: 'upper' });
const shortest = (scaled, current) => evaluateOperatingTime(scaled.minCurve, current);
const near = (actual, expected, share, label) => assert.ok(Math.abs(actual / expected - 1) < share, `${label}: ${actual}, not ${expected}`);
const isRising = curve => curve.slice(1).every((point, i) => point.current >= curve[i].current && point.time <= curve[i].time * (1 + 1e-9));

assert.deepEqual(withGroundFaultTrips(devices, readings), devices, 'run scripts/importGroundFaultTripCurves.mjs again');

const trips = all.filter(device => device.groundTripOf);
assert.equal(trips.length, 45);
for (const device of trips) {
  const { id, settings, settingOptions, tripModel } = device;
  assert.equal(device.groundFault, true);
  assert.ok(byId(device.groundTripOf).groundFault !== true, `${device.groundTripOf} stays on the phase plane`);
  const source = describeCurveSource(device);
  assert.match(source.reference, /^(Schneider Electric 061[12]CT\d0?\d01|ABB 9AKK108468A0815)/);
  assert.match(source.links[0].url, /^https:\/\/(download\.se\.com|library\.e\.abb\.com)\//);
  assert.deepEqual(tripSettings(device), settings, `${id} starts at settings that it has`);
  const values = field => settingOptions[field].map(option => option.value ?? option);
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
  const device = byId(trips.find(item => item.continuousCurrentA === 2000).id);
  assert.deepEqual([device.settingOptions.pickup.at(0), device.settingOptions.pickup.at(-1)].map(option => option.value ?? option), [500, 1200]);
}
// ABB: 0.8 x the delay - 0.02 s to 1.2 x + 0.025 s, up to 4 x In at a pickup of 0.25 x In.
{
  const scaled = scaleCurve(byId('abb_tmax_xt5_400_ekip_touch::ground'), { pickup: 100, shortTimeDelay: 0.25 });
  near(shortest(scaled, 800).time, 0.18, 0.001, 'shortest');
  near(longest(scaled, 800).time, 0.325, 0.001, 'longest');
  near(scaled.maxCurve.at(-1).current, 1600, 0.001, 'where the trip is switched off');
}

// Only a trip unit with the ground-fault trip has one.
assert.equal(devices.find(device => device.catalogNumber === 'PJA36080U33AYP').groundTrip, undefined);
assert.ok(devices.filter(device => /ETU|PXR/.test(device.tripUnitModel || '')).every(device => !device.groundTrip));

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
console.log('Ground-fault trip curve tests passed');
