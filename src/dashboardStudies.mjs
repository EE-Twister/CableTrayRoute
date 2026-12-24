// @ts-check
/**
 * What the Dashboard says about each study and its cases (src/studyCases.mjs).
 */
import { CASE_STATES, describeCaseState } from '../analysis/studyCaseView.mjs';
import { OTHER_STUDIES, countDashboardStudies, pageCases } from './dashboardStudyStates.mjs';
import { getAssessedStudyCases } from './studyCaseStore.mjs';
import { CASE_SETS } from './studyCases.mjs';
import { answeredStudyKeys, describeStudyAnswer } from '../analysis/answers/all.mjs';
import { answerInWords, symbolsOf } from '../analysis/answeredCases.mjs';
import { hasStudyResult } from '../analysis/studyCaseView.mjs';
import { answerWithLoad } from '../analysis/studyCoverage.mjs';
import { getLoads, getOneLine, getStudies, getStudyAssessments } from '../dataStore.mjs';

export { countDashboardStudies };

/** @typedef {import('../analysis/studyCaseView.mjs').CaseState} CaseState */
/** @typedef {{href: string, label: string, state: CaseState, cases: {name: string, active: boolean, state: CaseState}[], summary: string, answers: StudyAnswerLine[]}} DashboardStudy */
/** @typedef {{studyKey: string, status: string, label: string, text: string, outdated: boolean}} StudyAnswerLine */

/** "GEN-1 shown. 3 cases: 1 current, 1 out of date, 1 not run." @param {DashboardStudy['cases']} cases */
export function summarizeCases(cases) {
  const named = cases.length > 1 || (cases[0] && cases[0].name !== 'Case 1');
  if (!named) return '';
  const active = cases.find(entry => entry.active);
  if (cases.length === 1) return `Case: ${active?.name}`;
  const counts = Object.values(CASE_STATES)
    .map(state => ({ state, count: cases.filter(entry => entry.state.key === state.key).length }))
    .filter(entry => entry.count)
    .sort((a, b) => Number(b.state.key === 'current') - Number(a.state.key === 'current') || Number(a.state.key === 'none') - Number(b.state.key === 'none'));
  return `${active?.name} is the active case. ${cases.length} cases: ${counts.map(({ state, count }) => `${count} ${state.text.toLowerCase()}`).join(', ')}.`;
}

/**
 * What the active case of these studies answered, in the words of the study's own page. An out-of-date answer keeps
 * its words and loses its verdict.
 * @param {readonly string[]} studyKeys
 * @returns {StudyAnswerLine[]}
 */
function activeAnswers(studyKeys) {
  const registered = new Set(answeredStudyKeys());
  const components = symbolsOf(getOneLine());
  return studyKeys.filter(studyKey => registered.has(studyKey)).flatMap(studyKey => {
    const entry = getAssessedStudyCases(studyKey).find(item => item.active);
    if (!entry || !hasStudyResult(entry.result)) return [];
    const answer = answerWithLoad(studyKey, describeStudyAnswer(studyKey, entry.result, { assessment: entry.assessment, components }), entry.result, { loads: getLoads(), components });
    return answer ? [{ studyKey, status: answer.status, label: answer.label, text: `${answer.outdated ? 'The last run said: ' : ''}${answerInWords(answer)}`, outdated: Boolean(answer.outdated) }] : [];
  });
}

/**
 * Every study page in the order of the menu, as the Dashboard lists it.
 * @param {{key: string, href: string, label: string, result: any, assessment: any}[]} [others] Studies without cases of their own.
 * @returns {DashboardStudy[]}
 */
export function listDashboardStudies(others = []) {
  return [
    ...others.filter(({ href }) => !CASE_SETS.some(set => set.href === href)).map(({ href, label, result, assessment }) => ({
      href, label, state: describeCaseState(result, assessment), cases: [], summary: '', answers: []
    })),
    ...CASE_SETS.map(set => {
      const cases = pageCases(set);
      return { href: set.href, label: set.label, state: (cases.find(entry => entry.active) || cases[0]).state, cases, summary: summarizeCases(cases), answers: activeAnswers(set.studyKeys) };
    })
  ];
}

/** The studies of the open project, for the Dashboard and Home alike. */
export function readDashboardStudies() {
  const studies = getStudies();
  const assessments = getStudyAssessments();
  return listDashboardStudies(OTHER_STUDIES.map(study => ({ ...study, result: studies[study.key], assessment: assessments[study.key] })));
}
