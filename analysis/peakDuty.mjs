// @ts-check
// First-cycle duty: the highest peak of the fault current, and its asymmetrical (total) rms value, for
// ratings stated in those terms.
//
// Breakers above 1 kV: IEEE C37.04-2018 5.6.2.3 a) gives the closing and latching capability as a peak of
// 2.6 times the rated short-circuit current at 60 Hz and 2.5 times at 50 Hz, for a time constant up to
// 45 ms (X/R 17 at 60 Hz, 14.1 at 50 Hz).
//   https://law.resource.org/pub/us/cfr/ibr/inc/ieee/ieee.c37.04.2018.pdf
// Older K-factor breakers were given 2.7 K times, which is never less.
// Load interrupter switches: momentary and fault-closing ratings are given in kA rms asymmetrical.
//   https://library.e.abb.com/public/4884c8dc74bca14cc1257801007b79a6/ABB_MV_Load_Interrupter_Switchgear_Descriptive_Bulletin_1VAQ105501-DB_Rev_D.pdf
//
// Below 1 kV a breaker's peak is already covered by the X/R factor of its interrupting check, so a peak
// check is added there only when a peak rating is known.

import { roundApart } from './roundApart.mjs';
import { enteredValues, positiveNumber } from './equipmentRatings.mjs';
import { governingFault } from './governingFault.mjs';
import { peakTerm, rmsTerm, systemXR } from './interruptingDuty.mjs';

/** Closing and latching, making or peak withstand rating (kA peak). */
export const PEAK_RATING_FIELDS = Object.freeze(['peak_rating_ka']);
/** Momentary or fault-closing rating (kA rms asymmetrical). */
export const MOMENTARY_RATING_FIELDS = Object.freeze(['momentary_rating_ka']);

const RATED_TIME_CONSTANT_S = 0.045;
/** 2.6 and 2.5 are rounded: the peak at the rated time constant is up to 2.6% above them. */
const FACTOR_ROUNDING = 1.026;

/**
 * @typedef {'peak' | 'rms'} FirstCycleBasis
 * @typedef {{ dutyKA: number, highestKA: number, xr: number | null, known: boolean }} FirstCycleDuty
 *   highestKA is the duty of the same symmetrical current with no resistance in the circuit
 */

/**
 * First-cycle current of the largest fault type. The peak is the one Short Circuit calculated, in
 * proportion where a ground fault is the larger; without one it comes from the X/R.
 *
 * @param {any} shortCircuit one short-circuit result
 * @param {FirstCycleBasis} basis
 * @returns {FirstCycleDuty | null} null without a three-phase result
 */
export function firstCycleDuty(shortCircuit, basis) {
  const governing = governingFault(shortCircuit);
  if (!governing) return null;
  const xr = systemXR(shortCircuit);
  const factorAt = (/** @type {number} */ ratio) => (basis === 'peak' ? Math.SQRT2 * peakTerm(ratio) : rmsTerm(ratio));
  const highestKA = governing.kA * factorAt(Infinity);
  const studied = basis === 'peak' ? positiveNumber(shortCircuit?.asymKA) : null;
  if (studied !== null && governing.threePhaseKA > 0) {
    return { dutyKA: studied * (governing.kA / governing.threePhaseKA), highestKA, xr, known: true };
  }
  if (xr !== null) return { dutyKA: governing.kA * factorAt(xr), highestKA, xr, known: true };
  return { dutyKA: highestKA, highestKA, xr, known: governing.kA === 0 };
}

/**
 * The peak rating of a device: the lowest of the entered and linked values. A breaker above 1 kV with
 * neither has the one its interrupting rating carries by standard.
 *
 * @param {any} component
 * @param {any} device linked protective-device record, or null
 * @param {{ mediumVoltageBreaker?: boolean, interruptingKA?: number | null, frequencyHz?: number }} [breaker]
 * @returns {{ ratingKA: number | null, coveredXR: number | null, note: string }} coveredXR is set only for a rating taken from the standard
 */
export function peakRating(component, device, { mediumVoltageBreaker = false, interruptingKA = null, frequencyHz = 60 } = {}) {
  const linked = positiveNumber(device?.makingCapacityKApeak);
  const known = [...enteredValues(component, PEAK_RATING_FIELDS), ...(linked === null ? [] : [linked])];
  if (known.length) {
    const ratingKA = Math.min(...known);
    return { ratingKA, coveredXR: null, note: known.some(value => value !== ratingKA) ? `Peak ratings differ (${known.join(' and ')} kA); the lowest is used.` : '' };
  }
  if (!mediumVoltageBreaker || interruptingKA === null) return { ratingKA: null, coveredXR: null, note: '' };
  const factor = frequencyHz <= 50 ? 2.5 : 2.6;
  return {
    ratingKA: interruptingKA * factor,
    coveredXR: 2 * Math.PI * frequencyHz * RATED_TIME_CONSTANT_S,
    note: `No peak rating entered: taken as ${factor} times the ${interruptingKA} kA interrupting rating (IEEE C37.04).`,
  };
}

/**
 * Compare a first-cycle rating with the first-cycle duty.
 *
 * @param {number | null} ratingKA
 * @param {any} shortCircuit
 * @param {FirstCycleBasis} basis
 * @param {number | null} [coveredXR] X/R that a rating taken from the standard covers by definition
 * @returns {{ status: 'pass' | 'fail' | 'incomplete', ratingKA: number | null, faultKA: number | null, marginKA: number | null, basis: FirstCycleBasis, xrUnknown?: boolean, note?: string }}
 *   faultKA is on the basis of the rating, not the symmetrical current
 */
export function checkFirstCycle(ratingKA, shortCircuit, basis, coveredXR = null) {
  const duty = firstCycleDuty(shortCircuit, basis);
  const shown = (/** @type {number} */ value) => Number(value.toFixed(2));
  if (ratingKA === null || !duty) {
    return { status: 'incomplete', ratingKA: ratingKA === null ? null : shown(ratingKA), faultKA: duty?.known ? shown(duty.dutyKA) : null, marginKA: null, basis };
  }
  if (!duty.known && duty.highestKA > ratingKA) {
    return { status: 'incomplete', ratingKA: shown(ratingKA), faultKA: null, marginKA: null, basis, xrUnknown: true, note: `No X/R is known here. With no resistance the current could reach ${shown(duty.highestKA)} kA.` };
  }
  const covered = coveredXR !== null && duty.xr !== null && duty.xr <= coveredXR;
  const limitKA = covered ? ratingKA * FACTOR_ROUNDING : ratingKA;
  const [shownDutyKA, shownRatingKA] = roundApart(duty.dutyKA, ratingKA);
  return {
    status: duty.dutyKA <= limitKA ? 'pass' : 'fail',
    ratingKA: shownRatingKA, faultKA: shownDutyKA, marginKA: roundApart(ratingKA - duty.dutyKA, 0)[0], basis,
    ...(duty.known ? {} : { note: 'No X/R is known here, so the highest possible current is used.' }),
  };
}
