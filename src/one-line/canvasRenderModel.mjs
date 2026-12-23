// @ts-check
// The bookkeeping one-line render() does while it draws: the bounds of
// everything drawn (used to size the viewport) and the shapes of the background
// underlay, selection marquee and junction dots. canvasRenderView.mjs draws
// them; oneline.js owns the render loop. connectionLabelLayout.mjs places the
// cable names.

/**
 * @typedef {{ left: number, top: number, right: number, bottom: number }} LabelBox
 */

export const BACKGROUND_UNDERLAY_DEFAULT_OPACITY = 0.4;
export const JUNCTION_DOT = Object.freeze({ radius: 3.2, color: '#111827', stroke: 'var(--ol-canvas-bg, #ffffff)', strokeWidth: 1.2 });
export const MARQUEE_STYLES = Object.freeze({
  crossing: Object.freeze({ fill: 'rgba(76, 175, 80, 0.15)', stroke: '#4caf50', dash: '6 4' }),
  window: Object.freeze({ fill: 'rgba(33, 150, 243, 0.15)', stroke: '#2196f3', dash: null })
});

/**
 * Tracks the extent of the points and boxes it is shown. Points that are not
 * finite are ignored.
 */
export function createBoundsAccumulator() {
  const state = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  /**
   * @param {number} x
   * @param {number} y
   */
  const includePoint = (x, y) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    state.minX = Math.min(state.minX, x);
    state.minY = Math.min(state.minY, y);
    state.maxX = Math.max(state.maxX, x);
    state.maxY = Math.max(state.maxY, y);
  };
  /** @param {LabelBox | null | undefined} bounds */
  const includeBounds = bounds => {
    if (!bounds) return;
    includePoint(bounds.left, bounds.top);
    includePoint(bounds.right, bounds.bottom);
  };
  return { state, includePoint, includeBounds };
}

/**
 * The background image underlay for a sheet, or null when it is hidden or has
 * no image.
 *
 * @param {{ url?: string, visible?: boolean, opacity?: number } | null | undefined} image
 * @returns {{ href: string, opacity: string } | null}
 */
export function backgroundUnderlaySpec(image) {
  if (!image || image.visible === false || !image.url) return null;
  return { href: image.url, opacity: String(image.opacity ?? BACKGROUND_UNDERLAY_DEFAULT_OPACITY) };
}

/**
 * The rectangle and colours of the drag-selection marquee. Dragging right to
 * left selects anything it touches (crossing), left to right only what it
 * encloses (window).
 *
 * @param {{ active?: boolean, x1: number, y1: number, x2: number, y2: number } | null | undefined} marquee
 */
export function marqueeSpec(marquee) {
  if (!marquee || !marquee.active) return null;
  const crossing = marquee.x2 < marquee.x1;
  return {
    x: Math.min(marquee.x1, marquee.x2),
    y: Math.min(marquee.y1, marquee.y2),
    width: Math.abs(marquee.x2 - marquee.x1),
    height: Math.abs(marquee.y2 - marquee.y1),
    ...(crossing ? MARQUEE_STYLES.crossing : MARQUEE_STYLES.window)
  };
}
