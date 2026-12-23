// @ts-check
/**
 * What the hotspot map of Cathodic Protection says about one part of the pipe. The result has one row for each anode;
 * the map draws the pipe in a few parts. Each part shows the worst row it covers.
 */
import { MAX_ATTENUATION_FACTOR, MIN_SEGMENT_EFFECTIVENESS } from '../studies/cp/distributionModel.js';

export const HOTSPOT_BANDS = { medium: 0.4, high: 0.7 };
const POTENTIAL_LIMIT_MV = -850;

const clamp01 = (/** @type {number} */ value) => Math.min(1, Math.max(0, value));
const finite = (/** @type {any} */ value) => (value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value)) ? Number(value) : null);
const highest = (/** @type {any[]} */ rows) => {
  const values = rows.map(row => finite(row?.value)).filter(value => value !== null);
  return values.length ? Math.max(.../** @type {number[]} */ (values)) : null;
};

/**
 * The rows that part `index` of `partCount` covers. With fewer rows than parts, neighbours share a row.
 * @param {number} rowCount @param {number} partCount @param {number} index
 * @returns {[number, number]} first row, and the row after the last
 */
export function rowsOfPart(rowCount, partCount, index) {
  const first = Math.min(rowCount - 1, Math.floor((index * rowCount) / partCount));
  return [first, Math.max(first + 1, Math.ceil(((index + 1) * rowCount) / partCount))];
}

/**
 * @param {any} assessment the parts of the saved study that the map reads, or null before a run
 * @param {{ index: number, partCount: number, anodeDistance?: number }} part
 * @returns {null | { segmentIndex: number, rows: [number, number], severityScore: number, severityBand: 'low' | 'medium' | 'high', failedCriteria: boolean, lowSafetyMargin: boolean | null,
 *   demandA: number | null, totalDemandA: number | null, attenuationValue: number, attenuationLimit: number, potentialMv: number | null, potentialLimitMv: number, interferenceScore: number }}
 */
export function assessHotspot(assessment, { index, partCount, anodeDistance = 0 }) {
  const profile = assessment?.profileData || {};
  const segments = assessment?.distributionModel?.segments || [];
  const attenuationRows = profile.attenuation?.length ? profile.attenuation : segments.map((/** @type {any} */ row) => ({ value: row.attenuationFactor }));
  if (!attenuationRows.length) return null;
  const rows = rowsOfPart(attenuationRows.length, partCount, index);
  const worst = (/** @type {any} */ list) => highest((Array.isArray(list) ? list : []).slice(...rows));
  const { base = {}, conservative = {} } = profile.scenarios || {};
  const attenuation = worst(attenuationRows) ?? 1;
  const potentialMv = worst(conservative.potential) ?? finite(assessment.measuredInstantOffPotentialMv);
  const potentialLimitMv = finite(profile.thresholdBands?.potentialMv?.passWhenLessThanOrEqual) ?? POTENTIAL_LIMIT_MV;
  const interferenceScore = finite(assessment.interferenceAssessment?.score) ?? 0;
  // A rectifier has no life margin.
  const marginPercent = finite(assessment.safetyMarginPercent);
  const lowSafetyMargin = marginPercent === null ? null : (finite(assessment.safetyMarginYears) ?? 0) < 0 || marginPercent < 15;
  const failedCriteria = attenuation > MAX_ATTENUATION_FACTOR || (potentialMv !== null && potentialMv > potentialLimitMv);

  // The current has no limit of its own here, so it is shown and doesn't count.
  const score = clamp01(
    (clamp01((MIN_SEGMENT_EFFECTIVENESS + 0.18 - (1 / Math.max(attenuation, 0.01))) / 0.33) * 0.26)
    + ((potentialMv === null ? 0 : clamp01((potentialMv + 900) / 110)) * 0.2)
    + (clamp01(interferenceScore / 20) * 0.16)
    + ((lowSafetyMargin ? clamp01((15 - Math.max(marginPercent ?? 0, -25)) / 40) : 0) * 0.08)
    + ((anodeDistance ? clamp01((anodeDistance - 120) / 260) : 0) * 0.12)
    + (failedCriteria ? 0.08 : 0)
  );
  // A part that misses a limit is never shown as low.
  const severityScore = failedCriteria ? Math.max(HOTSPOT_BANDS.medium, score) : score;
  return {
    segmentIndex: index,
    rows,
    severityScore,
    severityBand: severityScore >= HOTSPOT_BANDS.high ? 'high' : severityScore >= HOTSPOT_BANDS.medium ? 'medium' : 'low',
    failedCriteria,
    lowSafetyMargin,
    demandA: worst(base.currentDemand),
    totalDemandA: finite(profile.thresholdBands?.currentDemandA?.passWhenLessThanOrEqual),
    attenuationValue: attenuation,
    attenuationLimit: MAX_ATTENUATION_FACTOR,
    potentialMv,
    potentialLimitMv,
    interferenceScore
  };
}

const round = (/** @type {number} */ value, /** @type {number} */ digits) => String(Math.round(value * 10 ** digits) / 10 ** digits);

/** The lines of the inspector for one part. @param {NonNullable<ReturnType<typeof assessHotspot>>} spot @returns {string[]} */
export function hotspotLines(spot) {
  const [first, end] = spot.rows;
  const covers = end - first > 1 ? `Covers stretches ${first + 1} to ${end} of the result and shows the worst of them.` : `Covers stretch ${first + 1} of the result.`;
  return [
    covers,
    spot.demandA === null ? 'Current demand: not worked out.'
      : `Current demand: ${round(spot.demandA, 3)} A, if the whole structure were like this part.${spot.totalDemandA === null ? '' : ` The study needs ${round(spot.totalDemandA, 3)} A.`} No limit is set for it, so it does not count toward the severity.`,
    `Attenuation factor: ${round(spot.attenuationValue, 3)} (limit ≤ ${spot.attenuationLimit}).`,
    `Estimated instant-off potential: ${spot.potentialMv === null ? 'not entered' : `${round(spot.potentialMv, 1)} mV in the conservative case`} (limit ≤ ${spot.potentialLimitMv} mV).`,
    `Interference score contribution: ${round(Math.min(spot.interferenceScore, 20), 2)} / 20.`,
    `Life margin: ${spot.lowSafetyMargin === null ? 'does not apply to a rectifier' : spot.lowSafetyMargin ? 'low, under 15% more than the target life' : 'at least 15% more than the target life'}.`
  ];
}
