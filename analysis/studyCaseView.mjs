// @ts-check
/**
 * What is said about the cases of a study, in one place for the study page, the
 * Dashboard and the report: whether a case is current, and what differs between
 * two cases.
 */
import { formatKeyResult, getStudyKeyResults } from './studyKeyResults.mjs';

import { describeStudyChanges } from './studyChanges.mjs';
import { reviewProblem } from './studyReview.mjs';

/** @typedef {{key: 'none'|'unevaluated'|'changed'|'stale'|'incomplete'|'unknown'|'current', text: string, icon: string, detail: string, why?: string}} CaseState `why` names what changed since the run */

/** @type {Record<string, CaseState>} worst last, except for `none` and `unevaluated` */
export const CASE_STATES = Object.freeze({
  none: { key: 'none', text: 'Not run', icon: '•', detail: 'This case has no result yet.' },
  unevaluated: { key: 'unevaluated', text: 'Not evaluated', icon: '⚠', detail: 'The study was run, but it had nothing it could work out from these inputs.' },
  current: { key: 'current', text: 'Current', icon: '✓', detail: 'The result matches the inputs and the project.' },
  unknown: { key: 'unknown', text: 'Not confirmed', icon: '?', detail: 'The app cannot tell whether this result still matches the project. Run it again.' },
  incomplete: { key: 'incomplete', text: 'Not complete', icon: '⚠', detail: 'The saved result is not complete.' },
  stale: { key: 'stale', text: 'Out of date', icon: '⚠', detail: 'The project or a study it uses changed. Run it again.' },
  changed: { key: 'changed', text: 'Inputs changed', icon: '⚠', detail: 'Inputs were changed after this result. Run it again.' }
});
const ORDER = ['current', 'unknown', 'incomplete', 'stale', 'changed'];

export function hasStudyResult(result) {
  if (result === null || result === undefined || result === '') return false;
  if (typeof result !== 'object') return true;
  return Array.isArray(result) ? result.length > 0 : Object.keys(result).some(key => !key.startsWith('_') || key === '_result');
}

const validityOf = assessment => assessment?.validity?.state || assessment?.validity;

/**
 * @param {any} result
 * @param {any} assessment From getStudyAssessment or assessStudyCase.
 * @param {boolean} [inputsChanged]
 * @returns {CaseState}
 */
export function describeCaseState(result, assessment, inputsChanged = false) {
  if (!hasStudyResult(result)) return CASE_STATES.none;
  if (inputsChanged) return CASE_STATES.changed;
  if (assessment?.eligible === true) return CASE_STATES.current;
  if (assessment?.freshness === 'stale') {
    const changes = describeStudyChanges(assessment);
    const why = [...changes.first, changes.moreText].filter(Boolean).join(' ');
    return why ? { ...CASE_STATES.stale, why, detail: `${why} Run it again.` } : CASE_STATES.stale;
  }
  if (validityOf(assessment) === 'unevaluated') return CASE_STATES.unevaluated;
  if (assessment?.freshness === 'current' || validityOf(assessment) === 'partial') return CASE_STATES.incomplete;
  return CASE_STATES.unknown;
}

/** The state of a case that holds several studies: the one that needs attention most. @param {CaseState[]} states */
export function worstCaseState(states) {
  const saved = states.filter(state => state.key !== 'none');
  // A page that saves several studies can have one that does not apply, such as harmonics by bus without a bus.
  const evaluated = saved.filter(state => state.key !== 'unevaluated');
  const run = evaluated.length ? evaluated : saved;
  if (!run.length) return CASE_STATES.none;
  return run.reduce((worst, state) => (ORDER.indexOf(state.key) > ORDER.indexOf(worst.key) ? state : worst));
}

/** @returns {string} The number that tells this case apart, such as "Generator size 350 kW", or ''. */
export function headlineResult(studyKey, result) {
  const [first] = getStudyKeyResults(studyKey, result);
  return first ? `${first.label} ${formatKeyResult(first)}` : '';
}

/** The columns of the table of cases in the report and the submittal. */
export const STUDY_CASE_COLUMNS = Object.freeze([
  { key: 'study', label: 'Study' },
  { key: 'case', label: 'Case' },
  { key: 'shown', label: 'Active case' },
  { key: 'results', label: 'Main results' },
  { key: 'state', label: 'State' },
  { key: 'why', label: 'What to do' },
  { key: 'runAt', label: 'Run' },
  { key: 'review', label: 'Review' },
  { key: 'note', label: 'Note' }
]);

/**
 * One row for each case of each study, for the report: the active case first.
 * @param {{studyKey: string, label: string, cases: any[]}[]} studies `cases` from getAssessedStudyCases, or saved with a package.
 */
export function buildStudyCaseRows(studies) {
  return studies.flatMap(({ studyKey, label, cases }) => cases
    .filter(entry => hasStudyResult(entry.result))
    .map(entry => {
      const state = describeCaseState(entry.result, entry.assessment, entry.inputsChanged && !entry.active);
      const usable = state.key === 'current';
      return {
        studyKey,
        study: label,
        case: entry.name,
        shown: entry.active ? 'Yes' : '',
        // As in the other sections, a value that may no longer be true is not issued.
        results: usable
          ? getStudyKeyResults(studyKey, entry.result).map(item => `${item.label} ${formatKeyResult(item)}`).join('; ') || 'See the study section'
          : 'Withheld',
        state: state.text,
        why: usable ? '' : state.detail,
        runAt: entry.provenance?.capturedAt ? `${String(entry.provenance.capturedAt).slice(0, 16).replace('T', ' ')} UTC` : '',
        review: entry.approval?.status === 'flagged' ? `Flagged by ${entry.approval.reviewedBy || 'a reviewer'}` : entry.approval?.reviewedBy ? `Reviewed by ${entry.approval.reviewedBy}${reviewProblem(entry.approval, entry.provenance, entry.assessment) ? ', needs a new review' : ''}` : '',
        note: entry.note || ''
      };
    }));
}

/** @typedef {{key: string, value: string|boolean|number}} Field */
/** @typedef {{id: string, name: string, active: boolean, note: string, state: CaseState, runAt: string, fields: Field[]|null, results: import('./studyKeyResults.mjs').KeyResult[]}} ComparedCase */
/** @typedef {{label: string, cells: {text: string, share: number|null, warn: boolean}[]}} ComparisonRow */

/**
 * The side-by-side table of a study's cases.
 * @param {ComparedCase[]} cases
 * @param {(field: Field) => {label: string, text: string}} describeField How the page labels a field, and what a value of it reads as.
 * @returns {{results: ComparisonRow[], inputs: ComparisonRow[], sameInputs: number, withoutInputs: string[]}}
 */
export function compareStudyCases(cases, describeField) {
  const labels = [...new Set(cases.flatMap(entry => entry.results.map(item => item.label)))];
  const results = labels.map(label => {
    const found = cases.map(entry => entry.results.find(item => item.label === label) || null);
    const numbers = found.filter(item => typeof item?.value === 'number').map(item => Math.abs(Number(item?.value)));
    const largest = Math.max(0, ...numbers);
    return {
      label,
      cells: found.map(item => ({
        text: item ? formatKeyResult(item) : '',
        // A bar only means something beside another one.
        share: numbers.length > 1 && largest > 0 && typeof item?.value === 'number' ? Math.abs(item.value) / largest : null,
        warn: item?.warn === true
      }))
    };
  });
  const maps = cases.map(entry => (entry.fields ? new Map(entry.fields.map(field => [field.key, field])) : null));
  const known = maps.filter(map => map !== null);
  const keys = [...new Set(known.flatMap(map => [...map.keys()]))].filter(key => !key.startsWith('rows|'));
  const differs = key => new Set(known.map(map => JSON.stringify(map.get(key)?.value ?? null))).size > 1;
  const inputs = keys.filter(differs).map(key => {
    const cells = maps.map(map => {
      const field = map?.get(key);
      return field ? describeField(field) : null;
    });
    return {
      label: cells.find(Boolean)?.label || key,
      cells: cells.map(cell => ({ text: cell?.text || '', share: null, warn: false }))
    };
  });
  return {
    results,
    inputs,
    sameInputs: keys.length - inputs.length,
    withoutInputs: cases.filter(entry => !entry.fields).map(entry => entry.name)
  };
}
