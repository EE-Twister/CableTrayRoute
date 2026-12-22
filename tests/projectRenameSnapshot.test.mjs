/**
 * Loading a project was treated as an edit of the one already open: equipment
 * with the same id but another tag counted as renamed, and the rename was
 * written into the cables that had just been loaded. After swapping the MCC-1
 * and MCC-2 tags, reloading the saved project started both cables at MCC-2.
 * Real renames saved together also ran one after another, so renumbering MCC-1
 * to MCC-2 and MCC-2 to MCC-3 put both cables on MCC-3.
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
const { propagateProjectEntityLifecycle } = await import('../analysis/projectEntityLifecycle.mjs');

const ends = cables => cables.map(cable => `${cable.tag}:${cable.from_tag}->${cable.to_tag}`);
const SAVED_ENDS = ['C1:MCC-1->P-101', 'C2:MCC-2->P-102'];

function savePlant(name = 'Plant') {
  assert.equal(dataStore.createNewProject(name), true);
  dataStore.setEquipment([{ id: 'e1', tag: 'MCC-1' }, { id: 'e2', tag: 'MCC-2' }]);
  dataStore.setLoads([
    { id: 'l1', tag: 'P-101', source: 'MCC-1' },
    { id: 'l2', tag: 'P-102', source: 'MCC-2' }
  ]);
  dataStore.setCables([
    { id: 'c1', tag: 'C1', from_tag: 'MCC-1', to_tag: 'P-101' },
    { id: 'c2', tag: 'C2', from_tag: 'MCC-2', to_tag: 'P-102' }
  ]);
  dataStore.setOneLine({ activeSheet: 0, sheets: [{
    name: 'Main',
    components: [
      { id: 'v1', entityId: 'e1', label: 'MCC-1', scheduleLinks: { equipment: 'MCC-1' } },
      { id: 'v2', entityId: 'e2', label: 'MCC-2', scheduleLinks: { equipment: 'MCC-2' } }
    ],
    connections: []
  }] }, undefined, { captureRevision: false });
  assert.equal(dataStore.saveProject(name), true);
}

const labels = () => dataStore.getOneLine().sheets[0].components.map(component => component.label);

describe('renaming equipment', () => {
  beforeEach(() => savePlant());

  it('follows a swap of two tags', () => {
    dataStore.setEquipment([{ id: 'e1', tag: 'MCC-2' }, { id: 'e2', tag: 'MCC-1' }]);
    assert.deepEqual(ends(dataStore.getCables()), ['C1:MCC-2->P-101', 'C2:MCC-1->P-102']);
    assert.deepEqual(dataStore.getLoads().map(load => load.source), ['MCC-2', 'MCC-1']);
    assert.deepEqual(labels(), ['MCC-2', 'MCC-1']);
  });

  it('follows a swap typed one tag at a time', () => {
    dataStore.setEquipment([{ id: 'e1', tag: 'MCC-2' }, { id: 'e2', tag: 'MCC-2' }]);
    dataStore.setEquipment([{ id: 'e1', tag: 'MCC-2' }, { id: 'e2', tag: 'MCC-1' }]);
    assert.deepEqual(ends(dataStore.getCables()), ['C1:MCC-2->P-101', 'C2:MCC-1->P-102']);
    assert.deepEqual(labels(), ['MCC-2', 'MCC-1']);
  });

  it('follows a renumbered lineup', () => {
    dataStore.setEquipment([{ id: 'e1', tag: 'MCC-2' }, { id: 'e2', tag: 'MCC-3' }]);
    assert.deepEqual(ends(dataStore.getCables()), ['C1:MCC-2->P-101', 'C2:MCC-3->P-102']);
    assert.deepEqual(dataStore.getLoads().map(load => load.source), ['MCC-2', 'MCC-3']);
    assert.deepEqual(labels(), ['MCC-2', 'MCC-3']);
  });

  it('does not take the tag of a record whose id reads like it', () => {
    // Imported rows can have ids made from an earlier tag.
    const result = propagateProjectEntityLifecycle({
      collection: 'equipment',
      previousRecords: [{ id: 'mcc-1', tag: 'MCC-2' }, { id: 'mcc-2', tag: 'MCC-1' }],
      nextRecords: [{ id: 'mcc-1', tag: 'MCC-9' }, { id: 'mcc-2', tag: 'MCC-1' }],
      cables: [{ tag: 'C1', from_tag: 'MCC-2' }, { tag: 'C2', from_tag: 'MCC-1' }]
    });
    assert.deepEqual(result.cables.value.map(cable => cable.from_tag), ['MCC-9', 'MCC-1']);
  });

  it('keeps a symbol linked when its record takes a deleted record\'s tag', () => {
    const result = propagateProjectEntityLifecycle({
      collection: 'equipment',
      previousRecords: [{ id: 'e1', tag: 'MCC-1' }, { id: 'e2', tag: 'MCC-2' }],
      nextRecords: [{ id: 'e2', tag: 'MCC-1' }],
      oneLine: { sheets: [{ components: [{ entityId: 'e1', label: 'MCC-1' }, { entityId: 'e2', label: 'MCC-2' }], connections: [] }] }
    });
    const [first, second] = result.oneLine.value.sheets[0].components;
    assert.equal(first.orphanedEntityId, 'e1');
    assert.deepEqual(second, { entityId: 'e2', label: 'MCC-1' });
  });

  it('follows two cable tags swapped in one save', () => {
    const result = propagateProjectEntityLifecycle({
      collection: 'cables',
      previousRecords: [{ id: 'c1', tag: 'C1' }, { id: 'c2', tag: 'C2' }],
      nextRecords: [{ id: 'c1', tag: 'C2' }, { id: 'c2', tag: 'C1' }],
      oneLine: { sheets: [{ components: [], connections: [{ cable: { tag: 'C1' } }, { cable: { tag: 'C2' } }] }] }
    });
    assert.deepEqual(result.oneLine.value.sheets[0].connections.map(connection => connection.cable.tag), ['C2', 'C1']);
  });
});

describe('opening a project', () => {
  beforeEach(() => savePlant());

  it('reloads the saved From and To tags after a swap', () => {
    dataStore.setEquipment([{ id: 'e1', tag: 'MCC-2' }, { id: 'e2', tag: 'MCC-1' }]);
    assert.equal(dataStore.loadProject('Plant'), true);
    assert.deepEqual(ends(dataStore.getCables()), SAVED_ENDS);
    assert.deepEqual(dataStore.getLoads().map(load => load.source), ['MCC-1', 'MCC-2']);
    assert.deepEqual(labels(), ['MCC-1', 'MCC-2']);
    assert.equal(dataStore.getProjectSaveState('Plant').state, 'saved');
  });

  it('imports a backup file unchanged', () => {
    const backup = JSON.parse(JSON.stringify(dataStore.exportProject()));
    dataStore.setEquipment([{ id: 'e1', tag: 'MCC-2' }, { id: 'e2', tag: 'MCC-1' }]);
    assert.equal(dataStore.importProject(backup), true);
    assert.deepEqual(ends(dataStore.getCables()), SAVED_ENDS);
  });

  it('does not rename one project\'s cables after another project\'s equipment', () => {
    const bay = {
      schemaVersion: 1, meta: { version: 1, scenario: 'base', scenarios: ['base'] },
      ductbanks: [], conduits: [], trays: [],
      equipment: [{ id: 'e1', tag: 'SWGR-1' }, { id: 'e9', tag: 'MCC-1' }],
      cables: [{ id: 'f1', tag: 'F1', from_tag: 'SWGR-1', to_tag: 'MCC-1' }],
      settings: {}
    };
    projectStorage.writeSavedProject('Bay', bay, { replace: true });
    assert.equal(dataStore.loadProject('Bay'), true);
    const [cable] = dataStore.getCables();
    // e1 is MCC-1 in Plant; there the cable read SWGR-1 at both ends.
    assert.deepEqual(ends([cable]), ['F1:SWGR-1->MCC-1']);
    assert.equal(cable.sourceEquipmentId, 'e1');
    assert.equal(cable.targetEquipmentId, 'e9', 'links to this project\'s MCC-1, not Plant\'s');
  });

  it('opens a saved project without a version unchanged', () => {
    projectStorage.writeSavedProject('Old format', {
      equipment: [{ id: 'e1', tag: 'MCC-7' }],
      cables: [{ id: 'c1', tag: 'C1', from_tag: 'MCC-1', to_tag: 'MCC-7' }],
      raceways: {}
    }, { replace: true });
    assert.equal(dataStore.loadProject('Old format'), true);
    assert.deepEqual(ends(dataStore.getCables()), ['C1:MCC-1->MCC-7']);
  });
});

describe('opening a project', () => {
  it('stores its load rows as they were saved', () => {
    savePlant();
    const file = JSON.parse(JSON.stringify(dataStore.exportProject()));
    file.loads = [{ id: 'l1', tag: 'P-101', source: 'MCC-1', quantity: '2' }];
    assert.equal(dataStore.importProject(file), true);
    // Storing the cables after the loads must not rewrite the loads.
    const stored = JSON.parse(globalThis.localStorage.getItem('base:loadList'));
    assert.equal(stored[0].quantity, '2');
  });
});
