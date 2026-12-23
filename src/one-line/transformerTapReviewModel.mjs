// @ts-check
// The wording of the Transformer Tap Review panel: the summary line, each
// transformer's range and recommendation text, and each what-if case row.
// transformerTapReviewView.mjs draws it; oneline.js owns the review and the
// approve-and-apply flow.

import { formatTapReviewNumber, formatTapReviewPercent, formatTapReviewPu, tapReviewPosition, tapReviewWinding } from './transformerTapReviewGuard.mjs';

/** @typedef {Record<string, any>} TapRecord */

/**
 * @param {Record<string, any>} review
 * @returns {string}
 */
export function tapReviewSummary(review) {
  const count = review.transformers?.length || 0;
  const limitLabel = review.voltageLimits?.source === 'workflow_override'
    ? 'workflow voltage limits'
    : 'default limits when transformer limits are unset';
  return `Evaluated ${count} transformer${review.transformers?.length === 1 ? '' : 's'} · ${review.balanced ? 'balanced' : 'A/B/C'} load flow · ${limitLabel} ${formatTapReviewPu(review.voltageLimits?.minPu)} to ${formatTapReviewPu(review.voltageLimits?.maxPu)}`;
}

/** @param {TapRecord} record */
export function tapReviewIneligibleText(record) {
  return `${record.reasonText || 'Tap constraints are incomplete.'} Add or verify LTC enabled state, range, and step in transformer properties.`;
}

/** @param {TapRecord} record */
export function tapReviewDetails(record) {
  const rangeText = Number.isFinite(record.minTapVolts) && Number.isFinite(record.maxTapVolts)
    ? `${formatTapReviewNumber(record.minTapVolts, 1)}–${formatTapReviewNumber(record.maxTapVolts, 1)} V`
    : `${formatTapReviewPercent((record.minRatio - 1) * 100)} to ${formatTapReviewPercent((record.maxRatio - 1) * 100)}`;
  return `Permitted range ${rangeText}${tapReviewWinding(record)} · step ${formatTapReviewPercent(record.stepPercent)} · setpoint ${formatTapReviewPu(record.setpointPu)} · voltage limits ${formatTapReviewPu(record.minVoltagePu)} to ${formatTapReviewPu(record.maxVoltagePu)} · controlled bus ${record.controlledBusId || 'secondary bus'}`;
}

/**
 * @param {TapRecord} record
 * @returns {{ text: string, warning: boolean }}
 */
export function tapReviewRecommendation(record) {
  if (record.recommendedTapRatio === null) {
    return { text: record.recommendationReason || 'No feasible permitted tap step was found.', warning: true };
  }
  const at = ratio => tapReviewPosition(record.cases?.find(item => item.tapRatio === ratio) || { tapRatio: ratio, tapPercent: (ratio - 1) * 100 }) + tapReviewWinding(record);
  const text = record.recommendedTapRatio === record.currentTapRatio
    ? `Recommendation: keep the current tap, ${at(record.currentTapRatio)}. ${record.recommendationReason || ''}`
    : `Recommendation: tap ${at(record.recommendedTapRatio)}. ${record.recommendationReason || ''}`;
  return { text, warning: false };
}

/** @param {TapRecord} candidate */
function resultText(candidate) {
  if (candidate.isCurrent) return 'Current case';
  if (candidate.feasible) return 'Permitted · feasible';
  if (candidate.converged) return `Rejected · ${candidate.violations} limit violation${candidate.violations === 1 ? '' : 's'}`;
  return 'Rejected · no convergence';
}

/**
 * Everything a case row needs. action is 'apply' only for the feasible
 * recommended tap that is not already in service.
 *
 * @param {TapRecord} record
 * @param {TapRecord} candidate
 */
export function tapReviewCaseRow(record, candidate) {
  const recommended = candidate.tapRatio === record.recommendedTapRatio;
  const applicable = recommended && candidate.feasible && !candidate.isCurrent;
  return {
    current: Boolean(candidate.isCurrent),
    recommended,
    tap: tapReviewPosition(candidate),
    controlledBus: `${formatTapReviewPu(candidate.targetVoltagePu)}${candidate.targetVoltagePu !== null ? ` · ${formatTapReviewPercent(candidate.deltaVoltagePct)}` : ''}`,
    delta: candidate.isCurrent ? 'Current' : formatTapReviewPu(candidate.deltaVoltagePu),
    systemRange: `${formatTapReviewPu(candidate.systemMinPu)}–${formatTapReviewPu(candidate.systemMaxPu)}`,
    result: resultText(candidate),
    resultClass: candidate.feasible ? 'tap-review-pass' : (candidate.isCurrent ? '' : 'tap-review-fail'),
    action: applicable ? 'apply' : (candidate.isCurrent ? 'No change' : 'Review only'),
    applied: applicable && record.appliedTapRatio === candidate.tapRatio
  };
}
