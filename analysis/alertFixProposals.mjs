// @ts-check
// A concrete proposal for an over-duty alert: the smallest standard interrupting rating that covers
// the fault current. It changes the rating recorded on the drawing, which stands for selecting a
// device of that rating; whether such a device exists for the frame and voltage is for the engineer
// to confirm, and the proposal says so. Other alert kinds (voltage, arc flash) are not proposed
// here because their fixes (a larger cable, a faster device) change the design, not one property.

/** Standard low-voltage breaker interrupting ratings, kA (UL 489 / ANSI C37.13 practice). */
export const LV_STANDARD_RATINGS_KA = Object.freeze([10, 14, 18, 22, 25, 30, 35, 42, 50, 65, 100, 150, 200]);
/** Standard medium-voltage breaker short-circuit ratings, kA (IEEE C37.06 practice). */
export const MV_STANDARD_RATINGS_KA = Object.freeze([12.5, 16, 20, 25, 31.5, 40, 50, 63, 80]);

/**
 * @typedef {{
 *   componentId: string, property: 'interrupting_rating_ka', from: number | null, to: number,
 *   summary: string, caveat: string
 * }} RatingFix
 */

/**
 * @param {{ voltageKV?: number | null }} options
 * @returns {readonly number[]}
 */
function standardRatings({ voltageKV = null }) {
  return voltageKV !== null && voltageKV > 1 ? MV_STANDARD_RATINGS_KA : LV_STANDARD_RATINGS_KA;
}

/**
 * The smallest standard rating that covers the fault current, or null above the series.
 *
 * @param {number} faultKA
 * @param {{ voltageKV?: number | null, dutyAt?: ((ratingKA: number) => number) | null }} [options] `dutyAt`
 *   gives the duty a device of that rating would have at the system X/R (analysis/interruptingDuty.mjs);
 *   the X/R a breaker is tested at depends on its rating
 */
export function nextStandardRatingKA(faultKA, options = {}) {
  if (!(faultKA > 0)) return null;
  const { dutyAt = null } = options;
  return standardRatings(options).find(rating => rating >= (dutyAt ? dutyAt(rating) : faultKA)) ?? null;
}

/**
 * @param {{ componentId: string, tag: string, faultKA: number, ratingKA: number | null, voltageKV?: number | null, dutyAt?: ((ratingKA: number) => number) | null }} input
 * @returns {RatingFix | null} null when the rating already covers the fault or no standard rating does
 */
export function proposeRatingFix({ componentId, tag, faultKA, ratingKA, voltageKV = null, dutyAt = null }) {
  if (ratingKA !== null && ratingKA >= (dutyAt ? dutyAt(ratingKA) : faultKA)) return null;
  const to = nextStandardRatingKA(faultKA, { voltageKV, dutyAt });
  if (to === null) return null;
  const dutyKA = dutyAt ? dutyAt(to) : faultKA;
  return {
    componentId,
    property: 'interrupting_rating_ka',
    from: ratingKA,
    to,
    summary: `Set ${tag} interrupting rating ${ratingKA === null ? 'to' : `from ${ratingKA} kA to`} ${to} kA (smallest standard rating above ${Number(dutyKA.toFixed(2))} kA${dutyKA > faultKA ? ', the fault current at the test X/R of that rating' : ''}).`,
    caveat: 'Changes the rating on the drawing only. Confirm a device with this rating exists for the frame and voltage, then re-run the study.'
  };
}

/** The rating fields the diagram reads, in the order it prefers them. */
const RATING_FIELDS = ['interrupting_rating_ka', 'interrupt_rating_ka', 'short_circuit_rating_ka'];

/**
 * Apply a rating fix to a component in place, writing to the field that already holds the rating
 * (on the component or in its props) so the same value is read back.
 *
 * @param {Record<string, any>} component
 * @param {RatingFix} fix
 * @returns {boolean} whether anything was changed
 */
export function applyRatingFix(component, fix) {
  if (!component || !(fix?.to > 0)) return false;
  let wrote = false;
  for (const field of RATING_FIELDS) {
    if (component[field] !== undefined) { component[field] = fix.to; wrote = true; }
    if (component.props?.[field] !== undefined) { component.props[field] = fix.to; wrote = true; }
  }
  if (!wrote) {
    component.props = { ...(component.props || {}), interrupting_rating_ka: fix.to };
    wrote = true;
  }
  return wrote;
}
