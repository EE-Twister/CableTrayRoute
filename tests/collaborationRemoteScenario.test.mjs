/**
 * A collaborator's save carries their active scenario. Applying it must keep
 * the receiving user on their own scenario while still updating every
 * scenario with the sender's data.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const entries = new Map();
globalThis.localStorage = {
  get length() { return entries.size; },
  key: index => [...entries.keys()][index] ?? null,
  getItem: key => entries.get(key) ?? null,
  setItem: (key, value) => entries.set(key, String(value)),
  removeItem: key => entries.delete(key)
};

const storage = await import('../projectStorage.js');
await storage.initializeProjectStorage();
const data = await import('../dataStore.mjs');

const tags = rows => rows.map(row => row.tag);

describe('applyRemoteSnapshot scenario', () => {
  it('keeps the receiver on its scenario and stores each scenario\'s data in place', () => {
    storage.setProjectState({ name: 'P', cables: [], trays: [], conduits: [], ductbanks: [], cableTypicals: [], settings: {} });
    for (const name of ['base', 'future']) if (!data.listScenarios().includes(name)) data.cloneScenario(name);

    // The sender saves while on "future".
    let sent = null;
    globalThis.document = {
      dispatchEvent: event => { if (event.type === 'ctr:project-saved') sent = event.detail; return true; },
      addEventListener() {}
    };
    globalThis.CustomEvent = class extends Event { constructor(type, init) { super(type); this.detail = init?.detail; } };
    data.switchScenario('base');
    data.setCables([{ id: 'b', tag: 'SENDER-BASE' }]);
    data.switchScenario('future');
    data.setCables([{ id: 'f', tag: 'SENDER-FUTURE' }]);
    assert.equal(data.saveProject('P'), true);
    assert.equal(sent.meta.scenario, 'future');

    // The receiver is on "base".
    data.switchScenario('base');
    data.setCables([{ id: 'r', tag: 'RECEIVER-BASE' }]);
    data.applyRemoteSnapshot(JSON.parse(JSON.stringify(sent)), 'P');

    assert.equal(data.getCurrentScenario(), 'base');
    assert.deepEqual(tags(data.getCables()), ['SENDER-BASE']);
    assert.deepEqual(tags(storage.getProjectState().cables), ['SENDER-BASE']);
    assert.deepEqual(tags(data.getCablesForScenario('future')), ['SENDER-FUTURE']);
    // The stored copy reopens on the receiver's scenario too.
    assert.equal(storage.readSavedProject('P').meta.scenario, 'base');
    assert.equal(data.loadProject('P'), true);
    assert.equal(data.getCurrentScenario(), 'base');
    assert.deepEqual(tags(data.getCables()), ['SENDER-BASE']);
  });
});
