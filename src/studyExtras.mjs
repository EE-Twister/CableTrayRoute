// @ts-check
/**
 * What a page keeps beside a study's result without it being an input or a number of the result: where things stand
 * on a drawing, which step of a guide is open, a result kept to compare with.
 */
import { getStudies, getStudyProvenance, setStudies } from '../dataStore.mjs';
import { fingerprintStudyValue } from '../analysis/studyLifecycle.mjs';

/**
 * Store such extras with the saved result. The result and the record of its run stay as they were, so the study does
 * not read as unknown or out of date. A result that no longer matched its record before this still doesn't match.
 * @param {string} studyKey
 * @param {Record<string, any>} extras
 * @returns {boolean} whether anything was stored
 */
export function keepStudyExtras(studyKey, extras) {
  const studies = getStudies();
  const saved = studies?.[studyKey];
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return false;
  const next = JSON.parse(JSON.stringify({ ...saved, ...extras }));
  if (JSON.stringify(next) === JSON.stringify(saved)) return false;
  const record = getStudyProvenance()?.[studyKey];
  const matched = Boolean(record?.resultHash) && record.resultHash === fingerprintStudyValue(saved);
  const kept = matched ? { ...record, resultHash: fingerprintStudyValue(next) } : record;
  const nextStudies = { ...studies, [studyKey]: next };
  const options = record ? { provenance: { [studyKey]: kept } } : {};
  setStudies(nextStudies, options);
  return true;
}
