// @ts-check
/**
 * Charts for the study pages. Each one is worked out at the width it is shown at, so its text stays readable on a
 * phone, and takes its colors from the theme. Under each chart its numbers can be opened as a table.
 *
 *   mountChart(host, model)            draws it, again when the width changes, and gives { update, destroy }
 *   chartFigureHtml(model, { width })  the same as text, for a report or a print view
 *   chartNode(model, { width })        the drawing as data, for tests (see svgLayoutCheck.mjs)
 *
 * `model.type` is one of:
 *   'line'     lines or steps against a limit, with a marker that can be dragged or moved with the arrow keys
 *   'buildup'  bars that add up from a start to a total: why is it this big?
 *   'bars'     groups of bars, such as load combinations, against a capacity line
 *
 * Ranked bars, each with its own limit, stay in resultViz.mjs (barChartHtml).
 */
import { tidyNumber, withUnit } from '../../analysis/answerModel.mjs';
import {
  boxesOverlap, circle, drawAtWidth, drawing, escapeXml, fitText, h, label, line, path, placeLabel, rect, textBox, textWidth, toMarkup, wrapText,
} from './svgKit.mjs';

const SMALL = 12;
const SERIES_STYLES = 4;
const ROWS_IN_TABLE = 60;

/** @typedef {{ label: string, unit?: string, scale?: 'linear' | 'log', min?: number, max?: number, digits?: number }} Axis */
/** @typedef {{ name: string, points: Array<[number, number]>, step?: boolean, dots?: boolean }} Series `step` holds each value until the next point */
/** @typedef {{ value: number, label: string, axis?: 'x' | 'y' }} Limit */
/** @typedef {{ from: number, to: number, label?: string, axis?: 'x' | 'y', status?: 'pass' | 'warn' | 'fail' | 'na' }} Band */
/**
 * @typedef {{
 *   type: 'line', title: string, description?: string, x: Axis, y: Axis, series: Series[], limits?: Limit[], bands?: Band[],
 *   points?: Array<{ x: number, y: number, label: string, status?: string }>, marker?: { x: number, label?: string, min?: number, max?: number }, height?: number
 * }} LineModel `points` are single dots, such as the case at hand. `marker` turns on the movable line and says where it starts.
 */
/**
 * @typedef {{
 *   type: 'buildup', title: string, description?: string, unit?: string, digits?: number, limits?: Limit[],
 *   steps: Array<{ label: string, value: number, total?: boolean, status?: string, note?: string }>
 * }} BuildUpModel a step adds its value to the ones before it, less than 0 takes away. `total` marks a bar that stands from 0: the start, a sum or the size chosen.
 */
/**
 * @typedef {{
 *   type: 'bars', title: string, description?: string, unit?: string, digits?: number, series: string[], limits?: Limit[],
 *   groups: Array<{ label: string, values: Array<number | null>, governs?: boolean, note?: string }>
 * }} BarsModel one value for each series in a group. `governs` marks the group that decides.
 */
/** @typedef {LineModel | BuildUpModel | BarsModel} ChartModel */

// ------------------------------------------------------------------ scales

/** Round steps between two values, both ends included when they are round. @param {number} from @param {number} to @param {number} count */
export function niceTicks(from, to, count = 5) {
  const span = to - from;
  if (!(span > 0)) return [from];
  const rough = span / Math.max(1, count);
  // Two values that differ only in their last digits have no step between them that a number can hold.
  if (!Number.isFinite(span) || rough < Math.max(Math.abs(from), Math.abs(to)) * 1e-12) return [from];
  const decade = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map(factor => factor * decade).find(size => size >= rough * 0.999) || rough;
  const ticks = [];
  for (let index = Math.ceil(from / step - 1e-9); index * step <= to + step * 1e-9; index += 1) ticks.push(Number((index * step).toPrecision(12)));
  return ticks;
}

/** @param {number} from @param {number} to */
function logTicks(from, to) {
  const decades = [];
  for (let power = Math.floor(Math.log10(from) + 1e-9); 10 ** power <= to * 1.0001; power += 1) decades.push(power);
  const steps = decades.length <= 3 ? [1, 2, 5] : [1];
  return decades.flatMap(power => steps.map(step => Number((step * 10 ** power).toPrecision(6)))).filter(tick => tick >= from * 0.9999 && tick <= to * 1.0001);
}

/** A scale from its values. @param {Axis} given @param {number[]} values @param {number} start in pixels @param {number} end */
function makeScale(given, values, start, end) {
  const log = given.scale === 'log';
  // An end that can't be drawn, such as 0 on a log scale, is as good as none.
  const drawable = value => (Number.isFinite(value) && (!log || Number(value) > 0) ? value : undefined);
  const axis = { ...given, min: drawable(given.min), max: drawable(given.max) };
  const usable = values.filter(value => Number.isFinite(value) && (!log || value > 0));
  const [low, high] = usable.length ? [Math.min(...usable), Math.max(...usable)] : [log ? 1 : 0, log ? 10 : 1];
  let [min, max] = [axis.min ?? low, axis.max ?? high];
  if (log) {
    if (axis.min === undefined) min = 10 ** Math.floor(Math.log10(min) + 1e-9);
    if (axis.max === undefined) max = 10 ** Math.ceil(Math.log10(max) - 1e-9);
    if (!(max > min)) max = min * 10;
  } else {
    if (!(max > min)) { max = min + (Math.abs(min) * 0.1 || 1); if (axis.min === undefined) min -= Math.abs(min) * 0.1; }
    const step = niceTicks(min, max)[1] - niceTicks(min, max)[0] || max - min;
    if (axis.min === undefined) min = Math.floor(min / step + 1e-9) * step;
    if (axis.max === undefined) max = Math.ceil(max / step - 1e-9) * step;
  }
  const share = value => (log ? Math.log10(Math.max(value, min * 1e-6) / min) / Math.log10(max / min) : (value - min) / (max - min));
  return {
    min, max, log,
    at: value => start + share(value) * (end - start),
    value: pixel => { const part = Math.min(1, Math.max(0, (pixel - start) / (end - start))); return log ? min * (max / min) ** part : min + part * (max - min); },
    ticks: count => (log ? logTicks(min, max) : niceTicks(min, max, count)),
  };
}

/** Tick texts share their decimals. @param {number[]} ticks @param {boolean} log */
function tickTexts(ticks, log) {
  if (log) return ticks.map(tick => tidyNumber(tick));
  const step = ticks.length > 1 ? Math.abs(ticks[1] - ticks[0]) : 1;
  const decimals = Math.min(6, [0, 1, 2, 3, 4, 5, 6].find(count => Math.abs(Math.round(step * 10 ** count) - step * 10 ** count) < 1e-6) ?? 6);
  return ticks.map(tick => tidyNumber(tick, decimals));
}

/** @param {Axis} axis */
const axisTitle = axis => `${axis.label}${axis.unit ? ` (${axis.unit})` : ''}`;

/**
 * The value of a line at x, or null outside it. Between points it is read along the line as drawn.
 * @param {Series} series @param {number} x @param {{ logX?: boolean, logY?: boolean }} [scales]
 */
export function valueAt(series, x, { logX = false, logY = false } = {}) {
  const points = series.points.filter(([px, py]) => Number.isFinite(px) && Number.isFinite(py)).slice().sort((a, b) => a[0] - b[0]);
  if (!points.length || x < points[0][0] || x > points[points.length - 1][0]) return null;
  // Of points at the same x, the last one counts, as at the foot of a step.
  let index = 0;
  while (index + 1 < points.length && points[index + 1][0] <= x) index += 1;
  const [x1, y1] = points[index];
  const following = points[index + 1];
  if (series.step || !following || x1 === x) return y1;
  const [x2, y2] = following;
  const along = value => (logX ? Math.log10(value) : value);
  const share = (along(x) - along(x1)) / (along(x2) - along(x1));
  return logY && y1 > 0 && y2 > 0 ? 10 ** (Math.log10(y1) + share * (Math.log10(y2) - Math.log10(y1))) : y1 + share * (y2 - y1);
}

// ------------------------------------------------------------------ shared pieces

/** The key above a chart with two series or more. Each has its own color and its own dash or pattern. @param {string[]} names @param {number} width @param {number} top @param {'line' | 'bar'} kind */
function legend(names, width, top, kind) {
  if (names.length < 2) return { nodes: [], height: 0 };
  let [x, y] = [0, top + 12];
  const nodes = names.map((name, index) => {
    const text = fitText(name, width - 34, SMALL);
    const needed = 30 + textWidth(text, SMALL) + 14;
    if (x > 0 && x + needed > width) { x = 0; y += 18; }
    const style = `ck-series ck-series--${index % SERIES_STYLES}`;
    const node = h('g', {}, h('g', { class: style }, kind === 'line' ? line(x, y - 4, x + 24, y - 4, 'ck-line') : seriesBar(x, y - 11, 24, 14, index)), label(x + 30, y, text, { size: SMALL, title: name }));
    x += needed;
    return node;
  });
  return { nodes, height: y - top + 10 };
}

/** The bar of one series. The second carries one light line along it, the third two, so color isn't the only sign. @param {number} x @param {number} y @param {number} width @param {number} height @param {number} index */
const seriesBar = (x, y, width, height, index) => h('g', {}, rect(x, y, width, height, 'ck-bar', { rx: 2 }),
  Array.from({ length: index % SERIES_STYLES }, (_, row) => line(x + 1, y + (height * (row + 1)) / ((index % SERIES_STYLES) + 1), x + width - 1, y + (height * (row + 1)) / ((index % SERIES_STYLES) + 1), 'ck-stripe')));

// ------------------------------------------------------------------ line chart

/** Where everything stands in a line chart. @param {LineModel} model @param {number} width */
function lineFrame(model, width) {
  const key = legend(model.series.map(series => series.name), width, 0, 'line');
  const top = key.height + 28;
  const height = top + (model.height || Math.round(Math.min(280, Math.max(180, width * 0.42)))) + 46;
  const bottom = height - 46;
  const ys = [
    ...model.series.flatMap(series => series.points.map(point => point[1])),
    ...(model.limits || []).filter(limit => limit.axis !== 'x').map(limit => limit.value),
    ...(model.points || []).map(point => point.y),
  ];
  const xs = [
    ...model.series.flatMap(series => series.points.map(point => point[0])),
    ...(model.limits || []).filter(limit => limit.axis === 'x').map(limit => limit.value),
    ...(model.points || []).map(point => point.x),
  ];
  const y = makeScale(model.y, ys, bottom, top);
  const yTicks = y.ticks(5);
  const yTexts = tickTexts(yTicks, y.log);
  const left = Math.ceil(Math.max(...yTexts.map(text => textWidth(text, SMALL)), 14)) + 10;
  const x = makeScale(model.x, xs, left, width - 14);
  return { key, top, bottom, height, left, right: width - 14, x, y, yTicks, yTexts };
}

/** @param {Series} series @param {(value: number) => number} toX @param {(value: number) => number} toY */
function linePath(series, toX, toY) {
  let d = '';
  let previous = null;
  series.points.forEach(([x, y]) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) { previous = null; return; }
    const [px, py] = [toX(x).toFixed(1), toY(y).toFixed(1)];
    d += previous === null ? `M${px} ${py}` : series.step ? `H${px}V${py}` : `L${px} ${py}`;
    previous = y;
  });
  return d;
}

/** Points along a drawn curve, a few pixels apart, so that names can keep clear of it. @param {Series} series @param {(value: number) => number} toX @param {(value: number) => number} toY @returns {Array<[number, number]>} */
function curvePixels(series, toX, toY) {
  const corners = series.points.filter(point => point.every(Number.isFinite)).flatMap(([x, y], index, all) => (series.step && index ? [[toX(x), toY(all[index - 1][1])], [toX(x), toY(y)]] : [[toX(x), toY(y)]]));
  return corners.flatMap(([x, y], index) => {
    const [px, py] = corners[index - 1] || [x, y];
    const count = Math.min(200, Math.max(1, Math.ceil(Math.hypot(x - px, y - py) / 5)));
    return Array.from({ length: count }, (_, step) => /** @type {[number, number]} */ ([px + ((x - px) * (step + 1)) / count, py + ((y - py) * (step + 1)) / count]));
  });
}

/** @param {LineModel} model @param {number} width @param {number | null} markerX */
function lineNode(model, width, markerX) {
  const frame = lineFrame(model, width);
  const { x, y, top, bottom, left, right } = frame;
  const inside = { x: left + 2, y: top + 1, width: right - left - 4, height: bottom - top - 2 };
  const clampY = value => Math.min(bottom, Math.max(top, y.at(value)));
  const clampX = value => Math.min(right, Math.max(left, x.at(value)));
  /** @type {import('./svgKit.mjs').Box[]} */
  const taken = [];
  const curves = model.series.flatMap(series => curvePixels(series, clampX, clampY));
  const onCurve = box => curves.some(([px, py]) => px > box.x - 3 && px < box.x + box.width + 3 && py > box.y - 2 && py < box.y + box.height + 2);

  // The movable line starts somewhere, and a name under it can't be read.
  if (markerX !== null) taken.push({ x: clampX(markerX) - 3, y: top, width: 6, height: bottom - top });
  // Level limits first: their names sit at the right end, above the line unless something is there already.
  const limits = (model.limits || []).filter(limit => limit.value >= (limit.axis === 'x' ? x : y).min && limit.value <= (limit.axis === 'x' ? x : y).max);
  const limitNodes = limits.map(limit => {
    const text = fitText(limit.label, inside.width - 8, SMALL);
    if (limit.axis === 'x') {
      const px = x.at(limit.value);
      const rows = [14, 30, 46, 62].flatMap(down => [{ x: px + 5, y: top + down }, { x: px - 5, y: top + down, anchor: /** @type {'end'} */ ('end') }]);
      return h('g', {}, line(px, top, px, bottom, 'ck-limit'), placeLabel(text, rows, taken, inside, { size: SMALL, halo: true, title: limit.label }, onCurve));
    }
    const py = y.at(limit.value);
    const places = [right - 5, (left + right) / 2, left + 5].flatMap((px, place) => [py - 5, py + 14].map(baseline => ({ x: px, y: baseline, anchor: /** @type {'end' | 'middle' | 'start'} */ (['end', 'middle', 'start'][place]) })));
    return h('g', {}, line(left, py, right, py, 'ck-limit'), placeLabel(text, places, taken, inside, { size: SMALL, halo: true, title: limit.label }, onCurve));
  });
  const bandNodes = (model.bands || []).map(band => {
    const [from, to] = band.axis === 'x' ? [clampX(band.from), clampX(band.to)] : [clampY(band.to), clampY(band.from)];
    const [bx, by, bw, bh] = band.axis === 'x' ? [from, top, to - from, bottom - top] : [left, from, right - left, to - from];
    const text = band.label || '';
    const places = band.axis === 'x' ? [bottom - 8, top + 14].map(py => ({ x: bx + bw / 2, y: py, anchor: /** @type {'middle'} */ ('middle') })) : [{ x: bx + 6, y: by + 14 }, { x: bx + 6, y: by + bh - 5 }];
    const room = band.axis === 'x' ? bw >= textWidth(text, SMALL) : bh >= 16;
    return h('g', { class: `viz-bar--${band.status || 'na'}` }, rect(bx, by, bw, bh, 'ck-band'), text && room ? placeLabel(text, places, taken, inside, { size: SMALL, halo: true }, onCurve) : null);
  });
  const pointNodes = (model.points || []).map(point => {
    const [px, py] = [clampX(point.x), clampY(point.y)];
    taken.push({ x: px - 6, y: py - 6, width: 12, height: 12 });
    return { point, px, py };
  }).map(({ point, px, py }) => h('g', { class: point.status ? `viz-bar--${point.status}` : '' }, circle(px, py, 5, 'ck-dot'),
    placeLabel(point.label, [{ x: px + 9, y: py - 6 }, { x: px - 9, y: py - 6, anchor: 'end' }, { x: px + 9, y: py + 15 }, { x: px - 9, y: py + 15, anchor: 'end' }, { x: px, y: py - 22, anchor: 'middle' }, { x: px, y: py + 30, anchor: 'middle' }], taken, inside, { size: SMALL, halo: true, bold: true }, onCurve)));

  const xTicks = x.ticks(Math.max(2, Math.floor((right - left) / 80)));
  /** @type {import('./svgKit.mjs').Box | null} */
  let lastTick = null;
  const xLabels = tickTexts(xTicks, x.log).map((text, index) => {
    const wide = textWidth(text, SMALL) / 2;
    const px = Math.min(width - wide - 1, Math.max(wide + 1, x.at(xTicks[index])));
    const box = textBox(px, bottom + 19, text, 'middle', SMALL);
    if (lastTick && boxesOverlap({ ...box, x: box.x - 6 }, lastTick)) return null;
    lastTick = box;
    return label(px, bottom + 19, text, { anchor: 'middle', size: SMALL, className: 'sk-text--muted' });
  });
  return drawing({ width, height: frame.height, title: model.title, description: describeChart(model), links: Boolean(model.marker), className: `ck-chart${model.marker ? ' ck-chart--marker' : ''}` },
    frame.key.nodes,
    label(0, top - 14, fitText(axisTitle(model.y), width - 4, SMALL), { size: SMALL, className: 'sk-text--muted' }),
    bandNodes,
    frame.yTicks.map((tick, index) => [line(left, y.at(tick), right, y.at(tick), 'ck-grid'), label(left - 6, y.at(tick) + 4, frame.yTexts[index], { anchor: 'end', size: SMALL, className: 'sk-text--muted' })]),
    line(left, bottom, right, bottom, 'ck-axis'),
    xLabels,
    label((left + right) / 2, bottom + 38, fitText(axisTitle(model.x), right - left, SMALL), { anchor: 'middle', size: SMALL, className: 'sk-text--muted' }),
    limitNodes,
    model.series.map((series, index) => h('g', { class: `ck-series ck-series--${index % SERIES_STYLES}` },
      path(linePath(series, clampX, clampY), 'ck-line'),
      series.dots ? series.points.map(([px, py]) => h('g', {}, h('title', {}, `${series.name}: ${withUnit(px, model.x.unit, model.x.digits)}, ${withUnit(py, model.y.unit, model.y.digits)}`), circle(clampX(px), clampY(py), 4, 'ck-dot'))) : null)),
    pointNodes,
    markerX === null ? null : markerNode(model, frame, markerX));
}

/** What the marker says. @param {LineModel} model @param {number} x */
export function readMarker(model, x) {
  const values = model.series.map(series => ({ name: series.name, y: valueAt(series, x, { logX: model.x.scale === 'log', logY: model.y.scale === 'log' }) }));
  const where = `${model.marker?.label || model.x.label} ${withUnit(x, model.x.unit, model.x.digits)}`;
  const said = values.filter(item => item.y !== null).map(item => `${values.length > 1 ? `${item.name} ` : ''}${withUnit(item.y, model.y.unit, model.y.digits)}`);
  return { x, values, text: `${where}: ${said.length ? said.join(', ') : 'no value here'}` };
}

/** @param {LineModel} model @param {ReturnType<typeof lineFrame>} frame @param {number} markerX */
function markerNode(model, frame, markerX) {
  const px = frame.x.at(markerX);
  const read = readMarker(model, markerX);
  return h('g', {
    class: 'ck-marker', role: 'slider', tabindex: '0', 'aria-label': `${model.marker?.label || model.x.label}, move with the arrow keys`,
    'aria-valuemin': Number(frame.x.min.toPrecision(6)), 'aria-valuemax': Number(frame.x.max.toPrecision(6)), 'aria-valuenow': String(Number(markerX.toPrecision(6))), 'aria-valuetext': read.text,
  }, markerParts(model, frame, px, read));
}

/** @param {LineModel} model @param {ReturnType<typeof lineFrame>} frame @param {number} px @param {ReturnType<typeof readMarker>} read */
function markerParts(model, frame, px, read) {
  return [
    rect(px - 12, frame.top, 24, frame.bottom - frame.top, 'ck-marker-area'),
    line(px, frame.top, px, frame.bottom, 'ck-marker-line'),
    h('circle', { cx: px, cy: frame.bottom, r: 7, class: 'ck-marker-grip' }),
    read.values.map((item, index) => (item.y === null ? null : h('g', { class: `ck-series ck-series--${index % SERIES_STYLES}` }, circle(px, Math.min(frame.bottom, Math.max(frame.top, frame.y.at(item.y))), 4.5, 'ck-dot')))),
  ];
}

// ------------------------------------------------------------------ bars that add up

/** @param {BuildUpModel} model @returns {Array<{ label: string, note: string, value: number, from: number, to: number, total: boolean, status: string }>} */
export function buildUpRows(model) {
  let sum = 0;
  return model.steps.map(step => {
    const from = step.total ? 0 : sum;
    sum = step.total ? step.value : sum + step.value;
    return { label: step.label, note: step.note || '', value: step.value, from, to: sum, total: Boolean(step.total), status: step.status || '' };
  });
}

/** Level bars share one frame: names at the left where there is room, above their bar where there isn't. @param {number} width @param {string[]} names */
function barColumns(width, names) {
  const wanted = Math.min(230, Math.max(...names.map(name => textWidth(name, 13, true)), 60) + 14);
  const beside = width >= 520;
  return { beside, left: beside ? Math.min(wanted, width * 0.4) : 0 };
}

/** The names of limits above level bars, each at its line, on as many rows as they need. @param {Limit[]} limits @param {(value: number) => number} toX @param {number} width */
function limitNames(limits, toX, width) {
  /** @type {import('./svgKit.mjs').Box[]} */
  const taken = [];
  const frame = { x: 0, y: 0, width, height: 1000 };
  const nodes = limits.map(limit => {
    const px = toX(limit.value);
    const text = fitText(limit.label, width - 6, SMALL);
    const wide = textWidth(text, SMALL) / 2;
    const middle = Math.min(width - wide - 1, Math.max(wide + 1, px));
    return placeLabel(text, [12, 28, 44, 60].map(down => ({ x: middle, y: down, anchor: /** @type {'middle'} */ ('middle') })), taken, frame, { size: SMALL, title: limit.label });
  });
  return { nodes, height: taken.length ? Math.max(...taken.map(box => box.y + box.height)) + 6 : 0 };
}

/**
 * Where a number beside a bar starts: past the line of a limit that would run through it.
 * @param {number} end of the bar @param {string} text @param {number[]} lines the limits, in px @param {number} width
 */
function besideLimit(end, text, lines, width) {
  const wide = textWidth(text, SMALL, true);
  const crossed = lines.filter(px => px > end && px < end + 8 + wide);
  const past = Math.max(end, ...crossed) + 6;
  return past + wide <= width ? past : end + 6;
}

/** @param {BuildUpModel} model @param {number} width */
function buildUpNode(model, width) {
  const rows = buildUpRows(model);
  const limits = model.limits || [];
  const texts = rows.map((row, index) => `${!row.total && index && row.value > 0 ? '+' : ''}${withUnit(row.value, model.unit, model.digits)}`);
  const widest = Math.max(...texts.map(text => textWidth(text, SMALL, true)), 20) + 12;
  const { beside, left } = barColumns(width, rows.map(row => row.label));
  const scale = makeScale({ label: '' }, [0, ...rows.flatMap(row => [row.from, row.to]), ...limits.map(limit => limit.value)], left + 2, width - widest);
  const names = limitNames(limits, scale.at, width);
  const pitch = beside ? 34 : 48;
  const [thick, down] = [18, beside ? 8 : 24];
  const top = names.height;
  const height = top + rows.length * pitch + 6;
  return drawing({ width, height, title: model.title, description: describeChart(model), className: 'ck-chart' },
    names.nodes,
    rows.map((row, index) => {
      const y = top + index * pitch;
      const [x1, x2] = [scale.at(Math.min(row.from, row.to)), scale.at(Math.max(row.from, row.to))];
      const kind = row.total ? 'ck-bar--total' : row.value < 0 ? 'ck-bar--less' : 'ck-bar--more';
      return h('g', { class: row.status ? `viz-bar--${row.status} ck-bar--status` : '' },
        h('title', {}, `${row.label}: ${texts[index]}${row.note ? `. ${row.note}` : ''}`),
        rect(x1, y + down, Math.max(2, x2 - x1), thick, `ck-bar ${kind}`, { rx: 3 }),
        index < rows.length - 1 && !rows[index + 1].total ? line(scale.at(row.to), y + down + thick, scale.at(row.to), y + pitch + down, 'ck-joint') : null);
    }),
    limits.map(limit => line(scale.at(limit.value), top, scale.at(limit.value), height - 4, 'ck-limit')),
    rows.map((row, index) => {
      const y = top + index * pitch;
      return [
        beside ? label(left - 8, y + down + 13, fitText(row.label, left - 12, 13, row.total), { anchor: 'end', bold: row.total }) : label(0, y + 16, fitText(row.label, width - 2, 13, row.total), { bold: row.total, halo: true }),
        label(besideLimit(scale.at(Math.max(row.from, row.to)), texts[index], limits.map(limit => scale.at(limit.value)), width), y + down + 13, texts[index], { size: SMALL, bold: true, halo: true }),
      ];
    }));
}

// ------------------------------------------------------------------ groups of bars

/** @param {BarsModel} model @param {number} width */
function barsNode(model, width) {
  const limits = model.limits || [];
  const texts = model.groups.map(group => model.series.map((_, index) => withUnit(group.values[index], model.unit, model.digits)));
  const widest = Math.max(...texts.flat().map(text => textWidth(text, SMALL)), 20) + 12;
  const key = legend(model.series, width, 0, 'bar');
  const { beside, left } = barColumns(width, model.groups.map(group => group.label));
  const numbers = model.groups.flatMap(group => group.values).filter(value => value !== null);
  const below = numbers.some(value => value < 0);
  const scale = makeScale({ label: '' }, [0, ...numbers, ...limits.map(limit => limit.value)], left + (below ? widest : 2), width - widest);
  const names = limitNames(limits, scale.at, width);
  const [thick, gap] = [14, 3];
  const inner = model.series.length * (thick + gap);
  const wrapped = model.groups.map(group => wrapText(group.label, beside ? (left - 12) / 1.06 : width - 80, 13, beside ? Math.max(1, Math.floor((inner + 10) / 16)) : 2));
  let y = key.height + names.height;
  const top = y;
  /** @type {import('./svgKit.mjs').SvgChild[]} */
  const words = [];
  const zero = scale.at(0);
  const groups = model.groups.map((group, row) => {
    const lines = wrapped[row];
    const start = y + (beside ? 6 : 6 + lines.length * 16);
    const size = Math.max(inner, beside ? lines.length * 16 : 0);
    y = start + size + 8;
    const middle = start + inner / 2 - ((lines.length - 1) * 16) / 2 + 3;
    lines.forEach((text, index) => words.push(beside
      ? label(left - 8, middle + index * 16, text, { anchor: 'end', bold: group.governs, title: group.label })
      : label(3, start - (lines.length - 1 - index) * 16 - 5, text, { bold: group.governs, halo: true, title: group.label })));
    return h('g', {},
      group.governs ? rect(1, start - (beside ? 5 : lines.length * 16 + 3), width - 2, y - start + (beside ? 2 : lines.length * 16), 'ck-governs') : null,
      model.series.map((name, index) => {
        const value = group.values[index];
        const by = start + index * (thick + gap);
        if (value === null || value === undefined) {
          words.push(label(zero + 6, by + 11, 'not checked', { size: SMALL, className: 'sk-text--muted', halo: true }));
          return null;
        }
        const end = scale.at(value);
        words.push(label(value < 0 ? end - 6 : end + 6, by + 11, texts[row][index], { size: SMALL, anchor: value < 0 ? 'end' : 'start', halo: true }));
        return h('g', { class: `ck-series ck-series--${index % SERIES_STYLES}` }, h('title', {}, `${group.label}, ${name}: ${texts[row][index]}`), seriesBar(Math.min(zero, end), by, Math.max(2, Math.abs(end - zero)), thick, index));
      }));
  });
  return drawing({ width, height: y, title: model.title, description: describeChart(model), className: 'ck-chart' },
    key.nodes, h('g', { transform: `translate(0 ${key.height})` }, names.nodes), groups,
    line(zero, top, zero, y - 4, 'ck-axis'),
    limits.map(limit => line(scale.at(limit.value), top, scale.at(limit.value), y - 4, 'ck-limit')),
    words);
}

// ------------------------------------------------------------------ all of them

/** What a chart shows, in words, when the model has no description. @param {ChartModel} model */
function describeChart(model) {
  if (model.description) return model.description;
  const limits = (model.limits || []).map(limit => limit.label).join(', ');
  const first = model.type === 'line' ? `${model.series.map(series => series.name).join(', ')} against ${model.x.label.toLowerCase()}`
    : model.type === 'buildup' ? buildUpRows(model).map(row => `${row.label} ${withUnit(row.value, model.unit, model.digits)}`).join(', ')
      : model.groups.filter(group => group.governs).map(group => `${group.label} governs`).join(', ');
  return [first, limits].filter(Boolean).join('. ');
}

/** @param {ChartModel} model @param {{ width?: number, markerX?: number | null }} [options] @returns {import('./svgKit.mjs').SvgNode} */
export function chartNode(model, { width = 640, markerX } = {}) {
  if (model.type === 'buildup') return buildUpNode(model, width);
  if (model.type === 'bars') return barsNode(model, width);
  return lineNode(model, width, markerX ?? model.marker?.x ?? null);
}

/** @param {ChartModel} model @returns {{ head: string[], rows: string[][], note: string }} */
export function chartTable(model) {
  if (model.type === 'buildup') return { head: ['Step', `Amount${model.unit ? ` (${model.unit})` : ''}`, 'Sum so far'], rows: buildUpRows(model).map(row => [row.label, tidyNumber(row.value, model.digits), tidyNumber(row.to, model.digits)]), note: '' };
  if (model.type === 'bars') return { head: ['', ...model.series.map(name => `${name}${model.unit ? ` (${model.unit})` : ''}`)], rows: model.groups.map(group => [group.label, ...model.series.map((_, index) => tidyNumber(group.values[index] ?? null, model.digits))]), note: '' };
  const several = model.series.length > 1;
  const all = model.series.flatMap(series => series.points.map(([x, y]) => [...(several ? [series.name] : []), tidyNumber(x, model.x.digits), tidyNumber(y, model.y.digits)]));
  const every = Math.ceil(all.length / ROWS_IN_TABLE);
  return { head: [...(several ? ['Line'] : []), axisTitle(model.x), axisTitle(model.y)], rows: all.filter((_, index) => index % every === 0), note: every > 1 ? `One in ${every} points is listed.` : '' };
}

/** @param {ChartModel} model */
function tableHtml(model) {
  const { head, rows, note } = chartTable(model);
  const limits = (model.limits || []).map(limit => limit.label);
  return `<details class="viz-numbers"><summary>Show the numbers</summary><div class="viz-numbers__box" tabindex="0" role="region" aria-label="${escapeXml(`${model.title}, numbers`)}"><table>
    <thead><tr>${head.map(text => `<th scope="col">${escapeXml(text)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(row => `<tr>${row.map(text => `<td>${escapeXml(text)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
    ${[...limits, note].filter(Boolean).map(text => `<p class="field-hint">${escapeXml(text)}</p>`).join('')}</details>`;
}

/**
 * @param {ChartModel} model
 * @param {{ width?: number, heading?: string, table?: boolean }} [options] `heading` is the tag of the title in the page
 */
export function chartFigureHtml(model, { width = 640, heading = 'h3', table = true } = {}) {
  const marker = model.type === 'line' && model.marker ? `<p class="viz-figure__marker" aria-live="off">${escapeXml(readMarker(model, model.marker.x).text)}</p>` : '';
  return `<figure class="viz-figure"><figcaption><${heading} class="study-chart__title">${escapeXml(model.title)}</${heading}></figcaption>
    <div class="viz-figure__plot">${toMarkup(chartNode(model, { width }))}</div>${marker}${table ? tableHtml(model) : ''}</figure>`;
}

/**
 * Draws a chart in the page and keeps it at the width of its host.
 * @param {any} host
 * @param {ChartModel} model
 * @param {{ heading?: string, table?: boolean, onMarker?: (read: ReturnType<typeof readMarker>) => void }} [options] `onMarker` hears where the marker is moved to
 */
export function mountChart(host, model, { heading, table, onMarker } = {}) {
  let shown = model;
  let markerX = model.type === 'line' ? model.marker?.x ?? null : null;
  /** @type {any} */
  let plot = null;
  let sized = { redraw() {}, stop() {} };
  let width = 640;

  const paint = next => {
    width = next;
    plot.innerHTML = toMarkup(chartNode(shown, { width, markerX }));
  };
  /** Moves the marker without drawing the rest again, so that the grip keeps the focus. @param {number} x */
  const moveMarker = x => {
    if (shown.type !== 'line' || !shown.marker) return;
    const frame = lineFrame(shown, width);
    markerX = Math.min(shown.marker.max ?? frame.x.max, Math.max(shown.marker.min ?? frame.x.min, x));
    const read = readMarker(shown, markerX);
    const grip = plot.querySelector('.ck-marker');
    if (grip) {
      grip.innerHTML = markerParts(shown, frame, frame.x.at(markerX), read).flat().filter(Boolean).map(node => toMarkup(/** @type {any} */ (node))).join('');
      grip.setAttribute('aria-valuenow', String(Number(markerX.toPrecision(6))));
      grip.setAttribute('aria-valuetext', read.text);
    }
    const line = host.querySelector('.viz-figure__marker');
    if (line) line.textContent = read.text;
    onMarker?.(read);
  };
  const xUnder = event => {
    const box = plot.querySelector('svg')?.getBoundingClientRect();
    return box?.width ? lineFrame(/** @type {LineModel} */ (shown), width).x.value(((event.clientX - box.left) / box.width) * width) : null;
  };
  const build = () => {
    sized.stop();
    const open = host.querySelector('.viz-numbers')?.open;
    host.innerHTML = chartFigureHtml(shown, { width, heading, table });
    if (open) host.querySelector('.viz-numbers')?.setAttribute('open', '');
    plot = host.querySelector('.viz-figure__plot');
    sized = drawAtWidth(plot, paint);
    if (shown.type !== 'line' || !shown.marker) return;
    let dragging = false;
    const follow = event => { const x = xUnder(event); if (x !== null) moveMarker(x); };
    plot.addEventListener('pointerdown', event => {
      dragging = true;
      plot.setPointerCapture?.(event.pointerId);
      follow(event);
      plot.querySelector('.ck-marker')?.focus?.({ preventScroll: true });
      event.preventDefault();
    });
    plot.addEventListener('pointermove', event => { if (dragging) follow(event); });
    ['pointerup', 'pointercancel'].forEach(type => plot.addEventListener(type, () => { dragging = false; }));
    plot.addEventListener('keydown', event => {
      const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 10, PageDown: -10, Home: -1000, End: 1000 }[event.key];
      if (!step || markerX === null) return;
      event.preventDefault();
      const { x, left, right } = lineFrame(/** @type {LineModel} */ (shown), width);
      moveMarker(x.value(x.at(markerX) + (step * (right - left)) / 100));
    });
  };
  build();
  return {
    /** @param {ChartModel} next the marker stays where it was unless the new model names another place */
    update(next) {
      const moved = next.type === 'line' && next.marker?.x !== (shown.type === 'line' ? shown.marker?.x : undefined);
      shown = next;
      if (next.type !== 'line' || !next.marker) markerX = null;
      else if (moved || markerX === null) markerX = next.marker.x;
      build();
      if (next.type === 'line' && next.marker && markerX !== null) moveMarker(markerX);
    },
    moveMarker,
    destroy() { sized.stop(); host.innerHTML = ''; },
  };
}
