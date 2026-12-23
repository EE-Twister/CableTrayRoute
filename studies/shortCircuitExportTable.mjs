// @ts-check
// Pure table builder for the Short Circuit PDF export. Each bus keeps its own
// validity, calculation status, required inputs, and warnings; study-level
// lifecycle metadata goes in separately named columns so it never overwrites
// a bus result (an incomplete bus must not print as evaluated, and an
// evaluated bus must not inherit the study's "unevaluated" state).

import { faultResultRows } from '../analysis/transformerFaultSides.mjs';

const KA_FIELDS = new Set([
  'threePhaseKA', 'lineToGroundKA', 'lineToLineKA', 'doubleLineGroundKA', 'ip', 'Ib', 'Ith',
]);

function finiteNullableNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function listText(value) {
  if (Array.isArray(value)) return value.filter(item => item !== null && item !== undefined && item !== '').join('; ');
  return value === null || value === undefined ? '' : String(value);
}

/** Why the line-ground current of a place is only the three-phase current again, or ''. @param {any} result */
export function assumedGroundFault(result) {
  const zero = result?.impedanceProvenance?.zeroSequence;
  const side = result?.groundFaultAssumed; // the side of a transformer the study does not report on
  if (side) return typeof side === 'string' ? side : 'The zero-sequence data is missing.';
  return zero?.solver === 'positive-sequence-assumed' ? String(zero.reason || 'The zero-sequence data is missing.') : '';
}

/** One line for the page: where the line-ground current was not worked out, and why. @param {Array<[string, any]>} entries */
export function groundFaultNote(entries) {
  const assumed = entries.filter(([, result]) => assumedGroundFault(result));
  if (!assumed.length) return '';
  const reasons = [...new Set(assumed.map(([, result]) => assumedGroundFault(result)))];
  return `Line-ground was not worked out at ${assumed.length === entries.length ? 'any place' : `${assumed.length} of ${entries.length} places`}. It repeats the three-phase current there, and close to a grounded transformer the real one can be higher. ${reasons.slice(0, 2).join(' ')}`;
}

export function shortCircuitInputQuality(result = {}) {
  const warnings = Array.isArray(result.warnings) ? result.warnings : [];
  const required = Array.isArray(result.requiredInputs) ? result.requiredInputs : [];
  return required.length ? `${required.length} required input(s)` : warnings.length ? `${warnings.length} assumption(s)` : assumedGroundFault(result) ? 'Line-ground assumed' : 'Complete';
}

/**
 * @param {Array<[string, object]>} entries bus id -> result pairs
 * @param {object} lifecycle studyExportMetadata() output for the saved study
 * @returns {{ title: string, headers: string[], rows: object[] }}
 */
export function buildShortCircuitExportTable(entries = [], lifecycle = {}) {
  const isIEC = entries.some(([, result]) => result?.method === 'IEC');
  const resultHeaders = isIEC
    ? ['bus', 'prefaultKV', 'threePhaseKA', 'lineToGroundKA', 'lineToLineKA', 'ip', 'Ib', 'Ith', 'kappa']
    : ['bus', 'threePhaseKA', 'lineToGroundKA', 'lineToLineKA', 'doubleLineGroundKA'];
  const headers = [
    ...resultHeaders,
    'inputQuality', 'validity', 'calculationStatus', 'requiredInputs', 'warnings',
    'studyValidity', 'freshness', 'eligibility', 'calculationVersion', 'calculatedAt', 'assumptions', 'studyWarnings', 'provenance',
  ];
  const rows = faultResultRows(entries).map(([bus, result = {}]) => {
    const row = { bus: result.equipmentTag || bus };
    resultHeaders.slice(1).forEach(field => {
      const value = result[field];
      // The page shows an unevaluated current as "Unevaluated", not a blank cell.
      row[field] = KA_FIELDS.has(field)
        ? (finiteNullableNumber(value) ?? 'Unevaluated')
        : (value ?? '');
    });
    return {
      ...row,
      inputQuality: shortCircuitInputQuality(result),
      validity: result.validity ?? '',
      calculationStatus: result.calculationStatus ?? '',
      requiredInputs: listText(result.requiredInputs),
      warnings: listText([result.openDeviceNote, ...(Array.isArray(result.warnings) ? result.warnings : [result.warnings]), result.lineToGroundNote]),
      studyValidity: lifecycle.resultValidity ?? '',
      freshness: lifecycle.freshness ?? '',
      eligibility: lifecycle.resultEligibility ?? '',
      calculationVersion: lifecycle.calculationVersion ?? '',
      calculatedAt: lifecycle.calculatedAt ?? '',
      assumptions: lifecycle.assumptions ?? '',
      studyWarnings: listText(lifecycle.warnings),
      provenance: lifecycle.provenance ?? '',
    };
  });
  return {
    title: isIEC ? 'IEC 60909 Short-Circuit Report' : 'Short Circuit Report',
    headers,
    rows,
  };
}
