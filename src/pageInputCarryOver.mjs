// @ts-check
/**
 * Carries what the user typed on a page across the reload that opens the
 * project their result is saved into. Kept in this tab's session storage, read
 * once, and ignored when it is old or for another page or project.
 */
import { readProjectSessionValue, removeProjectSessionValue, writeProjectSessionValue } from '../projectStorage.js';

const CARRY_KEY = 'ctrCarriedPageInputs';
export const CARRY_MAX_AGE_MS = 5 * 60 * 1000;

const FIELDS = 'input,select,textarea';
// The reviewer's note and controls the page marks as display-only are not study inputs.
const NOT_STUDY_INPUTS = '.study-review-panel,[data-study-lifecycle-ignore]';
const SKIPPED_TYPES = new Set(['file', 'password', 'hidden', 'button', 'submit', 'reset', 'image', 'search']);
const CHECKED_TYPES = new Set(['checkbox', 'radio']);

/** @typedef {{key: string, value: string|boolean}} CarriedField */
/** @typedef {{page: string, project: string, savedAt: number, fields: CarriedField[], studyKeys: string[], changedStudyKeys: string[]}} CarriedInputs */

/** The page's fields by id, or by their place among the ones like them in rows the user added. */
function fieldsByKey(root) {
  const counts = new Map();
  /** @type {Map<string, any>} */
  const fields = new Map();
  [...root.querySelectorAll(FIELDS)].forEach(field => {
    if (SKIPPED_TYPES.has(field.type) || field.closest(NOT_STUDY_INPUTS)) return;
    const kind = field.id ? `#${field.id}` : `${field.tagName}|${field.name || ''}|${field.className || ''}|${field.type === 'radio' ? field.value : ''}`;
    const place = counts.get(kind) || 0;
    counts.set(kind, place + 1);
    fields.set(`${kind}|${place}`, field);
  });
  return fields;
}

const readField = field => (CHECKED_TYPES.has(field.type) ? field.checked === true : field.value);
const canHold = (field, value) => field.tagName !== 'SELECT' || [...field.options].some(option => option.value === value);

function writeField(field, value) {
  if (CHECKED_TYPES.has(field.type)) field.checked = value === true;
  else field.value = value;
}

/** @returns {CarriedField[]} */
export function readPageInputs(root) {
  return [...fieldsByKey(root)].map(([key, field]) => ({ key, value: readField(field) }));
}

/**
 * Put typed values back. The page is told about each one that differs, so it
 * shows the right sections and knows the value was typed; that can change other
 * fields, so every value is then set once more without telling it.
 * @param {any} root
 * @param {CarriedField[]} saved
 */
export function writePageInputs(root, saved) {
  saved.forEach(({ key, value }) => {
    const field = fieldsByKey(root).get(key);
    if (!field || readField(field) === value || !canHold(field, value)) return;
    writeField(field, value);
    ['input', 'change'].forEach(type => field.dispatchEvent(new Event(type, { bubbles: true })));
  });
  const fields = fieldsByKey(root);
  saved.forEach(({ key, value }) => {
    const field = fields.get(key);
    if (field && canHold(field, value)) writeField(field, value);
  });
}

/** @param {Omit<CarriedInputs, 'savedAt'>} carried */
export function stashPageInputs(carried, now = Date.now()) {
  writeProjectSessionValue(CARRY_KEY, { ...carried, savedAt: now });
}

/**
 * Take the carried inputs, if they are this page's and this project's. They
 * are removed either way.
 * @param {{page: string, project: string}} where
 * @returns {CarriedInputs|null}
 */
export function takePageInputs({ page, project }, now = Date.now()) {
  const carried = readProjectSessionValue(CARRY_KEY, null);
  if (carried === null) return null;
  removeProjectSessionValue(CARRY_KEY);
  const age = now - Number(carried?.savedAt);
  if (!(age >= 0 && age <= CARRY_MAX_AGE_MS)) return null;
  if (carried.page !== page || carried.project !== project || !Array.isArray(carried.fields)) return null;
  return carried;
}
