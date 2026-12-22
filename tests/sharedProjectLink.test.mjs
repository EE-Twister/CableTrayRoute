/**
 * Project share links pointed at oneline.html?snapshotToken=..., which no page
 * read, so opening one showed the visitor's own project (S4). They now open the
 * shared project as a separate local project, and an edit link can send the
 * changes back.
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
  clear() { this.values.clear(); }
}
globalThis.localStorage = new MemoryStorage();
globalThis.sessionStorage = new MemoryStorage();

const storage = await import('../projectStorage.js');
await storage.initializeProjectStorage();
const data = await import('../dataStore.mjs');
const { getActiveSharedLink, openSharedProject, sendSharedChanges } = await import('../src/sharedProjectLink.js');

let server;
let requests;
let alerts;
let confirms;
const dialogs = {
  confirm: async details => { confirms.push(details); return true; },
  alert: async (title, message) => { alerts.push(`${title}: ${message}`); },
};
const reply = (status, body) => ({ ok: status < 400, status, json: async () => body });
const tags = () => data.getCables().map(cable => cable.tag);

/** The owner's project, exported as a browser saves it to the server. */
function sharedProjectData() {
  data.saveProject('Mine');
  data.setCables([{ id: 'c1', tag: 'OWNER-CABLE' }]);
  const exported = JSON.parse(JSON.stringify(data.exportProject()));
  data.loadProject('Mine');
  return exported;
}

beforeEach(() => {
  requests = [];
  alerts = [];
  confirms = [];
  storage.setProjectState({ ...storage.getProjectState(), name: 'Mine' });
  data.setCables([{ id: 'm1', tag: 'MY-CABLE' }]);
  const project = sharedProjectData();
  server = {
    get: () => reply(200, { snapshot: { project: 'Plant 5', mode: 'edit', createdAt: 1, expiresAt: Date.now() + 1000 }, version: '7', data: project }),
    post: () => reply(200, { version: '8', unchanged: false }),
  };
  globalThis.fetch = async (url, options = {}) => {
    requests.push({ url, ...options });
    return options.method === 'POST' ? server.post() : server.get();
  };
});

describe('project share links in the page', () => {
  it('opens the shared project beside the visitor\'s own', async () => {
    const name = await openSharedProject('abc', dialogs);
    assert.equal(name, 'Plant 5 (shared)');
    assert.equal(requests[0].url, '/shared/abc');
    assert.equal(confirms[0].project, 'Plant 5');
    assert.deepEqual(tags(), ['OWNER-CABLE']);
    assert.equal(storage.getProjectState().name, 'Plant 5 (shared)');
    assert.ok(storage.listSavedProjects().includes('Mine'));
    data.loadProject('Mine');
    assert.deepEqual(tags(), ['MY-CABLE']);
    assert.equal(getActiveSharedLink(), null, 'the link belongs to the shared project only');
    // A name that is taken is never overwritten.
    assert.equal(await openSharedProject('abc', dialogs), 'Plant 5 (shared 2)');
  });

  it('changes nothing when the visitor cancels or the link has ended', async () => {
    const before = storage.listSavedProjects().length;
    const project = data.exportProject();
    assert.equal(await openSharedProject('abc', { ...dialogs, confirm: async () => null }), '');
    server.get = () => reply(404, { error: 'This link has expired or was revoked.' });
    assert.equal(await openSharedProject('abc', dialogs), '');
    assert.deepEqual(alerts, ['Shared Project Unavailable: This link has expired or was revoked.']);
    server.get = () => reply(200, { snapshot: { project: 'Bad', mode: 'read' }, version: '1', data: { ...project, schemaVersion: 999999 } });
    assert.equal(await openSharedProject('abc', dialogs), '');
    assert.equal(alerts.length, 2);
    assert.equal(storage.listSavedProjects().length, before);
    assert.deepEqual(tags(), ['MY-CABLE']);
    assert.equal(storage.getProjectState().name, 'Mine');
  });

  it('sends changes on top of the version that was opened, and follows the new one', async () => {
    await openSharedProject('abc', dialogs);
    data.setCables([{ id: 'c1', tag: 'EDITED' }]);
    const sent = await sendSharedChanges();
    assert.equal(sent.ok, true);
    const body = JSON.parse(requests.at(-1).body);
    assert.equal(body.baseVersion, '7');
    assert.equal(body.data.cables[0].tag, 'EDITED');
    await sendSharedChanges();
    assert.equal(JSON.parse(requests.at(-1).body).baseVersion, '8');
  });

  it('keeps the visitor\'s changes when the shared project moved on or the link ended', async () => {
    const name = await openSharedProject('abc', dialogs);
    data.setCables([{ id: 'c1', tag: 'EDITED' }]);
    server.post = () => reply(409, { error: 'Version conflict', currentVersion: '9' });
    const conflict = await sendSharedChanges();
    assert.equal(conflict.ok, false);
    assert.match(conflict.message, /changed by someone else after you opened it, so nothing was sent/);
    assert.deepEqual(tags(), ['EDITED']);
    assert.ok(getActiveSharedLink());
    server.post = () => reply(404, { error: 'This link has expired or was revoked.' });
    const ended = await sendSharedChanges();
    assert.equal(ended.ended, true);
    assert.match(ended.message, new RegExp(`Your changes stay in "${name.replace(/[()]/g, '\\$&')}"`));
    assert.equal(getActiveSharedLink(), null);
  });

  it('a read-only link offers nothing to send', async () => {
    const { get } = server;
    server.get = () => { const res = get(); return { ...res, json: async () => { const body = await res.json(); body.snapshot.mode = 'read'; return body; } }; };
    await openSharedProject('abc', dialogs);
    assert.equal(getActiveSharedLink(), null);
    assert.equal((await sendSharedChanges()).ok, false);
    assert.equal(requests.length, 1);
  });
});
