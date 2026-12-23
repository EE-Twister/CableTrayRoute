/**
 * Clash Detection — Cable Tray 3D Interference Analysis
 *
 * Detects routing conflicts (hard clashes) and clearance violations (soft clashes)
 * between cable tray segments, each a box along its run (./clashGeometry.mjs). Trays
 * that join at an end share the room of their fitting, which is not a clash.
 *
 * References:
 *   NEMA VE 2-2013 §8.4 — Minimum clearances between cable trays
 *   IEC 61537 §8.3       — Clearance requirements for international installations
 */

import { pathMatchingEnds } from '../src/routing/racewayGeometry.mjs';
import { boxEnvelope, boxGap, closestPlace, legBox, meetsLeg, sharedJointLength, trayLeg } from './clashGeometry.mjs';

/**
 * Minimum clearance (ft) between tray outer surfaces for a soft-clash warning.
 * Per NEMA VE 2 §8.4, a minimum 3-inch (0.25 ft) clear space between adjacent
 * runs is recommended for maintenance access.
 */
const DEFAULT_CLEARANCE_FT = 0.25;

/**
 * Severity levels for clash results.
 */
export const CLASH_SEVERITY = {
  HARD: 'hard',       // Trays overlap — physical interference
  SOFT: 'soft',       // Within clearance distance — maintenance/installation concern
};

/** Ends this close to another tray are joined to it, as in cable routing (ft). */
const JOINT_TOLERANCE_FT = 0.1;
/** Overlaps no deeper than this are two trays touching (ft). */
const TOUCHING_FT = 0.001;

// ---------------------------------------------------------------------------
// Trays as boxes
// ---------------------------------------------------------------------------

/** Taken for a tray without a width or a depth in the schedule (in). */
export const ASSUMED_WIDTH_IN = 12;
export const ASSUMED_DEPTH_IN = 4;

/** First positive number among the values, or null. */
const size = values => values.map(Number.parseFloat).find(value => value > 0) ?? null;
/** Inside width and depth of a row in inches, null where the schedule has none. @param {any} tray */
export const trayBoxSize = tray => ({ widthIn: size([tray.inside_width, tray.width]), depthIn: size([tray.tray_depth, tray.height, tray.depth]) });

/**
 * The straight legs of a tray: each a box, ½ × width either side of the run and
 * the full depth above it. A tray without both end points, or of no length, has none.
 *
 * @param {object} tray  Raceway schedule row with start/end coordinates and dimensions.
 */
export function trayLegs(tray) {
  const point = end => ['x', 'y', 'z'].map(axis => Number.parseFloat(tray[`${end}_${axis}`]));
  const [start, end] = [point('start'), point('end')];
  if (![...start, ...end].every(Number.isFinite)) return [];
  const { widthIn, depthIn } = trayBoxSize(tray);
  const width = (widthIn ?? ASSUMED_WIDTH_IN) / 12;
  const depth = (depthIn ?? ASSUMED_DEPTH_IN) / 12;
  const points = pathMatchingEnds(tray.path, start, end) || [start, end];
  return points.slice(1).map((next, i) => trayLeg(points[i], next, width, depth)).filter(Boolean);
}

/** How two boxes' envelopes overlap on each axis, or how far apart they are (negative). */
function envelopeOverlap(a, b) {
  return [0, 1, 2].map(d => Math.min(a.high[d], b.high[d]) - Math.max(a.low[d], b.low[d]));
}

/** The directions in which this leg runs away from the point where an end of another tray meets it. */
function directionsFrom(point, leg) {
  const back = leg.direction.map(value => -value);
  const station = point.reduce((sum, value, d) => sum + (value - leg.start[d]) * leg.direction[d], 0);
  if (station <= JOINT_TOLERANCE_FT) return [leg.direction];
  if (station >= leg.length - JOINT_TOLERANCE_FT) return [back];
  return [leg.direction, back];
}

/**
 * The part of each leg of `tray` that is its own where one of its ends meets
 * `other`: a tee or an elbow takes the first part of the run, and that is not a
 * clash. `extra` widens the joint for the clearance check, where two joined trays
 * are always close together.
 */
function legsPastJoints(tray, other, extra) {
  const last = tray.legs.length - 1;
  const jointLength = (leg, point, outward) => {
    const met = other.legs.filter(otherLeg => meetsLeg(point, otherLeg, JOINT_TOLERANCE_FT));
    const shared = met.flatMap(otherLeg => directionsFrom(point, otherLeg)
      .map(direction => sharedJointLength(leg, outward, otherLeg, direction)));
    return shared.length ? Math.max(...shared) + JOINT_TOLERANCE_FT + extra : 0;
  };
  return tray.legs.map((leg, index) => legBox(
    leg,
    index === 0 ? jointLength(leg, leg.start, leg.direction) : 0,
    index === last ? leg.length - jointLength(leg, leg.end, leg.direction.map(value => -value)) : leg.length
  )).filter(Boolean);
}

const isJoined = (a, b) => [[a, b], [b, a]].some(([tray, other]) => (
  [tray.legs[0].start, tray.legs.at(-1).end].some(point => other.legs.some(leg => meetsLeg(point, leg, JOINT_TOLERANCE_FT)))));

/** The pair of boxes closest together, or deepest into each other; null when nothing is left to compare. */
function closest(boxesA, boxesB) {
  let best = null;
  boxesA.forEach(a => boxesB.forEach(b => {
    const gap = boxGap(a, b);
    if (!best || gap < best.gap) best = { gap, a, b };
  }));
  return best;
}

/**
 * True if segment a is the same physical object as segment b
 * (same ID — happens when a tray is compared with itself).
 */
function sameTray(a, b) {
  return trayName(a) !== UNNAMED && trayName(a) === trayName(b);
}

const UNNAMED = '(no ID)';
/** @param {any} tray */
export function trayName(tray) {
  return String(tray.tray_id ?? '').trim() || String(tray.id ?? '').trim() || UNNAMED;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Run clash detection on a list of tray segments.
 *
 * Trays that join, with an end of one on the other, share the room of their
 * elbow or tee: that part is left out, and the rest of both trays is checked, so
 * two trays that leave one point and then run into each other are still found.
 *
 * @param {object[]} trays           Raceway schedule rows.
 * @param {object}   [options]
 * @param {number}   [options.clearanceFt=0.25]  Soft-clash threshold in feet.
 * @returns {{ clashes: ClashResult[], stats: ClashStats }}
 *
 * @typedef {{
 *   trayA:       string,
 *   trayB:       string,
 *   severity:    'hard' | 'soft',
 *   overlapX:    number,
 *   overlapY:    number,
 *   overlapZ:    number,
 *   minGapFt:    number,
 *   at:          number[],
 *   description: string,
 * }} ClashResult
 *
 * @typedef {{
 *   totalTrays:   number,
 *   pairs:        number,
 *   hardClashes:  number,
 *   softClashes:  number,
 *   joints:       number,
 *   notChecked:   string[],
 *   assumedSize:  Array<{ tray: string, missing: string }>,
 * }} ClashStats
 *
 * `at` is the place of a clash as X, Y and Z in feet. `assumedSize` names the trays whose width or depth the schedule doesn't give.
 */
export function detectClashes(trays, options = {}) {
  const clearanceFt = options.clearanceFt ?? DEFAULT_CLEARANCE_FT;

  if (!Array.isArray(trays) || trays.length === 0) {
    return {
      clashes: [],
      stats: { totalTrays: 0, pairs: 0, hardClashes: 0, softClashes: 0, joints: 0, notChecked: [], assumedSize: [] },
    };
  }

  const measured = trays.map(tray => {
    const legs = trayLegs(tray);
    const boxes = legs.map(leg => legBox(leg));
    return { tray, legs, boxes, envelopes: boxes.map(boxEnvelope) };
  });
  const located = measured.filter(({ legs }) => legs.length > 0);
  const clashes = [];
  let pairs = 0;
  let joints = 0;

  for (let i = 0; i < located.length; i++) {
    for (let j = i + 1; j < located.length; j++) {
      const [a, b] = [located[i], located[j]];
      if (sameTray(a.tray, b.tray)) continue;
      pairs++;

      const reach = Math.max(clearanceFt, JOINT_TOLERANCE_FT);
      const near = a.envelopes.some(one => b.envelopes.some(two => envelopeOverlap(one, two).every(value => value >= -reach)));
      if (!near) continue;

      const joined = isJoined(a, b);
      if (joined) joints++;
      const joint = 1.5 * clearanceFt + Math.max(a.legs[0].width, b.legs[0].width) / 2;
      const compare = extra => (joined
        ? closest(legsPastJoints(a, b, extra), legsPastJoints(b, a, extra))
        : closest(a.boxes, b.boxes));
      const ids = [trayName(a.tray), trayName(b.tray)];
      const placeOf = found => closestPlace(found.a, found.b).map(value => +value.toFixed(2));

      const deepest = compare(0);
      if (deepest && deepest.gap < -TOUCHING_FT) {
        const [overlapX, overlapY, overlapZ] = envelopeOverlap(boxEnvelope(deepest.a), boxEnvelope(deepest.b));
        const minOverlap = (-deepest.gap).toFixed(3);
        clashes.push({
          trayA: ids[0],
          trayB: ids[1],
          severity: CLASH_SEVERITY.HARD,
          overlapX: +overlapX.toFixed(3),
          overlapY: +overlapY.toFixed(3),
          overlapZ: +overlapZ.toFixed(3),
          minGapFt: +deepest.gap.toFixed(3),
          at: placeOf(deepest),
          description:
            `Hard clash: Trays physically overlap by ${minOverlap} ft minimum${joined ? ' beyond the joint they share' : ''}. ` +
            `Resolve by rerouting ${ids[0]} or ${ids[1]}.`,
        });
        continue;
      }

      // Soft clash: the trays are apart, but closer in 3-D than the clearance.
      const nearest = joined ? compare(joint) : deepest;
      const gap = Math.max(0, nearest?.gap ?? Infinity);
      if (gap < clearanceFt - 1e-9) {
        clashes.push({
          trayA: ids[0],
          trayB: ids[1],
          severity: CLASH_SEVERITY.SOFT,
          overlapX: 0,
          overlapY: 0,
          overlapZ: 0,
          minGapFt: +gap.toFixed(3),
          at: placeOf(nearest),
          description:
            `Clearance violation: ${gap.toFixed(3)} ft gap is less than the ` +
            `${clearanceFt} ft minimum clearance between ` +
            `${ids[0]} and ${ids[1]}.`,
        });
      }
    }
  }

  return {
    clashes,
    stats: {
      totalTrays: trays.length,
      pairs,
      hardClashes: clashes.filter(c => c.severity === CLASH_SEVERITY.HARD).length,
      softClashes: clashes.filter(c => c.severity === CLASH_SEVERITY.SOFT).length,
      joints,
      notChecked: measured.filter(({ legs }) => !legs.length).map(({ tray }) => trayName(tray)),
      assumedSize: located.map(({ tray }) => {
        const { widthIn, depthIn } = trayBoxSize(tray);
        return { tray: trayName(tray), missing: [widthIn === null ? 'width' : '', depthIn === null ? 'depth' : ''].filter(Boolean).join(' and ') };
      }).filter(({ missing }) => missing),
    },
  };
}

/**
 * Compute a summary severity for display purposes.
 * @param {ClashResult[]} clashes
 * @returns {'pass'|'warning'|'fail'}
 */
export function overallSeverity(clashes) {
  if (clashes.some(c => c.severity === CLASH_SEVERITY.HARD)) return 'fail';
  if (clashes.some(c => c.severity === CLASH_SEVERITY.SOFT)) return 'warning';
  return 'pass';
}
