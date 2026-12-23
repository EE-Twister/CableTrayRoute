// @ts-check
/** One pull typed by hand, the tension along a pull, and how close a pull comes to its limits. */
import { buildPullCard } from './pullCards.mjs';

/**
 * @typedef {{ length: number | null, rise?: number | null, bendDeg?: number | null, radius?: number | null }} PullRun a straight run in ft and the bend that follows it
 * @typedef {{
 *   weight: number | null, diameter: number | null, count: number | null, conduitId: number | null, friction: number | null,
 *   maxTension: number | null, maxSidewall: number | null, reelTension: number | null, direction: string, tag?: string
 * }} PullInput lb/ft, in and lbf
 */

const above = (/** @type {any} */ value) => Number.isFinite(value) && value > 0;

/**
 * What stands in the way of a result. `row` is given for a cell of the runs table.
 * @param {PullInput} input @param {Array<PullRun & { row?: number }>} runs
 * @returns {Array<{ field: string, message: string, row?: number }>}
 */
export function typedPullProblems(input, runs) {
  /** @type {Array<{ field: string, message: string, row?: number }>} */
  const problems = [];
  if (!above(input.weight)) problems.push({ field: 'weight', message: 'Enter the weight of one cable, above 0.' });
  if (!above(input.count) || !Number.isInteger(input.count)) problems.push({ field: 'count', message: 'Enter a whole number of cables, 1 or more.' });
  if (!above(input.friction) || Number(input.friction) > 2) problems.push({ field: 'friction', message: 'Enter a friction coefficient between 0 and 2. 0.35 is common for lubricated cable in PVC conduit.' });
  if (above(input.diameter) && above(input.conduitId) && Number(input.diameter) >= Number(input.conduitId)) problems.push({ field: 'conduitId', message: 'The conduit has to be larger than the cable.' });
  if (!runs.length) problems.push({ field: 'length', message: 'Enter at least one run.' });
  runs.forEach(run => {
    const at = { row: run.row };
    if (!above(run.length) && !above(run.bendDeg)) problems.push({ ...at, field: 'length', message: 'enter a length or a bend.' });
    else if (run.length === null || run.length === undefined) problems.push({ ...at, field: 'length', message: 'enter the length before the bend, 0 for none.' });
    if (Number(run.length) < 0) problems.push({ ...at, field: 'length', message: 'a length can’t be less than 0.' });
    if (Math.abs(Number(run.rise) || 0) > Number(run.length || 0)) problems.push({ ...at, field: 'rise', message: 'a run can’t rise more than its length.' });
    if (Number(run.bendDeg) < 0 || Number(run.bendDeg) > 180) problems.push({ ...at, field: 'bendDeg', message: 'a bend is between 0° and 180°.' });
    if (above(run.bendDeg) && run.radius !== null && run.radius !== undefined && !above(run.radius)) problems.push({ ...at, field: 'radius', message: 'enter a bend radius above 0.' });
  });
  return problems;
}

/** The bend radius used where none is typed, in ft. It is the one Pull Cards takes for a routed pull. */
export const USUAL_BEND_RADIUS_FT = 3;

/**
 * The pull card of a typed pull, worked out exactly as a routed one.
 * @param {PullInput} input @param {PullRun[]} runs
 */
export function typedPullCard(input, runs) {
  const segments = runs.flatMap(run => [
    ...(above(run.length) ? [{ type: 'conduit', conduit_id: 'typed', length: run.length, rise: run.rise || 0 }] : []),
    ...(above(run.bendDeg) ? [{ type: 'bend', conduit_id: 'typed', angleDeg: run.bendDeg, radiusFt: run.radius || USUAL_BEND_RADIUS_FT }] : []),
  ]);
  const cable = { tag: input.tag || 'Cable', cable_type: '', conductors: '', conductor_size: '', diameter: input.diameter || null, weight: input.weight, parallel_count: input.count || 1, schedule_match: true };
  return buildPullCard({
    pull_number: 1, cable_type: '', cable_count: 1, cables: [cable], breakdown: segments, route_segments: segments, pull_checks: [],
    total_length: runs.reduce((sum, run) => sum + (run.length || 0) + (above(run.bendDeg) ? (Number(run.bendDeg) * Math.PI / 180) * (run.radius || USUAL_BEND_RADIUS_FT) : 0), 0),
  }, { assumptions: {
    coeffFriction: input.friction, allowableTensionLbf: input.maxTension, allowableSidewallPressureLbfFt: input.maxSidewall,
    conduitInnerDiameterIn: input.conduitId, incomingTensionLbf: input.reelTension || 0, pullDirection: input.direction || 'auto',
  } });
}

/**
 * Tension along the pull, from the reel to the puller.
 * @param {any} card a pull card
 * @returns {{ points: Array<[number, number]>, bends: Array<{ at: number, tension: number, degrees: number, sidewall: number }>, length: number } | null}
 */
export function pullProfile(card) {
  const trace = card?.tension_trace || [];
  if (!trace.length) return null;
  let at = 0;
  /** @type {Array<[number, number]>} */
  const points = [[0, trace[0].tensionIn]];
  /** @type {Array<{ at: number, tension: number, degrees: number, sidewall: number }>} */
  const bends = [];
  trace.forEach((/** @type {any} */ step) => {
    at += Number(step.length) || 0;
    points.push([at, step.tensionOut]);
    if (step.type === 'bend') bends.push({ at, tension: step.tensionOut, degrees: Math.round((step.angle || 0) * 1800 / Math.PI) / 10, sidewall: step.sidewallPressure });
  });
  return { points, bends, length: at };
}

/**
 * How much of its limits a pull uses, in percent. Null where a limit or the tension isn't known.
 * @param {any} card
 * @returns {{ tension: number | null, sidewall: number | null, share: number | null, by: 'tension' | 'sidewall' | '', status: 'pass' | 'fail' | 'na' }}
 */
export function pullShare(card) {
  const share = (/** @type {any} */ value, /** @type {any} */ limit) => (Number.isFinite(value) && above(limit) ? (value / limit) * 100 : null);
  const tension = share(card.max_tension_lbs, card.allowable_tension_lbs);
  const sidewall = share(card.max_sidewall_pressure, card.allowable_sidewall_pressure);
  const by = tension === null && sidewall === null ? '' : (sidewall ?? -1) > (tension ?? -1) ? 'sidewall' : 'tension';
  const failed = card.tension_status === 'fail' || card.sidewall_status === 'fail';
  return { tension, sidewall, share: by === '' ? null : by === 'sidewall' ? sidewall : tension, by, status: failed ? 'fail' : tension !== null && sidewall !== null ? 'pass' : 'na' };
}

/** Where the crew stands: the reel at one end, the puller at the other. @param {any} card @returns {{ from: string, to: string }} */
export function pullEnds(card) {
  const [start, end] = [card.from_tag || '', card.to_tag || ''];
  return card.pull_direction === 'reverse' ? { from: end, to: start } : { from: start, to: end };
}
