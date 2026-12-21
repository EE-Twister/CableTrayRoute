/**
 * Opening and saving cloud (Supabase) projects must not silently replace one
 * copy with another: a cloud open asks before it overwrites a local copy that
 * has unsynced changes, a save is conditional on the cloud row's updated_at,
 * and a refused import leaves the open project's name and URL hash alone.
 */
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const store = {};
globalThis.localStorage = {
  getItem: key => (key in store ? store[key] : null),
  setItem: (key, value) => { store[key] = String(value); },
  removeItem: key => { delete store[key]; },
  clear: () => { Object.keys(store).forEach(key => delete store[key]); },
  key: index => Object.keys(store)[index] ?? null,
  get length() { return Object.keys(store).length; },
};
globalThis.location = { hash: '', reload() { this.reloads = (this.reloads || 0) + 1; } };
globalThis.__CTR_SUPABASE_CONFIG__ = {
  supabaseUrl: 'https://project-ref.supabase.co',
  supabaseAnonKey: 'anon-key'
};

// A minimal PostgREST `projects` table: unique (user_id, name), filters by eq.
const rows = new Map();
let clock = Date.parse('2026-12-01T00:00:00.000Z');
const nextTimestamp = () => new Date(clock += 1000).toISOString();
const json = (body, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: name => (name.toLowerCase() === 'content-type' ? 'application/json' : null) },
  json: async () => body
});
const eq = (params, key) => {
  const value = params.get(key);
  return value && value.startsWith('eq.') ? value.slice(3) : null;
};
const select = (row, params) => Object.fromEntries((params.get('select') || 'data')
  .split(',').map(column => [column, row[column]]));
globalThis.fetch = async (input, options = {}) => {
  const url = new URL(String(input));
  if (!url.pathname.endsWith('/rest/v1/projects')) return json({});
  const params = url.searchParams;
  const method = options.method || 'GET';
  const matching = () => [...rows.values()].filter(row => {
    const name = eq(params, 'name');
    const userId = eq(params, 'user_id');
    const updatedAt = eq(params, 'updated_at');
    return (name === null || row.name === name)
      && (userId === null || row.user_id === userId)
      && (updatedAt === null || row.updated_at === updatedAt);
  });
  if (method === 'GET') return json(matching().map(row => select(row, params)));
  const body = JSON.parse(options.body || '{}');
  if (method === 'PATCH') {
    const updated = matching();
    updated.forEach(row => Object.assign(row, body));
    return json(updated.map(row => select(row, params)));
  }
  if (method === 'POST') {
    const key = `${body.user_id}:${body.name}`;
    if (rows.has(key) && !(options.headers?.Prefer || '').includes('merge-duplicates')) {
      return json({ code: '23505', message: 'duplicate key value violates unique constraint' }, 409);
    }
    const row = { ...rows.get(key), ...body };
    rows.set(key, row);
    return json([select(row, params)], 201);
  }
  return json({});
};

const projectStorage = await import('../projectStorage.js');
const dataStore = await import('../dataStore.mjs');
const { supabaseLoadProjectRecord, supabaseSaveProject } = await import('../src/supabaseBackend.js');
const { serverLoadProject, saveProject, openProjectByName } = await import('../src/projectManager.js');

const auth = {
  provider: 'supabase',
  accessToken: 'access-token',
  refreshToken: 'refresh-token',
  expiresAt: Date.now() + 3600_000,
  userId: 'user-1',
  user: 'designer'
};
projectStorage.setAuthContextState(auth);
const signedIn = projectStorage.getAuthContextState();

const cable = tag => ({ tag, from_tag: 'A', to_tag: 'B', conductor_size: '#10 AWG', length: 100 });
const cableTags = () => dataStore.getCables().map(row => row.tag);

/** Build a valid exported project whose only cable is `tag`. */
function exportedProjectWithCable(tag) {
  const before = dataStore.getCables();
  dataStore.setCables([cable(tag)]);
  const exported = JSON.parse(JSON.stringify(dataStore.exportProject()));
  dataStore.setCables(before);
  return exported;
}

function putCloudRow(name, data) {
  const row = { user_id: 'user-1', name, data, updated_at: nextTimestamp() };
  rows.set(`user-1:${name}`, row);
  return row;
}

/** Save `tag` as this device's local copy of `name`, as a page autosave would. */
function saveLocalCopy(name, tag) {
  projectStorage.setProjectState({ ...projectStorage.getProjectState(), name });
  dataStore.setCables([cable(tag)]);
  assert.equal(dataStore.saveProject(name), true);
}

beforeEach(() => {
  rows.clear();
  location.hash = '';
});

describe('Supabase conditional save', () => {
  it('a save based on a stale updated_at is a conflict and keeps the other device\'s copy', async () => {
    putCloudRow('Shared', { cables: [cable('ORIGINAL')] });
    const deviceA = await supabaseLoadProjectRecord(signedIn, 'Shared');
    const deviceB = await supabaseLoadProjectRecord(signedIn, 'Shared');
    const saveA = await supabaseSaveProject(signedIn, 'Shared', { cables: [cable('FROM-A')] }, { baseUpdatedAt: deviceA.updatedAt });
    assert.equal(saveA.ok, true);
    assert.notEqual(saveA.updatedAt, deviceA.updatedAt);
    const saveB = await supabaseSaveProject(signedIn, 'Shared', { cables: [cable('FROM-B')] }, { baseUpdatedAt: deviceB.updatedAt });
    assert.equal(saveB.ok, false);
    assert.equal(saveB.conflict, true);
    assert.equal(saveB.currentUpdatedAt, saveA.updatedAt);
    assert.deepEqual(rows.get('user-1:Shared').data.cables.map(row => row.tag), ['FROM-A']);
  });

  it('a save with no known version does not overwrite an existing cloud project', async () => {
    putCloudRow('Existing', { cables: [cable('CLOUD')] });
    const result = await supabaseSaveProject(signedIn, 'Existing', { cables: [cable('LOCAL')] });
    assert.equal(result.conflict, true);
    assert.deepEqual(rows.get('user-1:Existing').data.cables.map(row => row.tag), ['CLOUD']);
  });

  it('a save with no known version creates a new cloud project', async () => {
    const result = await supabaseSaveProject(signedIn, 'Brand New', { cables: [cable('NEW')] });
    assert.equal(result.ok, true);
    assert.equal(rows.get('user-1:Brand New').updated_at, result.updatedAt);
  });
});

describe('opening a cloud project', () => {
  it('asks before replacing a local copy whose server sync failed, and keeps it when told to', async () => {
    saveLocalCopy('Plant', 'LOCAL-NEWER');
    // Last sync an hour ago; the local save after it did not reach the cloud.
    const lastSync = new Date(Date.now() - 3600_000).toISOString();
    projectStorage.writeProjectSaveStatus('Plant', { localSavedAt: new Date().toISOString(), cloudSavedAt: lastSync });
    const cloudRow = putCloudRow('Plant', exportedProjectWithCable('CLOUD-OLDER'));
    const asked = [];
    const loaded = await serverLoadProject('Plant', {
      confirmReplaceLocal: async details => { asked.push(details); return false; }
    });
    assert.equal(loaded, true);
    assert.equal(asked.length, 1);
    assert.equal(asked[0].cloudUpdatedAt, cloudRow.updated_at);
    assert.deepEqual(cableTags(), ['LOCAL-NEWER']);
    assert.deepEqual(projectStorage.readSavedProject('Plant').cables.map(row => row.tag), ['LOCAL-NEWER']);

    // Keeping the local copy makes the next Save replace the cloud copy that
    // was shown (and only that one).
    location.hash = '#Plant';
    await saveProject({ skipManual: true });
    assert.deepEqual(rows.get('user-1:Plant').data.cables.map(row => row.tag), ['LOCAL-NEWER']);
  });

  it('replaces the local copy with the cloud copy when the user chooses the cloud copy', async () => {
    saveLocalCopy('Mill', 'LOCAL-UNSYNCED');
    projectStorage.writeProjectSaveStatus('Mill', { localSavedAt: new Date().toISOString(), cloudSavedAt: '2026-01-01T00:00:00.000Z' });
    putCloudRow('Mill', exportedProjectWithCable('CLOUD'));
    const loaded = await serverLoadProject('Mill', { confirmReplaceLocal: async () => true });
    assert.equal(loaded, true);
    assert.deepEqual(cableTags(), ['CLOUD']);
    assert.deepEqual(projectStorage.readSavedProject('Mill').cables.map(row => row.tag), ['CLOUD']);
    assert.equal(projectStorage.getProjectSaveStatusPresentation('Mill').hasNewerLocal, false);
  });

  it('opens the cloud copy without asking when the local copy has nothing unsynced', async () => {
    saveLocalCopy('Depot', 'LOCAL-SYNCED');
    projectStorage.writeProjectSaveStatus('Depot', { localSavedAt: '2026-01-01T00:00:00.000Z', cloudSavedAt: new Date(Date.now() + 1000).toISOString() });
    putCloudRow('Depot', exportedProjectWithCable('CLOUD-FROM-OTHER-DEVICE'));
    let asked = 0;
    const loaded = await serverLoadProject('Depot', { confirmReplaceLocal: async () => { asked += 1; return false; } });
    assert.equal(loaded, true);
    assert.equal(asked, 0);
    assert.deepEqual(cableTags(), ['CLOUD-FROM-OTHER-DEVICE']);
  });

  it('opens again without asking after the synced copy was only re-saved unchanged', async () => {
    // Another tab of this browser opened the project, then a page saved the
    // same contents again (later than the sync time). Nothing is unsynced.
    putCloudRow('Annex', exportedProjectWithCable('SYNCED'));
    assert.equal(await serverLoadProject('Annex'), true);
    const later = new Date(Date.now() + 60_000).toISOString();
    assert.equal(dataStore.saveProject('Annex'), true);
    projectStorage.writeProjectSaveStatus('Annex', { localSavedAt: later });
    let asked = 0;
    const loaded = await serverLoadProject('Annex', { confirmReplaceLocal: async () => { asked += 1; return false; } });
    assert.equal(loaded, true);
    assert.equal(asked, 0);
    // A real local edit after the sync still asks once the cloud copy changed too.
    rows.get('user-1:Annex').data = exportedProjectWithCable('OTHER-DEVICE');
    rows.get('user-1:Annex').updated_at = nextTimestamp();
    dataStore.setCables([cable('EDITED')]);
    assert.equal(dataStore.saveProject('Annex'), true);
    projectStorage.writeProjectSaveStatus('Annex', { localSavedAt: new Date(Date.now() + 120_000).toISOString() });
    await serverLoadProject('Annex', { confirmReplaceLocal: async () => { asked += 1; return false; } });
    assert.equal(asked, 1);
  });

  it('keeps this device\'s changes without asking while the cloud copy is the one it last synced', async () => {
    putCloudRow('Shop', exportedProjectWithCable('SYNCED'));
    assert.equal(await serverLoadProject('Shop'), true);
    dataStore.setCables([cable('LOCAL-EDIT')]);
    assert.equal(dataStore.saveProject('Shop'), true);
    projectStorage.writeProjectSaveStatus('Shop', { localSavedAt: new Date(Date.now() + 60_000).toISOString() });
    let asked = 0;
    const loaded = await serverLoadProject('Shop', { confirmReplaceLocal: async () => { asked += 1; return true; } });
    assert.equal(loaded, true);
    assert.equal(asked, 0);
    assert.deepEqual(cableTags(), ['LOCAL-EDIT']);
    // Once another device changes the cloud copy, both sides have changes: ask.
    rows.get('user-1:Shop').data = exportedProjectWithCable('OTHER-DEVICE');
    rows.get('user-1:Shop').updated_at = nextTimestamp();
    await serverLoadProject('Shop', { confirmReplaceLocal: async () => { asked += 1; return false; } });
    assert.equal(asked, 1);
  });

  it('keeps the sync record readable by the next page and by other tabs', async () => {
    // localStorage holds strings only. The save status and the device's copy of
    // the cloud revision are read back by a later page or another tab, so they
    // must be stored as JSON rather than as an object ("[object Object]").
    putCloudRow('Depot', exportedProjectWithCable('SYNCED'));
    assert.equal(await serverLoadProject('Depot'), true);
    const status = JSON.parse(store['ctrProjectSaveStatus:Depot']);
    assert.ok(status.cloudFingerprint);
    assert.ok(status.cloudSavedAt);
    const deviceKey = Object.keys(store).find(key => key.startsWith('ctrServerRevisionDevice:') && key.endsWith(':Depot'));
    assert.ok(deviceKey);
    assert.equal(JSON.parse(store[deviceKey]).version, rows.get('user-1:Depot').updated_at);
    assert.deepEqual(projectStorage.parseAppSettingObject(store['ctrProjectSaveStatus:Depot']), status);
    assert.equal(projectStorage.parseAppSettingObject('[object Object]'), null);
  });

  it('a save after another device saved reports a conflict instead of overwriting', async () => {
    putCloudRow('Yard', exportedProjectWithCable('V1'));
    assert.equal(await serverLoadProject('Yard'), true);
    // Another device saves the cloud copy.
    rows.get('user-1:Yard').data = exportedProjectWithCable('OTHER-DEVICE');
    rows.get('user-1:Yard').updated_at = nextTimestamp();
    dataStore.setCables([cable('THIS-DEVICE')]);
    location.hash = '#Yard';
    await saveProject({ skipManual: true });
    assert.deepEqual(rows.get('user-1:Yard').data.cables.map(row => row.tag), ['OTHER-DEVICE']);
    assert.deepEqual(projectStorage.readSavedProject('Yard').cables.map(row => row.tag), ['THIS-DEVICE']);
  });

  it('a refused import keeps the open project\'s name and URL hash', async () => {
    saveLocalCopy('Project A', 'A-1');
    location.hash = '#Project%20A';
    // A cloud-only project B written by a newer version of the app.
    const newer = exportedProjectWithCable('B-1');
    newer.schemaVersion = 999;
    putCloudRow('Project B', newer);
    const opened = await openProjectByName('Project B');
    assert.equal(opened, false);
    assert.equal(location.hash, '#Project%20A');
    assert.equal(projectStorage.getProjectState().name, 'Project A');
    assert.deepEqual(cableTags(), ['A-1']);
  });
});
