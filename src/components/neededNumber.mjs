/**
 * Numbers that a calculation needs from the page. A blank or impossible one is asked for beside its field, because
 * read as 0, or as the study's own starting value, it gives a result that nobody entered.
 */
import { fieldName } from './fieldMessage.js';

/** @typedef {{ above?: number, atLeast?: number, atMost?: number }} Limits */

function read(field, { above = -Infinity, atLeast = -Infinity, atMost = Infinity }, orBlank) {
  const value = field.value.trim() === '' ? NaN : Number(field.value);
  const problem = !Number.isFinite(value) ? 'a number' : value <= above ? `more than ${above}` : value < atLeast ? `${atLeast} or more` : value > atMost ? `${atMost} or less` : '';
  if (!problem) return value;
  const name = fieldName(field).replace(/(\s*\([^)]*\))+$/, '');
  throw Object.assign(new Error(`${name} must be ${problem}${orBlank ? ', or blank' : ''}`), { field: field.id });
}

/**
 * The number in a field, or an error that names the field in `error.field` for showInputError().
 * A field in a hidden part isn't in use: it gives what it holds, or undefined.
 * @param {string} id @param {Limits} [limits]
 * @returns {number | undefined}
 */
export function neededNumber(id, limits = {}) {
  const field = document.getElementById(id);
  if (!field.closest('[hidden]')) return read(field, limits, false);
  return field.value.trim() !== '' && Number.isFinite(Number(field.value)) ? Number(field.value) : undefined;
}

/** The same for a field that can be left blank, which gives null. @param {string} id @param {Limits} [limits] */
export function numberOrBlank(id, limits = {}) {
  const field = document.getElementById(id);
  if (field.value.trim() === '') return null;
  return field.closest('[hidden]') ? Number(field.value) : read(field, limits, true);
}
