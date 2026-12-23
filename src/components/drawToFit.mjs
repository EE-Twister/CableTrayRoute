/**
 * Draws a chart at the width of the box it sits in, and again when that width
 * changes. Text keeps its size, because the chart is drawn narrower and not
 * shrunk like a picture.
 *
 *   drawToFit(svg, ({ width, height }) => { ...draw into svg... });
 *
 * The width attribute in the page is the widest the chart gets. `draw` may keep
 * reading svg.getAttribute('width'): it is set before every call. When a chart
 * needs more room than the box has (`min`, for example 18 px a bar), the box
 * scrolls sideways.
 */
const DEFAULT_MIN = 280;
const watched = new WeakMap();

/** The width a chart gets: the room there is, but never under `min` nor over `max`. */
export function fittedWidth(room, { min = DEFAULT_MIN, max = 800 } = {}) {
  if (!(room > 0)) return max;
  return Math.round(Math.max(Math.min(min, max), Math.min(room, max)));
}

const isSvg = element => /^svg$/i.test(element.tagName);

/** Take everything out of a drawing but its title and description. */
export function clearDrawing(svg) {
  if (!isSvg(svg)) return;
  [...svg.children].filter(node => !/^(title|desc)$/i.test(node.tagName)).forEach(node => node.remove());
}

function roomFor(svg) {
  const box = svg.parentElement;
  if (!box?.clientWidth) return 0;
  const style = typeof getComputedStyle === 'function' ? getComputedStyle(box) : null;
  const padding = (parseFloat(style?.paddingLeft) || 0) + (parseFloat(style?.paddingRight) || 0);
  return box.clientWidth - padding;
}

/**
 * @param {SVGElement|HTMLCanvasElement} svg the chart, with a width and a height attribute
 * @param {(size: {width: number, height: number}) => void} draw clears the chart and draws it
 * @param {{min?: number|(() => number), max?: number}} [options]
 */
export function drawToFit(svg, draw, { min = DEFAULT_MIN, max } = {}) {
  if (!svg) return;
  if (!svg.dataset.fullWidth) svg.dataset.fullWidth = String(max || Number(svg.getAttribute('width')) || 800);
  const height = Number(svg.getAttribute('height')) || 300;
  const redraw = force => {
    const smallest = typeof min === 'function' ? min() : min;
    const full = Math.max(Number(svg.dataset.fullWidth), smallest);
    const width = fittedWidth(roomFor(svg), { min: smallest, max: full });
    if (!force && Number(svg.getAttribute('width')) === width) return;
    svg.setAttribute('width', String(width));
    if (isSvg(svg)) svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    clearDrawing(svg);
    draw({ width, height });
  };
  svg.parentElement?.classList.add('drawing-box');
  redraw(true);
  watched.get(svg)?.disconnect();
  if (typeof ResizeObserver !== 'function' || !svg.parentElement) return;
  const watcher = new ResizeObserver(() => { if (svg.isConnected) redraw(false); else watcher.disconnect(); });
  watcher.observe(svg.parentElement);
  watched.set(svg, watcher);
}
