// @ts-check
/**
 * Finds what is wrong with a drawing without looking at it: words that overlap, run out of the picture, are too
 * small to read, or have a line through them. For tests of sketches and charts; no page loads it.
 *
 *   for (const width of [320, 500, 900]) assert.deepEqual(findLayoutProblems(drawTray(values, { width }).svg), []);
 *
 * It understands `translate(x y)` on groups, which is all svgKit.mjs and sketchParts.mjs use. Text widths are estimates on the
 * wide side, so a pass means there is room.
 */
import { boxInside, boxesOverlap, textBox } from './svgKit.mjs';

/** @typedef {import('./svgKit.mjs').SvgNode} SvgNode */
/** @typedef {import('./svgKit.mjs').Box & { text: string, size: number, halo: boolean }} PlacedText */

export const SMALLEST_TEXT = 11;

/** @param {SvgNode} root */
export function readLayout(root) {
  /** @type {PlacedText[]} */
  const texts = [];
  /** @type {Array<{ x1: number, y1: number, x2: number, y2: number }>} */
  const lines = [];
  /** @param {SvgNode | string} node @param {number} dx @param {number} dy */
  const visit = (node, dx, dy) => {
    if (typeof node === 'string') return;
    const moved = String(node.attrs.transform || '').match(/^translate\((-?[\d.]+) (-?[\d.]+)\)$/);
    if (node.attrs.transform && !moved) throw new Error(`svgLayoutCheck.mjs only knows translate(x y), not ${node.attrs.transform}`);
    const x = dx + Number(moved?.[1] || 0);
    const y = dy + Number(moved?.[2] || 0);
    if (node.tag === 'text') {
      const text = node.children.filter(child => typeof child === 'string').join('');
      const classes = String(node.attrs.class || '');
      const size = Number(node.attrs['font-size']);
      if (text.trim()) texts.push({ ...textBox(x + node.attrs.x, y + node.attrs.y, text, node.attrs['text-anchor'] || 'start', size, classes.includes('--bold')), text, size, halo: classes.includes('--halo') });
      return;
    }
    if (node.tag === 'line') lines.push({ x1: x + node.attrs.x1, y1: y + node.attrs.y1, x2: x + node.attrs.x2, y2: y + node.attrs.y2 });
    node.children.forEach(child => visit(child, x, y));
  };
  visit(root, 0, 0);
  const [, , width, height] = String(root.attrs.viewBox || '0 0 0 0').split(' ').map(Number);
  return { texts, lines, width, height };
}

/** True when a line passes through the inside of a box. @param {{ x1: number, y1: number, x2: number, y2: number }} segment @param {PlacedText} box */
function crosses({ x1, y1, x2, y2 }, box) {
  // The letters don't fill their box, so a line along its edge is fine.
  const [left, right, top, bottom] = [box.x + 1, box.x + box.width - 1, box.y + 2, box.y + box.height - 2];
  let from = 0;
  let to = 1;
  for (const [start, change, low, high] of [[x1, x2 - x1, left, right], [y1, y2 - y1, top, bottom]]) {
    if (change === 0) {
      if (start <= low || start >= high) return false;
    } else {
      const a = (low - start) / change;
      const b = (high - start) / change;
      from = Math.max(from, Math.min(a, b));
      to = Math.min(to, Math.max(a, b));
    }
  }
  return from < to;
}

/** @param {SvgNode} root the node that drawing() gives @returns {string[]} one line for each problem, none when it is fine */
export function findLayoutProblems(root) {
  const { texts, lines, width, height } = readLayout(root);
  const frame = { x: 0, y: 0, width, height };
  return texts.flatMap((text, index) => [
    ...(text.size < SMALLEST_TEXT ? [`"${text.text}" is ${text.size} px, smaller than ${SMALLEST_TEXT}`] : []),
    ...(boxInside(text, frame) ? [] : [`"${text.text}" runs out of the ${width} by ${height} picture (${Math.round(text.x)} to ${Math.round(text.x + text.width)}, ${Math.round(text.y)} to ${Math.round(text.y + text.height)})`]),
    ...texts.slice(index + 1).filter(other => boxesOverlap(text, other)).map(other => `"${text.text}" overlaps "${other.text}"`),
    ...(!text.halo && lines.some(segment => crosses(segment, text)) ? [`a line runs through "${text.text}"`] : []),
  ]);
}
