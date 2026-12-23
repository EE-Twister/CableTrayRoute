/**
 * One list of load combinations. Three pages once gave one tray different answers (1.0W and 1.6W); they are one
 * page now, and this keeps its numbers and the printed list right.
 *
 * The tray of the UI review: 12 in wide, partly filled, 20 ft up, 115 mph, Exposure C, 15 lb/ft,
 * SDS 0.5 g, SD1 0.2 g, roof at 30 ft. By hand:
 *   Kz = 2.41 (20/2460)^(2/9.8) = 0.9023
 *   qz = 0.00256 x 0.9023 x 115^2 = 30.55 lb/ft2
 *   W  = 30.55 x 0.85 (Kd) x 0.85 (G) x 2.0 (Cf) x (6/12 of side) = 22.1 lb/ft
 *   LC-W1 = 1.2 x 15 = 18 lb/ft down and 1.0 x 22.1 = 22.1 lb/ft sideways
 *   Ev = 0.2 x 0.5 x 15 = 1.5 lb/ft
 *   Eh = 0.4 x 2.5 x 0.5 / 6 x (1 + 2 x 20/30) x 15 = 0.19444 x 15 = 2.92 lb/ft
 *   LC-S1 = 1.2 x 15 + 1.5 = 19.5 down, 2.92 sideways; LC-S2 = 0.9 x 15 - 1.5 = 12.0 down
 *   ASD D + 0.6W = 13.26 lb/ft sideways
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ASD_COMBINATIONS, LRFD_COMBINATIONS, OLD_WIND_MAP_SPEED_FACTOR, factorLoads, formulaWithoutSnow } from '../analysis/asceLoadCombinations.mjs';
import { calcStructuralCombinations } from '../analysis/structuralLoadCombinations.mjs';

const near = (actual, expected, label, tolerance = 0.011) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: expected ${expected}, got ${actual}`);

const structuralInputs = {
  trayWeight_lbs_ft: 3, cableWeight_lbs_ft: 12, windSpeed_mph: 115, windExposure: 'C', sds: 0.5, sd1: 0.2,
  riskCategory: 'II', height_ft: 20, buildingHeight_ft: 30, trayWidth_in: 12, sideHeight_in: 6, spanLength_ft: 12, fillLevel: 'partial',
};
const structural = calcStructuralCombinations(structuralInputs);

// 30.55 psf x 0.85 (Kd) x 0.85 (G) x 2.0 (Cf) on a 6 in side = 22.1 lb/ft, worked out in windLoad.test.mjs
assert.equal(structural.windLateral_lbs_ft, 22.1);
assert.equal(structural.governingLateral.demand_lbs_ft, 22.1);

const expected = {
  'LC-D1': [21, 0], 'LC-D2': [18, 0], 'LC-W1': [18, 22.1], 'LC-W2': [13.5, 22.1], 'LC-S1': [19.5, 2.92], 'LC-S2': [12, 2.92],
};
const applicable = structural.loadCombinations.filter(row => row.applicable);
assert.deepEqual(applicable.map(row => row.id), Object.keys(expected));
for (const row of applicable) {
  const [down, side] = expected[row.id];
  near(row.verticalDemand_lbs_ft, down, `${row.id} down`);
  near(row.lateralDemand_lbs_ft, side, `${row.id} sideways`);
  assert.match(row.standard, /^ASCE 7-22 /);
}

// Allowable stress design keeps 0.6W.
const asd = calcStructuralCombinations({ ...structuralInputs, designMethod: 'ASD' });
near(asd.governingLateral.demand_lbs_ft, 13.26, 'ASD wind');

// A speed from the old maps, brought to the new ones, gives the same load as 1.6W did: V^2 takes the 1.6.
near((90 * OLD_WIND_MAP_SPEED_FACTOR) ** 2, 1.6 * 90 ** 2, 'old map speed', 1e-6);

// Snow: 100 lb/ft on 15 lb/ft of tray. LC-S1 = 18 + 0.15 x 100 = 33 lb/ft, LC-D2 = 18 + 0.3 x 100 = 48 lb/ft.
const byId = id => LRFD_COMBINATIONS.find(item => item.id === id);
near(factorLoads(byId('LC-S1'), { D: 15, S: 100, Eh: 1 }).vertical, 33, 'snow beside seismic');
near(factorLoads(byId('LC-D2'), { D: 15, S: 100 }).vertical, 48, 'companion snow');
assert.equal(formulaWithoutSnow(byId('LC-D2')), '1.2D');
assert.equal(formulaWithoutSnow(byId('LC-S1')), '1.2D + Ev + Eh');

// Each formula says what its factors do.
for (const { id, formula, factors } of [...LRFD_COMBINATIONS, ...ASD_COMBINATIONS]) {
  const read = Object.fromEntries([...formula.matchAll(/([+−]?) ?([\d.]*)(D|Ev|Eh|S|W)\b/g)]
    .map(([, sign, number, load]) => [load, (sign === '−' ? -1 : 1) * (number === '' ? 1 : Number(number))]));
  assert.deepEqual({ D: 0, S: 0, W: 0, Eh: 0, Ev: 0, ...read }, { ...factors }, `${id} ${formula}`);
}

// The lists printed on the pages are the shared list.
const text = name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8').replace(/<\/?(?:strong|code|td|tr|li)>/g, ' ').replace(/[ \t]+/g, ' ');
for (const { id, formula } of [...LRFD_COMBINATIONS, ...ASD_COMBINATIONS]) {
  assert.ok(text('structuralcombinations.html').includes(`${id}: ${formula}`), `Load Combinations lists ${id} ${formula}`);
  assert.ok(text('docs/wind-load.md').includes(`${id} | ${formula} |`), `The guide lists ${id} ${formula}`);
}
for (const page of ['structuralcombinations.html', 'windload.html']) {
  assert.doesNotMatch(text(page), /1\.6 ?W/, page);
  assert.match(text(page), /ASCE 7-05 or earlier, multiply it by 1\.26/, page);
}
console.log('ASCE load combinations: all assertions passed');
