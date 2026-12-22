/**
 * Opening another project after a page has stored its working session must
 * leave a store the next page can open. The removal of the old session used
 * to take a required setting with it: the next page said "Stored project is
 * invalid: /settings/session must be an object", showed no project and
 * paused all saves.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const self = fileURLToPath(import.meta.url);
const phase = process.env.CTR_STORE_PHASE || 'main';
const seed = phase === 'reload' ? JSON.parse(fs.readFileSync(0, 'utf8')) : {};
const store = new Map(Object.entries(seed));
globalThis.localStorage = {
  getItem: key => (store.has(key) ? store.get(key) : null),
  setItem: (key, value) => { store.set(key, String(value)); },
  removeItem: key => { store.delete(key); },
  clear: () => store.clear(),
  key: index => [...store.keys()][index] ?? null,
  get length() { return store.size; }
};

const dataStore = await import('../dataStore.mjs');
const storage = await import('../projectStorage.js');

// A page load is a fresh copy of the storage module over the same store.
function openNextPage(contents) {
  const run = spawnSync(process.execPath, [...process.execArgv, self], {
    env: { ...process.env, CTR_STORE_PHASE: 'reload' },
    input: JSON.stringify(contents),
    encoding: 'utf8'
  });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout.trim().split('\n').at(-1));
}

if (phase === 'reload') {
  const project = storage.getProjectState();
  console.log(JSON.stringify({
    error: storage.getProjectSchemaLoadError()?.message || null,
    name: project.name,
    session: project.settings?.session,
    cables: dataStore.getCables().length
  }));
} else {
  const { migrateSampleProject, sampleProjectToImportPayload } = await import('../analysis/sampleGallery.mjs');
  const open = (file, name) => {
    storage.setProjectState({ ...storage.getProjectState(), name });
    const sample = JSON.parse(fs.readFileSync(new URL(`../samples/${file}`, import.meta.url), 'utf8'));
    assert.equal(dataStore.importProject(sampleProjectToImportPayload(migrateSampleProject(sample))), true);
    assert.equal(dataStore.saveProject(name), true);
  };

  open('project-workflow-core.json', 'First');
  dataStore.setItem('ctrSession', { routePreset: 'conservative', cableList: [] });
  assert.equal(dataStore.saveProject('First'), true);
  open('ductbank-network.json', 'Second');
  assert.deepEqual(storage.getProjectState().settings.session, {}, 'the first project\'s session does not carry over');

  await new Promise(resolve => setTimeout(resolve, 50));
  const contents = Object.fromEntries(store);
  assert.deepEqual(openNextPage(contents), { error: null, name: 'Second', session: {}, cables: 3 });
  console.log('  ✓ the project opened second is there on the next page');

  // A store already left without the setting opens again, with its records.
  const broken = {};
  let changed = 0;
  Object.entries(contents).forEach(([key, value]) => {
    broken[key] = value;
    try {
      const parsed = JSON.parse(value);
      if (parsed?.settings?.session && parsed.name === 'Second') {
        delete parsed.settings.session;
        broken[key] = JSON.stringify(parsed);
        changed += 1;
      }
    } catch { /* not a project record */ }
  });
  assert.ok(changed > 0, 'the test removed the setting from the stored project');
  assert.deepEqual(openNextPage(broken), { error: null, name: 'Second', session: {}, cables: 3 });
  console.log('  ✓ a store already left without it opens again');

  ['ctrSession', 'collapsedGroups', 'units', 'theme'].forEach(key => storage.removeProjectKey(key));
  const { session, collapsedGroups, units, theme } = storage.getProjectState().settings;
  assert.deepEqual({ session, collapsedGroups, units, theme }, { session: {}, collapsedGroups: {}, units: 'imperial', theme: 'system' });
  console.log('  ✓ removing a required setting puts its default back');
}
process.exit(0);
