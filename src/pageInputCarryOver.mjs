// @ts-check
/**
 * Carries what the user typed on a page across the reload that opens the
 * project their result is saved into. Kept in this tab's session storage, read
 * once, and ignored when it is old or for another page or project.
 */
import { readProjectSessionValue, removeProjectSessionValue, writeProjectSessionValue } from '../projectStorage.js';
import { readRowCounts, writeRowCounts } from './pageInputRows.mjs';

const CARRY_KEY = 'ctrCarriedPageInputs';
export const CARRY_MAX_AGE_MS = 5 * 60 * 1000;

const FIELDS = 'input,select,textarea';
// The reviewer's note, links to other pages and controls the page marks as display-only are not study inputs.
const NOT_STUDY_INPUTS = 'nav,.study-review-panel,[data-study-lifecycle-ignore],[data-project-records]';
// Buttons that say what the fields mean, such as metres or feet. Pressed before the fields are filled.
const CHOICE_BUTTONS = '[data-carried-choice]';
const SKIPPED_TYPES = new Set(['file', 'password', 'hidden', 'button', 'submit', 'reset', 'image', 'search']);
const CHECKED_TYPES = new Set(['checkbox', 'radio']);

/** @typedef {{key: string, value: string|boolean, linked?: boolean}} CarriedField `linked`: the page took it from the project, nobody typed it. */
/** @typedef {{page: string, project: string, savedAt: number, fields: CarriedField[], studyKeys: string[]}} CarriedInputs */

/** The page's fields by id, or by their place among the ones like them in rows the user added. */
function fieldsByKey(root) {
  const counts = new Map();
  /** @type {Map<string, any>} */
  const fields = new Map();
  [...root.querySelectorAll(FIELDS)].forEach(field => {
    if (SKIPPED_TYPES.has(field.type) || field.closest(NOT_STUDY_INPUTS)) return;
    // A row of a project record, such as a motor, is known by that record, not by its place in the table.
    const record = field.dataset?.id || field.closest('[data-id]')?.dataset.id;
    const kind = field.id ? `#${field.id}` : `${record ? `${record}|` : ''}${field.tagName}|${field.name || ''}|${field.className || ''}|${field.type === 'radio' ? field.value : ''}`;
    const place = counts.get(kind) || 0;
    counts.set(kind, place + 1);
    fields.set(`${kind}|${place}`, field);
  });
  return fields;
}

/** The page's field a carried value belongs to, or null. */
export const findPageField = (root, key) => fieldsByKey(root).get(key) || null;

const readField = field => (CHECKED_TYPES.has(field.type) ? field.checked === true : field.value);
const canHold = (field, value) => field.tagName !== 'SELECT' || [...field.options].some(option => option.value === value);

function writeField(field, value) {
  if (CHECKED_TYPES.has(field.type)) field.checked = value === true;
  else field.value = value;
}

// Set by src/components/projectInputBinding.js, valueSourceTag.js and siteDataStrip.js. A field the user changed reads "override" or "typed".
const isLinked = field => field.dataset?.projectInputState === 'linked' || ['project', 'study'].includes(field.dataset?.valueState) || field.dataset?.siteState === 'project';

const isPressed = button => button.getAttribute('aria-pressed') === 'true';

/** @returns {CarriedField[]} */
export function readPageInputs(root) {
  const choices = [...root.querySelectorAll(CHOICE_BUTTONS)].filter(isPressed)
    .map(button => ({ key: `choice|${button.dataset.carriedChoice}`, value: true }));
  return [
    ...choices,
    ...readRowCounts(root),
    ...[...fieldsByKey(root)].map(([key, field]) => ({ key, value: readField(field), ...(isLinked(field) ? { linked: true } : {}) }))
  ];
}

/** Leave out rows the page now has more or fewer of: their places no longer match. */
function matchingFields(root, saved) {
  const fields = fieldsByKey(root);
  const kindOf = key => key.slice(0, key.lastIndexOf('|'));
  const count = keys => keys.reduce((counts, key) => counts.set(kindOf(key), (counts.get(kindOf(key)) || 0) + 1), new Map());
  const now = count([...fields.keys()]);
  const then = count(saved.map(entry => entry.key));
  return saved
    .filter(({ key }) => fields.has(key) && now.get(kindOf(key)) === then.get(kindOf(key)))
    .map(({ key, value, linked }) => ({ field: fields.get(key), value, linked }))
    // A value the page takes from the project shows what the project holds now.
    .filter(({ field, value, linked }) => canHold(field, value) && !(linked && isLinked(field)));
}

/**
 * Put typed values back. The page is told about each one that differs, so it
 * shows the right sections and knows the value was typed; that can change other
 * fields, so every value is then set once more without telling it.
 * @param {any} root
 * @param {CarriedField[]} saved
 */
export function writePageInputs(root, saved) {
  const pressed = new Set(saved.map(entry => entry.key));
  [...root.querySelectorAll(CHOICE_BUTTONS)]
    .filter(button => pressed.has(`choice|${button.dataset.carriedChoice}`) && !isPressed(button))
    .forEach(button => button.click());
  writeRowCounts(root, saved);
  matchingFields(root, saved).forEach(({ field, value }) => {
    if (readField(field) === value) return;
    writeField(field, value);
    ['input', 'change'].forEach(type => field.dispatchEvent(new Event(type, { bubbles: true })));
  });
  matchingFields(root, saved).forEach(({ field, value }) => writeField(field, value));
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
