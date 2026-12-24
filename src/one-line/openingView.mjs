// @ts-check
/**
 * Calls refit when the canvas changes size, and release as soon as someone uses the page,
 * so that a view a person chose is never moved.
 *
 * @param {{ host: Element | null, refit: () => void, release: () => void, win?: Window & typeof globalThis }} input
 */
export function onCanvasResize({ host, refit, release, win = window }) {
  if (!host || typeof win.ResizeObserver !== 'function') return;
  let size = '';
  new win.ResizeObserver(() => {
    const box = /** @type {HTMLElement} */ (host);
    const now = `${box.offsetWidth} ${box.offsetHeight}`;
    // The outer size: scroll bars that come or go with the zoom must not start another round.
    if (now === size) return;
    size = now;
    refit();
  }).observe(host);
  ['pointerdown', 'wheel', 'keydown', 'touchstart'].forEach(name => win.addEventListener(name, release, { capture: true, passive: true }));
}

/** The smallest zoom at which a device tag (13 px) and a cable name (15 px) can still be read. */
export const READABLE_ZOOM = 0.8;

/**
 * The zoom a drawing opens at. All of it when its tags can be read that way; otherwise the smallest zoom that can be
 * read, as long as its whole width shows, or nearly, and a good part of its height; a drawing much larger than the
 * window opens whole.
 *
 * @param {{ width: number, height: number, viewWidth: number, viewHeight: number, maxZoom?: number, pad?: number }} input
 * @returns {{ zoom: number, whole: boolean }}
 */
export function openingZoomFor({ width, height, viewWidth, viewHeight, maxZoom = 1, pad = 40 }) {
  const fit = Math.min(viewWidth / (width + pad * 2), viewHeight / (height + pad * 2), maxZoom);
  if (fit >= READABLE_ZOOM || !(fit > 0)) return { zoom: fit > 0 ? fit : maxZoom, whole: true };
  const share = (/** @type {number} */ view, /** @type {number} */ size) => Math.min(1, view / (size * READABLE_ZOOM));
  const readable = share(viewWidth, width) >= 0.9 && share(viewHeight, height) >= 0.4;
  return readable ? { zoom: READABLE_ZOOM, whole: false } : { zoom: fit, whole: true };
}
