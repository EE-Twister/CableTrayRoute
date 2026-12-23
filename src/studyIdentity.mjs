// @ts-check
import { fingerprintStudyValue } from '../analysis/studyLifecycle.mjs';

/**
 * Give study records to a project. A record names the project it ran in, and a
 * study that read another one keeps a fingerprint of that record. Changing only
 * the name would make the second study read out of date, so its fingerprint is
 * carried along where it still matched.
 * @param {Record<string, any>} provenance
 * @param {{projectIdentity: {projectId: string|null, projectName: string|null}, scenario?: string}} owner
 *   Each record keeps its own scenario when none is given.
 * @returns {Record<string, any>} New records; the given ones are not changed.
 */
export function giveStudiesTo(provenance, { projectIdentity, scenario }) {
  /** @type {Record<string, any>} */
  const given = {};
  const give = (studyKey, active) => {
    if (given[studyKey] || active.has(studyKey)) return given[studyKey];
    const record = provenance[studyKey];
    if (!record || typeof record !== 'object') return record;
    const inProgress = new Set([...active, studyKey]);
    const dependencies = Array.isArray(record.dependencies) ? record.dependencies.map(entry => {
      const source = provenance[entry?.studyKey];
      const wasCurrent = entry?.provenanceHash && source && entry.provenanceHash === fingerprintStudyValue(source);
      const moved = wasCurrent ? give(entry.studyKey, inProgress) : null;
      return moved ? { ...entry, provenanceHash: fingerprintStudyValue(moved) } : entry;
    }) : record.dependencies;
    const wasWhole = record.dependencyFingerprint === fingerprintStudyValue(record.dependencies);
    given[studyKey] = {
      ...record,
      projectIdentity,
      scenario: scenario || record.scenario,
      dependencies,
      dependencyFingerprint: wasWhole ? fingerprintStudyValue(dependencies) : record.dependencyFingerprint
    };
    return given[studyKey];
  };
  Object.keys(provenance || {}).forEach(studyKey => give(studyKey, new Set()));
  return { ...provenance, ...given };
}
