/** The drawings and charts of the safety pages at four widths: no words that overlap, are cut off or have a line through them. */
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { readSketchField, sketchNode } from '../src/components/inputSketch.mjs';
import { findLayoutProblems } from '../src/components/svgLayoutCheck.mjs';
import { runLightingStudy } from '../analysis/lighting.mjs';
import { chartNode } from '../src/components/chartKit.mjs';
import { lightAlongPath, lightMapNode } from '../src/safety/lightLevels.mjs';
import { drawLightingRoom } from '../src/safety/lightingSketch.mjs';
import { shareHue, shownCheck, voltageScaleNode } from '../src/safety/groundVoltageScale.mjs';
import { drawAnodes } from '../src/safety/anodeSketch.mjs';
import { coverageChart } from '../src/safety/anodeCoverage.mjs';
import { runCathodicProtectionAnalysis } from '../src/studies/cp/analysisEngine.js';
import { METAL_SERIES } from '../analysis/dissimilarMetalsModel.mjs';
import { metalScaleNode } from '../src/safety/metalScale.mjs';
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

it('draws a room with its luminaires', () => {
  const room = (length, width, ceiling, mounting, plane, count) => ({ length: [length, 'ft'], width: [width, 'ft'], ceiling: [ceiling, 'ft'], mounting: [mounting, 'ft'], plane: [plane, 'ft'], count: [count] });
  for (const given of [room(60, 10, 9, 9, 0, 6), room(12, 300, 14.25, 8, 2.5, 40), room('', '', '', '', '', ''), room(99999, 0.5, 200, 3, 5, 100000), room(-4, 'x', 0, 0, 0, 0)]) checkSketch('room', drawLightingRoom(), given);
  checkSketch('entered', drawLightingRoom({ positions: () => [{ x: -5, y: 2 }, { x: 30, y: 5 }] }), room(60, 10, 9, 9, 0, 6));
});

it('draws the light on the floor and along the path', () => {
  const say = { light: value => `${Number((value * 10.764).toPrecision(3))} lx`, distance: value => `${value} ft` };
  for (const [length, width, count, lumens] of [[60, 10, 6, 1600], [400, 6, 2, 900], [8, 90, 1, 200000], [30, 30, 9, 3000]]) {
    const { pointEstimate } = runLightingStudy({ roomLengthFt: length, roomWidthFt: width, mountingHeightFt: 9, workplaneHeightFt: 0, numFixtures: count, lumensPerFixture: lumens });
    for (const screen of WIDTHS) {
      assert.deepEqual(findLayoutProblems(lightMapNode(pointEstimate, { length, width }, { width: screen, say })), [], `map of ${length} x ${width} at ${screen}`);
      assert.deepEqual(findLayoutProblems(chartNode(lightAlongPath(pointEstimate, { length, width }), { width: screen })), [], `path of ${length} x ${width} at ${screen}`);
    }
  }
});

it('draws the scale of the ground grid map, and red only from the limit on', () => {
  for (const [Em, Etouch, Es, Estep] of [[900, 700, 300, 2300], [1, 700, 2, 2300], [99999, 150, 88888, 500], [600, 700, 2299, 2300]]) {
    for (const chosen of ['governing', 'touch', 'step']) {
      const node = voltageScaleNode(shownCheck({ Em, Etouch, Es, Estep }, chosen), { x: 10, y: 14, width: 492 });
      assert.deepEqual(findLayoutProblems({ tag: 'svg', attrs: { viewBox: '0 0 520 110' }, children: [node] }), [], `${chosen}: ${Em} of ${Etouch}`);
    }
  }
  assert.equal(shownCheck({ Em: 600, Etouch: 700, Es: 2299, Estep: 2300 }).kind, 'step', 'the one closer to its limit');
  assert.deepEqual([0, 0.5, 1, 1.4].map(shareHue), [145, 48, 0, 0]);
  assert.ok(shareHue(0.99) > 0);
});

it('draws the pipe, the tank and their anodes', () => {
  const feet = value => `${Number(value.toPrecision(4))} ft`;
  const given = (count, spacing, distance, depth, length, od) => ({ count: [count], spacing: [spacing, 'ft'], distance: [distance, 'ft'], depth: [depth, 'ft'], ...(length === undefined ? {} : { length: [length, 'ft'], od: [od, 'in'] }) });
  for (const asset of ['pipe', 'tank', 'other']) {
    for (const item of [given(10, 100, 10, 6, 1000, 12), given(1, 1, 1, 1, 1, 1), given('', '', '', '', '', ''), given(100000, 123456, 12345.6, 9999, 1234567, 144), given(-3, 'x', 0, -1)]) checkSketch(asset, drawAnodes({ asset: () => asset, rowLength: feet }), item);
  }
});

it('draws where along the pipe the protection falls short', () => {
  const input = { assetType: 'pipe', pipeMaterial: 'carbon-steel', soilResistivityOhmM: 100, soilPh: 7, moistureCategory: 'moderate', coatingModelType: 'fixed', coatingBreakdownFactor: 0.2, surfaceAreaM2: 46, currentDensityMethod: 'table', modeledReferencePotentialMv: -1000, anodeCapacityAhPerKg: 780, anodeUtilization: 0.85, designFactor: 1.1, availabilityFactor: 0.95, targetLifeYears: 20, installedMassKg: 226, anodeTypeSystem: 'galvanic', numberOfAnodes: 10, anodeSpacingM: 30, anodeDistanceToStructureM: 3, anodeBurialDepthM: 1.8, zoneResistivityOhmM: [], criteriaEvidenceEnabled: false, nearbyForeignStructures: 'none', dcTractionSystem: 'none', knownInterferenceSources: 'none', mitigationProfile: 'baseline', mitigationActions: [] };
  for (const more of [{}, { modeledReferencePotentialMv: null }, { zoneResistivityOhmM: [10, 900, 50] }, { numberOfAnodes: 1 }, { numberOfAnodes: 60, modeledReferencePotentialMv: -300 }]) {
    const chart = coverageChart(runCathodicProtectionAnalysis({ ...input, ...more }), { distance: metres => metres / 0.3048, unit: 'ft' });
    WIDTHS.forEach(width => assert.deepEqual(findLayoutProblems(chartNode(chart, { width })), [], `${JSON.stringify(more)} at ${width}`));
  }
});

it('draws any two metals on the scale', () => {
  const metals = Object.keys(METAL_SERIES);
  metals.forEach(primary => metals.forEach(secondary => WIDTHS.forEach(width => assert.deepEqual(findLayoutProblems(metalScaleNode({ primary, secondary }, { width })), [], `${primary} and ${secondary} at ${width}`))));
});
