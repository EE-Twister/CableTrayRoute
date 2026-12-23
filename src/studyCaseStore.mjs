// @ts-check
/**
 * What pages use to read and change a study's cases (src/studyCases.mjs) in the
 * open project. Every change is stored whole or not at all, and a page that
 * shows the study opens again afterwards, because the form and the result on
 * it belong to the case.
 */
import {
  assessStudyCase, getItem, getStudies, getStudyApprovals, getStudyCases, getStudyProvenance, setStudyCases, writeStudyCaseState
} from '../dataStore.mjs';
import {
  captureProjectTransactionSnapshot, isWorkingCopyOutOfDate, restoreProjectTransactionSnapshot, whenProjectStorageSettled
} from '../projectStorage.js';
import {
  CASE_SETS, addCase, deleteCase, editCase, hasCaseRecord, hasNamedCases, listStudyCases, readCaseSet, setActiveInputs, studyName, switchCase, writeCaseSet
} from './studyCases.mjs';
import { hasStudyResult } from '../analysis/studyCaseView.mjs';
import { isQuickCalculationOn } from './quickCalculation.mjs';

/** @typedef {import('./studyCases.mjs').CaseSetDefinition} CaseSetDefinition */
/** @typedef {import('./studyCases.mjs').CaseInputs} CaseInputs */

const live = definition => ({
  studies: getStudies() || {},
  provenance: getStudyProvenance() || {},
  approvals: getStudyApprovals() || {},
  settings: Object.fromEntries(definition.settings.map(key => [key, getItem(key, null)]))
});

/** @param {CaseSetDefinition} definition */
export const getCaseSet = definition => readCaseSet(getStudyCases(), definition.id);

/** @param {CaseSetDefinition} definition Whether what is typed goes into the project with a result, and not only the result. */
export const keepsInputs = definition => definition.keepsFields || hasCaseRecord(getStudyCases(), definition.id);

/**
 * A study's cases with their results, the active one first. A study without
 * named cases has one, "Case 1".
 * @param {string} studyKey
 */
export const getStudyCaseList = studyKey => listStudyCases(getStudyCases(), studyKey, {
  studies: getStudies() || {}, provenance: getStudyProvenance() || {}, approvals: getStudyApprovals() || {}
});

/** The same, each with `assessment`: whether its result still matches the project. */
export const getAssessedStudyCases = studyKey => getStudyCaseList(studyKey)
  .map(entry => ({ ...entry, assessment: assessStudyCase(studyKey, entry.result, entry.provenance) }));

/** The studies of the open project that have cases by name. @returns {string[]} */
export function listStudiesWithCases() {
  const store = getStudyCases();
  return CASE_SETS.flatMap(set => set.studyKeys).filter(studyKey => hasNamedCases(store, studyKey));
}

/**
 * Every study with a saved result in one of its cases, for the report, the submittal and the Dashboard.
 * @returns {{studyKey: string, label: string, href: string, cases: any[]}[]}
 */
export function getStudiesForReport() {
  return CASE_SETS.flatMap(set => set.studyKeys.map(studyKey => ({ studyKey, label: studyName(studyKey), href: set.href, cases: getStudyCaseList(studyKey) })))
    .filter(({ cases }) => cases.some(entry => hasStudyResult(entry.result)))
    .map(study => ({ ...study, cases: getAssessedStudyCases(study.studyKey) }));
}

export class CaseStoreError extends Error {}

const NOT_STORED = 'This browser could not store the change, so nothing was changed. It may be out of space. Export the project, then delete projects or cases you no longer need.';
const OTHER_PROJECT = 'Another tab opened a different project. Reload this page first.';
const QUICK = 'Quick calculation is on, so a change to the cases would be lost. Save this calculation to the project or turn it off first.';

/** The page opens again after a change, and a quick calculation is gone then. */
function assertCasesCanChange() {
  if (isWorkingCopyOutOfDate()) throw new CaseStoreError(OTHER_PROJECT);
  if (isQuickCalculationOn()) throw new CaseStoreError(QUICK);
}

/** Apply a change made on this set's cases and on what the active case shows. */
async function store(definition, change) {
  assertCasesCanChange();
  const before = getStudyCases();
  const result = change(readCaseSet(before, definition.id), live(definition));
  const transaction = captureProjectTransactionSnapshot();
  if (!writeStudyCaseState({ studyCases: writeCaseSet(before, definition.id, result.set), ...result.live })) throw new CaseStoreError(NOT_STORED);
  // The page is about to open again: wait until the browser has really kept it.
  if (!(await whenProjectStorageSettled())) {
    restoreProjectTransactionSnapshot(transaction);
    throw new CaseStoreError(NOT_STORED);
  }
  return result.set;
}

/**
 * Add a case and make it the active one.
 * @param {CaseSetDefinition} definition
 * @param {{name: string, note?: string, copy?: boolean, inputs?: CaseInputs|null}} options `inputs`: what is typed on the page now.
 */
export const createCase = (definition, options) => store(definition, (set, state) => addCase(set, state, definition, options));

/** @param {CaseSetDefinition} definition @param {string} caseId @param {CaseInputs|null} [inputs] */
export const activateCase = (definition, caseId, inputs = null) => store(definition, (set, state) => switchCase(set, state, definition, caseId, inputs));

/** @param {CaseSetDefinition} definition @param {string} caseId */
export const removeCase = (definition, caseId) => store(definition, (set, state) => deleteCase(set, state, definition, caseId));

/** Rename a case or change its note. The page need not open again. */
export function describeCase(definition, caseId, { name, note = '' }) {
  assertCasesCanChange();
  const before = getStudyCases();
  const set = editCase(readCaseSet(before, definition.id), caseId, { name, note });
  if (!writeStudyCaseState({ studyCases: writeCaseSet(before, definition.id, set) })) throw new CaseStoreError(NOT_STORED);
  return set;
}

/**
 * Keep the fields a result was worked out from with the active case, so a page
 * that can't read them back from the result shows them again. Not a step to undo.
 * @param {CaseSetDefinition} definition
 * @param {CaseInputs} inputs
 */
export function keepActiveInputs(definition, inputs) {
  if (!keepsInputs(definition)) return;
  const before = getStudyCases();
  setStudyCases(writeCaseSet(before, definition.id, setActiveInputs(readCaseSet(before, definition.id), inputs)), { captureUndo: false });
}
