// @ts-check
/** What the equipment evaluation says: which ratings are too low, which come close, and how many checks still need a value. */
import { CHECK_NAMES, evaluationChecks, EVAL_STATUS } from '../equipmentChecks.mjs';
import { countOf, withUnit } from '../answerModel.mjs';

/** What is missing, and the page where it is entered. */
function gapOf({ check, result }) {
  if (result.faultKA === null || result.faultKA === undefined) return 'fault';
  if ((check === 'withstand' || check === 'thermal') && (result.clearingTimeS === null || result.clearingTimeS === undefined)) return 'time';
  return 'rating';
}
const STEPS = {
  fault: { label: 'Run Short Circuit', href: 'shortCircuit.html' }, time: { label: 'Run Arc Flash for the clearing times', href: 'arcFlash.html' }, rating: { label: 'Enter the ratings on the One-Line', href: 'oneline.html' },
};

/**
 * @param {any} evaluations from evaluateEquipment() or evaluateOneItem()
 * @param {{ outdatedStudies?: string[], single?: boolean, [more: string]: any }} [context] `outdatedStudies` are the names of saved studies that were not used because they don't fit the project any more
 * @returns {import('../answerModel.mjs').AnswerInput | null}
 */
export function describeEquipmentEvaluation(evaluations, { outdatedStudies = [], single = false } = {}) {
  if (!Array.isArray(evaluations)) return null;
  if (!evaluations.length) {
    return { status: 'na', headline: 'There is no equipment on the One-Line to check.', next: [{ label: 'Draw the equipment', href: 'oneline.html' }, { label: 'Check one item by itself', action: 'one-fault' }] };
  }
  const checks = evaluationChecks(evaluations);
  const failed = checks.filter(check => check.status === EVAL_STATUS.FAIL);
  const open = checks.filter(check => check.status === EVAL_STATUS.INCOMPLETE);
  const done = checks.length - open.length;
  const name = check => `${check.entry.label}, ${CHECK_NAMES[/** @type {keyof typeof CHECK_NAMES} */ (check.check)].toLowerCase()}`;
  const against = check => (check.check === 'thermal' ? `the conductor has ${withUnit(check.rating, 'mm²')} and needs ${withUnit(check.duty, 'mm²')}` : `${withUnit(check.duty, 'kA', 1)} on a rating of ${withUnit(check.rating, 'kA')}`);
  const nearest = checks.find(check => check.status === EVAL_STATUS.PASS && check.share !== null);
  const gaps = open.map(gapOf);
  const worst = failed[0] ?? nearest;
  const verdict = failed.length ? (single ? 'The rating is too low.' : `${failed.length} of ${countOf(done, 'checks')} ${failed.length === 1 ? 'fails' : 'fail'}.`)
    : done ? (single ? 'The rating is high enough.' : done === 1 ? 'The only check that could be made passes.' : `All ${done} checks that could be made pass.`)
      : single ? `Not decided yet. ${open[0].reason.split('. ')[0].replace(/\.$/, '')}.`
      : outdatedStudies.length ? `Nothing could be checked, because ${outdatedStudies.join(' and ')} ${outdatedStudies.length === 1 ? 'needs' : 'need'} a new run.` : 'Nothing could be checked yet.';
  const lead = single ? '' : failed.length ? 'Worst is ' : 'Least to spare has ';
  const headline = [verdict, worst ? `${lead}${lead ? `${name(worst)}: ${against(worst)}` : against(worst).replace(/^t/, 'T')}.` : ''].join(' ').trim();
  return {
    status: failed.length ? 'fail' : done ? undefined : 'na', label: failed.length ? 'Rating too low' : undefined, headline,
    measures: checks.filter(check => check.share !== null && check.status !== EVAL_STATUS.INCOMPLETE).slice(0, single ? 2 : 3).map(check => ({
      label: check.check === 'thermal' ? 'Conductor area needed' : { aic: 'Current to interrupt', peak: 'Fault peak to close on', momentary: 'First-cycle current to withstand' }[check.check] ?? 'Fault current to withstand', item: single ? '' : check.entry.label, value: check.duty, unit: check.unit, digits: 1, max: check.rating, limitName: check.check === 'thermal' ? 'has' : 'rated',
      ...(check.status === EVAL_STATUS.FAIL ? { status: /** @type {'fail'} */ ('fail') } : {}),
    })),
    coverage: {
      done, total: checks.length, unit: 'checks', text: done === checks.length ? (done === 1 ? 'The only check was made.' : `All ${done} checks were made.`) : `Checks made: ${done} of ${checks.length}. ${open.length === 1 ? 'One more needs' : `${open.length} more need`} a rating or a study result.`,
      missed: open.slice(0, 12).map(check => ({ label: single ? CHECK_NAMES[/** @type {keyof typeof CHECK_NAMES} */ (check.check)] : name(check), reason: check.reason.split('. ')[0].replace(/\.$/, '') })),
    },
    meaning: failed.length ? 'Equipment above its rating can burst when it clears a fault. Replace it, or lower the fault current with a current-limiting device or more impedance.' : open.length && done ? 'What could not be checked is not a pass.' : '',
    next: single ? [] : /** @type {Array<keyof typeof STEPS>} */ (['fault', 'time', 'rating']).filter(gap => gaps.includes(gap)).map(gap => STEPS[gap]),
    notes: outdatedStudies.length && done ? [`Not used, because the project changed after the run: ${outdatedStudies.join(' and ')}. Run it again.`] : [],
  };
}
