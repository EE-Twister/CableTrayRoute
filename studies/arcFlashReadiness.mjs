import { assessArcFlashResultPlausibility } from '../analysis/arcFlashResultUnits.mjs';

function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isIncompleteArcFlashResult(result = {}) {
  return !finiteNumber(result.incidentEnergy)
    || ['incomplete', 'unevaluated', 'unsupported', 'invalid', 'missing-inputs'].includes(String(result.calculationStatus || '').toLowerCase())
    || ['incomplete', 'unevaluated', 'invalid'].includes(String(result.validity || '').toLowerCase())
    || (Array.isArray(result.requiredInputs) && result.requiredInputs.length > 0);
}

/** False when the saved boundary contradicts the incident energy (see analysis/arcFlashResultUnits.mjs). */
export function isArcFlashResultPlausible(info = {}) {
  return assessArcFlashResultPlausibility(info).plausible;
}

export function arcFlashResultEntries(results = {}, scope = 'project') {
  return Object.entries(results || {}).filter(([id, result]) => {
    if (id.startsWith('_') || !result || typeof result !== 'object') return false;
    if (!Object.prototype.hasOwnProperty.call(result, 'incidentEnergy')
        && !Object.prototype.hasOwnProperty.call(result, 'calculationStatus')
        && !Object.prototype.hasOwnProperty.call(result, 'requiredInputs')) return false;
    return scope === 'project' || id === scope;
  });
}

export function isArcFlashLabelEligible(info = {}) {
  const requiredInputs = Array.isArray(info.requiredInputs) ? info.requiredInputs : [];
  const validity = typeof info.validity === 'string' ? info.validity.toLowerCase() : '';
  const calculationStatus = String(info.calculationStatus || '').toLowerCase();
  return !['incomplete', 'unevaluated', 'unsupported', 'invalid', 'missing-inputs'].includes(calculationStatus)
    && !['incomplete', 'unevaluated', 'invalid'].includes(validity)
    && requiredInputs.length === 0
    && info.calculationInputs?.withinModelRange !== false
    && finiteNumber(info.incidentEnergy)
    && Number(info.incidentEnergy) >= 0
    && finiteNumber(info.nominalVoltage)
    && Number(info.nominalVoltage) > 0
    && finiteNumber(info.workingDistance)
    && Number(info.workingDistance) > 0
    && finiteNumber(info.boundary)
    && Number(info.boundary) >= 0
    && finiteNumber(info.clearingTime)
    && Number(info.clearingTime) > 0
    && typeof info.upstreamDevice === 'string'
    && info.upstreamDevice.trim().length > 0
    && info.upstreamDevice !== 'Not Specified'
    && isArcFlashResultPlausible(info);
}

// Clearing-time sources that are assumptions rather than device evidence.
// analysis/arcFlash.mjs writes 'default-assumption', 'end-of-curve-assumption' and
// 'maximum-arc-duration-assumption'; 'default-screening-assumption' is kept for
// results saved under that name.
const ASSUMED_CLEARING_SOURCES = new Set([
  'default-assumption',
  'default-screening-assumption',
  'end-of-curve-assumption',
  'maximum-arc-duration-assumption',
  'unavailable',
]);

export function summarizeArcFlashResults(results = {}, scope = 'project') {
  const entries = arcFlashResultEntries(results, scope);
  const total = entries.length;
  const labelEligible = entries.filter(([, result]) => isArcFlashLabelEligible(result)).length;
  const incomplete = entries.filter(([, result]) => isIncompleteArcFlashResult(result)).length;
  const outsideModelRange = entries.filter(([, result]) => result.calculationInputs?.withinModelRange === false).length;
  const invalid = entries.filter(([, result]) => !isArcFlashResultPlausible(result)).length;
  const assumedClearingTime = entries.filter(([, result]) => {
    const source = String(result.calculationInputs?.clearingTimeSource || '');
    return ASSUMED_CLEARING_SOURCES.has(source);
  }).length;
  const status = !total ? 'empty' : incomplete || outsideModelRange || invalid || labelEligible < total ? 'review' : 'ready';

  let title = 'Run the study to establish readiness';
  let summary = 'Label eligibility is determined only after both arcing-current cases and their clearing-time evidence are checked.';
  if (status === 'review') {
    const followUp = entries.filter(([, result]) => isIncompleteArcFlashResult(result)
      || result.calculationInputs?.withinModelRange === false
      || !isArcFlashResultPlausible(result)
      || !isArcFlashLabelEligible(result)).length;
    title = `${followUp} location(s) need engineering follow-up`;
    summary = `${labelEligible} of ${total} location(s) are eligible for draft label generation. Incomplete results remain in the draft report with their required inputs and provenance.`;
    if (invalid) {
      summary += ` ${invalid} location(s) have an arc-flash boundary that is inconsistent with the incident energy and are marked invalid; check boundary units.`;
    }
  } else if (status === 'ready') {
    title = `${total} location(s) calculated with complete inputs`;
    summary = `${labelEligible} location(s) are eligible for draft label generation. Engineer review is still required before field use.`;
  }

  return {
    status,
    title,
    summary,
    total,
    labelEligible,
    incomplete,
    outsideModelRange,
    invalid,
    assumedClearingTime,
  };
}

export function arcFlashReadinessLabel(result = {}) {
  if (!isArcFlashResultPlausible(result)) return 'Invalid result';
  if (isArcFlashLabelEligible(result)) return 'Label eligible';
  if (result.calculationInputs?.withinModelRange === false) return 'Outside model range';
  if (isIncompleteArcFlashResult(result)) return 'Inputs required';
  return 'Review required';
}

export function formatArcFlashClearingBasis(result = {}) {
  const source = String(result.calculationInputs?.clearingTimeSource || '').trim();
  const maximum = result.calculationInputs?.maximumArcDurationSeconds ?? 2;
  const labels = {
    'protective-device-total-clearing-curve': 'Reviewed total-clearing curve',
    'protective-device-instantaneous-setting': 'Instantaneous setting',
    'equipment-explicit': 'Entered on the equipment',
    'protective-device-explicit': 'Entered on the device',
    'component-explicit': 'Equipment input',
    'upstream-explicit': 'Upstream equipment input',
    'default-assumption': '0.2 s screening assumption',
    'default-screening-assumption': '0.2 s screening assumption',
    'end-of-curve-assumption': 'Screening assumption: time at the end of the device curve',
    'maximum-arc-duration-assumption': `${maximum} s maximum arc duration (device may not clear)`,
    'maximum-arc-duration': `${maximum} s maximum arc duration (device takes ${result.calculationInputs?.deviceClearingTimeSeconds ?? 'longer'} s)`,
    unavailable: 'Unavailable',
  };
  return labels[source] || source.replaceAll('-', ' ') || 'Not recorded';
}

/**
 * Every missing input once, with the places that need it, the one that most places need first.
 * @returns {Array<{ input: string, places: string[] }>}
 */
export function missingArcFlashInputs(results = {}, scope = 'project') {
  const places = new Map();
  arcFlashResultEntries(results, scope).forEach(([id, result]) => {
    (Array.isArray(result.requiredInputs) ? result.requiredInputs : []).forEach(input => {
      if (!places.has(input)) places.set(input, []);
      places.get(input).push(result.equipmentTag || id);
    });
  });
  return [...places].map(([input, tags]) => ({ input, places: tags })).sort((a, b) => b.places.length - a.places.length);
}

/**
 * The four inputs that a place's energy rests on, each with whether the study had to assume it.
 * @returns {Array<{ key: string, label: string, value: number, unit: string, assumed: boolean, basis?: string }>}
 */
export function arcFlashPlaceInputs(result = {}) {
  const used = result.calculationInputs || {};
  const asked = (Array.isArray(result.requiredInputs) ? result.requiredInputs : []).join('\n');
  return [
    { key: 'time', label: 'Clearing time', value: result.clearingTime, unit: 's', assumed: ASSUMED_CLEARING_SOURCES.has(String(used.clearingTimeSource || '')), basis: formatArcFlashClearingBasis(result) },
    { key: 'distance', label: 'Working distance', value: used.workingDistanceMM, unit: 'mm', assumed: /working distance used/i.test(asked) },
    { key: 'gap', label: 'Gap between conductors', value: used.gapMM, unit: 'mm', assumed: /electrode gap/i.test(asked) },
    { key: 'height', label: 'Enclosure height', value: used.boxHeightMM, unit: 'mm', assumed: /enclosure height/i.test(asked) },
  ].filter(input => finiteNumber(input.value) && input.value > 0);
}
