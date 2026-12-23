// @ts-check
/**
 * Do the raceways connect? Reads the start and end points of the ductbanks, trays and conduits and finds the
 * joints, the small gaps, the open ends, the runs without length and the rows without points.
 */
import { bentRacewayPath, projectOnPath, pathStations } from '../src/routing/racewayGeometry.mjs';
import { countOf, numberOrNull, withUnit } from './answerModel.mjs';

/** Two raceways join within this distance in ft, as in Optimal Route (JOINT_TOLERANCE in src/routing/cableRoutingSystem.mjs). */
export const JOINT_FT = 0.1;
/** An end this close to another raceway without touching it reads as a gap: the 72 in that Optimal Route starts with. */
export const NEAR_FT = 6;

/** @typedef {[number, number, number]} Point */
/** @typedef {{ table: 'ductbank' | 'tray' | 'conduit', row: number, tag: string, kind: string, points: Point[], length: number, group: number }} PlanRun */
/** @typedef {{ run: PlanRun, at: Point, end: 'start' | 'end', state: 'joined' | 'gap' | 'open', gap?: number, to?: PlanRun, target?: Point }} PlanEnd */
/** @typedef {{ table: 'ductbank' | 'tray' | 'conduit', row: number, tag: string, kind: string, missing: string[] }} PlanMissing */

const AXES = ['start_x', 'start_y', 'start_z', 'end_x', 'end_y', 'end_z'];
const KINDS = Object.freeze({ ductbank: 'Ductbank', tray: 'Tray', conduit: 'Conduit' });
/** @param {Point} p @param {Point} q */
const distance = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
/** @param {any} value */
const typed = value => value !== null && value !== undefined && String(value).trim() !== '';

/** The nearest distance between two straight legs that cross between their ends; Infinity when they don't. @param {Point} a @param {Point} b @param {Point} c @param {Point} d */
function crossingDistance(a, b, c, d) {
  const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const less = (p, q) => p.map((value, axis) => value - q[axis]);
  const u = less(b, a), v = less(d, c), r = less(a, c);
  const uu = dot(u, u), vv = dot(v, v), uv = dot(u, v), ur = dot(u, r), vr = dot(v, r);
  const whole = uu * vv - uv * uv;
  if (!(whole > 1e-9 * uu * vv)) return Infinity;
  const s = (uv * vr - ur * vv) / whole;
  const t = (uu * vr - uv * ur) / whole;
  if (!(s > 0 && s < 1 && t > 0 && t < 1)) return Infinity;
  return distance(/** @type {Point} */ (a.map((value, axis) => value + s * u[axis])), /** @type {Point} */ (c.map((value, axis) => value + t * v[axis])));
}

/**
 * @param {{ ductbanks?: any[], trays?: any[], conduits?: any[] }} schedule rows as the tables hold them. A conduit
 *   of a ductbank carries `__ductbankIndex`, and counts here only when it runs elsewhere than its bank.
 * @returns {{ runs: PlanRun[], ends: PlanEnd[], gaps: PlanEnd[], open: PlanEnd[], zero: PlanMissing[], missing: PlanMissing[], groups: number, total: number }}
 */
export function buildRacewayPlan({ ductbanks = [], trays = [], conduits = [] }) {
  /** @type {PlanRun[]} */
  const runs = [];
  /** @type {PlanMissing[]} */
  const zero = [];
  /** @type {PlanMissing[]} */
  const missing = [];
  /** @type {Array<['ductbank' | 'tray' | 'conduit', any[], string]>} */
  const tables = [['ductbank', ductbanks, 'tag'], ['tray', trays, 'tray_id'], ['conduit', conduits, 'conduit_id']];
  tables.forEach(([table, rows, idField]) => rows.forEach((record, row) => {
    const tag = String(record?.[idField] || '').trim();
    const bank = table === 'conduit' && record?.__ductbankIndex !== undefined ? ductbanks[record.__ductbankIndex] : null;
    // Inside its bank a conduit may lie a little to the side.
    if (bank && AXES.every(axis => !typed(record[axis]) || Math.abs(Number(record[axis]) - Number(bank[axis])) <= NEAR_FT / 2)) return;
    const about = bank
      ? { table: /** @type {'ductbank'} */ ('ductbank'), row: record.__ductbankIndex, tag: tag || `A conduit of ${bank.tag || 'a ductbank'}`, kind: 'Conduit' }
      : { table, row: table === 'conduit' ? rows.slice(0, row).filter(other => other?.__ductbankIndex === undefined).length : row, tag: tag || `${KINDS[table]} in row ${row + 1}`, kind: KINDS[table] };
    const blank = AXES.filter(axis => !typed(record?.[axis]) || numberOrNull(record[axis]) === null);
    // A row somebody has only just added says nothing yet.
    if (blank.length === AXES.length && !tag) return;
    if (blank.length) { missing.push({ ...about, missing: blank }); return; }
    const [sx, sy, sz, ex, ey, ez] = AXES.map(axis => Number(record[axis]));
    const points = /** @type {Point[]} */ (bentRacewayPath(record.path) || [[sx, sy, sz], [ex, ey, ez]]);
    const length = pathStations(points).at(-1) || 0;
    if (length < 1e-6) { zero.push({ ...about, missing: [] }); return; }
    runs.push({ ...about, points, length, group: runs.length });
  }));

  const boxes = runs.map(run => [0, 1, 2].map(axis => [Math.min(...run.points.map(point => point[axis])), Math.max(...run.points.map(point => point[axis]))]));
  const close = (i, j) => boxes[i].every(([low, high], axis) => low - NEAR_FT <= boxes[j][axis][1] && boxes[j][axis][0] - NEAR_FT <= high);
  const parent = runs.map((_, index) => index);
  const root = index => { while (parent[index] !== index) index = parent[index] = parent[parent[index]]; return index; };
  /** @type {PlanEnd[]} */
  const ends = runs.flatMap((run, i) => [{ run, end: /** @type {'start'} */ ('start'), at: run.points[0] }, { run, end: /** @type {'end'} */ ('end'), at: run.points[run.points.length - 1] }].map(item => {
    /** @type {{ gap: number, to: PlanRun, target: Point, j: number } | null} */
    let best = null;
    runs.forEach((other, j) => {
      if (i === j || !close(i, j)) return;
      const found = /** @type {any} */ (projectOnPath(item.at, other.points));
      if (found && (!best || found.gap < best.gap)) best = { gap: found.gap, to: other, target: found.point, j };
      if (found && found.gap <= JOINT_FT) parent[root(i)] = root(j);
    });
    const nearest = /** @type {any} */ (best);
    if (nearest && nearest.gap <= JOINT_FT) return { ...item, state: /** @type {'joined'} */ ('joined'), to: nearest.to };
    if (nearest && nearest.gap <= NEAR_FT) return { ...item, state: /** @type {'gap'} */ ('gap'), gap: nearest.gap, to: nearest.to, target: nearest.target };
    return { ...item, state: /** @type {'open'} */ ('open') };
  }));
  // Trays that cross each other join too. A conduit or a duct is closed and joins at its ends only.
  runs.forEach((run, i) => runs.slice(i + 1).forEach((other, offset) => {
    const j = i + 1 + offset;
    if (run.table !== 'tray' || other.table !== 'tray' || root(i) === root(j) || !close(i, j)) return;
    const crosses = run.points.slice(1).some((point, a) => other.points.slice(1).some((next, b) => crossingDistance(run.points[a], point, other.points[b], next) <= JOINT_FT));
    if (crosses) parent[root(i)] = root(j);
  }));
  const names = [...new Set(runs.map((_, index) => root(index)))];
  runs.forEach((run, index) => { run.group = names.indexOf(root(index)); });

  // Two ends that face each other are one gap, not two.
  const facing = ends.filter(end => end.state === 'gap').filter((end, index, all) => {
    const twin = all.findIndex(other => other.run === end.to && end.target && distance(other.at, end.target) < JOINT_FT && other.to === end.run);
    return twin < 0 || twin > index;
  });
  // Nor are two runs that pass each other: each end lies beside the other run, and one connection closes both.
  const gaps = facing.filter((end, index) => !facing.slice(0, index).some(other => other.run === end.to && other.to === end.run));
  return { runs, ends, gaps, open: ends.filter(end => end.state === 'open'), zero, missing, groups: names.length, total: runs.length + zero.length + missing.length };
}

const list = (names, most = 3) => (names.length > most ? `${names.slice(0, most).join(', ')} and ${names.length - most} more` : names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0]);

/** 2 ft, 2.4 ft or 0.15 ft. @param {number} value */
export const feet = value => withUnit(Number(value.toFixed(value < 1 ? 2 : 1)), 'ft');

/** A gap in words. @param {PlanEnd} gap */
export function gapText(gap) {
  const target = /** @type {Point} */ (gap.target);
  const upright = Math.abs(gap.at[2] - target[2]);
  const level = Math.hypot(gap.at[0] - target[0], gap.at[1] - target[1]);
  const way = level < JOINT_FT ? (gap.at[2] > target[2] ? ' above' : ' below') : ' short of';
  return `The ${gap.end} of ${gap.run.tag} is ${feet(gap.gap ?? 0)}${way} ${/** @type {PlanRun} */ (gap.to).tag}${upright > JOINT_FT && level >= JOINT_FT ? `, ${feet(upright)} of it in height` : ''}`;
}

/** The answer above the plan, ready for buildAnswer(). @param {ReturnType<typeof buildRacewayPlan>} plan @returns {import('./answerModel.mjs').AnswerInput | null} */
export function describeRacewayPlan({ runs, gaps, open, zero, missing, groups, total }) {
  if (!total) return null;
  const missed = [
    ...missing.map(row => ({ label: row.tag, reason: row.missing.length === 6 ? 'no start or end point' : `no ${row.missing.map(axis => axis.replace('_', ' ').replace(/ ([xyz])$/, (_, letter) => ` ${letter.toUpperCase()}`)).join(', ')}` })),
    ...zero.map(row => ({ label: row.tag, reason: 'starts and ends at the same point' })),
  ];
  const coverage = { done: runs.length, total, unit: 'raceways', missed };
  if (!runs.length) return { status: 'na', headline: 'No raceway has both of its end points yet.', coverage, meaning: 'Without a start and an end a raceway can’t be routed, checked for clashes or counted for hardware.' };
  const apart = groups > 1 ? `${countOf(runs.length, 'raceways')} form ${groups} separate runs` : runs.length > 1 ? `All ${runs.length} raceways connect` : `${runs[0].tag} is the only raceway`;
  return {
    status: gaps.length || zero.length ? 'warn' : 'info',
    label: gaps.length ? countOf(gaps.length, 'gaps') : zero.length ? 'Look at this' : groups > 1 ? 'Separate runs' : 'Connected',
    headline: gaps.length ? `${countOf(gaps.length, 'raceway ends', 'raceway end')} ${gaps.length === 1 ? 'stops' : 'stop'} just short of another raceway. ${apart}.` : `${apart}.`,
    ...(gaps.length ? { worst: { item: gaps[0].run.tag, text: gapText(gaps[0]) } } : {}),
    coverage,
    meaning: gaps.length
      ? `Raceways join when they come within ${withUnit(Number((JOINT_FT * 12).toFixed(1)), 'in')}. Across a gap Optimal Route adds a stretch outside the tray, so close it unless it is meant. ${open.length ? `${countOf(open.length, 'other ends')} ${open.length === 1 ? 'is' : 'are'} open, which is normal where a cable leaves for its equipment.` : ''}`.trim()
      : groups > 1
        ? `A cable that has to pass from one run to another leaves the raceways in between. That is fine where a conduit or a drop is planned there. ${countOf(open.length, 'ends')} ${open.length === 1 ? 'is' : 'are'} open.`
        : 'A cable can go from any raceway here to any other without leaving them.',
    next: runs.length ? [{ label: 'Route the cables', href: 'optimalRoute.html' }] : [],
    notes: missing.length ? [`${list(missing.map(row => row.tag))} ${missing.length === 1 ? 'isn’t' : 'aren’t'} drawn, because a point is missing.`] : [],
  };
}
