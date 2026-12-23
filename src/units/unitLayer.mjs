/**
 * Shows a page in the units the person chose, while every value stays in its base unit.
 *
 * A page declares what is measured; it never converts:
 *   <label for="span">Span (ft)</label>
 *   <input id="span" data-base-unit="ft">       a field: shows m, but field.value is still in ft
 *   <th data-base-unit="lb/ft">Load (lb/ft)</th> a column: its heading, cells and fields
 *   <td data-base-unit="ft">12.5 ft</td>         shown text with one unit
 *   <p data-units-text="ft psf">...</p>          a sentence: numbers followed by those units
 *   <pre data-units-skip>                        left as written, such as a worked formula
 *   <p data-units-only="metric">                 shown in one system only
 *   <select data-size-name="conductor">          a size that is a name (see sizeNames.mjs)
 *
 * Why calculations can't see a converted number: a converted field gets its own `value`, `min`, `max`
 * and `valueAsNumber`, which read and take base units. Page scripts, the study lifecycle, saved
 * inputs, share links and tests all read `field.value`, so none of them needs to know. FormData is
 * put right on the form's "formdata" event.
 *
 * Fail safe: a field is converted only when the unit written beside it can change with it. Anything
 * else (no declaration, no unit in the label, an unknown unit) keeps its base number and base unit.
 */
import units, { getUnitSystem } from '../../units.js';
import { convert, isUnit, kindOf, shownUnit, tidy, unitOf } from './unitTable.mjs';
import { hasLongNumber, shortenNumbers } from './longNumbers.mjs';
import { convertLabel, convertSpokenLabel, convertText, hasUnitWord, parseUnitList } from './unitText.mjs';

export const UNITS_CHANGED_EVENT = 'ctr:units-changed';

const DECLARED = '[data-base-unit],[data-units-text],[data-size-name]';
const FIELDS = 'input,select,textarea';
const NOT_TEXT = 'button,select,textarea,script,style,.helpBtn,.help-icon,.tooltip,[data-units-skip],[data-units-only]';
const LIMITS = ['min', 'max'];
const SPOKEN = ['aria-label', 'title'];

/** @type {WeakMap<object, any>} */
const fieldStates = new WeakMap();
/** @type {WeakMap<object, {base: string, shown: string}>} */
const textStates = new WeakMap();
const warned = new WeakSet();
/** Hints and the units of the fields they belong to. @type {WeakMap<object, Set<string>>} */
const hintUnits = new WeakMap();
/** What a named size is called in metric, from sizeNames.mjs. @type {Record<string, (text: string) => string>} */
const sizeNames = {};
const listeners = new Set();
let observer = null;
let shownSystem = '';
/** Whether a table holds a long number, for one sweep. @type {WeakMap<object, boolean>} */
let longTables = new WeakMap();
/** Nothing has been converted yet, so parts already in their base unit need no work. */
let untouched = true;

const byId = id => (id ? document.getElementById(id) : null);
const splitUnit = text => { const [base, other = ''] = String(text).trim().split('>'); return { base, other }; };
const isField = element => /^(input|select|textarea)$/i.test(element?.tagName || '');

// --- Text ---------------------------------------------------------------

/** Every text node of an element, leaving out controls, help bubbles and parts declared themselves. */
function textNodes(element, found = []) {
  element.childNodes.forEach(node => {
    if (node.nodeType === 3) found.push(node);
    else if (node.nodeType === 1 && !node.matches(NOT_TEXT) && !node.matches(DECLARED)) textNodes(node, found);
  });
  return found;
}

/** Put a converted text in place, and remember the page's own words. New words from the page win. */
function showText(node, change) {
  const now = node.textContent;
  const state = textStates.get(node);
  const base = state && state.shown === now ? state.base : now;
  const shown = change(base) ?? base;
  if (shown === base) textStates.delete(node);
  else textStates.set(node, { base, shown });
  if (shown !== now) node.textContent = shown;
}

const baseTextOf = node => {
  const state = textStates.get(node);
  return state && state.shown === node.textContent ? state.base : node.textContent;
};

/** The words of a text node as the page wrote them, in base units, whatever is on screen. */
export const writtenText = node => baseTextOf(node);

/** An attribute that is read aloud or shown as a hint, kept in a data attribute while it is converted. */
function showAttribute(element, name, change) {
  const now = element.getAttribute(name);
  if (now === null) return;
  const key = `ctrUnits:${name}`;
  const states = textStates.get(element) || {};
  const base = states[key]?.shown === now ? states[key].base : now;
  const shown = change(base) ?? base;
  states[key] = { base, shown };
  textStates.set(element, states);
  if (shown !== now) element.setAttribute(name, shown);
}

/** Shown text with one unit. Numbers with no unit beside them convert only when none has one. */
function convertDeclaredText(element, base, other, system) {
  const target = shownUnit(base, system, other);
  const exact = element.dataset.baseValue;
  if (exact !== undefined && element.childElementCount === 0) {
    const digits = element.dataset.digits === undefined ? undefined : Number(element.dataset.digits);
    const text = formatMeasure(exact === '' ? NaN : Number(exact), base, { digits, other, label: element.dataset.unitHidden === undefined, system });
    if (element.textContent !== text) element.textContent = text;
    return;
  }
  const nodes = textNodes(element);
  const unitBesideNumber = nodes.some(node => /\d/.test(baseTextOf(node)) && hasUnitWord(baseTextOf(node), base));
  nodes.forEach(node => showText(node, text => (target === base ? text
    : convertText(text, [other ? `${base}>${other}` : base], system, { bare: !unitBesideNumber }))));
}

function convertSentence(element, list, system) {
  // A table in a results box may declare its own columns. Their cells are converted there, and only there: changed
  // here as well, each would undo the other without end.
  const columns = new Set([...element.querySelectorAll('thead th[data-base-unit]')].flatMap(th => columnCells(th)));
  // The same goes for any part inside that says its own unit.
  const own = node => {
    const part = node.parentElement?.closest(DECLARED);
    return (!part || part === element || !element.contains(part)) && !(columns.size && columns.has(node.parentElement?.closest('td,th')));
  };
  const change = text => convertText(text, list, system, { labels: false });
  textNodes(element).filter(own).forEach(node => showText(node, change));
  // What a drawing or a bar says to a screen reader, or on a hint, changes with the words that are seen.
  element.querySelectorAll(SPOKEN.map(name => `[${name}]`).join(',')).forEach(part => {
    if (part.closest(DECLARED) !== element || isField(part) || part.closest('[data-units-skip],[data-units-only]')) return;
    SPOKEN.forEach(name => showAttribute(part, name, change));
  });
}

/** A size that is a name keeps it. In metric its other name stands beside it. */
function nameSizes(element, system) {
  const inMetric = sizeNames[element.dataset.sizeName];
  const nodes = element.localName === 'select' ? [...element.options].flatMap(option => textNodes(option)) : textNodes(element);
  if (inMetric) nodes.forEach(node => showText(node, text => (system === 'metric' && text.trim() ? inMetric(text) : text)));
}

/** sizeNames.mjs registers itself here, so that only pages with such sizes load it. */
export function registerSizeNames(names) {
  Object.assign(sizeNames, names);
  if (observer) refreshUnits();
}

// --- Fields -------------------------------------------------------------

const nativeProperty = (element, name) => {
  for (let proto = Object.getPrototypeOf(element); proto; proto = Object.getPrototypeOf(proto)) {
    const property = Object.getOwnPropertyDescriptor(proto, name);
    if (property) return property;
  }
  return null;
};

const sixDigits = value => String(Number(value.toPrecision(6)));
/** Round a limit outward to the digits a field shows, so the limit itself can be typed. */
function limitText(value, name) {
  const shown = Number(sixDigits(value));
  if (name === 'min' ? shown <= value : shown >= value) return String(shown);
  const step = 10 ** (Math.floor(Math.log10(Math.abs(value))) - 5);
  return String(Number((shown + (name === 'min' ? -step : step)).toPrecision(6)));
}

const LIST_NUMBER = /[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g;

/**
 * A number as a person would write it: 44.2 and not 44.196. The field keeps the exact value until somebody types in it.
 * The figure a page starts with is round in its own unit, so three digits say all there is. Others get four.
 */
function shownNumber(state, base) {
  const { element, limits } = state;
  const value = convert(base, state.base, state.unit);
  const starting = element.id && String(base) === startingValue(element) && !element.closest('table');
  const whole = Math.abs(value) >= 1 ? Math.floor(Math.log10(Math.abs(value))) + 1 : 0;
  const short = Number(value.toPrecision(Math.max(starting ? 3 : 4, whole)));
  // Rounded past its own limit, a good value would be marked as wrong.
  const outside = short < Number(limits.min?.shown ?? -Infinity) || short > Number(limits.max?.shown ?? Infinity);
  return outside ? sixDigits(value) : String(short);
}

/** Base text to shown text. Text that isn't a number is shown as it is. */
function toShown(state, text) {
  if (state.unit === state.base) return shortenNumbers(text);
  if (state.list) return text.replace(LIST_NUMBER, number => shownNumber(state, Number(number)));
  const number = text.trim() === '' ? NaN : Number(text);
  return Number.isFinite(number) ? shownNumber(state, number) : text;
}

/** Typed text to base text. Text with a number the layer can't place reads as empty, never as base. */
function toBase(state, text) {
  const trimmed = text.trim();
  if (trimmed === '' || state.unit === state.base) return text;
  const change = number => String(convert(number, state.unit, state.base));
  if (state.list) return text.replace(LIST_NUMBER, number => change(Number(number)));
  for (const name of LIMITS) if (state.limits[name] && trimmed === state.limits[name].shown) return state.limits[name].base;
  const plain = trimmed.replace(/(\d),(?=\d{3}\b)/g, '$1');
  if (Number.isFinite(Number(plain))) return change(Number(plain));
  const withUnit = /^([-+]?[\d.]+(?:[eE][-+]?\d+)?)\s*(\D.*)$/.exec(plain);
  if (withUnit && Number.isFinite(Number(withUnit[1]))) {
    if (unitOf(state.unit).aliases.includes(withUnit[2])) return change(Number(withUnit[1]));
    if (unitOf(state.base).aliases.includes(withUnit[2])) return withUnit[1];
  }
  return /\d/.test(trimmed) ? '' : text;
}

const startingValue = element => element.defaultValue ?? element.getAttribute('value') ?? '';

/** What the field holds, in base units, whatever is on screen. */
function readBase(state) {
  const native = state.native.get.call(state.element);
  if (native === state.shownText) return state.baseText;
  // form.reset() puts the page's own starting value back, which is in base units.
  if (state.resetting && native === startingValue(state.element)) return native;
  return toBase(state, native);
}

function writeBase(state, value) {
  const text = value === null || value === undefined ? '' : String(value);
  // Setting what it already holds must not disturb what is being typed.
  if (!state.resetting && text === readBase(state) && state.shownText !== null) return;
  state.native.set.call(state.element, toShown(state, text));
  state.shownText = state.native.get.call(state.element);
  // A number box empties itself when it is given something that isn't a number.
  state.baseText = state.shownText === '' ? '' : text;
}

function showLimits(state) {
  const { element } = state;
  for (const name of state.unit === state.base ? [] : LIMITS) {
    const now = element.getAttribute(name);
    const known = state.limits[name];
    const base = known && known.shown === now ? known.base : now;
    if (base === null || base === '' || !Number.isFinite(Number(base))) { delete state.limits[name]; continue; }
    const shown = limitText(convert(Number(base), state.base, state.unit), name);
    state.limits[name] = { base, shown };
    if (now !== shown) element.setAttribute(name, shown);
  }
  // A step in feet makes no sense in metres, and would mark good values as wrong.
  const step = element.getAttribute('step');
  if (step !== 'any') { state.step = step; element.setAttribute('step', 'any'); }
}

/** Give the field its base-unit `value`, `valueAsNumber`, `min` and `max`. */
function takeOver(element, base, unit) {
  const state = {
    element, base, unit, native: nativeProperty(element, 'value'), list: element.dataset.baseList !== undefined,
    shownText: null, baseText: '', limits: {}, step: undefined, resetting: false, removed: {}
  };
  if (!state.native?.get || !state.native?.set) return null;
  const start = state.native.get.call(element);
  Object.defineProperty(element, 'value', { configurable: true, enumerable: true, get: () => readBase(state), set: value => writeBase(state, value) });
  Object.defineProperty(element, 'valueAsNumber', {
    configurable: true, enumerable: true,
    get: () => (readBase(state).trim() === '' ? NaN : Number(readBase(state))),
    set: value => writeBase(state, Number.isNaN(value) ? '' : value)
  });
  LIMITS.forEach(name => Object.defineProperty(element, name, {
    configurable: true, enumerable: true,
    get: () => state.limits[name]?.base ?? element.getAttribute(name) ?? '',
    set: value => { delete state.limits[name]; element.setAttribute(name, value); showLimits(state); }
  }));
  // The browser must not put a converted number back after a reload, when the unit may be another one.
  // It offers no suggestions either: those are in base units.
  for (const [name, value] of [['autocomplete', 'off'], ['list', null]]) {
    state.removed[name] = element.getAttribute(name);
    if (value === null) element.removeAttribute(name); else element.setAttribute(name, value);
  }
  fieldStates.set(element, state);
  showLimits(state);
  state.shownText = null;
  state.native.set.call(element, toShown(state, start));
  state.shownText = state.native.get.call(element);
  state.baseText = start;
  return state;
}

/** Back to an ordinary field that holds and shows the base number. */
function release(element) {
  const state = fieldStates.get(element);
  if (!state) return;
  const text = readBase(state);
  fieldStates.delete(element);
  ['value', 'valueAsNumber', ...LIMITS].forEach(name => delete element[name]);
  LIMITS.forEach(name => { if (state.limits[name]) element.setAttribute(name, state.limits[name].base); });
  if (state.step !== undefined) { if (state.step === null) element.removeAttribute('step'); else element.setAttribute('step', state.step); }
  Object.entries(state.removed).forEach(([name, value]) => { if (value === null) element.removeAttribute(name); else element.setAttribute(name, value); });
  state.native.set.call(element, text);
}

/** The places that say which unit a field is in. */
function labelHosts(field, column) {
  const hosts = [];
  const add = element => { if (element && !hosts.includes(element)) hosts.push(element); };
  if (field.dataset.unitLabel) field.dataset.unitLabel.split(/\s+/).forEach(id => add(byId(id)));
  if (field.labels) [...field.labels].forEach(add);
  else {
    if (field.id) document.querySelectorAll(`label[for="${field.id}"]`).forEach(add);
    add(field.closest('label'));
  }
  const next = field.nextElementSibling;
  if (next?.matches('.field-unit,.unit-suffix,.input-unit')) add(next);
  add(column && headingOf(column));
  return hosts;
}

/** A column heading may hold sort and filter buttons. Its own words are in one of these. */
const headingOf = th => th.querySelector('.header-label,.tray-column-label,.sort-label,[data-unit-heading]') || th;

/** Text of a label that belongs to the field, not a hint or another field inside the label. */
const labelNodes = host => textNodes(host).filter(node => {
  const hint = node.parentElement?.closest('.field-hint');
  return !hint || !host.contains(hint) || hint === host;
});

function convertField(field, base, other, column, system) {
  const unit = shownUnit(base, system, other);
  const hosts = labelHosts(field, column);
  const spec = other ? `${base}>${other}` : base;
  const nodes = hosts.flatMap(labelNodes).filter(node => convertLabel(baseTextOf(node), base, unit === base ? base : unit) !== null);
  const state = fieldStates.get(field);
  // A field in its own unit is only taken over while it holds more digits than anybody typed.
  if (state && (state.unit !== unit || !nodes.length || (unit === base && !state.resetting && !hasLongNumber(readBase(state))))) release(field);
  if (!nodes.length) {
    if (!warned.has(field)) {
      warned.add(field);
      console.warn(`Units: the ${base} of ${field.id || field.name || field.className || 'a field'} isn't written in its label, so it stays in ${base}.`);
    }
    return;
  }
  if (field.localName === 'select') convertOptions(field, base, unit, system);
  else if (unit !== base && !fieldStates.has(field)) {
    if (!takeOver(field, base, unit)) return;
  } else if (fieldStates.has(field)) {
    const known = fieldStates.get(field);
    showLimits(known);
    refreshNative(known);
  } else if (hasLongNumber(field.value)) takeOver(field, base, base);
  nodes.forEach(node => showText(node, text => (unit === base ? text : convertLabel(text, base, unit))));
  const change = text => (unit === base ? text : convertSpokenLabel(text, base, unit));
  showAttribute(field, 'aria-label', change);
  showAttribute(field, 'title', text => (unit === base ? text : convertText(text, spec, system)));
  showAttribute(field, 'placeholder', text => (unit === base ? text : convertLabel(text, base, unit) ?? convertText(text, spec, system, { bare: true })));
  [...(field.getAttribute('aria-describedby') || '').split(/\s+/).map(byId), ...hosts.filter(host => host.localName === 'label').flatMap(host => [...host.querySelectorAll('.field-hint')])]
    .filter(hint => hint && !hint.matches(DECLARED) && !hint.matches('[data-units-skip]'))
    .forEach(hint => {
      if (!hintUnits.has(hint)) hintUnits.set(hint, new Set());
      convertSentence(hint, [...hintUnits.get(hint).add(spec)], system);
    });
}

/** After a reset the browser shows the page's own starting value: show it in the chosen unit. */
function refreshNative(state) {
  if (!state.resetting) return;
  const text = readBase(state);
  state.resetting = false;
  state.shownText = null;
  writeBase(state, text);
}

/** A list of sizes keeps its base values. Each choice shows the converted size, then the size by name. */
function convertOptions(select, base, unit, system) {
  [...select.options].forEach(option => option.childNodes.forEach(node => {
    if (node.nodeType !== 3) return;
    showText(node, text => {
      if (unit === base) return text;
      // Only a size and nothing else, or a size with its unit: "24", "24 in". Never the 3 in "3C #12 AWG".
      const written = hasUnitWord(text, base);
      if (!written && !/^\s*[\d.]+(?:[- ]?\d+\/\d+)?\s*$/.test(text)) return text;
      const converted = convertText(text, base, system, { bare: true });
      if (converted === text) return text;
      return written ? `${converted} (${text.trim()})` : `${converted} (${text.trim()} ${unitOf(base).label})`;
    });
  }));
}

// --- Columns ------------------------------------------------------------

const spanOf = cell => Number(cell.getAttribute('colspan')) || 1;
function columnOf(cell) {
  let index = 0;
  for (const other of cell.parentElement.children) {
    if (other === cell) return index;
    index += spanOf(other);
  }
  return -1;
}
function cellAt(row, column) {
  let index = 0;
  for (const cell of row.children) {
    if (index === column) return spanOf(cell) === 1 ? cell : null;
    index += spanOf(cell);
    if (index > column) return null;
  }
  return null;
}

/** The cells under a heading, without those that say or keep their own unit. `rows` are the ones to look at, all when left out. */
function columnCells(th, rows = null) {
  const table = th.closest('table');
  if (!table) return [];
  const column = columnOf(th);
  const key = th.dataset.columnKey;
  return [...(rows || table.querySelectorAll('tbody tr, tfoot tr'))].filter(row => row.closest('table') === table)
    // Headings above a group of columns shift the count, so tables that name their columns go by the name.
    .map(row => (key ? [...row.children].find(item => item.dataset.columnKey === key) : cellAt(row, column)))
    .filter(cell => cell && !cell.hasAttribute('data-base-unit') && !cell.hasAttribute('data-units-skip'));
}

function convertColumn(th, base, other, system, rows = null) {
  const unit = shownUnit(base, system, other);
  const nodes = labelNodes(headingOf(th)).filter(node => convertLabel(baseTextOf(node), base, unit) !== null);
  // Cells with a unit of their own can be converted without the heading saying it.
  if (!th.closest('table')) return;
  const heading = nodes.length > 0;
  columnCells(th, rows).forEach(cell => {
    const fields = cell.querySelectorAll(FIELDS);
    fields.forEach(field => { if (!field.dataset.baseUnit && !field.closest('[data-units-skip]') && !/^(checkbox|radio|button|hidden)$/.test(field.type)) convertField(field, base, other, th, system); });
    if (fields.length) return;
    if (heading || textNodes(cell).some(node => hasUnitWord(baseTextOf(node), base))) convertDeclaredText(cell, base, other, system);
  });
  const relabel = text => (unit === base ? text : convertLabel(text, base, unit));
  nodes.forEach(node => showText(node, relabel));
  th.querySelectorAll('button[aria-label]').forEach(button => showAttribute(button, 'aria-label', relabel));
}

// --- Sweep --------------------------------------------------------------

function declaredIn(root) {
  const list = [...root.querySelectorAll(DECLARED)];
  if (root.nodeType === 1 && root.matches(DECLARED)) list.unshift(root);
  return list;
}

/** True when a part has never been converted and shows its own unit now, as every page does in its usual units. */
const isAsWritten = (element, system) => untouched && (element.dataset.sizeName === undefined || system === 'imperial') && [element.dataset.baseUnit, ...(element.dataset.unitsText || '').split(/\s+/)]
  .filter(Boolean).map(splitUnit).every(({ base, other }) => isUnit(base) && shownUnit(base, system, other) === base);

const ONLY = '[data-units-only]';
/** A note about units may belong to one system. */
function showForSystem(root, system) {
  const parts = [...root.querySelectorAll(ONLY)];
  if (root.nodeType === 1 && root.matches(ONLY)) parts.push(root);
  parts.forEach(part => { part.hidden = part.dataset.unitsOnly !== system; });
}

/** The long numbers of a part that is in its own unit already. A heading looks through its table once in each sweep. */
function shortenIn(element, system, rows) {
  if (element.dataset.baseUnit === undefined) return;
  const { base, other } = splitUnit(element.dataset.baseUnit);
  if (isField(element)) { if (hasLongNumber(element.value)) convertField(element, base, other, null, system); return; }
  const table = element.localName === 'th' && element.closest('thead') ? element.closest('table') : null;
  if (!table) return;
  const longIn = part => [...part.querySelectorAll('input')].some(field => hasLongNumber(field.value));
  if (!rows && !longTables.has(table)) longTables.set(table, longIn(table));
  if (rows ? ![...rows].some(longIn) : !longTables.get(table)) return;
  columnCells(element, rows).forEach(cell => cell.querySelectorAll('input').forEach(field => {
    if (!field.dataset.baseUnit && !field.closest('[data-units-skip]') && hasLongNumber(field.value)) convertField(field, base, other, element, system);
  }));
}

/** `rows` are the changed rows of a heading's table, so that one cell of a long schedule doesn't bring all of it along. */
function applyTo(element, system, rows = null) {
  if (isAsWritten(element, system)) { shortenIn(element, system, rows); return; }
  untouched = false;
  if (element.dataset.sizeName !== undefined) nameSizes(element, system);
  if (element.dataset.unitsText !== undefined) convertSentence(element, element.dataset.unitsText, system);
  if (element.dataset.baseUnit === undefined) return;
  const { base, other } = splitUnit(element.dataset.baseUnit);
  if (!isUnit(base)) {
    if (!warned.has(element)) { warned.add(element); console.warn(`Units: "${base}" is not in src/units/unitTable.mjs, so this part keeps its unit.`); }
    return;
  }
  if (isField(element)) convertField(element, base, other, null, system);
  else if (element.localName === 'th' && element.closest('thead')) convertColumn(element, base, other, system, rows);
  else convertDeclaredText(element, base, other, system);
}

/** Bring everything declared on the page to the chosen unit. Safe to call at any time. */
export function refreshUnits(root = document) {
  const system = getUnitSystem();
  shownSystem = system;
  longTables = new WeakMap();
  showForSystem(root, system);
  declaredIn(root).forEach(element => {
    try { applyTo(element, system); } catch (error) { console.warn('Units: this part keeps its unit.', error); }
  });
  observer?.takeRecords?.();
  describeUse();
}

// --- The Units control ----------------------------------------------------

/** What the page's Units control changes, in words: ["lengths", "forces"]. */
export function unitsUsedHere(root = document) {
  const used = new Set();
  root.querySelectorAll('[data-units-used]').forEach(element => element.dataset.unitsUsed.split(',').forEach(text => text.trim() && used.add(text.trim())));
  declaredIn(root).forEach(element => {
    const list = [element.dataset.baseUnit ? splitUnit(element.dataset.baseUnit).base : '', ...(element.dataset.unitsText || '').split(/\s+/).map(text => splitUnit(text).base)];
    list.filter(isUnit).filter(key => unitOf(key).other !== key).forEach(key => used.add(unitOf(key).quantity));
  });
  if (root.querySelector('[data-size-name]')) used.add('metric size names');
  // One word for both, because a person reads them as the same thing.
  if (used.delete('temperature differences')) used.add('temperatures');
  return [...used];
}

const listWords = words => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);

/** Show the Units control only where it does something, and say what. */
function describeUse() {
  const select = byId('unit-select');
  const label = select?.closest('label');
  if (!label) return;
  const used = unitsUsedHere();
  label.hidden = used.length === 0;
  let note = byId('unit-select-note');
  if (!used.length) { if (note) note.hidden = true; return; }
  if (!note) {
    note = document.createElement('span');
    note.id = 'unit-select-note';
    note.className = 'settings-menu__section-description';
    label.insertAdjacentElement('afterend', note);
    select.setAttribute('aria-describedby', note.id);
  }
  note.hidden = false;
  const text = `Changes the ${listWords(used)} on this page. Saved values and results stay the same.`;
  if (note.textContent !== text) note.textContent = text;
}

// --- Start ----------------------------------------------------------------

/** Tables where something changed need their columns looked at again; other changes only their own part. */
function handleMutations(records) {
  const system = getUnitSystem();
  const parts = new Set();
  /** Tables with changed rows. null stands for the whole table. @type {Map<any, Set<any> | null>} */
  const tables = new Map();
  for (const { target, addedNodes } of records) {
    const element = target.nodeType === 1 ? target : target.parentElement;
    if (!element?.isConnected) continue;
    // The label of a field was written again, or a declared text changed.
    const holder = element.closest(DECLARED);
    if (holder) parts.add(holder);
    const label = element.closest('label');
    const field = label && ((label.getAttribute('for') && byId(label.getAttribute('for'))) || label.querySelector('[data-base-unit]'));
    if (field?.dataset?.baseUnit) parts.add(field);
    [...addedNodes].filter(node => node.nodeType === 1).forEach(node => {
      showForSystem(node, system);
      declaredIn(node).forEach(item => parts.add(item));
    });
    const table = element.closest('table');
    if (!table) continue;
    const row = element.closest('tbody tr, tfoot tr');
    const rows = row ? [row] : element.localName === 'tbody' ? [...addedNodes].filter(node => node.localName === 'tr') : null;
    if (!rows || tables.get(table) === null) tables.set(table, null);
    else tables.set(table, new Set([...(tables.get(table) || []), ...rows]));
  }
  const apply = (element, rows = null) => {
    try { applyTo(element, system, rows); } catch (error) { console.warn('Units: this part keeps its unit.', error); }
  };
  let columns = 0;
  tables.forEach((rows, table) => table.querySelectorAll('th[data-base-unit]').forEach(th => { columns += 1; if (!parts.has(th)) apply(th, rows); }));
  if (!parts.size && !columns) return;
  parts.forEach(element => apply(element));
  observer?.takeRecords?.();
  describeUse();
}

function handleReset(event) {
  const fields = [...(event.target?.elements || [])].map(field => fieldStates.get(field)).filter(Boolean);
  if (!fields.length) return;
  fields.forEach(state => {
    state.resetting = true;
    // "12" on screen (feet shown as metres) must not be mistaken for a starting value of "12".
    if (state.shownText !== startingValue(state.element) || !/^-?\d/.test(state.shownText)) return;
    const { shownText, baseText } = state;
    state.native.set.call(state.element, shownText.includes('.') ? `${shownText}0` : `${shownText}.0`);
    state.shownText = state.native.get.call(state.element);
    state.baseText = baseText;
  });
  setTimeout(() => fields.forEach(state => { if (fieldStates.get(state.element) === state) refreshNative(state); }), 0);
}

function handleFormData(event) {
  [...(event.target?.elements || [])].forEach(field => {
    const state = fieldStates.get(field);
    if (state && field.name && event.formData?.has(field.name)) event.formData.set(field.name, readBase(state));
  });
}

/** Start once per page. site.js calls this for every page that has the shared header. */
export function initUnitLayer() {
  if (typeof document === 'undefined' || observer || typeof MutationObserver !== 'function') return;
  observer = new MutationObserver(handleMutations);
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  document.addEventListener('reset', handleReset, true);
  document.addEventListener('formdata', handleFormData, true);
  // A page puts saved values in its fields after this start, and tells nobody. Later ones come with an event.
  globalThis.addEventListener?.('load', () => setTimeout(refreshUnits, 0));
  document.addEventListener('change', event => {
    if (!event.isTrusted && event.target?.dataset?.baseUnit && isField(event.target)) applyTo(event.target, getUnitSystem());
  }, true);
  // Back and forward show the page as it was left, maybe before the unit was changed elsewhere.
  globalThis.addEventListener?.('pageshow', event => { if (event.persisted && getUnitSystem() !== shownSystem) announceUnits(); });
  refreshUnits();
}

/** The person chose other units, here or in another tab. */
export function announceUnits() {
  refreshUnits();
  const system = getUnitSystem();
  listeners.forEach(listener => {
    try { listener(system); } catch (error) { console.error('A page could not redraw in the new units.', error); }
  });
  document.dispatchEvent(new CustomEvent(UNITS_CHANGED_EVENT, { detail: { system } }));
}

/** Choose units from a page's own switch. The Units control and every other page follow. */
export function chooseUnits(system) {
  if (system === getUnitSystem()) return;
  units.setUnitSystem(system);
  const select = byId('unit-select');
  if (select) select.value = getUnitSystem();
  announceUnits();
}

/** The text a person sees in a field, for filters and prints. Everything else reads field.value. */
export function shownValueOf(field) {
  const state = fieldStates.get(field);
  return state ? state.native.get.call(field) : field?.value ?? '';
}

/** "Start X" with base unit "ft" is "Start X (ft)". A title that already says the unit stays as it is. */
export function titleWithUnit(title, base) {
  if (!title || !base || !isUnit(splitUnit(base).base)) return title;
  const unit = splitUnit(base).base;
  return convertLabel(title, unit, unit) === null ? `${title} (${unitOf(unit).label})` : title;
}

// --- For page scripts -------------------------------------------------------

/** Call back when the unit changes, for charts and drawings. Returns a function that stops it. */
export function onUnitsChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * A base value as { value, label, text } in the chosen unit.
 * `digits` are the decimals the page uses for the base unit; the converted number is never coarser.
 * @param {number} value @param {string} base unit key
 * @param {{ digits?: number, other?: string, system?: string }} [options]
 */
export function measure(value, base, { digits, other = '', system = getUnitSystem() } = {}) {
  const unit = shownUnit(base, system, other);
  const label = unitOf(unit).label;
  const number = value === null || value === '' ? NaN : Number(value);
  if (!Number.isFinite(number)) return { value: NaN, label, text: '—' };
  const shown = convert(number, base, unit);
  if (unit === base) return { value: shown, label, text: digits === undefined ? String(tidy(shown)) : shown.toFixed(digits) };
  // As fine as the base number, give or take. A degree is a degree: 104.0 °F is 40.0 °C.
  const finer = /^temperature/.test(kindOf(base)) ? 0 : Math.log10(unitOf(base).si / unitOf(unit).si);
  const step = Math.max(0, Math.ceil((digits ?? 2) - finer - 1e-9));
  const text = shown.toFixed(digits === 0 && Math.abs(shown) >= 100 ? 0 : step);
  return { value: shown, label, text: /^-0(\.0+)?$/.test(text) ? text.slice(1) : text };
}

/** "12.5 ft" or "3.81 m". For messages, chart labels, printed reports. */
export function formatMeasure(value, base, { label = true, ...options } = {}) {
  const shown = measure(value, base, options);
  return label && shown.text !== '—' ? `${shown.text} ${shown.label}` : shown.text;
}

/** The unit word to write beside a base value now: "ft" or "m". */
export const unitLabel = (base, other = '') => unitOf(shownUnit(base, getUnitSystem(), other)).label;

/** Markup that shows a base value and changes by itself when the unit does. */
export function measureHtml(value, base, { digits, other = '', label = true } = {}) {
  const attributes = [`data-base-unit="${base}${other ? `&gt;${other}` : ''}"`, `data-base-value="${Number.isFinite(value) ? tidy(value) : ''}"`];
  if (digits !== undefined) attributes.push(`data-digits="${digits}"`);
  if (!label) attributes.push('data-unit-hidden');
  return `<span ${attributes.join(' ')}>${formatMeasure(value, base, { digits, other, label })}</span>`;
}

/** A sentence written in base units, in the chosen ones: inUnits('Height must be 0 ft or more.', 'ft'). */
export const inUnits = (text, list) => convertText(text, parseUnitList(list).map(({ base, other }) => (other ? `${base}>${other}` : base)), getUnitSystem());
