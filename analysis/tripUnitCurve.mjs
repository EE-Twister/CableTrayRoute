// @ts-check
/**
 * The trip band of a breaker whose dials its maker publishes with tolerances: overload, short-time and instantaneous.
 * The two edges of the band are worked out from the dial settings and the readings of the maker's chart in `tripModel`.
 * A ground-fault trip has its own band, with `ground` in its `tripModel` (see src/protectiveDevices/groundTrips.mjs).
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
  const { shortTime, instantaneous, ground } = device.tripModel;
  if (ground) {
    const steps = ground.delaysByCurve?.[held.shortTimeCurve];
    return steps ? { ...held, shortTimeDelay: nearestDelay(steps, held.shortTimeDelay) } : held;
  }
  const { pickupMultiples, delaysByCurve } = shortTime || {};
  // A pickup in A that the trip unit keeps within multiples of the overload pickup.
  const withinIr = (/** @type {number} */ value, /** @type {number[]} */ [low, high]) => Math.min(Math.max(value, low * held.pickup), high * held.pickup);
  if (pickupMultiples) held.shortTimePickup = withinIr(held.shortTimePickup, pickupMultiples);
  if (instantaneous.pickupMultiples) held.instantaneous = withinIr(held.instantaneous, instantaneous.pickupMultiples);
  const delays = delaysByCurve?.[held.shortTimeCurve];
  if (delays) held.shortTimeDelay = nearestDelay(delays, held.shortTimeDelay);
  return held;
}

/** The delays of one short-time curve are steps or a range. @param {number[] | { min: number, max: number }} delays @param {number} asked */
function nearestDelay(delays, asked) {
  if (!Array.isArray(delays)) return Math.min(Math.max(asked, delays.min), delays.max);
  return delays.reduce((best, delay) => (Math.abs(delay - asked) < Math.abs(best - asked) ? delay : best));
}

/** The short-time pickup in A. Some makers set it as a multiple of the overload pickup. @param {any} device @param {Record<string, any>} settings the settings that tripSettings() gives */
export function shortTimePickupA(device, settings) {
  return settings.shortTimePickup * (device.tripModel.shortTime?.pickupInIr ? settings.pickup : 1);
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
/** @param {number[][]} line @returns {Point[]} */
const listed = line => line.map(([current, time]) => ({ current, time }));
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
  // A maker that draws both edges gives them in multiples of Ir, for a delay of 1 s. A thermal trip has no delay to set.
  const line = longTime.edges
    ? scaled(listed(longTime.edges[edge]), settings.pickup, settings.longTimeDelay ?? 1)
    : scaled(listed(longTime.line), settings.pickup / longTime.lineAt);
  const [before, last] = line.slice(-2);
  const slope = Math.log(before.time / last.time) / Math.log(last.current / before.current);
  const carried = edge === 'minimum' ? Math.max(slope, I2T_SLOPE) : Math.min(slope, I2T_SLOPE);
  return [...line, { current: end * 2, time: last.time * (last.current / (end * 2)) ** carried }];
}

/** @param {any} longTime @param {Record<string, any>} settings @param {number} end @param {Edge} edge @param {number} [shortestS] a time that the overload trip doesn't go below @returns {Element} */
function overloadEdge(longTime, settings, end, edge, shortestS) {
  const line = overloadLine(longTime, settings, end, edge);
  const side = edge === 'minimum' ? 0 : 1;
  const widest = edge === 'minimum' ? Math.min : Math.max;
  const start = longTime.pickupBand[side] * settings.pickup;
  const all = (/** @type {Point[][]} */ lists) => lists.map(points => ({ start, points }));
  let band = combine(all([scaled(line, 1, longTime.timeBand[side]), scaled(line, longTime.currentBand[side])]), end, widest);
  // Without a shortest time of its own, a line that is carried on past the instantaneous trip ends at the bottom of the chart.
  band = combine(all([band.points, level(longTime.minimumTimeS?.[side] ?? shortestS ?? CHART_BOTTOM_S)]), end, Math.max);
  return combine(all([band.points, level(edge === 'maximum' && longTime.pickupTimeS || CHART_TOP_S)]), end, Math.min);
}

/**
 * The tolerances of a maker that gives them for ranges of the delay: the time of the flat trip, and what the I²t line
 * does to a time. Some add at least a fixed time to the longest one.
 * @param {any} trip @param {Record<string, any>} settings @param {Edge} edge
 */
function bandedDelay(trip, settings, edge) {
  const side = edge === 'minimum' ? 0 : 1;
  const bands = trip.delayBands.findLast((/** @type {any} */ item) => settings.shortTimeDelay >= item.from - 1e-9);
  const within = (/** @type {number} */ time, /** @type {number[]} */ band) => Math.max(time * band[side], side ? time + (trip.leastAllowanceS || 0) : 0);
  const isInverse = settings.shortTimeCurve === 'I2t';
  return { flat: within(settings.shortTimeDelay, bands[isInverse ? 'inverseEnd' : 'flat']), inverse: isInverse ? (/** @type {number} */ time) => within(time, bands.inverse) : null };
}

/** The flat trip of a maker whose tolerance is a share of the delay and a fixed time. @param {any} shortTime @param {Record<string, any>} settings @param {Edge} edge */
function delayOnLine(shortTime, settings, edge) {
  const [share, addedS] = shortTime.delayLines[edge];
  return settings.shortTimeDelay * share + addedS;
}

/**
 * The time that the overload trip doesn't go below. A maker with `delayLines` shows this for the longest time only, so
 * the shortest one keeps falling.
 * @param {any} tripModel @param {Record<string, any>} settings @param {Edge} edge
 */
function shortestOverload({ longTime, shortTime }, settings, edge) {
  if (!longTime.notBelowShortTime) return undefined;
  if (!shortTime.delayLines) return bandedDelay(shortTime, settings, edge).flat;
  return edge === 'maximum' ? delayOnLine(shortTime, settings, edge) : undefined;
}

/**
 * A short-time or ground-fault trip with those tolerances. The I²t line has the delay at a multiple of the pickup, or at
 * `referenceA`, and is flat from there. A pickup that is not below that has no I²t line.
 * @param {any} trip @param {Record<string, any>} settings @param {number} start @param {number} end @param {Edge} edge @returns {Element}
 */
function bandedDelayEdge(trip, settings, start, end, edge) {
  const { flat, inverse } = bandedDelay(trip, settings, edge);
  const reference = trip.referenceA ?? trip.delayMultiple * settings.pickup;
  if (!inverse || settings.pickup >= reference) return { start, points: level(flat) };
  const count = trip.leastAllowanceS ? SHORT_TIME_POINTS : 2;
  const currents = Array.from({ length: count }, (_, i) => start * (end * 2 / start) ** (i / (count - 1)));
  const line = currents.map(current => ({ current, time: inverse(settings.shortTimeDelay * (reference / current) ** I2T_SLOPE) }));
  return combine([line, level(flat)].map(points => ({ start, points })), end, Math.max);
}

/**
 * The short-time trip of a maker that draws both edges at every step of the delay. The longest time is longer just above
 * the pickup, which `onset` gives in multiples of the pickup and of that time.
 * @param {any} shortTime @param {Record<string, any>} settings @param {number} start @param {Edge} edge @returns {Element}
 */
function drawnShortTimeEdge(shortTime, settings, start, edge) {
  const step = String(settings.shortTimeDelay);
  if (settings.shortTimeCurve === 'I2t') return { start, points: scaled(listed(shortTime.drawn.inverse[step][edge]), settings.pickup) };
  const [shortest, longest] = shortTime.drawn.flat[step];
  return { start, points: edge === 'minimum' ? level(shortest) : scaled(listed(shortTime.drawn.onset), start, longest) };
}

/** @param {any} shortTime @param {Record<string, any>} settings @param {number} start the pickup in A, with its tolerance @param {number} end @param {Edge} edge @returns {Element} */
function shortTimeEdge(shortTime, settings, start, end, edge) {
  if (shortTime.drawn) return drawnShortTimeEdge(shortTime, settings, start, edge);
  if (shortTime.delayLines) return { start, points: level(delayOnLine(shortTime, settings, edge)) };
  if (shortTime.delayBands) return bandedDelayEdge(shortTime, settings, start, end, edge);
  const inverse = settings.shortTimeCurve === 'I2t';
  const reference = shortTime.delayMultiple * settings.pickup;
  const nominal = (/** @type {number} */ current) => Math.max(settings.shortTimeDelay * (inverse ? (reference / current) ** I2T_SLOPE : 1), shortTime.fastestS);
  const knee = inverse ? reference * Math.sqrt(settings.shortTimeDelay / shortTime.fastestS) : 0;
  const currents = knee > start ? Array.from({ length: SHORT_TIME_POINTS }, (_, i) => start * (Math.min(knee, end) / start) ** (i / (SHORT_TIME_POINTS - 1))) : [start];
  const upper = inverse ? shortTime.inverseUpper : shortTime.flatUpper;
  const time = (/** @type {number} */ current) => (edge === 'minimum' ? nominal(current) : Math.max(nominal(current) * upper, nominal(current) + shortTime.leastAllowanceS));
  return { start, points: currents.map(current => ({ current, time: time(current) })) };
}

/**
 * A ground-fault trip that the maker draws at every step of the delay. An I²t line has its time at `referenceA` and falls
 * to the flat trip. The longest time of both is longer just above the pickup: the onsets give it in multiples of the
 * upper edge of the pickup and of that time.
 * @param {any} drawn @param {Record<string, any>} settings @param {number} start @param {number} end @param {Edge} edge @returns {Element}
 */
function drawnGroundEdge(drawn, settings, start, end, edge) {
  const step = String(settings.shortTimeDelay);
  const side = edge === 'minimum' ? 0 : 1;
  const flat = edge === 'minimum' ? level(drawn.flat[step][0]) : scaled(listed(drawn.flatOnset), start, drawn.flat[step][1]);
  if (settings.shortTimeCurve !== 'I2t') return { start, points: flat };
  const at = (/** @type {number} */ current, share = 1) => ({ current, time: share * drawn.inverse[step][side] * (drawn.referenceA / current) ** I2T_SLOPE });
  const line = edge === 'minimum' ? [at(start)] : drawn.inverseOnset.map((/** @type {number[]} */ [multiple, share]) => at(multiple * start, share));
  return combine([[...line, at(end * 2)], flat].map(points => ({ start, points })), end, Math.max);
}

/** Where a ground-fault curve ends: some makers switch the trip off above a current that depends on the pickup. @param {any} tripModel @param {Record<string, any>} settings @returns {number} */
function groundEnd({ ground, endA }, settings) {
  const limit = ground.inhibitedAboveA?.findLast((/** @type {number[]} */ [fromPickup]) => settings.pickup >= fromPickup - 1e-6);
  return limit ? Math.min(limit[1], endA) : endA;
}

/** @param {any} tripModel @param {Record<string, any>} settings @param {number} end @param {Edge} edge @returns {Element} */
function groundEdge({ ground }, settings, end, edge) {
  const start = ground.pickupBand[edge === 'minimum' ? 0 : 1] * settings.pickup;
  const element = ground.delayBands ? bandedDelayEdge(ground, settings, start, end, edge)
    : ground.drawn ? drawnGroundEdge(ground.drawn, settings, start, end, edge)
      : { start, points: level(delayOnLine(ground, settings, edge)) };
  return combine([element], end, Math.min);
}

/** The lowest of the phase trips. @param {any} device @param {Record<string, any>} settings @param {Edge} edge @returns {Element} */
function phaseEdge(device, settings, edge) {
  const { longTime, shortTime, instantaneous, endA } = device.tripModel;
  const side = edge === 'minimum' ? 0 : 1;
  const elements = [overloadEdge(longTime, settings, endA, edge, shortestOverload(device.tripModel, settings, edge))];
  if (shortTime) elements.push(shortTimeEdge(shortTime, settings, shortTime.pickupBand[side] * shortTimePickupA(device, settings), endA, edge));
  const instantaneousStart = instantaneous.pickupBand[side] * settings.instantaneous;
  // Lines are in A, or the longest one moves with the dial.
  const moves = edge === 'maximum' && instantaneous.maximumInPickup;
  elements.push({ start: instantaneousStart, points: moves ? scaled(listed(moves), instantaneousStart) : listed(instantaneous[edge]) });
  // A fixed trip of the breaker itself, above the highest setting.
  if (instantaneous.override) elements.push({ start: instantaneous.override[edge][0][0], points: listed(instantaneous.override[edge]) });
  return combine(elements, endA, Math.min);
}

/** @param {any} device @param {Record<string, any>} settings @param {Edge} edge @returns {Point[]} */
function tripEdge(device, settings, edge) {
  const { tripModel } = device;
  const { start, points } = tripModel.ground ? groundEdge(tripModel, settings, groundEnd(tripModel, settings), edge) : phaseEdge(device, settings, edge);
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
 * The overload or ground-fault dials after a curve was dragged on the chart: held to the steps and the range of the breaker.
 * @param {any} device @param {any} requested the settings with the new pickup @param {number} delay
 */
export function movedTripDials(device, requested, delay) {
  const delayDial = device.tripModel.ground ? 'shortTimeDelay' : 'longTimeDelay';
  const held = tripSettings(device, { ...requested, [delayDial]: delay });
  return Object.fromEntries(['pickup', delayDial].filter(field => isTripDial(device, field)).map(field => {
    const { min, step } = device.settingOptions[field];
    return [field, Number((step ? Math.max(min, Math.round(held[field] / step) * step) : held[field]).toFixed(3))];
  }));
}
