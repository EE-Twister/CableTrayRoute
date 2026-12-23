// @ts-check
// Where the fault currents on the Time-Current Curves page come from. The page never saves a Short Circuit
// study: it reads the saved one while that matches the project, and otherwise works the currents out for
// itself, by the same method, and says so.

import { describeStudyChanges } from '../studyChanges.mjs';

/**
 * @typedef {{
 *   source: 'saved' | 'calculated' | 'none',
 *   method: string,
 *   results: Record<string, any>,
 *   status: 'ok' | 'warning',
 *   message: string
 * }} TccFaultStudy
 */

/** @type {TccFaultStudy} */
export const NO_FAULT_STUDY = Object.freeze({ source: 'none', method: '', results: {}, status: 'warning', message: '' });

/** @param {any} study @returns {boolean} true when at least one location has a fault current */
const hasFaultCurrent = study => Boolean(study) && typeof study === 'object'
  && Object.values(study).some(result => Number(result?.threePhaseKA) > 0);

/** @param {any} study @param {any} provenance @returns {string} the method the saved study was run with */
function savedMethod(study, provenance) {
  const located = Object.entries(study || {}).find(([key, result]) => key !== '_meta' && result?.method)?.[1];
  return String(provenance?.optionsSnapshot?.method || study?._meta?.method || located?.method || 'ANSI').toUpperCase();
}

/**
 * @param {{
 *   saved?: any,
 *   assessment?: any,
 *   provenance?: any,
 *   calculate: (options: { method: string }) => any
 * }} options `calculate` works out the fault currents of the open project without saving them
 * @returns {Promise<TccFaultStudy>}
 */
export async function resolveTccFaultStudy({ saved = null, assessment = null, provenance = null, calculate }) {
  const method = savedMethod(saved, provenance);
  const present = hasFaultCurrent(saved);
  if (present && assessment?.freshness === 'current') {
    return { source: 'saved', method, results: saved, status: 'ok', message: `Fault currents are from the saved Short Circuit study (${method}).` };
  }
  const { state, first, moreText } = describeStudyChanges(assessment || { present: true }, { limit: 1 });
  const why = !present ? 'No Short Circuit study is saved.'
    : [`The saved Short Circuit study is ${state === 'stale' ? 'out of date' : 'not confirmed'}.`, ...first, moreText].filter(Boolean).join(' ');
  try {
    const results = await calculate({ method });
    if (hasFaultCurrent(results)) {
      return {
        source: 'calculated', method, results, status: 'warning',
        message: `${why} The fault currents here were worked out on this page (${method}) and are not saved. The duty check is shown but not saved until you run Short Circuit.`,
      };
    }
  } catch (error) {
    console.warn('[tcc] fault currents were not worked out:', /** @type {any} */ (error)?.message || error);
  }
  return { ...NO_FAULT_STUDY, method, message: `${why} No fault current could be worked out from the One-Line, so none is shown here.` };
}

/** Say on the page which fault currents it uses. @param {any} line the notice element @param {TccFaultStudy} study */
export function showFaultSource(line, study) {
  if (!line) return;
  line.querySelector('[data-fault-source-text]').textContent = study.message;
  line.querySelector('a').hidden = study.source === 'saved';
  line.dataset.status = study.status;
  line.hidden = false;
}
