/**
 * Every tab shares one working copy in localStorage. When a second tab opens
 * another project, this tab receives `storage` events for that project's
 * data; its save-on-change handlers must not save that data under this tab's
 * project name, and saveProject() must not overwrite a saved project with a
 * working copy that now belongs to a different project.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const values = new Map();
globalThis.localStorage = {
  get length() { return values.size; },
  key: index => [...values.keys()][index] ?? null,
  getItem: key => (values.has(key) ? values.get(key) : null),
  setItem: (key, value) => { values.set(key, String(value)); },
  removeItem: key => { values.delete(key); },
};
const storageListeners = [];
globalThis.window = {
  currentProjectId: '',
  addEventListener(type, listener) { if (type === 'storage') storageListeners.push(listener); },
  removeEventListener() {},
  dispatchEvent() { return true; },
};

const projectStorage = await import('../projectStorage.js');
await projectStorage.initializeProjectStorage();
const dataStore = await import('../dataStore.mjs');
const { saveProjectOnChange } = await import('../src/projectSaveState.js');

const emptyProject = name => ({ name, cables: [], trays: [], conduits: [], ductbanks: [], cableTypicals: [], settings: {} });
const savedLoadTags = name => (projectStorage.readSavedProject(name)?.loads || []).map(load => load.tag);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// Two saved projects; this tab (tab A) has P open.
projectStorage.setProjectState(emptyProject('Q'));
dataStore.setLoads([{ id: 'LQ', tag: 'LOAD-OF-Q', kw: 9 }]);
assert.equal(dataStore.saveProject('Q'), true);
projectStorage.setProjectState(emptyProject('P'));
dataStore.setLoads([{ id: 'LP', tag: 'LOAD-OF-P', kw: 5 }]);
assert.equal(dataStore.saveProject('P'), true);
assert.equal(dataStore.loadProject('P'), true);
assert.equal(window.currentProjectId, 'P');

// Record what tab B writes when it opens Q, then put the storage back as tab A
// left it so the writes can be replayed as `storage` events.
const before = new Map(values);
assert.equal(dataStore.loadProject('Q'), true);
const tabBWrites = [...values].filter(([key, value]) => before.get(key) !== value);
assert.ok(tabBWrites.length > 0, 'opening Q changes the shared working copy');
assert.equal(dataStore.loadProject('P'), true);
window.currentProjectId = 'P';

function replayTabBOpeningQ() {
  for (const [key, value] of tabBWrites) {
    values.set(key, value);
    const event = { key, newValue: value, oldValue: before.get(key) ?? null };
    storageListeners.forEach(listener => listener(event));
  }
}

describe('another tab opening a different project', () => {
  it('reaches this tab as remote change events', () => {
    const seen = [];
    const listener = (loads, meta) => seen.push({ tags: (loads || []).map(load => load.tag), remote: dataStore.isRemoteChange(meta) });
    dataStore.on(dataStore.STORAGE_KEYS.loads, listener);
    dataStore.setLoads([{ id: 'LP', tag: 'LOAD-OF-P', kw: 5 }]);
    dataStore.setLoads([{ id: 'LP', tag: 'LOAD-OF-P', kw: 6 }]);
    replayTabBOpeningQ();
    dataStore.off(dataStore.STORAGE_KEYS.loads, listener);
    assert.deepEqual(seen.at(-1), { tags: ['LOAD-OF-Q'], remote: true });
    assert.equal(seen.at(-2).remote, false, 'this tab\'s own edit is not remote');
    assert.equal(projectStorage.getProjectState().name, 'Q', 'the shared working copy now holds Q');
  });

  it('does not let a page that saves on change overwrite its own saved project', async () => {
    assert.equal(dataStore.loadProject('P'), true);
    window.currentProjectId = 'P';
    const flush = saveProjectOnChange([dataStore.STORAGE_KEYS.loads], { delayMs: 0 });
    replayTabBOpeningQ();
    await wait(5);
    flush();
    assert.deepEqual(savedLoadTags('P'), ['LOAD-OF-P']);
    assert.deepEqual(savedLoadTags('Q'), ['LOAD-OF-Q']);
  });

  it('refuses to save the working copy under another project name', () => {
    assert.equal(dataStore.loadProject('P'), true);
    window.currentProjectId = 'P';
    replayTabBOpeningQ();
    // Tab A still shows P, but the shared working copy now holds Q.
    assert.equal(projectStorage.getProjectState().name, 'Q');
    assert.equal(dataStore.saveProject('P'), false);
    assert.deepEqual(savedLoadTags('P'), ['LOAD-OF-P']);
    // Saving the project the working copy actually holds still works.
    assert.equal(dataStore.saveProject('Q'), true);
    assert.deepEqual(savedLoadTags('Q'), ['LOAD-OF-Q']);
  });

  it('does not save this tab\'s later edit over its project either', () => {
    assert.equal(dataStore.loadProject('P'), true);
    window.currentProjectId = 'P';
    replayTabBOpeningQ();
    // The page still shows P and the user edits a load; the page saves P.
    dataStore.setLoads([{ id: 'LP', tag: 'LOAD-OF-P-EDITED', kw: 5 }]);
    assert.equal(dataStore.saveProject('P'), false);
    assert.deepEqual(savedLoadTags('P'), ['LOAD-OF-P']);
  });

  it('opening a project again in this tab makes saving it work again', () => {
    replayTabBOpeningQ();
    assert.equal(dataStore.loadProject('P'), true);
    dataStore.setLoads([{ id: 'LP', tag: 'LOAD-OF-P', kw: 7 }]);
    assert.equal(dataStore.saveProject('P'), true);
    assert.equal(projectStorage.readSavedProject('P').loads[0].kw, 7);
    assert.deepEqual(savedLoadTags('Q'), ['LOAD-OF-Q']);
  });

  it('still saves the working copy under a new name within one tab', () => {
    projectStorage.setProjectState({ ...projectStorage.getProjectState(), name: 'P' });
    assert.equal(dataStore.saveProject('P copy'), true);
    assert.equal(projectStorage.getProjectState().name, 'P copy');
    assert.equal(projectStorage.readSavedProject('P copy').loads[0].kw, 7);
  });

  it('still saves an unnamed working copy under the requested name', () => {
    projectStorage.setProjectState(emptyProject(''));
    dataStore.setLoads([{ id: 'LN', tag: 'LOAD-OF-NEW', kw: 1 }]);
    assert.equal(dataStore.saveProject('New project'), true);
    assert.equal(projectStorage.getProjectState().name, 'New project');
    assert.deepEqual(savedLoadTags('New project'), ['LOAD-OF-NEW']);
  });
});
