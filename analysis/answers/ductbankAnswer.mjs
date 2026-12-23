// @ts-check
/** What the Ductbank page says: whether every cable carries its load in this bank, and which one is closest to its limit. The result is not saved, so the page asks for it itself. */
import { countOf, numberOrNull, tidyNumber, withUnit, tellApart } from '../answerModel.mjs';

/**
 * @typedef {{ tag: string, conduit?: string, load: any, screening?: any, finite?: any, tempC?: any, ratingC?: any, problem?: string }} DuctCable
 * `screening` is the quick estimate and `finite` the one with the heat of the other cables. `problem` says why a cable can't be rated.
 */
/** @typedef {DuctCable & { load: number, allowed: number | null, share: number | null, over: boolean, tooHot: boolean, noRoom: boolean }} CheckedCable */

/**
 * The page's own verdict for each cable, tightest first: over when the load is above either estimate, or the conductor is hotter than its rating.
 * @param {DuctCable[]} cables @returns {CheckedCable[]}
 */
export function checkDuctCables(cables) {
  return (cables || []).map(cable => {
    const known = numberOrNull(cable.load);
    const load = known ?? 0;
    // Without a load nothing is compared, and the heat of this cable is missing from the bank.
    const problem = cable.problem || (known === null ? 'It has no load, so its heat is missing from the bank too.' : '');
    const estimates = [numberOrNull(cable.screening), numberOrNull(cable.finite)].filter(value => value !== null).map(Number);
    const allowed = problem || !estimates.length ? null : Math.min(...estimates);
    const [temp, rating] = [numberOrNull(cable.tempC), numberOrNull(cable.ratingC)];
    const tooHot = !problem && temp !== null && rating !== null && temp > rating;
    const share = allowed === null ? null : allowed > 0 ? load / allowed : load > 0 ? Infinity : 0;
    return { ...cable, problem, load, allowed, share, tooHot, noRoom: numberOrNull(cable.finite) === 0, over: tooHot || (allowed !== null && load > allowed) };
  }).sort((a, b) => (b.share ?? -1) - (a.share ?? -1) || Number(b.over) - Number(a.over));
}

/**
 * Why a cable is over its limit, in a sentence.
 * @param {CheckedCable} cable @param {{ temperature?: (celsius: number) => string }} [words] `temperature` writes a temperature in the unit of the page
 */
export function overReason(cable, { temperature = celsius => withUnit(celsius, '°C', 0) } = {}) {
  const limit = temperature(Number(cable.ratingC));
  if (cable.noRoom) return `The other cables already heat this conduit above ${limit}, so no current is left for it.`;
  if (cable.tooHot) return `Its conductor reaches ${temperature(Number(cable.tempC))}, and its insulation allows ${limit}.`;
  const apart = tellApart(cable.load, cable.allowed, { limitDigits: 0 });
  return `It carries ${apart.value} A and may carry ${apart.limit} A.`;
}

/** @param {CheckedCable} cable */
export const usedText = cable => (cable.share === null ? 'Not checked' : cable.share === Infinity ? 'no current left' : `${tidyNumber(cable.share * 100, 0)}%`);

/**
 * @param {CheckedCable[]} cables from checkDuctCables()
 * @param {{ withHeat?: boolean, assumed?: string[], loadNote?: string, temperature?: (celsius: number) => string }} [context] `withHeat` once the thermal run is done, `assumed` names the starting values nobody entered
 * @returns {import('../answerModel.mjs').AnswerInput | null}
 */
export function describeDuctbank(cables, { withHeat = false, assumed = [], loadNote = '', temperature } = {}) {
  if (!cables.length) return null;
  const checked = cables.filter(cable => cable.allowed !== null);
  const over = checked.filter(cable => cable.over);
  const tightest = checked[0];
  const missed = cables.length - checked.length;
  const allOver = over.length === checked.length;
  return {
    status: !checked.length ? 'na' : over.length ? 'fail' : withHeat ? 'pass' : 'info',
    ...(over.length || withHeat ? {} : { label: 'First estimate' }),
    headline: !checked.length ? 'No cable can be checked yet.'
      : over.length ? `${over.length === 1 ? `${over[0].tag} is` : `${allOver ? 'All' : ''} ${over.length}${allOver ? '' : ` of ${checked.length}`} cables are`.trim()} over ${over.length === 1 ? 'its' : 'their'} limit.`
        // Without the heat of the bank a cable can look fine and still be over, so this is no verdict.
        : !withHeat ? `By the quick estimate, which leaves out the heat between the conduits, ${checked.length === 1 ? `${tightest.tag} takes` : `the tightest cable is ${tightest.tag}, with`} ${usedText(tightest)} of what it may carry.`
        : `${checked.length === 1 ? `${tightest.tag} is within its limit` : `All ${checked.length} cables are within their limits`}, ${checked.length === 1 ? '' : `tightest is ${tightest.tag} `}at ${usedText(tightest)}.`,
    measures: tightest && tightest.allowed !== null && tightest.allowed > 0
      ? [{ label: `Load of ${tightest.tag}, the tightest`, value: tightest.load, unit: 'A', digits: 0, max: tightest.allowed, limitName: 'allowed here', warnAt: 1, ...(tightest.over ? { status: /** @type {const} */ ('fail') } : {}) }] : [],
    coverage: { done: checked.length, total: cables.length, unit: 'cables', ...(missed ? { missed: cables.filter(cable => cable.allowed === null).slice(0, 5).map(cable => ({ label: cable.tag, reason: cable.problem || 'It can’t be rated.' })) } : {}) },
    meaning: [
      over.length ? overReason(over[0], { temperature }) : '',
      over.length > 1 && over.length === checked.length ? 'When every cable is over, the bank as a whole is too hot. Lower the loads, spread the conduits, or use a second bank.' : over.length ? 'Move it to an outer conduit, use a larger size, or lower the load.' : '',
      withHeat ? '' : 'Press Thermal to count that heat. A cable that passes here can still be over its limit then.',
    ].filter(Boolean).join(' '),
    notes: [loadNote, assumed.length ? `Nobody entered these, they are the page’s starting values: ${assumed.join(', ')}.` : '', 'It is an estimate for a first design, not a proof for the code.'].filter(Boolean),
    next: [],
  };
}

/** How many differ, in words. @param {string[]} names @param {string} what plural */
export const namesText = (names, what) => `${countOf(names.length, what)} (${names.slice(0, 4).join(', ')}${names.length > 4 ? ` and ${names.length - 4} more` : ''})`;
