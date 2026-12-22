/**
 * Deleting a project that did not stay deleted, in the two ways it happened:
 * - Storage was full (no IndexedDB): the delete was only made in memory and
 *   the project was back after a reload, though the app had said "deleted".
 * - It was the open project: the page kept its name and records, so the next
 *   automatic save stored it again.
 */
import { after, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Browser } from './helpers/browserTabs.mjs';

let browser;
let tab;
after(() => browser?.close());

const names = inTab => inTab(({ storage }) => storage.listSavedProjects());
/** Delete through the My Projects button's handler. */
const remove = (inTab, name, title) => inTab(async ({ load, window }, input) => {
  const { answerDialogs } = await load('tests/helpers/tabDialogs.mjs');
  const answered = answerDialogs([[input.title, 'Close']]);
  await load('src/projectManager.js');
  const asked = [];
  window.confirm = text => { asked.push(text); return true; };
  let reloads = 0;
  location.reload = () => { reloads += 1; };
  globalThis.history = { replaceState: (state, unused, url) => { location.hash = url.split('#')[1] || ''; } };
  const deleted = await window.projectManager.deleteProject(input.name);
  return { deleted, reloads, hash: location.hash, asked: asked[0], message: answered[0] };
}, { name, title });

/** Fill the browser's storage: from now on a write that needs more room is refused. */
const fillStorage = inTab => inTab(({ store }) => {
  const write = globalThis.localStorage.setItem;
  const size = () => [...globalThis.localStorage.values].reduce((sum, [key, value]) => sum + key.length + value.length, 0);
  const limit = size() + 50;
  globalThis.localStorage.setItem = (key, value) => {
    const growth = String(value).length - (globalThis.localStorage.getItem(key)?.length ?? -key.length);
    if (growth > 0 && size() + growth > limit) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' });
    write.call(globalThis.localStorage, key, value);
  };
  // The edit that finds storage full.
  store.setCables([...store.getCables(), { id: 'big', tag: 'BIG', notes: 'x'.repeat(500) }]);
});

beforeEach(async () => {
  await browser?.close();
  browser = new Browser();
  tab = await browser.openTab({ hash: '#P' });
  await tab(({ store }) => {
    store.createNewProject('Q');
    store.setCables([{ id: 'q1', tag: 'Q-1' }]);
    store.saveProject('Q');
    store.createNewProject('P');
    store.setCables([{ id: 'p1', tag: 'P-1' }]);
    store.setProjectMeta({ client: 'P client' });
    store.cloneScenario('future');
    store.cloneScenario('option2');
    store.saveProject('P');
  });
});

describe('deleting a project with storage full', () => {
  it('stays deleted after a reload', async () => {
    await fillStorage(tab);
    const { persistentStorageAvailable } = await tab(({ storage }) => storage.getProjectStorageDiagnostics());
    assert.equal(persistentStorageAvailable, false, 'saving has stopped');
    const result = await remove(tab, 'Q', 'Project Deleted');
    assert.equal(result.deleted, true);
    assert.deepEqual(await names(await browser.openTab({ hash: '#P' })), ['P']);
  });

  it('says so and keeps the project when the browser refuses even that', async () => {
    await tab(() => { globalThis.localStorage.setItem = () => { throw Object.assign(new Error('full'), { name: 'QuotaExceededError' }); }; });
    const result = await remove(tab, 'Q', 'Delete Failed');
    assert.equal(result.deleted, false);
    assert.match(result.message, /Project "Q" was not deleted/);
    // This page and the next one agree.
    assert.deepEqual(await names(tab), ['P', 'Q']);
    assert.deepEqual(await names(await browser.openTab({ hash: '#P' })), ['P', 'Q']);
    assert.deepEqual(await tab(({ storage }) => storage.readSavedProject('Q').cables.map(cable => cable.tag)), ['Q-1']);
  });

  it('removes the open project too', async () => {
    await fillStorage(tab);
    assert.equal((await remove(tab, 'P', 'Project Deleted')).deleted, true);
    const next = await browser.openTab();
    assert.deepEqual(await names(next), ['Q']);
    assert.deepEqual(await next(({ store, storage }) => [storage.getProjectState().name, store.getCables()]), ['', []]);
  });
});

describe('deleting the open project', () => {
  it('closes it and clears its data', async () => {
    const result = await remove(tab, 'P', 'Project Deleted');
    assert.match(result.asked, /It is the project you have open, so it also closes/);
    assert.deepEqual([result.deleted, result.reloads, result.hash], [true, 1, '']);
    const left = [...browser.stored].filter(([key, value]) => /P-1|P client/.test(value) || /^(future|option2):/.test(key));
    assert.deepEqual(left, []);
    const next = await browser.openTab();
    assert.deepEqual(await next(({ store, storage, window }) => ({
      name: storage.getProjectState().name, id: window.currentProjectId, scenarios: store.listScenarios(), meta: store.getProjectMeta()
    })), { name: '', id: '', scenarios: ['base'], meta: {} });
  });

  it('is not stored again by a save the page was about to make', async () => {
    const names = await tab(async ({ store, storage, load, window }) => {
      const { saveProjectOnChange } = await load('src/projectSaveState.js');
      window.currentProjectId = 'P';
      saveProjectOnChange([store.STORAGE_KEYS.cables], { delayMs: 5 });
      store.on(store.STORAGE_KEYS.trays, () => store.saveProject('P'));
      store.setCables([{ id: 'p2', tag: 'P-2' }]);
      store.deleteLocalProject('P');
      await new Promise(resolve => setTimeout(resolve, 20));
      return storage.listSavedProjects();
    });
    assert.deepEqual(names, ['Q']);
  });

  it('is not stored again by another tab that shows it, or by reloading that tab', async () => {
    const other = await browser.openTab({ hash: '#P' });
    await other(({ store }) => store.openProject('P'));
    await remove(tab, 'P', 'Project Deleted');
    assert.equal(await other(({ store }) => store.setCables([{ id: 'x', tag: 'X' }])), false);
    assert.equal(await other(({ store }) => store.saveProject('P')), false);
    assert.deepEqual(await names(tab), ['Q']);
    const reloaded = await browser.openTab({ hash: '#P' });
    const shown = await reloaded(({ store }) => { store.openProject('P'); return store.getCables(); });
    assert.deepEqual(shown, []);
    assert.deepEqual(await names(reloaded), ['Q']);
  });

  it('puts everything back when its saved copy cannot be removed', async () => {
    const before = [...browser.stored].sort();
    const outcome = await tab(({ store, storage, window }) => {
      const write = globalThis.localStorage.setItem;
      window.currentProjectId = 'P';
      globalThis.localStorage.setItem = (key, value) => {
        if (/^CTR_SAVED_PROJECTS/.test(key) && !/"P"/.test(value)) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' });
        write.call(globalThis.localStorage, key, value);
      };
      let failed = false;
      try { store.deleteLocalProject('P'); } catch { failed = true; }
      globalThis.localStorage.setItem = write;
      return { failed, id: window.currentProjectId, name: storage.getProjectState().name, cables: store.getCables().map(cable => cable.tag), scenarios: store.listScenarios() };
    });
    assert.deepEqual(outcome, { failed: true, id: 'P', name: 'P', cables: ['P-1'], scenarios: ['base', 'future', 'option2'] });
    assert.deepEqual([...browser.stored].sort(), before);
  });

  it('is refused in a tab that is out of date, which can delete the others', async () => {
    const other = await browser.openTab({ hash: '#Q' });
    await other(({ store }) => store.loadProject('Q'));
    const result = await remove(tab, 'Q', 'Delete Failed');
    assert.match(result.message, /open in another tab\. Reload this tab, then delete it/);
    assert.deepEqual(await names(other), ['P', 'Q']);
    // A project neither tab has open can still be deleted there.
    assert.equal((await remove(tab, 'P', 'Project Deleted')).deleted, true);
    assert.deepEqual(await names(other), ['Q']);
    assert.deepEqual(await other(({ store }) => store.getCables().map(cable => cable.tag)), ['Q-1']);
  });
});
