// projectStorage.js on the IndexedDB overflow (src/storage/): a browser-like global scope with a
// quota-limited localStorage and an IndexedDB stand-in, set up before the module loads.
import assert from 'node:assert/strict';
import test from 'node:test';

const LIMIT_BYTES = 400_000;
const local = new Map();
globalThis.localStorage = {
  getItem: key => local.get(key) ?? null,
  setItem(key, value) {
    const next = new Map(local).set(key, String(value));
    const bytes = [...next].reduce((sum, [name, item]) => sum + 2 * (name.length + item.length), 0);
    if (bytes > LIMIT_BYTES) {
      const error = new Error('Synthetic storage quota exceeded');
      error.name = 'QuotaExceededError';
      throw error;
    }
    local.set(key, String(value));
  },
  removeItem: key => { local.delete(key); },
  clear: () => local.clear(),
  key: index => [...local.keys()][index] ?? null,
  get length() { return local.size; }
};

/** Enough of IndexedDB for createIndexedDbBackend: one database, requests answered in order. */
function createIndexedDbStandIn() {
  const stores = new Map();
  const control = { failWrites: false, records: () => stores.get('values') };
  const request = () => ({ onsuccess: null, onerror: null, onupgradeneeded: null, result: undefined, error: null });
  control.factory = {
    open() {
      const opening = request();
      setTimeout(() => {
        const created = !stores.size;
        const db = {
          createObjectStore: name => stores.set(name, new Map()),
          close() {},
          transaction(name, mode) {
            const data = stores.get(name);
            const steps = [];
            const transaction = { oncomplete: null, onerror: null, onabort: null, error: null };
            const step = work => { const r = request(); steps.push(() => { r.result = work(); r.onsuccess?.(); }); return r; };
            transaction.objectStore = () => ({
              get: key => step(() => (data.has(key) ? structuredClone(data.get(key)) : undefined)),
              put: (value, key) => step(() => { data.set(key, structuredClone(value)); }),
              delete: key => step(() => { data.delete(key); }),
              clear: () => step(() => { data.clear(); })
            });
            setTimeout(() => {
              if (mode === 'readwrite' && control.failWrites) {
                transaction.error = new Error('IndexedDB write refused');
                transaction.onabort?.();
                return;
              }
              steps.forEach(run => run());
              transaction.oncomplete?.();
            }, 1);
            return transaction;
          }
        };
        opening.result = db;
        if (created) opening.onupgradeneeded?.();
        opening.onsuccess?.();
      }, 1);
      return opening;
    }
  };
  return control;
}

const idb = createIndexedDbStandIn();
globalThis.indexedDB = idb.factory;
globalThis.StorageEvent = class StorageEvent extends Event {
  constructor(type, init = {}) {
    super(type);
    Object.assign(this, init);
  }
};
const win = new EventTarget();
win.localStorage = globalThis.localStorage;
win.location = { href: 'https://example.test/cableschedule.html', search: '', hostname: 'example.test', pathname: '/cableschedule.html' };
globalThis.window = win;

const project = await import('../projectStorage.js');
await project.initializeProjectStorage();
const INDEX_KEY = 'ctr_storage_overflow_v1';
const movedKeys = () => Object.keys(JSON.parse(local.get(INDEX_KEY) || '{"keys":{}}').keys);
const cables = count => Array.from({ length: count }, (_, i) => ({ tag: `CBL-${i}`, from: 'SWBD-1', to: `MCC-${i}`, conductors: 3, conductor_size: '500 kcmil', note: 'n'.repeat(60) }));

test('a project larger than localStorage is saved to IndexedDB and undo and redo still work', async () => {
  const saved = local.get('CTR_PROJECT_V1');
  project.setProjectState({ ...project.getProjectState(), name: 'Large', cables: cables(2_000) }, { captureUndo: false });
  assert.equal(local.get('CTR_PROJECT_V1'), saved, 'the saved copy stays until IndexedDB has the new one');
  assert.equal(project.getProjectState().cables.length, 2_000);
  const diagnostics = project.getProjectStorageDiagnostics();
  assert.equal(diagnostics.persistentStorageAvailable, true);
  assert.equal(diagnostics.storageWriteBlocked, false);
  assert.ok(diagnostics.indexedDb.movingKeys.includes('CTR_PROJECT_V1'));
  assert.equal(await project.whenProjectStorageSettled(), true);
  assert.equal(local.has('CTR_PROJECT_V1'), false);
  assert.ok(movedKeys().includes('CTR_PROJECT_V1'));
  assert.equal(JSON.parse(idb.records().get('CTR_PROJECT_V1').value).cables.length, 2_000);

  project.setProjectKey('cableSchedule', JSON.stringify(cables(2_001)));
  assert.equal(project.getProjectState().cables.length, 2_001);
  project.undoProjectChange();
  assert.equal(project.getProjectState().cables.length, 2_000);
  project.redoProjectChange();
  assert.equal(project.getProjectState().cables.length, 2_001);
  assert.equal(await project.whenProjectStorageSettled(), true);
  assert.equal(JSON.parse(idb.records().get('CTR_PROJECT_V1').value).cables.length, 2_001);
});

test('a scenario entry over 2.5 MB is saved when IndexedDB is there', async () => {
  const large = cables(25_000);
  assert.ok(JSON.stringify(large).length > 2.5 * 1024 * 1024);
  assert.equal(project.writeScenarioValue('cableSchedule', large), true);
  assert.equal(await project.whenProjectStorageSettled(), true);
  assert.ok(movedKeys().includes('base:cableSchedule'));
  assert.equal(JSON.parse(idb.records().get('base:cableSchedule').value).length, 25_000);
  assert.equal(project.readScenarioValue('cableSchedule', []).length, 25_000);
});

test('a refused IndexedDB write stops saving for the session, as a full localStorage did', async () => {
  idb.failWrites = true;
  project.setProjectKey('cableSchedule', JSON.stringify(cables(2_002)));
  assert.equal(await project.whenProjectStorageSettled(), false);
  const diagnostics = project.getProjectStorageDiagnostics();
  assert.equal(diagnostics.storageWriteBlocked, true);
  assert.equal(diagnostics.persistentStorageAvailable, false);
  assert.equal(diagnostics.indexedDb.writeFailed, true);
});
