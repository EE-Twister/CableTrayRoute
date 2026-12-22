/**
 * Two tabs share one working copy. #1960 stopped an out-of-date tab from
 * saving over its own project, but its edits still went into the working copy,
 * which by then held the project the other tab had opened: that project was
 * then saved with this tab's cables. Renaming in the out-of-date tab stored
 * the other project's data under the new name and removed this project's only
 * saved copy.
 */
import { after, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Browser } from './helpers/browserTabs.mjs';

let browser;
let tabA;
let tabB;

const savedProjects = () => tabB(({ storage }) => Object.fromEntries(storage.listSavedProjects()
  .map(name => [name, storage.readSavedProject(name).cables.map(cable => cable.tag)])));
const workingCopy = () => tabB(({ store, storage }) => ({
  name: storage.getProjectState().name,
  cables: store.getCables().map(cable => cable.tag),
  scenarios: store.listScenarios()
}));
const banner = tab => tab(({ document }) => document.querySelector('.ctr-stale-tab-banner')?.children.map(node => node.textContent) ?? null);

/** Tab A shows P (saved), tab B then opens Q (saved). */
beforeEach(async () => {
  await browser?.close();
  browser = new Browser();
  tabA = await browser.openTab({ hash: '#P' });
  await tabA(({ store }) => {
    store.createNewProject('Q');
    store.setCables([{ id: 'q1', tag: 'Q-1' }]);
    store.saveProject('Q');
    store.createNewProject('P');
    store.setCables([{ id: 'p1', tag: 'P-1' }]);
    store.cloneScenario('option2');
    store.saveProject('P');
  });
  tabB = await browser.openTab({ hash: '#Q' });
  assert.equal(await tabB(({ store }) => store.loadProject('Q')), true);
});

after(() => browser?.close());

describe('a tab whose project was replaced by another tab', () => {
  it('shows a banner that asks to reload', async () => {
    const [message, button] = await banner(tabA);
    assert.match(message, /Project "Q" was opened or renamed in another tab/);
    assert.match(message, /reload this tab/);
    assert.equal(button, 'Reload this tab');
    assert.equal(await banner(tabB), null);
  });

  it('does not put its edits into the other tab\'s project', async () => {
    const results = await tabA(({ store, storage }) => ({
      cables: store.setCables([{ id: 'p1', tag: 'P-1', length: '100' }]),
      cable: store.addCable({ id: 'p2', tag: 'P-2' }) ?? null,
      equipment: store.setItem('equipment', [{ id: 'e', tag: 'P-MCC' }]),
      oneLine: store.setOneLine({ activeSheet: 0, sheets: [{ name: 'P', components: [], connections: [] }] }) ?? null,
      setting: storage.setProjectKey('tccSettings', '{"p":1}') ?? null,
      session: store.setSessionItem('latestRouteResults', { p: 1 }) ?? null,
      removed: store.removeItem('projectMeta') ?? null,
      state: storage.setProjectState({ ...storage.getProjectState(), cables: [{ tag: 'P-1' }] }) ?? null,
      conduits: storage.setConduitCache({ ductbanks: [{ tag: 'P-DB' }], conduits: [] }) ?? null,
      saved: store.saveProject('P')
    }));
    assert.equal(results.cables, false);
    assert.equal(results.saved, false);
    // The user carries on in tab B.
    assert.equal(await tabB(({ store }) => { store.setLoads([{ id: 'l', tag: 'Q-LOAD' }]); return store.saveProject('Q'); }), true);
    assert.deepEqual(await savedProjects(), { P: ['P-1'], Q: ['Q-1'] });
    const q = await tabB(({ storage }) => JSON.stringify(storage.readSavedProject('Q')));
    assert.doesNotMatch(q, /P-1|P-2|P-MCC|P-DB|tccSettings|latestRouteResults/);
    assert.match(q, /Q-LOAD/);
    assert.equal(await banner(tabB), null);
  });

  it('does not add or switch scenarios in the other tab\'s project', async () => {
    const scenario = await tabA(({ store }) => {
      store.cloneScenario('option3');
      store.switchScenario('option2');
      return store.getCurrentScenario();
    });
    assert.equal(scenario, 'base');
    assert.deepEqual(await workingCopy(), { name: 'Q', cables: ['Q-1'], scenarios: ['base'] });
  });

  it('refuses to rename, and keeps both saved projects', async () => {
    const message = await tabA(async ({ load, window }) => {
      await load('src/projectManager.js');
      try {
        window.projectManager.renameProject('P2');
        return 'renamed';
      } catch (error) {
        return error.message;
      }
    });
    assert.match(message, /reload this tab/);
    assert.deepEqual(await savedProjects(), { P: ['P-1'], Q: ['Q-1'] });
    assert.equal((await workingCopy()).name, 'Q');
  });

  it('does not write the other project to its backup file or save it', async () => {
    const written = await tabA(async ({ load, window }) => {
      const files = [];
      const handle = { name: 'P.ctr.json', createWritable: async () => ({ write: async text => { files.push(text); }, close: async () => {} }) };
      const site = await load('site.js');
      // Autosave and Save Project both use this writer.
      await site.manualSaveProject({ requestHandle: async () => ({ handle }), ensurePermission: async () => true });
      globalThis.manualSaveProject = async () => { files.push('manual save'); return null; };
      const { saveProject } = await load('src/projectManager.js');
      window.currentProjectId = 'P';
      // The save stops at its message, which nothing closes here.
      await Promise.race([saveProject().catch(() => {}), new Promise(resolve => setTimeout(resolve, 50))]);
      return files;
    });
    assert.deepEqual(written, []);
    assert.deepEqual(await savedProjects(), { P: ['P-1'], Q: ['Q-1'] });
  });

  it('does not store it as a project of its own when this tab had none open', async () => {
    // Deleting the open project leaves pages without one; they save as "default".
    const outcome = await tabB(({ store }) => { store.deleteLocalProject('Q'); return store.getCables().length; });
    assert.equal(outcome, 0);
    const tabC = await browser.openTab({ hash: '#P' });
    assert.equal(await tabC(({ store }) => store.openProject('P')), true);
    assert.equal(await tabB(({ store }) => store.saveProject('default')), false);
    assert.deepEqual(await savedProjects(), { P: ['P-1'] });
  });

  it('can open a project from the server, or keep the working copy when that is refused', async () => {
    const open = (tab, schemaVersion) => tab(async ({ storage, load, window }, version) => {
      window.location.hash = '#P';
      storage.setAuthContextState({ csrfToken: 'token', expiresAt: Date.now() + 3600000, user: 'designer' });
      const data = { schemaVersion: version, meta: { version: 1, scenario: 'base', scenarios: ['base'] }, ductbanks: [], conduits: [], trays: [], cables: [{ id: 'r1', tag: 'R-1' }], settings: {} };
      globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ data, version: 'v1' }) });
      const { serverLoadProject } = await load('src/projectManager.js');
      return serverLoadProject('R');
    }, schemaVersion);
    assert.equal(await open(tabA, 99), false);
    assert.deepEqual(await workingCopy(), { name: 'Q', cables: ['Q-1'], scenarios: ['base'] });
    assert.match((await banner(tabA))[0], /Project "Q"/);
    assert.equal(await banner(tabB), null);

    assert.equal(await open(tabA, 1), true);
    assert.equal(await banner(tabA), null);
    assert.deepEqual(await savedProjects(), { P: ['P-1'], Q: ['Q-1'], R: ['R-1'] });
  });

  it('refuses to import a file or a collaborator\'s save', async () => {
    const result = await tabA(async ({ store, load }) => {
      const { importProjectFileData } = await load('src/projectFileImport.js');
      const file = { schemaVersion: 1, meta: { version: 1, scenario: 'base', scenarios: ['base'] }, ductbanks: [], conduits: [], trays: [], cables: [{ tag: 'FILE' }], settings: {} };
      store.applyRemoteSnapshot(file, 'P');
      return importProjectFileData(file, { fileName: 'p.ctr.json', hashName: 'P' });
    });
    assert.equal(result.ok, false);
    assert.match(result.error, /reload this tab/);
    assert.deepEqual((await workingCopy()).cables, ['Q-1']);
    assert.deepEqual(await savedProjects(), { P: ['P-1'], Q: ['Q-1'] });
  });

  it('does not roll back over the project opened since', async () => {
    assert.equal(await tabA(({ store }) => store.loadProject('P')), true);
    await tabA(({ storage, window }) => { window.transaction = storage.captureProjectTransactionSnapshot(); });
    assert.equal(await tabB(({ store }) => store.loadProject('Q')), true);
    assert.equal(await tabA(({ storage, window }) => storage.restoreProjectTransactionSnapshot(window.transaction)), false);
    assert.deepEqual((await workingCopy()).cables, ['Q-1']);
  });

  it('applies to every script bundle on the page', async () => {
    // projectManager.js is built as its own bundle with its own projectStorage.js.
    const result = await tabA(async ({ load }) => {
      const other = await load('projectStorage.js?bundle=projectManager');
      other.setProjectState({ ...other.getProjectState(), name: 'P2' });
      return { otherTab: other.getProjectNameFromOtherTab(), written: other.writeScenarioValue('cableSchedule', [{ tag: 'P-9' }]) };
    });
    assert.deepEqual(result, { otherTab: 'Q', written: false });
    assert.deepEqual(await workingCopy(), { name: 'Q', cables: ['Q-1'], scenarios: ['base'] });
  });

  it('knows before the other project\'s data arrives', async () => {
    assert.equal(await tabA(({ store }) => store.loadProject('P')), true);
    await tabA(({ store, storage, window }) => {
      window.seen = [];
      store.on(store.STORAGE_KEYS.cables, () => window.seen.push(storage.isWorkingCopyOutOfDate()));
    });
    assert.equal(await tabB(({ store }) => store.loadProject('Q')), true);
    const seen = await tabA(({ window }) => window.seen);
    assert.ok(seen.length > 0);
    assert.ok(seen.every(Boolean), 'no cable of Q arrived while this tab could still save P');
  });

  it('is found out when the Back button restores a kept page', async () => {
    // A kept page gets no storage events, so only the stored record tells.
    const state = await tabA(({ store, storage, window }) => {
      store.loadProject('P');
      const record = JSON.parse(window.localStorage.getItem('CTR_PROJECT_V1'));
      window.localStorage.setItem('CTR_PROJECT_V1', JSON.stringify({ ...record, name: 'Q' }));
      const before = storage.isWorkingCopyOutOfDate();
      window.dispatchEvent({ type: 'pageshow', persisted: true });
      return [before, storage.isWorkingCopyOutOfDate(), store.setCables([{ tag: 'P-1' }])];
    });
    assert.deepEqual(state, [false, true, false]);
  });

  it('works again once it opens a project itself', async () => {
    assert.equal(await tabA(({ store }) => store.loadProject('P')), true);
    assert.equal(await banner(tabA), null);
    assert.equal(await tabA(({ store }) => { store.setCables([{ id: 'p1', tag: 'P-1B' }]); return store.saveProject('P'); }), true);
    // Now tab B is the one that is out of date.
    assert.match((await banner(tabB))[0], /Project "P" was opened/);
    assert.equal(await tabB(({ store }) => store.saveProject('Q')), false);
    assert.deepEqual(await savedProjects(), { P: ['P-1B'], Q: ['Q-1'] });
  });

  it('can open the other tab\'s project or create one', async () => {
    assert.equal(await tabA(({ store }) => store.loadProject('Q')), true);
    assert.equal(await banner(tabA), null);
    assert.equal(await tabB(({ store }) => store.createNewProject('N')), true);
    assert.match((await banner(tabA))[0], /Project "N"/);
    assert.equal(await tabA(({ store }) => store.createNewProject('N2')), true);
    assert.equal(await banner(tabA), null);
    assert.match((await banner(tabB))[0], /Project "N2"/);
  });

  it('stays out of date when the project it tried to open is missing or refused', async () => {
    const opened = await tabA(({ store, storage }) => {
      storage.writeSavedProject('Newer', { schemaVersion: 99, meta: { version: 1 }, cables: [] }, { replace: true });
      return [store.loadProject('Missing'), store.loadProject('Newer')];
    });
    assert.deepEqual(opened, [false, false]);
    assert.match((await banner(tabA))[0], /Project "Q"/);
    assert.equal(await tabA(({ store }) => store.setCables([{ tag: 'P-1' }])), false);
    assert.deepEqual((await workingCopy()), { name: 'Q', cables: ['Q-1'], scenarios: ['base'] });
  });
});

describe('tabs that are not out of date', () => {
  it('two tabs on the same project both keep saving', async () => {
    assert.equal(await tabA(({ store }) => store.loadProject('Q')), true);
    assert.equal(await tabB(({ store }) => { store.setCables([{ id: 'q1', tag: 'Q-1' }, { id: 'q2', tag: 'Q-2' }]); return store.saveProject('Q'); }), true);
    assert.equal(await tabA(({ store }) => { store.setLoads([{ id: 'l', tag: 'L-1' }]); return store.saveProject('Q'); }), true);
    assert.equal(await banner(tabA), null);
    assert.equal(await banner(tabB), null);
    assert.deepEqual((await savedProjects()).Q, ['Q-1', 'Q-2']);
  });

  it('one tab keeps its name when another bundle on the page renames the project', async () => {
    const names = await tabB(async ({ store, storage, load, window }) => {
      const other = await load('projectStorage.js?bundle=projectManager');
      other.setProjectState({ ...other.getProjectState(), name: 'Q renamed' });
      store.setCables([{ id: 'q1', tag: 'Q-1C' }]);
      return [JSON.parse(window.localStorage.getItem('CTR_PROJECT_V1')).name, storage.isWorkingCopyOutOfDate(), store.saveProject('Q renamed')];
    });
    assert.deepEqual(names, ['Q renamed', false, true]);
  });

  it('a reloaded tab does not add its old scenario to the project now open', async () => {
    // Before the reload the tab showed option2 of P; Q has only base.
    const reloaded = await browser.openTab({ session: { ctr_tab_scenario_v1: 'option2' } });
    assert.equal(await reloaded(({ store }) => store.getCurrentScenario()), 'base');
    assert.deepEqual((await workingCopy()).scenarios, ['base']);
  });
});
