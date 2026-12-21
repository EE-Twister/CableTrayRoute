// @ts-check
// Rapid repeats of one edit (holding or tapping an arrow key to nudge the
// selection) become one undo step and one save. The first edit of a burst
// adds the undo step; each later edit of the same kind updates that step in
// place, and the diagram is saved once, `delayMs` after the last edit.
//
// Until then the saved diagram lags the editor, so every path that reads or
// replaces it must end the burst first:
// - flush() saves now: before another undo step, undo, redo or a checkpoint
//   restore, before a collaborator's patch is applied, on any other key or
//   pointer input (which covers export, study runs and the save button), and
//   when the page is hidden or unloaded.
// - cancel() drops the pending save: when a save is already under way, or
//   when the editor state is being replaced (sheet load, import, a
//   collaborator's diagram) and a late save would overwrite it.

/** Quiet time after the last repeated edit before the diagram is saved. */
export const EDIT_BURST_DELAY_MS = 400;

/**
 * @typedef {{ kind: string, count: number }} EditBurst
 * @typedef {{
 *   record: (kind: string) => boolean,
 *   flush: () => boolean,
 *   cancel: () => boolean,
 *   readonly pending: EditBurst | null
 * }} EditBurstCoalescer
 */

/**
 * @param {{
 *   startBurst: (kind: string) => void,
 *   continueBurst?: (burst: EditBurst) => void,
 *   persist: () => void,
 *   delayMs?: number,
 *   setTimer?: (callback: () => void, delayMs: number) => unknown,
 *   clearTimer?: (handle: any) => void
 * }} options
 *   startBurst adds the undo step for the first edit of a burst;
 *   continueBurst updates that step after each later edit;
 *   persist saves the diagram.
 * @returns {EditBurstCoalescer}
 */
export function createEditBurstCoalescer({
  startBurst,
  continueBurst = () => {},
  persist,
  delayMs = EDIT_BURST_DELAY_MS,
  setTimer = (callback, ms) => setTimeout(callback, ms),
  clearTimer = handle => clearTimeout(handle)
}) {
  if (typeof startBurst !== 'function') throw new TypeError('startBurst must be provided');
  if (typeof persist !== 'function') throw new TypeError('persist must be provided');

  /** @type {{ kind: string, count: number, timer: unknown } | null} */
  let burst = null;

  const cancel = () => {
    if (!burst) return false;
    clearTimer(burst.timer);
    burst = null;
    return true;
  };

  // cancel() first, so a save that ends a burst never re-enters it.
  const flush = () => {
    if (!cancel()) return false;
    persist();
    return true;
  };

  return {
    /**
     * Note one edit. Returns true when it started a new burst (and undo step).
     * @param {string} kind
     */
    record(kind) {
      let started = false;
      if (burst && burst.kind === kind) {
        burst.count += 1;
        clearTimer(burst.timer);
        continueBurst({ kind, count: burst.count });
      } else {
        flush();
        startBurst(kind);
        burst = { kind, count: 1, timer: null };
        started = true;
      }
      burst.timer = setTimer(flush, delayMs);
      return started;
    },
    flush,
    cancel,
    get pending() {
      return burst ? { kind: burst.kind, count: burst.count } : null;
    }
  };
}

const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'AltGraph']);
const NUDGE_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

/**
 * Whether a keydown can continue a nudge burst: a plain or Shift arrow key, or
 * a modifier pressed on its own (holding Shift before the next arrow).
 * @param {{ key?: string, altKey?: boolean, ctrlKey?: boolean, metaKey?: boolean }} event
 */
export function continuesNudgeBurst(event) {
  const key = String(event?.key || '');
  if (MODIFIER_KEYS.has(key)) return true;
  return NUDGE_KEYS.has(key) && !event.altKey && !event.ctrlKey && !event.metaKey;
}

/**
 * Flush a pending burst whenever anything else may read or replace the saved
 * diagram. Listeners run in the capture phase so they come before the page's
 * own handlers (the undo shortcut, toolbar buttons, site.js applying a
 * collaborator's patch). Returns a function that removes them.
 *
 * @param {{
 *   coalescer: Pick<EditBurstCoalescer, 'flush'>,
 *   documentRef: { addEventListener: Function, removeEventListener: Function, visibilityState?: string },
 *   windowRef?: { addEventListener: Function, removeEventListener: Function } | null
 * }} deps
 */
export function bindEditBurstFlushTriggers({ coalescer, documentRef, windowRef = null }) {
  const flush = () => { coalescer.flush(); };
  /** @param {any} event */
  const onKeyDown = event => { if (!continuesNudgeBurst(event)) flush(); };
  const onVisibility = () => { if (documentRef.visibilityState === 'hidden') flush(); };
  /** @type {Array<[any, string, (event: any) => void]>} */
  const bindings = [
    [documentRef, 'keydown', onKeyDown],
    [documentRef, 'pointerdown', flush],
    [documentRef, 'visibilitychange', onVisibility]
  ];
  if (windowRef) {
    // ctr:remote-patch is dispatched on the document; a capturing window
    // listener runs before site.js applies the patch to storage.
    bindings.push([windowRef, 'ctr:remote-patch', flush], [windowRef, 'beforeunload', flush], [windowRef, 'pagehide', flush]);
  }
  bindings.forEach(([target, type, listener]) => target.addEventListener(type, listener, true));
  return () => bindings.forEach(([target, type, listener]) => target.removeEventListener(type, listener, true));
}
