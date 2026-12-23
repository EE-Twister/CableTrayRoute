/**
 * The answer of a study on its own page: right after a run as a verdict, and for a saved result that no longer
 * matches the project as the last answer, greyed, with what changed.
 */
import { describeStudyAnswer } from '../../analysis/studyAnswers.mjs';
import { describeStudyChanges } from '../../analysis/studyChanges.mjs';
import '../../analysis/answers/sizing.mjs';
import { getStudyAssessment } from '../../dataStore.mjs';
import { renderAnswer } from '../components/answerStrip.mjs';

/**
 * @param {HTMLElement | null} host @param {string} studyKey @param {any} result
 * @param {{ saved?: boolean, onAction?: (action: string) => void, [more: string]: any }} [options] `saved` for a result
 *   that was stored earlier; everything else goes to the study's describe function
 */
export function showStudyAnswer(host, studyKey, result, { saved = false, onAction, ...context } = {}) {
  const assessment = saved ? getStudyAssessment(studyKey) : null;
  const changes = assessment && assessment.freshness !== 'current' ? describeStudyChanges(assessment, { limit: 2 }) : null;
  const words = changes ? [...changes.first, changes.moreText].filter(Boolean).join(' ') : '';
  renderAnswer(host, describeStudyAnswer(studyKey, result, { ...context, assessment, changes: words }), { onAction });
}
