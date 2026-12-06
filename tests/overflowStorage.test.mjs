import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { OVERFLOW_INDEX_KEY, createOverflowStorage, parseOverflowIndex } from '../src/storage/overflowStorage.mjs';
import { runLateReadyListeners } from '../src/storage/lateReadyListeners.mjs';
import { canMoveToIndexedDb } from '../src/storage/browserStorage.mjs';

/** localStorage with a quota counted like the acceptance tests: 2 bytes per character of key and value. */
function createLocal(limitBytes) {
  const values = new Map();
  const size = map => [...map].reduce((sum, [key, value]) => sum + 2 * (key.length + value.length), 0);
  return {
    values,
    getItem: key => values.get(key) ?? null,
    setItem(key, value) {
      const next = new Map(values).set(key, String(value));
      if (size(next) > limitBytes) {
        const error = new Error('Synthetic storage quota exceeded');
        error.name = 'QuotaExceededError';
        throw error;
      }
      values.set(key, String(value));
    },
    removeItem: key => { values.delete(key); },
    clear: () => values.clear(),
    key: index => [...values.keys()][index] ?? null,
    get length() { return values.size; }
  };
}

/** IndexedDB stand-in: records survive across storage instances, like the browser's database. */
function createBackend({ putDelayMs = 0 } = {}) {
  const records = new Map();
  const backend = {
    records,
    failPuts: false,
    putDelayMs,
    async load(keys) {
      const found = new Map();
      keys.forEach(key => { if (records.has(key)) found.set(key, { ...records.get(key) }); });
      return found;
    },
    async put(key, value, gen) {
      if (backend.failPuts) throw new Error('IndexedDB write refused');
      if (backend.putDelayMs) await new Promise(resolve => setTimeout(resolve, backend.putDelayMs));
      records.set(key, { value, gen });
    },
    async remove(key) { records.delete(key); },
    async clear() { records.clear(); }
  };
  return backend;
}

const big = (char, length) => char.repeat(length);
const movable = key => key !== 'theme';

describe('overflow storage', () => {
  it('keeps everything in localStorage while it fits', async () => {
    const local = createLocal(100_000);
    const backend = createBackend();
    const storage = createOverflowStorage({ local, backend, canMove: movable });
    storage.setItem('CTR_PROJECT_V1', big('p', 10_000));
    storage.setItem('theme', 'dark');
    assert.equal(local.getItem('CTR_PROJECT_V1').length, 10_000);
    assert.equal(local.getItem(OVERFLOW_INDEX_KEY), null);
    assert.equal(backend.records.size, 0);
    assert.equal(storage.needsHydration(), false);
    assert.equal(await storage.flush(), true);
  });

  it('moves a value to IndexedDB when localStorage refuses it, and still reads it back synchronously', async () => {
    const local = createLocal(50_000);
    const backend = createBackend();
    const storage = createOverflowStorage({ local, backend, canMove: movable });
    storage.setItem('theme', 'dark');
    storage.setItem('base:cableSchedule', big('c', 8_000));
    storage.setItem('CTR_PROJECT_V1', big('p', 30_000));
    assert.equal(storage.getItem('CTR_PROJECT_V1').length, 30_000);
    assert.equal(local.getItem('CTR_PROJECT_V1'), null);
    assert.equal(local.getItem('base:cableSchedule').length, 8_000, 'the smaller value stays in localStorage');
    assert.deepEqual(Object.keys(parseOverflowIndex(local.getItem(OVERFLOW_INDEX_KEY)).keys), ['CTR_PROJECT_V1']);
    assert.equal(await storage.flush(), true);
    assert.equal(backend.records.get('CTR_PROJECT_V1').value.length, 30_000);
    const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i)).sort();
    assert.deepEqual(keys, ['CTR_PROJECT_V1', 'base:cableSchedule', 'theme'], 'the index key is not listed');
  });

  it('frees room for a setting that must stay in localStorage by moving the largest project values', async () => {
    const local = createLocal(40_000);
    const backend = createBackend();
    const storage = createOverflowStorage({ local, backend, canMove: movable });
    storage.setItem('base:oneLineDiagram', big('d', 12_000));
    storage.setItem('base:cableSchedule', big('c', 7_000));
    storage.setItem('theme', big('t', 3_000));
    assert.equal(local.getItem('theme').length, 3_000);
    assert.equal(local.getItem('base:oneLineDiagram'), null, 'the largest value moved first');
    assert.equal(storage.getItem('base:oneLineDiagram').length, 12_000);
    assert.equal(await storage.flush(), true);
  });

  it('refuses a setting that cannot fit when nothing can move, as localStorage does', () => {
    const local = createLocal(10_000);
    const storage = createOverflowStorage({ local, backend: createBackend(), canMove: movable });
    assert.throws(() => storage.setItem('theme', big('t', 6_000)), { name: 'QuotaExceededError' });
  });

  it('keeps a moved key in IndexedDB on later writes, with a new generation each time', async () => {
    const local = createLocal(20_000);
    const backend = createBackend();
    const storage = createOverflowStorage({ local, backend, canMove: movable });
    storage.setItem('CTR_PROJECT_V1', big('a', 15_000));
    storage.setItem('CTR_PROJECT_V1', 'small now');
    assert.equal(local.getItem('CTR_PROJECT_V1'), null);
    assert.equal(storage.getItem('CTR_PROJECT_V1'), 'small now');
    assert.equal(await storage.flush(), true);
    assert.deepEqual(backend.records.get('CTR_PROJECT_V1'), { value: 'small now', gen: 2 });
    storage.removeItem('CTR_PROJECT_V1');
    assert.equal(storage.getItem('CTR_PROJECT_V1'), null);
    assert.equal(local.getItem(OVERFLOW_INDEX_KEY), null);
    assert.equal(await storage.flush(), true);
    assert.equal(backend.records.has('CTR_PROJECT_V1'), false);
  });

  it('reads moved values back on the next page before it loads the project', async () => {
    const local = createLocal(20_000);
    const backend = createBackend();
    const first = createOverflowStorage({ local, backend, canMove: movable });
    first.setItem('CTR_PROJECT_V1', big('p', 15_000));
    await first.flush();
    const next = createOverflowStorage({ local, backend, canMove: movable });
    assert.equal(next.needsHydration(), true);
    assert.equal(next.getItem('CTR_PROJECT_V1'), null, 'not readable until hydrated');
    assert.equal(await next.hydrateOverflow(), true);
    assert.equal(next.needsHydration(), false);
    assert.equal(next.getItem('CTR_PROJECT_V1').length, 15_000);
  });

  it('waits for a write the previous page had not finished committing', async () => {
    const local = createLocal(20_000);
    const backend = createBackend({ putDelayMs: 0 });
    const first = createOverflowStorage({ local, backend, canMove: movable });
    first.setItem('CTR_PROJECT_V1', big('1', 15_000));
    await first.flush();
    backend.putDelayMs = 60;
    first.setItem('CTR_PROJECT_V1', big('2', 15_000));
    const next = createOverflowStorage({ local, backend, canMove: movable, retryDelayMs: 10 });
    const failures = [];
    next.onFailure((kind, keys) => failures.push([kind, keys]));
    assert.equal(await next.hydrateOverflow(), true);
    assert.equal(next.getItem('CTR_PROJECT_V1'), big('2', 15_000));
    assert.deepEqual(failures, []);
  });

  it('loads the earlier copy and reports it when the last write never arrived', async () => {
    const local = createLocal(20_000);
    const backend = createBackend();
    const first = createOverflowStorage({ local, backend, canMove: movable });
    first.setItem('CTR_PROJECT_V1', big('1', 15_000));
    await first.flush();
    backend.failPuts = true;
    first.setItem('CTR_PROJECT_V1', big('2', 15_000));
    assert.equal(await first.flush(), false);
    const next = createOverflowStorage({ local, backend, canMove: movable, retries: 2, retryDelayMs: 1 });
    const failures = [];
    next.onFailure((kind, keys) => failures.push([kind, keys]));
    await next.hydrateOverflow();
    assert.equal(next.getItem('CTR_PROJECT_V1'), big('1', 15_000));
    assert.deepEqual(failures, [['stale', ['CTR_PROJECT_V1']]]);
  });

  it('never saves over a moved value it could not read back', async () => {
    const local = createLocal(20_000);
    local.setItem(OVERFLOW_INDEX_KEY, JSON.stringify({ next: 3, keys: { CTR_PROJECT_V1: 3 } }));
    const storage = createOverflowStorage({ local, backend: createBackend(), canMove: movable, retries: 1, retryDelayMs: 1 });
    const failures = [];
    storage.onFailure((kind, keys) => failures.push([kind, keys]));
    assert.equal(await storage.hydrateOverflow(), false);
    assert.equal(storage.getItem('CTR_PROJECT_V1'), null);
    assert.deepEqual(failures, [['read', ['CTR_PROJECT_V1']]]);
    assert.throws(() => storage.setItem('CTR_PROJECT_V1', '{}'), { name: 'QuotaExceededError' });
    assert.throws(() => storage.removeItem('CTR_PROJECT_V1'), { name: 'QuotaExceededError' });
  });

  it('reports a refused IndexedDB write and stops moving values', async () => {
    const local = createLocal(20_000);
    const backend = createBackend();
    backend.failPuts = true;
    const storage = createOverflowStorage({ local, backend, canMove: movable });
    const failures = [];
    storage.onFailure((kind, keys) => failures.push([kind, keys]));
    storage.setItem('CTR_PROJECT_V1', big('p', 15_000));
    assert.equal(await storage.flush(), false);
    assert.deepEqual(failures, [['write', ['CTR_PROJECT_V1']]]);
    assert.throws(() => storage.setItem('CTR_PROJECT_V1', big('q', 15_000)), { name: 'QuotaExceededError' });
    assert.equal(storage.diagnostics().writeFailed, true);
  });

  it('passes another tab\'s moved values to this page as storage events', async () => {
    const local = createLocal(20_000);
    const backend = createBackend();
    const tabA = createOverflowStorage({ local, backend, canMove: movable });
    const tabB = createOverflowStorage({ local, backend, canMove: movable });
    tabA.setItem('base:cableSchedule', big('x', 4_000));
    const indexBefore = local.getItem(OVERFLOW_INDEX_KEY);
    tabA.setItem('base:cableSchedule', big('y', 18_000));
    await tabA.flush();
    const relayed = [];
    const notify = (key, oldValue, newValue) => relayed.push({ key, oldValue: oldValue?.length ?? null, newValue: newValue?.length ?? null });
    // The browser raises the removal of the localStorage copy, then the index change.
    assert.equal(tabB.handleStorageEvent({ key: 'base:cableSchedule', newValue: null }, notify), true, 'a move is not a removal');
    assert.equal(tabB.handleStorageEvent({ key: OVERFLOW_INDEX_KEY, newValue: local.getItem(OVERFLOW_INDEX_KEY), oldValue: indexBefore }, notify), true);
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.deepEqual(relayed, [{ key: 'base:cableSchedule', oldValue: null, newValue: 18_000 }]);
    assert.equal(tabB.getItem('base:cableSchedule').length, 18_000);
    assert.equal(tabB.handleStorageEvent({ key: 'theme', newValue: 'dark' }, notify), false, 'ordinary events pass through');
  });
});

describe('keys that may move to IndexedDB', () => {
  it('moves the project record, named saves, conduit cache and scenario copies only', () => {
    for (const key of ['CTR_PROJECT_V1', 'CTR_SAVED_PROJECTS_V1', 'CTR_CONDUITS', 'base:cableSchedule', 'future:oneLineDiagram']) {
      assert.equal(canMoveToIndexedDb(key), true, key);
    }
    for (const key of ['theme', 'units', 'ctrSession', 'base:theme', 'base:ctrSession', 'authToken', 'ctr-auth-email', OVERFLOW_INDEX_KEY, ':x', 'a b:c']) {
      assert.equal(canMoveToIndexedDb(key), false, key);
    }
  });
});

describe('late DOMContentLoaded and load listeners', () => {
  function createPage() {
    const doc = new EventTarget();
    doc.readyState = 'interactive';
    const win = new EventTarget();
    const timing = { domContentLoadedEventStart: 0, loadEventStart: 0 };
    win.performance = { getEntriesByType: () => [timing] };
    win.reportError = error => { throw error; };
    return { doc, win, timing };
  }

  it('runs listeners added after the events fired, ready listeners first, and leaves earlier ones to the browser', async () => {
    const { doc, win, timing } = createPage();
    runLateReadyListeners(doc, win);
    const calls = [];
    doc.addEventListener('DOMContentLoaded', () => calls.push('early ready'));
    timing.domContentLoadedEventStart = 1;
    doc.dispatchEvent(new Event('DOMContentLoaded'));
    win.addEventListener('load', () => calls.push('load before it fired'));
    win.addEventListener('load', () => calls.push('late load'), { once: true });
    doc.readyState = 'complete';
    win.dispatchEvent(new Event('load'));
    win.addEventListener('load', () => calls.push('after load'));
    doc.addEventListener('DOMContentLoaded', { handleEvent: event => calls.push(`late ready ${event.type}`) });
    win.addEventListener('DOMContentLoaded', () => calls.push('late ready on window'));
    win.addEventListener('click', () => calls.push('click'));
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.deepEqual(calls, [
      'early ready',
      'load before it fired',
      'late load',
      'late ready DOMContentLoaded',
      'late ready on window',
      'after load'
    ]);
  });

  it('knows the ready event already fired when installed late', async () => {
    const { doc, win, timing } = createPage();
    timing.domContentLoadedEventStart = 5;
    runLateReadyListeners(doc, win);
    let ran = 0;
    doc.addEventListener('DOMContentLoaded', () => { ran += 1; });
    await new Promise(resolve => setTimeout(resolve, 5));
    assert.equal(ran, 1);
  });
});
