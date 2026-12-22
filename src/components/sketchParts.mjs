// @ts-check
/**
 * Shapes for the input sketches: dimensions, arrows, tray, cable, pipe, ground, one-line symbols, enclosures and
 * a worker. Each gives a node of svgKit.mjs, in pixels, and says in its comment which point (x, y) is.
 *
 * Colors come from the classes in src/styles/answer-panels.css:
 *   sk-line    an outline              sk-body    an outline with a filled inside
 *   sk-thin    a fine or hidden line   sk-ink     solid in the text color
 *   sk-metal   steel                   sk-copper  a conductor
 *   sk-jacket  a cable jacket          sk-soft    a pale area, such as insulation or concrete
 *   sk-force   an arrow for a force, current or heat
 */
import { at, circle, fitText, h, label, line, path, polygon, rect, TEXT_SIZE } from './svgKit.mjs';

/** @typedef {import('./svgKit.mjs').SvgNode} SvgNode */
/** @typedef {import('./svgKit.mjs').SvgChild} SvgChild */

/**
 * The part of a drawing that stands for an input. It lights up while that input is edited, and a click on it goes to the input.
 * @param {string} field the key of the input in `fields`
 * @param {...SvgChild} children
 */
export const part = (field, ...children) => h('g', { class: 'sk-part', 'data-sketch-field': field }, ...children);

/** An arrow head with its point at (x, y). @param {number} x @param {number} y @param {number} angle direction in radians @param {string} className @param {number} [size] */
function head(x, y, angle, className, size = 8) {
  const back = side => /** @type {[number, number]} */ ([x - size * Math.cos(angle) + side * size * 0.42 * Math.sin(angle), y - size * Math.sin(angle) - side * size * 0.42 * Math.cos(angle)]);
  return polygon([[x, y], back(1), back(-1)], className);
}

/**
 * An arrow from (x1, y1) to its point at (x2, y2), for a force, a current, wind or heat.
 * @param {{ x1: number, y1: number, x2: number, y2: number, text?: string, anchor?: 'start' | 'middle' | 'end', textX?: number, textY?: number }} options text stands at the tail unless textX and textY say otherwise
 */
export function arrow({ x1, y1, x2, y2, text = '', anchor = 'middle', textX = x1, textY = y1 - 6 }) {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  return h('g', { class: 'sk-force' },
    line(x1, y1, x2 - 6 * Math.cos(angle), y2 - 6 * Math.sin(angle), 'sk-force-line'),
    head(x2, y2, angle, 'sk-force-head', 10),
    text ? label(textX, textY, text, { anchor, halo: true }) : null);
}

/**
 * A dimension line with arrows at both ends, for a level or an upright distance. Pass the two points that are
 * measured, and `offset` for how far away the dimension line runs: below or right when positive, above or left when negative.
 * The text of a level one stands above the line, or to the right of it when it is very short. That of an upright one stands beside it.
 * @param {{ x1: number, y1: number, x2: number, y2: number, text: string, offset?: number, field?: string, side?: 'left' | 'right' }} options `field` makes it a part, `side` is where the text of an upright one goes
 */
export function dimension({ x1, y1, x2, y2, text, offset = 0, field = '', side = offset < 0 ? 'left' : 'right' }) {
  const upright = Math.abs(y2 - y1) > Math.abs(x2 - x1);
  const [ax, ay, bx, by] = upright
    ? [x1 + offset, Math.min(y1, y2), x1 + offset, Math.max(y1, y2)]
    : [Math.min(x1, x2), y1 + offset, Math.max(x1, x2), y1 + offset];
  const length = upright ? by - ay : bx - ax;
  const forward = upright ? Math.PI / 2 : 0;
  const tight = length < 26;
  const past = Math.sign(offset) * 5;
  const extension = (fromX, fromY, toX, toY) => (offset ? line(fromX, fromY, toX, toY, 'sk-dim-line') : null);
  const nodes = [
    upright ? extension(x1, ay, ax + past, ay) : extension(ax, y1, ax, ay + past),
    upright ? extension(x1, by, bx + past, by) : extension(bx, y1, bx, by + past),
    // Too short for two arrows inside: they point at it from outside.
    tight
      ? [line(upright ? ax : ax - 12, upright ? ay - 12 : ay, ax, ay, 'sk-dim-line'), line(bx, by, upright ? bx : bx + 12, upright ? by + 12 : by, 'sk-dim-line')]
      : line(ax, ay, bx, by, 'sk-dim-line'),
    head(ax, ay, tight ? forward : forward + Math.PI, 'sk-dim-head', 7),
    head(bx, by, tight ? forward + Math.PI : forward, 'sk-dim-head', 7),
    upright
      ? label(side === 'left' ? ax - 7 : ax + 7, (ay + by) / 2 + TEXT_SIZE * 0.35, text, { anchor: side === 'left' ? 'end' : 'start', halo: true })
      : tight ? label(bx + 16, ay + 4, text, { halo: true }) : label((ax + bx) / 2, ay - 5, text, { anchor: 'middle', halo: true }),
  ];
  return field ? part(field, nodes) : h('g', {}, nodes);
}

/** A line from a thing to its name, with a dot at the thing (x1, y1) and the text at (x2, y2). @param {{ x1: number, y1: number, x2: number, y2: number, text: string, field?: string }} options */
export function callout({ x1, y1, x2, y2, text, field = '' }) {
  const left = x2 < x1;
  const nodes = [line(x1, y1, x2, y2, 'sk-dim-line'), circle(x1, y1, 2.5, 'sk-dim-head'), label(x2 + (left ? -5 : 5), y2 + 4, text, { anchor: left ? 'end' : 'start' })];
  return field ? part(field, nodes) : h('g', {}, nodes);
}

// ------------------------------------------------------------------ tray, cable, pipe

/** Side view of a tray. (x, y) is the top left corner. @param {{ x: number, y: number, length: number, depth: number, cover?: boolean, rungs?: number }} options rungs are the ends of the rungs that show in a ladder tray's side rail */
export function traySide({ x, y, length, depth, cover = false, rungs = 0 }) {
  const gap = length / (rungs + 1);
  return h('g', {},
    rect(x, y, length, depth, 'sk-metal'),
    Array.from({ length: rungs }, (_, index) => circle(x + gap * (index + 1), y + depth * 0.68, Math.min(2.5, depth / 6), 'sk-body')),
    cover ? line(x - 3, y - 3, x + length + 3, y - 3, 'sk-line') : null);
}

/**
 * A tray seen end-on, with its cables lying in it. (x, y) is the top left corner of the inside.
 * @param {{ x: number, y: number, width: number, depth: number, cover?: boolean, cables?: number[], fill?: number }} options `cables` are cable diameters in pixels, `fill` a share from 0 to 1 when single cables aren't known
 */
export function traySection({ x, y, width, depth, cover = false, cables = [], fill = 0 }) {
  /** @type {SvgNode[]} */
  const laid = [];
  let left = x + 1;
  let floor = y + depth;
  let rowHeight = 0;
  for (const diameter of cables) {
    if (left + diameter > x + width) {
      left = x + 1;
      floor -= rowHeight;
      rowHeight = 0;
    }
    if (floor - diameter < y - depth * 0.6) break;
    laid.push(h('g', {}, circle(left + diameter / 2, floor - diameter / 2, diameter / 2, 'sk-jacket'), diameter > 9 ? circle(left + diameter / 2, floor - diameter / 2, diameter * 0.28, 'sk-copper') : null));
    left += diameter + 1;
    rowHeight = Math.max(rowHeight, diameter);
  }
  const share = Math.min(1.3, Math.max(0, fill));
  return h('g', {},
    share && !cables.length ? rect(x, y + depth * (1 - share), width, depth * share, 'sk-load') : null,
    laid,
    // Side rails with their outward flanges, and the bottom.
    path(`M${x - 8} ${y} H${x} V${y + depth} H${x + width} V${y} H${x + width + 8}`, 'sk-rail'),
    cover ? path(`M${x - 11} ${y + 4} V${y - 4} H${x + width + 11} V${y + 4}`, 'sk-line') : null);
}

/**
 * A cable cut through: its jacket and conductors, and the bare or green ground wire. (cx, cy) is the center.
 * @param {{ cx: number, cy: number, r: number, conductors?: number, ground?: boolean }} options
 */
export function cableSection({ cx, cy, r, conductors = 3, ground = false }) {
  const count = Math.max(1, Math.round(conductors));
  // The largest equal circles that fit around a ring inside a circle of radius `room`.
  const room = r * 0.9;
  const share = Math.sin(Math.PI / count);
  const single = count === 1 ? room * 0.72 : (room * share) / (1 + share);
  const ring = count === 1 ? 0 : room - single;
  return h('g', {},
    circle(cx, cy, r, 'sk-jacket'),
    Array.from({ length: count }, (_, index) => {
      const angle = -Math.PI / 2 + (index * 2 * Math.PI) / count;
      const [px, py] = [cx + ring * Math.cos(angle), cy + ring * Math.sin(angle)];
      return h('g', {}, circle(px, py, single * 0.96, 'sk-body'), circle(px, py, single * 0.62, 'sk-copper'));
    }),
    // It lies between two conductors, or in the middle of a ring that leaves room there.
    ground ? circle(cx, cy + (count > 3 ? 0 : count === 1 ? room * 0.86 : ring * 0.9), Math.max(1.5, Math.min(single * 0.4, r * 0.12)), 'sk-earth') : null);
}

/** Several cables or single conductors side by side, touching or `gap` apart. (cx, cy) is the center of the row. @param {{ cx: number, cy: number, r: number, count: number, gap?: number, conductors?: number }} options */
export function conductorRow({ cx, cy, r, count, gap = 0, conductors = 1 }) {
  const pitch = 2 * r + gap;
  return h('g', {}, Array.from({ length: Math.max(0, Math.round(count)) }, (_, index) => cableSection({ cx: cx + (index - (count - 1) / 2) * pitch, cy, r, conductors })));
}

/** Three single conductors in a triangle. (cx, cy) is its center. @param {{ cx: number, cy: number, r: number }} options */
export const trefoil = ({ cx, cy, r }) => h('g', {}, [-90, 30, 150].map(degrees => cableSection({
  cx: cx + (2 * r / Math.sqrt(3)) * Math.cos((degrees * Math.PI) / 180), cy: cy + (2 * r / Math.sqrt(3)) * Math.sin((degrees * Math.PI) / 180), r, conductors: 1,
})));

/** A cable run drawn as one thick line. @param {{ x1: number, y1: number, x2: number, y2: number }} options */
export const cableRun = ({ x1, y1, x2, y2 }) => h('g', {}, line(x1, y1, x2, y2, 'sk-cable'));

/** A pipe or conduit cut through, with insulation and what is in it. (cx, cy) is the center, r the outside of the pipe. @param {{ cx: number, cy: number, r: number, wall?: number, insulation?: number }} options */
export const pipeSection = ({ cx, cy, r, wall = Math.max(2, r * 0.1), insulation = 0 }) => h('g', {},
  insulation ? circle(cx, cy, r + insulation, 'sk-soft') : null,
  circle(cx, cy, r, 'sk-metal'),
  circle(cx, cy, r - wall, 'sk-hollow'));

/** Side view of a level pipe or conduit, broken off at both ends. (x, y) is the top left. @param {{ x: number, y: number, length: number, diameter: number, insulation?: number }} options */
export function pipeSide({ x, y, length, diameter, insulation = 0 }) {
  const middle = y + diameter / 2;
  const bend = Math.min(6, diameter / 3);
  const end = (ex, side) => path(`M${ex} ${y} C${ex + bend * side} ${y + diameter * 0.25} ${ex + bend * side} ${middle - diameter * 0.1} ${ex} ${middle} S${ex - bend * side} ${y + diameter * 0.75} ${ex} ${y + diameter}`, 'sk-thin');
  return h('g', {},
    insulation ? rect(x + 10, y - insulation, length - 20, diameter + 2 * insulation, 'sk-soft') : null,
    rect(x, y, length, diameter, 'sk-metal sk-no-edge'),
    line(x, y, x + length, y, 'sk-line'), line(x, y + diameter, x + length, y + diameter, 'sk-line'),
    end(x, 1), end(x + length, 1));
}

// ------------------------------------------------------------------ ground, supports, buildings, people

/** The surface of the ground from x1 to x2 at height y, with hatching below it. @param {{ x1: number, x2: number, y: number }} options */
export function groundLine({ x1, x2, y }) {
  const count = Math.max(1, Math.floor((x2 - x1) / 14));
  return h('g', {}, line(x1, y, x2, y, 'sk-line'),
    Array.from({ length: count }, (_, index) => line(x1 + 14 * (index + 1), y, x1 + 14 * index + 6, y + 8, 'sk-thin')));
}

/** An area of soil, concrete or sand. (x, y) is the top left. @param {{ x: number, y: number, width: number, height: number }} options */
export const ground = ({ x, y, width, height }) => rect(x, y, width, height, 'sk-soil');

/** An upright support standing under a tray or pipe. (x, y) is the middle of its top. @param {{ x: number, y: number, height: number, width?: number }} options */
export const post = ({ x, y, height, width = 22 }) => h('g', {},
  rect(x - width / 2, y, width, 4, 'sk-metal'), rect(x - 2.5, y + 4, 5, Math.max(0, height - 8), 'sk-metal'), rect(x - width / 2, y + height - 4, width, 4, 'sk-metal'));

/** A trapeze: two rods from the structure above and a level strut under the tray. (x, y) is the middle of the strut's top. @param {{ x: number, y: number, width: number, drop: number }} options `drop` is the length of the rods */
export const trapeze = ({ x, y, width, drop }) => h('g', {},
  line(x - width / 2, y - drop, x - width / 2, y + 3, 'sk-line'), line(x + width / 2, y - drop, x + width / 2, y + 3, 'sk-line'),
  rect(x - width / 2 - 6, y, width + 12, 6, 'sk-metal'));

/** A bracket on a wall at the left. (x, y) is the top of the arm where it meets the wall. @param {{ x: number, y: number, length: number }} options */
export const bracket = ({ x, y, length }) => h('g', {},
  rect(x - 5, y - 8, 5, length * 0.7 + 14, 'sk-metal'), path(`M${x} ${y + 5} H${x + length} V${y} H${x} V${y + length * 0.6} L${x + length * 0.7} ${y + 5}`, 'sk-body'));

/** A sloping brace from (x1, y1) to (x2, y2). @param {{ x1: number, y1: number, x2: number, y2: number }} options */
export const brace = ({ x1, y1, x2, y2 }) => h('g', {}, line(x1, y1, x2, y2, 'sk-brace'), circle(x1, y1, 3, 'sk-ink'), circle(x2, y2, 3, 'sk-ink'));

/** An outdoor building or room with a flat roof. (x, y) is the bottom left. @param {{ x: number, y: number, width: number, height: number }} options */
export const building = ({ x, y, width, height }) => h('g', {}, rect(x, y - height, width, height, 'sk-body'), line(x - 4, y - height, x + width + 4, y - height, 'sk-line'));

/** A free-standing enclosure, such as a switchboard or a cabinet. (x, y) is the bottom left. @param {{ x: number, y: number, width: number, height: number, doors?: number }} options */
export function enclosure({ x, y, width, height, doors = 1 }) {
  const door = width / doors;
  return h('g', {}, rect(x, y - height, width, height, 'sk-body'), Array.from({ length: doors }, (_, index) => h('g', {},
    rect(x + index * door + 4, y - height + 4, door - 8, height - 12, 'sk-thin'), circle(x + (index + 1) * door - 9, y - height / 2, 1.8, 'sk-ink'))));
}

/** An upright cylinder: a battery cell, tank, reel or cylindrical charge. (x, y) is the middle of its bottom. @param {{ x: number, y: number, width: number, height: number }} options */
export function cylinder({ x, y, width, height }) {
  const [rx, ry] = [width / 2, Math.max(3, width * 0.16)];
  return h('g', {},
    path(`M${x - rx} ${y - height + ry} V${y - ry} A${rx} ${ry} 0 0 0 ${x + rx} ${y - ry} V${y - height + ry}`, 'sk-body'),
    h('ellipse', { cx: x, cy: y - height + ry, rx, ry, class: 'sk-body' }));
}

/** A worker who faces left or right. (x, y) is between the feet. @param {{ x: number, y: number, height?: number, facing?: 'left' | 'right' }} options */
export function worker({ x, y, height = 90, facing = 'right' }) {
  const unit = height / 100;
  const way = facing === 'left' ? -1 : 1;
  const to = (dx, dy) => `${Math.round((x + dx * unit * way) * 10) / 10} ${Math.round((y - dy * unit) * 10) / 10}`;
  return h('g', {},
    circle(x, y - 88 * unit, 8 * unit, 'sk-body'),
    path(`M${to(-11, 91)} H${x + 13 * unit * way} M${to(-9, 92)} A${9 * unit} ${9 * unit} 0 0 ${way > 0 ? 1 : 0} ${to(9, 92)}`, 'sk-line'),
    path(`M${to(0, 79)} L${to(0, 42)} M${to(0, 42)} L${to(-9, 0)} M${to(0, 42)} L${to(9, 0)} M${to(0, 72)} L${to(13, 58)} L${to(27, 62)} M${to(0, 72)} L${to(-8, 56)} L${to(-3, 42)}`, 'sk-limb'));
}

// ------------------------------------------------------------------ one-line symbols

/**
 * One-line symbols for a path that runs from left to right. (x, y) is the center, and a line can meet each one at
 * x - size / 2 and x + size / 2.
 * @type {Record<string, (x: number, y: number, size: number) => SvgNode>}
 */
const SYMBOLS = {
  utility: (x, y, s) => h('g', {}, rect(x - s / 2, y - s / 2, s, s, 'sk-body'),
    path(`M${x - s / 2} ${y - s / 2} L${x + s / 2} ${y + s / 2} M${x + s / 2} ${y - s / 2} L${x - s / 2} ${y + s / 2}`, 'sk-thin')),
  transformer: (x, y, s) => h('g', {}, circle(x - s * 0.17, y, s * 0.33, 'sk-open'), circle(x + s * 0.17, y, s * 0.33, 'sk-open')),
  bus: (x, y, s) => h('g', {}, line(x - s / 2, y, x + s / 2, y, 'sk-line'), rect(x - 2.5, y - s * 0.6, 5, s * 1.2, 'sk-ink')),
  breaker: (x, y, s) => h('g', {}, line(x - s / 2, y, x - s * 0.3, y, 'sk-line'), rect(x - s * 0.3, y - s * 0.3, s * 0.6, s * 0.6, 'sk-body'), line(x + s * 0.3, y, x + s / 2, y, 'sk-line')),
  fuse: (x, y, s) => h('g', {}, rect(x - s * 0.34, y - s * 0.16, s * 0.68, s * 0.32, 'sk-body'), line(x - s / 2, y, x + s / 2, y, 'sk-line')),
  switch: (x, y, s) => h('g', {}, line(x - s / 2, y, x - s * 0.25, y, 'sk-line'), line(x - s * 0.25, y, x + s * 0.2, y - s * 0.3, 'sk-line'), circle(x - s * 0.25, y, 2.5, 'sk-ink'), circle(x + s * 0.25, y, 2.5, 'sk-ink'), line(x + s * 0.25, y, x + s / 2, y, 'sk-line')),
  motor: (x, y, s) => h('g', {}, circle(x, y, s / 2, 'sk-body'), label(x, y + s * 0.17, 'M', { anchor: 'middle', size: Math.max(11, s * 0.46), bold: true })),
  generator: (x, y, s) => h('g', {}, circle(x, y, s / 2, 'sk-body'), label(x, y + s * 0.17, 'G', { anchor: 'middle', size: Math.max(11, s * 0.46), bold: true })),
  load: (x, y, s) => h('g', {}, line(x - s / 2, y, x - s * 0.1, y, 'sk-line'), polygon([[x + s / 2, y], [x - s * 0.1, y - s * 0.34], [x - s * 0.1, y + s * 0.34]], 'sk-body')),
  battery: (x, y, s) => h('g', {}, line(x - s / 2, y, x - s * 0.12, y, 'sk-line'), line(x - s * 0.12, y - s * 0.42, x - s * 0.12, y + s * 0.42, 'sk-line'), rect(x + s * 0.08, y - s * 0.22, 4, s * 0.44, 'sk-ink'), line(x + s * 0.12, y, x + s / 2, y, 'sk-line')),
  capacitor: (x, y, s) => h('g', {}, line(x - s / 2, y, x - s * 0.08, y, 'sk-line'), line(x - s * 0.08, y - s * 0.36, x - s * 0.08, y + s * 0.36, 'sk-line'), path(`M${x + s * 0.2} ${y - s * 0.36} Q${x + s * 0.02} ${y} ${x + s * 0.2} ${y + s * 0.36}`, 'sk-line'), line(x + s * 0.11, y, x + s / 2, y, 'sk-line')),
  inverter: (x, y, s) => h('g', {}, rect(x - s / 2, y - s / 2, s, s, 'sk-body'), line(x - s / 2, y + s / 2, x + s / 2, y - s / 2, 'sk-thin'),
    path(`M${x - s * 0.38} ${y - s * 0.28} h${s * 0.26} M${x - s * 0.38} ${y - s * 0.18} h${s * 0.26}`, 'sk-line'),
    path(`M${x + s * 0.1} ${y + s * 0.26} q${s * 0.08} ${-s * 0.18} ${s * 0.15} 0 q${s * 0.07} ${s * 0.18} ${s * 0.15} 0`, 'sk-line')),
  solar: (x, y, s) => h('g', {}, rect(x - s / 2, y - s * 0.36, s, s * 0.72, 'sk-body'), [1, 2].map(n => line(x - s / 2 + (n * s) / 3, y - s * 0.36, x - s / 2 + (n * s) / 3, y + s * 0.36, 'sk-thin')), line(x - s / 2, y, x + s / 2, y, 'sk-thin')),
  fault: (x, y, s) => polygon([[x + s * 0.12, y - s / 2], [x - s * 0.26, y + s * 0.08], [x - s * 0.02, y + s * 0.08], [x - s * 0.14, y + s / 2], [x + s * 0.28, y - s * 0.1], [x + s * 0.03, y - s * 0.1]], 'sk-force-head'),
};

export const SYMBOL_KINDS = Object.freeze(Object.keys(SYMBOLS));

/** @param {string} kind one of SYMBOL_KINDS; any other name gives a plain box @param {number} x @param {number} y @param {number} [size] */
export const symbol = (kind, x, y, size = 32) => (SYMBOLS[kind] || ((bx, by, s) => rect(bx - s / 2, by - s * 0.36, s, s * 0.72, 'sk-body')))(x, y, size);

/** The three lines of an earth connection, hanging from (x, y). @param {number} x @param {number} y @param {number} [size] */
export const earth = (x, y, size = 20) => h('g', {}, line(x, y, x, y + size * 0.5, 'sk-line'), [1, 0.64, 0.28].map((share, index) => line(x - (size / 2) * share, y + size * (0.5 + 0.22 * index), x + (size / 2) * share, y + size * (0.5 + 0.22 * index), 'sk-line')));

/** Texts under each other, centered on x. @param {number} x @param {number} y baseline of the first @param {string[]} texts @param {{ width?: number, size?: number, boldFirst?: boolean }} [options] texts wider than `width` end in "…" */
export function stackedText(x, y, texts, { width = Infinity, size = TEXT_SIZE, boldFirst = false } = {}) {
  return at(0, 0, texts.filter(Boolean).map((text, index) => {
    const bold = boldFirst && index === 0;
    return label(x, y + index * (size + 4), fitText(text, width, size, bold), { anchor: 'middle', size, bold, className: index ? 'sk-text--muted' : '', title: text });
  }));
}
