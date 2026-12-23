/** The words of the 3D pictures of Conduit Bend and Pull Cards don't lie on each other, and the example of Conduit Bend is a run that fits. */
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { runConduitBendSchedule } from '../analysis/conduitBendSchedule.mjs';
import { buildConduitRunVisualPath } from '../analysis/conduitBendVisualModel.mjs';
import { renderIsometricSvg } from '../src/utils/isometricSvg.js';

/** The box of each word, 7 px to a letter and 13 px high, leaving out the letters of the axes. */
const wordsOf = svg => [...svg.replace(/<g class="iso-axes"[\s\S]*?<\/g>/, '').matchAll(/<text[^>]* x="([-\d.]+)" y="([-\d.]+)">([^<]+)</g)]
  .map(([, x, y, text]) => ({ text, x: Number(x), y: Number(y), width: text.length * 7 }));
const overlaps = words => words.flatMap((a, index) => words.slice(index + 1)
  .filter(b => Math.abs(a.y - b.y) < 13 && a.x < b.x + b.width && b.x < a.x + a.width).map(b => `${a.text} on ${b.text}`));

it('keeps the words of marks at one place apart', () => {
  const at = (xFt, yFt = 0) => ({ xFt, yFt, zFt: 0 });
  const svg = renderIsometricSvg({
    segments: [{ id: 's', start: at(0), end: at(17, 12) }],
    markers: [['Start', at(0)], ['B1', at(8)], ['Example pull box', at(0, 1)], ['Wall A', at(0.2, 1)], ['Wall B', at(0, 1.2)]].map(([label, point]) => ({ id: label, label, point })),
    callouts: [{ label: '45° offset (counts as 90°) @ 8 ft', point: { ...at(8), zFt: 0.2 } }, { label: '90° @ 9 ft', point: at(9) }],
  });
  assert.equal(wordsOf(svg).length, 7);
  assert.deepEqual(overlaps(wordsOf(svg)), []);
});

it('shows an example of a conduit run that reaches its end', () => {
  const run = { label: 'Example run', tradeSize: 1, bends: [{ type: 'offset', dimension: 6, angle: 45 }, { type: '90', dimension: 24 }], layout: { end: { xFt: 17, yFt: 12.5, zFt: 0 } } };
  assert.deepEqual(buildConduitRunVisualPath(runConduitBendSchedule([run]).runs[0], run, 0).warnings, []);
});
