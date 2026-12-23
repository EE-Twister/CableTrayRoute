/** Every sketch and chart of the sizing pages: no words over each other or cut off, from a phone to a wide screen. */
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { it } from 'node:test';
import { chartNode } from '../src/components/chartKit.mjs';
import { readSketchField, sketchNode } from '../src/components/inputSketch.mjs';
import { setUnitSystem } from '../units.js';
import { findLayoutProblems } from '../src/components/svgLayoutCheck.mjs';

const WIDTHS = [280, 320, 500, 640];
const folder = new URL('./helpers/sizingDrawings/', import.meta.url);
const files = readdirSync(folder).filter(name => name.endsWith('.mjs')).sort();
const all = (await Promise.all(files.map(name => import(new URL(name, folder).href)))).map(file => file.default);

/** The values of a sketch as the page reads them, from numbers and words in place of its inputs. */
const values = (fields, given) => Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, readSketchField(key, { ...field, input: undefined, value: given[key] })]));

for (const { charts = {}, sketches = {}, drawings = {} } of all) {
  for (const [name, draw] of Object.entries(drawings)) {
    it(`drawing: ${name}`, () => { for (const width of WIDTHS) assert.deepEqual(findLayoutProblems(draw({ width })), [], `${name} at ${width} px`); });
  }
  for (const [name, model] of Object.entries(charts)) {
    it(`chart: ${name}`, () => {
      assert.ok(model, 'there is something to draw');
      for (const width of WIDTHS) assert.deepEqual(findLayoutProblems(chartNode(model, { width })), [], `${name} at ${width} px`);
    });
  }
  for (const [name, { sketch, given }] of Object.entries(sketches)) for (const system of ['imperial', 'metric']) {
    it(`sketch: ${name}, ${system}`, () => {
      setUnitSystem(system);
      const { title, draw, fields } = sketch;
      for (const width of WIDTHS) {
        for (const [index, item] of [{}, ...given].entries()) assert.deepEqual(findLayoutProblems(sketchNode({ title, draw, width }, values(fields, item))), [], `${name}, case ${index}, at ${width} px`);
      }
    });
  }
}
