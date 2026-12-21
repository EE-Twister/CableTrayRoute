/**
 * Create New Project renamed the open project's working copy and wrote
 * old-style empty sections, whose loader never clears studies, settings or
 * other scenarios. A new project "NewJob" made from "OldClient" carried the
 * old client and job number, arc-flash results, DRC findings, TCC settings
 * and the old "future" scenario's cables, and saved them as its own.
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
const { PROJECT_TEMPLATES } = await import('../src/projectTemplates.js');

function openOldProject() {
  projectStorage.setProjectState({ ...projectStorage.getProjectState(), name: 'OldClient' });
  for (const name of ['base', 'future', 'emergency']) {
    if (!dataStore.listScenarios().includes(name)) dataStore.cloneScenario(name);
  }
  dataStore.switchScenario('base');
  dataStore.setCables([{ id: 'c', tag: 'OLD-CABLE' }]);
  dataStore.setProjectMeta({ client: 'Old Client Inc', number: 'J-100' });
  dataStore.setStudies({ arcFlash: { buses: ['SWGR-1'] } });
  dataStore.setDrcAcceptedFindings([{ id: 'f' }]);
  dataStore.setItem('tccSettings', { d: 1 });
  dataStore.switchScenario('future');
  dataStore.setCables([{ id: 'f', tag: 'OLD-FUTURE-CABLE' }]);
  dataStore.setItem('futureOnlyNote', 'old future scenario note');
  assert.equal(dataStore.saveProject('OldClient'), true);
}

function assertNothingOfOldProject(projectName) {
  assert.equal(projectStorage.getProjectState().name, projectName);
  assert.equal(dataStore.getCurrentScenario(), 'base');
  assert.deepEqual(dataStore.listScenarios(), ['base']);
  assert.deepEqual(dataStore.getProjectMeta(), {});
  assert.deepEqual(dataStore.getStudies(), {});
  assert.deepEqual(dataStore.getDrcAcceptedFindings(), []);
  assert.equal(dataStore.getItem('tccSettings'), null);
  for (const scenario of ['future', 'emergency']) {
    assert.deepEqual(dataStore.keys(scenario), [], `${scenario} scenario storage is cleared`);
  }
  const saved = projectStorage.readSavedProject(projectName);
  assert.deepEqual(saved.meta.scenarios, ['base']);
  assert.equal(saved.scenarioData, undefined);
  assert.deepEqual(saved.settings, {});
}

describe('Create New Project', () => {
  it('starts empty: no metadata, studies, settings or scenarios of the open project', () => {
    openOldProject();

    assert.equal(dataStore.createNewProject('NewJob'), true);
    assertNothingOfOldProject('NewJob');
    assert.deepEqual(dataStore.getCables(), []);

    // The page load after the reload opens #NewJob from its saved version.
    assert.equal(dataStore.loadProject('NewJob'), true);
    assertNothingOfOldProject('NewJob');
    assert.equal(dataStore.getProjectSaveState('NewJob').state, 'saved');

    // Saving the new project keeps none of the old project either.
    assert.equal(dataStore.saveProject('NewJob'), true);
    assertNothingOfOldProject('NewJob');

    // The old project is untouched.
    const old = projectStorage.readSavedProject('OldClient');
    assert.equal(old.meta.scenario, 'future');
    assert.deepEqual(old.cables.map(cable => cable.tag), ['OLD-FUTURE-CABLE']);
    assert.deepEqual(old.scenarioData.base.settings.projectMeta, { client: 'Old Client Inc', number: 'J-100' });
  });

  it('a scenario added to the new project does not pick up the old one', () => {
    dataStore.cloneScenario('future');
    assert.equal(dataStore.getItem('futureOnlyNote', null, 'future'), null);
    assert.deepEqual(dataStore.getCablesForScenario('future'), []);
  });

  it('keeps the template cables and raceways', () => {
    openOldProject();
    const template = PROJECT_TEMPLATES.find(entry => entry.id === 'oil-gas');
    assert.equal(dataStore.createNewProject('Template Job', {
      cables: template.sections.cables,
      trays: template.sections.raceways.trays,
      conduits: template.sections.raceways.conduits,
      ductbanks: template.sections.raceways.ductbanks
    }), true);
    assert.equal(dataStore.loadProject('Template Job'), true);
    // Cable ids are normalized to lower case on every write, as before.
    assert.deepEqual(dataStore.getCables().map(cable => cable.id), template.sections.cables.map(cable => cable.id.toLowerCase()));
    assert.equal(dataStore.getCables()[0].route_preference, 'TRAY-PWR-01');
    assert.deepEqual(dataStore.getTrays().map(tray => tray.tray_id), template.sections.raceways.trays.map(tray => tray.tray_id));
    assert.deepEqual(dataStore.getProjectMeta(), {});
    assert.deepEqual(dataStore.getStudies(), {});
    assert.deepEqual(dataStore.listScenarios(), ['base']);
  });

  it('accepts every built-in template', () => {
    for (const template of PROJECT_TEMPLATES) {
      if (!template.sections) continue;
      const name = `Template ${template.id}`;
      assert.equal(dataStore.createNewProject(name, {
        cables: template.sections.cables,
        trays: template.sections.raceways?.trays,
        conduits: template.sections.raceways?.conduits,
        ductbanks: template.sections.raceways?.ductbanks
      }), true, template.id);
      assert.equal(dataStore.getCables().length, template.sections.cables.length, template.id);
    }
  });

  it('changes nothing when no name is given', () => {
    const before = projectStorage.getProjectState().name;
    assert.equal(dataStore.createNewProject('  '), false);
    assert.equal(dataStore.createNewProject('default'), false);
    assert.equal(projectStorage.getProjectState().name, before);
  });
});
