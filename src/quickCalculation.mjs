// @ts-check
/**
 * Quick calculation: with a project open, try something on a page without
 * writing it to the project. While it is on, what the page saves is held in
 * the page's memory over the project's own values, so the page reads back what
 * it wrote and the project, its saved copy and its exports stay as they were.
 * "Save to project" writes it; leaving the page drops it.
 *
 * dataStore.mjs reads and writes through this module. The page's bundles share
 * one copy.
 */

/** Sent on `document` when the mode is switched, or when there is first something to save. */
export const QUICK_CALCULATION_EVENT = 'ctr:quick-calculation';

/** Records that hold their parts one level down: `sets` by study, `parts` by fingerprint. */
const NESTED_KEYS = new Set(['studyCases', 'studyInputRecords']);

/** Kept per browser, not per project: these are stored as always. */
const DISPLAY_KEYS = new Set(['session', 'ctrSession', 'collapsedGroups', 'units', 'theme']);

/** @typedef {{scenario: string, key: string, base: any, value: any}} HeldValue `value` is undefined for a value taken away. */

const STATE_SYMBOL = Symbol.for('cabletrayroute.quickCalculation');
const shared = /** @type {any} */ (globalThis);
/** @type {{on: boolean, paused: number, held: Map<string, HeldValue>}} */
const state = shared[STATE_SYMBOL] || { on: false, paused: 0, held: new Map() };
shared[STATE_SYMBOL] = state;

const copy = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const entryId = (scenario, key) => `${scenario}:${key}`;

function announce() {
  if (typeof document === 'undefined' || typeof document.dispatchEvent !== 'function' || typeof CustomEvent !== 'function') return;
  document.dispatchEvent(new CustomEvent(QUICK_CALCULATION_EVENT, { detail: { on: state.on, waiting: state.held.size } }));
}

export const isQuickCalculationOn = () => state.on;
/** Whether anything would be written by "Save to project". */
export const hasQuickResults = () => state.held.size > 0;

export function startQuickCalculation() {
  if (state.on) return;
  state.on = true;
  announce();
}

/** Switch it off and forget what it held. */
export function endQuickCalculation() {
  if (!state.on && !state.held.size) return;
  state.on = false;
  state.held.clear();
  announce();
}

/**
 * Read and write the project itself for a moment, as opening or saving a project must.
 * @template T
 * @param {() => T} change
 * @returns {T}
 */
export function withStoredProject(change) {
  state.paused += 1;
  try {
    return change();
  } finally {
    state.paused -= 1;
  }
}

const takesOver = key => state.on && !state.paused && !DISPLAY_KEYS.has(key);

/** Whether a value written now is held here rather than stored. */
export const holdsWrites = takesOver;

/** @returns {{value: any}|null} The page's own value for the key, or null when the stored one counts. */
export function readHeld(scenario, key) {
  if (!takesOver(key)) return null;
  const entry = state.held.get(entryId(scenario, key));
  return entry ? { value: copy(entry.value) } : null;
}

/**
 * Hold a value in place of storing it.
 * @param {string} scenario
 * @param {string} key
 * @param {any} value undefined takes the value away.
 * @param {any} stored What the project holds now.
 * @returns {boolean} Whether the page reads something else from now on.
 */
export function hold(scenario, key, value, stored) {
  const id = entryId(scenario, key);
  const entry = state.held.get(id);
  if (same(entry ? entry.value : stored, value)) return false;
  const base = entry ? entry.base : copy(stored);
  const wasEmpty = state.held.size === 0;
  if (same(base, value)) state.held.delete(id);
  else state.held.set(id, { scenario, key, base, value: copy(value) });
  if (wasEmpty !== (state.held.size === 0)) announce();
  return true;
}

/** @returns {HeldValue[]} */
export const listHeld = () => [...state.held.values()].map(copy);

/**
 * What to store for a held value now. Another tab may have changed the project
 * meanwhile: of a record such as the study results only the parts changed here
 * are replaced, so its newer results stay.
 * @param {Pick<HeldValue, 'base'|'value'> & {key?: string}} held
 * @param {any} stored What the project holds now.
 * @returns {{value: any, conflict: boolean}} `conflict` when a list was changed in both places.
 */
export const mergeHeld = ({ key, base, value }, stored) => mergeParts(base, value, stored, NESTED_KEYS.has(key || '') ? 2 : 1);

/** @param {any} base @param {any} value @param {any} stored @param {number} depth @returns {{value: any, conflict: boolean}} */
function mergeParts(base, value, stored, depth) {
  if (same(base, stored) || same(value, stored)) return { value, conflict: false };
  if (!isRecord(value) || !(isRecord(stored) || stored === undefined || stored === null) || !(isRecord(base) || base === undefined || base === null)) {
    return { value: stored, conflict: true };
  }
  const merged = { ...stored };
  [...new Set([...Object.keys(base || {}), ...Object.keys(value)])].forEach(part => {
    if (same(base?.[part], value[part])) return;
    if (depth > 1 && [value[part], merged[part]].every(isRecord)) merged[part] = mergeParts(base?.[part], value[part], merged[part], depth - 1).value;
    else if (value[part] === undefined) delete merged[part];
    else merged[part] = value[part];
  });
  return { value: merged, conflict: false };
}
