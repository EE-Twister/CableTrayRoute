import { normalizeSiteData } from '../../analysis/siteData.mjs';
import {
  assessCanonicalStudy,
  getCanonicalProjectInputFingerprint,
  getCanonicalStudyProvenance,
  validateAndNormalizeCanonicalProject,
} from '../canonicalProject.mjs';

/**
 * The short-circuit method of the project, as the One-Line reads it: IEC unless ANSI was chosen there.
 * With no method the study picks one bus by bus and leaves out the IEC impedance corrections.
 */
function shortCircuitMethod(settings) {
  return String(settings?.studySettings?.shortCircuit?.method || '').trim().toUpperCase() === 'ANSI' ? 'ANSI' : 'IEC';
}

/**
 * The studies behind POST /api/v1/projects/:project/studies/:study. Solvers
 * receive the saved project explicitly, so they never share storage and see the
 * same normalized one-line, Cable Schedule and TCC settings as the browser.
 * Each returns the JSON body of the response.
 */
const STUDIES = {
  async 'short-circuit'(data) {
    const canonical = validateAndNormalizeCanonicalProject(data);
    const { runShortCircuit } = await import('../../analysis/shortCircuit.mjs');
    return {
      shortCircuit: runShortCircuit({
        method: shortCircuitMethod(data.settings),
        prefaultFactor: data.settings?.studySettings?.shortCircuit?.prefaultFactor,
        oneLine: canonical.oneLine,
        cables: canonical.cables,
        tccSettings: data.settings?.tccSettings || data.tccSettings || {},
        siteFrequencyHz: normalizeSiteData(data.settings?.siteData).values.frequencyHz?.value,
      }),
    };
  },

  async 'motor-start'(data) {
    const canonical = validateAndNormalizeCanonicalProject(data);
    // analysis/motorStart.js draws charts with d3; this is its calculation alone.
    const { runMotorStart } = await import('../../analysis/motorStartCalc.mjs');
    return { motorStart: runMotorStart({ oneLine: canonical.oneLine }) };
  },

  async 'voltage-drop'(data, projectName) {
    const canonical = validateAndNormalizeCanonicalProject(data);
    const { runVoltageDropStudy } = await import('../../analysis/voltageDropStudy.mjs');
    // Canonical project exports persist study results under settings. Keep
    // legacy shapes as a compatibility fallback for older saved projects.
    const canonicalLoadFlow = canonical.settings?.studyResults?.loadFlow
      || canonical.studies?.loadFlow
      || canonical.studyResults?.loadFlow
      || null;
    const studyProvenance = getCanonicalStudyProvenance(canonical, 'loadFlow');
    const studyAssessment = assessCanonicalStudy(canonical, 'loadFlow', { projectName });
    // Lifecycle v2 is the authority for cached Load Flow data. Legacy,
    // missing, stale, or unevaluated provenance is withheld and the study
    // falls back to direct cable/load inputs below.
    const loadFlow = studyAssessment.eligible ? canonicalLoadFlow : null;
    return {
      voltageDrop: runVoltageDropStudy(canonical.cables, {
        loads: canonical.loads,
        loadFlow,
        raceways: { trays: canonical.trays, conduits: canonical.conduits, ductbanks: canonical.ductbanks },
        source: {
          inputHash: getCanonicalProjectInputFingerprint(canonical),
          studyProvenance,
          studyAssessment,
        },
      }),
    };
  },
};

export function isProjectStudy(study) {
  return Object.prototype.hasOwnProperty.call(STUDIES, study);
}

export function runProjectStudy(study, data, projectName) {
  return STUDIES[study](data, projectName);
}
