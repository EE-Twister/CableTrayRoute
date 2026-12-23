/** What the structural pages take from the project and from each other, and the loads worked out on the way. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { iceOnTray, evaluateTrays } from '../analysis/supportSpan.mjs';
import { projectTrayLoads, snowOnTray, trayCountSentence } from '../analysis/projectTrayLoads.mjs';
import { structuralInputsFromProject } from '../analysis/structuralProjectInputs.mjs';
import { describeSeismicBracing, describeStructuralCombinations, describeSupportSpan, describeWindLoad } from '../analysis/structuralAnswers.mjs';
import { calcBraceForces, sdcName } from '../analysis/seismicBracing.mjs';
import { calcWindForce } from '../analysis/windLoad.mjs';
import { calcStructuralCombinations } from '../analysis/structuralLoadCombinations.mjs';
import { combinationCharts } from '../src/structural/combinationCharts.mjs';
import { chartNode } from '../src/components/chartKit.mjs';
import { toMarkup } from '../src/components/svgKit.mjs';
import { findLayoutProblems } from '../src/components/svgLayoutCheck.mjs';
import { resolveSystemFrequencyHz } from '../analysis/systemFrequency.mjs';

const check = (title, run) => { run(); console.log(`  ✓ ${title}`); };
const TRAYS = [{ tray_id: 'T-1', inside_width: '24', tray_depth: '4' }, { tray_id: 'T-2', inside_width: '12', tray_depth: '4' }];
const CABLES = [{ tag: 'C-1', conductors: '3', conductor_size: '500 kcmil', weight_lb_ft: 6, route_preference: 'T-1' }];

check('ice and snow on a tray', () => {
  // The B-Line guide's own example: 24 in x 1/2 in / 144 x 57 lb/ft3 = 4.75 lb/ft.
  assert.equal(iceOnTray(0.5, 24), 4.75);
  assert.equal(iceOnTray(null, 24), null);
  // pf = 0.7 x 1.0 x 1.0 x 40 psf = 28 psf, on 24 in: 28 x 2 = 56 lb/ft.
  assert.equal(snowOnTray(40, 24), 56);
  assert.equal(snowOnTray(null, 24), null);
});

check('other load counts with the cables', () => {
  const trays = [{ tray_id: 'T-1', inside_width: 24, cables: [{ tag: 'C-1', weight_lb_ft: 40 }] }];
  // Class 16A is 50 lb/ft at 16 ft. 40 lb/ft: 16 ft. 40 + 40: 16 x sqrt(50 / 80) = 12.65 ft.
  assert.equal(evaluateTrays(trays, '16A')[0].result.maxSpan, 16);
  const [loaded] = evaluateTrays(trays, '16A', { otherLoad_lbs_ft: 40 });
  assert.equal(loaded.loadPerFt, 80);
  assert.equal(Number(loaded.result.maxSpan.toFixed(2)), 12.65);
});

check('nothing is made up for an empty project', () => {
  assert.deepEqual(structuralInputsFromProject({}), {});
});

check('values say which page they are from, and when that result is out of date', () => {
  const studies = {
    windLoad: { inputs: { z_ft: 40, spanLength_ft: 8, fillLevel: 'full', trayWidth_in: 24, projectedAreaFactor: 1 } },
    seismicBracing: { inputs: { z: 30, h: 60, wp: 25 } },
    supportSpan: { inputs: { plannedSpan_ft: 10 }, maxSpan: 12 },
  };
  const found = structuralInputsFromProject({ studies, assessments: { windLoad: { freshness: 'stale' } } });
  assert.deepEqual([found.height_ft.value, found.height_ft.source], [30, 'Seismic Bracing']);
  assert.equal(found.windHeight_ft.value, 40, 'the wind page has another height');
  assert.equal(found.buildingHeight_ft.value, 60);
  assert.deepEqual([found.spanLength_ft.value, found.spanLength_ft.source], [8, 'Wind Load']);
  assert.match(found.spanLength_ft.detail, /out of date/);
  // Seismic Bracing has one weight for tray and cables: it goes in the cable load, and the tray's is 0.
  assert.deepEqual([found.cableWeight_lbs_ft.value, found.trayWeight_lbs_ft.value], [25, 0]);
});

check('a tray brings its own weight and width', () => {
  const rows = projectTrayLoads(TRAYS, CABLES);
  assert.deepEqual(rows.map(row => [row.tray_id, row.trayWidth_in, row.cableWeight_lbs_ft]), [['T-1', 24, 6], ['T-2', 12, 0]]);
  assert.match(trayCountSentence(rows), /^1 of 2 trays has no cables in the Cable Schedule: T-2\./);
  const found = structuralInputsFromProject({ trays: TRAYS, cables: CABLES, trayId: 'T-1' });
  assert.deepEqual([found.cableWeight_lbs_ft.value, found.cableWeight_lbs_ft.source, found.trayWidth_in.value], [6, 'Cable Schedule', 24]);
});

const BASE = {
  trayWeight_lbs_ft: 8, cableWeight_lbs_ft: 22, snow_lbs_ft: 0, windSpeed_mph: 115, windExposure: 'C', windK_zt: 1, sds: 1, sd1: 0.6, ip: 1,
  height_ft: 20, buildingHeight_ft: 30, trayWidth_in: 24, spanLength_ft: 10, riskCategory: 'II', designMethod: 'LRFD',
};

check('the answer names the combination that governs and the side without a capacity', () => {
  const one = inputs => ({ mode: 'single', ...calcStructuralCombinations(inputs), inputs });
  const open = describeStructuralCombinations(one(BASE));
  assert.equal(open.status, 'info');
  assert.match(open.meaning, /No capacity was entered, so nothing was checked/);
  // 1.2D + 0.2 SDS D = 1.4 x 30 = 42 lb/ft down, the same as 1.4D. A capacity of 40 is 105% used.
  const over = describeStructuralCombinations(one({ ...BASE, verticalCapacity_lbs_ft: 40, lateralCapacity_lbs_ft: 500 }));
  assert.equal(over.status, 'fail');
  assert.match(over.headline, /^The support is overloaded down: 105% of its capacity, in LC-/);
  const half = describeStructuralCombinations(one({ ...BASE, verticalCapacity_lbs_ft: 84 }));
  assert.equal(half.status, 'warn', 'a side without a capacity is no pass');
  assert.match(half.headline, /50% of its capacity down\. The capacity sideways was not entered/);
});

check('the other pages answer in words, and nothing without a result', () => {
  assert.deepEqual([describeWindLoad(null), describeSeismicBracing({}), describeSupportSpan(undefined)], [null, null, null]);
  const span = describeSupportSpan({ mode: 'single', inputs: { loadClass: '16A', plannedSpan_ft: 16 }, maxSpan: 12.65, utilizationRatio: 1.6 });
  assert.equal(span.status, 'fail');
  assert.match(span.headline, /Supports every 16 ft are too far apart\. The longest allowed span is 12\.65 ft\./);
});

check('the chart draws every combination, the capacity lines and words for a screen reader', () => {
  const inputs = { ...BASE, verticalCapacity_lbs_ft: 40 };
  const result = { ...calcStructuralCombinations(inputs), inputs };
  const { down, side } = combinationCharts(result);
  const svg = toMarkup(chartNode(down, { width: 500 }));
  result.loadCombinations.filter(row => row.applicable).forEach(row => assert.ok(svg.includes(row.id), row.id));
  assert.match(svg, /role="img"/);
  assert.match(svg, /Support holds 40\.0 lb\/ft/);
  // 1.4 x 30 lb/ft = 42 lb/ft is more than the support holds, and the bar says so in words.
  assert.match(svg, /LC-D1, over/);
  assert.doesNotMatch(svg, /NaN|undefined/);
  assert.deepEqual(side.limits, [], 'no line for a capacity nobody entered');
  for (const width of [280, 320, 500, 640]) for (const model of [down, side]) assert.deepEqual(findLayoutProblems(chartNode(model, { width })), []);
});

check('one frequency: the study option, then the site data, then the drawing, then 60 Hz', () => {
  const drawing = [{ type: 'utility', frequency_hz: 50 }];
  assert.equal(resolveSystemFrequencyHz(drawing), 50);
  assert.equal(resolveSystemFrequencyHz(drawing, { siteFrequencyHz: 60 }), 60);
  assert.equal(resolveSystemFrequencyHz(drawing, { siteFrequencyHz: 60, freqHz: 50 }), 50);
  assert.equal(resolveSystemFrequencyHz([], { siteFrequencyHz: null }), 60);
});

check('the two old addresses lead to Load Combinations and keep the project', () => {
  for (const page of ['seismicwindcombined.html', 'loadcombinations.html']) {
    const html = fs.readFileSync(new URL(`../${page}`, import.meta.url), 'utf8');
    assert.match(html, /id="moved-page-link" href="structuralcombinations\.html"/);
    assert.match(html, /dist\/movedPage\.js/);
    assert.match(html, /noindex/);
  }
});

check('a category that needs S1 is not stated as a fact', () => {
  // SDS 1.0 and SD1 0.6 at Risk Category II are D in ASCE 7-16 Tables 11.6-1 and 11.6-2, which end at D. E or F needs S1 >= 0.75 g.
  const params = { sds: 1, sd1: 0.6, riskCategory: 'II', wp: 10, z: 12, h: 30, ip: 1 };
  const result = calcBraceForces(params);
  assert.equal(result.sdc, 'F', 'the calculation keeps its stand-in');
  const answer = describeSeismicBracing({ mode: 'single', inputs: params, ...result });
  assert.match(answer.meaning, /Seismic Design Category D or higher\..*does not ask for S1/);
  assert.doesNotMatch(`${answer.meaning} ${result.recommendation}`, /(Category|SDC) F\b/);
  // 0.3 x 1.0 x 10 lb/ft governs over 0.4 x 1.0 / 2.5 x (1 + 2 x 12 / 30) = 0.288: 3.00 lb/ft, whatever the letter.
  assert.equal(result.lateralForce, 3);
  assert.equal(calcBraceForces({ ...params, sd1: 0.25 }).lateralForce, 3);
  assert.equal(sdcName('D'), 'D');
});

check('the wind says that it takes the full width as the face', () => {
  // The review's tray: 24 in wide, so 2 ft x 12 ft = 24 ft² on a 12 ft span.
  const params = { V: 120, z_ft: 20, exposure: 'C', trayWidth_in: 24, spanLength_ft: 12, fillLevel: 'partial', trayConstruction: 'ladder' };
  const wind = calcWindForce(params);
  assert.equal(wind.projectedArea_ft2, 24);
  assert.match(describeWindLoad({ mode: 'single', inputs: params, ...wind, capacity: {} }).meaning, /full width of the tray is counted as the face.*comes out high/);
});

const link = { href: 'structuralcombinations.html', getAttribute: () => 'structuralcombinations.html', setAttribute(_name, value) { this.href = value; } };
let opened = '';
globalThis.document = { getElementById: () => link };
globalThis.window = { location: { search: '?team=1', hash: '#Plant%20A', replace: address => { opened = address; } } };
await import('../src/movedPage.js');
check('the redirect keeps what follows the address', () => {
  assert.equal(opened, 'structuralcombinations.html?team=1#Plant%20A');
  assert.equal(link.href, opened);
});
