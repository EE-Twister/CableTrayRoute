/** The generic ABB, Schneider and Mitsubishi breakers trip on their makers' published bands, whatever a project saved. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { scaleCurve } from '../../analysis/tccUtils.js';
import { dialOverrideKey, evaluateOperatingTime } from '../../analysis/tccAutoCoord.mjs';
import { describeSettingFields, settingsNote } from '../../analysis/tcc/settingFieldModel.mjs';
import { describeCurveSource } from '../../analysis/tcc/curveSourceModel.mjs';

const devices = JSON.parse(fs.readFileSync(new URL('../../data/protectiveDevices.json', import.meta.url), 'utf8'));
// Current in A, then the minimum and maximum time in s read from the maker's chart.
const PUBLISHED = {
  abb_tmax_160: { reference: /ABB .*1SDC210004 · D0202 · page 4\/6/, times: [[320, 24, 311], [480, 7.9, 105], [640, 3.94, 57]], magnetic: [1280, 1920] },
  schneider_nsx100: { reference: /LVPED217032EN .* page H-6/, times: [[200, 74, 691], [300, 19.8, 210], [400, 9.5, 108]], magnetic: [640, 960] },
  mitsubishi_ws_225: { reference: /Mitsubishi .* Y-0720F · page 154/, times: [[450, 57.64, 361.6], [900, 11.15, 58.1], [1800, 3.327, 14.66]], magnetic: [2536, 3812] }
};
for (const [id, { reference, times, magnetic: [low, high] }] of Object.entries(PUBLISHED)) {
  const device = devices.find(item => item.id === id);
  const { minCurve, maxCurve } = scaleCurve(device, {});
  const longest = current => evaluateOperatingTime(maxCurve, current, { boundary: 'upper' });
  const shortest = current => evaluateOperatingTime(minCurve, current);
  for (const [current, minimum, maximum] of times) {
    assert.ok(Math.abs(shortest(current).time / minimum - 1) < 0.04, `${id} minimum at ${current} A: ${shortest(current).time}`);
    assert.ok(Math.abs(longest(current).time / maximum - 1) < 0.04, `${id} maximum at ${current} A: ${longest(current).time}`);
  }
  assert.equal(longest(device.ampRating).status, 'no-trip', `${id} carries its rated current`);
  assert.ok(shortest(low * 0.98).time > 0.5 && longest(high * 0.98).time > 1, `${id} waits below its magnetic trip`);
  assert.ok(longest(high * 1.02).time < 0.05, `${id} trips at once above its magnetic trip`);
  assert.ok(longest(device.interruptRating * 1000 * 0.99).time < 0.021, `${id} has a time up to its interrupting rating`);
  for (const curve of [minCurve, maxCurve]) {
    curve.slice(1).forEach((point, i) => assert.ok(point.current >= curve[i].current && point.time <= curve[i].time, `${id} runs down and to the right`));
  }

  // Settings saved while the entry was adjustable no longer move the curve.
  const saved = { pickup: 80, time: 0.4, instantaneous: 900 };
  assert.deepEqual(scaleCurve(device, saved), scaleCurve(device, {}));
  assert.deepEqual(describeSettingFields(device, saved), []);
  assert.match(settingsNote(device, []), /fixed/);
  assert.equal(dialOverrideKey(device), null);

  const source = describeCurveSource(device);
  assert.match(source.reference, reference);
  assert.equal(source.links.length, 1);
}
assert.match(settingsNote(devices.find(item => item.id === 'abb_tmax_160'), []), /goes down to 112 A/);
assert.match(settingsNote(devices.find(item => item.id === 'mitsubishi_ws_225'), []), /nothing to set/);
console.log('Published breaker curve tests passed');
