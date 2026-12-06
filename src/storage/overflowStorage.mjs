// @ts-check
/**
 * Browser storage for projects larger than the localStorage quota (docs/project-storage-size.md).
 *
 * localStorage stays the store for every value that fits. When a write is refused for quota, the
 * largest project values move to IndexedDB, largest first, until the write fits. Moved values are
 * held in memory, so reads stay synchronous; localStorage keeps a small index of the moved keys with
 * a generation number per write. The index tells a page at start-up that it must read IndexedDB
 * before the project loads, shows when a copy read back is older than the last write (a write still
 * committing as the previous page closed), and carries changes to other tabs, where IndexedDB raises
 * no `storage` event.
 */

export const OVERFLOW_INDEX_KEY = 'ctr_storage_overflow_v1';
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
 * @typedef {'write' | 'read' | 'stale'} OverflowFailureKind
 * @typedef {(kind: OverflowFailureKind, keys: string[], error?: unknown) => void} OverflowFailureHandler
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

/**
 * @param {Storage} local
 * @param {string} key
 */
function safeGet(local, key) {
  try { return local.getItem(key); } catch { return null; }
}

/**
 * @param {{
 *   local: Storage,
 *   backend: OverflowBackend,
 *   canMove?: (key: string) => boolean,
 *   retries?: number,
 *   retryDelayMs?: number
 * }} options
 */
export function createOverflowStorage({ local, backend, canMove = () => true, retries = 20, retryDelayMs = 50 }) {
  /** @type {Map<string, string>} */
  const values = new Map();
  /** Moved keys that could not be read back: never overwritten, so the stored copy survives. */
  const unreadable = new Set();
  let index = parseOverflowIndex(safeGet(local, OVERFLOW_INDEX_KEY));
  /** @type {Promise<boolean>} */
  let settled = Promise.resolve(true);
  let writeFailed = false;
  let pendingWrites = 0;
  /** @type {Promise<boolean> | null} */
  let hydration = null;
  let hydrated = !Object.keys(index.keys).length;
  /** @type {string[] | null} */
  let keyCache = null;
  /** @type {Array<[OverflowFailureKind, string[], unknown]>} */
  const failures = [];
  /** @type {OverflowFailureHandler | null} */
  let failureHandler = null;

  /** @param {string} key */
  const isMoved = key => Object.prototype.hasOwnProperty.call(index.keys, key);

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

  /** @param {OverflowIndex} next */
  function writeIndex(next) {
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
   * @param {string} key
   * @param {string} value
   */
  function putMoved(key, value) {
    if (unreadable.has(key) || writeFailed) throw refuse(key);
    // Drop the localStorage copy first so the index entry has room; put it back if the index is refused.
    const previous = isMoved(key) ? null : safeGet(local, key);
    if (previous !== null) local.removeItem(key);
    const gen = index.next + 1;
    try {
      writeIndex({ next: gen, keys: { ...index.keys, [key]: gen } });
    } catch (error) {
      if (previous !== null) local.setItem(key, previous);
      throw error;
    }
    values.set(key, value);
    track(key, () => backend.put(key, value, gen));
  }

  /** @param {string} skip */
  function movableEntries(skip) {
    /** @type {Array<[string, number]>} */
    const entries = [];
    for (let i = 0; i < local.length; i += 1) {
      const key = local.key(i);
      if (!key || key === skip || key === OVERFLOW_INDEX_KEY || !canMove(key)) continue;
      const length = (safeGet(local, key) || '').length;
      if (length >= MIN_MOVE_LENGTH) entries.push([key, length]);
    }
    return entries.sort((a, b) => b[1] - a[1]);
  }

  /**
   * @param {string} key
   * @param {string} value
   */
  function trySetLocal(key, value) {
    try {
      local.setItem(key, value);
      keyCache = null;
      return true;
    } catch (error) {
      if (!isQuotaError(error)) throw error;
      return false;
    }
  }

  function allKeys() {
    if (keyCache) return keyCache;
    const keys = [];
    for (let i = 0; i < local.length; i += 1) {
      const key = local.key(i);
      if (key && key !== OVERFLOW_INDEX_KEY && !isMoved(key)) keys.push(key);
    }
    keys.push(...Object.keys(index.keys));
    keyCache = keys;
    queueMicrotask(() => { keyCache = null; });
    return keys;
  }

  /** @param {Array<[string, number]>} wanted */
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
    const wanted = Object.entries(index.keys);
    if (!wanted.length) return true;
    let records;
    try {
      records = await loadCurrent(wanted);
    } catch (error) {
      wanted.forEach(([key]) => unreadable.add(key));
      fail('read', wanted.map(([key]) => key), error);
      return false;
    }
    const missing = [];
    const stale = [];
    for (const [key, gen] of wanted) {
      const record = records.get(key);
      if (!record) {
        missing.push(key);
        unreadable.add(key);
        continue;
      }
      values.set(key, record.value);
      if (record.gen < gen) stale.push(key);
    }
    if (missing.length) fail('read', missing);
    if (stale.length) fail('stale', stale);
    return !missing.length;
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
      if (isMoved(key)) continue;
      const oldValue = values.get(key) ?? null;
      values.delete(key);
      unreadable.delete(key);
      if (safeGet(local, key) === null) notify(key, oldValue, null);
    }
    const changed = Object.entries(next.keys).filter(([key, gen]) => previous.keys[key] !== gen);
    if (!changed.length) return;
    const records = await loadCurrent(changed);
    for (const [key] of changed) {
      const record = records.get(key);
      if (!record || !isMoved(key) || record.gen < index.keys[key]) continue;
      const oldValue = values.get(key) ?? null;
      values.set(key, record.value);
      unreadable.delete(key);
      if (oldValue !== record.value) notify(key, oldValue, record.value);
    }
  }

  return {
    /** @param {string} key */
    getItem(key) {
      if (isMoved(key)) return values.get(key) ?? null;
      return local.getItem(key);
    },
    /**
     * @param {string} key
     * @param {unknown} value
     */
    setItem(key, value) {
      const text = String(value);
      if (isMoved(key)) return putMoved(key, text);
      let refused;
      try {
        local.setItem(key, text);
        keyCache = null;
        return;
      } catch (error) {
        if (!isQuotaError(error) || writeFailed) throw error;
        refused = error;
      }
      // Free localStorage by moving the largest other values while they are larger than this one.
      for (const [candidate, length] of movableEntries(key)) {
        if (canMove(key) && text.length >= length) break;
        putMoved(candidate, safeGet(local, candidate) ?? '');
        if (trySetLocal(key, text)) return;
      }
      if (!canMove(key)) throw refused;
      putMoved(key, text);
    },
    /** @param {string} key */
    removeItem(key) {
      if (isMoved(key)) {
        if (unreadable.has(key)) throw refuse(key);
        values.delete(key);
        const keys = { ...index.keys };
        delete keys[key];
        writeIndex({ next: index.next, keys });
        track(key, () => backend.remove(key));
      }
      local.removeItem(key);
      keyCache = null;
    },
    clear() {
      local.clear();
      values.clear();
      unreadable.clear();
      index = { next: index.next, keys: {} };
      keyCache = null;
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
     * page: the index itself, or a value that left localStorage because it moved to IndexedDB.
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
      return event.newValue === null
        && Object.prototype.hasOwnProperty.call(parseOverflowIndex(safeGet(local, OVERFLOW_INDEX_KEY)).keys, event.key);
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
