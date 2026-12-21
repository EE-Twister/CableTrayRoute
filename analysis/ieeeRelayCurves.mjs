/**
 * IEEE C37.112 Inverse-Time Overcurrent Relay Curve Engine
 *
 * North American relays use the IEEE C37.112-2018 characteristic form, not
 * the IEC 60255-151 form in iecRelayCurves.mjs:
 *
 *   Operate (M > 1):  t(M)   = TD × (A / (M^p − 1) + B)
 *   Reset   (M < 1):  t_r(M) = TD × tr / (1 − M²)   (electromechanical emulation)
 *
 * Where:
 *   TD   = Time dial (the multiplier in the formula above; not the IEC TMS)
 *   M    = I / Ipickup
 *   A, B, p, tr = Curve constants (see IEEE_CURVE_FAMILIES below)
 *
 * Two constant sets share this form and are both offered here:
 *
 *  - IEEE C37.112-2018 Table 1 (IEEE_MI, IEEE_VI, IEEE_EI), as reproduced in
 *    SEL, "Adaptive Inverse-Time Elements Take Microprocessor-Based
 *    Technology Beyond Emulating Electromechanical Relays", Table I.
 *  - SEL U.S. curves U1–U5, from SEL, "PowerSystemProtection, IEC 61131
 *    Library for ACSELERATOR RTAC Projects" (date code 20180920), Table 2.
 *    These are NOT the C37.112 constants: an SEL relay set to U3 at TD 5
 *    is close to IEEE VI at TD 1, so a U-curve TD must be used with the
 *    U-curve family (SEL-751 lists the U.S. and IEEE families separately).
 *
 * The operate formula is only valid for M > 1. At M ≥ 1 the reset formula
 * diverges. Operating time is floored at MIN_OPERATE_TIME_S, as for IEC.
 */

import { MIN_OPERATE_TIME_S, sampleRelayCurvePoints } from './iecRelayCurves.mjs';

/**
 * Curve constants in the IEEE C37.112 form.
 * @type {Record<string, {name: string, source: string, A: number, B: number, p: number, tr: number}>}
 */
export const IEEE_CURVE_FAMILIES = {
  IEEE_MI: { name: 'IEEE Moderately Inverse', source: 'IEEE C37.112-2018', A: 0.0515, B: 0.1140, p: 0.02, tr: 4.85 },
  IEEE_VI: { name: 'IEEE Very Inverse', source: 'IEEE C37.112-2018', A: 19.61, B: 0.491, p: 2.0, tr: 21.6 },
  IEEE_EI: { name: 'IEEE Extremely Inverse', source: 'IEEE C37.112-2018', A: 28.2, B: 0.1217, p: 2.0, tr: 29.1 },
  U1: { name: 'U1 Moderately Inverse (SEL U.S.)', source: 'SEL U.S. curves', A: 0.0104, B: 0.0226, p: 0.02, tr: 1.08 },
  U2: { name: 'U2 Inverse (SEL U.S.)', source: 'SEL U.S. curves', A: 5.95, B: 0.180, p: 2.0, tr: 5.95 },
  U3: { name: 'U3 Very Inverse (SEL U.S.)', source: 'SEL U.S. curves', A: 3.88, B: 0.0963, p: 2.0, tr: 3.88 },
  U4: { name: 'U4 Extremely Inverse (SEL U.S.)', source: 'SEL U.S. curves', A: 5.67, B: 0.0352, p: 2.0, tr: 5.67 },
  U5: { name: 'U5 Short-Time Inverse (SEL U.S.)', source: 'SEL U.S. curves', A: 0.00342, B: 0.00262, p: 0.02, tr: 0.323 }
};

/**
 * True when a protective-device record is an IEEE C37.112-form formula relay.
 * @param {object} device
 * @returns {boolean}
 */
export function isIeeeRelay(device) {
  return device?.ieeeC37112 === true;
}

/**
 * Compute the IEEE C37.112 operating time for a single current value.
 *
 * @param {number} A   Curve constant A
 * @param {number} B   Curve constant B
 * @param {number} p   Curve exponent p
 * @param {number} td  Time dial (TD)
 * @param {number} multiple  M = I / Ipickup (must be > 1)
 * @returns {number} Operating time in seconds (clamped to MIN_OPERATE_TIME_S)
 */
export function computeIeeeTime(A, B, p, td, multiple) {
  if (!Number.isFinite(multiple) || multiple <= 1) return Infinity;
  const denominator = Math.pow(multiple, p) - 1;
  if (denominator <= 0) return Infinity;
  const t = td * (A / denominator + B);
  return Math.max(t, MIN_OPERATE_TIME_S);
}

/**
 * Compute the IEEE C37.112 electromechanical-emulation reset time.
 *
 * @param {number} tr  Reset constant tr
 * @param {number} td  Time dial (TD)
 * @param {number} multiple  M = I / Ipickup (0 ≤ M < 1)
 * @returns {number} Reset time in seconds, or Infinity when M is outside [0, 1)
 */
export function computeIeeeResetTime(tr, td, multiple) {
  if (!Number.isFinite(multiple) || multiple < 0 || multiple >= 1) return Infinity;
  return td * tr / (1 - multiple * multiple);
}

/**
 * Generate an IEEE C37.112-form curve as {current, time} points, sampled the
 * same way as the IEC curves (80 log-spaced points from 1.02× to 20× pickup).
 *
 * @param {string} familyKey  A key of IEEE_CURVE_FAMILIES
 * @param {number} td         Time dial (TD, > 0)
 * @param {number} pickupAmps Pickup current (A, > 0)
 * @returns {{current: number, time: number}[]} Empty array if inputs are invalid.
 */
export function computeIeeeCurvePoints(familyKey, td, pickupAmps) {
  const family = IEEE_CURVE_FAMILIES[familyKey];
  if (!family) return [];
  if (!Number.isFinite(td) || td <= 0) return [];
  if (!Number.isFinite(pickupAmps) || pickupAmps <= 0) return [];
  const { A, B, p } = family;
  return sampleRelayCurvePoints(multiple => computeIeeeTime(A, B, p, td, multiple), pickupAmps);
}

/**
 * Return the display name for a curve family key, or the key itself if unknown.
 * @param {string} familyKey
 * @returns {string}
 */
export function ieeeFamilyDisplayName(familyKey) {
  return IEEE_CURVE_FAMILIES[familyKey]?.name ?? familyKey;
}
