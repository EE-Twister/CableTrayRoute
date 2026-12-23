/** Which saved studies the fields of a page were filled from, so that a new run of one of them puts the result out of date. */
import { STUDY_LABELS } from '../../analysis/studyNames.mjs';
import { getStudies, getStudyDependencySnapshots, getStudyProvenance } from '../../dataStore.mjs';

const KEYS = [...Object.entries(STUDY_LABELS)].map(([key, label]) => [label.toLowerCase().replace(/[^a-z0-9]/g, ''), key]);
const plain = source => String(source || '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** The study a record is from, by the name in its tag: "Battery Sizing" is saved as batterySizing. */
const keyOf = source => KEYS.find(([label, key]) => plain(source) && [label, key.toLowerCase()].includes(plain(source)))?.[1];

/** @param {any[]} sources */
const snapshotsOf = sources => getStudyDependencySnapshots('', getStudies(), getStudyProvenance(), [...new Set(sources.map(keyOf).filter(Boolean))]);

/**
 * For captureStudyRunContext(): `{ inputs, options, dependencies: usedStudies(link.records()) }`.
 * A field that was typed over counts for nothing. @param {Record<string, any>} records
 */
export function usedStudies(records) {
  return snapshotsOf(Object.values(records).filter(record => record?.state === 'study').map(record => record.source));
}

/**
 * The same for a page that links its fields with bindProjectField(). The label of a binding names the study.
 * @param {Record<string, any>} [bindings] @param {Set<string>} [overrides] fields that were typed over
 */
export function studiesOfBindings(bindings = {}, overrides = new Set()) {
  return snapshotsOf(Object.entries(bindings).filter(([field]) => !overrides.has(field)).map(([, binding]) => binding?.sourceLabel));
}

/**
 * The same for a page whose fields are linked with applyLinkedValue().
 * @param {Record<string, any>} bindings of the project input model @param {Set<string>} overrides the fields that were typed over
 */
export function studiesOfBindings(bindings, overrides) {
  return usedStudies(Object.fromEntries(Object.entries(bindings || {}).filter(([field]) => !overrides.has(field))
    .map(([field, binding]) => [field, { state: 'study', source: binding?.sourceLabel }])));
}
