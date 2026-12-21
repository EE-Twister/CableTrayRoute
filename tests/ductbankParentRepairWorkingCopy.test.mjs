/**
 * The Raceway Schedule shows a ductbank parent row that lost its tag with the
 * tag restored (from its conduits, or the Underground Ductbank sample's
 * layout). Opening another page used to reload the saved project, which hid
 * that the restored tag was never stored. Pages now keep the working copy, so
 * the repaired tag must be written back, or Ductbank Route cannot find
 * DUCTBANK-DB-01 that the schedule shows.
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
const { readRepairedDuctbanks, repairDuctbankParentRows } = await import('../src/ductbankParentRepair.mjs');

const PROJECT = 'Underground Ductbank';
const storeApi = { getDuctbanks: dataStore.getDuctbanks, setDuctbanks: dataStore.setDuctbanks, getItem: dataStore.getItem };

function sampleDuctbanks() {
  return [
    { id: 'DUCTBANK-DB-01', tag: 'DUCTBANK-DB-01', ductbank_id: 'DUCTBANK-DB-01', from: 'SUBSTATION-SW1', to: 'PAD-XFMR-T2 / PAD-XFMR-T3', concrete_encasement: true,
      conduits: [{ conduit_id: 'DB01-COND-1', ductbankTag: 'DUCTBANK-DB-01' }, { conduit_id: 'DB01-COND-2', ductbankTag: 'DUCTBANK-DB-01' }] },
    { id: 'DUCTBANK-DB-02', tag: 'DUCTBANK-DB-02', ductbank_id: 'DUCTBANK-DB-02', from: 'SUBSTATION-SW2', to: 'BLDG-XFMR-T1', concrete_encasement: true,
      conduits: [{ conduit_id: 'DB02-COND-1', ductbankTag: 'DUCTBANK-DB-02' }] },
  ];
}

describe('ductbank parent rows repaired by the Raceway Schedule', () => {
  it('reach Ductbank Route through the working copy after an unsaved edit blanked them', () => {
    projectStorage.setProjectState({ ...projectStorage.getProjectState(), name: PROJECT });
    dataStore.setItem('activeSampleWorkflow', { id: 'ductbank-network' });
    dataStore.setDuctbanks(sampleDuctbanks());
    assert.equal(dataStore.saveProject(PROJECT), true);

    // An unsaved edit on another page empties the first row's identity.
    const blanked = dataStore.getDuctbanks();
    Object.assign(blanked[0], { tag: '', id: '', ductbank_id: '', from: '', to: '', concrete_encasement: false });
    blanked[0].conduits.forEach(conduit => { conduit.ductbankTag = ''; });
    dataStore.setDuctbanks(blanked);

    // Raceway Schedule opens the project (keeping the working copy) and loads its table.
    assert.equal(dataStore.openProject(PROJECT), true);
    const shown = readRepairedDuctbanks(storeApi);
    assert.equal(shown[0].tag, 'DUCTBANK-DB-01');
    assert.equal(shown[0].from, 'SUBSTATION-SW1');

    // Ductbank Route then reads the working copy.
    const stored = dataStore.getDuctbanks();
    assert.deepEqual(stored.map(db => db.ductbank_id || db.id || db.tag), ['DUCTBANK-DB-01', 'DUCTBANK-DB-02']);
    assert.deepEqual(stored[0].conduits.map(conduit => conduit.ductbankTag), ['DUCTBANK-DB-01', 'DUCTBANK-DB-01']);
    assert.equal(stored[0].to, 'PAD-XFMR-T2 / PAD-XFMR-T3');
    assert.equal(stored[0].concrete_encasement, true);
  });

  it('does not rewrite rows whose tag is already there', () => {
    dataStore.setItem('activeSampleWorkflow', null);
    dataStore.setDuctbanks([{ tag: 'DB-A', conduits: [{ conduit_id: 'A-1', ductbankTag: 'DB-A' }] }]);
    let writes = 0;
    const shown = readRepairedDuctbanks({ ...storeApi, setDuctbanks: rows => { writes += 1; return dataStore.setDuctbanks(rows); } });
    assert.equal(shown[0].ductbank_id, 'DB-A', 'the table still shows the id taken from the tag');
    assert.equal(writes, 0);
    assert.deepEqual(dataStore.getDuctbanks(), [{ tag: 'DB-A', conduits: [{ conduit_id: 'A-1', ductbankTag: 'DB-A' }] }]);
  });

  it('does not store a ductbank tag on nested conduits that never had one', () => {
    // The sample project's conduits sit inside their ductbank row with no
    // ductbankTag of their own; opening the Raceway Schedule must not add one.
    const rows = [{ tag: 'DB-101', conduits: [{ conduit_id: 'CND-PMP-101' }, { conduit_id: 'CND-DB101-SPARE-1', spare: true }] }];
    dataStore.setDuctbanks(JSON.parse(JSON.stringify(rows)));
    const shown = readRepairedDuctbanks(dataStore);
    assert.deepEqual(shown[0].conduits.map(conduit => conduit.ductbankTag), ['DB-101', 'DB-101']);
    assert.deepEqual(dataStore.getDuctbanks(), rows);
  });

  it('infers a tag from a DB conduit id and leaves a row with nothing to go on blank', () => {
    const rows = [{ conduits: [{ conduit_id: 'DB3-COND-1' }] }, { conduits: [] }, { tag: '' }];
    assert.deepEqual(repairDuctbankParentRows(rows), { changed: true, tagsChanged: true });
    assert.equal(rows[0].tag, 'DUCTBANK-DB-03');
    assert.equal(rows[1].tag, undefined);
    assert.equal(rows[2].tag, '');
  });
});
