// @ts-check
/**
 * SVG drawings as plain data, for the input sketches and the charts.
 *
 * A drawing is a tree of `{ tag, attrs, children }`. It is worked out in Node as in the browser, so a test can
 * read where every line and word stands (svgLayoutCheck.mjs). toMarkup() turns it into text for innerHTML.
 *
 * Drawings are laid out at the width they are shown at, in CSS pixels. Text then keeps its size on a phone
 * instead of shrinking with the picture.
 */

/** @typedef {{ tag: string, attrs: Record<string, any>, children: Array<SvgNode | string> }} SvgNode */
/** @typedef {SvgNode | string | null | undefined | false | Array<any>} SvgChild */

export const TEXT_SIZE = 13;

/** @param {any} value */
export const escapeXml = value => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

/**
 * @param {string} tag
 * @param {Record<string, any>} [attrs]
 * @param {...SvgChild} children nested lists are flattened, and null, undefined and false are left out
 * @returns {SvgNode}
 */
export function h(tag, attrs = {}, ...children) {
  const kept = /** @type {any[]} */ (children).flat(Infinity).filter(child => child !== null && child !== undefined && child !== false);
  return { tag, attrs, children: kept };
}

/** @param {any} value */
const attributeText = value => (typeof value === 'number' ? String(Math.round(value * 100) / 100) : escapeXml(value));

/** @param {SvgNode | string} node @returns {string} */
export function toMarkup(node) {
  if (typeof node === 'string') return escapeXml(node);
  const attrs = Object.entries(node.attrs)
    .filter(([, value]) => value !== null && value !== undefined && value !== false && value !== '')
    .map(([name, value]) => ` ${name}="${attributeText(value)}"`)
    .join('');
  return `<${node.tag}${attrs}>${node.children.map(toMarkup).join('')}</${node.tag}>`;
}

/** Moves a part of a drawing. @param {number} x @param {number} y @param {...SvgChild} children */
export const at = (x, y, ...children) => h('g', { transform: `translate(${Math.round(x * 100) / 100} ${Math.round(y * 100) / 100})` }, ...children);

/** @param {number} x1 @param {number} y1 @param {number} x2 @param {number} y2 @param {string} [className] */
export const line = (x1, y1, x2, y2, className = 'sk-line') => h('line', { x1, y1, x2, y2, class: className });

/** @param {number} x @param {number} y @param {number} width @param {number} height @param {string} [className] @param {Record<string, any>} [more] */
export const rect = (x, y, width, height, className = 'sk-body', more = {}) => h('rect', { x, y, width: Math.max(0, width), height: Math.max(0, height), class: className, ...more });

/** @param {number} cx @param {number} cy @param {number} r @param {string} [className] */
export const circle = (cx, cy, r, className = 'sk-body') => h('circle', { cx, cy, r: Math.max(0, r), class: className });

/** @param {string} d @param {string} [className] */
export const path = (d, className = 'sk-line') => h('path', { d, class: className });

/** @param {Array<[number, number]>} points @param {string} [className] */
export const polygon = (points, className = 'sk-ink') => h('polygon', { points: points.map(([x, y]) => `${Math.round(x * 100) / 100},${Math.round(y * 100) / 100}`).join(' '), class: className });

const NARROW = new Set([...'iljtfrI.,:;\'|!()[]/ -']);
const WIDE = new Set([...'mwMW@%Ωµ→']);

/**
 * About how wide a text is, in pixels. The app uses the system font, so this errs on the wide side.
 * @param {string} text @param {number} [size] @param {boolean} [bold]
 */
export function textWidth(text, size = TEXT_SIZE, bold = false) {
  const ems = [...String(text ?? '')].reduce((sum, letter) => sum + (NARROW.has(letter) ? 0.36 : WIDE.has(letter) ? 0.92 : /[A-Z0-9#&+=<>≥≤]/.test(letter) ? 0.67 : 0.57), 0);
  return ems * size * (bold ? 1.06 : 1);
}

/** The text, or as much of it as fits, ending in "…". @param {string} text @param {number} width @param {number} [size] @param {boolean} [bold] */
export function fitText(text, width, size = TEXT_SIZE, bold = false) {
  const whole = String(text ?? '');
  if (textWidth(whole, size, bold) <= width) return whole;
  let kept = whole;
  while (kept.length > 1 && textWidth(`${kept}…`, size, bold) > width) kept = kept.slice(0, -1);
  return `${kept.trimEnd()}…`;
}

/**
 * A line of text. `halo` puts a rim of the background color around it, for text on top of a line.
 * @param {number} x @param {number} y baseline
 * @param {string} text
 * @param {{ anchor?: 'start' | 'middle' | 'end', size?: number, bold?: boolean, className?: string, halo?: boolean, title?: string }} [options]
 */
export function label(x, y, text, { anchor = 'start', size = TEXT_SIZE, bold = false, className = '', halo = false, title = '' } = {}) {
  const classes = ['sk-text', bold && 'sk-text--bold', halo && 'sk-text--halo', className].filter(Boolean).join(' ');
  return h('text', { x, y, 'text-anchor': anchor === 'start' ? null : anchor, 'font-size': size, class: classes }, String(text ?? ''), title && title !== text ? h('title', {}, title) : null);
}

/**
 * Breaks a text into lines that fit a width.
 * @param {string} text @param {number} width @param {number} [size] @param {number} [maxLines] the last line ends in "…" when there is more
 */
export function wrapText(text, width, size = TEXT_SIZE, maxLines = 3) {
  /** @type {string[]} */
  const lines = [];
  String(text ?? '').split(/\s+/).filter(Boolean).forEach(word => {
    const last = lines[lines.length - 1];
    if (last !== undefined && textWidth(`${last} ${word}`, size) <= width) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  });
  const kept = lines.slice(0, maxLines);
  if (lines.length > maxLines) kept[maxLines - 1] = `${kept[maxLines - 1]} …`;
  return kept.map(item => fitText(item, width, size));
}

/** @typedef {{ x: number, y: number, width: number, height: number }} Box */

/** Where a text stands. @param {number} x @param {number} y @param {string} text @param {'start' | 'middle' | 'end'} [anchor] @param {number} [size] @param {boolean} [bold] @returns {Box} */
export function textBox(x, y, text, anchor = 'start', size = TEXT_SIZE, bold = false) {
  const width = textWidth(text, size, bold);
  const left = anchor === 'middle' ? x - width / 2 : anchor === 'end' ? x - width : x;
  return { x: left, y: y - size * 0.8, width, height: size * 1.05 };
}

/** @param {Box} a @param {Box} b */
export const boxesOverlap = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** @param {Box} box @param {Box} frame */
export const boxInside = (box, frame) => box.x >= frame.x && box.y >= frame.y
  && box.x + box.width <= frame.x + frame.width && box.y + box.height <= frame.y + frame.height;

/**
 * Puts a text at the first place that is free, and marks that place as taken. Gives null when none is.
 * `avoid` names places that are only used when there is no better one, such as on top of a curve.
 * @param {string} text
 * @param {Array<{ x: number, y: number, anchor?: 'start' | 'middle' | 'end' }>} places
 * @param {Box[]} taken
 * @param {Box} frame
 * @param {{ size?: number, bold?: boolean, className?: string, halo?: boolean, title?: string }} [options]
 * @param {((box: Box) => boolean) | null} [avoid]
 * @returns {SvgNode | null}
 */
export function placeLabel(text, places, taken, frame, options = {}, avoid = null) {
  const free = places.map(({ x, y, anchor = /** @type {'start'} */ ('start') }) => ({ x, y, anchor, box: textBox(x, y, text, anchor, options.size, options.bold) }))
    .filter(({ box }) => boxInside(box, frame) && !taken.some(other => boxesOverlap(box, other)));
  const place = (avoid && free.find(({ box }) => !avoid(box))) || free[0];
  if (!place) return null;
  taken.push(place.box);
  return label(place.x, place.y, text, { ...options, anchor: place.anchor });
}

/**
 * The picture itself. A screen reader hears the title and the description, not each word in it. `links` says that
 * the drawing holds links or controls, which then stay reachable.
 * @param {{ width: number, height: number, title: string, description?: string, links?: boolean, className?: string }} frame
 * @param {...SvgChild} children
 */
export function drawing({ width, height, title, description = '', links = false, className = '' }, ...children) {
  return h('svg', {
    viewBox: `0 0 ${Math.round(width)} ${Math.round(height)}`,
    width: Math.round(width),
    height: Math.round(height),
    class: `sk-svg ${className}`.trim(),
    role: links ? 'group' : 'img',
    'aria-label': [title, description].filter(Boolean).map(part => String(part).replace(/[.\s]+$/, '')).join('. '),
    focusable: 'false',
  }, ...children);
}

/**
 * Draws into `host` at its own width, and again when that changes. Gives a function that redraws and one that stops.
 * @param {any} host
 * @param {(width: number) => void} draw
 * @param {{ min?: number, max?: number, usual?: number }} [limits]
 */
export function drawAtWidth(host, draw, { min = 280, max = 960, usual = 640 } = {}) {
  let drawn = 0;
  const widthNow = () => {
    const measured = Math.floor(host.clientWidth || 0);
    // A hidden panel measures 0. It is drawn at a usual width and again once it is shown.
    return Math.min(max, Math.max(min, measured || drawn || usual));
  };
  const redraw = () => { drawn = widthNow(); draw(drawn); };
  redraw();
  const observer = typeof ResizeObserver === 'function'
    ? new ResizeObserver(() => { if (host.clientWidth && Math.abs(widthNow() - drawn) > 1) redraw(); })
    : null;
  observer?.observe(host);
  return { redraw, stop: () => observer?.disconnect() };
}
