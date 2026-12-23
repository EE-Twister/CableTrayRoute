/**
 * The tag beside a field that says where its value comes from: "From Cable Schedule", "Typed here", "Default" or
 * "Missing". It is drawn from a value record (analysis/valueRecord.mjs).
 *
 * linkFieldsToProject() does the whole job for a page: it fills the fields, tags them, turns a tag to "Typed here"
 * as soon as somebody types, and offers the way back to the project's value.
 */
import { escapeHtml } from '../htmlSafety.mjs';
import { writtenText } from '../units/unitLayer.mjs';
import { hasValue, isValueRecord, typedValue, valueTagText } from '../../analysis/valueRecord.mjs';

const STYLE_ID = 'value-source-tag-styles';
/** A shape as well as a color for each state, so the tag also reads in black and white. */
const MARKS = { project: '✓', study: '✓', typed: '✎', default: '○', missing: '!' };

function ensureStyles() {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .value-source{display:inline-flex;flex-wrap:wrap;align-items:center;gap:.15rem .5rem;max-width:100%;margin:.2rem 0;font-size:var(--font-size-xs,.75rem);font-weight:400;line-height:1.35;color:var(--color-text-muted,var(--text-color))}
    /* Under its field, so that the next field starts on a line of its own. */
    :is(label,.field-row,.form-row,.form-field,.form-group,.field-group,.quick-field,.site-strip__field)>.value-source{display:flex}
    .value-source__text::before{content:attr(data-mark);display:inline-block;min-width:1em;margin-right:.25rem;font-weight:700}
    .value-source a{color:inherit;text-decoration:underline}
    .value-source button{all:unset;box-sizing:border-box;cursor:pointer;text-decoration:underline;color:var(--color-primary,var(--primary-color))}
    .value-source button:focus-visible,.value-source a:focus-visible{outline:2px solid var(--color-primary,var(--primary-color));outline-offset:2px;border-radius:2px}
    .value-source[data-state="missing"] .value-source__text{padding:0 .35rem;border-radius:var(--radius-sm,6px);background:var(--warning-bg);color:var(--warning-text)}
    .value-source[data-state="typed"] .value-source__text{font-style:italic}
    @media print{.value-source button{display:none}}
    @media (forced-colors:active){.value-source__text{border:1px solid CanvasText;padding:0 .25rem}}
  `;
  document.head.appendChild(style);
}

const HOLDER = 'label,td,.field-row,.form-row,.form-field,.form-group,.field-group,.input-group,.param-row';

/** The words of a label without its control and hints, so that a tag put inside the label isn't read as part of the name. */
function labelWords(label) {
  return [...label.childNodes]
    .filter(node => node.nodeType === 3 || !node.matches?.('input,select,textarea,button,.help-icon,.tooltip,.value-source,.field-hint,.project-input-chip,[role="status"]'))
    // In base units, so that the unit layer can change the name along with the label.
    .map(node => (node.nodeType === 3 ? writtenText(node) : node.textContent)).join(' ').replace(/\s+/g, ' ').trim();
}

function keepName(field) {
  const label = field.closest?.('label');
  if (!label || field.getAttribute('aria-label') || field.getAttribute('aria-labelledby')) return;
  const words = labelWords(label);
  if (words) field.setAttribute('aria-label', words);
}

function describeBy(field, id) {
  const ids = new Set((field.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean));
  ids.add(id);
  field.setAttribute('aria-describedby', [...ids].join(' '));
}

let count = 0;
/** What the button of each tag does now. @type {WeakMap<Element, { label: string, run: () => void }|null>} */
const actions = new WeakMap();
/** @type {WeakMap<Element, HTMLElement>} */
const tags = new WeakMap();

/** The same tag as a string, for results that are written as HTML. */
export function valueSourceTagHtml(record) {
  ensureStyles();
  const text = escapeHtml(valueTagText(record));
  const detail = record.detail ? `<span class="sr-only">. ${escapeHtml(record.detail)}</span>` : '';
  return `<span class="value-source" data-state="${record.state}"${record.detail ? ` title="${escapeHtml(record.detail)}"` : ''}><span class="value-source__text" data-mark="${MARKS[record.state] || MARKS.missing}">${record.href && record.state !== 'typed' ? `<a href="${escapeHtml(record.href)}">${text}</a>` : text}${detail}</span></span>`;
}

/** The tag of a record as an element, for tables and summaries where there is no field. */
export function createValueSourceTag(record) {
  ensureStyles();
  const tag = document.createElement('span');
  tag.className = 'value-source';
  drawTag(tag, record);
  return tag;
}

function drawTag(tag, record, action = null) {
  if (!tag.id) tag.id = `value-source-${count += 1}`;
  const words = document.createElement('span');
  words.className = 'value-source__text';
  words.id = `${tag.id}-text`;
  words.dataset.mark = MARKS[record.state] || MARKS.missing;
  const text = valueTagText(record);
  if (record.href && record.state !== 'typed') {
    const link = document.createElement('a');
    link.href = record.href;
    link.textContent = text;
    words.appendChild(link);
  } else {
    words.textContent = text;
  }
  tag.dataset.state = record.state;
  tag.title = record.detail || '';
  const parts = [words];
  if (record.detail) {
    const detail = document.createElement('span');
    // What to do about a missing value is said in full; the rest is there on hover and for screen readers.
    detail.className = record.state === 'missing' ? 'value-source__detail' : 'sr-only';
    detail.textContent = record.state === 'missing' ? record.detail : `. ${record.detail}`;
    if (record.state === 'missing') parts.push(detail); else words.appendChild(detail);
  }
  actions.set(tag, action);
  // Pressing the button makes the field report its change first, which draws the tag again. A new button would lose the press.
  const shown = [...tag.children].find(child => child.localName === 'button');
  if (shown && action && shown.textContent === action.label) {
    [...tag.childNodes].filter(node => node !== shown).forEach(node => node.remove());
    parts.forEach(part => tag.insertBefore(part, shown));
    return tag.id;
  }
  if (action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = action.label;
    button.addEventListener('click', event => { event.preventDefault(); actions.get(tag)?.run(); });
    parts.push(button);
  }
  tag.replaceChildren(...parts);
  return tag.id;
}

/**
 * Put or update the tag of one field.
 * @param {HTMLElement} field
 * @param {import('../../analysis/valueRecord.mjs').ValueRecord} record
 * @param {{ label: string, run: () => void }|null} [action] a button in the tag, such as the way back to the project's value
 */
export function showValueSource(field, record, action = null) {
  if (!field || typeof document === 'undefined' || typeof document.createElement !== 'function' || !isValueRecord(record)) return null;
  if (typeof field.closest !== 'function') return null;
  ensureStyles();
  let tag = tags.get(field);
  if (!tag) {
    keepName(field);
    tag = document.createElement('span');
    tag.className = 'value-source';
    const holder = field.closest(HOLDER);
    const wrapped = holder && holder !== field.parentElement ? field.parentElement : null;
    // Inside a unit wrapper the tag goes below the wrapper, not between the number and its unit.
    const box = wrapped && wrapped.parentElement === holder ? wrapped : field;
    // Nor between a field and the unit written beside it.
    (box.nextElementSibling?.matches?.('.field-unit') ? box.nextElementSibling : box).insertAdjacentElement('afterend', tag);
    tags.set(field, tag);
  }
  const focused = tag.contains(document.activeElement);
  describeBy(field, drawTag(tag, record, action));
  field.dataset.valueState = record.state;
  if (focused) field.focus?.();
  return tag;
}

/** Take the tag off a field again. */
export function removeValueSource(field) {
  const tag = tags.get(field);
  const said = (field?.getAttribute?.('aria-describedby') || '').split(/\s+/).filter(id => id && id !== tag?.id);
  if (tag) { if (said.length) field.setAttribute('aria-describedby', said.join(' ')); else field.removeAttribute('aria-describedby'); }
  tag?.remove();
  tags.delete(field);
  if (field?.dataset) delete field.dataset.valueState;
}

/** How values are read from and written to a field. A units layer can replace both, and gets base units. */
const fieldIO = {
  read: field => (field.type === 'checkbox' ? field.checked : field.value),
  write: (field, value) => { if (field.type === 'checkbox') field.checked = Boolean(value); else field.value = String(value); },
};
/** @param {{ read?: (field: any) => any, write?: (field: any, value: any) => void }} io */
export function useFieldIO(io) { Object.assign(fieldIO, io); }

const isBlank = value => value === null || value === undefined || String(value).trim() === '';
/** '480' and 480 and '480.0' are the same entry. */
function sameEntry(a, b) {
  if (isBlank(a) || isBlank(b)) return isBlank(a) && isBlank(b);
  const [x, y] = [Number(a), Number(b)];
  return Number.isFinite(x) && Number.isFinite(y) ? Math.abs(x - y) <= 1e-9 * Math.max(1, Math.abs(x)) : String(a).trim() === String(b).trim();
}
const shownValue = (value, unit) => `${typeof value === 'number' ? Number(value.toPrecision(5)) : value}${unit ? ` ${unit}` : ''}`;

/**
 * Link a page's fields to the project.
 *
 *   const link = linkFieldsToProject({
 *     fields: { 'p-kw': values.loadKw, 'voltage-kv': { record: values.voltage, toField: v => v / 1000, unit: 'kV' } },
 *     keep: savedResult ? 'all' : [],
 *     onFill: recalculate,
 *   });
 *   link.update(nextFields);   // the project or the picked record changed; what somebody typed stays
 *   link.records();            // { 'p-kw': record, ... } as they stand now, to save with a result
 *
 * A field entry is a value record, or `{ record, toField, unit, whenMissing }`. With `whenMissing: 'blank'` a field
 * whose source is empty is cleared and reads "Missing"; without it the number the page starts with stays and reads
 * "Default". `keep` names the fields whose present value was restored from a saved result.
 *
 * @param {{ fields: Record<string, any>, keep?: 'all'|string[], onFill?: (() => void)|null, root?: ParentNode|Document }} options
 */
export function linkFieldsToProject({ fields, keep = [], onFill = null, root = globalThis.document }) {
  /** @type {Map<string, any>} */
  const linked = new Map();
  const find = id => root.getElementById?.(id) ?? root.querySelector?.(`#${id}`) ?? null;

  /** What the project gives this field: the record in the field's own unit, or null when it gives nothing. */
  const offered = item => {
    if (!hasValue(item.record)) return null;
    const value = item.toField ? item.toField(item.record.value) : item.record.value;
    return isBlank(value) || (typeof value === 'number' && !Number.isFinite(value)) ? null : value;
  };

  let opening = true;
  function write(item, value) {
    item.filling = true;
    fieldIO.write(item.field, value);
    // Previews and "inputs changed" marks listen for these, but the first fill is no change by anybody.
    (opening ? [] : ['input', 'change']).forEach(type => {
      if (typeof Event === 'function') item.field.dispatchEvent?.(new Event(type, { bubbles: true }));
    });
    item.filling = false;
  }

  function draw(item) {
    const { field, record } = item;
    const value = offered(item);
    const present = fieldIO.read(field);
    if (item.typed) {
      item.shown = typedValue(present, record.unit, value === null ? '' : `The project has ${shownValue(value, item.unit ?? record.unit)}${record.source ? ` in ${record.source}` : ''}.`);
      // A field that starts blank here has no default to go back to.
      const back = value !== null ? value : item.whenMissing === 'blank' || isBlank(item.initial) || sameEntry(item.initial, present) ? null : item.initial;
      showValueSource(field, item.shown, back === null ? null : {
        label: value !== null && record.state !== 'default' ? 'Use project value' : 'Use default',
        run: () => reset(item.id),
      });
      return;
    }
    if (value !== null) item.shown = record;
    else if (isBlank(present)) item.shown = { ...record, state: 'missing', value: null };
    // The number the page starts with. The record says why the project has none.
    else item.shown = { value: present, unit: record.unit, state: 'default', source: record.source, detail: record.detail, href: record.href };
    showValueSource(field, item.shown);
  }

  function fill(item) {
    const value = offered(item);
    if (value !== null) { if (!sameEntry(fieldIO.read(item.field), value)) { write(item, value); return true; } return false; }
    // A number that came from the project must not stay behind when its source is emptied.
    const next = item.whenMissing === 'blank' ? '' : item.filled ? item.initial : null;
    if (next === null || sameEntry(fieldIO.read(item.field), next)) return false;
    write(item, next);
    return true;
  }

  function reset(id) {
    const item = linked.get(id);
    if (!item) return;
    item.typed = false;
    if (offered(item) === null && !sameEntry(fieldIO.read(item.field), item.initial)) write(item, item.initial);
    fill(item);
    item.filled = offered(item) !== null;
    draw(item);
    onFill?.();
  }

  function update(next, { force = false } = {}) {
    let changed = false;
    Object.entries(next).forEach(([id, entry]) => {
      const definition = isValueRecord(entry) ? { record: entry } : entry;
      if (!isValueRecord(definition?.record)) return;
      let item = linked.get(id);
      if (!item) {
        const field = find(id);
        if (!field) return;
        item = { id, field, initial: fieldIO.read(field), typed: false, filled: false };
        linked.set(id, item);
        const restored = keep === 'all' || keep.includes(id);
        Object.assign(item, definition);
        if (restored) {
          const value = offered(item);
          item.typed = value === null ? !sameEntry(item.initial, field.defaultValue) : !sameEntry(item.initial, value);
          if (field.defaultValue !== undefined && field.type !== 'checkbox') item.initial = field.defaultValue;
        }
        const heard = () => {
          if (item.filling) return;
          const value = offered(item);
          const present = fieldIO.read(field);
          item.typed = value === null ? !sameEntry(present, item.initial) : !sameEntry(present, value);
          draw(item);
        };
        field.addEventListener('input', heard);
        field.addEventListener('change', heard);
      } else {
        Object.assign(item, { toField: undefined, unit: undefined, whenMissing: undefined }, definition);
      }
      if (force) item.typed = false;
      if (!item.typed) { changed = fill(item) || changed; item.filled = offered(item) !== null; }
      draw(item);
    });
    if (changed) onFill?.();
    return changed;
  }

  update(fields);
  opening = false;
  return {
    update,
    reset,
    /** Give every field the project's value again. */
    resetAll: () => { [...linked.keys()].forEach(id => { linked.get(id).typed = false; }); update(Object.fromEntries([...linked].map(([id, item]) => [id, item])), { force: true }); },
    typed: () => [...linked.values()].filter(item => item.typed).map(item => item.id),
    records: () => Object.fromEntries([...linked].map(([id, item]) => [id, { ...item.shown }])),
  };
}
