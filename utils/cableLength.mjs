// @ts-check
/**
 * The one reading of a cable's length, in feet.
 *
 * The Cable Schedule and the cable chooser both edit `length`. Samples, imported files and older projects
 * can hold a second copy under another name (`length_ft`, `length_m`), which stays behind when `length` is
 * edited. So `length` always decides, and the other names only fill in when it is blank.
 *
 * `length` is in feet unless the record names another unit.
 */
import { lengthToKilometers } from './cableImpedance.js';
import { withoutThousandsMarks } from './numberText.mjs';

const KILOMETERS_PER_FOOT = 0.0003048;
const FEET_COPIES = ['length_ft', 'lengthFt'];
const METER_COPIES = ['length_m', 'lengthM', 'lengthMeters'];
const KILOMETER_COPIES = ['length_km', 'lengthKilometers'];
const ESTIMATES = ['estimated_length', 'calculated_length'];
const RUN_TOTALS = ['route_length', 'cable_length', 'total_length'];
const UNIT_FIELDS = ['length_unit', 'lengthUnit'];

/** @param {any} value @returns {number|null} a positive number, also from text such as '1,200', '1 200' or '95 ft' */
function positive(value) {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const number = Number.parseFloat(withoutThousandsMarks(value));
  return Number.isFinite(number) && number > 0 ? number : null;
}

/** @param {any} record @param {string[]} fields @returns {any} first field that holds a positive number */
const firstOf = (record, fields) => fields.map(field => record?.[field]).find(value => positive(value) !== null);

/** @param {any} value @param {any} unit @returns {number|null} */
function toFeet(value, unit) {
  const number = positive(value);
  if (number === null) return null;
  // The unit can stand in the text itself, as in '30 m'.
  const written = typeof value === 'string' ? value.trim().match(/([a-z]+)\.?$/i)?.[1] : '';
  const kilometers = lengthToKilometers(number, written || unit || 'ft');
  if (!kilometers) return null;
  // Feet pass through untouched, so 95 stays 95 and not 95.00000000000001.
  return Math.abs(kilometers / KILOMETERS_PER_FOOT - number) < 1e-9 * number ? number : kilometers / KILOMETERS_PER_FOOT;
}

/** @param {any} record */
const namedCopy = record => toFeet(firstOf(record, FEET_COPIES), 'ft')
  ?? toFeet(firstOf(record, METER_COPIES), 'm')
  ?? toFeet(firstOf(record, KILOMETER_COPIES), 'km');

/** @param {any} record */
const ownLength = record => toFeet(record?.length, record?.length_unit || record?.lengthUnit || record?.unit);

/** Length of one run of a cable record in feet, or 0 when it has none. @param {any} cable */
export function cableLengthFt(cable) {
  return ownLength(cable) ?? namedCopy(cable) ?? toFeet(firstOf(cable, [...ESTIMATES, ...RUN_TOTALS]), 'ft') ?? 0;
}

/**
 * Length in feet entered on a drawn cable, busway or feeder symbol, or 0. Its properties dialog edits
 * `length_ft` or `length_m`, so on a symbol those come first and a plain `length` only fills in.
 * @param {any} symbol
 */
export function drawnSymbolLengthFt(symbol) {
  return namedCopy(symbol) ?? ownLength(symbol) ?? 0;
}

/**
 * The record after its `length` was typed again, in feet: the copies under other names go, because they still
 * hold the length that was replaced. Without that, clearing the length would bring the old one back.
 * @template {Record<string, any>} T
 * @param {T} before
 * @param {T} after
 * @returns {T} `after` itself when the length is the same
 */
export function withoutReplacedLengths(before, after) {
  if (!('length' in after) || String(before?.length ?? '').trim() === String(after.length ?? '').trim()) return after;
  const next = { ...after };
  [...FEET_COPIES, ...METER_COPIES, ...KILOMETER_COPIES, ...ESTIMATES, ...UNIT_FIELDS].forEach(field => { delete next[field]; });
  return next;
}
