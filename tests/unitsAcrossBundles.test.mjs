// A page loads two bundles, each with its own copy of projectStorage.js. The Units control saves through one and the
// numbers ask the other, so without a word between them the page changed units only after a reload.
import assert from 'node:assert/strict';

const entries = new Map();
globalThis.localStorage = {
  getItem: key => (entries.has(key) ? entries.get(key) : null),
  setItem: (key, value) => { entries.set(key, String(value)); },
  removeItem: key => { entries.delete(key); },
  key: index => [...entries.keys()][index] ?? null,
  get length() { return entries.size; }
};

const page = await import('../projectStorage.js');
const manager = await import('../projectStorage.js?copy=manager');
const units = (await import('../units.js')).default;
assert.notEqual(page.getProjectState, manager.getProjectState, 'two copies');

const choose = (copy, system) => {
  const project = copy.getProjectState();
  copy.setProjectState({ ...project, settings: { ...project.settings, units: system } });
};

for (const [from, system] of [[page, 'metric'], [manager, 'imperial'], [manager, 'metric'], [page, 'imperial']]) {
  choose(from, system);
  assert.equal(units.getUnitSystem(), system);
  assert.equal(page.getProjectUnits(), system);
  assert.equal(manager.getProjectUnits(), system);
  assert.equal(manager.getProjectState().settings.units, system, 'a later save keeps the choice');
}
console.log('units across bundles: ok');
