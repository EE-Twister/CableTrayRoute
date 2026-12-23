// @ts-check
// The fault duty a breaker or fuse has to interrupt, on the X/R its rating was tested at.
//
// A low-voltage breaker or fuse is tested in a circuit of a stated power factor. Where the system X/R
// is higher than the test X/R, the DC offset makes the first loops of current larger than in the
// test, so the symmetrical fault current is multiplied by a factor before it is compared with the
// rating. Every duty check in the app (Equipment Evaluation, One-Line alerts and colours, closed-tie
// duty, TCC) uses this one rule.
//
// Test circuits (power factor and X/R):
//   UL 489 molded and insulated case breakers: up to 10 kA 0.45-0.50 (1.73), over 10 to 20 kA
//   0.25-0.30 (3.18), over 20 kA 0.15-0.20 (4.90);
//   C37.13 power breakers: unfused 0.15 (6.6), fused 0.20 (4.9).
//   https://www.wbdg.org/FFC/DOD/STC/twewg_tp6.pdf (Tables 1 to 4)
//   https://law.resource.org/pub/us/cfr/ibr/inc/ieee/ieee.c37.13.2015.pdf (Annex A, Table A.1)
// Factors, with r = X/R:
//   breakers, on the highest peak:  (1 + e^(-pi/r)) / (1 + e^(-pi/r_test))
//   fused breakers and fuses, on total rms:  sqrt(1 + 2 e^(-2 pi/r)) / sqrt(1 + 2 e^(-2 pi/r_test))
//   https://www.ecmweb.com/design/short-circuit-current-duties-circuit-breakers-and-fuses-part-2
// Breakers above 1 kV are rated for X/R up to 17 (a 45 ms time constant at 60 Hz); IEEE C37.010-2016
// 3.2.12 says a higher X/R "should be considered special and reviewed with the manufacturer", so no
// factor is made up here: the check says it needs that review.
//   https://law.resource.org/pub/us/cfr/ibr/inc/ieee/ieee.c37.010.2016.pdf
// Fuses above 1 kV are sensitive to asymmetry as well, so they use the total-rms factor:
//   power fuses: symmetrical ratings are "based on available short-circuit current at locations where the
//   X/R ratio is 15" (S&C Specification Bulletin 242-31, Table 1);
//   https://sandc.com/globalassets/sac-electric/documents/public---documents/sales-manual-library---external-view/specification-bulletin-242-31.pdf
//   cutouts, distribution links and fuses of a type nobody entered: no one test X/R applies. Where the
//   total rms current is above the symmetrical rating the check asks for the asymmetrical rating.
//   An entered asymmetrical rating settles either: asymmetrical / symmetrical is the factor it was tested at.

import { DEVICE_INTERRUPTING_FIELDS, deviceInterruptingRating, enteredValues, ratingVoltageGap } from './equipmentRatings.mjs';
import { governingFault } from './governingFault.mjs';

/** X/R the ratings of breakers above 1 kV already cover. */
export const MV_RATED_XR = 17;
const POWER_BREAKER_TEST_XR = 6.6;
const FUSED_TEST_XR = 4.9;
const POWER_FUSE_TEST_XR = 15;
/** Asymmetrical (total rms) interrupting rating of a fuse above 1 kV (kA). */
export const ASYMMETRICAL_INTERRUPTING_FIELDS = Object.freeze(['interrupting_rating_asym_ka']);

/**
 * @typedef {'ul489-breaker' | 'power-breaker' | 'fused-power-breaker' | 'lv-fuse' | 'mv-breaker' | 'mv-power-fuse' | 'mv-fuse' | 'other'} DutyClass
 * @typedef {{
 *   dutyKA: number, faultKA: number, kind: import('./governingFault.mjs').GoverningFault['kind'],
 *   factor: number, xr: number | null, testXR: number | null, dutyClass: DutyClass,
 *   needsReview: boolean, note: string
 * }} InterruptingDuty
 */

/** X/R of the UL 489 test circuit for an interrupting rating in kA. @param {number | null} ratingKA */
export function ul489TestXR(ratingKA) {
  if (ratingKA !== null && ratingKA <= 10) return 1.73;
  if (ratingKA !== null && ratingKA <= 20) return 3.18;
  return 4.9;
}

/** @param {number} xr */
export const peakTerm = xr => 1 + Math.exp(-Math.PI / xr);
/** @param {number} xr */
export const rmsTerm = xr => Math.sqrt(1 + 2 * Math.exp((-2 * Math.PI) / xr));

/**
 * @param {'peak' | 'rms'} basis
 * @param {number} xr system X/R (Infinity for a circuit with no resistance)
 * @param {number} testXR
 * @returns {number} never below 1
 */
export function xrMultiplyingFactor(basis, xr, testXR) {
  if (!(xr > testXR)) return 1;
  const term = basis === 'rms' ? rmsTerm : peakTerm;
  return term(xr) / term(testXR);
}

/** @param {any} component @param {any} device @param {string[]} keys */
function describe(component, device, keys) {
  return keys.flatMap(key => [component?.[key], component?.props?.[key], device?.[key]])
    .filter(value => typeof value === 'string')
    .join(' ')
    .toLowerCase()
    .replaceAll('_', ' ');
}

/**
 * Whether a fuse above 1 kV is a power fuse, whose symmetrical rating is for X/R 15. Anything else, a type
 * not entered included, is 'mv-fuse': its test X/R is not known.
 * @param {any} component @param {any} device
 * @returns {'mv-power-fuse' | 'mv-fuse'}
 */
function mediumVoltageFuseClass(component, device) {
  for (const words of [describe(null, device, ['subtype', 'voltageClass']), describe(component, null, ['subtype', 'fuse_type'])]) {
    if (/distribution|cutout|dropout|capacitor|semiconductor|photovoltaic|\b(cef|cmf)\b/.test(words)) return 'mv-fuse';
    if (/power fuse|medium voltage|\b[er] rated\b|potential transformer|\bmv\b/.test(words)) return 'mv-power-fuse';
  }
  return 'mv-fuse';
}

/**
 * How a piece of equipment is rated. A low-voltage breaker that says nothing about its construction is
 * taken as a UL 489 breaker, whose factor is the larger one.
 *
 * @param {any} component one-line component, or null for a library device alone
 * @param {any} device linked protective-device record, or null
 * @param {number | null} systemKV
 * @returns {DutyClass}
 */
export function interruptingDutyClass(component, device, systemKV) {
  const kind = String(component?.type || device?.type || '').toLowerCase();
  const keys = ['subtype', 'breaker_type', 'breakerType', 'construction', 'voltageClass'];
  const text = describe(component, device, keys);
  const medium = systemKV !== null && systemKV > 0
    ? systemKV > 1
    : /\b(mv|hv)\b|medium voltage|high voltage/.test(text);
  if (kind === 'fuse') return medium ? mediumVoltageFuseClass(component, device) : 'lv-fuse';
  // A panel's main_interrupting_ka is the rating of its main breaker.
  if (kind === 'panel' && !medium && Number(component?.main_interrupting_ka ?? component?.props?.main_interrupting_ka) > 0) {
    return /fus/i.test(String(component?.main_device_type ?? component?.props?.main_device_type ?? '')) ? 'lv-fuse' : 'ul489-breaker';
  }
  if (kind !== 'breaker') return 'other';
  if (medium) return 'mv-breaker';
  // The linked device record says what it is; the drawing's own field is a default until someone sets it.
  for (const words of [describe(null, device, keys), text]) {
    if (/insulated|molded|moulded|miniature|mccb|iccb/.test(words)) return 'ul489-breaker';
    if (/\bpower\b|\bair\b|lvpcb|1066|c37\.13/.test(words)) return /\bfused\b|\bfusible\b/.test(words) && !/unfused/.test(words) ? 'fused-power-breaker' : 'power-breaker';
  }
  return 'ul489-breaker';
}

/**
 * X/R of a short-circuit result: the one its peak current used, else that of its impedance.
 * @param {any} shortCircuit
 * @returns {number | null} Infinity when the path has reactance and no resistance
 */
export function systemXR(shortCircuit) {
  const stated = Number(shortCircuit?.asymXR);
  if (stated > 0) return stated;
  const provenance = shortCircuit?.impedanceProvenance;
  const r = provenance?.totalR;
  const x = provenance?.totalX;
  if (typeof r !== 'number' || typeof x !== 'number' || !Number.isFinite(r) || !Number.isFinite(x) || !(Math.abs(x) > 0)) return null;
  return r === 0 ? Infinity : Math.abs(x / r);
}

const CLASS_LABELS = Object.freeze({
  'ul489-breaker': 'UL 489 breaker',
  'power-breaker': 'power breaker',
  'fused-power-breaker': 'fused power breaker',
  'lv-fuse': 'low-voltage fuse',
  'mv-breaker': 'breaker above 1 kV',
  'mv-power-fuse': 'power fuse above 1 kV',
  'mv-fuse': 'fuse above 1 kV',
  other: 'equipment'
});

/**
 * Why the rating does not count at the system voltage, or ''. A linked device whose own rating is given at this
 * voltage settles it. Otherwise only the entered rating is left, and that needs the component's rated voltage.
 * @param {any} component
 * @param {any} device
 * @param {number} studyKV
 * @param {number | null} kv
 */
export function interruptingVoltageGap(component, device, studyKV, kv) {
  if (device) {
    const own = deviceInterruptingRating(device, kv);
    if (own.ratingKA !== null) return '';
    if (own.notRatedForVoltage) return 'The linked device has no interrupting rating at this voltage.';
  }
  return component ? ratingVoltageGap(component, studyKV) : '';
}

/**
 * Applies the asymmetry rule for fuses above 1 kV to a duty.
 * @param {InterruptingDuty} duty @param {any} component @param {number | null} ratingKA @param {string} voltageGap
 */
function applyMediumVoltageFuse(duty, component, ratingKA, voltageGap) {
  const { xr, faultKA } = duty;
  const notes = voltageGap ? [voltageGap] : [];
  const asymmetricalKA = enteredValues(component, ASYMMETRICAL_INTERRUPTING_FIELDS)[0] ?? null;
  // The two entered ratings belong together, so a lower linked rating does not change what they say.
  const symmetricalKA = enteredValues(component, DEVICE_INTERRUPTING_FIELDS)[0] ?? ratingKA;
  const ratio = asymmetricalKA !== null && symmetricalKA !== null ? asymmetricalKA / symmetricalKA : null;
  const ratioUsable = ratio !== null && ratio >= 1 && ratio <= rmsTerm(Infinity) + 0.01;
  if (ratio !== null && !ratioUsable) notes.push(`The asymmetrical rating ${asymmetricalKA} kA is not 1 to 1.73 times the symmetrical ${symmetricalKA} kA, so it is not used.`);
  if (!ratioUsable && duty.dutyClass === 'mv-power-fuse') duty.testXR = POWER_FUSE_TEST_XR;
  const testedFactor = ratioUsable ? /** @type {number} */ (ratio) : duty.testXR === null ? null : rmsTerm(duty.testXR);
  // Without an X/R, the highest factor there is: that of a circuit with no resistance.
  const factor = Math.max(1, rmsTerm(xr ?? Infinity) / (testedFactor ?? 1));
  if (testedFactor === null) {
    if (ratingKA !== null && ratingKA < faultKA * factor) {
      duty.needsReview = true;
      notes.push(`The fault is up to ${(faultKA * factor).toFixed(2)} kA rms asymmetrical${xr === null ? '' : ` at X/R ${xrText(xr)}`}, and the X/R this fuse was tested at is not known. Enter its asymmetrical interrupting rating, or its fuse type.`);
    }
  } else if (xr === null) {
    if (ratingKA !== null && ratingKA < faultKA * factor) duty.needsReview = true;
    notes.push('No X/R is known here, so the rating was not checked for asymmetry.');
  } else if (factor > 1) {
    duty.factor = factor;
    duty.dutyKA = faultKA * factor;
    notes.push(ratioUsable
      ? `At X/R ${xrText(xr)} the asymmetrical current is ${rmsTerm(xr).toFixed(3)} times the symmetrical, above the ${testedFactor.toFixed(3)} of the entered ratings, so ${faultKA.toFixed(2)} kA is multiplied by ${factor.toFixed(3)}.`
      : `The system X/R ${xrText(xr)} is above the ${duty.testXR} a ${CLASS_LABELS[duty.dutyClass]} is rated at, so ${faultKA.toFixed(2)} kA is multiplied by ${factor.toFixed(3)}.`);
  }
  duty.note = notes.join(' ');
  return duty;
}

/** @param {number} xr */
const xrText = xr => (Number.isFinite(xr) ? Number(xr.toFixed(1)).toString() : 'infinite (no resistance)');

/**
 * The duty to compare with an interrupting rating: the largest of the three-phase, line-to-ground and
 * double-line-to-ground currents, times the X/R factor of the device.
 *
 * The factor uses the three-phase X/R for every fault type, because the results hold no other.
 *
 * @param {any} shortCircuit one short-circuit result
 * @param {{ component?: any, device?: any, ratingKA?: number | null, systemKV?: number | null, typed?: boolean }} [equipment]
 *   `typed` for a fault current and rating typed side by side, where no study could hold a voltage
 * @returns {InterruptingDuty | null} null without a three-phase result
 */
export function interruptingDuty(shortCircuit, { component = null, device = null, ratingKA = null, systemKV = null, typed = false } = {}) {
  const governing = governingFault(shortCircuit);
  if (!governing) return null;
  const studyKV = Number(shortCircuit?.prefaultKV);
  const kv = systemKV ?? (studyKV > 0 ? studyKV : null);
  const dutyClass = interruptingDutyClass(component, device, kv);
  const xr = systemXR(shortCircuit);
  /** @type {InterruptingDuty} */
  const duty = { dutyKA: governing.kA, faultKA: governing.kA, kind: governing.kind, factor: 1, xr, testXR: null, dutyClass, needsReview: false, note: '' };
  const voltageGap = typed ? '' : interruptingVoltageGap(component, device, studyKV, kv);
  if (voltageGap) {
    duty.needsReview = true;
    duty.note = voltageGap;
  }
  if (dutyClass === 'other' || !(governing.kA > 0)) return duty;
  if (dutyClass === 'mv-breaker') {
    duty.testXR = MV_RATED_XR;
    if (xr !== null && xr > MV_RATED_XR) {
      duty.needsReview = true;
      duty.note = `${voltageGap} The system X/R ${xrText(xr)} is above the ${MV_RATED_XR} that breaker ratings above 1 kV cover. IEEE C37.010 asks for a review with the manufacturer.`.trim();
    }
    return duty;
  }
  if (dutyClass === 'mv-power-fuse' || dutyClass === 'mv-fuse') return applyMediumVoltageFuse(duty, component, ratingKA, voltageGap);
  duty.testXR = dutyClass === 'ul489-breaker' ? ul489TestXR(ratingKA) : dutyClass === 'power-breaker' ? POWER_BREAKER_TEST_XR : FUSED_TEST_XR;
  const basis = dutyClass === 'ul489-breaker' || dutyClass === 'power-breaker' ? 'peak' : 'rms';
  if (xr === null) {
    // With no X/R the rating holds only when it covers the largest factor there is, that of a circuit with no resistance.
    if (ratingKA !== null && ratingKA < governing.kA * xrMultiplyingFactor(basis, Infinity, duty.testXR)) duty.needsReview = true;
    duty.note = `${voltageGap} No X/R is known here, so the rating was not checked against its test X/R of ${duty.testXR}.`.trim();
    return duty;
  }
  duty.factor = xrMultiplyingFactor(basis, xr, duty.testXR);
  duty.dutyKA = governing.kA * duty.factor;
  if (duty.factor > 1) {
    duty.note = `${voltageGap} The system X/R ${xrText(xr)} is above the ${duty.testXR} a ${CLASS_LABELS[dutyClass]} of this rating is tested at, so ${governing.kA.toFixed(2)} kA is multiplied by ${duty.factor.toFixed(3)}.`.trim();
  }
  return duty;
}
