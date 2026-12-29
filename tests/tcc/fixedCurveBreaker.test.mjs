/** The generic "Eaton Series C 100A" breaker trips on Eaton's published 100 A F-frame band, whatever a project saved. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { scaleCurve } from '../../analysis/tccUtils.js';
import { dialOverrideKey, evaluateOperatingTime } from '../../analysis/tccAutoCoord.mjs';
import { describeSettingFields, settingsNote } from '../../analysis/tcc/settingFieldModel.mjs';

const devices = JSON.parse(fs.readFileSync(new URL('../../data/protectiveDevices.json', import.meta.url), 'utf8'));
const device = devices.find(item => item.id === 'eaton_seriesC_100');
const near = (actual, expected, what) => assert.ok(Math.abs(actual / expected - 1) < 0.02, `${what}: ${actual} s, Eaton ${expected} s`);

// Current, minimum and maximum time read from Eaton TC01200002E page 43 (600 V clearing), apart from the stored points.
const EATON = [[150, 110.01, 450.09], [200, 37.997, 149.99], [400, 4.422, 20.524], [600, 1.1266, 7.5143], [1000, 0.015061, 1.4593],
  [1600, 0.011679, 0.024997], [6000, null, 0.014193], [20000, null, 0.01232]];
const scaled = scaleCurve(device, {});
for (const [current, minimum, maximum] of EATON) {
  near(evaluateOperatingTime(scaled.maxCurve, current, { boundary: 'upper' }).time, maximum, `maximum at ${current} A`);
  if (minimum) near(evaluateOperatingTime(scaled.minCurve, current).time, minimum, `minimum at ${current} A`);
}
assert.equal(evaluateOperatingTime(scaled.maxCurve, 100, { boundary: 'upper' }).status, 'no-trip', 'it carries its rated current');
assert.equal(evaluateOperatingTime(scaled.minCurve, 5000).status, 'above-domain', 'no minimum time is made up below the chart');

// Settings saved while the entry was adjustable no longer move the curve.
const saved = { pickup: 80, time: 0.3, instantaneous: 900 };
assert.deepEqual(scaleCurve(device, saved), scaled);
assert.deepEqual(describeSettingFields(device, saved), []);
assert.match(settingsNote(device, []), /fixed/);
assert.equal(dialOverrideKey(device), null);
console.log('Fixed-curve breaker tests passed');
