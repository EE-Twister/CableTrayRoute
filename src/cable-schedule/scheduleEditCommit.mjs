// @ts-check
// Typing in a Cable Schedule cell fires an `input` event per keystroke. Each
// commit merges every row into the stored cables, persists them with
// dataStore.setCables and adds an undo step, which takes hundreds of
// milliseconds on large schedules. Keystrokes therefore only schedule a
// commit; the burst is committed once, `delayMs` after the last keystroke, as
// one save and one undo step.
//
// Until then the stored cables lag the table, so every path that reads or
// replaces them must end the burst first:
// - flush() commits now: on `change` and focus leaving the table body, on any
//   pointer input, on a keyboard shortcut or a key pressed outside the table
//   body (undo, redo, save), before a collaborator's patch is applied, and
//   when the page is hidden or unloaded.
// - commitNow() commits at once and drops the pending timer (row actions,
//   the row editor, a select's `change`).
// - cancel() drops the pending commit when the table is being replaced (undo
//   or redo restoring a step, cables changed elsewhere).

import { withoutReplacedLengths } from '../../utils/cableLength.mjs';

/** Quiet time after the last keystroke before the edit is committed. */
export const SCHEDULE_EDIT_COMMIT_DELAY_MS = 300;

/**
 * Merge the rows read from the table with the stored cables, keeping stored
 * fields that have no table column. A row is matched to its stored cable by id
 * only: a row inserted above another is a new cable, and must not take the
 * circuit id, target or route of the cable that was in its place. The lookup is
 * indexed once, so the merge is O(n).
 *
 * The resistance override and the parallel runs are also stored under older
 * names. Those follow the column only when the column itself was changed: a
 * cable that has just the older name keeps it.
 *
 * @param {Array<Record<string, any>>} visibleRows rows from TableManager.getData()
 * @param {Array<Record<string, any>> | null | undefined} storedRows the stored cables
 * @returns {Array<Record<string, any>>}
 */
export function mergeScheduleRows(visibleRows, storedRows) {
  /** @type {Map<any, Record<string, any>>} */
  const byId = new Map();
  (Array.isArray(storedRows) ? storedRows : []).forEach(entry => {
    if (entry?.id && !byId.has(entry.id)) byId.set(entry.id, entry);
  });
  return (Array.isArray(visibleRows) ? visibleRows : []).map(row => {
    const storedRow = (row.id ? byId.get(row.id) : undefined) || {};
    const next = { ...storedRow, ...row };
    if (row.impedance !== undefined && row.impedance !== storedRow.impedance) {
      if (row.impedance === '' || row.impedance == null) delete next.impedance_per_1000ft;
      else next.impedance_per_1000ft = row.impedance;
    }
    if (row.parallel_count !== undefined && row.parallel_count !== storedRow.parallel_count) {
      if (row.parallel_count === '' || row.parallel_count == null) {
        delete next.parallel_runs;
        delete next.parallel;
      } else {
        next.parallel_runs = row.parallel_count;
        next.parallel = row.parallel_count;
      }
    }
    return withoutReplacedLengths(storedRow, next);
  });
}

/**
 * @typedef {{
 *   schedule: () => void,
 *   flush: () => boolean,
 *   commitNow: () => void,
 *   cancel: () => boolean,
 *   readonly pending: boolean
 * }} ScheduleEditCommitter
 */

/**
 * @param {{
 *   commit: (reason: { burst: boolean }) => void,
 *   delayMs?: number,
 *   setTimer?: (callback: () => void, delayMs: number) => unknown,
 *   clearTimer?: (handle: any) => void
 * }} options
 * @returns {ScheduleEditCommitter}
 */
export function createScheduleEditCommitter({
  commit,
  delayMs = SCHEDULE_EDIT_COMMIT_DELAY_MS,
  setTimer = (callback, ms) => setTimeout(callback, ms),
  clearTimer = handle => clearTimeout(handle)
}) {
  if (typeof commit !== 'function') throw new TypeError('commit must be provided');
  let pending = false;
  /** @type {unknown} */
  let timer = null;

  const cancel = () => {
    if (!pending) return false;
    clearTimer(timer);
    timer = null;
    pending = false;
    return true;
  };

  // cancel() first, so a commit that ends a burst never re-enters it.
  // `burst: true` tells the commit that only typing happened since the last one.
  const flush = () => {
    if (!cancel()) return false;
    commit({ burst: true });
    return true;
  };

  return {
    schedule() {
      if (pending) clearTimer(timer);
      pending = true;
      timer = setTimer(flush, delayMs);
    },
    flush,
    commitNow() {
      cancel();
      commit({ burst: false });
    },
    cancel,
    get pending() {
      return pending;
    }
  };
}

/**
 * Flush a pending commit whenever anything else may read or replace the
 * stored cables. Document and window listeners run in the capture phase, so
 * they come before the page's own handlers (site.js's undo shortcut, toolbar
 * buttons, site.js applying a collaborator's patch). Returns a function that
 * removes them.
 *
 * @param {{
 *   committer: Pick<ScheduleEditCommitter, 'flush'>,
 *   documentRef: { addEventListener: Function, removeEventListener: Function, visibilityState?: string },
 *   windowRef?: { addEventListener: Function, removeEventListener: Function } | null,
 *   tbody?: { addEventListener: Function, removeEventListener: Function, contains?: (node: any) => boolean } | null
 * }} deps
 */
export function bindScheduleEditFlushTriggers({ committer, documentRef, windowRef = null, tbody = null }) {
  const flush = () => { committer.flush(); };
  /** @param {any} event */
  const onKeyDown = event => {
    // Typing in the table keeps the burst open; shortcuts (Ctrl+Z, Ctrl+S)
    // and keys pressed anywhere else commit it first.
    const inBody = tbody && typeof tbody.contains === 'function' && tbody.contains(event?.target);
    if (!inBody || event?.ctrlKey || event?.metaKey || event?.altKey) flush();
  };
  const onVisibility = () => { if (documentRef.visibilityState === 'hidden') flush(); };
  /** @type {Array<[any, string, (event: any) => void, boolean]>} */
  const bindings = [
    [documentRef, 'keydown', onKeyDown, true],
    [documentRef, 'pointerdown', flush, true],
    [documentRef, 'visibilitychange', onVisibility, true]
  ];
  if (tbody) {
    bindings.push([tbody, 'change', flush, false], [tbody, 'focusout', flush, false]);
  }
  if (windowRef) {
    // ctr:remote-patch is dispatched on the document; a capturing window
    // listener runs before site.js applies the patch to storage.
    bindings.push(
      [windowRef, 'ctr:remote-patch', flush, true],
      [windowRef, 'beforeunload', flush, true],
      [windowRef, 'pagehide', flush, true]
    );
  }
  bindings.forEach(([target, type, listener, capture]) => target.addEventListener(type, listener, capture));
  return () => bindings.forEach(([target, type, listener, capture]) => target.removeEventListener(type, listener, capture));
}
