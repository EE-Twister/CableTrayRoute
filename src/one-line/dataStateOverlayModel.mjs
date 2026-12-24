// @ts-check
// The One-Line "Color devices by" overlays as data: the state each device
// shows for review, validation, load flow, fault duty, arc flash and
// operating state, the legend for each overlay, and the study provenance
// (fresh, stale, unknown) that study overlays carry. Nothing here touches the
// DOM or project storage; oneline.js supplies the inputs.
import { interruptingDuty } from '../../analysis/interruptingDuty.mjs';
export { componentInterruptingRatingKA } from '../../analysis/equipmentRatings.mjs';
import { busStatusLabel } from '../../analysis/loadFlowBusStatus.mjs';
import { digitsApart } from '../../analysis/roundApart.mjs';

/**
 * @typedef {{ key: string, label: string, color: string, value?: string }} OverlayState `value` is the number to print beside the device
 * @typedef {OverlayState & { provenance?: StudyProvenance }} OverlayStateWithProvenance
 * @typedef {{
 *   status: string,
 *   scenario: string,
 *   approval: string,
 *   runAt: string | null,
 *   validity?: { state?: string } | null,
 *   evaluation?: unknown
 * }} StudyProvenance
 * @typedef {(state: OverlayState) => OverlayStateWithProvenance} ApplyProvenance
 */

export const OVERLAY_COLORS = Object.freeze({
  pass: '#16a34a',
  warn: '#f59e0b',
  fail: '#dc2626',
  incomplete: '#ef4444',
  verified: '#2563eb',
  high: '#f97316',
  none: '#94a3b8',
  stale: '#7c3aed',
  muted: '#64748b'
});

const C = OVERLAY_COLORS;

const STUDY_FRESHNESS_LEGEND = [
  { key: 'stale', label: 'Out of date', color: C.stale },
  { key: 'unknown', label: 'Not confirmed', color: C.muted }
];

/** @type {Readonly<Record<string, readonly OverlayState[]>>} */
export const DATA_STATE_LEGENDS = Object.freeze({
  review: [
    { key: 'complete', label: 'Complete', color: C.pass },
    { key: 'verified', label: 'Verified', color: C.verified },
    { key: 'estimated', label: 'Estimated / assumption', color: C.warn },
    { key: 'incomplete', label: 'Incomplete', color: C.incomplete }
  ],
  validation: [
    { key: 'pass', label: 'Diagram validation clear', color: C.pass },
    { key: 'fail', label: 'Validation issue', color: C.fail }
  ],
  loadFlow: [
    { key: 'pass', label: 'Voltage deviation ≤ 5%', color: C.pass },
    { key: 'warn', label: 'Voltage deviation 5–10%', color: C.warn },
    { key: 'fail', label: 'Voltage deviation > 10%', color: C.fail },
    { key: 'deenergized', label: 'De-energized', color: C.muted },
    { key: 'none', label: 'No load-flow result', color: C.none },
    ...STUDY_FRESHNESS_LEGEND
  ],
  faultDuty: [
    { key: 'pass', label: 'Available fault within rating', color: C.pass },
    { key: 'warn', label: 'Rating missing or study warning', color: C.warn },
    { key: 'fail', label: 'Available fault exceeds rating', color: C.fail },
    { key: 'none', label: 'No fault-duty result', color: C.none },
    ...STUDY_FRESHNESS_LEGEND
  ],
  arcFlash: [
    { key: 'low', label: 'Low incident energy', color: C.pass },
    { key: 'warning', label: 'Warning', color: C.warn },
    { key: 'high', label: 'High', color: C.high },
    { key: 'very-high', label: 'Very high (≥ 40 cal/cm²)', color: C.fail },
    { key: 'none', label: 'No result', color: C.none },
    ...STUDY_FRESHNESS_LEGEND
  ],
  operating: [
    { key: 'energized', label: 'Energized', color: C.pass },
    { key: 'deenergized', label: 'De-energized', color: C.muted },
    { key: 'open', label: 'Open switching device', color: C.warn }
  ]
});

/**
 * The legend rows for an overlay mode (a fresh copy), or [] for none.
 *
 * @param {string} mode
 * @returns {OverlayState[]}
 */
export function dataStateLegendItems(mode) {
  const items = Object.prototype.hasOwnProperty.call(DATA_STATE_LEGENDS, mode) ? DATA_STATE_LEGENDS[mode] : [];
  return items.map(item => ({ ...item }));
}

/** @type {Readonly<Record<string, string>>} */
const OVERLAY_STUDY_KEYS = Object.freeze({
  loadFlow: 'loadFlow',
  faultDuty: 'shortCircuit',
  arcFlash: 'arcFlash'
});

/**
 * The saved study an overlay mode reads, or null for overlays that are not
 * study results.
 *
 * @param {string} mode
 * @returns {string | null}
 */
export function overlayStudyKey(mode) {
  return Object.prototype.hasOwnProperty.call(OVERLAY_STUDY_KEYS, mode) ? OVERLAY_STUDY_KEYS[mode] : null;
}

/**
 * The approval status of a study, from wherever the project records it;
 * 'pending' when it is not recorded.
 *
 * @param {any} project
 * @param {string} studyKey
 */
export function studyApprovalStatus(project, studyKey) {
  const approval = project?.studyApprovals?.[studyKey]
    || project?.approvals?.[studyKey]
    || project?.settings?.studyApprovals?.[studyKey]
    || null;
  return String(approval?.status || 'pending').trim().toLowerCase();
}

/**
 * Where a study result came from and whether it still applies.
 *
 * @param {{
 *   hasResult: boolean,
 *   scenario: string,
 *   approval: string,
 *   assessment?: { freshness?: string, validity?: { state?: string } | null, evaluation?: unknown, provenance?: { capturedAt?: string | null } | null } | null
 * }} input
 * @returns {StudyProvenance}
 */
export function studyProvenance({ hasResult, scenario, approval, assessment }) {
  if (!hasResult) return { status: 'none', scenario, approval: 'pending', runAt: null };
  return {
    status: /** @type {string} */ (assessment?.freshness),
    scenario,
    approval,
    runAt: assessment?.provenance?.capturedAt || null,
    validity: assessment?.validity,
    evaluation: assessment?.evaluation
  };
}

/**
 * A study overlay state, overridden when the result behind it is stale,
 * of unknown freshness, or not fully evaluated.
 *
 * @param {OverlayState} state
 * @param {StudyProvenance} provenance
 * @returns {OverlayStateWithProvenance}
 */
export function withStudyProvenance(state, provenance) {
  if (provenance.status === 'stale') {
    return { ...state, key: 'stale', label: `${state.label} · out of date`, color: C.stale, provenance };
  }
  if (provenance.status === 'unknown') {
    return { ...state, key: 'unknown', label: `${state.label} · not confirmed`, color: C.muted, provenance };
  }
  if (provenance.validity?.state !== 'evaluated') {
    return { ...state, key: 'unknown', label: `${state.label} · result incomplete`, color: C.muted, provenance };
  }
  return { ...state, provenance };
}

/**
 * The provenance line under a study overlay's legend.
 *
 * @param {StudyProvenance} provenance
 * @param {(date: Date) => string} [formatDate]
 */
export function overlayProvenanceLabel(provenance, formatDate = date => date.toLocaleString()) {
  const status = provenance.status === 'none' ? 'no result' : provenance.status;
  const date = provenance.runAt ? new Date(provenance.runAt) : null;
  const dateText = date && !Number.isNaN(date.getTime()) ? formatDate(date) : 'run date unknown';
  return `Scenario ${provenance.scenario} · ${status} · ${provenance.approval} · ${dateText}`;
}

/**
 * Whether a component has an outgoing or incoming connection.
 *
 * @param {any} comp
 * @param {readonly any[]} components
 */
export function componentHasAnyConnection(comp, components) {
  if (!comp) return false;
  return Boolean((comp.connections || []).length
    || components.some(other => (other.connections || []).some((/** @type {any} */ conn) => conn.target === comp.id)));
}

/**
 * The review overlay: validation issues and missing links first, then
 * assumptions, then verified or complete.
 *
 * @param {any} comp
 * @param {{ hasValidationIssue: boolean, hasScheduleLink: boolean, hasConnection: boolean, isSource: boolean }} facts
 * @returns {OverlayState}
 */
export function reviewState(comp, { hasValidationIssue, hasScheduleLink, hasConnection, isSource }) {
  if (!comp) return { key: 'incomplete', label: 'Incomplete', color: C.incomplete };
  if (hasValidationIssue) return { key: 'incomplete', label: 'Validation issue', color: C.incomplete };
  if (comp.reviewStatus === 'assumed' || (Array.isArray(comp.assumptions) && comp.assumptions.length)) {
    return { key: 'estimated', label: 'Estimated / assumption', color: C.warn };
  }
  if (!hasScheduleLink) return { key: 'incomplete', label: 'Schedule link missing', color: C.incomplete };
  if (!hasConnection && !isSource) return { key: 'incomplete', label: 'Unconnected', color: C.incomplete };
  if (comp.reviewStatus === 'approved' || comp.reviewStatus === 'verified') {
    return { key: 'verified', label: 'Verified', color: C.verified };
  }
  return { key: 'complete', label: 'Complete', color: C.pass };
}

/**
 * @param {number} issueCount
 * @returns {OverlayState}
 */
export function validationState(issueCount) {
  if (issueCount) return { key: 'fail', label: `${issueCount} validation issue${issueCount === 1 ? '' : 's'}`, color: C.fail };
  return { key: 'pass', label: 'Diagram validation clear', color: C.pass };
}

/**
 * Load flow: the worst per-phase deviation from 1.0 pu; over 5% warns and
 * over 10% fails.
 *
 * @param {readonly number[]} voltageMagnitudes per-unit
 * @param {ApplyProvenance} applyProvenance
 * @param {string} [busStatus] why the last run gave the bus no voltage (analysis/loadFlowBusStatus.mjs)
 * @returns {OverlayStateWithProvenance}
 */
export function loadFlowState(voltageMagnitudes, applyProvenance, busStatus) {
  const unsolved = busStatusLabel({ status: busStatus });
  if (unsolved) {
    return applyProvenance(busStatus === 'de-energized'
      ? { key: 'deenergized', label: unsolved, color: C.muted }
      : { key: 'warn', label: `${unsolved} by load flow`, color: C.warn });
  }
  if (!voltageMagnitudes.length) return { key: 'none', label: 'No load-flow result', color: C.none };
  const maxDev = voltageMagnitudes.reduce((max, mag) => Math.max(max, Math.abs(mag - 1) * 100), 0);
  const label = `Voltage deviation ${maxDev.toFixed(1)}%`;
  if (maxDev > 10) return applyProvenance({ key: 'fail', label, color: C.fail });
  if (maxDev > 5) return applyProvenance({ key: 'warn', label, color: C.warn });
  return applyProvenance({ key: 'pass', label, color: C.pass });
}

/**
 * Fault duty: study warnings first, then available fault current against the
 * equipment's interrupting rating, on the X/R that rating was tested at (analysis/interruptingDuty.mjs,
 * the rule Equipment Evaluation uses).
 *
 * @param {{ threePhaseKA?: unknown, lineToGroundKA?: unknown, doubleLineGroundKA?: unknown, warnings?: unknown } | null | undefined} shortCircuit
 * @param {number | null} ratingKA
 * @param {ApplyProvenance} applyProvenance
 * @param {any} [component] the rated equipment; without it the symmetrical current is compared
 * @returns {OverlayStateWithProvenance}
 */
export function faultDutyState(shortCircuit, ratingKA, applyProvenance, component = null) {
  const duty = interruptingDuty(shortCircuit, { component, ratingKA });
  if (!duty) return { key: 'none', label: 'No fault-duty result', color: C.none };
  const warnings = shortCircuit?.warnings;
  if (Array.isArray(warnings) && warnings.length) return applyProvenance({ key: 'warn', label: `${warnings.length} short-circuit warning${warnings.length === 1 ? '' : 's'}`, color: C.warn });
  const { faultKA, dutyKA } = duty;
  const value = `${faultKA.toFixed(1)} kA`;
  // 65.003 kA against 65 kA needs a third decimal to be told apart.
  const digits = ratingKA === null ? 2 : Math.max(digitsApart(dutyKA, ratingKA, 2), digitsApart(faultKA, ratingKA, 2));
  const kind = (duty.kind === 'three-phase' ? '' : ` ${duty.kind}`) + (duty.factor > 1 && ratingKA !== null ? ` (${dutyKA.toFixed(digits)} kA at the rating's test X/R)` : '');
  if (ratingKA !== null && dutyKA > ratingKA) {
    return applyProvenance({ key: 'fail', value, label: `${faultKA.toFixed(digits)} kA${kind} exceeds ${ratingKA.toFixed(digits)} kA rating`, color: C.fail });
  }
  if (ratingKA === null) {
    return applyProvenance({ key: 'warn', value, label: `${faultKA.toFixed(2)} kA${kind} available; equipment rating not entered`, color: C.warn });
  }
  if (duty.needsReview) return applyProvenance({ key: 'warn', value, label: `${faultKA.toFixed(digits)} kA${kind} is within ${ratingKA.toFixed(digits)} kA, but ${duty.note.charAt(0).toLowerCase()}${duty.note.slice(1)}`, color: C.warn });
  return applyProvenance({ key: 'pass', value, label: `${faultKA.toFixed(digits)} kA${kind} within ${ratingKA.toFixed(digits)} kA rating`, color: C.pass });
}

/**
 * Arc flash: incident-energy bands at 1.2, 8 and 40 cal/cm².
 *
 * @param {{ incidentEnergy?: unknown } | null | undefined} arcFlash
 * @param {ApplyProvenance} applyProvenance
 * @returns {OverlayStateWithProvenance}
 */
export function arcFlashState(arcFlash, applyProvenance) {
  const incidentEnergy = Number(arcFlash?.incidentEnergy);
  if (!arcFlash || !Number.isFinite(incidentEnergy)) {
    return { key: 'none', label: 'No arc flash result', color: C.none };
  }
  const energy = `${incidentEnergy.toFixed(2)} cal/cm²`;
  const value = energy;
  if (incidentEnergy >= 40) return applyProvenance({ value, key: 'very-high', label: `Very high incident energy (${energy})`, color: C.fail });
  if (incidentEnergy >= 8) return applyProvenance({ value, key: 'high', label: `High incident energy (${energy})`, color: C.high });
  if (incidentEnergy >= 1.2) return applyProvenance({ value, key: 'warning', label: `Arc flash warning (${energy})`, color: C.warn });
  return applyProvenance({ value, key: 'low', label: `Below 1.2 cal/cm² (${energy})`, color: C.pass });
}

/**
 * Operating state: open switching devices, then energized or de-energized.
 *
 * @param {{ status: string | null | undefined, energized: boolean, stateLabel: string }} input
 * @returns {OverlayState}
 */
export function operatingOverlayState({ status, energized, stateLabel }) {
  if (status === 'open') return { key: 'open', label: `Open in ${stateLabel}`, color: C.warn };
  if (energized) return { key: 'energized', label: `Energized in ${stateLabel}`, color: C.pass };
  return { key: 'deenergized', label: `De-energized in ${stateLabel}`, color: C.muted };
}

/**
 * A study value as overlay text, such as "12.35 kW", or "A:1.00, B:2.00 kW"
 * for a value per phase. Parts that are not numbers are left out; nothing to
 * show gives an empty string.
 *
 * @param {unknown} value
 * @param {string} unit
 * @param {number} [decimals]
 */
export function formatOverlayMetric(value, unit, decimals = 2) {
  if (value === null || value === undefined) return '';
  const formatNumber = val => {
    const num = Number(val);
    if (!Number.isFinite(num)) return null;
    return num.toFixed(decimals);
  };
  if (typeof value === 'object') {
    const parts = Object.entries(value)
      .map(([key, val]) => {
        const formatted = formatNumber(val);
        if (formatted === null) return null;
        return `${key}:${formatted}`;
      })
      .filter(Boolean);
    if (!parts.length) return '';
    return `${parts.join(', ')} ${unit}`;
  }
  const formatted = formatNumber(value);
  return formatted === null ? '' : `${formatted} ${unit}`;
}
