import { hasNamedProjectContext, saveStudyResult } from '../dataStore.mjs';
import { isWorkingCopyOutOfDate } from '../projectStorage.js';
import { isQuickCalculationOn } from './quickCalculation.mjs';
import { CASE_CHANGED_MESSAGE } from './studyCases.mjs';

/** Sent on `document` after each save by saveShownStudy. Its detail holds `studyKey` and `problem`, which is '' when saved. */
export const STUDY_SAVED_EVENT = 'ctr:study-saved';

/** Where a result a page has just saved really is, for the page to say. */
export function describeWhereSaved() {
  if (!hasNamedProjectContext()) return 'Not saved to a project.';
  return isQuickCalculationOn() ? 'Quick calculation. Not saved to this project.' : 'Saved to this project.';
}

function describeSaveProblem(error) {
  if (isWorkingCopyOutOfDate()) return 'Another tab opened a different project. Reload this tab, then run it again.';
  if (error?.message === CASE_CHANGED_MESSAGE) return 'Another tab switched this study to a different case. Reload this page, then run it again.';
  if (/different project|completed in scenario/.test(String(error?.message))) {
    return 'The project or scenario changed while it ran. Run it again.';
  }
  return 'This browser could not store the result. It may be out of space.';
}

/**
 * Save a result the page has already drawn. When it cannot be stored it stays
 * on the page, and the line beside it says why (src/components/unsavedResultLine.js).
 * Call this last: the page's button and result must not depend on it.
 * @param {string} studyKey
 * @param {any} result
 * @param {object} context From captureStudyRunContext, taken before the run.
 * @returns {boolean} Whether it was saved, or kept for the page while no project is open.
 */
export function saveShownStudy(studyKey, result, context) {
  let problem = '';
  try {
    // The store answers null when it keeps a usable saved result over a run that has none.
    if (saveStudyResult(studyKey, result, context) === null) {
      problem = hasNamedProjectContext()
        ? 'This run has no usable result, so the last one was kept.'
        : 'This run has no usable result.';
    }
  } catch (error) {
    console.error(`Study ${studyKey} was not saved`, error);
    problem = describeSaveProblem(error);
  }
  document.dispatchEvent(new CustomEvent(STUDY_SAVED_EVENT, { detail: { studyKey, problem } }));
  return !problem;
}
