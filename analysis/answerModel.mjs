// @ts-check
/**
 * What a study says, as data: the verdict in a sentence, each value against its limit, the worst item, how much
 * was checked, what it means and what to do next. Pages draw it with src/components/answerStrip.mjs, and the
 * Dashboard, the reports and the exports print it with answerText() or answerRows(), so all of them say the same.
 */

import { digitsApart } from './roundApart.mjs';

/** @typedef {'pass' | 'warn' | 'fail' | 'info' | 'na'} AnswerStatus */
/**
 * One value against its limit.
 * @typedef {{
 *   label: string, value: number | null, unit?: string, digits?: number,
 *   min?: number | null, max?: number | null, above?: boolean, limitName?: string, warnAt?: number,
 *   scale?: 'linear' | 'log', from?: number, to?: number, item?: string, status?: AnswerStatus, note?: string
 * }} MeasureInput
 * `min` and `max` are the limits, one or both. `warnAt` is the share of a limit from which it reads "near the
 * limit", 0.8 unless given, 1 for never. With `above` the value has to be more than `min`: `min` itself is too little. `from` and `to` fix the ends of the bar. `item` names what the value belongs to.
 */
/** @typedef {MeasureInput & { status: AnswerStatus, valueText: string, minText: string, maxText: string, limitText: string }} Measure */
/** @typedef {{ label: string, reason?: string, href?: string }} MissedItem */
/**
 * @typedef {{
 *   done: number, total: number, unit?: string, text?: string, missed?: MissedItem[]
 * }} Coverage `unit` is the plural, such as "cables". `text` replaces the sentence made from the numbers.
 */
/** @typedef {{ label: string, href?: string, action?: string }} NextStep `href` for a page, `action` for a button that the page handles itself */
/**
 * @typedef {{
 *   headline: string, status?: AnswerStatus, label?: string, measures?: MeasureInput[],
 *   worst?: { item: string, text?: string, href?: string, label?: string } | null, coverage?: Coverage | null,
 *   meaning?: string, next?: NextStep[], notes?: string[]
 * }} AnswerInput
 */
/**
 * @typedef {{
 *   status: AnswerStatus, label: string, headline: string, measures: Measure[],
 *   worst: { item: string, text: string, href: string, label: string } | null, coverage: (Coverage & { text: string, complete: boolean }) | null,
 *   meaning: string, next: NextStep[], notes: string[],
 *   outdated: { savedAt: string, reason: string } | null
 * }} Answer
 */

export const STATUS_LABELS = Object.freeze({ pass: 'Passes', warn: 'Near the limit', fail: 'Fails', info: 'Result', na: 'Not checked' });
export const PARTLY_CHECKED = 'Partly checked';
export const OUT_OF_DATE = 'Out of date';
const NEAR_THE_LIMIT = 0.8;

/** @param {any} value @returns {value is number} */
const isNumber = value => typeof value === 'number' && Number.isFinite(value);

/** A number or null, and never 0 for a blank. @param {any} value @returns {number | null} */
export function numberOrNull(value) {
  if (value === null || value === undefined || typeof value === 'boolean' || (typeof value === 'string' && !value.trim())) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

/** 1,234 or 12.3 or 0.36: three figures or so, unless `digits` says how many decimals. @param {number | null} value @param {number} [digits] */
export function tidyNumber(value, digits) {
  if (!isNumber(value)) return '–';
  const size = Math.abs(value);
  const decimals = digits ?? (size === 0 || size >= 100 ? 0 : size >= 10 ? 1 : size >= 0.1 ? 2 : Math.min(6, 1 - Math.floor(Math.log10(size))));
  const text = value.toLocaleString('en-US', { minimumFractionDigits: digits ?? 0, maximumFractionDigits: decimals });
  return Number(text.replace(/,/g, '')) === 0 ? text.replace('-', '') : text;
}

/** A number with its unit: 0.36%, 26.3 A. @param {number | null} value @param {string} [unit] @param {number} [digits] */
export function withUnit(value, unit = '', digits) {
  const text = tidyNumber(value, digits);
  if (text === '–' || !unit) return text;
  return /^[%°]/.test(unit) && unit.length === 1 ? `${text}${unit}` : `${text} ${unit}`;
}

/** How many decimals the text of a number shows. @param {string} text */
const decimalsOf = text => (text.split('.')[1] || '').length;

/**
 * A value and the limit it is held against, with enough decimals to see on which side of the limit it is.
 * 65.03 against 65 to one decimal would read "65.0 kA" and "65 kA".
 * @param {number | null} value @param {number | null} limit @param {string} [unit] @param {number} [digits] decimals of the value
 * @returns {[string, string]}
 */
export function pairWithUnit(value, limit, unit = '', digits) {
  const [own, other] = [tidyNumber(value, digits), tidyNumber(limit)];
  const plain = /** @type {[string, string]} */ ([withUnit(value, unit, digits), withUnit(limit, unit)]);
  if (!isNumber(value) || !isNumber(limit)) return plain;
  const read = (/** @type {string} */ text) => Number(text.replace(/,/g, ''));
  if (Math.sign(read(own) - read(other)) === Math.sign(value - limit)) return plain;
  const enough = digitsApart(value, limit, Math.max(decimalsOf(own), decimalsOf(other)));
  return [withUnit(value, unit, enough), withUnit(Number(limit.toFixed(enough)), unit, decimalsOf(String(Number(limit.toFixed(enough)))))];
}

/** @param {string} plural "cables", "batteries", "buses" */
const singularOf = plural => (/ies$/.test(plural) ? plural.replace(/ies$/, 'y') : /(ch|sh|ss|x|bus)es$/.test(plural) ? plural.slice(0, -2) : plural.replace(/s$/, ''));

/** "1 cable", "7 cables". @param {number} count @param {string} plural @param {string} [singular] */
export const countOf = (count, plural, singular = singularOf(plural)) => `${tidyNumber(count, 0)} ${count === 1 ? singular : plural}`;

/** @param {MeasureInput} measure @returns {AnswerStatus} */
export function measureStatus({ value, min = null, max = null, above = false, warnAt = NEAR_THE_LIMIT }) {
  if (!isNumber(value)) return 'na';
  if (!isNumber(min) && !isNumber(max)) return 'info';
  if ((isNumber(max) && value > max) || (isNumber(min) && (value < min || (above && value === min)))) return 'fail';
  if (warnAt >= 1) return 'pass';
  if (isNumber(min) && isNumber(max)) {
    // Between two limits the middle is safest. Near means the outer part of the half that is left.
    const half = (max - min) / 2;
    return half > 0 && Math.abs(value - (min + max) / 2) > half * warnAt ? 'warn' : 'pass';
  }
  if (isNumber(max)) return max > 0 && value > max * warnAt ? 'warn' : 'pass';
  return isNumber(min) && min > 0 && value * warnAt < min ? 'warn' : 'pass';
}

/** @param {string} text */
const shownNumber = text => Number(text.replace(/,/g, ''));

/**
 * A value and its limit in words that never contradict the verdict. 249.5 A against 250 A must not read "250 A, it can
 * carry 250 A". Decimals are added to both until a value past its limit also reads as past it.
 * @param {number | null} value @param {number | null} limit
 * @param {{ digits?: number, limitDigits?: number, lower?: boolean }} [options] `lower` for a limit that the value has to reach
 * @returns {{ value: string, limit: string }}
 */
export function tellApart(value, limit, { digits, limitDigits, lower = false } = {}) {
  const plain = { value: tidyNumber(value, digits), limit: tidyNumber(limit, limitDigits) };
  if (!isNumber(value) || !isNumber(limit)) return plain;
  const past = (/** @type {number} */ a, /** @type {number} */ b) => (lower ? a < b : a > b);
  // The last bits of a calculation are no difference.
  const truth = past(value, limit) && Math.abs(value - limit) > 1e-9 * Math.max(Math.abs(value), Math.abs(limit));
  const reads = (/** @type {{ value: string, limit: string }} */ pair) => past(shownNumber(pair.value), shownNumber(pair.limit)) === truth;
  for (let places = 0; places <= 6 && !reads(plain); places += 1) {
    const pair = { value: value.toLocaleString('en-US', { minimumFractionDigits: Math.min(digits ?? 0, places), maximumFractionDigits: places }), limit: limit.toLocaleString('en-US', { maximumFractionDigits: places }) };
    if (reads(pair)) return pair;
  }
  return plain;
}

/** @param {string} text a number @param {string} unit */
const joinUnit = (text, unit) => (text === '–' || !unit ? text : /^[%°]$/.test(unit) ? `${text}${unit}` : `${text} ${unit}`);

/** @param {MeasureInput} input @returns {Measure} */
export function buildMeasure(input) {
  const { value, unit = '', digits, min = null, max = null, above = false, limitName = 'limit' } = input;
  // The limit the value is closest to decides how many decimals it takes to see on which side it is.
  const nearMax = isNumber(max) && (!isNumber(min) || !isNumber(value) || Math.abs(value - max) <= Math.abs(value - min));
  const [valueText, nearText] = pairWithUnit(value, nearMax ? max : min, unit, digits);
  const maxText = isNumber(max) ? (nearMax ? nearText : withUnit(max, unit)) : '';
  const minText = isNumber(min) ? (nearMax ? withUnit(min, unit) : nearText) : '';
  const limits = minText && maxText ? `${withUnit(min)} to ${maxText}` : maxText || (minText ? `${above ? 'more than' : 'at least'} ${minText}` : '');
  return {
    ...input, value: isNumber(value) ? value : null, min, max, status: input.status || measureStatus(input),
    valueText: isNumber(value) ? valueText : 'Not checked', minText, maxText, limitText: limits ? `${limitName} ${limits}` : '',
  };
}

const SEVERITY = { fail: 4, warn: 3, pass: 2, info: 1, na: 0 };
/** @param {AnswerStatus[]} statuses the most serious one, "na" for none */
export const worstStatus = statuses => statuses.reduce((worst, status) => (SEVERITY[status] > SEVERITY[worst] ? status : worst), /** @type {AnswerStatus} */ ('na'));

/** @param {Coverage} coverage */
function describeCoverage({ done, total, unit = 'items', text, missed = [] }) {
  if (text) return text;
  if (!total) return `There are no ${unit} to check.`;
  if (done >= total && missed.length) return `${countOf(missed.length, 'entries')} ${missed.length === 1 ? 'was' : 'were'} left out.`;
  if (done >= total && total === 2) return `Both ${unit} were checked.`;
  if (done >= total) return total === 1 ? `The only ${countOf(1, unit).slice(2)} was checked.` : `All ${tidyNumber(total, 0)} ${unit} were checked.`;
  return `${tidyNumber(done, 0)} of ${countOf(total, unit)} ${done === 1 ? 'was' : 'were'} checked. ${tidyNumber(total - done, 0)} ${total - done === 1 ? 'was' : 'were'} not.`;
}

/**
 * Fills in what follows from the rest. The status is that of the worst value. A pass that leaves something out
 * reads "Partly checked", never green.
 * @param {AnswerInput} input @returns {Answer}
 */
export function buildAnswer(input) {
  const measures = (input.measures || []).map(buildMeasure);
  const coverage = input.coverage ? { ...input.coverage, text: describeCoverage(input.coverage), complete: input.coverage.done >= input.coverage.total && input.coverage.total > 0 && !input.coverage.missed?.length } : null;
  const status = input.status || worstStatus(measures.map(measure => measure.status));
  const partly = status === 'pass' && ((coverage && !coverage.complete) || measures.some(measure => measure.status === 'na'));
  return {
    status: partly ? 'warn' : status,
    label: partly ? PARTLY_CHECKED : input.label || STATUS_LABELS[status],
    headline: input.headline,
    measures,
    worst: input.worst ? { text: '', href: '', label: 'Worst item', ...input.worst } : null,
    coverage,
    meaning: input.meaning || '',
    next: (input.next || []).filter(step => step?.label && (step.href || step.action)),
    notes: (input.notes || []).filter(Boolean),
    outdated: null,
  };
}

/** For a study that has no result. @param {string} [headline] @param {NextStep[]} [next] @returns {Answer} */
export const nothingChecked = (headline = 'Not run yet.', next = []) => buildAnswer({ status: 'na', headline, next });

/**
 * The same answer after its inputs changed. It keeps what the last run said, but no longer as a verdict.
 * @param {Answer} answer
 * @param {{ savedAt?: string, reason?: string, label?: string }} [why] `reason` says what changed, in words
 * @returns {Answer}
 */
export const outdatedAnswer = (answer, { savedAt = '', reason = '', label = OUT_OF_DATE } = {}) => ({
  ...answer, status: 'na', label, outdated: { savedAt, reason: reason || 'Inputs changed after this run.' },
});

// ------------------------------------------------------------------ the bar

/** @param {number} number */
const tidyStep = number => { const decade = 10 ** Math.floor(Math.log10(number)); return [1, 2, 2.5, 5, 10].map(step => step * decade).find(step => step >= number * 0.999) || number; };

/**
 * Where a value and its limits stand on their bar, in percent from the left. Null when there is nothing to draw.
 * @param {MeasureInput} measure
 * @returns {{ from: number, to: number, value: number, limits: Array<{ kind: 'min' | 'max', value: number, at: number }>, filled: boolean } | null}
 *   `filled` is true for a bar that grows from its start, and false for a mark on a scale, used when there is a lower limit
 */
export function barGeometry({ value, min = null, max = null, scale = 'linear', from, to }) {
  if (!isNumber(value) || (!isNumber(min) && !isNumber(max) && !isNumber(to))) return null;
  const known = [value, min, max].filter(isNumber);
  const filled = !isNumber(min) && value >= 0;
  let [start, end] = [from, to];
  if (scale === 'log' && known.every(item => item > 0)) {
    start ??= 10 ** Math.floor(Math.log10(Math.min(...known) * 0.999));
    end ??= 10 ** Math.ceil(Math.log10(Math.max(...known) * 1.001));
    const share = item => Math.min(100, Math.max(0, (Math.log10(item / /** @type {number} */ (start)) / Math.log10(/** @type {number} */ (end) / /** @type {number} */ (start))) * 100));
    return { from: start, to: end, value: share(value), limits: limitsAt(min, max, share), filled };
  }
  if (isNumber(min) && isNumber(max)) {
    const room = (max - min) / 2 || Math.abs(max) * 0.1 || 1;
    start ??= Math.min(min - room, value - room * 0.2);
    end ??= Math.max(max + room, value + room * 0.2);
  } else {
    // The limit stands at 80% of the bar, so that a value past it still has room.
    start ??= Math.min(0, value * 1.1);
    end ??= isNumber(max) && max > 0 ? Math.max(max * 1.25, value * 1.05) : tidyStep(Math.max(...known.map(Math.abs)) * 1.25 || 1);
  }
  const share = item => Math.min(100, Math.max(0, ((item - /** @type {number} */ (start)) / (/** @type {number} */ (end) - /** @type {number} */ (start))) * 100));
  return { from: start, to: end, value: share(value), limits: limitsAt(min, max, share), filled };
}

/** @param {any} min @param {any} max @param {(item: number) => number} share @returns {Array<{ kind: 'min' | 'max', value: number, at: number }>} */
const limitsAt = (min, max, share) => [
  ...(isNumber(min) ? [{ kind: /** @type {'min'} */ ('min'), value: min, at: share(min) }] : []),
  ...(isNumber(max) ? [{ kind: /** @type {'max'} */ ('max'), value: max, at: share(max) }] : []),
];

// ------------------------------------------------------------------ in words

/** @param {Measure} measure */
export const measureText = measure => [
  `${measure.label}${measure.item ? ` at ${measure.item}` : ''}: ${measure.valueText}`, measure.limitText,
].filter(Boolean).join(', ');

/** @param {string} text */
const sentence = text => (!text ? '' : /[.!?]$/.test(text) ? text : `${text}.`);

/** One paragraph, for a report, a tooltip or a screen reader. @param {Answer} answer */
export function answerText(answer) {
  return [
    sentence(answer.label),
    answer.outdated ? sentence(answer.outdated.reason) : '',
    answer.outdated ? `The last run said: ${sentence(answer.headline)}` : sentence(answer.headline),
    answer.worst ? `${answer.worst.label || 'Worst item'}: ${sentence([answer.worst.item, answer.worst.text].filter(Boolean).join(', '))}` : '',
    sentence(answer.coverage?.text || ''),
    sentence(answer.meaning),
  ].filter(Boolean).join(' ');
}

/** Rows of name and value, for a CSV file, a workbook or a report table. @param {Answer} answer @returns {Array<[string, string]>} */
export function answerRows(answer) {
  return /** @type {Array<[string, string]>} */ ([
    ['Answer', answer.label],
    ['In words', answer.headline],
    ...(answer.outdated ? [[answer.label, answer.outdated.reason]] : []),
    ...answer.measures.map(measure => [`${measure.label}${measure.item ? ` at ${measure.item}` : ''}`, [measure.valueText, measure.limitText].filter(Boolean).join(', ')]),
    ...(answer.worst ? [[answer.worst.label || 'Worst item', [answer.worst.item, answer.worst.text].filter(Boolean).join(', ')]] : []),
    ...(answer.coverage ? [['Checked', answer.coverage.text]] : []),
    ...(answer.meaning ? [['Meaning', answer.meaning]] : []),
    ...answer.notes.map(note => ['Note', note]),
  ]);
}
