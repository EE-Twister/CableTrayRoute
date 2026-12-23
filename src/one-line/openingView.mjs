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
