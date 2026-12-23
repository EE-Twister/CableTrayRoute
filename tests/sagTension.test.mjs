import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ICE_DENSITY_LBFT3,
  NESC_DISTRICTS,
  CONDUCTOR_LIBRARY,
  catenarySag,
  parabolicSag,
  catenaryLength,
  parabolicLength,
  supportTension,
  rulingSpan,
  iceWeight,
  windLoad,
  resultantWeight,
  districtLoad,
  changeOfStateTension,
  stringingTable,
  runSagTension,
  NOT_FOR_STRINGING,
  creepStrain,
} from '../analysis/sagTension.mjs';

const approx = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg} (got ${a}, expected ${b} ±${tol})`);
const rel = (a, b) => Math.abs(a - b) / Math.abs(b);

const DRAKE = CONDUCTOR_LIBRARY[0];

// ---------------------------------------------------------------------------
// Constants & library
// ---------------------------------------------------------------------------
(function testConstants() {
  assert.equal(ICE_DENSITY_LBFT3, 57);
  assert.equal(NESC_DISTRICTS.heavy.iceIn, 0.50);
  assert.equal(NESC_DISTRICTS.light.iceIn, 0);
  assert.ok(CONDUCTOR_LIBRARY.length >= 4, 'conductor library populated');
  // Prysmian TransPowr AAAC data sheet. "AAAC 477 kcmil Greeley" was listed at 0.4452 lb/ft.
  const greeley = CONDUCTOR_LIBRARY[4];
  assert.match(greeley.name, /AAAC 927\.2 kcmil Greeley/);
  assert.deepEqual([greeley.diameter, greeley.area, greeley.weight, greeley.uts], [1.108, 0.7282, 0.8651, 30500]);
  assert.deepEqual(CONDUCTOR_LIBRARY.find(c => /Cairo/.test(c.name)).weight, 0.4328);
  // Solid aluminum weighs about 1.17 to 1.20 lb/ft per square inch; steel cores weigh more.
  CONDUCTOR_LIBRARY.filter(c => /^AA/.test(c.name)).forEach(c => {
    const density = c.weight / c.area;
    assert.ok(density > 1.15 && density < 1.25, `${c.name}: ${density.toFixed(3)} lb/ft per sq in`);
    const kcmil = Number(c.name.match(/([\d.]+) kcmil/)[1]);
    assert.ok(Math.abs((c.area * 4000) / Math.PI - kcmil) / kcmil < 0.01, `${c.name}: area and size agree`);
  });
  assert.ok(CONDUCTOR_LIBRARY.every(c => c.uts > 0 && c.weight > 0 && c.e > 0 && c.alpha > 0),
    'library entries have valid physical properties');
})();

// ---------------------------------------------------------------------------
// Catenary vs parabolic agreement at small sag/span
// ---------------------------------------------------------------------------
(function testCatenaryParabolic() {
  const w = 1.094, S = 600, H = 6000; // sag/span ≈ small
  const cat = catenarySag(w, S, H);
  const par = parabolicSag(w, S, H);
  assert.ok(rel(cat, par) < 0.01, `catenary≈parabolic at small sag (cat=${cat}, par=${par})`);
  // Catenary sag is always slightly greater than parabolic
  assert.ok(cat >= par, 'catenary sag ≥ parabolic sag');

  // Length: both exceed the span, and agree for small sag
  const lc = catenaryLength(w, S, H);
  const lp = parabolicLength(w, S, H);
  assert.ok(lc > S && lp > S, 'conductor length exceeds span');
  assert.ok(rel(lc, lp) < 0.001, 'catenary≈parabolic length at small sag');
})();

// ---------------------------------------------------------------------------
// supportTension
// ---------------------------------------------------------------------------
(function testSupportTension() {
  // Support tension exceeds horizontal tension by w·sag
  approx(supportTension(5000, 1.0, 20), 5020, 1e-9, 'support tension = H + w·sag');
})();

// ---------------------------------------------------------------------------
// Ruling span
// ---------------------------------------------------------------------------
(function testRulingSpan() {
  approx(rulingSpan([300, 300, 300]), 300, 1e-9, 'equal spans → ruling span = span');
  // sqrt((Σ S³)/(Σ S)) for mixed spans
  const spans = [200, 400, 300];
  const expected = Math.sqrt((200 ** 3 + 400 ** 3 + 300 ** 3) / (200 + 400 + 300));
  approx(rulingSpan(spans), expected, 1e-9, 'ruling span formula');
  // Ruling span lies between the min and max span
  assert.ok(rulingSpan(spans) > 200 && rulingSpan(spans) < 400, 'ruling span within span range');
  assert.ok(Number.isNaN(rulingSpan([])), 'empty spans → NaN');
})();

// ---------------------------------------------------------------------------
// Ice and wind loading
// ---------------------------------------------------------------------------
(function testIceWind() {
  // 0.5 in radial ice on a 1.108 in conductor → ~1.0 lb/ft
  const wi = iceWeight(1.108, 0.5);
  approx(wi, (Math.PI * 0.5 * (1.108 + 0.5) / 144) * 57, 1e-9, 'ice weight annulus formula');
  approx(wi, 1.0, 0.05, 'half-inch ice on Drake ≈ 1.0 lb/ft');
  assert.equal(iceWeight(1.0, 0), 0, 'no ice → zero ice weight');

  // Wind on iced conductor uses projected width (d + 2t)
  const ww = windLoad(1.108, 0.5, 4);
  approx(ww, 4 * (1.108 + 1.0) / 12, 1e-9, 'wind load projected-width formula');

  // Resultant combines vertical and transverse plus K
  const wr = resultantWeight(1.094, 1.0, 0.7, 0.30);
  approx(wr, Math.sqrt((1.094 + 1.0) ** 2 + 0.7 ** 2) + 0.30, 1e-9, 'resultant weight formula');
  assert.ok(wr > 1.094, 'loaded resultant exceeds bare weight');

  // District load: heavy > medium > light resultant for Drake
  const heavy = districtLoad(DRAKE, NESC_DISTRICTS.heavy).wResultant;
  const medium = districtLoad(DRAKE, NESC_DISTRICTS.medium).wResultant;
  const light = districtLoad(DRAKE, NESC_DISTRICTS.light).wResultant;
  assert.ok(heavy > medium && medium > light, 'heavy > medium > light loading');
})();

// ---------------------------------------------------------------------------
// Change-of-state equation
// ---------------------------------------------------------------------------
(function testChangeOfState() {
  const cond = { e: DRAKE.e, area: DRAKE.area, alpha: DRAKE.alpha };
  const S = 600, H1 = 6000, w1 = 1.094, t1 = 60;

  // Same temperature and load → tension unchanged
  approx(changeOfStateTension(cond, S, H1, w1, t1, w1, t1), H1, 1e-3, 'no change → H₂ = H₁');

  // Higher temperature → lower tension (conductor expands)
  const hot = changeOfStateTension(cond, S, H1, w1, t1, w1, t1 + 60);
  assert.ok(hot < H1, 'higher temperature lowers tension');

  // Lower temperature → higher tension
  const cold = changeOfStateTension(cond, S, H1, w1, t1, w1, t1 - 60);
  assert.ok(cold > H1, 'lower temperature raises tension');

  // Heavier load (ice) at same temp → higher tension
  const iced = changeOfStateTension(cond, S, H1, w1, t1, w1 + 1.5, t1);
  assert.ok(iced > H1, 'added ice load raises tension');

  // Solved root actually satisfies the change-of-state equation
  const EA = cond.e * cond.area;
  const H2 = hot;
  const lhs = H2 * H2 * (H2 - H1 + cond.alpha * EA * (120 - t1) + (EA * w1 * w1 * S * S) / (24 * H1 * H1));
  const rhs = (EA * w1 * w1 * S * S) / 24;
  assert.ok(rel(lhs, rhs) < 1e-4, 'change-of-state root satisfies the equation');
})();

// ---------------------------------------------------------------------------
// Stringing table monotonicity
// ---------------------------------------------------------------------------
(function testStringingTable() {
  const S = 600, designH = 0.25 * DRAKE.uts, designW = 1.094, designTemp = 0;
  const temps = [0, 20, 40, 60, 80, 100, 120];
  const table = stringingTable(DRAKE, S, designH, designW, designTemp, temps);
  assert.equal(table.length, temps.length);
  // Sag increases and tension decreases monotonically with temperature
  for (let i = 1; i < table.length; i++) {
    assert.ok(table[i].sagFt > table[i - 1].sagFt, `sag increases with temp (row ${i})`);
    assert.ok(table[i].tensionLb < table[i - 1].tensionLb, `tension decreases with temp (row ${i})`);
    assert.ok(table[i].supportTensionLb >= table[i].tensionLb, 'support tension ≥ horizontal');
  }
})();

// ---------------------------------------------------------------------------
// runSagTension — full study
// ---------------------------------------------------------------------------
(function testRunSagTension() {
  const r = runSagTension({
    conductor: DRAKE,
    spans: [500, 600, 550],
    district: 'heavy',
    designTensionPct: 25,
    stringingTemps: { min: 0, max: 120, step: 20 },
  });

  approx(r.rulingSpan, rulingSpan([500, 600, 550]), 1e-9, 'ruling span from spans');
  // The design percentage limits the MAXIMUM tension (at the support): H + w*D = 25% UTS
  approx(r.designMaxTensionLb, 0.25 * DRAKE.uts, 1e-6, 'max tension = 25% UTS');
  approx(r.designTensionLb + r.loading.wResultant * r.designSagFt, 0.25 * DRAKE.uts, 1e-6, 'H + w*sag = design max tension');
  approx(r.designSupportTensionLb, 0.25 * DRAKE.uts, 1e-6, 'reported support tension = design max tension');
  assert.ok(r.designTensionLb < 0.25 * DRAKE.uts, 'horizontal tension is below the maximum tension');
  assert.ok(r.designSagFt > 0, 'positive design sag');
  assert.equal(r.loadingCases.length, 3, 'three NESC loading cases');
  assert.ok(r.stringingTable.length === 7, '7 stringing rows (0..120 step 20)');
  // Stringing table is bare-conductor → sag rises with temperature
  const sags = r.stringingTable.map(t => t.sagFt);
  for (let i = 1; i < sags.length; i++) assert.ok(sags[i] > sags[i - 1], 'bare sag rises with temp');
  assert.ok(Array.isArray(r.warnings), 'warnings array present');
})();

// ---------------------------------------------------------------------------
// runSagTension — validation
// ---------------------------------------------------------------------------
(function testValidation() {
  assert.throws(() => runSagTension({ conductor: null, rulingSpan: 400 }), /valid weight/i, 'missing conductor rejected');
  assert.throws(() => runSagTension({ conductor: DRAKE }), /ruling span/i, 'missing span rejected');
  assert.throws(() => runSagTension({ conductor: DRAKE, rulingSpan: 400, designTensionPct: 0 }),
    /between 0 and 100/i, 'invalid design tension rejected');
  assert.throws(() => runSagTension({ conductor: DRAKE, spans: [-5, -3] }), /ruling span/i, 'all-invalid spans rejected');
})();

console.log('sagTension.test.mjs — all assertions passed');

// ---------------------------------------------------------------------------
// Review regressions
// ---------------------------------------------------------------------------
(function testChangeOfStateLengthConsistency() {
  // Independent check of the cubic: conductor length after the state change must equal the
  // initial length corrected for thermal expansion and elastic stretch.
  const cond = { e: DRAKE.e, area: DRAKE.area, alpha: DRAKE.alpha };
  const S = 600, H1 = 7000, w1 = 2.0, t1 = 0, w2 = 1.094, t2 = 60;
  const H2 = changeOfStateTension(cond, S, H1, w1, t1, w2, t2);
  const len = (w, H) => S * (1 + (w * w * S * S) / (24 * H * H));
  const expected = len(w1, H1) * (1 + cond.alpha * (t2 - t1)) * (1 + (H2 - H1) / (cond.e * cond.area));
  approx(len(w2, H2), expected, 1e-4, 'length after change of state (linearised strain model)');
})();

(function testDesignTensionAtSupportAndUnloadedChecks() {
  // Heavy loading on Drake at 600 ft, 60% UTS maximum tension (NESC limit)
  const r = runSagTension({ conductor: DRAKE, rulingSpan: 600, district: 'heavy', designTensionPct: 60 });
  const w = r.loading.wResultant;
  const T = 0.6 * DRAKE.uts;
  const H = (T + Math.sqrt(T * T - (w * w * 600 * 600) / 2)) / 2;
  approx(r.designTensionLb, H, 1e-6, 'horizontal tension from support-tension equation');
  assert.ok(r.unloaded60FPctUts > 0 && r.unloaded60FPctUts < 60);
  // A high design tension must trigger the unloaded-tension warning
  assert.ok(r.warnings.some(m => /60 °F/.test(m)), 'unloaded 60F warning for a 60% design');
  // A low design tension should not
  const low = runSagTension({ conductor: DRAKE, rulingSpan: 600, district: 'heavy', designTensionPct: 30 });
  assert.ok(!low.warnings.some(m => /Unloaded tension at 60/.test(m)) || low.unloaded60FPctUts > 25);
})();

(function testImpossibleDesignTensionAndValidation() {
  assert.throws(() => runSagTension({ conductor: DRAKE, rulingSpan: 6000, district: 'heavy', designTensionPct: 10 }), /cannot be reached/);
  assert.throws(() => runSagTension({ conductor: { ...DRAKE, e: NaN }, rulingSpan: 400 }), /modulus/);
  assert.throws(() => runSagTension({ conductor: { ...DRAKE, area: 0 }, rulingSpan: 400 }), /area/);
  assert.throws(() => runSagTension({ conductor: DRAKE, rulingSpan: 400, stringingTemps: { min: 0, max: 1e6, step: 1 } }), /more than 500 rows/);
})();

// The sag to hold against the ground is that of the longest span at its worst, which here is the hot bare conductor.
{
  const conductor = CONDUCTOR_LIBRARY[0];
  const base = { conductor, spans: [500, 600, 550], district: 'heavy', designTensionPct: 50, stringingTemps: { min: 0, max: 120, step: 20 } };
  const hot = runSagTension({ ...base, maxOperatingTempF: 167, attachmentHeightFt: 35, requiredClearanceFt: 20 });
  assert.equal(hot.longestSpanFt, 600);
  assert.equal(hot.maximumSag.key, 'hot');
  assert.ok(hot.maximumSag.sagFt > hot.sagStates.find(state => state.key === 'loaded').sagFt, 'the iced sag is not the largest');
  // Iced: 6.13 ft in the ruling span of 554.5 ft x (600 / 554.5)² = 7.17 ft.
  approx(hot.sagStates.find(state => state.key === 'loaded').sagFt, hot.designSagFt * (600 / hot.rulingSpan) ** 2, 1e-9, 'loaded sag of the longest span');
  approx(hot.groundClearanceFt, 35 - hot.maximumSag.sagFt, 1e-9, 'clearance');
  assert.equal(hot.status, 'pass', '24.3 ft before creep and 20.5 ft after it');
  assert.equal(runSagTension({ ...base, maxOperatingTempF: 167, attachmentHeightFt: 35, requiredClearanceFt: 30 }).status, 'fail');
  const open = runSagTension(base);
  assert.deepEqual([open.status, open.groundClearanceFt, open.maximumSag.tempF], ['info', null, 120], 'no clearance, no verdict');

  const { describeStudyAnswer } = await import('../analysis/studyAnswers.mjs');
  await import('../analysis/answers/structural.mjs');
  assert.match(describeStudyAnswer('sagTension', open).headline, /^The 600 ft span sags 8\.1 ft after the design load \(hot, 120 °F\), and up to 12\.0 ft after years of creep\.$/);
  // A result saved before the longest span was worked out still gets its largest sag, from its table.
  const { maximumSag, sagStates, longestSpanFt, longTerm, ...old } = open;
  assert.match(describeStudyAnswer('sagTension', old).headline, /^The 55[45] ft span sags 6\.9 ft after the design load \(hot, 120 °F\)\.$/);
  assert.equal(describeStudyAnswer('sagTension', { ...open, loadingCases: [{ tensionPctUts: 65 }] }).status, 'fail', 'over the NESC limit');
}

// Areas from the strands: Linnet 336.4 kcmil (0.2642 in²) + 7 x 0.0884 in steel (0.0430 in²) = 0.307 in²;
// Hawk 477 kcmil (0.3746 in²) + 7 x 0.1053 in steel (0.0610 in²) = 0.4356 in². Cosmos: 8,360 lb in Prysmian's AAC table.
{
  const byName = name => CONDUCTOR_LIBRARY.find(item => item.name.includes(name));
  approx(byName('Linnet').area, 0.307, 0.001, 'Linnet area');
  approx(byName('Hawk').area, 0.4354, 0.001, 'Hawk area');
  assert.deepEqual([byName('Cosmos').uts, byName('Cosmos').diameter], [8360, 0.792]);
}

// The bare-conductor table is final sag, so it must not be offered as a stringing table. Drake on a 600 ft ruling
// span, NESC heavy, 10,153 lb under load. Published at 60 °F: strung to 9 ft 1 in and 5,397 lb (initial), final
// 10.44 ft and 4,725 lb (tables 14.6 and 14.7 of https://www.academia.edu/40229202/Sag_and_Tension_of_Conductor).
// New conductor is strung to initial sag: https://www.usbr.gov/tsc/techreferences/mands//mands-pdfs/TrnsLine.pdf
(function testTableIsNotForStringing() {
  const load = districtLoad(DRAKE, NESC_DISTRICTS.heavy).wResultant; // 2.509 lb/ft
  const [row] = stringingTable(DRAKE, 600, 10153, load, 0, [60]);
  assert.ok(Math.abs(row.sagFt - 10.44) / 10.44 < 0.05, `near the published final sag, ${row.sagFt}`);
  assert.ok(row.sagFt > 9.083 * 1.15, 'far from the published stringing sag');
  assert.match(NOT_FOR_STRINGING, /^Don\u2019t string new conductor to this table\. .*initial sag.*maker\u2019s table or a SAG10 run\.$/);
  const root = new URL('../', import.meta.url);
  for (const file of ['sagtension.html', 'sagtension.js', 'help.html', 'docs/sag-tension.md', 'src/components/pageHelpContent.mjs', 'analysis/answers/sagTensionAnswer.mjs']) {
    const text = readFileSync(new URL(file, root), 'utf8');
    assert.ok(!( /a stringing table for|, for the (line|installation) crew|Export the stringing|contractor stringing|Stringing Table \(bare conductor\)/i).test(text), file);
  }
})();

// ---------------------------------------------------------------------------
// Creep and the clearance to ground
// ---------------------------------------------------------------------------
{
  const { describeStudyAnswer } = await import('../analysis/studyAnswers.mjs');
  const answer = result => describeStudyAnswer('sagTension', result);
  // The review's line: Drake on 1200 ft, 10,000 lb under heavy loading, 60 °F at most, held 60 ft up with 14 ft needed.
  // USBR's examples 2 and 4 print 47.69 ft and 4,190 lb for it at 60 °F without load, which leaves 12.3 ft:
  // https://www.usbr.gov/tsc/techreferences/mands//mands-pdfs/TrnsLine.pdf
  const line = { conductor: DRAKE, spans: [1200], district: 'heavy', designTensionPct: 100 * 10000 / DRAKE.uts, stringingTemps: { min: 0, max: 60, step: 60 }, attachmentHeightFt: 60 };
  const need = (requiredClearanceFt, more = {}) => runSagTension({ ...line, requiredClearanceFt, ...more });
  const between = need(14);
  approx(between.groundClearanceFt, 14.3, 0.05, 'without creep it would pass');
  assert.equal(between.status, 'incomplete');
  assert.deepEqual([answer(between).status, answer(between).label], ['warn', 'Incomplete']);
  assert.match(answer(between).headline, /^The line clears the ground by 14\.3 ft after the design load, and 14 ft is needed\. Years of creep can bring that down to 12\.1 ft\. Enter the final sag/);
  assert.ok(answer(between).measures.slice(0, 2).every(measure => measure.status === 'na'), 'no green bar');
  assert.deepEqual([need(12).status, answer(need(12)).status], ['pass', 'pass'], 'the margin covers the creep');
  assert.deepEqual([need(15).status, answer(need(15)).status], ['fail', 'fail'], 'too low before any creep');

  // The maker's final sag decides, both ways.
  assert.equal(need(14, { makerFinalSagFt: 47.69 }).status, 'fail');
  assert.match(answer(need(14, { makerFinalSagFt: 47.69 })).headline, /^The line hangs 1\.7 ft too low\. The 1,200 ft span sags 47\.7 ft by the final sag that you entered\./);
  assert.equal(need(12, { makerFinalSagFt: 47.69 }).status, 'pass');
  assert.equal(need(14, { makerFinalSagFt: 4.769 }).status, 'incomplete', 'a slip in the decimal point is no pass');
  assert.throws(() => need(14, { makerFinalSagFt: 0 }), /more than 0 ft/);

  // Nothing says what a typed conductor is made of.
  const { kind: _kind, steelShare: _share, ...typed } = DRAKE;
  assert.equal(need(5, { conductor: typed }).status, 'incomplete');
  assert.match(answer(need(5, { conductor: typed })).headline, /Creep is not in it\. Choose what the conductor is made of/);
  assert.equal(need(5, { conductor: { ...typed, kind: 'acsr' } }).status, 'pass');
  // Without much steel it creeps faster at 212 °F than the allowance covers.
  const hot = { stringingTemps: { min: 0, max: 212, step: 212 } };
  assert.equal(need(2, { ...hot, conductor: { ...typed, kind: 'acsr' } }).status, 'incomplete');
  assert.equal(need(2, hot).status, 'pass', 'Drake has 14% steel');
  // The steel of a typed conductor isn't known, so the answer says that and not that it creeps faster.
  const typedHot = answer(need(2, { ...hot, conductor: { ...typed, kind: 'acsr' } }));
  assert.equal(typedHot.label, 'Incomplete');
  assert.match(typedHot.headline, /The page does not know how much steel this conductor has, and with little steel it creeps faster when it runs this hot\. Choose the conductor from the list, or enter its final sag from the maker’s table or a SAG10 run\.$/);
  // One known to have little steel (below 7.5%) and one with none do creep faster.
  for (const conductor of [{ ...typed, kind: 'acsr', steelShare: 0.05 }, { ...typed, kind: 'aluminum' }]) assert.match(answer(need(2, { ...hot, conductor })).headline, /This conductor creeps faster when it runs this hot/);
  assert.equal(need(2, { ...hot, conductor: { ...typed, kind: 'acsr' }, makerFinalSagFt: 52 }).status, 'pass', 'the final sag settles it');

  // Any line clears 0 ft or less, so that is not a clearance to check against.
  for (const none of [0, -5]) assert.throws(() => need(none), error => /clearance needed must be more than 0 ft, or blank/.test(error.message) && error.field === 'required-clearance');
  const { status: _status, ...negative } = need(12);
  assert.equal(answer({ ...negative, inputs: { ...negative.inputs, requiredClearanceFt: -5 } }).status, 'info', 'one saved with -5 ft is no pass');

  // A result from before creep was in it was a pass and is no longer shown as one.
  const { longTerm: _longTerm, ...before } = need(12);
  assert.deepEqual([answer(before).status, answer(before).label], ['warn', 'Incomplete']);
  assert.match(answer(before).headline, /Creep is not in this result\. Run the study again/);

  // Published final sags, none of which may be more than the sag with the allowance. USBR as above, for 477 kcmil 24/7 with
  // a maker's 0.846 in, 0.4232 in², 0.614 lb/ft and 17,200 lb. Drake from tables 14.5, 14.6 and 14.9 of
  // https://www.academia.edu/40229202/Sag_and_Tension_of_Conductor , Cosmos from
  // https://iaeimagazine.org/2004/may2004/the-effects-of-ruling-span-on-sag-and-tension/
  const flicker = { kind: 'acsr', diameter: 0.846, area: 0.4232, weight: 0.614, uts: 17200, e: 10.6e6, alpha: 10.9e-6 };
  for (const [conductor, span, loadedLb, district, finals] of [
    [DRAKE, 1200, 10000, 'heavy', [[60, 47.69]]],
    [flicker, 700, 7500, 'heavy', [[0, 12.14]]],
    [DRAKE, 600, 10153, 'heavy', [[0, 7.56], [60, 10.44], [120, 13.24], [212, 15.24]]],
    [DRAKE, 1000, 12116, 'heavy', [[0, 20.09], [60, 24.11], [120, 27.89], [212, 31.47]]],
    [DRAKE, 300, 7664, 'light', [[30, 1.93], [60, 2.61], [90, 3.46], [167, 4.60], [212, 5.20]]],
    [DRAKE, 1000, 6558, 'light', [[30, 27.26], [60, 29.07], [120, 32.50], [212, 35.75]]],
    [CONDUCTOR_LIBRARY[3], 200, 4514, 'heavy', [[212, 5.31]]],
  ]) for (const [tempF, published] of finals) {
    const result = runSagTension({ conductor, spans: [span], district, designTensionPct: 100 * loadedLb / conductor.uts, stringingTemps: { min: 0, max: 212, step: 212 }, maxOperatingTempF: tempF });
    const { longTermSagFt } = result.sagStates.find(state => state.key === 'hot');
    assert.ok(longTermSagFt >= published, `${span} ft ${district} at ${tempF} °F: ${longTermSagFt.toFixed(2)} against ${published}`);
  }

  // At a constant tension the steps give the equation itself, with 5% on top: 795 kcmil AAC, 0.6245 in² at 4,450 psi, 0.088% in ten years.
  approx(creepStrain({ kind: 'aluminum', area: 0.6245, uts: 13900 }, () => 4450 * 0.6245), 1.05 * 0.00088, 1e-9, 'creep of AAC');
  // Power Line Systems: 321.27 millionths in ten years for continuous cast rod with 1.1. Hot-rolled rod has 2.4: 700.9.
  // Their share of the rated strength follows from it: (321.2656 / 1.1 / 87600^0.16)^(1 / 1.3) = 19.41%.
  approx(creepStrain({ kind: 'acsr', area: 1, uts: 100 }, () => 19.41) / 1.05, 700.9e-6, 0.5e-6, 'creep of ACSR');
  assert.equal(creepStrain({ kind: 'other', area: 1, uts: 100 }, () => 20), null);
}
