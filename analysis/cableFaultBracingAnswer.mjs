// @ts-check
/**
 * Which cleat a cable needs in a fault, for one cable and for every cable of the project, and what the result says.
 * The forces come from cableFaultBracing.mjs. The fault current of a scheduled cable comes from its own bus in
 * the saved Short Circuit study; a typed current stands in only where the study has none, and says so.
 */
import { calcCableFaultBracing } from './cableFaultBracing.mjs';

const MM_PER_IN = 25.4;
/** @param {number} value @param {number} [digits] */
const n = (value, digits = 1) => (Number.isFinite(value) ? value.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: 0 }) : '–');

/**
 * How far apart cleats of a rating may stand. The load on a cleat grows straight with the distance.
 * @param {{ forcePerMeter_Nm: number, safetyFactor: number }} result @param {number} rating_kN
 * @returns {number} mm, rounded down
 */
export function longestCleatSpacingMm({ forcePerMeter_Nm, safetyFactor }, rating_kN) {
  if (!(forcePerMeter_Nm > 0) || !(rating_kN > 0)) return NaN;
  return Math.floor((rating_kN * 1000) / (forcePerMeter_Nm * safetyFactor) * 1000);
}

/** Whether a scheduled cable carries power, as its type says. A cable without a type counts as power. @param {any} row */
export const isPowerRow = row => ['', 'power'].includes(`${row?.cable_type ?? row?.type ?? ''}`.trim().toLowerCase());

/**
 * One row per cable of the schedule.
 * @param {Array<{ tag: string, size: string, conductors: string, power: boolean, spacing: { mm: number, source: string, quality: string }, faultKA: number | null, xrRatio: number | null, faultSource: string, why?: string }>} cables
 * @param {{ faultCurrent_kA: number | null, xrRatio: number | null, cleatSpacing_mm: number, safetyFactor: number, rating_kN: number | null }} typed
 */
export function evaluateScheduleBracing(cables, typed) {
  const rows = cables.map(cable => {
    const fromStudy = cable.faultKA !== null;
    const faultKA = fromStudy ? cable.faultKA : typed.faultCurrent_kA;
    const xrRatio = cable.xrRatio ?? typed.xrRatio;
    const base = {
      ...cable, faultKA, xrRatio, faultSource: fromStudy ? cable.faultSource : faultKA === null ? '' : 'Typed above',
      xrSource: cable.xrRatio !== null ? cable.faultSource : xrRatio === null ? '' : 'Typed above', result: /** @type {any} */ (null), used: /** @type {number | null} */ (null), reason: '',
    };
    if (!(Number(faultKA) > 0)) return { ...base, reason: `${cable.why || 'Short Circuit has no result where it is fed.'} None is typed above.` };
    if (xrRatio === null) return { ...base, reason: 'No X/R: Short Circuit has none for its bus and none is typed above.' };
    try {
      const result = calcCableFaultBracing({
        faultCurrent_kA: Number(faultKA), xrRatio, systemType: parseInt(cable.conductors, 10) === 2 ? 'single-phase' : 'three-phase', arrangement: 'trefoil',
        spacing_mm: cable.spacing.mm, cleatSpacing_mm: typed.cleatSpacing_mm, safetyFactor: typed.safetyFactor,
      });
      return { ...base, result, used: typed.rating_kN ? result.requiredStrength_kN / typed.rating_kN : null };
    } catch (error) {
      return { ...base, reason: /** @type {Error} */ (error).message };
    }
  });
  return rows.sort((a, b) => (a.result ? 0 : 1) - (b.result ? 0 : 1) || (b.result?.requiredStrength_kN ?? 0) - (a.result?.requiredStrength_kN ?? 0));
}

/**
 * What the result for one cable says.
 * @param {any} result @param {{ rating_kN: number | null, cleatSpacing_mm: number, faultSource?: string }} given
 * @returns {import('./answerModel.mjs').AnswerInput}
 */
export function describeCableFaultBracing(result, { rating_kN, cleatSpacing_mm }) {
  const need = result.requiredStrength_kN;
  const peak = `The fault peaks at ${n(result.iPeak_kA)} kA and pushes the cables apart with ${n(result.forcePerMeter_Nm, 0)} N/m.`;
  if (!rating_kN) {
    return {
      status: 'info', headline: `Each cleat must be rated for at least ${n(need, 2)} kN.`,
      measures: [{ label: 'Strength needed', value: need, unit: 'kN', digits: 2 }],
      meaning: `${peak} No cleat rating is entered, so nothing was checked. Cleats at half the distance need half the strength.`,
      next: [{ label: 'Enter the rating of a cleat', action: 'rating' }],
    };
  }
  const reach = longestCleatSpacingMm(result, rating_kN);
  const fits = rating_kN >= need;
  return {
    headline: fits ? `The ${n(rating_kN, 2)} kN cleat is strong enough: ${n(need, 2)} kN is needed.` : `The ${n(rating_kN, 2)} kN cleat is too weak: ${n(need, 2)} kN is needed.`,
    measures: [{ label: 'Strength needed', value: need, unit: 'kN', digits: 2, max: rating_kN, limitName: 'cleat rating' }],
    meaning: `${peak} This cleat may stand up to ${n(reach, 0)} mm apart, and ${n(cleatSpacing_mm, 0)} mm is planned.`,
    next: fits ? [] : [{ label: `Use ${n(Math.floor(reach / 10) * 10, 0)} mm between cleats`, action: 'closer' }],
  };
}

/**
 * What the result for every cable says.
 * @param {ReturnType<typeof evaluateScheduleBracing>} rows @param {{ rating_kN: number | null, leftOut?: number }} given `leftOut` are control cables that were not asked for
 * @returns {import('./answerModel.mjs').AnswerInput}
 */
export function describeScheduleBracing(rows, { rating_kN, leftOut = 0 }) {
  const done = rows.filter(row => row.result);
  const missed = rows.filter(row => !row.result).map(row => ({ label: row.tag, reason: row.reason, href: 'cableschedule.html' }));
  const typed = done.filter(row => row.faultSource === 'Typed above');
  const guessed = done.filter(row => row.spacing.quality === 'assumed');
  const notes = [
    typed.length ? `${typed.length} of ${done.length} cables use the fault current typed above, because Short Circuit has no result at their bus: ${typed.slice(0, 5).map(row => row.tag).join(', ')}${typed.length > 5 ? ` and ${typed.length - 5} more` : ''}.` : '',
    guessed.length ? `${guessed.length} ${guessed.length === 1 ? 'cable has' : 'cables have'} no diameter, so 50 mm between centers was assumed: ${guessed.slice(0, 5).map(row => row.tag).join(', ')}${guessed.length > 5 ? ` and ${guessed.length - 5} more` : ''}.` : '',
    leftOut ? `${leftOut} control and signal ${leftOut === 1 ? 'cable is' : 'cables are'} not in the list.` : '',
  ];
  const coverage = { done: done.length, total: rows.length, unit: 'cables', missed };
  const next = missed.length || typed.length ? [{ label: 'Run Short Circuit', href: 'shortCircuit.html' }] : [];
  const [worst] = done;
  if (!worst) return { status: 'na', headline: 'No cable could be checked.', coverage, notes, next };
  const need = worst.result.requiredStrength_kN;
  const worstItem = { item: worst.tag, text: `${n(need, 2)} kN at ${n(Number(worst.faultKA), 2)} kA`, href: 'cableschedule.html' };
  if (!rating_kN) {
    return {
      status: 'info', headline: `The strongest cleat, for ${worst.tag}, must be rated for at least ${n(need, 2)} kN.`, worst: worstItem, coverage, notes, next,
      measures: [{ label: 'Strength needed', value: need, unit: 'kN', digits: 2, item: worst.tag }],
      meaning: 'No cleat rating is entered, so nothing was checked. A cleat of this rating holds every cable that was worked out.',
    };
  }
  const weak = done.filter(row => Number(row.used) > 1);
  // An assumed current or diameter is no pass.
  const open = !weak.length && (typed.length || guessed.length);
  return {
    status: weak.length ? 'fail' : open ? 'warn' : 'pass', ...(open ? { label: 'Check the assumed values' } : {}),
    headline: weak.length ? `The ${n(rating_kN, 2)} kN cleat is too weak for ${weak.length} of ${done.length} cables.` : `The ${n(rating_kN, 2)} kN cleat holds every cable that was worked out.`,
    measures: [{ label: 'Strength needed', value: need, unit: 'kN', digits: 2, item: worst.tag, max: rating_kN, limitName: 'cleat rating' }],
    worst: worstItem, coverage, notes, next, meaning: weak.length ? 'Put the cleats of these cables closer together, or choose a stronger cleat for them.' : 'The rating covers the peak of the first half cycle with the safety factor.',
  };
}

/** The spacing of a cable from its outside diameter: its own, a listed size, or an assumption. @param {number | null} ownIn @param {number | null} listedMm */
export function spacingFromDiameter(ownIn, listedMm) {
  if (ownIn) return { mm: ownIn * MM_PER_IN, source: 'Cable Schedule', quality: 'schedule' };
  if (listedMm) return { mm: listedMm, source: 'Typical for its size', quality: 'lookup' };
  return { mm: 50, source: 'Assumed 50 mm', quality: 'assumed' };
}
