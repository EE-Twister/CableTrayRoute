/**
 * Every page load with `#Project` opens that project. When the working copy
 * already holds it, the page must keep the working copy: restoring the saved
 * version there threw away study results, DRC accepted findings, ground-grid
 * soil measurements and any other edit not yet saved, on every navigation and
 * reload. A working copy that holds another project (or none) is replaced.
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

const projectStorage = await import('../projectStorage.js');
await projectStorage.initializeProjectStorage();
const dataStore = await import('../dataStore.mjs');
const { describeProjectSaveState } = await import('../src/projectSaveState.js');

function nameWorkingCopy(name) {
  projectStorage.setProjectState({ ...projectStorage.getProjectState(), name });
}

describe('opening the project that is already open', () => {
  it('keeps unsaved study, DRC and ground-grid edits across a page change', () => {
    nameWorkingCopy('Plant P');
    dataStore.setCables([{ id: 'B1', tag: 'BASE-1' }]);
    assert.equal(dataStore.saveProject('Plant P'), true);

    dataStore.setDrcAcceptedFindings([{ id: 'F-1', note: 'accepted by engineer' }]);
    dataStore.setGroundGridSoilMeasurements([{ spacing: 5, rho: 100 }]);
    dataStore.setStudies({ ...dataStore.getStudies(), groundGrid: { result: 1 } });
    dataStore.setCables([{ id: 'B1', tag: 'BASE-1' }, { id: 'B2', tag: 'UNSAVED' }]);
    assert.equal(dataStore.getProjectSaveState('Plant P').state, 'unsaved');

    // The next page (or a reload) opens #Plant P.
    assert.equal(dataStore.openProject('Plant P'), true);

    assert.deepEqual(dataStore.getDrcAcceptedFindings(), [{ id: 'F-1', note: 'accepted by engineer' }]);
    assert.deepEqual(dataStore.getGroundGridSoilMeasurements(), [{ spacing: 5, rho: 100 }]);
    assert.deepEqual(Object.keys(dataStore.getStudies()), ['groundGrid']);
    assert.deepEqual(dataStore.getCables().map(cable => cable.tag), ['BASE-1', 'UNSAVED']);
    assert.equal(dataStore.getProjectSaveState('Plant P').state, 'unsaved', 'the badge still reports the unsaved edits');
    assert.deepEqual(projectStorage.readSavedProject('Plant P').cables.map(cable => cable.tag), ['BASE-1'],
      'the saved version is untouched until the user saves');
  });

  it('replaces a working copy that holds another project', () => {
    nameWorkingCopy('Plant Q');
    dataStore.setDrcAcceptedFindings([]);
    dataStore.setGroundGridSoilMeasurements([]);
    dataStore.setStudies({});
    dataStore.setCables([{ id: 'Q1', tag: 'Q-ONLY' }]);
    assert.equal(dataStore.saveProject('Plant Q'), true);

    // Plant Q is open; a link to #Plant P must open Plant P's saved version.
    assert.equal(dataStore.openProject('Plant P'), true);
    assert.equal(projectStorage.getProjectState().name, 'Plant P');
    assert.deepEqual(dataStore.getCables().map(cable => cable.tag), ['BASE-1']);
    assert.equal(dataStore.getProjectSaveState('Plant P').state, 'saved');
  });

  it('loads the saved version into an unnamed working copy', () => {
    nameWorkingCopy('');
    dataStore.setCables([{ id: 'X', tag: 'SCRATCH' }], { allowUnnamedProject: true });
    assert.equal(dataStore.openProject('Plant Q'), true);
    assert.equal(projectStorage.getProjectState().name, 'Plant Q');
    assert.deepEqual(dataStore.getCables().map(cable => cable.tag), ['Q-ONLY']);
  });

  it('opens nothing for a missing or placeholder name', () => {
    assert.equal(dataStore.openProject(''), false);
    assert.equal(dataStore.openProject('default'), false);
    assert.equal(dataStore.openProject('No Such Project'), false);
    assert.equal(projectStorage.getProjectState().name, 'Plant Q');
  });

  it('the unsaved badge no longer claims a reload restores the saved version', () => {
    const { detail } = describeProjectSaveState({ state: 'unsaved', hasSavedVersion: true });
    assert.doesNotMatch(detail, /reload/i);
    assert.match(detail, /opening another project replaces them/);
  });
});
