/** The drawings and charts of the safety pages at four widths: no words that overlap, are cut off or have a line through them. */
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { readSketchField, sketchNode } from '../src/components/inputSketch.mjs';
import { findLayoutProblems } from '../src/components/svgLayoutCheck.mjs';
import { drawBessDistances } from '../src/safety/bessDistanceSketch.mjs';

const WIDTHS = [280, 320, 500, 640];
/** Values as the page's fields give them: { depth: [2, 'ft'] }. A blank is ''. */
const values = given => Object.fromEntries(Object.entries(given).map(([key, [value, unit = '', more = {}]]) => [key, readSketchField(key, { label: key, unit, value, ...more })]));
const checkSketch = (name, draw, given) => WIDTHS.forEach(width => {
  assert.deepEqual(findLayoutProblems(sketchNode({ title: name, draw, width }, values(given))), [], `${name} at ${width} px with ${JSON.stringify(given)}`);
});

it('draws the battery and what stands nearby', () => {
  const feet = value => `${Math.round((value / 0.3048) * 100) / 100} ft`;
  const things = [['a', 'Control building with the long name', 'occupied_building'], ['b', '', 'property_line'], ['c', 'Transformer T-1', 'ignition_source']].map(([key, name, type]) => ({ key, name, type }));
  for (const distances of [['2', '12', '0.9'], ['', '', ''], ['0', '9000', '0.0001'], ['-3', 'x', '3']]) {
    const given = Object.fromEntries(distances.map((value, index) => ['abc'[index], [value, 'm']]));
    checkSketch('distances', drawBessDistances({ things: () => things, measure: feet }), { kwh: ['123456', 'kWh'], ...given });
  }
  checkSketch('nothing nearby', drawBessDistances({ things: () => [], measure: feet }), { kwh: ['', 'kWh'] });
});
