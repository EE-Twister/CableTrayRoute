/** Marks on a plan that step aside from each other, and the bar that gives its scale. Used by Clash Detection and Tray Hardware BOM. */
import { boxesOverlap, h, label, line, textBox } from '../components/svgKit.mjs';
import { formatMeasure } from '../units/unitLayer.mjs';

export const MARK_R = 9;
const feet = value => formatMeasure(value, 'ft', { digits: 0 });
/** Half the width of a mark with this text in it. @param {string} text */
export const markHalfWidth = text => MARK_R + (`${text}`.length - 1) * 3;

/** From the place to the edge of its mark. */
const leadLine = (px, py, x, y) => { const share = 1 - (MARK_R + 1) / Math.max(Math.abs(x - px), Math.abs(y - py)); return line(px, py, px + (x - px) * share, py + (y - py) * share, 'sk-dim-line'); };

/**
 * Places a mark for each item. One that would lie on another steps aside, with a line to its place, and one without room is left out.
 * @param {any[]} items @param {(item: any, index: number) => { at: [number, number], text: string }} describe
 * @param {{ x: number, y: number, width: number, height: number }} frame @param {(x: number, y: number, item: any, index: number) => any} draw
 * @param {any[]} [avoid] boxes of other things that a mark would hide
 */
export function placeMarks(items, describe, frame, draw, avoid = []) {
  const taken = [];
  const steps = [[0, 0], ...[1, 2, 3, 4].flatMap(ring => [[0, -1], [1, 0], [0, 1], [-1, 0], [1, -1], [-1, 1], [1, 1], [-1, -1]].map(([dx, dy]) => [dx * ring * 24, dy * ring * 22]))];
  return items.map((item, index) => {
    const { at: [px, py], text } = describe(item, index);
    const wide = markHalfWidth(text) + 1;
    const inside = (x, y) => x - wide >= frame.x && x + wide <= frame.x + frame.width && y - MARK_R >= frame.y && y + MARK_R <= frame.y + frame.height;
    const spot = steps.map(([dx, dy]) => [px + dx, py + dy]).find(([x, y]) => inside(x, y) && !avoid.some(box => boxesOverlap(box, { x: x - wide, y: y - MARK_R, width: 2 * wide, height: 2 * MARK_R })) && !taken.some(box => Math.abs(box.x - x) < box.wide + wide && Math.abs(box.y - y) < 2 * MARK_R + 1));
    if (!spot) return null;
    const [x, y] = spot;
    taken.push({ x, y, wide });
    return { box: { x: x - wide, y: y - MARK_R, width: 2 * wide, height: 2 * MARK_R }, lead: Math.hypot(x - px, y - py) > MARK_R + 4 ? leadLine(px, py, x, y) : null, node: draw(x, y, item, index) };
  }).filter(Boolean);
}

/** A bar of a round length at the top right. @param {number} width of the drawing @param {number} scale px for a foot @param {number} y */
export function scaleBar(width, scale, y) {
  const length = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000].filter(value => value * scale <= Math.min(140, width * 0.3)).at(-1);
  if (!length) return null;
  const long = length * scale;
  const words = feet(length);
  const right = width - 4;
  const box = textBox(right - long - 8, y, words, 'end', 12);
  return box.x < 90 ? null : h('g', { 'data-scale-bar': length }, line(right - long, y - 4, right, y - 4, 'sk-line'), line(right - long, y - 8, right - long, y, 'sk-line'), line(right, y - 8, right, y, 'sk-line'), label(right - long - 8, y, words, { anchor: 'end', size: 12 }));
}

/** Where the name of a tray may stand: along it, on either side. @param {(point: number[]) => number[]} toPoint @param {any} leg of trayLegs() @param {number} half its half width in px */
export const nameSpots = (toPoint, leg, half) => [0.4, 0.25, 0.6, 0.1, 0.8].flatMap(share => {
  const [mx, my] = toPoint([0, 1, 2].map(axis => leg.start[axis] + (leg.end[axis] - leg.start[axis]) * share));
  return [[8, -half - 10], [8, half + 20], [half + 9, 5], [-half - 9, 5], [-8, -half - 10], [-8, half + 20]].map(([dx, dy]) => ({ x: mx + dx, y: my + dy, anchor: /** @type {'start' | 'end'} */ (dx > 0 ? 'start' : 'end') }));
});

/** The room a straight tray takes on the plan, so that no other name lies on it. A slanting one would claim all of its box. @param {number[]} a @param {number[]} b @param {number} half */
export const stripBox = ([ax, ay], [bx, by], half) => (Math.min(Math.abs(bx - ax), Math.abs(by - ay)) < 4 ? [{ x: Math.min(ax, bx) - half, y: Math.min(ay, by) - half, width: Math.abs(bx - ax) + 2 * half, height: Math.abs(by - ay) + 2 * half }] : []);
