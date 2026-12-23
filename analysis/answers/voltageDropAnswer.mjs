// @ts-check
/** What the Voltage Drop study says: the worst cable, the worst path from the source, and which cables lack data. */
import { countOf, numberOrNull, tidyNumber, withUnit } from '../answerModel.mjs';

/** @typedef {{ reason: string, need: string, cables: string[] }} VoltageDropGap */

/** @param {any} value */
const positive = value => { const number = numberOrNull(value); return number !== null && number > 0 ? number : null; };
/** @param {any} result */
const tagOf = result => String(result?.tag || result?.id || 'A cable');
const limitOf = result => positive(result?.limitPct ?? result?.limit);
const wasChecked = result => (typeof result?.evaluated === 'boolean' ? result.evaluated : numberOrNull(result?.dropPct) !== null);

/** Opens the Cable Schedule with these rows marked. @param {string[]} tags */
export const cableScheduleLink = tags => `cableschedule.html?${new URLSearchParams({ highlight: tags.join(','), from: 'Voltage Drop' })}`;

const GAPS = [
  { reason: 'no length', need: 'a length', missing: result => !positive(result.lengthFt) },
  { reason: 'no current', need: 'a current', missing: result => !positive(result.currentA) },
  { reason: 'no voltage', need: 'a voltage', missing: result => !positive(result.voltageV) },
  { reason: 'no conductor size', need: 'a conductor size', missing: result => !String(result.conductorSize || '').trim() },
];

/** What a cable that wasn't checked lacks, in words. @param {any} result @returns {string[]} */
export function cableGaps(result) {
  if (wasChecked(result)) return [];
  const gaps = GAPS.filter(gap => gap.missing(result)).map(gap => gap.reason);
  return gaps.length ? gaps : ['a size, material or phase count the study can’t use'];
}

/** The cables that weren't checked, by what they lack. A cable that lacks two things is in both. @param {any[]} results @returns {VoltageDropGap[]} */
export function voltageDropGaps(results) {
  const open = (results || []).filter(result => !wasChecked(result));
  const groups = GAPS.map(({ reason, need, missing }) => ({ reason, need, cables: open.filter(missing).map(tagOf) }));
  const others = open.filter(result => !GAPS.some(gap => gap.missing(result))).map(tagOf);
  return [...groups, { reason: 'size, material or phases', need: 'a size, material and phase count the study can use', cables: others }].filter(group => group.cables.length);
}

/**
 * The longest the same cable could be at the same current, in feet. The drop grows in step with the length, so
 * 300 ft at 0.36% reaches a 3% limit at 300 x 3 / 0.36 = 2,500 ft.
 * @param {any} result
 */
export function longestLengthFt(result) {
  const [length, drop, limit] = [positive(result?.lengthFt), positive(result?.dropPct), limitOf(result)];
  if (!length || !drop || !limit) return null;
  const left = result.pathEvaluated && positive(result.combinedLimitPct) ? result.combinedLimitPct - (numberOrNull(result.upstreamDropPct) ?? 0) : limit;
  const allowed = Math.min(limit, left);
  return allowed > 0 ? (length * allowed) / drop : null;
}

/** Two figures, always rounded down, since it is a limit. @param {number} feet */
export const aboutFeet = feet => { const step = 10 ** Math.max(0, Math.floor(Math.log10(feet)) - 1); return `${tidyNumber(Math.floor(feet / step) * step, 0)} ft`; };

/** @param {any[]} results @param {(result: any) => number | null} shareOf */
const highest = (results, shareOf) => results.reduce((worst, result) => ((shareOf(result) ?? -1) > (worst ? shareOf(worst) ?? -1 : -1) ? result : worst), null);
/** @param {number | null} share as statusForDrop() of the study */
const rankOf = share => ((share ?? 0) > 1 ? 2 : (share ?? 0) > 0.8 ? 1 : 0);

/**
 * The worst power cable. A control circuit at 120 V drops more percent on a few amperes than any feeder, so it leads
 * only where it is the one near or above its limit.
 * @param {any[]} results @param {(result: any) => number | null} shareOf
 */
export function leading(results, shareOf) {
  const [power, control] = [highest(results.filter(result => !result.control), shareOf), highest(results.filter(result => result.control), shareOf)];
  return !power || (control && rankOf(shareOf(control)) > rankOf(shareOf(power))) ? control : power;
}

/** @param {any} study a saved voltageDropStudy result @param {import('../studyAnswers.mjs').AnswerContext} [_context] @returns {import('../answerModel.mjs').AnswerInput | null} */
export function describeVoltageDrop(study, _context = {}) {
  const results = Array.isArray(study?.results) ? study.results : Array.isArray(study) ? study : [];
  if (!results.length) return null;
  const checked = results.filter(wasChecked);
  const open = results.filter(result => !wasChecked(result));
  const paths = results.filter(result => result.pathEvaluated && (result.pathTags?.length || 0) > 1);
  const share = result => { const limit = limitOf(result); return limit ? result.dropPct / limit : null; };
  const pathShare = result => { const limit = positive(result.combinedLimitPct); return limit ? result.combinedDropPct / limit : null; };
  const cable = leading(checked, share);
  const path = leading(paths, pathShare);
  const failed = checked.filter(result => (share(result) ?? 0) > 1 || (result.pathEvaluated && (pathShare(result) ?? 0) > 1));
  const pathGoverns = path && cable && (Boolean(path.control) === Boolean(cable.control) ? (pathShare(path) ?? 0) > (share(cable) ?? 0) : rankOf(pathShare(path)) > rankOf(share(cable)));
  const controls = checked.filter(result => result.control);
  // Control cables get a bar of their own, so that neither kind hides the other.
  const both = controls.length > 0 && controls.length < checked.length;
  const control = both && cable && !cable.control ? highest(controls, share) : null;
  const worst = pathGoverns ? path : cable;
  const worstDrop = worst ? (pathGoverns ? worst.combinedDropPct : worst.dropPct) : null;
  const worstLimit = worst ? (pathGoverns ? worst.combinedLimitPct : limitOf(worst)) : null;
  const sayDrop = `${withUnit(worstDrop, '%', 2)}${worstLimit ? `, limit ${withUnit(worstLimit, '%')}` : ''}`;
  const gaps = voltageDropGaps(results);
  const needsCurrent = gaps.find(gap => gap.reason === 'no current');
  const sizes = results.filter(result => result.recommendation).length;

  const headline = !checked.length ? `No cable could be checked. ${gaps.map(gap => `${countOf(gap.cables.length, 'cables')} ${gap.cables.length === 1 ? 'needs' : 'need'} ${gap.need}`).join(', ')}.`
    : failed.length ? `${countOf(failed.length, 'cables')} of ${tidyNumber(checked.length, 0)} checked ${failed.length === 1 ? 'drops' : 'drop'} more than the limit. The worst ${both && !worst.control ? 'power cable ' : ''}is ${sayDrop}.`
      : checked.length === 1 ? `${sayDrop.replace(',', ' drop,')}.`
        : `${open.length ? `The ${tidyNumber(checked.length, 0)} cables that were checked are` : 'Every cable is'} within the limit. The highest drop ${both && !worst.control ? 'of a power cable ' : ''}is ${sayDrop}.`;

  const volts = worst && positive(worst.voltageV);
  // The load gets what the whole way from the source leaves, also where the drop of the cable alone is the worst figure.
  const onPath = worst?.pathEvaluated && (worst.pathTags?.length || 0) > 1 ? numberOrNull(worst.combinedDropPct) : null;
  const wayDrop = onPath ?? worstDrop;
  const atLoad = volts && wayDrop !== null ? volts * (1 - wayDrop / 100) : null;
  const longest = cable && cable.pathEvaluated !== false && !failed.length ? longestLengthFt(cable) : null;
  // With a gap before it, the voltage at the end of a cable can't be known, only what the cable itself takes.
  const atEnd = !worst ? '' : worst.pathEvaluated === false
    ? `${tagOf(worst)} alone takes about ${withUnit(volts && worstDrop !== null ? volts * worstDrop / 100 : null, 'V', 1)}. The voltage at ${worst.to || 'its far end'} isn’t known, because the way from the source to it wasn’t checked in full.`
    : `${worst.control ? `The control circuit at ${worst.to || 'the far end'}` : worst.to || 'The far end'} gets about ${withUnit(atLoad, 'V', 0)} of ${withUnit(volts, 'V', 0)}${onPath !== null && !pathGoverns ? `, after ${withUnit(onPath, '%', 2)} on the whole way from the source` : ''}.`;
  const meaning = !worst ? ''
    : failed.length ? `${atEnd} The NEC gives these limits as advice, not as a rule. Motors and electronics may still need them.`
      : `${atEnd}${longest ? ` At ${withUnit(cable.currentA, 'A', 1)} the same cable ${tagOf(cable)} could be about ${aboutFeet(longest)} long.` : ''}`;

  return {
    ...(checked.length ? {} : { status: /** @type {'na'} */ ('na') }),
    headline,
    measures: checked.length ? [
      { label: control ? 'Highest drop in one power cable' : 'Highest drop in one cable', value: cable.dropPct, unit: '%', digits: 2, max: limitOf(cable), item: tagOf(cable) },
      ...(results.some(result => (result.pathTags?.length || 0) > 1)
        ? [{ label: 'Highest drop from the source to the end', value: path ? path.combinedDropPct : null, unit: '%', digits: 2, max: path ? positive(path.combinedLimitPct) : null, item: path ? path.pathTags.join(' and ') : '' }]
        : []),
      ...(control ? [{ label: 'Highest drop in a control cable', value: control.dropPct, unit: '%', digits: 2, max: limitOf(control), item: tagOf(control) }] : []),
    ] : [],
    worst: worst ? { ...(control ? { label: 'Worst power cable' } : {}), item: tagOf(worst), text: `${pathGoverns ? 'whole path ' : ''}${sayDrop}`, href: cableScheduleLink([tagOf(worst)]) } : null,
    coverage: { done: checked.length, total: results.length, unit: 'cables', missed: open.map(result => ({ label: tagOf(result), reason: cableGaps(result).join(', '), href: cableScheduleLink([tagOf(result)]) })) },
    meaning,
    next: [
      ...(sizes ? [{ label: `Look at the ${countOf(sizes, 'larger sizes')}`, action: 'sizes' }] : []),
      ...(needsCurrent && !results.some(result => result.inputSource?.current === 'Load Flow') ? [{ label: 'Run Load Flow for the missing currents', href: 'loadFlow.html' }] : []),
      ...(open.length ? [{ label: `Fill in ${countOf(open.length, 'cables')}`, href: cableScheduleLink(open.map(tagOf)) }] : []),
    ],
  };
}
