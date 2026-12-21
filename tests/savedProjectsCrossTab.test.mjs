/**
 * Saved projects live in one localStorage record (CTR_SAVED_PROJECTS_V1) that
 * every tab rewrites whole. A tab must apply its one-project change to the
 * stored record as it is now, not to the copy it read when it opened, or it
 * erases projects that another tab saved in the meantime.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const SAVED_PROJECTS_KEY = 'CTR_SAVED_PROJECTS_V1';
const values = new Map();
globalThis.localStorage = {
  get length() { return values.size; },
  key: index => [...values.keys()][index] ?? null,
  getItem: key => (values.has(key) ? values.get(key) : null),
  setItem: (key, value) => { values.set(key, String(value)); },
  removeItem: key => { values.delete(key); },
};

function createWindow() {
  const listeners = [];
  return {
    listeners,
    addEventListener(type, listener) { if (type === 'storage') listeners.push(listener); },
    removeEventListener() {},
    dispatchEvent() { return true; },
  };
}

// Each tab is its own module instance with its own in-memory caches; only
// localStorage is shared, as between browser tabs.
async function openTab(id) {
  for (const symbol of Object.getOwnPropertySymbols(globalThis)) {
    if (String(symbol).includes('cabletrayroute')) delete globalThis[symbol];
  }
  const win = createWindow();
  globalThis.window = win;
  const storage = await import(`../projectStorage.js?tab=${id}`);
  await storage.initializeProjectStorage();
  return { storage, win };
}

/** Deliver the current stored saved-projects record to a tab as a `storage` event. */
function deliverSavedProjectsEvent(tab) {
  const event = { key: SAVED_PROJECTS_KEY, newValue: values.get(SAVED_PROJECTS_KEY) ?? null };
  tab.win.listeners.forEach(listener => listener(event));
}

const storedNames = () => Object.keys(JSON.parse(values.get(SAVED_PROJECTS_KEY) || '{}')).sort();
const cables = tag => ({ cables: [{ id: tag, tag }] });

const tabB = await openTab('B');
assert.deepEqual(tabB.storage.listSavedProjects(), []);
const tabA = await openTab('A');

describe('saved projects written from two tabs', () => {
  it('keeps a project another tab saved when its storage event arrived first', () => {
    tabA.storage.writeSavedProject('Alpha', cables('A-1'), { replace: true });
    deliverSavedProjectsEvent(tabB);
    assert.deepEqual(tabB.storage.listSavedProjects(), ['Alpha']);
    tabB.storage.writeSavedProject('Beta', cables('B-1'), { replace: true });
    assert.deepEqual(storedNames(), ['Alpha', 'Beta']);
  });

  it('keeps a project another tab saved before its storage event arrived', () => {
    tabA.storage.writeSavedProject('Gamma', cables('G-1'), { replace: true });
    // Tab B saves before the browser delivers tab A's storage event.
    tabB.storage.writeSavedProject('Beta', cables('B-2'), { replace: true });
    assert.deepEqual(storedNames(), ['Alpha', 'Beta', 'Gamma']);
    assert.equal(tabB.storage.readSavedProject('Gamma').cables[0].tag, 'G-1');
    assert.equal(tabB.storage.readSavedProject('Beta').cables[0].tag, 'B-2');
  });

  it('removing or renaming one project keeps the others another tab saved', () => {
    tabB.storage.writeSavedProject('Delta', cables('D-1'), { replace: true });
    // Tab A has not seen Delta; removing Alpha and renaming Gamma must not drop it.
    tabA.storage.removeSavedProject('Alpha');
    assert.deepEqual(storedNames(), ['Beta', 'Delta', 'Gamma']);
    assert.equal(tabA.storage.renameSavedProject('Gamma', 'Gamma 2'), true);
    assert.deepEqual(storedNames(), ['Beta', 'Delta', 'Gamma 2']);
    // Tab B, whose copy still lists Alpha and Gamma, saves again without events.
    tabB.storage.writeSavedProject('Beta', cables('B-3'), { replace: true });
    assert.deepEqual(storedNames(), ['Beta', 'Delta', 'Gamma 2']);
  });

  it('does not overwrite a stored record it cannot read', () => {
    values.set(SAVED_PROJECTS_KEY, '{not json');
    assert.throws(() => tabA.storage.writeSavedProject('Epsilon', cables('E-1'), { replace: true }));
    assert.equal(values.get(SAVED_PROJECTS_KEY), '{not json');
  });
});
