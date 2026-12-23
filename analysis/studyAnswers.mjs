// @ts-check
/**
 * One sentence for each study, wherever it is shown. A study's saved result goes in, and its answer
 * (answerModel.mjs) comes out: on the study's own page, on the Dashboard and in the reports.
 *
 * The functions live in one file per group of pages under analysis/answers/, and each file registers its own. A study page
 * imports only the file of its group. A page that shows every study imports analysis/answers/all.mjs.
 *
 *   import { describeStudyAnswer } from '../../analysis/studyAnswers.mjs';
 *   import '../../analysis/answers/sizing.mjs';
 *   const answer = describeStudyAnswer('voltageDropStudy', getStudies().voltageDropStudy, { assessment: getStudyAssessments().voltageDropStudy });
 */
import { buildAnswer, nothingChecked, outdatedAnswer } from './answerModel.mjs';

/**
 * @typedef {{
 *   assessment?: import('../types/project').StudyAssessment | null, components?: any[],
 *   changes?: string, savedAt?: string, [more: string]: any
 * }} AnswerContext
 * `assessment` is the study's entry of getStudyAssessments(). `changes` says in words what changed since the run.
 * `components` are the One-Line symbols, for studies that compare with a rating entered there.
 */
/** @typedef {(result: any, context: AnswerContext) => import('./answerModel.mjs').AnswerInput | null} DescribeStudy */

/** @type {Map<string, { describe: DescribeStudy, page: string }>} */
const registered = new Map();

/**
 * @param {Record<string, { describe: DescribeStudy, page?: string }>} answers by study key; `page` is where the study is run
 */
export function registerStudyAnswers(answers) {
  Object.entries(answers).forEach(([studyKey, { describe, page = '' }]) => registered.set(studyKey, { describe, page }));
}

export const answeredStudyKeys = () => [...registered.keys()];

/** @param {any} result */
const hasContent = result => result !== null && result !== undefined && (typeof result !== 'object'
  || (Array.isArray(result) ? result.length > 0 : Object.keys(result).some(key => key === '_result' || !key.startsWith('_'))));

/** @param {any} result */
const dateOf = result => result?.generatedAt || result?.updatedAt || result?.runAt || result?.runMetadata?.runAt || result?._meta?.updatedAt || result?.timestamp || '';

/**
 * The answer of a saved study, or null when no function is registered for it.
 * @param {string} studyKey
 * @param {any} result the saved result, as getStudies() gives it
 * @param {AnswerContext} [context]
 */
export function describeStudyAnswer(studyKey, result, context = {}) {
  const study = registered.get(studyKey);
  if (!study) return null;
  const run = study.page ? [{ label: 'Run the study', href: study.page }] : [];
  if (!hasContent(result)) return nothingChecked('Not run yet.', run);
  const described = study.describe(result, context);
  if (!described) return nothingChecked('This result has nothing that can be shown here. Check the inputs and run the study again.', run);
  const answer = buildAnswer(described);
  const freshness = context.assessment?.freshness;
  if (!context.assessment || freshness === 'current') return answer;
  return outdatedAnswer(answer, {
    // The word at the top of the page: a result without a record of its run may well be right.
    ...(freshness === 'stale' ? {} : { label: 'Not confirmed' }),
    savedAt: context.savedAt || dateOf(result),
    reason: context.changes || (freshness === 'stale' ? 'Something this study uses changed after this run.' : 'This result doesn’t record the inputs it was run with, so it may not match the project.'),
  });
}
