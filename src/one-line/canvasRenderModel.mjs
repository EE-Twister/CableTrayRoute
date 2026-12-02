// @ts-check
// The bookkeeping one-line render() does while it draws: the bounds of
// everything drawn (used to size the viewport), where connection labels go so
// they miss each other and the components, and the shapes of the background
// underlay, selection marquee and junction dots. canvasRenderView.mjs draws
// them; oneline.js owns the render loop.

/**
 * @typedef {{ left: number, top: number, right: number, bottom: number }} LabelBox
 * @typedef {{ x: number, y: number, textAnchor?: string }} LabelPosition
 */

/** Gap kept between two connection labels, in diagram units. */
export const LABEL_COLLISION_PADDING = 14;
/** Font size connection labels are measured at. */
export const CONNECTION_LABEL_FONT_SIZE = 12;
/** Vertical steps tried, in each direction, to move a label off a collision. */
export const LABEL_OFFSET_STEP = 18;
export const LABEL_OFFSET_LIMIT = 216;
/** Where a label goes when every step collides. */
export const LABEL_FALLBACK_OFFSET = -234;

export const BACKGROUND_UNDERLAY_DEFAULT_OPACITY = 0.4;
export const JUNCTION_DOT = Object.freeze({ radius: 3.2, color: '#111827', stroke: 'var(--ol-canvas-bg, #ffffff)', strokeWidth: 1.2 });
export const MARQUEE_STYLES = Object.freeze({
  crossing: Object.freeze({ fill: 'rgba(76, 175, 80, 0.15)', stroke: '#4caf50', dash: '6 4' }),
  window: Object.freeze({ fill: 'rgba(33, 150, 243, 0.15)', stroke: '#2196f3', dash: null })
});

/**
 * @param {LabelBox} a
 * @param {LabelBox} b
 * @param {number} [padding]
 */
export function boxesOverlap(a, b, padding = LABEL_COLLISION_PADDING) {
  return !(
    a.right + padding < b.left
    || a.left - padding > b.right
    || a.bottom + padding < b.top
    || a.top - padding > b.bottom
  );
}

/**
 * The box a connection label occupies, given its anchor.
 *
 * @param {LabelPosition} position
 * @param {string} text
 * @param {(text: string, fontSize: number) => number} measureText
 * @returns {LabelBox}
 */
export function connectionLabelBox(position, text, measureText) {
  const width = measureText(text, CONNECTION_LABEL_FONT_SIZE);
  const left = position.textAnchor === 'start'
    ? position.x
    : position.textAnchor === 'end'
      ? position.x - width
      : position.x - width / 2;
  return { left, top: position.y - 9, right: left + width, bottom: position.y + 9 };
}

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
 * Places connection labels so they avoid the boxes already taken. Each
 * accepted label is added to the taken boxes, so later labels avoid it too.
 *
 * @param {{
 *   boxes: LabelBox[],
 *   createIndex: (boxes: LabelBox[]) => { add: (box: LabelBox) => void, hasOverlap: (box: LabelBox, overlaps: (a: LabelBox, b: LabelBox) => boolean, padding?: number) => boolean },
 *   measureText: (text: string, fontSize: number) => number,
 *   symmetricOffsets: (step: number, limit: number) => number[]
 * }} deps
 * @returns {(position: LabelPosition, text: string) => LabelPosition}
 */
export function createConnectionLabelPlacer({ boxes, createIndex, measureText, symmetricOffsets }) {
  const index = createIndex(boxes);
  /** @param {LabelBox} box */
  const take = box => {
    boxes.push(box);
    index.add(box);
  };
  return (position, text) => {
    for (const offset of symmetricOffsets(LABEL_OFFSET_STEP, LABEL_OFFSET_LIMIT)) {
      const candidate = { ...position, y: position.y + offset };
      const box = connectionLabelBox(candidate, text, measureText);
      if (!index.hasOverlap(box, (a, b) => boxesOverlap(a, b), LABEL_COLLISION_PADDING)) {
        take(box);
        return candidate;
      }
    }
    const fallback = { ...position, y: position.y + LABEL_FALLBACK_OFFSET };
    take(connectionLabelBox(fallback, text, measureText));
    return fallback;
  };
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
