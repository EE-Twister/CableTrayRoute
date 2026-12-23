// @ts-check
/**
 * Box geometry for clash detection: a tray leg is a box turned along its run, so
 * a diagonal tray takes only the room it needs, and the gap between two boxes is
 * the shortest distance between them in 3-D. Lengths are in feet.
 */

/** @typedef {[number, number, number]} Vector */
/** @typedef {{ center: Vector, axes: Vector[], half: number[] }} Box */
/** A straight piece of a tray. `width` is across the run; `depth` is above it. */
/** @typedef {{ start: Vector, end: Vector, direction: Vector, length: number, width: number, depth: number }} Leg */

/** @param {Vector} a @param {Vector} b @returns {Vector} */
const subtract = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
/** @param {Vector} a @param {Vector} b */
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** @param {Vector} a @param {Vector} b @returns {Vector} */
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** @param {Vector} a @param {Vector} u @param {number} t @returns {Vector} */
const along = (a, u, t) => [a[0] + u[0] * t, a[1] + u[1] * t, a[2] + u[2] * t];
/** @param {number} value @param {number} low @param {number} high */
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

/**
 * @param {Vector} start @param {Vector} end @param {number} width @param {number} depth
 * @returns {Leg|null} null for a leg without length
 */
export function trayLeg(start, end, width, depth) {
  const run = subtract(end, start);
  const length = Math.hypot(...run);
  if (!(length > 1e-6)) return null;
  return { start, end, direction: [run[0] / length, run[1] / length, run[2] / length], length, width, depth };
}

/** A riser runs up or down; the schedule does not say which way it faces. @param {Leg} leg */
const isRiser = leg => Math.abs(leg.direction[2]) > 0.95;

/**
 * Directions across the leg and how far the tray reaches on the minus and plus side of its run.
 * @param {Leg} leg
 * @returns {Array<{ axis: Vector, minus: number, plus: number }>}
 */
function crossSection(leg) {
  const reference = /** @type {Vector} */ (isRiser(leg) ? [1, 0, 0] : [0, 0, 1]);
  const side = cross(leg.direction, reference);
  const size = Math.hypot(...side);
  const lateral = /** @type {Vector} */ ([side[0] / size, side[1] / size, side[2] / size]);
  const up = cross(lateral, leg.direction);
  // A riser may face either way, so it gets its full width both ways.
  const upward = isRiser(leg) ? { minus: leg.width / 2, plus: leg.width / 2 } : { minus: 0, plus: leg.depth };
  return [{ axis: lateral, minus: leg.width / 2, plus: leg.width / 2 }, { axis: up, ...upward }];
}

/**
 * Box of the leg between two distances along it.
 * @param {Leg} leg @param {number} [from] @param {number} [to]
 * @returns {Box|null} null when nothing of the leg is left
 */
export function legBox(leg, from = 0, to = leg.length) {
  if (!(to - from > 1e-6)) return null;
  const section = crossSection(leg);
  let center = along(leg.start, leg.direction, (from + to) / 2);
  section.forEach(({ axis, minus, plus }) => { center = along(center, axis, (plus - minus) / 2); });
  return {
    center,
    axes: [leg.direction, ...section.map(({ axis }) => axis)],
    half: [(to - from) / 2, ...section.map(({ minus, plus }) => (minus + plus) / 2)]
  };
}

/** @param {Box} box @returns {{ low: number[], high: number[] }} */
export function boxEnvelope(box) {
  const reach = [0, 1, 2].map(d => box.axes.reduce((sum, axis, i) => sum + Math.abs(axis[d]) * box.half[i], 0));
  return { low: reach.map((value, d) => box.center[d] - value), high: reach.map((value, d) => box.center[d] + value) };
}

/** @param {Box} box @returns {Vector[]} */
function corners(box) {
  return [-1, 1].flatMap(i => [-1, 1].flatMap(j => [-1, 1].map(k => (
    along(along(along(box.center, box.axes[0], i * box.half[0]), box.axes[1], j * box.half[1]), box.axes[2], k * box.half[2])
  ))));
}

// Corner pairs that differ in one axis only: the 12 edges of a box.
const EDGES = [0, 1, 2, 3, 4, 5, 6, 7].flatMap(i => [1, 2, 4].filter(bit => !(i & bit)).map(bit => [i, i | bit]));

/** @param {Vector} point @param {Box} box */
function pointToBox(point, box) {
  const offset = subtract(point, box.center);
  return Math.hypot(...box.axes.map((axis, i) => Math.max(0, Math.abs(dot(offset, axis)) - box.half[i])));
}

/** Shortest distance between two line segments. @param {Vector} p1 @param {Vector} q1 @param {Vector} p2 @param {Vector} q2 */
function segmentGap(p1, q1, p2, q2) {
  const d1 = subtract(q1, p1);
  const d2 = subtract(q2, p2);
  const r = subtract(p1, p2);
  const a = dot(d1, d1);
  const e = dot(d2, d2);
  const b = dot(d1, d2);
  const c = dot(d1, r);
  const f = dot(d2, r);
  const denominator = a * e - b * b;
  let s = denominator > 1e-12 * a * e ? clamp((b * f - c * e) / denominator, 0, 1) : 0;
  let t = (b * s + f) / e;
  if (t < 0 || t > 1) {
    t = clamp(t, 0, 1);
    s = clamp((b * t - c) / a, 0, 1);
  }
  return Math.hypot(...subtract(along(p1, d1, s), along(p2, d2, t)));
}

/**
 * How far two boxes are apart in 3-D, or, when they overlap, minus the shortest
 * move that would clear them.
 * @param {Box} a @param {Box} b
 */
export function boxGap(a, b) {
  const offset = subtract(b.center, a.center);
  const candidates = [...a.axes, ...b.axes, ...a.axes.flatMap(u => b.axes.map(v => cross(u, v)))];
  let widest = -Infinity;
  candidates.forEach(axis => {
    const size = Math.hypot(...axis);
    if (size < 1e-9) return;
    const reach = (/** @type {Box} */ box) => box.axes.reduce((sum, own, i) => sum + Math.abs(dot(own, axis)) * box.half[i], 0);
    widest = Math.max(widest, (Math.abs(dot(offset, axis)) - reach(a) - reach(b)) / size);
  });
  if (widest <= 0) return widest;
  const [ca, cb] = [corners(a), corners(b)];
  let gap = Infinity;
  ca.forEach(point => { gap = Math.min(gap, pointToBox(point, b)); });
  cb.forEach(point => { gap = Math.min(gap, pointToBox(point, a)); });
  EDGES.forEach(([i, j]) => EDGES.forEach(([k, l]) => { gap = Math.min(gap, segmentGap(ca[i], ca[j], cb[k], cb[l])); }));
  return gap;
}

/**
 * Where two boxes come closest: midway between the nearest points of their center lines, and midway along the stretch
 * that two parallel ones share.
 * @param {Box} a @param {Box} b @returns {Vector}
 */
export function closestPlace(a, b) {
  const [u, v] = [a.axes[0], b.axes[0]];
  const offset = subtract(b.center, a.center);
  const uv = dot(u, v);
  /** The station on `box` nearest to a point. @param {Vector} point @param {Box} box @param {Vector} axis */
  const station = (point, box, axis) => clamp(dot(subtract(point, box.center), axis), -box.half[0], box.half[0]);
  let s;
  if (1 - uv * uv < 1e-9) {
    const middle = dot(offset, u);
    const [low, high] = [Math.max(-a.half[0], middle - b.half[0]), Math.min(a.half[0], middle + b.half[0])];
    s = clamp((low + high) / 2, -a.half[0], a.half[0]);
  } else s = clamp((dot(offset, u) - uv * dot(offset, v)) / (1 - uv * uv), -a.half[0], a.half[0]);
  const onB = along(b.center, v, station(along(a.center, u, s), b, v));
  const onA = along(a.center, u, station(onB, a, u));
  return [(onA[0] + onB[0]) / 2, (onA[1] + onB[1]) / 2, (onA[2] + onB[2]) / 2];
}

/**
 * Whether an end of a tray lands on this leg: on its run, or within its width at the same height.
 * @param {Vector} point @param {Leg} leg @param {number} tolerance
 */
export function meetsLeg(point, leg, tolerance) {
  const station = clamp(dot(subtract(point, leg.start), leg.direction), 0, leg.length);
  const offset = subtract(point, along(leg.start, leg.direction, station));
  if (Math.hypot(...offset) <= tolerance) return true;
  if (Math.abs(dot(offset, leg.direction)) > tolerance) return false;
  const [lateral, up] = crossSection(leg);
  return Math.abs(dot(offset, lateral.axis)) <= leg.width / 2 + tolerance
    && Math.abs(dot(offset, up.axis)) <= (isRiser(leg) ? leg.width / 2 : 0) + tolerance;
}

const SHARPEST_FITTING = Math.PI / 4;
const ON_TOP_OF_EACH_OTHER = Math.PI / 12;

/**
 * Length of `leg`, from the joint, that two joined trays share by nature.
 *
 * Two strips with half widths a (this leg) and b leave one point at an angle x.
 * Up to 90 degrees they overlap over (b + a cos x) / sin x of this leg, which is b
 * for a square tee. Past 90 degrees only the outer corners overlap, over the lesser
 * of b sin x and a tan x, which is nothing for two trays in line. Fittings turn or
 * branch at 45 degrees or more, so a sharper angle gets the length for 45 degrees
 * and what overlaps past it is a clash. Under 15 degrees one tray lies on the other and nothing is shared.
 * @param {Leg} leg @param {Vector} outward direction of this leg away from the joint
 * @param {Leg} other @param {Vector} otherOutward direction of the other leg away from the joint
 */
export function sharedJointLength(leg, outward, other, otherOutward) {
  const cosine = clamp(dot(outward, otherOutward), -1, 1);
  const angle = Math.acos(cosine);
  if (angle < ON_TOP_OF_EACH_OTHER) return 0;
  if (Math.PI - angle < 1e-6) return 0;
  const across = (/** @type {Vector} */ u, /** @type {Vector} */ v) => {
    const part = along(v, u, -dot(u, v));
    const size = Math.hypot(...part);
    return /** @type {Vector} */ ([part[0] / size, part[1] / size, part[2] / size]);
  };
  const reach = (/** @type {Leg} */ of, /** @type {Vector} */ axis) => crossSection(of).reduce(
    (sum, section) => sum + Math.abs(dot(section.axis, axis)) * Math.max(section.minus, section.plus), 0);
  const a = reach(leg, across(outward, otherOutward));
  const b = reach(other, across(otherOutward, outward));
  if (cosine < -1e-9) return Math.min(b * Math.sin(angle), a * Math.abs(Math.tan(angle)));
  const used = Math.max(angle, SHARPEST_FITTING);
  return (b + a * Math.cos(used)) / Math.sin(used);
}
