// @ts-check
/**
 * Browser storage for projects larger than the localStorage quota (docs/project-storage-size.md).
 *
 * localStorage stays the store for every value that fits. When a write is refused for quota, the
 * value being written and the other large project values move to IndexedDB. A move is in two
 * phases, so the last saved copy is never lost: the value is held in memory and written to
 * IndexedDB, and only once that write has committed is its localStorage copy removed and the move
 * recorded in a small localStorage index (key and generation). A failed or unfinished write
 * therefore leaves the earlier localStorage copy, as a full localStorage always did. Reads stay
 * synchronous: moved values are held in memory, and a page whose index lists moved values reads
 * them back before the project loads. Each tab also notes in sessionStorage the writes it has not
 * yet seen committed, so the next page in that tab can finish or report a write the previous page
 * left in flight. Other tabs learn of moves from the index, since IndexedDB raises no `storage` event.
 */

export const OVERFLOW_INDEX_KEY = 'ctr_storage_overflow_v1';
export const OVERFLOW_PENDING_KEY = 'ctr_storage_overflow_pending_v1';
const MIN_MOVE_LENGTH = 1024;

/**
 * @typedef {{ value: string, gen: number }} OverflowRecord
 * @typedef {{
 *   load(keys: string[]): Promise<Map<string, OverflowRecord>>,
 *   put(key: string, value: string, gen: number): Promise<unknown>,
 *   remove(key: string): Promise<unknown>,
 *   clear(): Promise<unknown>
 * }} OverflowBackend
 * @typedef {{ next: number, keys: Record<string, number> }} OverflowIndex
 * @typedef {'write' | 'read' | 'stale' | 'missing'} OverflowFailureKind
 * @typedef {(kind: OverflowFailureKind, keys: string[], error?: unknown) => void} OverflowFailureHandler
 * @typedef {{ getItem(key: string): string | null, setItem(key: string, value: string): void, removeItem(key: string): void }} SessionArea
 */

/** @param {unknown} error */
export function isQuotaError(error) {
  const e = /** @type {{ name?: string, code?: number, message?: string } | null} */ (error && typeof error === 'object' ? error : null);
  if (!e) return false;
  if (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED' || e.code === 22 || e.code === 1014) return true;
  return /quota|exceeded/i.test(typeof e.message === 'string' ? e.message : '');
}

/**
 * @param {string | null | undefined} raw
 * @returns {OverflowIndex}
 */
export function parseOverflowIndex(raw) {
  try {
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed.keys === 'object' && parsed.keys) {
      /** @type {Record<string, number>} */
      const keys = {};
      for (const [key, gen] of Object.entries(parsed.keys)) if (Number.isFinite(gen)) keys[key] = Number(gen);
      return { next: Math.max(Number(parsed.next) || 0, 0, ...Object.values(keys)), keys };
    }
  } catch { /* an unreadable index is treated as empty */ }
  return { next: 0, keys: {} };
}

/** @param {number} ms */
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
/** @param {object} object @param {string} key */
const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

/**
 * @param {{ getItem(key: string): string | null } | null} area
 * @param {string} key
 */
function safeGet(area, key) {
  try { return area ? area.getItem(key) : null; } catch { return null; }
}

/**
 * @param {{
 *   local: Storage,
 *   session?: SessionArea | null,
 *   backend: OverflowBackend,
 *   canMove?: (key: string) => boolean,
 *   retries?: number,
 *   retryDelayMs?: number,
 *   now?: () => number
 * }} options
 */
export function createOverflowStorage({ local, session = null, backend, canMove = () => true, retries = 20, retryDelayMs = 50, now = Date.now }) {
  /** @type {Map<string, string>} values kept in IndexedDB, or on their way there */
  const values = new Map();
  /** @type {Map<string, number>} the latest write of each value on its way to IndexedDB */
  const moving = new Map();
  /** @type {Map<string, number>} when a value was removed, so an earlier write still committing does not bring it back */
  const removedAt = new Map();
  /** @type {Map<string, string>} values for localStorage waiting for the moves to make room */
  const waiting = new Map();
  /** Moved keys whose IndexedDB copy could not be read this session: never written over. */
  const unreadable = new Set();
  let index = parseOverflowIndex(safeGet(local, OVERFLOW_INDEX_KEY));
  let lastGen = index.next;
  let clearedAt = 0;
  /** @type {Promise<boolean>} */
  let settled = Promise.resolve(true);
  let writeFailed = false;
  let pendingWrites = 0;
  /** @type {Promise<boolean> | null} */
  let hydration = null;
  let hydrated = !Object.keys(index.keys).length && !Object.keys(readPending()).length;
  /** @type {string[] | null} */
  let keyCache = null;
  /** @type {Array<[OverflowFailureKind, string[], unknown]>} */
  const failures = [];
  /** @type {OverflowFailureHandler | null} */
  let failureHandler = null;

  /** @param {string} key */
  const isMoved = key => has(index.keys, key) || moving.has(key);
  const nextGen = () => (lastGen = Math.max(lastGen + 1, now()));

  /** @type {OverflowFailureHandler} */
  function fail(kind, keys, error) {
    failures.push([kind, keys, error]);
    if (failureHandler) failureHandler(kind, keys, error);
  }

  /** @param {string} key */
  function refuse(key) {
    const error = new Error(`"${key}" is kept in IndexedDB and cannot be written now.`);
    error.name = 'QuotaExceededError';
    return error;
  }

  /** The writes this tab started and has not seen committed (sessionStorage survives the tab's navigations). */
  function readPending() {
    try {
      const parsed = JSON.parse(safeGet(session, OVERFLOW_PENDING_KEY) || '{}');
      return /** @type {Record<string, number>} */ (parsed && typeof parsed === 'object' ? parsed : {});
    } catch {
      return {};
    }
  }

  /** @param {(pending: Record<string, number>) => void} change */
  function updatePending(change) {
    if (!session) return;
    const pending = readPending();
    change(pending);
    try {
      if (Object.keys(pending).length) session.setItem(OVERFLOW_PENDING_KEY, JSON.stringify(pending));
      else session.removeItem(OVERFLOW_PENDING_KEY);
    } catch { /* the note only improves the next page's report */ }
  }

  /**
   * Change the index as it stands in localStorage now, so another tab's moves are kept.
   * @param {(keys: Record<string, number>) => void} change
   */
  function updateIndex(change) {
    const live = parseOverflowIndex(safeGet(local, OVERFLOW_INDEX_KEY));
    change(live.keys);
    const next = { next: Math.max(live.next, lastGen, ...Object.values(live.keys)), keys: live.keys };
    if (Object.keys(next.keys).length) local.setItem(OVERFLOW_INDEX_KEY, JSON.stringify(next));
    else local.removeItem(OVERFLOW_INDEX_KEY);
    index = next;
    keyCache = null;
  }

  /**
   * @param {string} key
   * @param {() => Promise<unknown>} write
   */
  function track(key, write) {
    pendingWrites += 1;
    const done = Promise.resolve().then(write).then(() => true, error => {
      writeFailed = true;
      fail('write', [key], error);
      return false;
    }).finally(() => { pendingWrites -= 1; });
    const previous = settled;
    settled = Promise.all([previous, done]).then(([a, b]) => a && b);
  }

  /**
   * A value is in IndexedDB: drop its localStorage copy, which makes room, then record the move.
   * If the index cannot be written, the copy goes back, so the last saved value is still found.
   * @param {string} key
   * @param {number} gen
   */
  function recordMove(key, gen) {
    const previous = safeGet(local, key);
    if (previous !== null) local.removeItem(key);
    try {
      updateIndex(keys => { keys[key] = gen; });
    } catch (error) {
      if (previous !== null) local.setItem(key, previous);
      throw error;
    }
  }

  /**
   * @param {string} key
   * @param {number} gen
   */
  function commit(key, gen) {
    if ((removedAt.get(key) ?? 0) > gen || clearedAt > gen) return;
    if (moving.get(key) === gen) moving.delete(key);
    if ((index.keys[key] ?? -1) < gen) recordMove(key, gen);
    updatePending(pending => { if ((pending[key] ?? 0) <= gen) delete pending[key]; });
  }

  /**
   * @param {string} key
   * @param {string} value
   */
  function move(key, value) {
    if (unreadable.has(key) || writeFailed) throw refuse(key);
    const gen = nextGen();
    values.set(key, value);
    moving.set(key, gen);
    keyCache = null;
    updatePending(pending => { pending[key] = gen; });
    track(key, () => backend.put(key, value, gen).then(() => commit(key, gen)));
  }

  /** @param {string} skip */
  function movableEntries(skip) {
    /** @type {string[]} */
    const keys = [];
    for (let i = 0; i < local.length; i += 1) {
      const key = local.key(i);
      if (!key || key === skip || key === OVERFLOW_INDEX_KEY || isMoved(key) || !canMove(key)) continue;
      if ((safeGet(local, key) || '').length >= MIN_MOVE_LENGTH) keys.push(key);
    }
    return keys;
  }

  /** Values for localStorage that waited for room: write them now the moves have committed. */
  function writeWaiting() {
    for (const [key, value] of [...waiting]) {
      try {
        local.setItem(key, value);
        waiting.delete(key);
        keyCache = null;
      } catch (error) {
        fail('write', [key], error);
      }
    }
  }

  function allKeys() {
    if (keyCache) return keyCache;
    const keys = new Set();
    for (let i = 0; i < local.length; i += 1) {
      const key = local.key(i);
      if (key && key !== OVERFLOW_INDEX_KEY) keys.add(key);
    }
    Object.keys(index.keys).forEach(key => keys.add(key));
    moving.forEach((_gen, key) => keys.add(key));
    waiting.forEach((_value, key) => keys.add(key));
    keyCache = [...keys];
    queueMicrotask(() => { keyCache = null; });
    return keyCache;
  }

  /**
   * Read records, retrying while any is older than wanted (a write still committing).
   * @param {Array<[string, number]>} wanted
   */
  async function loadCurrent(wanted) {
    let records = new Map();
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      if (attempt) await delay(retryDelayMs);
      records = await backend.load(wanted.map(([key]) => key));
      if (wanted.every(([key, gen]) => (records.get(key)?.gen ?? -1) >= gen)) break;
    }
    return records;
  }

  async function hydrate() {
    const pending = readPending();
    /** @type {Map<string, number>} */
    const wanted = new Map(Object.entries(index.keys));
    for (const [key, gen] of Object.entries(pending)) wanted.set(key, Math.max(gen, wanted.get(key) ?? 0));
    if (!wanted.size) return true;
    let records;
    try {
      records = await loadCurrent([...wanted]);
    } catch (error) {
      const keys = Object.keys(index.keys);
      keys.forEach(key => unreadable.add(key));
      fail('read', keys, error);
      return false;
    }
    const missing = [];
    const stale = [];
    const unfinished = new Set();
    for (const [key, wantedGen] of wanted) {
      const record = records.get(key);
      const recorded = has(index.keys, key);
      try {
        if (record && (recorded || record.gen >= (pending[key] ?? Infinity))) {
          // In IndexedDB: hold it, and finish a move whose commit the previous page did not record.
          values.set(key, record.value);
          if (!recorded || index.keys[key] < record.gen) recordMove(key, record.gen);
          else if (safeGet(local, key) !== null) local.removeItem(key);
          if (record.gen < wantedGen) stale.push(key);
        } else if (recorded) {
          // The index names a value IndexedDB does not hold. A localStorage copy, if any, is the last saved one.
          updateIndex(keys => { delete keys[key]; });
          if (safeGet(local, key) === null) missing.push(key);
        } else {
          // A write the previous page started never arrived; its localStorage copy is the last saved one.
          stale.push(key);
        }
      } catch {
        // The move could not be recorded: keep the value for this page and let the next one finish it.
        if (!recorded && record) moving.set(key, record.gen);
        unfinished.add(key);
      }
    }
    updatePending(notes => { for (const key of wanted.keys()) if (!unfinished.has(key)) delete notes[key]; });
    if (missing.length) fail('missing', missing);
    if (stale.length) fail('stale', stale);
    return true;
  }

  /**
   * Apply another tab's index change, then report each changed value as a `storage` event would.
   * @param {OverflowIndex} next
   * @param {(key: string, oldValue: string | null, newValue: string | null) => void} notify
   */
  async function refresh(next, notify) {
    const previous = index;
    index = next;
    keyCache = null;
    for (const key of Object.keys(previous.keys)) {
      if (has(next.keys, key) || moving.has(key)) continue;
      const oldValue = values.get(key) ?? null;
      values.delete(key);
      unreadable.delete(key);
      if (safeGet(local, key) === null) notify(key, oldValue, null);
    }
    const changed = Object.entries(next.keys).filter(([key, gen]) => previous.keys[key] !== gen && !moving.has(key));
    if (!changed.length) return;
    const records = await loadCurrent(changed);
    for (const [key] of changed) {
      const record = records.get(key);
      if (!record || !has(index.keys, key) || record.gen < index.keys[key] || moving.has(key)) continue;
      const oldValue = values.get(key) ?? null;
      values.set(key, record.value);
      unreadable.delete(key);
      if (oldValue !== record.value) notify(key, oldValue, record.value);
    }
  }

  return {
    /** @param {string} key */
    getItem(key) {
      if (waiting.has(key)) return /** @type {string} */ (waiting.get(key));
      if (isMoved(key)) return values.get(key) ?? null;
      return local.getItem(key);
    },
    /**
     * @param {string} key
     * @param {unknown} value
     */
    setItem(key, value) {
      const text = String(value);
      if (isMoved(key)) return move(key, text);
      let refused;
      try {
        local.setItem(key, text);
        waiting.delete(key);
        keyCache = null;
        return;
      } catch (error) {
        if (!isQuotaError(error) || writeFailed) throw error;
        refused = error;
      }
      // Move the large project values to IndexedDB; their localStorage copies go once they have committed.
      const others = movableEntries(key);
      if (canMove(key)) {
        move(key, text);
      } else {
        if (!others.length) throw refused;
        waiting.set(key, text);
        keyCache = null;
      }
      others.forEach(other => move(other, /** @type {string} */ (safeGet(local, other))));
      if (waiting.size) settled.then(ok => { if (ok) writeWaiting(); });
    },
    /** @param {string} key */
    removeItem(key) {
      waiting.delete(key);
      if (isMoved(key)) {
        if (unreadable.has(key)) throw refuse(key);
        values.delete(key);
        moving.delete(key);
        removedAt.set(key, nextGen());
        if (has(index.keys, key)) updateIndex(keys => { delete keys[key]; });
        updatePending(pending => { delete pending[key]; });
        track(key, () => backend.remove(key));
      }
      local.removeItem(key);
      keyCache = null;
    },
    clear() {
      local.clear();
      values.clear();
      moving.clear();
      waiting.clear();
      unreadable.clear();
      clearedAt = nextGen();
      index = { next: lastGen, keys: {} };
      keyCache = null;
      updatePending(pending => { Object.keys(pending).forEach(key => delete pending[key]); });
      track('*', () => backend.clear());
    },
    /** @param {number} i */
    key(i) {
      return allKeys()[i] ?? null;
    },
    get length() {
      return allKeys().length;
    },
    /** True until the values that earlier pages moved to IndexedDB have been read into memory. */
    needsHydration() {
      return !hydrated;
    },
    /** Read the moved values into memory once; the name marks the one sanctioned top-level await. */
    hydrateOverflow() {
      if (!hydration) hydration = hydrate().finally(() => { hydrated = true; });
      return hydration;
    },
    /**
     * Handle a `storage` event from another tab. Returns true when the event must not reach the
     * page: the index itself, or a localStorage copy removed because its value moved to IndexedDB.
     * @param {{ key: string | null, newValue: string | null }} event
     * @param {(key: string, oldValue: string | null, newValue: string | null) => void} notify
     */
    handleStorageEvent(event, notify) {
      if (event.key === null) {
        values.clear();
        unreadable.clear();
        index = parseOverflowIndex(safeGet(local, OVERFLOW_INDEX_KEY));
        keyCache = null;
        return false;
      }
      if (event.key === OVERFLOW_INDEX_KEY) {
        refresh(parseOverflowIndex(event.newValue), notify).catch(error => fail('read', [], error));
        return true;
      }
      return event.newValue === null && has(parseOverflowIndex(safeGet(local, OVERFLOW_INDEX_KEY)).keys, event.key);
    },
    /** Resolves true once every IndexedDB write so far has committed, false if any failed. */
    flush() {
      return settled;
    },
    /** @param {OverflowFailureHandler} handler */
    onFailure(handler) {
      failureHandler = handler;
      failures.forEach(([kind, keys, error]) => handler(kind, keys, error));
    },
    diagnostics() {
      return {
        movedKeys: Object.keys(index.keys),
        movingKeys: [...moving.keys()],
        pendingWrites,
        writeFailed,
        unreadableKeys: [...unreadable]
      };
    }
  };
}

/**
 * IndexedDB store for moved values: one object store, keyed by the localStorage key.
 * @param {IDBFactory} idb
 * @param {string} [name]
 * @returns {OverflowBackend}
 */
export function createIndexedDbBackend(idb, name = 'ctr-storage-overflow') {
  const STORE = 'values';
  /** @type {Promise<IDBDatabase> | null} */
  let opening = null;
  const open = () => {
    if (!opening) {
      opening = new Promise((resolve, reject) => {
        const request = idb.open(name, 1);
        request.onupgradeneeded = () => request.result.createObjectStore(STORE);
        request.onsuccess = () => {
          const db = request.result;
          db.onversionchange = () => { db.close(); opening = null; };
          resolve(db);
        };
        request.onerror = () => { opening = null; reject(request.error); };
      });
    }
    return opening;
  };
  /**
   * @template T
   * @param {IDBTransactionMode} mode
   * @param {(store: IDBObjectStore) => T} work
   * @returns {Promise<T>}
   */
  const run = (mode, work) => open().then(db => new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE, mode);
    const result = work(transaction.objectStore(STORE));
    transaction.oncomplete = () => resolve(result);
    transaction.onerror = transaction.onabort = () => reject(transaction.error);
  }));
  return {
    load: keys => run('readonly', store => {
      /** @type {Map<string, OverflowRecord>} */
      const records = new Map();
      keys.forEach(key => {
        const request = store.get(key);
        request.onsuccess = () => {
          const record = request.result;
          if (record && typeof record.value === 'string') records.set(key, { value: record.value, gen: Number(record.gen) || 0 });
        };
      });
      return records;
    }),
    put: (key, value, gen) => run('readwrite', store => store.put({ value, gen }, key)),
    remove: key => run('readwrite', store => store.delete(key)),
    clear: () => run('readwrite', store => store.clear())
  };
}
