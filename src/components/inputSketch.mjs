// @ts-check
/**
 * A drawing of what is being entered. It follows the inputs as they are typed, lights up the part that belongs to
 * the input being edited, and a click on a part goes to its input. A missing value shows as "?", and a value out
 * of range is marked. Under the drawing one line names both, with a button to each input, so nothing depends on a mouse or
 * on color.
 *
 *   import { createInputSketch } from '../components/inputSketch.mjs';
 *   import { dimension, groundLine, part, post, traySide } from '../components/sketchParts.mjs';
 *
 *   createInputSketch({
 *     host: document.getElementById('span-sketch'),
 *     title: 'Tray on two supports',
 *     fields: {
 *       span: { input: '#span', label: 'Span', unit: 'ft', min: 1, max: 40 },
 *       depth: { input: '#depth', label: 'Side rail depth', unit: 'in' },
 *     },
 *     draw: ({ span, depth }, { width }) => ({
 *       height: 150,
 *       description: `Tray with a span of ${span.text}`,
 *       parts: [
 *         part('depth', traySide({ x: 20, y: 30, length: width - 40, depth: 20 })),
 *         dimension({ field: 'span', x1: 50, y1: 50, x2: width - 50, y2: 50, offset: 40, text: span.text }),
 *         [50, width - 50].map(x => post({ x, y: 50, height: 60 })),
 *         groundLine({ x1: 10, x2: width - 10, y: 110 }),
 *       ],
 *     }),
 *   });
 */
import { drawAtWidth, drawing, escapeXml, h, toMarkup } from './svgKit.mjs';

/**
 * One input as the drawing gets it.
 * @typedef {{
 *   key: string, label: string, unit: string, raw: string, value: any, number: number | null,
 *   state: 'ok' | 'missing' | 'range' | 'invalid', text: string, problem: string, href: string,
 *   num: (fallback: number) => number
 * }} SketchValue
 * `text` is what to print, "12 ft" or "? ft". `number` is null unless it is a number. `num(20)` is for the
 * geometry: the number, or 20 while there is none, so the drawing keeps its shape.
 */

/**
 * @typedef {{
 *   input?: string | any, label: string, unit?: string | (() => string), min?: number, max?: number, choice?: boolean,
 *   optional?: boolean, read?: (element: any) => any, value?: any, text?: (value: any, unit: string) => string, href?: string
 * }} SketchField
 * `input` is a selector or an element. For a value that isn't an input on this page give `value` instead, and `href`
 * for the page where it is entered. `min` and `max` default to those of the input. `choice` marks a list or a name.
 * `read` gives the number the drawing uses when it isn't simply what the input shows, for example after a unit change.
 */

const elementOf = (input, root) => (typeof input === 'string' ? root.querySelector(input) : input) || null;
const limitOf = (own, element, name) => {
  // A field the unit layer converts shows its limits in the shown unit. Its property has them in the unit of its value.
  const limit = own ?? (element?.dataset?.baseUnit ? element[name] : null) ?? element?.getAttribute?.(name);
  return limit === null || limit === undefined || limit === '' || !Number.isFinite(Number(limit)) ? null : Number(limit);
};

/** The words a list shows for its choice. */
function shownChoice(element, raw) {
  const option = [...(element?.options || [])].find(item => item.value === raw);
  return (option?.textContent ?? raw).trim();
}

/** @param {string} key @param {SketchField} field @param {any} element @returns {SketchValue} */
export function readSketchField(key, field, element = null) {
  const unit = (typeof field.unit === 'function' ? field.unit() : field.unit) || '';
  const isList = field.choice === true || String(element?.tagName || '').toLowerCase() === 'select';
  const isTick = ['checkbox', 'radio'].includes(element?.type);
  const typed = isTick ? element.checked : element ? element.value : field.value;
  const raw = typed === null || typed === undefined ? '' : String(typed).trim();
  const given = field.read ? field.read(element) : isTick ? typed : raw;
  const base = { key, label: field.label, unit, raw, href: field.href || '', problem: '' };
  if (isTick) return { ...base, value: typed === true, number: null, state: 'ok', text: typed ? 'Yes' : 'No', num: fallback => fallback };
  const withUnit = text => `${text}${unit ? ` ${unit}` : ''}`;
  // As it was typed, but a number with a long tail, such as one that was typed in another unit, gets five digits.
  const said = value => (raw && !/\d*\.?\d{7,}|\.\d{5,}/.test(raw) ? raw : typeof value === 'number' ? String(Number(value.toPrecision(5))) : raw || String(value));
  const show = value => (field.text ? field.text(value, unit) : withUnit(said(value)));
  if (raw === '' && (given === '' || given === null || given === undefined)) {
    return { ...base, value: null, number: null, state: field.optional ? 'ok' : 'missing', text: field.optional ? '' : withUnit('?'), num: fallback => fallback };
  }
  if (isList) return { ...base, value: given, number: Number.isFinite(Number(given)) && given !== '' ? Number(given) : null, state: 'ok', text: field.text ? field.text(given, unit) : withUnit(shownChoice(element, raw)), num: fallback => (Number.isFinite(Number(given)) ? Number(given) : fallback) };
  const number = Number(given);
  if (given === null || given === '' || !Number.isFinite(number)) {
    return { ...base, value: given, number: null, state: 'invalid', text: withUnit('?'), problem: 'isn’t a number', num: fallback => fallback };
  }
  const [min, max] = [limitOf(field.min, element, 'min'), limitOf(field.max, element, 'max')];
  // The limits of an input are in what it shows. A value read another way is only held against limits given here.
  const own = !field.read || field.min !== undefined || field.max !== undefined;
  const held = own ? number : Number(raw);
  const limitText = limit => (own && field.text ? field.text(limit, unit) : withUnit(String(limit)));
  const low = min !== null && held < min;
  const high = max !== null && held > max;
  const range = min !== null && max !== null ? `${own && field.text ? limitText(min) : min} to ${limitText(max)}` : min !== null ? `${limitText(min)} or more` : `${limitText(max)} or less`;
  return {
    ...base, value: number, number, state: low || high ? 'range' : 'ok', text: show(number),
    problem: low || high ? `should be ${range}` : '', num: () => number,
  };
}

/** Puts the state of its input on every part that has one. */
function markParts(node, values) {
  if (!node || typeof node === 'string') return node;
  const value = values[node.attrs?.['data-sketch-field']];
  const children = node.children.map(child => markParts(child, values));
  if (!value) return { ...node, children };
  const marked = { ...node, attrs: { ...node.attrs, class: `${node.attrs.class || 'sk-part'}${value.state === 'ok' ? '' : ` sk-part--${value.state}`}` }, children };
  return value.href ? h('a', { href: value.href, class: 'sk-link', 'aria-label': `${value.label}: ${value.text}` }, marked) : marked;
}

/**
 * The drawing as a node of svgKit.mjs. Tests hand it to findLayoutProblems() at a few widths.
 * @param {{ title: string, draw: SketchDraw, width: number }} sketch
 * @param {Record<string, SketchValue>} values
 */
export function sketchNode({ title, draw, width }, values) {
  const { height, parts, description = '' } = draw(values, { width });
  const problems = Object.values(values).filter(value => value.state !== 'ok').map(value => (value.state === 'missing' ? `${value.label} is missing` : `${value.label} ${value.problem}`));
  return drawing({
    width, height, title, links: Object.values(values).some(value => value.href), className: 'sk-input',
    description: [description, ...problems].filter(Boolean).map(text => text.replace(/[.\s]+$/, '')).join('. '),
  }, h('g', {}, parts).children.map(node => markParts(node, values)));
}

/** @typedef {(values: Record<string, SketchValue>, size: { width: number }) => { height: number, parts: import('./svgKit.mjs').SvgChild, description?: string }} SketchDraw */

const isShown = element => typeof element?.focus === 'function' && !element.disabled;

function goTo(element) {
  if (!isShown(element)) return;
  for (let holder = element.closest?.('details'); holder; holder = holder.parentElement?.closest?.('details')) holder.open = true;
  element.focus({ preventScroll: true });
  element.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  if (['number', 'text'].includes(element.type)) element.select?.();
}

/**
 * @param {{
 *   host: any, title: string, fields: Record<string, SketchField>, draw: SketchDraw, hint?: string,
 *   root?: any, minWidth?: number, maxWidth?: number
 * }} options `root` holds the inputs, the whole page when left out. `maxWidth` is the widest the drawing gets.
 * @returns {{ refresh: () => void, values: () => Record<string, SketchValue>, destroy: () => void }}
 *   Call refresh() after the page itself fills in inputs, since that sends no input event.
 */
export function createInputSketch({ host, title, fields, draw, hint, root = document, minWidth = 280, maxWidth = 640 }) {
  if (!host) return { refresh() {}, values: () => ({}), destroy() {} };
  const elements = () => Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, field.input ? elementOf(field.input, root) : null]));
  const read = () => {
    const found = elements();
    return Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, readSketchField(key, field, found[key])]));
  };
  const typedHere = Object.values(fields).some(field => field.input);
  const caption = hint ?? (typedHere ? 'Drawn from what you enter. The part you are editing lights up, and a click on a part goes to its field.' : '');
  host.classList.add('sketch');
  host.innerHTML = `<div class="sketch__picture"></div><p class="sketch__problems" hidden></p>${caption ? `<p class="sketch__hint field-hint">${escapeXml(caption)}</p>` : ''}`;
  const picture = host.querySelector('.sketch__picture');
  const problemLine = host.querySelector('.sketch__problems');
  let values = read();
  let drawnFrom = '';
  let editing = '';

  const light = () => picture.querySelectorAll('[data-sketch-field]').forEach(node => {
    node.classList.toggle('sk-part--active', node.getAttribute('data-sketch-field') === editing);
  });
  const listProblems = () => {
    const wrong = Object.values(values).filter(value => value.state !== 'ok');
    const missing = wrong.filter(value => value.state === 'missing');
    const others = wrong.filter(value => value.state !== 'missing');
    const button = value => (fields[value.key].input ? `<button type="button" class="sketch__go" data-sketch-go="${escapeXml(value.key)}">${escapeXml(value.label)}</button>` : escapeXml(value.label));
    problemLine.innerHTML = [
      ...(missing.length ? [`<span>Still to enter: ${missing.map(button).join(', ')}.</span>`] : []),
      ...others.map(value => `<span>${button(value)} ${escapeXml(value.problem)}.</span>`),
    ].join(' ');
    problemLine.hidden = !wrong.length;
  };
  const paint = width => {
    picture.innerHTML = toMarkup(sketchNode({ title, draw, width }, values));
    light();
  };
  const sized = drawAtWidth(picture, paint, { min: minWidth, max: maxWidth, usual: maxWidth });
  const refresh = () => {
    values = read();
    const now = JSON.stringify(Object.values(values).map(({ raw, value, state, text }) => [raw, value, state, text]));
    if (now === drawnFrom) return;
    drawnFrom = now;
    sized.redraw();
    listProblems();
  };
  refresh();

  const fieldOf = target => Object.entries(elements()).find(([, element]) => element && element === target)?.[0] || '';
  const listeners = [
    [root, 'input', refresh], [root, 'change', refresh],
    [root, 'focusin', event => { editing = fieldOf(event.target); light(); }],
    [root, 'focusout', () => { editing = ''; light(); }],
    [host, 'click', event => {
      const key = event.target.closest?.('[data-sketch-go]')?.getAttribute('data-sketch-go')
        || event.target.closest?.('[data-sketch-field]')?.getAttribute('data-sketch-field');
      if (key && fields[key]?.input) goTo(elements()[key]);
    }],
  ];
  listeners.forEach(([target, type, listener]) => target.addEventListener(type, listener));
  return {
    refresh,
    values: () => values,
    destroy() {
      sized.stop();
      listeners.forEach(([target, type, listener]) => target.removeEventListener(type, listener));
    },
  };
}
