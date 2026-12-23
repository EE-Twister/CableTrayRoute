// @ts-check
/** Where a drawn curve stops. A scaled breaker curve closes with a fall to the shortest time at its last current: that is the interrupting rating, not a trip time. */

import { formatVoltage } from './voltageReferralModel.mjs';

/** @typedef {{ current: number }} CurvePoint */

/** The shortest time the curves use, with room for a tolerance around it. */
const SHORTEST_S = 0.0002;

/** @template {CurvePoint} T @param {T[] | null | undefined} points @returns {T[]} the points to draw, without the closing fall */
export function drawnPoints(points) {
  const list = Array.isArray(points) ? points : [];
  const [before, last] = /** @type {any[]} */ (list.slice(-2));
  const closes = list.length > 2 && Math.abs(before.current - last.current) <= Math.abs(last.current) * 1e-9 && (last.time ?? last.maxTime) <= SHORTEST_S;
  return closes ? list.slice(0, -1) : list;
}

/**
 * The end of the curve when it is the interrupting rating the device was entered with.
 * @param {any} scaled the scaled curve, at the voltage of the chart @param {any} ratingKA
 * @returns {{ current: number, time: number, text: string } | null}
 */
export function ratedEnd(scaled, ratingKA) {
  const rating = Number(ratingKA);
  const end = drawnPoints(scaled?.curve).at(-1);
  const ratio = Number(scaled?.voltageReferral?.ratio) > 0 ? Number(scaled.voltageReferral.ratio) : 1;
  if (!end || !(rating > 0) || Math.abs(end.current / (rating * 1000 * ratio) - 1) > 0.01) return null;
  const at = ratio === 1 ? '' : ` at ${formatVoltage(scaled.voltageReferral.deviceVoltageV)}`;
  return { current: end.current, time: /** @type {any} */ (end).time, text: `${rating} kA interrupting rating${at}` };
}

const ROW = 14;
const LETTER = 5.6;
/**
 * How far each label moves up so that none lies on another. Labels end at `x` and stand on `y`.
 * @param {Array<{ x: number, y: number, text: string }>} labels @returns {number[]} pixels up, in the order given
 */
export function labelLifts(labels) {
  /** @type {Array<{ from: number, to: number, y: number }>} */
  const placed = [];
  return labels.map(({ x, y, text }) => {
    const [from, to] = [x - text.length * LETTER, x];
    let lift = 0;
    while (text && placed.some(other => from < other.to && to > other.from && Math.abs(other.y - (y - lift)) < ROW)) lift += ROW;
    if (text) placed.push({ from, to, y: y - lift });
    return lift;
  });
}
