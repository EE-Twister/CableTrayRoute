// @ts-check
// Short-circuit damage limit of insulated conductors, in one place for the TCC cable damage curve and
// the Equipment Evaluation cable check.
//
// ICEA P-32-382 heating equation, A in circular mils, I in amps rms, t in seconds:
//   copper    (I/A)^2 t = 0.0297 log10((T2 + 234) / (T1 + 234))
//   aluminum  (I/A)^2 t = 0.0125 log10((T2 + 228) / (T1 + 228))
//   https://skm.com/applicationguides6.html
// T1 is the conductor temperature before the fault and T2 the highest the insulation stands. T2 is
// 150 °C for thermoplastic insulation (TW, THW, THWN, THHN, PVC), whatever its continuous rating, and
// 250 °C for thermosetting insulation rated 90 °C (XLPE, EPR, XHHW).
//   https://skm.com/applicationguides4.html (Table 1)
//   https://industrialmonitordirect.com/blogs/knowledgebase/thhnthwn-90c-cable-damage-temperature-for-tcc-studies
//     (also 200 °C for thermosetting insulation rated 75 °C and 250 °C for silicone rubber)
// Check: 10 AWG copper, 75 to 150 °C, gives 301,994 A²s, the value Eaton Bussmann prints:
//   https://eaton.com/content/dam/eaton/products/electrical-circuit-protection/fuses/solution-center/bus-ele-tech-lib-conductor-protection-wire-cable-protection-2.pdf

import { conductorMaterialOf } from '../utils/conductorSize.mjs';

export const CMIL_TO_MM2 = 0.000506707478;

const METALS = Object.freeze({
  copper: { factor: 0.0297, offsetC: 234 },
  aluminum: { factor: 0.0125, offsetC: 228 }
});

/** Insulation designations, first match wins. `ratingC` is the usual continuous rating. */
const INSULATION_TYPES = Object.freeze([
  { pattern: /XLP|CROSS|XHH|\bUSE-?2|\bRHH|\bRHW-?2|EPR/, family: 'thermoset', ratingC: 90 },
  { pattern: /\bRHW\b|\bUSE\b/, family: 'thermoset', ratingC: 75 },
  { pattern: /SILICONE/, family: 'thermoset', ratingC: 90 },
  { pattern: /THHN|THWN-?2|THW-?2|\bMTW\b|TFFN/, family: 'thermoplastic', ratingC: 90 },
  { pattern: /THWN|THHW|THW|PVC|\bPE\b|POLYETHYLENE|THERMOPLASTIC/, family: 'thermoplastic', ratingC: 75 },
  { pattern: /\bTW\b|\bUF\b/, family: 'thermoplastic', ratingC: 60 }
]);

/** @param {any} cable @param {readonly string[]} keys */
function firstText(cable, keys) {
  for (const key of keys) {
    const value = cable?.[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

/** @param {any} cable @param {readonly string[]} keys */
function firstNumber(cable, keys) {
  for (const key of keys) {
    const value = Number.parseFloat(cable?.[key]);
    if (Number.isFinite(value) && value > 0) return value;
  }
  return null;
}

/**
 * I²t constant k, so that I = k A / sqrt(t) with A in mm² and I in amps.
 * @param {'copper' | 'aluminum'} metal
 * @param {number} initialC
 * @param {number} finalC
 */
export function iceaDamageConstant(metal, initialC, finalC) {
  const { factor, offsetC } = METALS[metal];
  return Math.sqrt(factor * Math.log10((finalC + offsetC) / (initialC + offsetC))) / CMIL_TO_MM2;
}

/**
 * Damage constant of a cable, read from the names the schedules and the One-Line save.
 *
 * Insulation that is not entered or not recognised is taken as thermoplastic (150 °C), the lower
 * limit, and reported as assumed. The conductor starts at its rated temperature.
 *
 * @param {any} cable
 * @param {unknown} [sizeText] the size as written, which may name the metal: '3-#2 AL'
 * @returns {{ k: number, metal: 'copper' | 'aluminum', family: string, initialC: number, finalC: number, metalAssumed: boolean, insulationAssumed: boolean, basis: string }}
 */
export function cableDamageConstant(cable, sizeText = cable?.conductor_size ?? cable?.conductorSize) {
  const metalText = conductorMaterialOf(firstText(cable, ['conductor_material', 'conductorMaterial', 'material']), sizeText);
  /** @type {'copper' | 'aluminum'} */
  const metal = /^al/i.test(metalText) ? 'aluminum' : 'copper';
  const insulation = firstText(cable, ['insulation_type', 'insulationType', 'insulation']);
  const known = INSULATION_TYPES.find(item => item.pattern.test(insulation.toUpperCase()));
  const rating = firstNumber(cable, ['insulation_rating', 'insulationRating', 'temperature_rating', 'temp_rating_c', 'insulation_temp_c']);
  const family = known?.family ?? 'thermoplastic';
  const initialC = Math.min(Math.max(rating ?? known?.ratingC ?? 90, 60), family === 'thermoset' ? 125 : 105);
  const finalC = family === 'thermoset' ? (initialC < 90 ? 200 : 250) : 150;
  return {
    k: iceaDamageConstant(metal, initialC, finalC),
    metal,
    family,
    initialC,
    finalC,
    metalAssumed: !metalText,
    insulationAssumed: !known,
    basis: `${known ? insulation : 'insulation not recognised, thermoplastic assumed'}: ${initialC} to ${finalC} °C (ICEA P-32-382)`
  };
}
