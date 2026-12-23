// @ts-check
/** The comparison of two scenarios in words and numbers that a person can read: old and new values, and the results of each study side by side. */
import { buildAnswer, countOf, tidyNumber, withUnit } from './answerModel.mjs';
import { createCableScheduleColumns } from '../src/cable-schedule/scheduleConfig.js';

const none = () => [];
const CABLE_NAMES = Object.fromEntries(createCableScheduleColumns({ getEquipmentOptions: none, getRacewayOptions: none, getPanelOptions: none }).map(column => [column.key, column.label]));
/** Names as the schedules head their columns, where the field name alone doesn't read well. */
const NAMES = Object.freeze(/** @type {Record<string, string>} */ ({
  inside_width: 'Inside Width (in)', tray_depth: 'Tray Depth (in)', trade_size: 'Trade Size', kw: 'Power (kW)', kva: 'kVA', hp: 'Horsepower', powerFactor: 'Power Factor',
  loadFactor: 'Load Factor', demandFactor: 'Demand Factor', mainRating: 'Main Rating (A)', route_segments: 'Route', connections: 'Connections', x: 'X', y: 'Y', z: 'Z',
  start_x: 'Start X (ft)', start_y: 'Start Y (ft)', start_z: 'Start Z (ft)', end_x: 'End X (ft)', end_y: 'End Y (ft)', end_z: 'End Z (ft)', length: 'Length (ft)', num_slots: 'Slots', slot_groups: 'Slot Groups',
}));

/** @param {string} field @param {string} [domain] */
export const fieldName = (field, domain = '') => (domain === 'cables' && CABLE_NAMES[field]) || NAMES[field] || CABLE_NAMES[field]
  || String(field).replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim().replace(/^./, letter => letter.toUpperCase());

/** A value of a record in a few characters. What is no plain value is counted, not printed. @param {any} value */
export function shownValue(value) {
  if (value === null || value === undefined || value === '') return 'blank';
  if (typeof value === 'number') return tidyNumber(value);
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (Array.isArray(value)) return value.length && value.every(item => typeof item !== 'object') ? value.join(', ') : countOf(value.length, 'entries', 'entry');
  if (typeof value === 'object') return countOf(Object.keys(value).length, 'values');
  const text = String(value);
  return text.length > 60 ? `${text.slice(0, 59)}…` : text;
}

/** @param {any} change @param {string} domain @param {string[]} fields @returns {{ name: string, before: string, after: string, text: string }[]} */
export const fieldChanges = (change, domain, fields) => fields.map(field => {
  const name = fieldName(field, domain);
  const [before, after] = [shownValue(change.before?.[field]), shownValue(change.after?.[field])];
  return { name, before, after, text: before === after ? `${name} changed` : `${name} ${before} to ${after}` };
});

/** Lower is better under a maximum, higher above a minimum, and without a limit nobody can say. @param {any} a @param {any} b */
function betterOrWorse(a, b) {
  if (a.value === null || b.value === null || a.value === b.value) return 'same';
  const [max, min] = [b.max ?? a.max, b.min ?? a.min];
  const isLimit = value => typeof value === 'number' && Number.isFinite(value);
  if (isLimit(max) && !isLimit(min)) return b.value < a.value ? 'better' : 'worse';
  if (isLimit(min) && !isLimit(max)) return b.value > a.value ? 'better' : 'worse';
  return 'other';
}

/**
 * The same named results of a study on both sides.
 * @param {string} label @param {import('./answerModel.mjs').Answer | null} first @param {import('./answerModel.mjs').Answer | null} second
 */
export function pairAnswers(label, first, second) {
  const measures = answer => (answer && answer.status !== 'na' && !answer.outdated ? answer.measures : []);
  const other = measures(second);
  return measures(first).flatMap(a => {
    const b = other.find(item => item.label === a.label && (item.unit || '') === (a.unit || ''));
    if (!b || a.value === null || b.value === null) return [];
    const change = b.value - a.value;
    return [{ study: label, name: a.label, unit: a.unit || '', before: a, after: b, change, verdict: betterOrWorse(a, b) }];
  });
}

/** Whether a scenario holds anything at all. @param {any} comparison @param {'before' | 'after'} side */
export const isEmptySide = (comparison, side) => comparison.domains.every(domain => !domain.counts[side]) && comparison.studies.every(study => !study[side].present);

/** @param {any} comparison @param {ReturnType<typeof pairAnswers>} pairs */
export function describeComparison(comparison, pairs) {
  const { beforeScenario: a, afterScenario: b, totals, domains, studies, impact } = comparison;
  const [emptyA, emptyB] = [isEmptySide(comparison, 'before'), isEmptySide(comparison, 'after')];
  const change = [{ label: 'Open the One-Line', href: 'oneline.html' }];
  if (emptyA && emptyB) return buildAnswer({ status: 'na', headline: `Both “${a}” and “${b}” are empty, so there is nothing to compare.`, meaning: 'Open a project with schedules in it, then make a copy below and change the copy.', next: change });
  if (emptyA || emptyB) return buildAnswer({ status: 'na', headline: `“${emptyA ? a : b}” is empty.`, meaning: 'The app makes copies named base, future and emergency when the One-Line is first opened. One made before the project was filled in stays empty. Records listed below as added or removed are missing from that copy, not lost.', next: change });
  const records = totals.added + totals.removed + totals.changed;
  const recalculated = domains.reduce((sum, domain) => sum + (domain.counts.recalculated || 0), 0);
  const where = domains.filter(domain => domain.counts.totalChanges).map(domain => domain.label.toLowerCase());
  const better = pairs.filter(pair => pair.verdict === 'better').length;
  const worse = pairs.filter(pair => pair.verdict === 'worse').length;
  if (!records && !totals.changedStudies) {
    return buildAnswer({ status: 'info', label: 'No difference', headline: `“${a}” and “${b}” hold the same records.`, meaning: `${recalculated ? `Only results on ${countOf(recalculated, 'records')} differ, because a study or the routing ran in one of them. ` : ''}One of them may be a copy that nobody has changed yet.`, next: change });
  }
  const [largest] = pairs.filter(pair => pair.verdict !== 'same').sort((x, y) => Math.abs(y.change / (y.before.value || 1)) - Math.abs(x.change / (x.before.value || 1)));
  const rerun = impact.filter(item => item.action === 'rerun');
  return buildAnswer({
    status: 'info', label: records ? countOf(records, 'changes') : 'Results only',
    headline: `${records ? `“${b}” differs from “${a}” in ${countOf(records, 'records')}${where.length ? `: ${where.slice(0, 3).join(', ')}${where.length > 3 ? ' and more' : ''}` : ''}.` : `“${b}” has the same records as “${a}”, and other study results.`}${better || worse ? ` ${countOf(better, 'results')} ${better === 1 ? 'gets' : 'get'} better and ${worse} worse.` : ''}`,
    ...(largest ? { worst: { item: largest.study, text: `${largest.name}: ${withUnit(largest.before.value, largest.unit)} to ${withUnit(largest.after.value, largest.unit)}` } } : {}),
    coverage: { done: new Set(pairs.map(pair => pair.study)).size, total: studies.length, unit: 'studies', text: studies.length ? `${new Set(pairs.map(pair => pair.study)).size} of ${countOf(studies.length, 'studies', 'study')} could be compared by value. The others are missing or out of date on one side.` : 'No study result is saved on either side.' },
    meaning: `${recalculated ? `${countOf(recalculated, 'records')} ${recalculated === 1 ? 'was' : 'were'} only recalculated and ${recalculated === 1 ? 'is' : 'are'} not counted. ` : ''}${rerun.length ? `${countOf(rerun.length, 'studies', 'study')} in “${b}” should run again, because what ${rerun.length === 1 ? 'it uses' : 'they use'} changed.` : 'This page changes nothing in either one.'}`,
  });
}

/** Two bars for each result, on one scale. @param {ReturnType<typeof pairAnswers>} pairs @param {string} a @param {string} b */
export const pairedRows = (pairs, a, b) => pairs.map(pair => {
  const limit = pair.after.max ?? pair.before.max ?? pair.after.min ?? pair.before.min ?? null;
  const top = Math.max(Math.abs(Number(pair.before.value)), Math.abs(Number(pair.after.value)), Math.abs(limit ?? 0)) || 1;
  const verdict = { better: ['pass', 'Better'], worse: ['warn', 'Worse'], same: ['info', 'Same'], other: ['info', 'Changed'] }[pair.verdict];
  const sign = pair.change > 0 ? '+' : pair.change < 0 ? '−' : '';
  return {
    study: pair.study, name: pair.name,
    bars: [[a, pair.before], [b, pair.after]].map(([name, measure]) => ({ name, share: (Math.abs(Number(/** @type {any} */ (measure).value)) / top) * 100, text: `${/** @type {any} */ (measure).valueText}${/** @type {any} */ (measure).item ? ` at ${/** @type {any} */ (measure).item}` : ''}`, status: /** @type {any} */ (measure).status })),
    limitShare: limit === null ? null : (Math.abs(limit) / top) * 100,
    limitText: pair.after.limitText || pair.before.limitText || '',
    badge: verdict[0], badgeText: `${verdict[1]}${pair.verdict === 'same' ? '' : ` ${sign}${withUnit(Math.abs(pair.change), pair.unit)}`}`,
  };
});
