/**
 * Keeps the result of a structural page in the project, so that Load Combinations, the Dashboard and the report can
 * read it. The page's button saves at once. These pages also calculate again on every key, so a change is saved a
 * moment after the last one, and only once a result was saved by the button.
 */
import { captureStudyRunContext, getStudies, getStudyDependencySnapshots, getStudyProvenance } from '../dataStore.mjs';
import { saveShownStudy } from './saveShownStudy.mjs';

export const SAVE_DELAY_MS = 700;

/** @param {string} studyKey */
export function createStructuralSaver(studyKey) {
  let timer = null;

  /** @param {any} result @param {any} inputs @param {{ dependencies?: string[] }} [options] studies whose values are in the inputs */
  function now(result, inputs, { dependencies = [] } = {}) {
    clearTimeout(timer);
    const context = captureStudyRunContext(studyKey, {
      inputs, options: {},
      dependencies: getStudyDependencySnapshots(studyKey, getStudies(), getStudyProvenance(), dependencies),
    });
    return saveShownStudy(studyKey, { ...result, generatedAt: new Date().toISOString() }, context);
  }

  return {
    now,
    later(result, inputs, options) {
      clearTimeout(timer);
      if (!getStudies()?.[studyKey]) return;
      timer = setTimeout(() => now(result, inputs, options), SAVE_DELAY_MS);
    },
  };
}
