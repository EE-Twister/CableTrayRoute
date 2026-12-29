// @ts-check
/**
 * The trip band of a breaker whose dials its maker publishes with tolerances: overload, short-time and instantaneous.
 * The two edges of the band are worked out from the dial settings and the readings of the maker's chart in `tripModel`.
 * Each edge is the first of the three to trip, with every tolerance taken to the side that widens the band.
 */
import { snapSettingValue } from './tcc/settingModel.mjs';

/** @typedef {{ current: number, time: number }} Point */
/** A line that trips from `start` up. Between points it is straight on the log-log chart, and it holds its last time. @typedef {{ start: number, points: Point[] }} Element */
/** @typedef {'minimum' | 'maximum'} Edge */

const CHART_TOP_S = 10000;
const CHART_BOTTOM_S = 0.01;
const I2T_SLOPE = 2;
/** The I²t short-time line with a fixed allowance added is not straight on the chart, so it is drawn with this many points. */
const SHORT_TIME_POINTS = 24;

/** The settings that a trip model reads, with the older names that a project may have saved. */
const TRIP_SETTINGS = /** @type {const} */ ({
  pickup: ['pickup', 'longTimePickup'],
  longTimeDelay: ['longTimeDelay'],
  shortTimePickup: ['shortTimePickup'],
  shortTimeDelay: ['shortTimeDelay'],
  shortTimeCurve: ['shortTimeCurve'],
  instantaneous: ['instantaneous', 'instantaneousPickup']
});

/** Whether a setting is one of the dials of this breaker. @param {any} device @param {string} field */
export function isTripDial(device, field) {
  const options = device?.settingOptions?.[field];
  return field in TRIP_SETTINGS && (Array.isArray(options) ? options.length > 1 : Boolean(options));
}

/** @param {any} device @param {string} field @param {any} asked */
function heldToDial(device, field, asked) {
  const own = device.settings[field];
  const options = device.settingOptions?.[field];
  if (!options || asked === undefined || asked === null || asked === '') return own;
  if (Array.isArray(options)) return snapSettingValue(device, field, asked);
  const value = Number(asked);
  return Number.isFinite(value) && value > 0 ? Math.min(Math.max(value, options.min), options.max) : own;
}

/**
 * The settings that a project asks for, held to what the dials of the breaker can do.
 * @param {any} device @param {any} [requested] @returns {Record<string, any>}
 */
export function tripSettings(device, requested = {}) {
  /** @type {Record<string, any>} */
  const held = {};
  for (const [field, names] of Object.entries(TRIP_SETTINGS)) {
    if (device.settings?.[field] === undefined) continue;
    held[field] = heldToDial(device, field, names.map(name => requested?.[name]).find(value => value !== undefined && value !== null));
  }
  const multiples = device.tripModel.shortTime?.pickupMultiples;
  if (multiples) held.shortTimePickup = Math.min(Math.max(held.shortTimePickup, multiples[0] * held.pickup), multiples[1] * held.pickup);
  return held;
}

/** @param {Point[]} points @param {number} current */
function timeAt(points, current) {
  if (current <= points[0].current) return points[0].time;
  const next = points.findIndex(point => point.current >= current);
  if (next < 0) return points[points.length - 1].time;
  const [a, b] = [points[next - 1], points[next]];
  if (b.current === current) return b.time;
  return a.time * (b.time / a.time) ** (Math.log(current / a.current) / Math.log(b.current / a.current));
}

/**
 * The lowest or the highest of several lines up to `end`, with the points where they cross. A line that starts later
 * comes in with a vertical drop.
 * @param {Element[]} elements @param {number} end @param {(...times: number[]) => number} pick @returns {Element}
 */
function combine(elements, end, pick) {
  const first = Math.min(...elements.map(element => element.start));
  const corners = [...new Set(elements.flatMap(element => [element.start, ...element.points.map(point => point.current)]))]
    .concat(end).filter(current => current >= first && current <= end).sort((a, b) => a - b);
  /** @type {number[]} */
  const crossings = [];
  corners.slice(1).forEach((b, i) => {
    const a = corners[i];
    const active = elements.filter(element => element.start <= a);
    active.forEach((one, j) => active.slice(j + 1).forEach(other => {
      const [gapA, gapB] = [a, b].map(current => Math.log(timeAt(one.points, current) / timeAt(other.points, current)));
      if (gapA * gapB < 0) crossings.push(a * (b / a) ** (gapA / (gapA - gapB)));
    }));
  });
  /** @type {Point[]} */
  const points = [];
  for (const current of [...new Set([...corners, ...crossings])].sort((a, b) => a - b)) {
    const at = (/** @type {Element[]} */ list) => pick(...list.map(element => timeAt(element.points, current)));
    const before = elements.filter(element => element.start < current);
    const after = at(elements.filter(element => element.start <= current));
    if (before.length && at(before) !== after) points.push({ current, time: at(before) });
    points.push({ current, time: after });
  }
  return { start: first, points };
}

/** @param {number} time @returns {Point[]} */
const level = time => [{ current: 1, time }];
/** @param {Point[]} points @param {number} current @param {number} [time] */
const scaled = (points, current, time = 1) => points.map(point => ({ current: point.current * current, time: point.time * time }));

/**
 * The overload line at the dial settings, carried on to `end`. Past the maker's line the minimum falls at least as fast
 * as I²t and the maximum no faster.
 * @param {any} longTime @param {Record<string, any>} settings @param {number} end @param {Edge} edge
 */
function overloadLine(longTime, settings, end, edge) {
  if (longTime.delayMultiple) {
    const at = (/** @type {number} */ current) => ({ current, time: settings.longTimeDelay * (longTime.delayMultiple * settings.pickup / current) ** I2T_SLOPE });
    return [at(settings.pickup / 2), at(end * 2)];
  }
  const line = scaled(longTime.line.map((/** @type {number[]} */ [current, time]) => ({ current, time })), settings.pickup / longTime.lineAt);
  const [before, last] = line.slice(-2);
  const slope = Math.log(before.time / last.time) / Math.log(last.current / before.current);
  const carried = edge === 'minimum' ? Math.max(slope, I2T_SLOPE) : Math.min(slope, I2T_SLOPE);
  return [...line, { current: end * 2, time: last.time * (last.current / (end * 2)) ** carried }];
}

/** @param {any} longTime @param {Record<string, any>} settings @param {number} end @param {Edge} edge @returns {Element} */
function overloadEdge(longTime, settings, end, edge) {
  const line = overloadLine(longTime, settings, end, edge);
  const side = edge === 'minimum' ? 0 : 1;
  const widest = edge === 'minimum' ? Math.min : Math.max;
  const start = longTime.pickupBand[side] * settings.pickup;
  const all = (/** @type {Point[][]} */ lists) => lists.map(points => ({ start, points }));
  let band = combine(all([scaled(line, 1, longTime.timeBand[side]), scaled(line, longTime.currentBand[side])]), end, widest);
  // Without a shortest time of its own, a line that is carried on past the instantaneous trip ends at the bottom of the chart.
  band = combine(all([band.points, level(longTime.minimumTimeS?.[side] ?? CHART_BOTTOM_S)]), end, Math.max);
  return combine(all([band.points, level(edge === 'maximum' && longTime.pickupTimeS || CHART_TOP_S)]), end, Math.min);
}

/** @param {any} shortTime @param {Record<string, any>} settings @param {number} end @param {Edge} edge @returns {Element} */
function shortTimeEdge(shortTime, settings, end, edge) {
  const start = shortTime.pickupBand[edge === 'minimum' ? 0 : 1] * settings.shortTimePickup;
  const inverse = settings.shortTimeCurve === 'I2t';
  const reference = shortTime.delayMultiple * settings.pickup;
  const nominal = (/** @type {number} */ current) => Math.max(settings.shortTimeDelay * (inverse ? (reference / current) ** I2T_SLOPE : 1), shortTime.fastestS);
  const knee = inverse ? reference * Math.sqrt(settings.shortTimeDelay / shortTime.fastestS) : 0;
  const currents = knee > start ? Array.from({ length: SHORT_TIME_POINTS }, (_, i) => start * (Math.min(knee, end) / start) ** (i / (SHORT_TIME_POINTS - 1))) : [start];
  const upper = inverse ? shortTime.inverseUpper : shortTime.flatUpper;
  const time = (/** @type {number} */ current) => (edge === 'minimum' ? nominal(current) : Math.max(nominal(current) * upper, nominal(current) + shortTime.leastAllowanceS));
  return { start, points: currents.map(current => ({ current, time: time(current) })) };
}

/** @param {any} device @param {Record<string, any>} settings @param {Edge} edge @returns {Point[]} */
function tripEdge(device, settings, edge) {
  const { longTime, shortTime, instantaneous, endA } = device.tripModel;
  const elements = [overloadEdge(longTime, settings, endA, edge)];
  if (shortTime) elements.push(shortTimeEdge(shortTime, settings, endA, edge));
  elements.push({
    start: instantaneous.pickupBand[edge === 'minimum' ? 0 : 1] * settings.instantaneous,
    points: instantaneous[edge].map((/** @type {number[]} */ [current, time]) => ({ current, time }))
  });
  const { start, points } = combine(elements, endA, Math.min);
  const top = { current: start, time: Math.max(CHART_TOP_S, points[0].time) };
  // A corner that lies on the line between its neighbours says nothing.
  return [top, ...points].filter((point, i, list) => {
    const [before, after] = [list[i - 1], list[i + 1]];
    if (!before || !after) return true;
    if (before.current === point.current) return before.time !== point.time;
    if (point.current === after.current) return true;
    return Math.abs(timeAt([before, after], point.current) / point.time - 1) > 1e-6;
  });
}

/**
 * The band at the settings that a project asks for.
 * @param {any} device a breaker with a `tripModel` @param {any} [requested]
 * @returns {{ settings: Record<string, any>, minCurve: Point[], maxCurve: Point[] }}
 */
export function tripUnitBand(device, requested = {}) {
  const settings = tripSettings(device, requested);
  return { settings, minCurve: tripEdge(device, settings, 'minimum'), maxCurve: tripEdge(device, settings, 'maximum') };
}

/**
 * The overload dials after a curve was dragged on the chart: held to the steps and the range of the breaker.
 * @param {any} device @param {any} requested the settings with the new pickup @param {number} delay
 */
export function movedTripDials(device, requested, delay) {
  const held = tripSettings(device, { ...requested, longTimeDelay: delay });
  return Object.fromEntries(['pickup', 'longTimeDelay'].filter(field => isTripDial(device, field)).map(field => {
    const { min, step } = device.settingOptions[field];
    return [field, Number((step ? min + Math.round((held[field] - min) / step) * step : held[field]).toFixed(3))];
  }));
}
