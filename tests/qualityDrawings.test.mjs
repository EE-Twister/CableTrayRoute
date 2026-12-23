/**
 * The drawings of the harmonics, inverter, protection check and insulation pages: no word overlaps another, is cut off
 * or has a line through it, at four widths, with nothing entered, usual values and extreme ones.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildThreePhaseConductors, distanceBelowField, fieldProfile } from '../analysis/emf.mjs';
import { chartNode } from '../src/components/chartKit.mjs';
import { readSketchField, sketchNode } from '../src/components/inputSketch.mjs';
import { findLayoutProblems } from '../src/components/svgLayoutCheck.mjs';
import * as emf from '../src/quality/emfDrawing.mjs';

const WIDTHS = [280, 320, 500, 640];
const texts = node => (typeof node === 'string' ? node : node ? (node.children || []).map(texts).join(node.tag === 'text' ? '' : '\n') : '');

function valuesOf(fields, given) {
  return Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, readSketchField(key, { ...field, input: undefined, value: given[key] })]));
}
function checkSketch({ title, draw, fields }, given) {
  for (const width of WIDTHS) assert.deepEqual(findLayoutProblems(sketchNode({ title, draw, width }, valuesOf(fields, given))), [], `${width} px, ${JSON.stringify(given)}`);
  return texts(sketchNode({ title, draw, width: 640 }, valuesOf(fields, given)));
}
function checkChart(model) {
  for (const width of WIDTHS) assert.deepEqual(findLayoutProblems(chartNode(model, { width })), [], `${model.title} at ${width} px`);
  return texts(chartNode(model, { width: 640 }));
}

describe('magnetic field', () => {
  const usual = { current: 100, sets: 1, trayWidth: 12, cable: 1, distance: 36, height: 24 };
  it('draws the tray, the point and both distances', () => {
    const words = checkSketch(emf, usual);
    ['1 set, 100 A each', '12 in', '36 in', '24 in'].forEach(text => assert.ok(words.includes(text), text));
  });
  it('stays readable with nothing entered and with extreme values', () => {
    assert.match(checkSketch(emf, {}), /\? in/);
    checkSketch(emf, { ...usual, sets: 20, current: 20000, trayWidth: 48, cable: 6, distance: 0, height: 0 });
    checkSketch(emf, { ...usual, sets: 12, current: 123456.7, trayWidth: 1, cable: 0.1, distance: 5000, height: 900 });
  });
  it('charts the field with both limits', () => {
    for (const amps of [100, 20000]) {
      const profile = fieldProfile(buildThreePhaseConductors(amps, 1, 0.3048, 0.0254), 0.3048, Array.from({ length: 121 }, (_, i) => i * 0.0254), 0.6096);
      assert.match(checkChart(emf.profileModel({ profile, distanceIn: 36, publicLimit: 200, workLimit: 1000 })), /Public 200 µT/);
    }
  });
  it('finds where the field falls to a limit', () => {
    // Far from three phases 1 in apart the field falls with the square of the distance. The point found must be on the
    // limit, one inch nearer above it, and everything farther below it.
    const conductors = buildThreePhaseConductors(20000, 1, 0.3048, 0.0254);
    const edge = distanceBelowField(conductors, 0.3048, 200, 0.6096);
    const at = metres => fieldProfile(conductors, 0.3048, [metres], 0.6096)[0].bRms_uT;
    assert.ok(Math.abs(at(edge) - 200) < 0.01, `${at(edge)}`);
    assert.ok(at(edge - 0.0254) > 200 && at(edge + 0.5) < 200);
    assert.equal(distanceBelowField(buildThreePhaseConductors(100, 1, 0.3048, 0.0254), 0.3048, 200, 0.6096), 0);
  });
});
