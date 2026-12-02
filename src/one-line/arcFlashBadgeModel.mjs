// @ts-check
// The wording and colours of the arc flash label badge drawn above a
// component when label mode is on: signal word, banner colour, the four
// result lines and the hover title. arcFlashBadgeView.mjs draws it;
// oneline.js decides which components and results are shown.

/** Incident energy (cal/cm²) at or above which the badge reads DANGER. */
export const ARC_FLASH_DANGER_CAL_CM2 = 40;

/**
 * @typedef {{
 *   incidentEnergy: number,
 *   minimumArcRatingCalCm2?: unknown,
 *   boundary?: unknown,
 *   clearingTime?: unknown,
 *   workingDistance?: unknown
 * }} ArcFlashBadgeResult
 */

/**
 * @param {ArcFlashBadgeResult} result
 * @param {boolean} plausible  whether the stored boundary is in believable units
 */
export function arcFlashBadgeContent(result, plausible) {
  const ie = result.incidentEnergy;
  const danger = ie >= ARC_FLASH_DANGER_CAL_CM2;
  const arcRating = Number(result.minimumArcRatingCalCm2);
  const boundary = Number(result.boundary);
  const clearingTime = Number(result.clearingTime);
  const workingDistance = Number(result.workingDistance);
  let boundaryText = 'AFB: not available';
  if (!plausible) boundaryText = 'AFB: invalid, check units';
  else if (Number.isFinite(boundary) && boundary > 0) boundaryText = `AFB: ${Math.round(boundary)} mm`;
  const timingText = Number.isFinite(clearingTime) && clearingTime > 0
    ? `Clear: ${clearingTime.toFixed(3)} s${Number.isFinite(workingDistance) ? ` @ ${Math.round(workingDistance)} mm` : ''}`
    : 'Clearing time: not available';
  return {
    signalWord: danger ? 'DANGER' : 'WARNING',
    bannerColor: danger ? '#b91c1c' : '#f57c00',
    ppeText: arcRating > 0 ? `Arc rating ≥ ${arcRating.toFixed(2)}` : 'IE method',
    ieText: `IE: ${ie.toFixed(2)} cal/cm²`,
    boundaryText,
    timingText
  };
}

/** @param {{ status: string, approval: string, scenario: string }} provenance */
export function arcFlashBadgeTitle(provenance) {
  return `Arc-flash result: ${provenance.status}; ${provenance.approval}; scenario ${provenance.scenario}`;
}
