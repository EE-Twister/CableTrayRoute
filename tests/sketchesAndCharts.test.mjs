/** The drawings, without a browser: every word is inside the picture, clear of the others and large enough, at the widths of a phone, a tablet and a wide window. */
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { buildUpRows, chartFigureHtml, chartNode, chartTable, mountChart, niceTicks, readMarker, valueAt } from '../src/components/chartKit.mjs';
import { createInputSketch, readSketchField, sketchNode } from '../src/components/inputSketch.mjs';
import * as shapes from '../src/components/sketchParts.mjs';
import { findLayoutProblems, readLayout } from '../src/components/svgLayoutCheck.mjs';
import { drawing, h, label, line, textWidth, toMarkup, wrapText } from '../src/components/svgKit.mjs';
import { MiniDocument, MiniEvent } from './helpers/miniDom.mjs';

const WIDTHS = [280, 320, 420, 500, 640, 900];
const clean = (draw, name) => WIDTHS.forEach(width => assert.deepEqual(findLayoutProblems(draw(width)), [], `${name} at ${width} px`));

it('the layout check itself finds what is wrong', () => {
  const draw = (...children) => findLayoutProblems(drawing({ width: 200, height: 60, title: 'x' }, ...children));
  assert.deepEqual(draw(label(10, 20, 'one'), label(10, 40, 'two')), []);
  assert.match(draw(label(10, 20, 'one'), label(12, 22, 'two'))[0], /"one" overlaps "two"/);
  assert.match(draw(label(190, 20, 'too far right'))[0], /runs out of/);
  assert.match(draw(label(10, 20, 'small', { size: 9 }))[0], /9 px, smaller than 11/);
  assert.match(draw(label(10, 20, 'crossed'), line(0, 16, 200, 16))[0], /a line runs through/);
  assert.deepEqual(draw(label(10, 20, 'halo', { halo: true }), line(0, 16, 200, 16)), []);
  assert.match(draw(h('g', { transform: 'translate(180 0)' }, label(10, 20, 'moved')))[0], /runs out/);
});

const lines = {
  type: 'line', title: 'Energy against clearing time', x: { label: 'Clearing time', unit: 's', scale: 'log' }, y: { label: 'Incident energy', unit: 'cal/cm²', scale: 'log' },
  series: [{ name: 'MCC-101', points: [[0.01, 0.4], [0.1, 4], [1, 40], [2, 80]] }, { name: 'SWBD-101', points: [[0.01, 0.7], [0.1, 7], [1, 70], [2, 140]] }],
  limits: [{ value: 40, label: '40 cal/cm²' }, { value: 1.2, label: '1.2 cal/cm²' }, { axis: 'x', value: 2, label: '2 s maximum' }],
  points: [{ x: 0.2, y: 8, label: 'Now: 8 cal/cm²' }], marker: { x: 0.2 },
};
const steps = {
  type: 'line', title: 'Load over a day', x: { label: 'Hour' }, y: { label: 'Load', unit: 'kW', min: 0 }, series: [{ name: 'Load', step: true, points: [[0, 40], [6, 120], [8, 210], [17, 130], [24, 45]] }],
  limits: [{ value: 200, label: 'Transformer 200 kW' }], bands: [{ axis: 'x', from: 8, to: 17, label: 'Working hours', status: 'warn' }],
};
const buildUp = {
  type: 'buildup', title: 'Why the bank is this big', unit: 'kWh', digits: 0, limits: [{ value: 149, label: 'Needed 149 kWh' }],
  steps: [{ label: 'Energy needed', value: 100, total: true }, { label: 'Efficiency', value: 8 }, { label: 'Cold cells', value: 21 }, { label: 'Aging', value: 32 }, { label: 'Diversity', value: -12 }, { label: 'Bank chosen', value: 175, total: true, status: 'pass' }],
};
const bars = {
  type: 'bars', title: 'Load combinations', unit: 'lb/ft', digits: 1, series: ['Vertical', 'Sideways'], limits: [{ value: 70, label: 'Support holds 70 lb/ft' }],
  groups: [{ label: '1.4D', values: [40, 0] }, { label: '1.2D + 1.0W + L + 0.5S', values: [55, 41.5], governs: true }, { label: '0.9D + 1.0W', values: [-18, 41.5] }, { label: '1.2D + 1.0E + L + 0.2S', values: [48, null] }],
};

it('charts fit at every width', () => {
  Object.entries({ lines, steps, buildUp, bars }).forEach(([name, model]) => clean(width => chartNode(model, { width }), name));
  clean(width => chartNode({ ...steps, series: [{ name: 'Flat', points: [[1, 5]] }], limits: [], bands: [] }, { width }), 'one point');
  clean(width => chartNode({ ...steps, series: [{ name: 'None', points: [] }], limits: [], bands: [] }, { width }), 'no points');
});

it('charts name every limit, and a level that was not checked', () => {
  const words = model => readLayout(chartNode(model, { width: 640 })).texts.map(text => text.text);
  assert.ok(words(lines).includes('40 cal/cm²') && words(lines).includes('2 s maximum'));
  assert.ok(words(bars).includes('not checked') && words(bars).includes('Support holds 70 lb/ft'));
  assert.ok(words(buildUp).includes('+21 kWh') && words(buildUp).includes('-12 kWh'));
});

it('works out ticks, steps, sums and what the marker reads', () => {
  assert.deepEqual(niceTicks(0, 210, 5), [0, 50, 100, 150, 200]);
  assert.deepEqual(niceTicks(0.95, 1.05, 4), [0.95, 0.975, 1, 1.025, 1.05]);
  assert.deepEqual(buildUpRows(buildUp).map(row => [row.from, row.to]), [[0, 100], [100, 108], [108, 129], [129, 161], [161, 149], [0, 175]]);
  assert.equal(valueAt(steps.series[0], 7), 120, 'a step holds its value');
  assert.equal(valueAt(steps.series[0], 8), 210, 'and changes at the step');
  assert.equal(valueAt({ name: '', points: [[0, 0], [10, 5]] }, 4), 2);
  assert.equal(valueAt({ name: '', points: [[0, 0], [10, 5]] }, 11), null);
  // Energy goes with time, so 0.2 s gives 8 on the first line and 14 on the second.
  const read = readMarker(lines, 0.2);
  assert.equal(read.text, 'Clearing time 0.2 s: MCC-101 8 cal/cm², SWBD-101 14 cal/cm²');
  assert.deepEqual(chartTable(buildUp).rows[2], ['Cold cells', '21', '129']);
  assert.equal(chartTable({ ...steps, series: [{ name: '', points: Array.from({ length: 500 }, (_, x) => [x, x]) }] }).rows.length, 56);
});

it('every chart comes with its numbers and a description', () => {
  const html = chartFigureHtml(bars);
  assert.match(html, /<figcaption><h3 class="study-chart__title">Load combinations/);
  assert.match(html, /aria-label="Load combinations\. 1\.2D \+ 1\.0W \+ L \+ 0\.5S governs\. Support holds 70 lb\/ft"/);
  assert.match(html, /<th scope="col">Vertical \(lb\/ft\)/);
  assert.match(chartFigureHtml({ ...bars, title: '<i>' }), /&lt;i&gt;/);
});

it('the marker moves with the arrow keys and keeps its grip', () => {
  const document = new MiniDocument('<main><div id="host"></div></main>');
  const host = document.getElementById('host');
  const heard = [];
  const chart = mountChart(host, lines, { onMarker: read => heard.push(read.x) });
  const grip = host.querySelector('.ck-marker');
  assert.equal(grip.getAttribute('role'), 'slider');
  assert.equal(grip.getAttribute('aria-valuenow'), '0.2');
  const press = key => { const event = new MiniEvent('keydown', { bubbles: true }); event.key = key; grip.dispatchEvent(event); };
  press('ArrowRight');
  assert.ok(heard[0] > 0.2 && heard[0] < 0.22, `one step to the right, ${heard[0]}`);
  assert.equal(host.querySelector('.ck-marker'), grip, 'the same element, so the focus stays');
  press('End');
  assert.equal(heard.at(-1), 10, 'the end of the scale');
  assert.match(host.querySelector('.viz-figure__marker').textContent, /no value here/);
  chart.moveMarker(1);
  assert.match(host.querySelector('.viz-figure__marker').textContent, /MCC-101 40 cal\/cm²/);
  chart.update({ ...lines, title: 'New title' });
  assert.match(host.querySelector('.viz-figure__marker').textContent, /Clearing time 1 s/, 'a redraw keeps the marker in place');
});

// ------------------------------------------------------------------ sketches

const tray = {
  title: 'Tray on two supports',
  draw: ({ span, depth }, { width }) => ({
    height: 150, description: `Tray with a span of ${span.text}`,
    parts: [
      shapes.part('depth', shapes.traySide({ x: 20, y: 30, length: width - 40, depth: Math.min(40, depth.num(4) * 5), rungs: 6 })),
      shapes.dimension({ field: 'span', x1: 50, y1: 50, x2: width - 50, y2: 50, offset: 40, text: span.text }),
      [50, width - 50].map(x => shapes.post({ x, y: 50, height: 60 })), shapes.groundLine({ x1: 10, x2: width - 10, y: 110 }),
    ],
  }),
};

it('shapes and symbols stay within their size and their names are clear', () => {
  shapes.SYMBOL_KINDS.forEach(kind => assert.doesNotMatch(toMarkup(shapes.symbol(kind, 40, 40, 32)), /NaN|undefined/, kind));
  const all = [
    shapes.traySection({ x: 20, y: 20, width: 100, depth: 30, cables: [20, 20, 12, 40], cover: true }), shapes.cableSection({ cx: 20, cy: 20, r: 10, conductors: 4, ground: true }),
    shapes.trefoil({ cx: 20, cy: 20, r: 5 }), shapes.conductorRow({ cx: 20, cy: 20, r: 5, count: 3 }), shapes.pipeSection({ cx: 20, cy: 20, r: 9, insulation: 3 }), shapes.pipeSide({ x: 0, y: 0, length: 90, diameter: 20, insulation: 5 }),
    shapes.worker({ x: 20, y: 90, facing: 'left' }), shapes.enclosure({ x: 0, y: 90, width: 50, height: 60, doors: 2 }), shapes.cylinder({ x: 30, y: 90, width: 20, height: 50 }), shapes.building({ x: 0, y: 90, width: 50, height: 40 }),
    shapes.trapeze({ x: 40, y: 50, width: 40, drop: 30 }), shapes.bracket({ x: 10, y: 20, length: 40 }), shapes.brace({ x1: 0, y1: 0, x2: 9, y2: 9 }), shapes.earth(20, 20), shapes.arrow({ x1: 0, y1: 20, x2: 60, y2: 20, text: 'Wind' }), shapes.callout({ x1: 0, y1: 0, x2: 9, y2: 9, text: 'Cover' }),
  ];
  all.forEach(node => assert.doesNotMatch(toMarkup(node), /NaN|undefined/));
  // Four equal conductors in a ring touch neither each other nor the jacket: r = R sin 45 / (1 + sin 45) = 0.414 R.
  const wide = shapes.cableSection({ cx: 0, cy: 0, r: 100, conductors: 4 }).children.slice(1).map(node => node.children[0].attrs);
  const gap = Math.hypot(wide[0].cx - wide[1].cx, wide[0].cy - wide[1].cy) - 2 * wide[0].r;
  assert.ok(gap > 0 && Math.hypot(wide[0].cx, wide[0].cy) + wide[0].r < 100);
  // An upright, a level and a very short dimension.
  assert.deepEqual(findLayoutProblems(drawing({ width: 200, height: 120, title: 'x' }, shapes.dimension({ x1: 40, x2: 40, y1: 10, y2: 90, offset: 10, text: '4 ft' }), shapes.dimension({ x1: 100, x2: 110, y1: 60, y2: 60, offset: 10, text: '1 in' }))), []);
});

it('reads an input: given, missing, out of range, no number, a list', () => {
  const document = new MiniDocument('<main><input id="a" type="number" min="1" max="40" value="12"><select id="s"><option value="">Choose</option><option value="x" selected>Steel</option></select></main>');
  const element = document.getElementById('a');
  const read = (value, field = {}) => { element.value = value; return readSketchField('span', { label: 'Span', unit: 'ft', ...field }, element); };
  assert.deepEqual([read('12').text, read('12').state, read('12').num(5)], ['12 ft', 'ok', 12]);
  assert.deepEqual([read('').text, read('').state, read('').num(5)], ['? ft', 'missing', 5]);
  assert.deepEqual([read('90').state, read('90').problem], ['range', 'should be 1 to 40 ft']);
  assert.equal(read('0', { min: 2, max: undefined }).problem, 'should be 2 to 40 ft');
  assert.equal(readSketchField('x', { label: 'X', value: '7 or so' }).state, 'invalid');
  assert.equal(read('', { optional: true }).state, 'ok');
  // Shown in metres, used in feet: the limits of the box still go with what it shows.
  assert.deepEqual([read('12', { read: field => Number(field.value) * 3.28084, unit: 'm' }).text, Math.round(read('12', { read: field => Number(field.value) * 3.28084 }).num(0)), read('12', { read: () => 100 }).state], ['12 m', 39, 'ok']);
  const list = readSketchField('kind', { label: 'Kind' }, document.getElementById('s'));
  assert.deepEqual([list.value, list.text, list.state], ['x', 'Steel', 'ok']);
});

it('a sketch fits at every width, with values, without them and with a long one', () => {
  const values = (span, depth) => Object.fromEntries([['span', span], ['depth', depth]].map(([key, value]) => [key, readSketchField(key, { label: key, unit: 'ft', value })]));
  [[12, 4], ['', ''], [123456.789, 0]].forEach(given => clean(width => sketchNode({ ...tray, width }, values(...given)), `tray ${given}`));
  const missing = toMarkup(sketchNode({ ...tray, width: 320 }, values('', 4)));
  assert.match(missing, /class="sk-part sk-part--missing"/);
  assert.match(missing, /aria-label="Tray on two supports\. Tray with a span of \? ft\. span is missing"/);
});

it('follows typing, lights up the part being edited, and goes to the field from the drawing', () => {
  const document = new MiniDocument('<main><details><input id="span" type="number" min="1" max="40" value="12"></details><input id="depth" type="number" value=""><div id="host"></div></main>');
  const host = document.getElementById('host');
  const [span, depth] = ['span', 'depth'].map(id => document.getElementById(id));
  const sketch = createInputSketch({ host, root: document, ...tray, fields: { span: { input: '#span', label: 'Span', unit: 'ft' }, depth: { input: '#depth', label: 'Depth', unit: 'in' } } });
  const tell = (element, type) => element.dispatchEvent(new MiniEvent(type, { bubbles: true }));
  const partOf = key => host.querySelector(`[data-sketch-field="${key}"]`);
  assert.match(partOf('span').textContent, /12 ft/);
  assert.equal(host.querySelector('.sketch__problems').textContent, 'Still to enter: Depth.');
  tell(span, 'focusin');
  assert.ok(partOf('span').classList.contains('sk-part--active'));
  span.value = '55';
  tell(span, 'input');
  assert.match(partOf('span').textContent, /55 ft/);
  assert.ok(partOf('span').classList.contains('sk-part--active'), 'still lit after it was drawn again');
  assert.ok(partOf('span').classList.contains('sk-part--range'));
  assert.match(host.querySelector('.sketch__problems').textContent, /Span should be 1 to 40 ft\./);
  tell(span, 'focusout');
  assert.equal(host.querySelector('.sk-part--active'), null);
  let focused = '';
  [span, depth].forEach(element => { element.focus = () => { focused = element.id; }; });
  partOf('span').querySelector('text').dispatchEvent(new MiniEvent('click', { bubbles: true }));
  assert.equal(focused, 'span');
  assert.ok(span.closest('details').open, 'a closed section opens');
  host.querySelector('[data-sketch-go="depth"]').dispatchEvent(new MiniEvent('click', { bubbles: true }));
  assert.equal(focused, 'depth', 'and by keyboard, from the line under the drawing');
  depth.value = '4';
  sketch.refresh();
  assert.doesNotMatch(host.querySelector('.sketch__problems').textContent, /Depth/, 'a value the page fills in shows after refresh()');
  sketch.destroy();
  span.value = '20';
  tell(span, 'input');
  assert.match(partOf('span').textContent, /55 ft/, 'a destroyed sketch no longer listens');
});

it('measures and wraps text on the wide side', () => {
  assert.ok(textWidth('SWBD-101') > 55 && textWidth('SWBD-101') < 75);
  assert.deepEqual(wrapText('one two three four', 50, 13, 2).length, 2);
  assert.match(wrapText('one two three four five six', 40, 13, 2)[1], /…$/);
});
