/**
 * The checks of an equipment evaluation as rows, for the page, its answer and its export. It reads nothing itself:
 * equipmentEvaluation.mjs makes the entries.
 */

/** @typedef {{ id: string, label: string, type: string, subtype: string|null, checks: Record<string, any>, status: string, faultKA: number|null, clearingTimeS: number|null }} EvalEntry */

export const EVAL_STATUS = {
  PASS:       'pass',
  FAIL:       'fail',
  INCOMPLETE: 'incomplete',
};

/** What each check compares, for people. */
export const CHECK_NAMES = Object.freeze({ aic: 'Interrupting', withstand: 'Withstand', peak: 'Peak (close and latch)', momentary: 'Momentary (asymmetrical)', sccr: 'SCCR', thermal: 'Cable heating' });

/**
 * One row per check with the duty, the rating it is held against and the share of the rating that is used, the failed
 * ones first, then the passed ones with the least to spare, then those that could not be made.
 * @param {EvalEntry[]} evaluations
 * @returns {Array<{ entry: EvalEntry, check: string, result: any, status: string, duty: number|null, rating: number|null, unit: string, share: number|null, reason: string }>}
 */
export function evaluationChecks(evaluations) {
  const order = [EVAL_STATUS.FAIL, EVAL_STATUS.PASS, EVAL_STATUS.INCOMPLETE];
  const pair = {
    aic: result => [result.dutyKA ?? result.faultKA, result.ratingKA], withstand: result => [result.faultKA, result.adjustedRatingKA],
    peak: result => [result.faultKA, result.ratingKA], momentary: result => [result.faultKA, result.ratingKA],
    sccr: result => [result.faultKA, result.sccrKA], thermal: result => [result.minMm2, result.actualMm2],
  };
  return (evaluations ?? []).flatMap(entry => Object.entries(entry.checks).filter(([, result]) => result).map(([check, result]) => {
    const [duty, rating] = (pair[check] ?? (() => [null, null]))(result).map(value => value ?? null);
    return { entry, check, result, status: result.status, duty, rating, unit: check === 'thermal' ? 'mm²' : 'kA', share: duty !== null && rating > 0 ? duty / rating : null, reason: checkNotes(check, result) };
  })).sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) || (b.share ?? -1) - (a.share ?? -1));
}

/** Why a check failed or could not be made, in a sentence or two. @param {string} checkName @param {any} result @returns {string} */
export function checkNotes(checkName, result) {
  return [_checkReason(checkName, result), result.note].filter(Boolean).join(' ');
}

function _checkReason(checkName, result) {
  if (result.status === EVAL_STATUS.INCOMPLETE) {
    if (checkName === 'aic' && result.ratingKA == null)      return 'Interrupting rating not entered.';
    if (checkName === 'aic' && result.faultKA == null)       return 'Short-circuit study not run.';
    if (result.voltageGap)                                   return '';
    // The note says why: the X/R or the voltage is outside what the rating covers.
    if (checkName === 'aic')                                 return '';
    if (checkName === 'peak' && result.ratingKA == null)     return 'Peak rating not entered.';
    if (checkName === 'peak' || checkName === 'momentary')   return result.xrUnknown ? '' : 'Short-circuit study not run.';
    if (result.durationMissing)                              return 'Withstand duration (cycles) not entered.';
    if (checkName === 'withstand' && result.ratingKA == null) return 'Withstand rating not entered.';
    if (checkName === 'sccr' && result.sccrKA == null)       return 'SCCR not specified.';
    if (checkName === 'thermal' && result.actualMm2 == null)  return 'Conductor size not specified.';
    if (checkName === 'thermal' && result.faultKA == null)    return 'No short-circuit data for cable route.';
    if ((checkName === 'withstand' || checkName === 'thermal') && result.clearingTimeS == null && result.faultKA != null) return 'No clearing time.';
    return 'Missing data.';
  }
  if (result.status === EVAL_STATUS.FAIL) {
    if (checkName === 'aic')
      return result.xrFactor > 1
        ? `Fault ${result.faultKA} kA counts as ${result.dutyKA} kA at this X/R and exceeds device rating ${result.ratingKA} kA.`
        : `Fault ${result.faultKA} kA exceeds device rating ${result.ratingKA} kA.`;
    if (checkName === 'withstand')
      return `Fault ${result.faultKA} kA exceeds adjusted withstand ${result.adjustedRatingKA} kA.`;
    if (checkName === 'peak')
      return `Fault peak ${result.faultKA} kA exceeds peak rating ${result.ratingKA} kA.`;
    if (checkName === 'momentary')
      return `Fault ${result.faultKA} kA rms asymmetrical exceeds momentary rating ${result.ratingKA} kA.`;
    if (checkName === 'sccr')
      return `Fault ${result.faultKA} kA exceeds SCCR ${result.sccrKA} kA.`;
    if (checkName === 'thermal')
      return `Conductor ${result.actualMm2} mm² < required ${result.minMm2} mm² for I²t duty.`;
  }
  return '';
}
