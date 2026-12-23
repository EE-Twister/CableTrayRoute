/** Puts the answer of a saved or just finished study in the page. */
import { describeStudyAnswer } from '../../analysis/studyAnswers.mjs';
import { describeStudyChanges } from '../../analysis/studyChanges.mjs';
import '../../analysis/answers/quality.mjs';
import { getStudyAssessment } from '../../dataStore.mjs';
import { renderAnswer } from '../components/answerStrip.mjs';

/**
 * @param {HTMLElement} host
 * @param {string} studyKey
 * @param {any} result
 * @param {{ restored?: boolean, onAction?: (action: string) => void, [more: string]: any }} [options]
 *   `restored` for a result that was saved earlier: it is held against the project as it is now. The rest goes to the study's function.
 */
export function showStudyAnswer(host, studyKey, result, { restored = false, onAction, ...context } = {}) {
  const assessment = restored ? getStudyAssessment(studyKey) : null;
  const words = assessment && assessment.freshness !== 'current' ? describeStudyChanges(assessment, { limit: 2 }) : null;
  renderAnswer(host, describeStudyAnswer(studyKey, result, { ...context, assessment, changes: words ? [...words.first, words.moreText].filter(Boolean).join(' ') : '' }), { onAction });
}

/** Moves to a field, for a next step that is on the same page. */
export function goToField(id) {
  const field = document.getElementById(id);
  for (let section = field?.closest('details'); section; section = section.parentElement?.closest('details')) section.open = true;
  field?.scrollIntoView?.({ block: 'center' });
  field?.focus();
}
