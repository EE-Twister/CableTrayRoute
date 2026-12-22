/**
 * Opening a project replaced the scenario list while the previous project's
 * scenario was still active, and the list always keeps the active scenario.
 * ClientB (base only) opened from ClientA's "option2" was therefore saved,
 * exported and uploaded with ClientA's option2 cables and client name.
 * Scenario values left in storage also leaked: the default "future" scenario
 * was copied over ClientA's old one, keeping the client, job number and
 * accepted design-rule findings that ClientB does not have.
 */
import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';

class MemoryStorage {
  constructor() { this.values = new Map(); }
  get length() { return this.values.size; }
  key(index) { return [...this.values.keys()][index] ?? null; }
  getItem(key) { return this.values.has(key) ? this.values.get(key) : null; }
  setItem(key, value) { this.values.set(key, String(value)); }
  removeItem(key) { this.values.delete(key); }
}

globalThis.localStorage = new MemoryStorage();
globalThis.sessionStorage = new MemoryStorage();

const projectStorage = await import('../projectStorage.js');
await projectStorage.initializeProjectStorage();
const dataStore = await import('../dataStore.mjs');
const { importProjectFileData } = await import('../src/projectFileImport.js');

const tags = cables => (cables || []).map(cable => cable.tag);
const nothingOfClientA = value => assert.doesNotMatch(JSON.stringify(value), /A-SECRET|Acme|J-1\b|ClientA/);

function savedClients() {
  assert.equal(dataStore.createNewProject('ClientB'), true);
  dataStore.setCables([{ id: 'b1', tag: 'B-1' }]);
  dataStore.setProjectMeta({ client: 'Bravo' });
  assert.equal(dataStore.saveProject('ClientB'), true);

  assert.equal(dataStore.createNewProject('ClientA'), true);
  dataStore.setCables([{ id: 'a1', tag: 'A-SECRET-BASE' }]);
  dataStore.setProjectMeta({ client: 'Acme', number: 'J-1' });
  dataStore.setDrcAcceptedFindings([{ id: 'f1', note: 'Accepted for Acme' }]);
  // What the One-Line page does on load, then a scenario of the user's own.
  for (const name of ['future', 'emergency', 'option2']) dataStore.cloneScenario(name);
  dataStore.switchScenario('option2');
  dataStore.setCables([{ id: 'a2', tag: 'A-SECRET-OPTION2' }]);
  assert.equal(dataStore.saveProject('ClientA'), true);
}

describe('opening a project', () => {
  beforeEach(savedClients);

  it('takes no scenario from the project that was open', () => {
    assert.equal(dataStore.loadProject('ClientB'), true);
    assert.equal(dataStore.getCurrentScenario(), 'base');
    assert.deepEqual(dataStore.listScenarios(), ['base']);
    for (const name of ['future', 'emergency', 'option2']) assert.deepEqual(dataStore.keys(name), [], name);

    assert.equal(dataStore.saveProject('ClientB'), true);
    const saved = projectStorage.readSavedProject('ClientB');
    assert.deepEqual(saved.meta.scenarios, ['base']);
    assert.deepEqual(tags(saved.cables), ['B-1']);
    nothingOfClientA(saved);
    nothingOfClientA(dataStore.exportProject());
  });

  it('leaves the other project\'s saved copy and its scenarios alone', () => {
    const before = projectStorage.readSavedProject('ClientA');
    assert.equal(dataStore.loadProject('ClientB'), true);
    assert.equal(dataStore.saveProject('ClientB'), true);
    assert.deepEqual(projectStorage.readSavedProject('ClientA'), before);

    assert.equal(dataStore.loadProject('ClientA'), true);
    assert.equal(dataStore.getCurrentScenario(), 'option2');
    assert.deepEqual(dataStore.listScenarios().sort(), ['base', 'emergency', 'future', 'option2']);
    assert.deepEqual(tags(dataStore.getCables()), ['A-SECRET-OPTION2']);
    assert.deepEqual(tags(dataStore.getCablesForScenario('base')), ['A-SECRET-BASE']);
  });

  it('gives the default scenarios only the open project\'s own data', () => {
    assert.equal(dataStore.loadProject('ClientB'), true);
    dataStore.cloneScenario('future');
    assert.deepEqual(dataStore.getItem('projectMeta', null, 'future'), { client: 'Bravo' });
    assert.equal(dataStore.getItem('drcAcceptedFindings', null, 'future'), null);
    assert.deepEqual(tags(dataStore.getCablesForScenario('future')), ['B-1']);
  });

  it('copies a scenario over values an earlier version left under its name', () => {
    assert.equal(dataStore.loadProject('ClientB'), true);
    // Unlisted leftovers, as storage written before this fix can hold.
    globalThis.localStorage.setItem('future:drcAcceptedFindings', JSON.stringify([{ id: 'f1', note: 'Accepted for Acme' }]));
    globalThis.localStorage.setItem('future:cableSchedule', JSON.stringify([{ tag: 'A-SECRET' }]));
    dataStore.cloneScenario('future');
    assert.equal(dataStore.getItem('drcAcceptedFindings', null, 'future'), null);
    assert.equal(globalThis.localStorage.getItem('future:drcAcceptedFindings'), null);
    assert.deepEqual(tags(dataStore.getCablesForScenario('future')), ['B-1']);
  });

  it('removes scenarios an earlier version left in storage without listing them', () => {
    // As a version before #1981 left them after opening ClientB over ClientA.
    const store = globalThis.localStorage;
    store.setItem('phase2:cableSchedule', JSON.stringify([{ tag: 'A-SECRET' }]));
    store.setItem('phase2:projectMeta', JSON.stringify({ client: 'Acme' }));
    // An older saved project uses the same form of key, and is not a scenario.
    store.setItem('Plant:cables', JSON.stringify([{ tag: 'PLANT-SAVED' }]));
    assert.equal(dataStore.loadProject('ClientB'), true);
    assert.equal(store.getItem('phase2:cableSchedule'), null);
    assert.equal(store.getItem('phase2:projectMeta'), null);
    assert.notEqual(store.getItem('Plant:cables'), null);
    store.removeItem('Plant:cables');
  });

  it('starts a scenario switched to by name empty, whatever is stored under it', () => {
    assert.equal(dataStore.loadProject('ClientB'), true);
    globalThis.localStorage.setItem('phase3:cableSchedule', JSON.stringify([{ tag: 'A-SECRET' }]));
    globalThis.localStorage.setItem('phase3:projectMeta', JSON.stringify({ client: 'Acme' }));
    // What importing a One-Line file drawn in another scenario does.
    dataStore.switchScenario('phase3');
    assert.deepEqual(dataStore.getCables(), []);
    assert.deepEqual(dataStore.getProjectMeta(), {});
    nothingOfClientA(dataStore.exportProject());
  });

  it('starts a scenario the project lists without data empty', () => {
    const file = {
      schemaVersion: 1,
      meta: { version: 1, scenario: 'base', scenarios: ['base', 'option2'] },
      ductbanks: [], conduits: [], trays: [], cables: [{ id: 'c1', tag: 'C-1' }], settings: {}
    };
    projectStorage.writeSavedProject('ClientC', file, { replace: true });
    assert.equal(dataStore.loadProject('ClientC'), true);
    assert.deepEqual(dataStore.listScenarios(), ['base', 'option2']);
    assert.deepEqual(dataStore.keys('option2'), []);
    // The same project reloaded keeps its own copy of that scenario.
    dataStore.setItem('cableSchedule', [{ id: 'c2', tag: 'C-2' }], 'option2');
    assert.equal(dataStore.loadProject('ClientC'), true);
    assert.deepEqual(tags(dataStore.getCablesForScenario('option2')), ['C-2']);
  });

  it('does not keep the previous project in a file imported over it', () => {
    assert.equal(dataStore.loadProject('ClientB'), true);
    const file = JSON.parse(JSON.stringify(dataStore.exportProject()));
    assert.equal(dataStore.loadProject('ClientA'), true);
    projectStorage.setProjectState({ ...projectStorage.getProjectState(), name: 'ClientB copy' });
    const result = importProjectFileData(file, { fileName: 'b.ctr.json' });
    assert.equal(result.ok, true, result.error);
    assert.equal(result.projectName, 'ClientB copy');
    nothingOfClientA(projectStorage.readSavedProject('ClientB copy'));
    assert.deepEqual(dataStore.listScenarios(), ['base']);
  });

  it('opens a saved project without a version clean too', () => {
    projectStorage.writeSavedProject('Old format', { equipment: [], cables: [{ id: 'o1', tag: 'OLD-1' }], raceways: {} }, { replace: true });
    assert.equal(dataStore.loadProject('Old format'), true);
    assert.equal(dataStore.getCurrentScenario(), 'base');
    assert.deepEqual(dataStore.listScenarios(), ['base']);
    assert.deepEqual(tags(dataStore.getCables()), ['OLD-1']);
    assert.deepEqual(dataStore.getProjectMeta(), {});
    nothingOfClientA(dataStore.exportProject());
  });

  it('puts every scenario back when the project cannot be opened', () => {
    const before = dataStore.exportProject();
    projectStorage.writeSavedProject('Broken', {
      schemaVersion: 1,
      meta: { version: 1, scenario: 'base', scenarios: ['base'] },
      ductbanks: [], conduits: [], trays: [{ tray_id: 'T-9' }], cables: [], settings: {}
    }, { replace: true });
    // Storage refuses one of the opened project's writes.
    const original = globalThis.localStorage.setItem;
    let refused = false;
    globalThis.localStorage.setItem = function setItem(key, value) {
      if (!refused && key === 'base:traySchedule') {
        refused = true;
        throw Object.assign(new Error('quota'), { name: 'QuotaExceededError' });
      }
      return original.call(this, key, value);
    };
    const opened = dataStore.loadProject('Broken');
    globalThis.localStorage.setItem = original;
    assert.equal(refused, true);
    assert.equal(opened, false);
    assert.equal(projectStorage.getProjectState().name, 'ClientA');
    assert.deepEqual(dataStore.listScenarios(), before.meta.scenarios);
    assert.deepEqual(tags(dataStore.getCablesForScenario('option2')), ['A-SECRET-OPTION2']);
    assert.deepEqual(tags(dataStore.getCablesForScenario('base')), ['A-SECRET-BASE']);
  });
});

describe('clearing a scenario', () => {
  it('leaves an older-format saved project that shares its name', () => {
    globalThis.localStorage.setItem('Plant:cables', JSON.stringify([{ tag: 'PLANT-SAVED' }]));
    globalThis.localStorage.setItem('Plant:equipment', JSON.stringify([{ tag: 'PLANT-EQ' }]));
    globalThis.localStorage.setItem('Plant:cableSchedule', JSON.stringify([{ tag: 'SCENARIO' }]));
    projectStorage.clearScenarioStorage('Plant');
    assert.deepEqual(JSON.parse(globalThis.localStorage.getItem('Plant:cables')), [{ tag: 'PLANT-SAVED' }]);
    assert.deepEqual(JSON.parse(globalThis.localStorage.getItem('Plant:equipment')), [{ tag: 'PLANT-EQ' }]);
    assert.equal(globalThis.localStorage.getItem('Plant:cableSchedule'), null);
  });
});

describe('a collaborator\'s save', () => {
  it('keeps the scenario only this user has', () => {
    savedClients();
    const sent = JSON.parse(JSON.stringify(dataStore.exportProject('base')));
    sent.meta = { ...sent.meta, scenario: 'base', scenarios: ['base'] };
    delete sent.scenarioData;
    dataStore.applyRemoteSnapshot(sent, 'ClientA');
    assert.ok(dataStore.listScenarios().includes('option2'));
    assert.deepEqual(tags(dataStore.getCablesForScenario('option2')), ['A-SECRET-OPTION2']);
  });

  it('keeps it when this user is on another scenario', () => {
    savedClients();
    dataStore.switchScenario('base');
    const sent = JSON.parse(JSON.stringify(dataStore.exportProject('base')));
    sent.meta = { ...sent.meta, scenario: 'base', scenarios: ['base', 'phase2'] };
    delete sent.scenarioData;
    // Left in this browser by another project.
    globalThis.localStorage.setItem('phase2:cableSchedule', JSON.stringify([{ tag: 'ANOTHER-PROJECT' }]));
    dataStore.applyRemoteSnapshot(sent, 'ClientA');
    assert.deepEqual(dataStore.listScenarios().sort(), ['base', 'emergency', 'future', 'option2', 'phase2']);
    assert.deepEqual(tags(dataStore.getCablesForScenario('option2')), ['A-SECRET-OPTION2']);
    assert.deepEqual(tags(dataStore.getCablesForScenario('phase2')), []);
  });
});
