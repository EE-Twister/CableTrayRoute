// @ts-check
/**
 * The parts of the Ground Grid drawings that carry words: dimensions with their text beside the line, and the legend
 * in a strip of its own above the drawing, so neither lies on the grid.
 */
import { h, label, line, textWidth } from '../components/svgKit.mjs';

const SIZE = 13;

/**
 * A dimension with a line across each end. The text of an upright one stands beside it, left or right.
 * @param {{ x1: number, y1: number, x2: number, y2: number, text: string, side?: 'above' | 'below' | 'left' | 'right' }} place
 */
export function dimensionNode({ x1, y1, x2, y2, text, side = 'above' }) {
  const upright = side === 'left' || side === 'right';
  const [x, y] = [(x1 + x2) / 2, (y1 + y2) / 2];
  const [tickX, tickY] = upright ? [5, 0] : [0, 5];
  /** @type {Record<string, [number, number, 'middle' | 'end' | 'start']>} */
  const at = { above: [x, y - 8, 'middle'], below: [x, y + 17, 'middle'], left: [x - 9, y + 4, 'end'], right: [x + 9, y + 4, 'start'] };
  const [textX, textY, anchor] = at[side];
  return h('g', { class: 'grid-dimension' },
    line(x1, y1, x2, y2, 'grid-dimension-line'),
    line(x1 - tickX, y1 - tickY, x1 + tickX, y1 + tickY, 'grid-dimension-line'),
    line(x2 - tickX, y2 - tickY, x2 + tickX, y2 + tickY, 'grid-dimension-line'),
    label(textX, textY, text, { anchor, size: SIZE, halo: true, className: 'grid-dimension-text' }));
}

/**
 * The legend, one item after the other, on a new row when the width is used up.
 * @param {Array<{ mark: 'line' | 'dot' | 'box', className: string, text: string }>} items
 * @param {{ x?: number, y?: number, width: number }} place
 * @returns {{ node: import('../components/svgKit.mjs').SvgNode, bottom: number }}
 */
export function legendNode(items, { x = 14, y = 12, width }) {
  let [left, top] = [x, y];
  const drawn = items.map(({ mark, className, text }) => {
    const wide = 34 + textWidth(text, SIZE);
    if (left > x && left + wide > x + width) [left, top] = [x, top + 20];
    const [at, middle] = [left, top + 8];
    left += wide + 18;
    const sign = mark === 'line' ? line(at, middle, at + 26, middle, className)
      : mark === 'dot' ? h('circle', { cx: at + 13, cy: middle, r: 5, class: className })
        : h('rect', { x: at, y: middle - 5, width: 26, height: 10, class: className });
    return [sign, label(at + 34, middle + 4, text, { size: SIZE, className: 'grid-legend-text' })];
  });
  return { node: h('g', { class: 'grid-legend' }, drawn), bottom: top + 18 };
}
