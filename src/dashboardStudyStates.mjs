// @ts-check
/**
 * Which studies have a result and which of those are current: what the project steps need on every page.
 * dashboardStudies.mjs adds what each study answered.
 */
import { describeCaseState, worstCaseState } from '../analysis/studyCaseView.mjs';
import { getAssessedStudyCases } from './studyCaseStore.mjs';
import { CASE_SETS } from './studyCases.mjs';
import { pageLabel } from './components/navRoutes.js';
import { getStudies, getStudyAssessments } from '../dataStore.mjs';

/** @typedef {import('../analysis/studyCaseView.mjs').CaseState} CaseState */
/** @typedef {{ label: string, state: CaseState, cases: { state: CaseState }[] }} StudyState */

/** The cases of one page, each with the state of all the studies it saves. */
export function pageCases(set) {
  const byStudy = set.studyKeys.map(studyKey => getAssessedStudyCases(studyKey));
  return byStudy[0].map((entry, index) => ({
    name: entry.name,
    active: entry.active,
    state: worstCaseState(byStudy.map(cases => {
      const same = cases[index];
      return describeCaseState(same?.result, same?.assessment, same?.inputsChanged && !same.active);
    }))
  }));
}

// Studies without cases of their own.
export const OTHER_STUDIES = [
  { key: 'demandSchedule', href: 'demandschedule.html' },
  { key: 'trustCenter', href: 'trustcenter.html' },
].filter(({ href }) => !CASE_SETS.some(set => set.href === href)).map(study => ({ ...study, label: pageLabel(study.href) }));

/** The state of every study of the open project, in the order of the Dashboard. @returns {StudyState[]} */
export function readStudyStates() {
  const studies = getStudies();
  const assessments = getStudyAssessments();
  return [
    ...OTHER_STUDIES.map(({ key, label }) => ({ label, state: describeCaseState(studies[key], assessments[key]), cases: [] })),
    ...CASE_SETS.map(set => {
      const cases = pageCases(set);
      return { label: set.label, state: (cases.find(entry => entry.active) || cases[0]).state, cases };
    }),
  ];
}

/** @param {StudyState[]} studies */
export function countDashboardStudies(studies) {
  const run = studies.filter(study => study.state.key !== 'none' || study.cases.some(entry => entry.state.key !== 'none'));
  const needsRun = study => [study.state, ...study.cases.map(entry => entry.state)].some(state => !['none', 'current'].includes(state.key));
  const names = run.filter(needsRun).map(study => study.label);
  return { total: studies.length, run: run.length, needAttention: names.length, names };
}

