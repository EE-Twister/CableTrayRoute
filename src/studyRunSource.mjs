// @ts-check
/**
 * The project as it is now, in the form study runs are compared with: the fingerprint of all of it, and the input
 * record that says which part a change is in (analysis/studyInputRecord.mjs).
 *
 * A page asks for this once per saved study on every edit. It is worked out again only when the stored text of the
 * project data differs, so it can't be behind, whichever script, tab or undo made the change.
 */
import { captureInputRecord, hasSeenRows } from '../analysis/studyInputRecord.mjs';
import { fingerprintStudyValue, normalizeStudySourceSnapshot } from '../analysis/studyLifecycle.mjs';

/** @typedef {{ projectSnapshotHash: string, inputRecord: import('../analysis/studyInputRecord.mjs').InputRecord }} RunSource */

/**
 * @param {{ readTexts: (scenario: string) => (string | null)[], readInputs: (scenario: string) => any }} store
 * @returns {(scenario: string, settings: any) => RunSource}
 */
export function createRunSource({ readTexts, readInputs }) {
  /** @type {Map<string, { texts: (string | null)[], inputs: any, inputRecord: any, hashes: Map<string, string> }>} */
  const cache = new Map();
  return (scenario, settings) => {
    const texts = readTexts(scenario);
    let entry = cache.get(scenario);
    if (!entry || entry.texts.some((text, index) => text !== texts[index]) || !hasSeenRows(entry.inputRecord)) {
      const inputs = normalizeStudySourceSnapshot(readInputs(scenario));
      entry = { texts, inputs, inputRecord: captureInputRecord(inputs), hashes: new Map() };
      cache.set(scenario, entry);
    }
    const key = JSON.stringify(settings) ?? '';
    let projectSnapshotHash = entry.hashes.get(key);
    if (!projectSnapshotHash) {
      projectSnapshotHash = fingerprintStudyValue({ ...entry.inputs, settings: normalizeStudySourceSnapshot(settings), scenario });
      entry.hashes.set(key, projectSnapshotHash);
    }
    return { projectSnapshotHash, inputRecord: entry.inputRecord };
  };
}
