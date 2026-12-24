// @ts-check
// The numbers behind exporting the One-Line as an SVG or PNG image: the frame around
// the drawn content, the file name, and a bitmap scale that stays inside what a
// browser canvas can hold. Nothing here touches the DOM; exporters/image.js does.

export const IMAGE_EXPORT = Object.freeze({
  margin: 40,
  noticeHeight: 28,
  pngScale: 2,
  maxCanvasSide: 16384,
  maxCanvasPixels: 100_000_000
});

/** Elements that only help while editing (selection, handles, ports) and do not belong in an image. */
export const EDITING_AID_SELECTOR = '.bus-handle, .annotation-handle, .selection-marquee, .find-highlight, .port, .port-active, .port-used';

/**
 * The frame to export: the drawn content with a margin, and room above for a review notice.
 *
 * @param {{ x: number, y: number, width: number, height: number }} content
 * @param {{ margin?: number, hasNotice?: boolean }} [options]
 * @returns {{ x: number, y: number, width: number, height: number, noticeY: number }}
 */
export function exportFrame(content, { margin = IMAGE_EXPORT.margin, hasNotice = false } = {}) {
  const notice = hasNotice ? IMAGE_EXPORT.noticeHeight : 0;
  const x = content.x - margin;
  const y = content.y - margin - notice;
  return {
    x,
    y,
    width: Math.max(1, content.width + margin * 2),
    height: Math.max(1, content.height + margin * 2 + notice),
    noticeY: y + IMAGE_EXPORT.noticeHeight * 0.65
  };
}

/**
 * The bitmap scale for a frame: the preferred scale, reduced until the canvas fits
 * the browser's side and pixel limits.
 *
 * @param {number} width
 * @param {number} height
 * @param {number} [preferred]
 */
export function pngScaleFor(width, height, preferred = IMAGE_EXPORT.pngScale) {
  if (!(width > 0) || !(height > 0)) return 1;
  const { maxCanvasSide, maxCanvasPixels } = IMAGE_EXPORT;
  const bySide = maxCanvasSide / Math.max(width, height);
  const byArea = Math.sqrt(maxCanvasPixels / (width * height));
  return Math.max(0.05, Math.min(preferred, bySide, byArea));
}

/**
 * A file name from the sheet name, safe on every platform.
 *
 * @param {unknown} sheetName
 * @param {'svg' | 'png'} extension
 */
export function exportFileName(sheetName, extension) {
  const base = String(sheetName || '').trim().replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase();
  return `${base || 'oneline'}.${extension}`;
}

/**
 * The computed style properties copied onto each element so the image does not depend on the page's stylesheet.
 * Labels carry a white outline drawn beneath their letters; without `paint-order` it is drawn on top and hides them.
 */
export const INLINED_STYLE_PROPERTIES = Object.freeze([
  'fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-dasharray', 'stroke-opacity', 'stroke-linecap', 'stroke-linejoin', 'paint-order',
  'opacity', 'font-family', 'font-size', 'font-weight', 'font-style', 'text-anchor', 'dominant-baseline', 'visibility', 'display'
]);
