// Project data is stored in CTR_PROJECT_V1 and in the scenario copies (`base:cableSchedule`). It is no
// longer copied to bare keys (`cableSchedule`), except for the small keys in BARE_MIRROR_KEYS, and
// bare copies left by earlier versions are removed once CTR_PROJECT_V1 loads cleanly.
import assert from 'node:assert/strict';
import test from 'node:test';

function memoryStorage(entries = {}) {
  const values = new Map(Object.entries(entries));
  return {
    values,
    get length() { return values.size; },
    key(index) { return [...values.keys()][index] ?? null; },
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, String(value)); },
    removeItem(key) { values.delete(key); },
  };
}

let instance = 0;
async function loadWith(entries) {
  for (const name of ['rawStorageCache', 'missingStorageCache', 'storageScanState']) {
    delete globalThis[Symbol.for(`cabletrayroute.${name}`)];
  }
  const local = memoryStorage(entries);
  globalThis.localStorage = local;
  globalThis.sessionStorage = memoryStorage();
  globalThis.window = { currentProjectId: 'Bare mirror', addEventListener() {}, dispatchEvent() {} };
  instance += 1;
  const storage = await import(`../projectStorage.js?bare-mirror-${instance}`);
  await storage.initializeProjectStorage();
  return { storage, local: local.values };
}

const project = (cables, settings = {}) => JSON.stringify({
  schemaVersion: 1, name: 'Bare mirror', ductbanks: [], conduits: [], trays: [], cables, cableTypicals: [],
  settings: { session: {}, collapsedGroups: {}, units: 'imperial', theme: 'system', ...settings },
});

test('writes keep project data out of bare keys but still mirror the session keys', async () => {
  const { storage, local } = await loadWith({ CTR_PROJECT_V1: project([]) });
  storage.setProjectKey('cableSchedule', JSON.stringify([{ id: 'C1' }]));
  storage.setProjectKey('loadList', JSON.stringify([{ id: 'L1' }]));
  storage.writeScenarioValue('equipment', [{ id: 'E1' }]);
  storage.setProjectKey('ctrSession', JSON.stringify({ compactMode: true }));
  storage.setThemePreference('dark');

  for (const key of ['cableSchedule', 'loadList', 'equipment']) assert.equal(local.has(key), false, `bare ${key}`);
  assert.equal(local.get('base:equipment'), JSON.stringify([{ id: 'E1' }]));
  assert.deepEqual(JSON.parse(local.get('ctrSession')), { compactMode: true });
  assert.equal(JSON.parse(local.get('theme')), 'dark');
  const saved = JSON.parse(local.get('CTR_PROJECT_V1'));
  assert.deepEqual(saved.cables, [{ id: 'C1' }]);
  assert.deepEqual(saved.settings.loadList, [{ id: 'L1' }]);
  assert.deepEqual(saved.settings.equipment, [{ id: 'E1' }]);

  for (let step = 0; step < 4; step += 1) storage.undoProjectChange(); // theme, session, equipment, loadList
  assert.equal(storage.getProjectState().settings.loadList, undefined);
  assert.deepEqual(storage.getProjectState().cables, [{ id: 'C1' }]);
  for (const key of ['cableSchedule', 'loadList', 'equipment']) assert.equal(local.has(key), false, `bare ${key} after undo`);
});

test('bare copies from an earlier version are removed after a clean load; other keys are left alone', async () => {
  const { storage, local } = await loadWith({
    CTR_PROJECT_V1: project([{ id: 'CURRENT' }], { equipment: [{ id: 'E-CURRENT' }] }),
    cableSchedule: JSON.stringify([{ id: 'STALE' }]),
    equipment: JSON.stringify([{ id: 'E-STALE' }]),
    units: JSON.stringify('imperial'),
    quotaProbe: 'app setting',
    'ctr:table:view:equipment': '{}',
  });
  assert.equal(local.has('cableSchedule'), false);
  assert.equal(local.has('equipment'), false);
  assert.equal(local.get('units'), JSON.stringify('imperial'));
  assert.equal(local.get('quotaProbe'), 'app setting');
  assert.equal(local.get('ctr:table:view:equipment'), '{}');
  assert.deepEqual(storage.getProjectState().cables, [{ id: 'CURRENT' }]);
  assert.deepEqual(storage.getProjectState().settings.equipment, [{ id: 'E-CURRENT' }]);
});

test('bare copies are kept when the stored project is refused', async () => {
  const future = JSON.parse(project([{ id: 'FUTURE' }]));
  future.schemaVersion = 99;
  const { storage, local } = await loadWith({
    CTR_PROJECT_V1: JSON.stringify(future),
    cableSchedule: JSON.stringify([{ id: 'ONLY-COPY' }]),
  });
  assert.ok(storage.getProjectSchemaLoadError());
  assert.equal(local.get('cableSchedule'), JSON.stringify([{ id: 'ONLY-COPY' }]));
});

test('storage from before CTR_PROJECT_V1 still migrates from bare keys', async () => {
  const { storage, local } = await loadWith({ cableSchedule: JSON.stringify([{ id: 'LEGACY' }]) });
  assert.deepEqual(storage.getProjectState().cables, [{ id: 'LEGACY' }]);
  assert.deepEqual(JSON.parse(local.get('CTR_PROJECT_V1')).cables, [{ id: 'LEGACY' }]);
});

test('an unreadable CTR_PROJECT_V1 recovers collections from the active scenario copy', async () => {
  const { storage } = await loadWith({
    CTR_PROJECT_V1: '{not json',
    ctr_current_scenario_v1: 'alt',
    ctr_scenarios_v1: JSON.stringify(['base', 'alt']),
    'alt:cableSchedule': JSON.stringify([{ id: 'SCENARIO' }]),
    'base:cableSchedule': JSON.stringify([{ id: 'OTHER-SCENARIO' }]),
  });
  assert.deepEqual(storage.getProjectState().cables, [{ id: 'SCENARIO' }]);
});
