/**
 * Reading number fields, and saying beside a field what is wrong with it. For pages with a handful of inputs.
 *
 *   const problems = [];
 *   const kw = needNumber('p-kw', problems, 'Enter the load in kW.', value => value > 0);
 *   if (reportProblems(problems, fail)) return;
 */
import { showFieldMessage, showFieldMessages, clearFieldMessage } from './fieldMessage.js';

/** The number in a field, or null when it is blank or not a number. A blank never counts as 0. */
export function readNumber(id) {
  const raw = String(document.getElementById(id)?.value ?? '').trim();
  if (!raw) return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

/** Reads a field and notes `text` as its problem when it has no number, or one that `valid` turns down. */
export function needNumber(id, problems, text, valid = () => true) {
  const value = readNumber(id);
  if (value === null || !valid(value)) problems.push([id, text]);
  return value;
}

/**
 * Shows each problem under its field.
 * @param {Array<[string, string]>} problems field id and what to do
 * @param {((title: string, text: string) => void)|null} [fail] given while the user types: it hides the old result, and the cursor stays where it is
 * @returns {boolean} true when there was a problem
 */
export function reportProblems(problems, fail = null) {
  const list = problems.map(([id, text]) => [document.getElementById(id), text]).filter(([control]) => control);
  if (!problems.length) return false;
  if (!fail) return showFieldMessages(list);
  list.forEach(([control, text]) => showFieldMessage(control, text));
  fail('Check the inputs', problems.map(([, text]) => text).join(' '));
  return true;
}

/** Takes the messages of these fields away again. */
export const clearProblems = ids => ids.forEach(id => { const control = document.getElementById(id); if (control) clearFieldMessage(control); });
