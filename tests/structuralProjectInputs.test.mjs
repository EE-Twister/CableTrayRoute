/** What the structural pages take from the project and from each other, and the loads worked out on the way. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { iceOnTray, evaluateTrays } from '../analysis/supportSpan.mjs';
import { projectTrayLoads, snowOnTray, trayCountSentence, traySideForWind } from '../analysis/projectTrayLoads.mjs';
import { structuralInputsFromProject } from '../analysis/structuralProjectInputs.mjs';
import { describeSeismicBracing, describeStructuralCombinations, describeSupportSpan, describeWindLoad } from '../analysis/structuralAnswers.mjs';
import { calcBraceForces, sdcName } from '../analysis/seismicBracing.mjs';
import { calcWindForce } from '../analysis/windLoad.mjs';
import { calcStructuralCombinations } from '../analysis/structuralLoadCombinations.mjs';
import { buildStructuralSections } from '../analysis/reportStructuralSections.mjs';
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
    windLoad: { inputs: { z_ft: 40, spanLength_ft: 8, fillLevel: 'full', trayWidth_in: 24, sideHeight_in: 5, projectedAreaFactor: 1 } },
    seismicBracing: { inputs: { z: 30, h: 60, wp: 25 } },
    supportSpan: { inputs: { plannedSpan_ft: 10 }, maxSpan: 12 },
  };
  const found = structuralInputsFromProject({ studies, assessments: { windLoad: { freshness: 'stale' } } });
  assert.deepEqual([found.height_ft.value, found.height_ft.source], [30, 'Seismic Bracing']);
  assert.equal(found.windHeight_ft.value, 40, 'the wind page has another height');
  assert.equal(found.buildingHeight_ft.value, 60);
  assert.deepEqual([found.spanLength_ft.value, found.spanLength_ft.source], [8, 'Wind Load']);
  assert.match(found.spanLength_ft.detail, /out of date/);
  assert.deepEqual([found.sideHeight_in.value, found.sideHeight_in.source], [5, 'Wind Load']);
  // Seismic Bracing has one weight for tray and cables: it goes in the cable load, and the tray's is 0.
  assert.deepEqual([found.cableWeight_lbs_ft.value, found.trayWeight_lbs_ft.value], [25, 0]);
});

check('a tray brings its own weight and width', () => {
  const rows = projectTrayLoads(TRAYS, CABLES);
  assert.deepEqual(rows.map(row => [row.tray_id, row.trayWidth_in, row.cableWeight_lbs_ft]), [['T-1', 24, 6], ['T-2', 12, 0]]);
  assert.match(trayCountSentence(rows), /^1 of 2 trays has no cables in the Cable Schedule: T-2\./);
  const found = structuralInputsFromProject({ trays: TRAYS, cables: CABLES, trayId: 'T-1' });
  assert.deepEqual([found.cableWeight_lbs_ft.value, found.cableWeight_lbs_ft.source, found.trayWidth_in.value], [6, 'Cable Schedule', 24]);
  // The wind meets the side of the tray: its depth in the schedule, and nothing where it has none.
  assert.deepEqual([found.sideHeight_in.value, found.sideHeight_in.source], [4, 'Raceway Schedule']);
  assert.equal(projectTrayLoads([{ tray_id: 'T-3', inside_width: 24 }])[0].sideHeight_in, null);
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

check('the wind answers say what side they took, and an older result says that it took the width', () => {
  const inputs = { ...BASE, sideHeight_in: 6 };
  const result = { mode: 'single', ...calcStructuralCombinations(inputs), inputs };
  assert.match(describeStructuralCombinations(result).meaning, /pushes on the side of the tray, 6 in high\. It is also the value the page starts with, so check it against your tray\. Only the side height is counted/);
  const { sideHeight_in: _side, ...oldWind } = result.windResult;
  assert.match(describeStructuralCombinations({ ...result, windResult: oldWind, inputs: BASE }).meaning, /has no side height.*Calculate it again/);
  const trays = [{ tray_id: 'T-1', sideHeight_in: 4, sideHeightFrom: 'Raceway Schedule', windForce_per_ft: 10 }, { tray_id: 'T-2', sideHeight_in: 6, sideHeightFrom: 'typed on the page', windForce_per_ft: 15 }];
  const wind = { mode: 'schedule', inputs: { V: 115, exposure: 'C', z_ft: 20, spanLength_ft: 10 } };
  assert.match(describeWindLoad({ ...wind, trays }).meaning, /between 4 in and 6 in high\. The Raceway Schedule has no depth for T-2/);
  assert.match(describeWindLoad({ ...wind, trays: [{ tray_id: 'T-1', windForce_per_ft: 40 }] }).meaning, /has no side height/);
});

check('an older result that passed on the width of the tray is incomplete, and one that failed stays failed', () => {
  const run = extra => {
    const inputs = { ...BASE, ...extra };
    const result = { mode: 'single', ...calcStructuralCombinations(inputs), inputs };
    const { sideHeight_in: _side, ...oldWind } = result.windResult;
    return { now: describeStructuralCombinations({ ...result, inputs: { ...inputs, sideHeight_in: 6 } }), before: describeStructuralCombinations({ ...result, windResult: oldWind }) };
  };
  const enough = run({ verticalCapacity_lbs_ft: 500, lateralCapacity_lbs_ft: 500 });
  assert.equal(enough.now.status, 'pass');
  assert.deepEqual([enough.before.status, enough.before.label], ['warn', 'Incomplete']);
  assert.match(enough.before.headline, /has no side height/);
  assert.equal(enough.before.measures[1].status, 'na', 'no green bar for the sideways load');
  assert.equal(run({ verticalCapacity_lbs_ft: 500, lateralCapacity_lbs_ft: 1 }).before.status, 'fail');
  // Indoors there is no wind, so nothing is missing.
  assert.equal(run({ windSpeed_mph: 0, verticalCapacity_lbs_ft: 500, lateralCapacity_lbs_ft: 500 }).before.status, 'pass');
  const row = { tray_id: 'T-1', utilization: 0.5, utilizationSide: 'sideways', utilizationCombination: 'LC-W1', resultant_lbs_ft: 10, governingLabel: 'Wind' };
  const all = trays => describeStructuralCombinations({ mode: 'schedule', inputs: { windSpeed_mph: 115, spanLength_ft: 10, verticalCapacity_lbs_ft: 50, lateralCapacity_lbs_ft: 50 }, trays });
  assert.equal(all([{ ...row, sideHeight_in: 4, sideHeightFrom: 'Raceway Schedule' }]).status, 'pass');
  assert.deepEqual([all([row]).status, all([row]).label], ['warn', 'Incomplete']);
});

check('a tray that rises shows its width to the wind', () => {
  const at = (x, z, more = {}) => projectTrayLoads([{ tray_id: 'R', inside_width: 24, tray_depth: 4, start_x: 0, start_y: 0, start_z: 0, end_x: x, end_y: 0, end_z: z, ...more }])[0];
  assert.deepEqual(traySideForWind(at(20, 0), 6), { height: 4, from: 'Raceway Schedule' });
  assert.deepEqual(traySideForWind(at(0, 20), 6), { height: 24, from: 'width of a tray that rises' });
  // 3-4-5 slope: 24 in x 15 / 25 = 14.4 in. A drop of 1 ft in 100 ft is 0.2 in, less than the depth.
  assert.equal(traySideForWind(at(20, 15), 6).height, 14.4);
  assert.equal(traySideForWind(at(100, -1), 6).height, 4);
  assert.deepEqual(traySideForWind(at(20, 0, { tray_depth: '' }), 6), { height: 6, from: 'typed on the page' });
  assert.equal(traySideForWind(at(0, 20, { start_z: '' }), 6).height, 4, 'one end missing is not a riser');
  const { sideHeight_in: side } = structuralInputsFromProject({ trays: [at(0, 20).tray], cables: [], trayId: 'R' });
  assert.deepEqual([side.value, side.detail], [24, 'R rises, so the wind meets its width.']);
});

check('a result with the old earthquake factors says so', () => {
  const bracing = { mode: 'single', ...calcBraceForces({ sds: 1, sd1: 0.6, riskCategory: 'II', wp: 25, z: 20, h: 30 }), inputs: { sds: 1 } };
  assert.doesNotMatch(describeSeismicBracing(bracing).meaning, /ap 1\.0/);
  const { ap: _ap, rp: _rp, ...before } = bracing;
  assert.match(describeSeismicBracing(before).meaning, /has ap 1\.0 and Rp 2\.5\. ASCE 7-16 has ap 2\.5 and Rp 6/);
  const combined = extra => { const inputs = { ...BASE, ...extra }; return describeStructuralCombinations({ mode: 'single', ...calcStructuralCombinations(inputs), inputs }).meaning; };
  assert.match(combined({ ap: 1, rp: 2.5 }), /has ap 1\.0 and Rp 2\.5/);
  assert.doesNotMatch(combined({ ap: 2.5, rp: 6 }), /ap 1\.0/);
});

check('anchors in concrete or masonry are named with twice the earthquake, and a capacity too small for them is no pass', () => {
  const bracing = { mode: 'single', ...calcBraceForces({ sds: 1, sd1: 0.6, riskCategory: 'II', wp: 25, z: 20, h: 30 }), inputs: { sds: 1 } };
  // 25 x 0.4 x 2.5 / 6 x 2.3333 = 9.72 lb/ft, 19.44 for the anchor: 233 lb on 12 ft and 778 lb on 40 ft.
  assert.match(describeSeismicBracing(bracing).meaning, /An anchor in concrete or masonry takes twice the force of its brace: 233 lb lateral, 778 lb longitudinal/);
  const { anchorForce: _anchor, ...before } = bracing;
  assert.doesNotMatch(describeSeismicBracing(before).meaning, /anchor|NaN|undefined/i);
  const run = extra => { const inputs = { ...BASE, windSpeed_mph: 0, sideHeight_in: 6, verticalCapacity_lbs_ft: 500, ...extra }; const result = { mode: 'single', ...calcStructuralCombinations(inputs), inputs }; return { result, answer: describeStructuralCombinations(result) }; };
  const { result } = run({});
  const { demand_lbs_ft: side } = result.governingLateral;
  assert.ok(Math.abs(result.governingAnchor.demand_lbs_ft - 2 * side) <= 0.011, 'LRFD counts the earthquake once');
  const between = run({ lateralCapacity_lbs_ft: side * 1.5 });
  assert.deepEqual([between.answer.status, between.answer.label], ['warn', 'Check the anchors']);
  assert.match(between.answer.headline, /The support holds.*If the capacity sideways is that of anchors in concrete or masonry, it is too small/);
  assert.equal(run({ lateralCapacity_lbs_ft: side * 2.1 }).answer.status, 'pass');
  assert.equal(run({ lateralCapacity_lbs_ft: side * 0.9 }).answer.status, 'fail');
  assert.match(run({ designMethod: 'ASD' }).answer.meaning, /allowable stress level\. Run strength design/);
  assert.equal(run({ sds: 0, sd1: 0 }).result.anchorSeismic_lbs_ft, 0);
  // The wind counts once: with more wind than twice the earthquake the anchor has no line of its own.
  assert.doesNotMatch(run({ windSpeed_mph: 180, sideHeight_in: 24 }).answer.meaning, /Anchors in concrete/);
});

/** The report section of a Load Combinations result that counts as current. */
const reportOf = result => buildStructuralSections({ structuralCombinations: result }, {}, { precomputedAssessments: { structuralCombinations: { eligible: true, validity: 'evaluated', freshness: 'current' } } }).structuralCombinations;

check('a result from before the anchors were checked is no pass, on the page or in the report', () => {
  // 25 lb/ft as above, with 60 lb/ft down and 12 sideways: 9.72 / 12 = 81%, but an anchor in concrete takes 19.44 lb/ft.
  const inputs = { ...BASE, trayWeight_lbs_ft: 5, cableWeight_lbs_ft: 20, windSpeed_mph: 0, sideHeight_in: 6, sds: 1, sd1: 0.6, height_ft: 20, buildingHeight_ft: 30, spanLength_ft: 10, verticalCapacity_lbs_ft: 60, lateralCapacity_lbs_ft: 12 };
  const saved = extra => {
    const values = { ...inputs, ...extra };
    const { governingAnchor: _anchor, anchorSeismic_lbs_ft: _force, ...rest } = calcStructuralCombinations(values);
    delete rest.capacityCheck.anchorAdequate;
    return JSON.parse(JSON.stringify({ mode: 'single', status: 'pass', ...rest, inputs: values }));
  };
  const answer = describeStructuralCombinations(saved({}));
  assert.deepEqual([answer.status, answer.label], ['warn', 'Incomplete']);
  assert.match(answer.headline, /anchors in concrete or masonry\. Run the study again\.$/);
  assert.equal(answer.measures.find(measure => measure.label === 'Sideways').status, 'na');
  assert.equal(describeStructuralCombinations(saved({ lateralCapacity_lbs_ft: 9 })).status, 'fail', 'too much already');
  assert.equal(describeStructuralCombinations(saved({ sds: 0, sd1: 0 })).status, 'pass', 'no earthquake, no difference');
  assert.equal(describeStructuralCombinations(saved({ lateralCapacity_lbs_ft: undefined })).label, 'Partly checked');
  assert.equal(reportOf(saved({})).summary.Check, 'Incomplete');

  const row = { tray_id: 'T-1', sideHeight_in: 6, weight_lbs_ft: 25, vertical_lbs_ft: 35, lateral_lbs_ft: 9.72, utilization: 0.81, utilizationSide: 'sideways', utilizationCombination: 'LC-S1', status: 'pass' };
  const schedule = { mode: 'schedule', designMethod: 'LRFD', inputs, trays: [row, { ...row, tray_id: 'T-2', utilization: 1.2, status: 'fail' }] };
  const one = { ...schedule, trays: [row] };
  assert.deepEqual([describeStructuralCombinations(one).status, describeStructuralCombinations(one).label], ['warn', 'Incomplete']);
  assert.match(describeStructuralCombinations(one).headline, /Run the study again\.$/);
  assert.equal(describeStructuralCombinations(schedule).status, 'fail');
  assert.deepEqual(reportOf(schedule).rows.map(item => item.status), ['Not checked', 'FAIL']);
});

check('ASCE 7-22 says what its factor CAR is for, and the report lists both factors', () => {
  const run = extra => {
    const inputs = { ...BASE, windSpeed_mph: 0, sideHeight_in: 6, sds: 1, sd1: 0.6, seismicEdition: 'ASCE 7-22', car: 1, rpo: 1.5, ...extra };
    const result = { mode: 'single', ...calcStructuralCombinations(inputs), inputs };
    return { meaning: describeStructuralCombinations(result).meaning, summary: reportOf(result).summary };
  };
  assert.match(run({}).meaning, /It is for supports with braces \(CAR 1\.0\)/);
  assert.match(run({ car: undefined }).meaning, /It is for supports with braces/, 'the factor that stands in when none is given');
  assert.doesNotMatch(run({ car: 2.2 }).meaning, /with braces|CAR 1\.0/);
  assert.match(run({ car: 2.2 }).meaning, /It uses the CAR of 2\.2 that you entered\./);
  assert.deepEqual([run({ car: 2.2 }).summary.CAR, run({ car: 2.2 }).summary.Rpo], [2.2, 1.5]);
  assert.equal(run({ seismicEdition: 'ASCE 7-16' }).summary.CAR, undefined, 'the other edition has no CAR');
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

check('the wind takes the side of the tray as the face, and says so', () => {
  // The review's tray: 24 in wide with a 6 in side, so 0.5 ft x 12 ft = 6 ft² on a 12 ft span, not the 24 ft² of its width.
  const params = { V: 120, z_ft: 20, exposure: 'C', trayWidth_in: 24, sideHeight_in: 6, spanLength_ft: 12, fillLevel: 'partial', trayConstruction: 'ladder' };
  const wind = calcWindForce(params);
  assert.equal(wind.projectedArea_ft2, 6);
  assert.match(describeWindLoad({ mode: 'single', inputs: params, ...wind, capacity: {} }).meaning, /The wind pushes on the side of the tray, 6 in high/);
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
