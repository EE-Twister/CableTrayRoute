// @ts-check
/**
 * Run DOMContentLoaded and load listeners that page code adds after those events have fired.
 *
 * Installed only while a page waits at start-up for project data that an earlier page moved to
 * IndexedDB (src/storage/browserStorage.mjs). The page bundle then finishes evaluating after
 * DOMContentLoaded, and the shared shell in site.js, like many pages, registers its navigation,
 * shortcuts and project links from DOMContentLoaded listeners, which would otherwise never run.
 * Listeners added before the event fires are left to the browser.
 */

const INSTALLED = Symbol.for('cabletrayroute.lateReadyListeners');

/**
 * @param {Document} doc
 * @param {Window} win
 */
export function runLateReadyListeners(doc, win) {
  const state = /** @type {Record<symbol, boolean>} */ (/** @type {unknown} */ (win));
  if (state[INSTALLED]) return;
  state[INSTALLED] = true;
  const timing = /** @type {PerformanceNavigationTiming | undefined} */ (win.performance?.getEntriesByType?.('navigation')?.[0]);
  /** @type {Record<string, boolean>} */
  const fired = {
    DOMContentLoaded: Boolean(timing && timing.domContentLoadedEventStart > 0),
    load: doc.readyState === 'complete' || Boolean(timing && timing.loadEventStart > 0)
  };
  doc.addEventListener('DOMContentLoaded', () => { fired.DOMContentLoaded = true; }, { once: true });
  win.addEventListener('load', () => { fired.load = true; }, { once: true });

  /** @type {Record<string, Array<[EventTarget, EventListenerOrEventListenerObject]>>} */
  const queued = { DOMContentLoaded: [], load: [] };
  let scheduled = false;
  const flush = () => {
    scheduled = false;
    for (const type of ['DOMContentLoaded', 'load']) {
      for (const [target, listener] of queued[type].splice(0)) {
        const event = new Event(type);
        try {
          if (typeof listener === 'function') listener.call(target, event);
          else listener.handleEvent(event);
        } catch (error) {
          // Report and carry on, as the browser does for a throwing listener.
          if (typeof win.reportError === 'function') win.reportError(error);
          else console.error(error);
        }
      }
    }
  };

  /**
   * @param {EventTarget} target
   * @param {string[]} types
   */
  const hook = (target, types) => {
    const add = target.addEventListener;
    target.addEventListener = function addEventListener(type, listener, options) {
      if (listener && types.includes(type) && fired[type]) {
        queued[type].push([this, listener]);
        if (!scheduled) {
          scheduled = true;
          setTimeout(flush, 0);
        }
        return;
      }
      add.call(this, type, listener, options);
    };
  };
  hook(doc, ['DOMContentLoaded']);
  hook(win, ['DOMContentLoaded', 'load']);
}
