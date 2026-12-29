/** The Bussmann 400 A and Mersen 200 A fuses open on their makers' melting curves, with the allowances their notes name. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { scaleCurve } from '../../analysis/tccUtils.js';
import { evaluateOperatingTime } from '../../analysis/tccAutoCoord.mjs';
import { describeCurveSource } from '../../analysis/tcc/curveSourceModel.mjs';

const devices = JSON.parse(fs.readFileSync(new URL('../../data/protectiveDevices.json', import.meta.url), 'utf8'));
// `melt` holds [current in A, melting time in s], read from each maker's chart.
const FUSES = [{
  id: 'bussmann_lpsrksp_400',
  source: /Eaton Technical Data 1002 .* page 3/,
  melt: [[800, 256], [1000, 136], [1500, 44.4], [2000, 18], [3000, 1.54], [4000, 0.247], [5000, 0.0495]],
  carries: [400, 440, 600],
}, {
  id: 'mersen_trs200r',
  source: /Mersen .* 27424 .*1261/,
  melt: [[400, 173], [600, 50.7], [1000, 12.8], [1800, 1.09], [2000, 0.626], [3000, 0.0792], [3600, 0.0324]],
  carries: [200, 220, 300],
}];

for (const { id, source, melt, carries } of FUSES) {
  const fuse = devices.find(device => device.id === id);
  const { minCurve, maxCurve } = scaleCurve(fuse, {});
  const clears = current => evaluateOperatingTime(maxCurve, current, { boundary: 'upper' });
  for (const [current, time] of melt) {
    const clearing = clears(current).time;
    const minimum = evaluateOperatingTime(minCurve, current).time;
    assert.ok(Math.abs(clearing / (time * 1.1 + 0.004) - 1) < 0.04, `${id} clearing at ${current} A: ${clearing}`);
    assert.ok(Math.abs(minimum / (time * 0.9) - 1) < 0.04, `${id} minimum at ${current} A: ${minimum}`);
  }
  carries.forEach(current => assert.equal(clears(current).status, 'no-trip', `${id} carries ${current} A`));
  assert.ok(Math.abs(clears(100000).time - 0.015) < 0.0005, `${id} is held flat above the chart`);
  for (const curve of [minCurve, maxCurve]) {
    curve.slice(1).forEach((point, i) => assert.ok(point.current >= curve[i].current && point.time <= curve[i].time));
  }
  // A rating saved by an older project does not move the curve.
  assert.deepEqual(scaleCurve(fuse, { ampRating: 100 }).maxCurve, maxCurve);
  const described = describeCurveSource(fuse);
  assert.match(described.reference, source);
  assert.match(described.note, /IEEE 1584-2018.*assumption/);
}
console.log('Published fuse curve tests passed');
