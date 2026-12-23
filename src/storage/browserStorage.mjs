// @ts-check
/**
 * The browser storage behind projectStorage.js: localStorage, with the largest project values moved
 * to IndexedDB when localStorage is full (./overflowStorage.mjs, docs/project-storage-size.md).
 *
 * When an earlier page moved values to IndexedDB, this module waits for them at top level, before
 * projectStorage.js loads the project, so no page reads a missing project and saves over it. That is
 * the one top-level await scripts/checkTopLevelAwait.mjs allows (marked by `hydrateOverflow`).
 * While it waits, late DOMContentLoaded and load listeners are run by ./lateReadyListeners.mjs.
 * Without IndexedDB (Node, some private windows) this is plain localStorage.
 */
import { createIndexedDbBackend, createOverflowStorage } from './overflowStorage.mjs';
import { runLateReadyListeners } from './lateReadyListeners.mjs';

const INSTANCE = Symbol.for('cabletrayroute.overflowStorage');
const SETTING_KEYS = new Set(['ctrSession', 'collapsedGroups', 'theme', 'units']);

/**
 * Values only projectStorage.js reads may move: the project record, the named saves, the work typed
 * with no project open, the conduit cache and the scenario copies (`base:cableSchedule`). Session,
 * theme, units and sign-in keys stay in localStorage, where other code and other tabs read them directly.
 * @param {string} key
 */
export function canMoveToIndexedDb(key) {
  if (key === 'CTR_PROJECT_V1' || key === 'CTR_SAVED_PROJECTS_V1' || key === 'CTR_SCRATCH_V1' || key === 'CTR_CONDUITS') return true;
  const separator = key.indexOf(':');
  if (separator <= 0) return false;
  return /^[A-Za-z0-9_-]{1,64}$/.test(key.slice(0, separator)) && !SETTING_KEYS.has(key.slice(separator + 1));
}

function createBrowserStorage() {
  const win = typeof window === 'undefined' ? null : window;
  if (!win || typeof indexedDB === 'undefined' || typeof StorageEvent === 'undefined') return null;
  /** @type {Storage} */
  let local;
  try {
    local = win.localStorage;
  } catch {
    return null;
  }
  if (!local) return null;
  /** @type {Storage | null} */
  let session = null;
  try {
    session = win.sessionStorage;
  } catch { /* without it a write lost to an unload is not reported on the next page */ }
  const storage = createOverflowStorage({ local, session, backend: createIndexedDbBackend(indexedDB), canMove: canMoveToIndexedDb });
  /** @type {WeakSet<Event>} */
  const relayed = new WeakSet();
  // Capture phase, so the index and the localStorage removals of moved values are hidden from the
  // page's own listeners, which receive the moved values as ordinary storage events instead.
  win.addEventListener('storage', event => {
    if (relayed.has(event) || (event.storageArea && event.storageArea !== local)) return;
    const hide = storage.handleStorageEvent(event, (key, oldValue, newValue) => {
      const relay = new StorageEvent('storage', { key, oldValue, newValue, url: win.location.href, storageArea: local });
      relayed.add(relay);
      win.dispatchEvent(relay);
    });
    if (hide) event.stopImmediatePropagation();
  }, true);
  holdNavigationWhileWriting(win, storage);
  return storage;
}

/**
 * A page that unloads while a large IndexedDB write is still committing loses that write (Edge
 * dropped a 13 MB value when the next page opened at once). So the page's own navigations (links,
 * `location` changes, reloads) wait until the moved values have been written, for up to 15 s.
 * Without the Navigation API, or for a navigation the page cannot cancel, the browser asks before
 * leaving instead; the next page reports a write that still did not arrive.
 * @param {Window} win
 * @param {ReturnType<typeof createOverflowStorage>} storage
 */
function holdNavigationWhileWriting(win, storage) {
  const writing = () => storage.diagnostics().pendingWrites > 0;
  const written = () => Promise.race([storage.flush(), new Promise(resolve => setTimeout(resolve, 15_000))]);
  const navigation = /** @type {any} */ (win).navigation;
  if (navigation && typeof navigation.addEventListener === 'function') {
    navigation.addEventListener('navigate', /** @param {any} event */ event => {
      if (!writing() || !event.cancelable || event.destination.sameDocument || event.downloadRequest !== null
          || event.formData || event.navigationType === 'traverse') return;
      event.preventDefault();
      const { url } = event.destination;
      const type = event.navigationType;
      written().then(() => {
        if (type === 'reload') navigation.reload();
        else navigation.navigate(url, { history: type === 'replace' ? 'replace' : 'push' });
      });
    });
  }
  win.addEventListener('beforeunload', event => {
    if (!writing()) return;
    event.preventDefault();
    event.returnValue = '';
  });
}

/** @type {ReturnType<typeof createOverflowStorage> | null} */
export const browserStorage = /** @type {any} */ (globalThis)[INSTANCE] !== undefined
  ? /** @type {any} */ (globalThis)[INSTANCE]
  : (/** @type {any} */ (globalThis)[INSTANCE] = createBrowserStorage());

if (browserStorage && browserStorage.needsHydration()) {
  runLateReadyListeners(document, window);
  await browserStorage.hydrateOverflow();
}
