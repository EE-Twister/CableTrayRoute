/**
 * The drawings of the structural and raceway pages at the widths they are shown at, with nothing entered, with a
 * normal case and with extreme values: no words over each other, cut off, too small or crossed by a line.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setUnitSystem } from '../units.js';
import { readSketchField, sketchNode } from '../src/components/inputSketch.mjs';
import { toMarkup } from '../src/components/svgKit.mjs';
import { findLayoutProblems } from '../src/components/svgLayoutCheck.mjs';
import { bracingSketch, strengthChart } from '../src/cable-fault-bracing/drawing.mjs';
import { chartNode } from '../src/components/chartKit.mjs';
import { calcCableFaultBracing } from '../analysis/cableFaultBracing.mjs';
import { bendSketch } from '../src/conduit-bend/drawing.mjs';
import { checkConduit, describeConduitFill } from '../analysis/conduitFillCheck.mjs';
import { typicalCable } from '../analysis/typicalCableSize.mjs';
import { conduitSection, packCables } from '../src/conduit-fill/drawing.mjs';
import { layOutTray } from '../src/tray-fill/packing.mjs';
import { trayFillSketch } from '../src/tray-fill/section.mjs';
import { measured } from '../src/structural/sketchFields.mjs';
import { productSketch } from '../src/product-config/drawing.mjs';
import { detectClashes } from '../analysis/clashDetect.mjs';
import { buildTrayHardwareBOM, buildTypedRunBOM } from '../analysis/trayHardware.mjs';
import { takeoffPlan } from '../src/tray-hardware/drawing.mjs';
import { runSubstationLayout } from '../analysis/substationLayout.mjs';
import { yardPlan } from '../src/substation/drawing.mjs';
import { clashViews, pairSketch } from '../src/clash/drawing.mjs';
import { worstFirst } from '../src/clash/results.mjs';
import { lineSketch, sagChart } from '../src/sag-tension/drawing.mjs';
import { CONDUCTOR_LIBRARY, runSagTension } from '../analysis/sagTension.mjs';
import { combinationsSketch, seismicSketch, spanSketch, windSketch } from '../src/structural/structuralSketches.mjs';

const WIDTHS = [280, 320, 500, 540, 640];
/** What the page's own ticks and lists would give; a tick is read from its element. */
const TICKS = ['everyTray', 'fromDiameter', 'crossing'];
const valuesOf = (sketch, given) => Object.fromEntries(Object.entries(sketch.fields).map(([key, field]) => [key, TICKS.includes(key)
  ? readSketchField(key, { ...field, input: undefined }, { type: 'checkbox', checked: Boolean(given[key]) })
  : field.read ? readSketchField(key, { ...field, input: undefined }, { type: 'text', value: `${given[key] ?? ''}` })
  : readSketchField(key, { ...field, optional: field.optional, input: undefined, value: given[key] })]));
const words = (sketch, given, width = 640) => toMarkup(sketchNode({ ...sketch, width }, valuesOf(sketch, given)));

const CASES = {
  windSketch: [windSketch, [
    { speed: 115, height: 20, width: 12, side: 6, span: 12, cover: 'none', fill: 'partial', weight: 25, exposure: 'C', construction: 'ladder', kzt: 1 },
    { speed: 300, height: 999, width: 48, side: 12, span: 30, cover: 'solid', fill: 'full', weight: 12345.678, exposure: 'D', construction: 'solid-bottom', kzt: 3 },
    { speed: 90, height: 0, width: 4, side: 4, span: 1, cover: 'ventilated', fill: 'empty', weight: 0, exposure: 'B', construction: 'ladder', kzt: 1, everyTray: true },
  ]],
  seismicSketch: [seismicSketch, [
    { sds: 1.1, sd1: 0.6, height: 20, roof: 30, weight: 25, risk: 'II', ip: '1.5' },
    { sds: 3.123, sd1: 2, height: 1000, roof: 1000, weight: 12345.67, risk: 'IV', ip: '1.5' },
    { sds: 0.1, sd1: 0.01, height: 0, roof: 30, weight: 25, risk: 'I', ip: '1.0' },
    { sds: 1.1, sd1: 0.6, height: 20, roof: 30, weight: 25, risk: 'II', ip: '1.0', everyTray: true },
  ]],
  spanSketch: [spanSketch, [
    { planned: 14, weight: 60, other: 20, loadClass: '16A' }, { planned: '', weight: 12.5, other: 0, loadClass: '8C' },
    { planned: 1000, weight: 99999, other: 1234.5, loadClass: '20C' }, { planned: 2, weight: 40, other: 0, loadClass: '20A' }, { planned: 10, weight: '', other: 5, loadClass: '12B', everyTray: true },
  ]],
  combinationsSketch: [combinationsSketch, [
    { speed: 115, sds: 1, height: 20, roof: 30, width: 24, span: 10, tray: 8, cables: 22, snow: 20, cover: 'none', fill: 'partial', down: 75, side: 30 },
    { speed: 300, sds: 3.111, height: 1000, roof: 1000, width: 60, span: 60, tray: 88, cables: 2222, snow: 2000, cover: 'solid', fill: 'full', down: 12345.6, side: 12345.6 },
    { speed: 0, sds: 0, height: 0, roof: 10, width: 1, span: 0.5, tray: 0, cables: 0, snow: 0, cover: 'none', fill: 'empty', everyTray: true },
  ]],
  bracingSketch: [bracingSketch, [
    { current: 25, xr: 10, system: 'three-phase', arrangement: 'trefoil', fromDiameter: false, spacing: 50, diameter: 40, interval: 900, factor: 2.5, rating: 20 },
    { current: 25, xr: 10, system: 'three-phase', arrangement: 'flat', fromDiameter: true, spacing: '', diameter: 40, interval: 900, factor: 2.5, rating: '' },
    { current: 250, xr: 100, system: 'single-phase', arrangement: 'flat', fromDiameter: false, spacing: 1, diameter: 1, interval: 10000, factor: 10, rating: 99999.9 },
    { current: 250, xr: 100, system: 'three-phase', arrangement: 'flat', fromDiameter: false, spacing: 2000, diameter: '', interval: 10000, factor: 10, rating: 1 },
    { current: 9999, xr: 100, system: 'three-phase', arrangement: 'trefoil', fromDiameter: false, spacing: 0.1, diameter: '', interval: 3048000, factor: 1000, rating: 9999999 },
    { current: 9999, xr: 100, system: 'three-phase', arrangement: 'flat', fromDiameter: false, spacing: 609600, diameter: '', interval: 3048000, factor: 10, rating: 1 },
  ]],
  bendSketch: [{ ...bendSketch, fields: bendSketch.fields(() => null) }, [
    { type: 'offset', height: 6, angle: 45, size: 1 }, { type: '90', height: 12, angle: 45, size: 0.5 }, { type: 'kick', height: 10, angle: 30, size: 2 },
    { type: 'saddle', height: 3, angle: 30, size: 2 }, { type: '90', height: 4, angle: 45, size: 4 }, { type: 'offset', height: 99999.5, angle: 10, size: 1 }, { type: 'saddle', height: 0, size: 1 },
    { type: '90', height: 40, angle: 45, size: 2, conduitType: 'rigid' },
  ]],
  productSketch: [productSketch, [
    { weight: 30, span: 10, area: 20, fill: 50, depth: 4, type: '', environment: 'indoorDry', application: 'power' },
    { weight: 12345.6, span: 40, area: 9999.99, fill: 100, depth: 6, type: 'fiberglass', environment: 'corrosive', application: 'mixed' },
    { weight: 1, span: 1, area: 0.1, fill: 1, depth: 2, type: 'solidBottom', environment: 'outdoor', application: 'control' }, { weight: 30, span: '', area: '', fill: 50, depth: 4, type: '', environment: 'indoorDry', application: 'power' },
  ]],
  pairSketch: [{ ...pairSketch, fields: { ...pairSketch.fields, apart: { ...pairSketch.fields.apart, optional: false } } }, [
    { widthA: 24, depthA: 4, bottomA: 0, widthB: 12, depthB: 4, bottomB: 0, apart: 22 }, { widthA: 24, depthA: 4, bottomA: 0, widthB: 12, depthB: 4, bottomB: 6, crossing: true },
    { widthA: 24, depthA: 4, bottomA: 0, widthB: 24, depthB: 6, bottomB: 12, apart: 0 }, { widthA: 24, depthA: 4, bottomA: 120, widthB: 12, depthB: 4, bottomB: 0, apart: 9999 },
    { widthA: 24, depthA: 4, bottomA: 0, widthB: 12, depthB: 4, bottomB: 2, apart: 10 },
  ]],
  lineSketch: [lineSketch, [
    { spans: '500, 600, 550', conductor: '0', district: 'heavy', tension: 50, cold: 0, hot: 120, service: 167, height: 35, clearance: 18.5 },
    { spans: '500, 600, 550', conductor: '0', district: 'heavy', tension: 50, cold: 0, hot: 120, service: '', height: 35, clearance: 34 },
    { spans: '1200', conductor: '3', district: 'light', tension: 40, cold: -40, hot: 212, service: 212, height: 5, clearance: 100 },
    { spans: '100', conductor: '0', district: 'heavy', tension: 10, cold: 0, hot: 120, service: '', height: '', clearance: 20 },
    { spans: '99999', conductor: 'custom', weight: '', district: 'heavy', tension: 50, cold: 0, hot: 120, height: 1000, clearance: 999 },
  ]],
};

for (const [name, [sketch, cases]] of Object.entries(CASES)) for (const system of ['metric', 'imperial']) {
  test(`${name} is readable at every width in ${system} units`, () => {
    setUnitSystem(system);
    [...cases, {}].forEach((given, index) => WIDTHS.forEach(width => assert.deepEqual(
      findLayoutProblems(sketchNode({ ...sketch, width }, valuesOf(sketch, given))), [], `case ${index} at ${width} px`,
    )));
  });
}

test('the drawings show what the pages work out', () => {
  // A 6 in offset at 45°: 6 x 1.414 = 8.48 in. A 12 in stub in 1/2 in EMT: 12 - 5 = 7 in from the end. A 4 in stub is shorter than the 28 in take-up of 4 in conduit.
  const bend = CASES.bendSketch;
  assert.match(words(bend[0], bend[1][0]), /45° offset \(counts as 90°\).*8\.48 in/s);
  assert.match(words(bend[0], bend[1][1]), /7 in.*Take-up 5 in/s);
  assert.match(words(bend[0], bend[1][4]), /too short for this bender/);
  // 115 mph, exposure C, 20 ft, 6 in side: 30.56 x 0.85 x 0.85 x 2.0 x 0.5 = 22.1 lb/ft, and 265 lb on a 12 ft span.
  const wind = words(windSketch, CASES.windSketch[1][0]);
  assert.match(wind, /22\.1 lb\/ft/);
  assert.match(wind, /265 lb sideways each/);
  // Class 16A is 50 lb/ft on 16 ft: 16 x √(50 / 80) = 12.65 ft for 60 + 20 lb/ft.
  assert.match(words(spanSketch, CASES.spanSketch[1][0]), /Longest allowed 12\.[67]\d? ft/);
  // Category A needs no braces.
  assert.match(words(seismicSketch, CASES.seismicSketch[1][2]), /No braces needed in category A/);
  assert.match(words(windSketch, {}), /\? mph/);
});

test('the span drawing shows the hot line at the hot temperature', () => {
  // The study beside it gives 8.1 ft at 120 °F for the 600 ft span; the drawing said "Hot, 0 °F" with the cold sag.
  const { service, ...line } = CASES.lineSketch[1][0];
  const said = words(lineSketch, { ...line, service: '' });
  assert.match(said, /Cold, 0 °F: 3\.\d ft of sag/);
  assert.match(said, /Hot, 120 °F: 8\.1 ft of sag/);
});

test('the strength chart says how far apart a cleat can go', () => {
  const result = calcCableFaultBracing({ faultCurrent_kA: 25, xrRatio: 10, systemType: 'three-phase', arrangement: 'trefoil', spacing_mm: 50, cleatSpacing_mm: 900, safetyFactor: 2.5 });
  for (const rating of [null, 5, 20, 500]) {
    for (const width of WIDTHS) assert.deepEqual(findLayoutProblems(chartNode(strengthChart(result, { cleatSpacing_mm: 900, rating_kN: rating }), { width })), [], `${rating} kN at ${width}`);
  }
});

test('the sag chart shows the sag of the longest span and is readable', () => {
  const result = runSagTension({ conductor: CONDUCTOR_LIBRARY[0], spans: [500, 600, 550], district: 'heavy', designTensionPct: 50, stringingTemps: { min: 0, max: 120, step: 20 }, maxOperatingTempF: 167 });
  const chart = sagChart(result);
  // 6.90 ft at 120 °F in the ruling span of 554.5 ft is 6.90 x (600 / 554.5)² = 8.08 ft in the 600 ft span.
  assert.equal(chart.series[0].points.find(([x]) => x === 120)[1].toFixed(2), '8.08');
  assert.equal(chart.series[0].points.at(-1)[0], 167, 'the hottest day is on it');
  for (const width of WIDTHS) assert.deepEqual(findLayoutProblems(chartNode(chart, { width })), []);
});

test('lays each of three equal cables against the wall or another cable, on two sides', () => {
  // Before: the third one stopped a grid step short of the wall and hung free beside it.
  const [R, r] = [1.0335, 0.25];
  const placed = packCables([1, 2, 3].map(row => ({ row, tag: `C-${row}`, odIn: 2 * r })), R);
  const touching = (cable) => [R - r - Math.hypot(cable.x, cable.y), ...placed.filter(other => other !== cable).map(other => Math.hypot(cable.x - other.x, cable.y - other.y) - 2 * r)];
  placed.slice(1).forEach(cable => {
    const gaps = touching(cable);
    assert.ok(gaps.every(gap => gap > -1e-6), 'no overlap');
    assert.ok(gaps.filter(gap => gap < R * 0.01).length >= 2, `${cable.tag}: ${gaps.map(gap => gap.toFixed(3))}`);
  });
});

test('the conduit section is readable, and says which cables have no room', () => {
  const conduits = [
    { type: 'EMT', tradeSize: '1', rows: [{ tag: 'C-1', quantity: 2, conductors: 3, conductor_size: '#12 AWG', od: 0.42 }] },
    { type: 'RMC', tradeSize: '4', rows: [{ tag: 'CBL-MCC-PMP-101-A-LONG-NAME', quantity: 3, od: 0.9 }, { tag: 'B', quantity: 4, od: 0.4 }] },
    { type: 'EMT', tradeSize: '1/2', rows: Array.from({ length: 14 }, (_, index) => ({ tag: `T${index}`, od: 0.3 })) },
    { type: 'EMT', tradeSize: '2', rows: [{ tag: 'x', od: '' }] }, { type: 'EMT', tradeSize: '2', rows: [] }, { type: 'EMT', tradeSize: '1/2', rows: [{ tag: 'x', od: 5 }] },
  ].map(checkConduit);
  conduits.forEach((check, index) => WIDTHS.forEach(width => assert.deepEqual(findLayoutProblems(conduitSection(check, { width })), [], `conduit ${index} at ${width} px`)));
  assert.match(toMarkup(conduitSection(conduits[2], { width: 640 })), /12 do not fit in the picture/);
  // Nothing lies outside the conduit or in another cable.
  const placed = packCables(conduits[1].cables, conduits[1].insideDiameterIn / 2);
  placed.forEach((a, index) => {
    assert.ok(Math.hypot(a.x, a.y) + a.r <= conduits[1].insideDiameterIn / 2 + 1e-6);
    placed.slice(index + 1).forEach(b => assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= a.r + b.r - 0.01, 'two cables overlap'));
  });
});

test('the conduit answer holds the fill against the limit for that many cables', () => {
  // The review's example: 2 x pi x 0.21² / 0.864 = 32.1% with 31% allowed for two cables. EMT 1-1/4 has 1.496 in²: 18.5%.
  const over = checkConduit({ type: 'EMT', tradeSize: '1', rows: [{ tag: 'C-1', quantity: 2, od: 0.42 }] });
  assert.equal(describeConduitFill(over).headline, 'EMT 1 is over by 1.1 points: 32.1% filled, 31% allowed. The smallest EMT that passes is 1-1/4 (18.5%).');
  // A cable without a diameter is no pass. When the others are over already, it is over.
  const part = describeConduitFill(checkConduit({ type: 'EMT', tradeSize: '2', rows: [{ tag: 'A', od: 0.4 }, { tag: 'B', od: '' }] }));
  assert.deepEqual([part.status, part.headline], ['na', 'Not calculated: B has no diameter.']);
  assert.equal(describeConduitFill(checkConduit({ type: 'EMT', tradeSize: '1/2', rows: [{ tag: 'A', od: 0.6 }, { tag: 'B', od: '' }] })).status, 'fail');
  // A blank number was taken as 1 and -5 as 5, and both passed.
  for (const quantity of ['', '0', '-5']) {
    const none = describeConduitFill(checkConduit({ type: 'EMT', tradeSize: '2', rows: [{ tag: 'A', quantity: '1', od: 1.3 }, { tag: 'B', quantity, od: 0.4 }] }));
    assert.deepEqual([none.status, none.headline], ['na', 'Not calculated: B has no number of cables.']);
  }
});

test('a typical cable comes from the list, or is worked out from its conductors', () => {
  assert.equal(typicalCable(3, '4/0 AWG').odIn, 1.55);
  // 3 x #12: 80.8 mil bare + 2 x 25 mil = 0.131 in, x 2.155 = 0.282 in, + 2 x 0.045 in jacket = 0.37 in.
  assert.equal(typicalCable('3', '#12 AWG').odIn, 0.37);
  assert.match(typicalCable('3', '#12 AWG').detail, /^Estimated from 3 conductors of #12 AWG/);
  assert.equal(typicalCable('', '#12 AWG'), null);
  assert.equal(typicalCable(3, 'thick'), null);
});

test('a field that shows metric is held against its limit in the unit of its value', () => {
  // The unit layer keeps 4 in as the value and shows 101.6 mm with a limit of 50.8 mm.
  const field = { type: 'number', value: '4', min: '2', max: '', dataset: { baseUnit: 'in' }, getAttribute: name => ({ min: '50.8' })[name] ?? null };
  assert.equal(readSketchField('depth', measured('#depth', 'Depth', 'in'), field).state, 'ok');
  assert.equal(readSketchField('depth', measured('#depth', 'Depth', 'in'), { ...field, value: '1' }).problem, 'should be 2 in or more');
});

const trayCable = (row, tag, OD, more = {}) => ({ row, tag, OD, count: 3, size: OD > 1.5 ? '4/0 AWG' : '#4 AWG', cableType: 'Power', zone: 1, parallelCount: 1, weight: 1, ...more });
const oneTray = (width, depth) => [{ id: 1, width, depth, label: '' }];
const trayPicture = (width, depth, compartments, cables) => {
  const { layouts, problems } = layOutTray({ compartments, cables, spacing: false });
  const sketch = trayFillSketch(() => ({ layouts, cables }));
  const values = {
    width: readSketchField('width', { ...sketch.fields.width, input: undefined, read: undefined, value: width }), depth: readSketchField('depth', { ...sketch.fields.depth, input: undefined, value: depth }),
    cables: readSketchField('cables', sketch.fields.cables),
  };
  return { layouts, problems, node: size => sketchNode({ ...sketch, width: size }, values) };
};

test('the tray section is readable with few, many, large, missing and bound cables', () => {
  const pictures = [
    [12, 3, oneTray(12, 3), [trayCable(1, 'C-1', 1.55), trayCable(2, 'C-2', 0.88, { parallelCount: 3 }), trayCable(3, 'CBL-MCC-PMP-101-LONG', 0.4)]],
    [36, 4, [1, 2, 3].map(id => ({ id, width: 12, depth: 4, label: ['Power', 'Control and signal', 'X'][id - 1] })), Array.from({ length: 30 }, (_, index) => trayCable(index + 1, `CBL-${index}`, 0.5 + (index % 5) * 0.3, { zone: 1 + index % 3 }))],
    [6, 3, oneTray(6, 3), Array.from({ length: 20 }, (_, index) => trayCable(index + 1, `CBL-${index}`, 1.2))],
    [6, 3, oneTray(6, 3), Array.from({ length: 5 }, (_, index) => trayCable(index + 1, `BIG-${index}`, 2.2))],
    [12, 3, oneTray(12, 3), [trayCable(1, 'A', undefined)]], ['', '', oneTray(12, 3), []],
    [24, 4, oneTray(24, 4), [1, 2, 3].map(row => trayCable(row, `P${row}`, 1.1, { count: 1, size: '500 kcmil', circuitGroup: 1 }))],
    // Values that nobody builds still leave every word inside the picture.
    [24000, 3, oneTray(24000, 3), [trayCable(1, 'C-1', 1.5)]], [12, 24000, oneTray(12, 24000), [trayCable(1, 'CBL-MCC-PMP-101-LONG', 1.5)]],
    [24000.25, 10000.25, oneTray(24000.25, 10000.25), [trayCable(1, 'CBL-MCC-PMP-101-LONG', 24000.25, { parallelCount: 99 }), trayCable(2, 'B', 99999.99), trayCable(3, 'C', 1), trayCable(4, 'CBL-MCC-PMP-104-LONG', 12345.67, { parallelCount: 5 })]],
    [0.5, 0.5, oneTray(0.5, 0.5), [trayCable(1, 'C-1', 1.5)]],
  ].map(given => trayPicture(...given));
  pictures.forEach((picture, index) => [...WIDTHS, 720].forEach(width => assert.deepEqual(findLayoutProblems(picture.node(width)), [], `tray ${index} at ${width} px`)));
  // Three parallel cables take three places.
  assert.equal(pictures[0].layouts[0].placed.length, 5);
  assert.match(toMarkup(pictures[3].node(640)), /3 cables have no room in the width/);
  assert.equal(pictures[6].layouts[0].placed.length, 1, 'three single conductors of a circuit group are bound');
  // Cables that lie in the tray don't overlap.
  const placed = pictures[2].layouts[0].placed;
  placed.forEach((a, index) => placed.slice(index + 1).forEach(b => assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= a.r + b.r - 1e-3)));
});

test('the clash pictures are readable for a few trays, long parallel ones and a crowd', () => {
  const tray = (tray_id, start, end, inside_width = 24) => ({ tray_id, start_x: start[0], start_y: start[1], start_z: start[2], end_x: end[0], end_y: end[1], end_z: end[2], inside_width, tray_depth: 4 });
  const sites = [
    [tray('TR-MAIN', [0, 0, 12], [120, 0, 12]), tray('TR-B', [60, -40, 12.1], [60, 40, 12.1], 12), tray('TR-C', [0, 2.2, 12], [100, 2.2, 12]), tray('TR-RISER', [120, 0, 12], [120, 0, 24]), tray('TR-D', [20, 30, 18], [110, 30, 18])],
    [tray('A', [0, 0, 0], [5, 0, 0])],
    [tray('A', [0, 0, 0], [0, 300, 0]), tray('B', [1, 0, 0.1], [1, 300, 0.1]), tray('C', [2, 0, 0], [2, 300, 0])],
    Array.from({ length: 30 }, (_, index) => tray(`TRAY-LONG-NAME-${index}`, [0, index * 1.5, 10], [100, (index % 7) * 6, 10 + (index % 3) * 0.1])),
  ];
  sites.forEach((trays, index) => {
    const clashes = worstFirst(detectClashes(trays).clashes);
    [...WIDTHS, 960].forEach(width => assert.deepEqual(findLayoutProblems(clashViews(trays, clashes, { width })), [], `trays ${index} at ${width} px`));
  });
  assert.equal(clashViews([{ tray_id: 'no place' }], [], { width: 640 }), null);
});

test('the plan of the parts is readable for joined trays, a grid and typed runs, and marks each fitting', () => {
  const tray = (tray_id, start, end, inside_width = 24) => ({ tray_id, start_x: start[0], start_y: start[1], start_z: start[2], end_x: end[0], end_y: end[1], end_z: end[2], inside_width, tray_depth: 4 });
  const sites = [
    [tray('TR-MAIN', [0, 0, 12], [120, 0, 12]), tray('TR-B', [60, -40, 12], [60, 0, 12], 12), tray('TR-C', [120, 0, 12], [120, 60, 12]), tray('TR-RISER', [120, 60, 12], [120, 60, 24]), tray('TR-D', [0, 0, 12], [-40, 0, 12], 12)],
    [tray('A', [0, 0, 0], [5, 0, 0])],
    Array.from({ length: 30 }, (_, i) => tray(`TRAY-LONG-NAME-${i}`, [(i % 6) * 40, Math.floor(i / 6) * 20, 10], [(i % 6) * 40 + 40, Math.floor(i / 6) * 20, 10])),
  ].map(trays => [trays, buildTrayHardwareBOM(trays), false]);
  const typed = [
    [{ name: 'Run 1', width_in: 24, length_ft: 200, elbows: 2, tees: 1 }, { name: 'Run 2', width_in: 12, length_ft: 40 }],
    [{ name: 'A name of twenty-four ch', width_in: 36, length_ft: 12345, elbows: 2, tees: 1, crosses: 30 }, { name: 'Run 2', width_in: 12, length_ft: 1 }],
  ].map(runs => { const bom = buildTypedRunBOM(runs); return [bom.trays, bom, true]; });
  [...sites, ...typed].forEach(([trays, bom, isTyped], index) => [...WIDTHS, 960].forEach(width => assert.deepEqual(findLayoutProblems(takeoffPlan(trays, bom, { width, typed: isTyped })), [], `parts ${index} at ${width} px`)));
  const picture = toMarkup(takeoffPlan(sites[0][0], sites[0][1], { width: 640 }));
  // The reducer to TR-D, the tee of TR-B, and an elbow at each end of TR-C, once in the picture and once in the key.
  assert.deepEqual(['R', 'T', 'E'].map(letter => picture.split(`data-fitting="${letter}"`).length - 1), [2, 2, 3]);
  assert.match(picture, />2 elbows</);
  assert.equal(takeoffPlan([{ tray_id: 'no place' }], buildTrayHardwareBOM([{ tray_id: 'no place' }]), { width: 640 }), null);
});

test('the yard fits its picture, with four voltages or a long row, and small items keep their tag', () => {
  const item = (tag, type, voltageKv) => ({ id: tag, tag, type, voltageKv });
  const yards = [
    [item('TX-1', 'transformer', 138), item('DS-1', 'disconnect_switch', 138), item('AR-1', 'surge_arrester', 138), item('SWGR-1', 'switchgear', 13.8), item('CTRL', 'control_building', 0.48)],
    [item('AR', 'surge_arrester', 0)],
    Array.from({ length: 40 }, (_, i) => item(`LONG-TAG-NAME-${i}`, ['circuit_breaker', 'surge_arrester', 'transformer'][i % 3], 345)),
    [500, 230, 138, 69, 34.5, 13.8, 4.16, 0.48].flatMap(kv => [item(`CB-${kv}`, 'circuit_breaker', kv), item(`AR-${kv}`, 'surge_arrester', kv)]),
  ].map(equipment => runSubstationLayout({ equipment }));
  yards.forEach((yard, index) => [...WIDTHS, 960].forEach(width => assert.deepEqual(findLayoutProblems(yardPlan(yard, { width })), [], `yard ${index} at ${width} px`)));
  const picture = toMarkup(yardPlan(yards[0], { width: 640 }));
  ['AR-1', 'DS-1', '138 kV', '13.8 kV', '480 V'].forEach(words => assert.ok(picture.includes(`>${words}<`), words));
});
