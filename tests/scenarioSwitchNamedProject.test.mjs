/**
 * Picking or duplicating a scenario reloads the page, and loading a named
 * project's page restores its saved version. The saved version still named the
 * old scenario, so a named project always came back on the saved scenario
 * ("future" picked, "base" shown) and lost every edit since the last save.
 * The scenario controls now save the open project before reloading.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

class MemoryStorage {
  constructor() { this.values = new Map(); }
  get length() { return this.values.size; }
  key(index) { return [...this.values.keys()][index] ?? null; }
  getItem(key) { return this.values.has(key) ? this.values.get(key) : null; }
  setItem(key, value) { this.values.set(key, String(value)); }
  removeItem(key) { this.values.delete(key); }
  clear() { this.values.clear(); }
}

globalThis.localStorage = new MemoryStorage();
globalThis.sessionStorage = new MemoryStorage();

// Just enough DOM for the scenario toolbar on the one-line page.
function fakeElement(id) {
  const listeners = {};
  return {
    id,
    value: '',
    innerHTML: '',
    options: [],
    appendChild(child) { this.options.push(child); },
    addEventListener(type, handler) { listeners[type] = handler; },
    fire(type, event = {}) { return listeners[type]?.({ target: this, ...event }); },
  };
}
const elements = {
  'scenario-select': fakeElement('scenario-select'),
  'scenario-duplicate-btn': fakeElement('scenario-duplicate-btn'),
  'revision-btn': fakeElement('revision-btn'),
};
let domReady = null;
let reloads = 0;
let promptAnswer = null;
globalThis.document = {
  getElementById: id => elements[id] || null,
  createElement: () => ({ value: '', textContent: '' }),
  addEventListener(type, handler) { if (type === 'DOMContentLoaded') domReady = handler; },
};
globalThis.location = { reload() { reloads += 1; } };
globalThis.prompt = () => promptAnswer;
globalThis.window = { currentProjectId: '', addEventListener() {}, dispatchEvent() { return true; } };

const projectStorage = await import('../projectStorage.js');
await projectStorage.initializeProjectStorage();
const dataStore = await import('../dataStore.mjs');
await import('../src/scenarios.js');

// The page load that follows a reload of `#P`.
const reloadPage = () => dataStore.loadProject('P');

describe('scenario controls on a named project', () => {
  it('keep the picked scenario and the edits since the last save across the reload', () => {
    projectStorage.setProjectState({ ...projectStorage.getProjectState(), name: 'P' });
    domReady();
    assert.deepEqual(dataStore.listScenarios(), ['base', 'future', 'emergency']);
    dataStore.setCables([{ id: 'B1', tag: 'BASE-1' }]);
    assert.equal(dataStore.saveProject('P'), true);
    dataStore.setCables([{ id: 'B1', tag: 'BASE-1' }, { id: 'B2', tag: 'EDIT-SINCE-SAVE' }]);

    const select = elements['scenario-select'];
    select.value = 'future';
    select.fire('change');
    assert.equal(reloads, 1);
    reloadPage();

    assert.equal(dataStore.getCurrentScenario(), 'future', 'the user picked future');
    assert.deepEqual(dataStore.getCablesForScenario('base').map(cable => cable.tag), ['BASE-1', 'EDIT-SINCE-SAVE']);
    assert.equal(dataStore.getProjectSaveState('P').state, 'saved');
  });

  it('keep a duplicated scenario active and listed across the reload', () => {
    dataStore.switchScenario('base');
    assert.equal(dataStore.saveProject('P'), true);
    promptAnswer = 'option-b';
    elements['scenario-duplicate-btn'].fire('click');
    assert.equal(reloads, 2);
    reloadPage();

    assert.equal(dataStore.getCurrentScenario(), 'option-b');
    assert.ok(dataStore.listScenarios().includes('option-b'));
    assert.deepEqual(dataStore.getCables().map(cable => cable.tag), ['BASE-1', 'EDIT-SINCE-SAVE'],
      'the duplicate starts from the scenario it copied');
  });

  it('do not save a project that has no saved version', () => {
    projectStorage.setProjectState({ ...projectStorage.getProjectState(), name: 'Never Saved' });
    const select = elements['scenario-select'];
    select.value = 'emergency';
    select.fire('change');
    assert.equal(reloads, 3);
    assert.equal(projectStorage.listSavedProjects().includes('Never Saved'), false);
  });

  it('restore a revision only when one is chosen, and keep it across the reload', () => {
    projectStorage.setProjectState({ ...projectStorage.getProjectState(), name: 'P' });
    dataStore.switchScenario('base');
    const sheet = tag => ({ name: tag, components: [{ id: tag, type: 'bus' }], connections: [] });
    dataStore.setOneLine({ activeSheet: 0, sheets: [sheet('REV-0')] });
    dataStore.setOneLine({ activeSheet: 0, sheets: [sheet('CURRENT')] });
    assert.equal(dataStore.getRevisions().length, 1);
    assert.equal(dataStore.saveProject('P'), true);
    const revisionButton = elements['revision-btn'];

    promptAnswer = null; // Cancel
    revisionButton.fire('click');
    assert.equal(reloads, 3, 'a cancelled prompt restores nothing');
    assert.equal(dataStore.getOneLine().sheets[0].name, 'CURRENT');

    promptAnswer = '0';
    revisionButton.fire('click');
    assert.equal(reloads, 4);
    reloadPage();
    assert.equal(dataStore.getOneLine().sheets[0].name, 'REV-0');
  });
});
