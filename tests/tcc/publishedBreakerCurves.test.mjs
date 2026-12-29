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
  // The shaded band follows both lines down the magnetic trip instead of cutting the corner.
  const { envelope } = scaleCurve(device, {});
  for (const [amps, edge, curve] of [[low, 'minTime', minCurve], [high, 'maxTime', maxCurve]]) {
    const drop = envelope.filter(point => Math.abs(point.current - amps) < 1).map(point => point[edge]);
    const ends = curve.filter(point => Math.abs(point.current - amps) < 1).map(point => point.time);
    assert.ok(drop[0] > 0.3 && drop.at(-1) < 0.05, `${id} band drops at ${amps} A`);
    assert.deepEqual(drop, [Math.max(...ends), Math.min(...ends)]);
  }
  for (const edge of ['minTime', 'maxTime']) {
    envelope.slice(1).forEach((point, i) => assert.ok(point[edge] <= envelope[i][edge], `${id} band never rises at ${point.current} A`));
  }
  for (const curve of [minCurve, maxCurve]) {
    curve.slice(1).forEach((point, i) => assert.ok(point.current >= curve[i].current && point.time <= curve[i].time, `${id} runs down and to the right`));
  }

  // Settings saved while the entry was adjustable no longer move the curve, apart from the overload dial.
  assert.deepEqual(scaleCurve(device, { time: 0.4, instantaneous: 900 }), scaleCurve(device, {}));
  assert.equal(dialOverrideKey(device), null);

  const source = describeCurveSource(device);
  assert.match(source.reference, reference);
  assert.equal(source.links.length, 1);
}

// Mitsubishi has nothing to set.
const fixed = devices.find(item => item.id === 'mitsubishi_ws_225');
assert.deepEqual(scaleCurve(fixed, { pickup: 125 }), scaleCurve(fixed, {}));
assert.deepEqual(describeSettingFields(fixed, { pickup: 125 }), []);
assert.match(settingsNote(fixed, []), /nothing to set/);

// ABB and Schneider have an overload dial from 0.7 to 1 x In. The makers draw the time against multiples of the dial.
for (const [id, rating, reach] of [['abb_tmax_160', 160, 8], ['schneider_nsx100', 100, 6.4]]) {
  const device = devices.find(item => item.id === id);
  const [low, high] = PUBLISHED[id].magnetic;
  const [field, ...others] = describeSettingFields(device, {});
  assert.equal(others.length, 0);
  assert.deepEqual([field.kind, field.moves, field.range.min, field.range.max], ['range', true, rating * 0.7, rating]);
  assert.match(settingsNote(device, [field]), /magnetic trip is fixed/);
  const top = scaleCurve(device, {});
  const at = pickup => scaleCurve(device, { pickup });
  for (const dial of [0.7, 0.85]) {
    const scaled = at(rating * dial);
    assert.equal(scaled.settings.pickup, rating * dial);
    for (const multiple of [1.5, 3, reach * 0.95]) {
      for (const [curve, boundary] of [['minCurve', 'lower'], ['maxCurve', 'upper']]) {
        const moved = evaluateOperatingTime(scaled[curve], multiple * rating * dial, { boundary }).time;
        const full = evaluateOperatingTime(top[curve], multiple * rating, { boundary }).time;
        assert.ok(Math.abs(moved / full - 1) < 0.002, `${id} ${curve} at ${multiple} x a ${dial} dial: ${moved}, ${full}`);
      }
    }
    // The magnetic trip does not follow the dial.
    const longest = current => evaluateOperatingTime(scaled.maxCurve, current, { boundary: 'upper' }).time;
    assert.ok(evaluateOperatingTime(scaled.minCurve, low * 0.98).time > 0.2 && longest(high * 0.98) > 1);
    assert.equal(longest(high * 1.05), evaluateOperatingTime(top.maxCurve, high * 1.05, { boundary: 'upper' }).time);
    for (const curve of [scaled.minCurve, scaled.maxCurve]) {
      curve.slice(1).forEach((point, i) => assert.ok(point.current >= curve[i].current && point.time <= curve[i].time));
    }
  }
  // A saved setting outside the dial is held to its end.
  assert.deepEqual(at(rating * 0.5), at(rating * 0.7));
  assert.deepEqual(at(rating * 2), top);
}
console.log('Published breaker curve tests passed');
