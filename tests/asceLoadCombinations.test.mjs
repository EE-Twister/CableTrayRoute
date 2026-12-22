/**
 * One tray, three pages, one answer. Structural Load Combinations used 1.0W while Seismic + Wind
 * and Load Combinations used 1.6W, the factor for the older wind maps.
 *
 * The tray of the UI review: 12 in wide, partly filled, 20 ft up, 115 mph, Exposure C, 15 lb/ft,
 * SDS 0.5 g, SD1 0.2 g, roof at 30 ft. By hand:
 *   Kz = 2.01 (20/900)^(2/9.5) = 0.9019
 *   qz = 0.00256 x 0.9019 x 115^2 = 30.53 lb/ft2
 *   W  = 30.53 x 0.85 x 1.6 x (12/12) = 41.5 lb/ft
 *   LC-W1 = 1.2 x 15 = 18 lb/ft down and 1.0 x 41.5 = 41.5 lb/ft sideways (1.6 x 41.5 = 66.4 before)
 *   Ev = 0.2 x 0.5 x 15 = 1.5 lb/ft
 *   Eh = 0.4 x 1.0 x 0.5 / 2.5 x (1 + 2 x 20/30) x 15 = 0.18667 x 15 = 2.80 lb/ft
 *   LC-S1 = 1.2 x 15 + 1.5 = 19.5 down, 2.8 sideways; LC-S2 = 0.9 x 15 - 1.5 = 12.0 down
 *   ASD D + 0.6W = 24.9 lb/ft sideways
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ASD_COMBINATIONS, LRFD_COMBINATIONS, OLD_WIND_MAP_SPEED_FACTOR, factorLoads, formulaWithoutSnow } from '../analysis/asceLoadCombinations.mjs';
import { calcStructuralCombinations } from '../analysis/structuralLoadCombinations.mjs';
import { calcSeismicWindCombined } from '../analysis/seismicWindCombined.mjs';
import { evaluateLoadCombinations } from '../analysis/loadCombinations.mjs';
import { calcBraceForces } from '../analysis/seismicBracing.mjs';
import { calcWindForce } from '../analysis/windLoad.mjs';

const near = (actual, expected, label, tolerance = 0.011) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: expected ${expected}, got ${actual}`);

// The same tray typed on each page.
const structuralInputs = {
  trayWeight_lbs_ft: 3, cableWeight_lbs_ft: 12, windSpeed_mph: 115, windExposure: 'C', sds: 0.5, sd1: 0.2,
  riskCategory: 'II', height_ft: 20, buildingHeight_ft: 30, trayWidth_in: 12, spanLength_ft: 12, fillLevel: 'partial',
};
const structural = calcStructuralCombinations(structuralInputs);
const combined = calcSeismicWindCombined({
  wp_lbs_ft: 15, z_ft: 20, h_ft: 30, spanLength_ft: 12, trayWidth_in: 12, sds: 0.5, sd1: 0.2,
  riskCategory: 'II', windSpeed_mph: 115, windExposure: 'C', fillLevel: 'partial',
});
const seismic = calcBraceForces({ sds: 0.5, sd1: 0.2, riskCategory: 'II', wp: 15, z: 20, h: 30 });
const wind = calcWindForce({ V: 115, z_ft: 20, exposure: 'C', trayWidth_in: 12, spanLength_ft: 10, fillLevel: 'partial' });
const lrfd = evaluateLoadCombinations({
  D_lbs_ft: 15, E_lat_lbs_ft: seismic.lateralForce, E_v_lbs_ft: seismic.verticalForce, W_lbs_ft: wind.windForce_per_ft,
});

assert.equal(structural.windLateral_lbs_ft, 41.5);
assert.equal(structural.governingLateral.demand_lbs_ft, 41.5);
assert.equal(combined.envelope.maxHorizontal_lbs_ft, 41.5);
assert.equal(lrfd.envelope.maxHorizontal_lbs_ft, 41.5);

const expected = {
  'LC-D1': [21, 0], 'LC-D2': [18, 0], 'LC-W1': [18, 41.5], 'LC-W2': [13.5, 41.5], 'LC-S1': [19.5, 2.8], 'LC-S2': [12, 2.8],
};
assert.deepEqual(structural.loadCombinations.map(row => row.id), Object.keys(expected));
for (const row of structural.loadCombinations) {
  const [down, side] = expected[row.id];
  near(row.verticalDemand_lbs_ft, down, `${row.id} down`);
  near(row.lateralDemand_lbs_ft, side, `${row.id} sideways`);
  assert.match(row.standard, /^ASCE 7-22 /);
  for (const page of [combined.combinations, lrfd.combinations]) {
    const other = Object.values(page).find(item => item.id === row.id);
    near(other.vertical_lbs_ft, row.verticalDemand_lbs_ft, `${row.id} down on every page`);
    near(other.horizontal_lbs_ft, row.lateralDemand_lbs_ft, `${row.id} sideways on every page`);
  }
}

// Allowable stress design keeps 0.6W.
const asd = calcStructuralCombinations({ ...structuralInputs, designMethod: 'ASD' });
near(asd.governingLateral.demand_lbs_ft, 24.9, 'ASD wind');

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
for (const { id, formula } of LRFD_COMBINATIONS) {
  assert.ok(text('seismicwindcombined.html').includes(`${id}: ${formula}`), `Seismic + Wind lists ${id} ${formula}`);
  assert.ok(text('loadcombinations.html').includes(`${id} ${formula}`), `Load Combinations lists ${id} ${formula}`);
}
for (const row of LRFD_COMBINATIONS.filter(item => !item.builtAround.includes('S'))) {
  assert.ok(text('structuralcombinations.html').includes(`${row.id}: ${formulaWithoutSnow(row)}`), `Structural lists ${row.id}`);
}
for (const page of ['seismicwindcombined.html', 'loadcombinations.html', 'structuralcombinations.html', 'windload.html']) {
  assert.doesNotMatch(text(page), /1\.6 ?W/, page);
  assert.match(text(page), /ASCE 7-05 or earlier, multiply it by 1\.26/, page);
}
console.log('ASCE load combinations: all assertions passed');
