/**
 * The active scenario belongs to the tab. Another tab switching to a different
 * scenario must not redirect this tab's edits into that scenario while this
 * tab still shows its own; the shared localStorage value only picks the
 * scenario a newly opened tab starts on.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

function memoryStorage() {
  const values = new Map();
  return {
    values,
    get length() { return values.size; },
    key: index => [...values.keys()][index] ?? null,
    getItem: key => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => { values.set(key, String(value)); },
    removeItem: key => { values.delete(key); },
  };
}

const local = memoryStorage();
globalThis.localStorage = local;
const tabSession = memoryStorage();
globalThis.sessionStorage = tabSession;
const storageListeners = [];
globalThis.window = {
  addEventListener(type, listener) { if (type === 'storage') storageListeners.push(listener); },
  removeEventListener() {},
  dispatchEvent() { return true; },
};

function otherTabWrites(key, value) {
  local.setItem(key, value);
  storageListeners.forEach(listener => listener({ key, newValue: value }));
}

const projectStorage = await import('../projectStorage.js');
await projectStorage.initializeProjectStorage();
const dataStore = await import('../dataStore.mjs');

const tags = key => JSON.parse(local.getItem(key) || '[]').map(cable => cable.tag);

// Fresh module instances that share localStorage, as a reloaded or newly
// opened tab does.
async function openTabWithSession(session, id) {
  for (const symbol of Object.getOwnPropertySymbols(globalThis)) {
    if (String(symbol).includes('cabletrayroute')) delete globalThis[symbol];
  }
  globalThis.sessionStorage = session;
  const storage = await import(`../projectStorage.js?tab=${id}`);
  await storage.initializeProjectStorage();
  return storage;
}

describe('active scenario per tab', () => {
  it('keeps writing this tab\'s edits to its scenario after another tab switches', () => {
    projectStorage.setProjectState({ name: 'P', cables: [], trays: [], conduits: [], ductbanks: [], cableTypicals: [], settings: {} });
    dataStore.setCables([{ id: 'B1', tag: 'BASE-1' }]);
    dataStore.cloneScenario('future');
    assert.equal(dataStore.getCurrentScenario(), 'base');

    // Tab B switches to "future".
    otherTabWrites('ctr_current_scenario_v1', 'future');
    assert.equal(dataStore.getCurrentScenario(), 'base');

    // This tab still shows base, and the user adds a cable there.
    dataStore.setCables([{ id: 'B1', tag: 'BASE-1' }, { id: 'B2', tag: 'BASE-2' }]);
    assert.deepEqual(tags('base:cableSchedule'), ['BASE-1', 'BASE-2']);
    assert.deepEqual(tags('future:cableSchedule'), ['BASE-1']);
    assert.equal(local.getItem('ctr_current_scenario_v1'), 'future', 'the other tab\'s choice stays the default for new tabs');
  });

  it('ignores another tab\'s edits to a scenario this tab does not show', () => {
    const seen = [];
    const listener = cables => seen.push(cables);
    dataStore.on(dataStore.STORAGE_KEYS.cables, listener);
    otherTabWrites('future:cableSchedule', JSON.stringify([{ id: 'F1', tag: 'FUTURE-1' }]));
    dataStore.off(dataStore.STORAGE_KEYS.cables, listener);
    assert.deepEqual(seen, []);
    assert.deepEqual(dataStore.getCables().map(cable => cable.tag), ['BASE-1', 'BASE-2']);
  });

  it('switching in this tab sets this tab\'s scenario and the default for new tabs', () => {
    dataStore.switchScenario('future');
    assert.equal(dataStore.getCurrentScenario(), 'future');
    assert.equal(tabSession.getItem('ctr_tab_scenario_v1'), 'future');
    assert.equal(local.getItem('ctr_current_scenario_v1'), 'future');
    dataStore.switchScenario('base');
    assert.equal(tabSession.getItem('ctr_tab_scenario_v1'), 'base');
  });

  it('a reloaded tab keeps its scenario; a new tab starts on the shared default', async () => {
    // This tab shows base; another tab then switched to future.
    otherTabWrites('ctr_current_scenario_v1', 'future');
    const reloaded = await openTabWithSession(tabSession, 'reloaded');
    assert.equal(reloaded.getCurrentScenarioNameState(), 'base');
    assert.equal(local.getItem('ctr_current_scenario_v1'), 'future', 'reloading does not change other tabs\' default');
    const opened = await openTabWithSession(memoryStorage(), 'new');
    assert.equal(opened.getCurrentScenarioNameState(), 'future');
  });
});
