// @ts-check
/**
 * What a page keeps beside a study's result: a layout, a review, a history. Writing it must not cost the result the
 * record of its run, or the page says it can't tell whether the result still matches the project.
 */
import { getStudies, getStudyProvenance, setStudies } from '../dataStore.mjs';
import { fingerprintStudyValue } from '../analysis/studyLifecycle.mjs';

/**
 * Store extras with a saved result, and leave its numbers and its run alone.
 * @param {string} studyKey @param {Record<string, any>} extras the fields to replace. Never a calculated value.
 * @returns {boolean} false when there is no saved result to keep them with
 */
export function saveStudyExtras(studyKey, extras) {
  const studies = getStudies();
  const saved = studies?.[studyKey];
  if (!saved) return false;
  const next = JSON.parse(JSON.stringify({ ...saved, ...extras }));
  if (JSON.stringify(next) === JSON.stringify(saved)) return true;
  const record = getStudyProvenance()?.[studyKey];
  const belongs = Boolean(record?.resultHash) && record.resultHash === fingerprintStudyValue(saved);
  // A result that had already parted from its run keeps its old record, which says so.
  const kept = belongs ? { ...record, resultHash: fingerprintStudyValue(next) } : record;
  const all = { ...studies, [studyKey]: next };
  setStudies(all, record ? { provenance: { [studyKey]: kept } } : undefined);
  return true;
}
