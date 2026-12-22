// @ts-check
// Study alerts for the One-Line right rail: every component whose short-circuit,
// load-flow or arc-flash result needs attention, ranked so the worst show first.
// This is the one-line counterpart of an Alert View: it reuses the overlay state
// rules so the list always agrees with the colours on the diagram.

import { governingFault } from '../../analysis/governingFault.mjs';
import { interruptingDuty } from '../../analysis/interruptingDuty.mjs';
import {
  arcFlashState,
  componentInterruptingRatingKA,
  faultDutyState,
  loadFlowState
} from './dataStateOverlayModel.mjs';
import { buildClosedTieDuty, tieDutyKA } from '../../analysis/closedTieDuty.mjs';
import { explainFaultCurrent } from '../../analysis/faultCalculationExplanation.mjs';
import { proposeRatingFix } from '../../analysis/alertFixProposals.mjs';
import { getFiniteVoltageMagnitudes, getVoltageMagnitudeEntries } from './voltageModel.mjs';

/**
 * @typedef {'critical' | 'warning' | 'info'} AlertSeverity
 * @typedef {{ id: string, componentId: string, tag: string, kind: 'faultDuty' | 'loadFlow' | 'arcFlash' | 'closedTie', severity: AlertSeverity, message: string, explanation?: string[], fix?: import('../../analysis/alertFixProposals.mjs').RatingFix }} StudyAlert
 */

const SEVERITY_RANK = Object.freeze({ critical: 0, warning: 1, info: 2 });
const NO_PROVENANCE = /** @type {<T>(state: T) => T} */ (state => state);
/** Equipment that carries an interrupting rating, so a missing one is worth a reminder. Loads and cables do not. */
const RATED_TYPES = new Set(['bus', 'breaker', 'fuse', 'recloser', 'switch', 'switchboard', 'switchgear', 'panel', 'mcc']);
/** Components that are annotations or sheet furniture and never carry study results. */
const SKIPPED_TYPES = new Set(['annotation', 'dimension', 'text_box', 'sheet_link', 'subsystem']);

/** @param {any} comp */
function tagOf(comp) {
  return String(comp?.tag || comp?.ref || comp?.label || comp?.id || '');
}

/**
 * The phase whose voltage is furthest from 1.0 pu, for a per-phase ({ A, B, C }) result.
 * @param {unknown} voltageMag
 * @returns {string | null}
 */
function worstPhase(voltageMag) {
  if (!voltageMag || typeof voltageMag !== 'object' || Array.isArray(voltageMag)) return null;
  /** @type {string | null} */
  let worst = null;
  let worstDev = -1;
  for (const [phase, mag] of getVoltageMagnitudeEntries(voltageMag)) {
    const dev = Math.abs(Number(mag) - 1);
    if (dev > worstDev) { worst = String(phase); worstDev = dev; }
  }
  return worst;
}

/**
 * @param {string} key an overlay state key
 * @returns {AlertSeverity | null}
 */
function severityForKey(key) {
  if (key === 'fail' || key === 'very-high') return 'critical';
  if (key === 'warn' || key === 'high' || key === 'warning') return 'warning';
  return null;
}

/**
 * @param {readonly any[]} components
 * @param {{ shortCircuit?: Record<string, any>, arcFlash?: Record<string, any> } | null | undefined} results
 * @param {ReadonlySet<string>} [staleStudies] studies whose result no longer matches the diagram: 'shortCircuit', 'loadFlow' or 'arcFlash'
 * @returns {StudyAlert[]} worst first, then by tag
 */
export function buildStudyAlerts(components, results, staleStudies = new Set()) {
  /** @type {StudyAlert[]} */
  const alerts = [];
  for (const comp of components || []) {
    if (!comp?.id || SKIPPED_TYPES.has(String(comp.type || '').toLowerCase())) continue;
    const tag = tagOf(comp);
    /** @type {(kind: StudyAlert['kind'], state: { key: string, label: string }, severityOverride?: AlertSeverity, explanation?: string[] | null, fix?: import('../../analysis/alertFixProposals.mjs').RatingFix | null) => void} */
    const push = (kind, state, severityOverride, explanation = null, fix = null) => {
      const severity = severityOverride || severityForKey(state.key);
      // An alert from an out-of-date run still shows, marked, but offers no fix built on its numbers.
      const stale = staleStudies.has(kind === 'faultDuty' ? 'shortCircuit' : kind);
      if (severity) alerts.push({ id: `${comp.id}:${kind}`, componentId: String(comp.id), tag, kind, severity, message: stale ? `${state.label} · out of date, run the study again` : state.label, ...(explanation ? { explanation } : {}), ...(fix && !stale ? { fix } : {}) });
    };

    const sc = results?.shortCircuit?.[comp.id] || comp.shortCircuit;
    const ratingKA = componentInterruptingRatingKA(comp);
    const duty = faultDutyState(sc, ratingKA, NO_PROVENANCE, comp);
    const ratingMissing = duty.key === 'warn' && ratingKA === null && !(Array.isArray(sc?.warnings) && sc.warnings.length);
    // A missing rating is only a reminder on equipment that should carry one.
    if (!ratingMissing || RATED_TYPES.has(String(comp.type || '').toLowerCase())) push('faultDuty', duty, ratingMissing ? 'info' : undefined, explainFaultCurrent(sc, { ratingKA, component: comp }), duty.key === 'fail' ? proposeRatingFix({ componentId: String(comp.id), tag, faultKA: governingFault(sc)?.kA ?? Number(sc?.threePhaseKA), dutyAt: rating => interruptingDuty(sc, { component: comp, ratingKA: rating })?.dutyKA ?? Number(sc?.threePhaseKA), ratingKA, voltageKV: Number(sc?.prefaultKV) || null }) : null);

    // Same reader as the diagram colour, so a per-phase ({ A, B, C }) result is alerted too.
    const magnitudes = getFiniteVoltageMagnitudes(comp.voltage_mag);
    if (magnitudes.length || comp.load_flow_status) {
      const state = loadFlowState(magnitudes, NO_PROVENANCE, comp.load_flow_status);
      const phase = worstPhase(comp.voltage_mag);
      push('loadFlow', phase ? { ...state, label: `${state.label} (phase ${phase})` } : state);
    }

    const af = results?.arcFlash?.[comp.id] || comp.arcFlash;
    if (af) push('arcFlash', arcFlashState(af, NO_PROVENANCE));
  }
  for (const duty of buildClosedTieDuty(components || [], results?.shortCircuit)) {
    const tieImpedanceNote = 'taken from the tie tie_r_ohm and tie_x_ohm properties, or zero if not set';
    for (const item of duty.overDuty) {
      const fix = proposeRatingFix({ componentId: item.componentId, tag: item.tag, faultKA: item.closedKA, dutyAt: rating => tieDutyKA((components || []).find(comp => comp?.id === item.componentId), item, rating), ratingKA: item.ratingKA, voltageKV: item.voltageKV });
      alerts.push({
        id: `${item.componentId}:closedTie:${duty.tieId}`, componentId: item.componentId, tag: item.tag, kind: 'closedTie', severity: 'warning',
        ...(fix && !staleStudies.has('shortCircuit') ? { fix } : {}),
        message: `With ${duty.tieTag} closed the fault current at ${item.tag} is about ${item.closedKA.toFixed(1)} kA${item.dutyKA > item.closedKA ? ` (${item.dutyKA.toFixed(1)} kA at the rating's test X/R)` : ''}, above the ${item.ratingKA} kA rating.${staleStudies.has('shortCircuit') ? ' · out of date, run the study again' : ''}`,
        explanation: [
          ...duty.sides.map(side => `${side.tag} on its own source: ${side.openKA.toFixed(2)} kA (tie open).`),
          duty.method === 'network'
            ? `Tie closed, the sources are joined through the tie as a network (each bus keeps its own source impedance, the tie impedance is ${tieImpedanceNote}): ${duty.sides.map(side => `${side.tag} ${side.closedKA.toFixed(2)} kA`).join(', ')}.`
            : `Tie closed, both sources feed the fault: ${duty.sides.map(side => side.openKA.toFixed(2)).join(' + ')} = ${item.closedKA.toFixed(2)} kA (screening sum, tie impedance neglected, so this is conservative).`,
          `${item.tag} is rated ${item.ratingKA} kA.`
        ]
      });
    }
  }
  return alerts.sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || a.tag.localeCompare(b.tag) || a.kind.localeCompare(b.kind));
}

/**
 * What changed between two alert lists, so an edit shows its effect: alerts that cleared and alerts
 * that appeared. An alert is the same alert when its component, kind and tie match (its id).
 *
 * @param {readonly StudyAlert[] | null | undefined} before
 * @param {readonly StudyAlert[]} after
 * @returns {{ resolved: StudyAlert[], added: StudyAlert[], changed: boolean }}
 */
export function diffStudyAlerts(before, after) {
  const was = new Map((before || []).map(alert => [alert.id, alert]));
  const now = new Map(after.map(alert => [alert.id, alert]));
  const resolved = [...was.values()].filter(alert => !now.has(alert.id));
  const added = before ? after.filter(alert => !was.has(alert.id)) : [];
  return { resolved, added, changed: resolved.length > 0 || added.length > 0 };
}

/**
 * @param {readonly StudyAlert[]} alerts
 * @returns {{ critical: number, warning: number, info: number }}
 */
export function countAlertsBySeverity(alerts) {
  const counts = { critical: 0, warning: 0, info: 0 };
  for (const alert of alerts) counts[alert.severity] += 1;
  return counts;
}

/** @param {{ critical: number, warning: number, info: number }} counts */
export function alertSummaryLabel(counts) {
  const total = counts.critical + counts.warning + counts.info;
  if (!total) return 'No study alerts';
  const parts = [];
  if (counts.critical) parts.push(`${counts.critical} critical`);
  if (counts.warning) parts.push(`${counts.warning} warning${counts.warning === 1 ? '' : 's'}`);
  if (counts.info) parts.push(`${counts.info} for review`);
  return parts.join(', ');
}

export const ALERT_KIND_LABELS = Object.freeze({
  faultDuty: 'Fault duty',
  loadFlow: 'Voltage',
  arcFlash: 'Arc flash',
  closedTie: 'Closed tie'
});
