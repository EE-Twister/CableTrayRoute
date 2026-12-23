// @ts-check
/**
 * The voltage at a motor while it starts, from one result of the Motor Starting study. The deepest dip and the time to
 * reach speed are the study's own. In between, the speed rises evenly, which is what the study's own time stands on (a
 * steady accelerating torque), and the current follows the squirrel-cage current curve of motorStartCalc.mjs.
 */
import { RATED_SLIP, motorSpeedCurve } from './motorStartCalc.mjs';

const POINTS = 60;
/** The study stops counting here: a motor that takes this long did not get up to speed. */
export const LONGEST_START_S = 60;

/**
 * @param {any} result one entry of the study's `results`
 * @returns {{ points: Array<[number, number]>, lowestPct: number, runningPct: number, seconds: number, stalled: boolean } | null}
 *   points are [seconds, percent of the voltage before the start]
 */
export function motorStartProfile(result) {
  const { voltageSagPct: sag, accelTime: seconds, fullLoadAmps, inrushKA } = result || {};
  if (![sag, seconds, fullLoadAmps, inrushKA].every(value => Number.isFinite(value)) || !(seconds > 0) || !(inrushKA > 0)) return null;
  const type = result.starterType || result.type || 'dol';
  const running = Math.min(1, fullLoadAmps / (inrushKA * 1000));
  // A drive or a soft starter holds the current at its limit through the ramp.
  const held = type === 'vfd' || type === 'soft_starter';
  const curve = motorSpeedCurve(result);
  const stalled = seconds >= LONGEST_START_S;
  const share = part => (held ? 1 : Math.max(running, curve.current(Math.max(RATED_SLIP, 1 - part))));
  /** @type {Array<[number, number]>} */
  const points = [[-seconds * 0.08, 100], [0, 100]];
  for (let index = 0; index <= POINTS; index += 1) points.push([(seconds * index) / POINTS, 100 - sag * share(stalled ? 0 : index / POINTS)]);
  if (!stalled) points.push([seconds, 100 - sag * running], [seconds * 1.25, 100 - sag * running]);
  return { points, lowestPct: 100 - sag, runningPct: stalled ? 100 - sag : 100 - sag * running, seconds, stalled };
}

/** The same fault current as ohms at the motor: Z = V / (√3 I), split by the X/R. @param {{ volts: number, faultKA: number, xr: number }} at */
export function impedanceFromFault({ volts, faultKA, xr }) {
  const ohms = volts / (Math.sqrt(3) * faultKA * 1000);
  const r = ohms / Math.hypot(1, xr);
  return { r: Number(r.toPrecision(5)), x: Number((r * xr).toPrecision(5)) };
}
