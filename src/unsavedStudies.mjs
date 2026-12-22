// @ts-check
/**
 * Study results worked out while no project is open. They live in this page's
 * memory only: never in browser storage, exports, share links or autosave.
 * dataStore.mjs shows them in place of saved results until a project opens.
 *
 * The page's bundles share one copy, so the project manager can store what the
 * page's own bundle worked out.
 */

import { assessStudyValidity } from '../analysis/studyLifecycle.mjs';

/** Sent on `document` when the results waiting to be saved change. Its detail lists their study keys, newest last. */
export const UNSAVED_STUDIES_EVENT = 'ctr:study-unsaved';

/** @typedef {{studies: Object<string, any>, provenance: Object<string, any>}} StudySet */

const STATE_SYMBOL = Symbol.for('cabletrayroute.unsavedStudies');
const shared = /** @type {any} */ (globalThis);
/** @type {StudySet} */
const state = shared[STATE_SYMBOL] || { studies: {}, provenance: {} };
shared[STATE_SYMBOL] = state;

/** @template T @param {T} value @returns {T} The value as storage would give it back. */
export const asStored = value => (value === undefined ? value : JSON.parse(JSON.stringify(value)));

/**
 * The studies worth saving: a run that was refused for want of input is kept
 * for the page to read, but it is not a result.
 * @returns {string[]}
 */
export const listUnsavedStudyKeys = () => Object.keys(state.studies)
  .filter(studyKey => assessStudyValidity(state.studies[studyKey]) !== 'unevaluated');

export const hasUnsavedStudies = () => Object.keys(state.studies).length > 0;

/** @returns {StudySet} a copy of the results worth saving, to hold while a project opens. */
export function copyUnsavedStudies() {
  const pick = source => Object.fromEntries(listUnsavedStudyKeys().map(studyKey => [studyKey, source[studyKey]]));
  return asStored({ studies: pick(state.studies), provenance: pick(state.provenance) });
}

// Copies, since pages change what they read back. A result set to undefined was removed on this page.
const layOver = (stored, unsaved) => Object.fromEntries(Object.entries({ ...stored, ...unsaved })
  .filter(([, value]) => value !== undefined)
  .map(([studyKey, value]) => [studyKey, studyKey in unsaved ? asStored(value) : value]));

export const withUnsavedStudies = stored => layOver(stored, state.studies);
export const withUnsavedProvenance = stored => layOver(stored, state.provenance);

export function announceUnsavedStudies() {
  if (typeof document === 'undefined' || typeof document.dispatchEvent !== 'function' || typeof CustomEvent !== 'function') return;
  document.dispatchEvent(new CustomEvent(UNSAVED_STUDIES_EVENT, { detail: { studyKeys: listUnsavedStudyKeys() } }));
}

/** @param {StudySet} set */
export function keepUnsavedStudies({ studies, provenance }) {
  Object.entries(studies).forEach(([studyKey, result]) => {
    delete state.studies[studyKey]; // so the newest result is listed last
    state.studies[studyKey] = result;
    state.provenance[studyKey] = provenance[studyKey];
  });
}

/** Forget the results, because a project was opened or they were saved into one. */
export function discardUnsavedStudies() {
  if (!hasUnsavedStudies()) return;
  state.studies = {};
  state.provenance = {};
  announceUnsavedStudies();
}

/** Put results back after a project that was to take them was not opened. @param {StudySet} set */
export function restoreUnsavedStudies(set) {
  keepUnsavedStudies(set);
  announceUnsavedStudies();
}
