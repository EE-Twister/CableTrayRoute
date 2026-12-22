// @ts-check
/**
 * What the Dashboard says about each study and its cases (src/studyCases.mjs).
 */
import { CASE_STATES, describeCaseState, worstCaseState } from '../analysis/studyCaseView.mjs';
import { getAssessedStudyCases } from './studyCaseStore.mjs';
import { CASE_SETS } from './studyCases.mjs';

/** @typedef {import('../analysis/studyCaseView.mjs').CaseState} CaseState */
/** @typedef {{href: string, label: string, state: CaseState, cases: {name: string, active: boolean, state: CaseState}[], summary: string}} DashboardStudy */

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

/** The cases of one page, each with the state of all the studies it saves. */
function pageCases(set) {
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

/**
 * Every study page in the order of the menu, as the Dashboard lists it.
 * @param {{key: string, href: string, label: string, result: any, assessment: any}[]} [others] Studies without cases of their own.
 * @returns {DashboardStudy[]}
 */
export function listDashboardStudies(others = []) {
  return [
    ...others.filter(({ href }) => !CASE_SETS.some(set => set.href === href)).map(({ href, label, result, assessment }) => ({
      href, label, state: describeCaseState(result, assessment), cases: [], summary: ''
    })),
    ...CASE_SETS.map(set => {
      const cases = pageCases(set);
      return { href: set.href, label: set.label, state: (cases.find(entry => entry.active) || cases[0]).state, cases, summary: summarizeCases(cases) };
    })
  ];
}

/** @param {DashboardStudy[]} studies */
export function countDashboardStudies(studies) {
  const run = studies.filter(study => study.state.key !== 'none' || study.cases.some(entry => entry.state.key !== 'none'));
  const needsRun = study => [study.state, ...study.cases.map(entry => entry.state)].some(state => !['none', 'current'].includes(state.key));
  return { total: studies.length, run: run.length, needAttention: run.filter(needsRun).length };
}

