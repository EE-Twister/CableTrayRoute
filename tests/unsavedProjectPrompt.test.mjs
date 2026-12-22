/**
 * New, Load, Open and the sample gallery replaced the open project without a
 * word, dropping every edit since its last save. They now ask: save, discard
 * or cancel. Runs projectManager.js and the real dialogs in browser tabs.
 */
import { after, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Browser } from './helpers/browserTabs.mjs';

const ASK = 'Save your changes first?';
let browser;
let tab;
after(() => browser?.close());

const saved = () => tab(({ storage }) => Object.fromEntries(storage.listSavedProjects()
  .map(name => [name, storage.readSavedProject(name).cables.map(cable => cable.tag)])));
const working = inTab => inTab(({ store, storage }) => [storage.getProjectState().name, store.getCables().map(cable => cable.tag)]);
/** Run a project menu action, answering its dialogs, and count page reloads. */
const run = (inTab, action, script, argument = null) => inTab(async ({ load, window }, input) => {
  const { answerDialogs } = await load('tests/helpers/tabDialogs.mjs');
  const answered = answerDialogs(input.script);
  await load('src/projectManager.js');
  let reloads = 0;
  location.reload = () => { reloads += 1; };
  await window.projectManager[input.action](input.argument);
  return { reloads, hash: location.hash, answered, left: input.script.length };
}, { action, script, argument });

/** P is open with one cable added since it was saved; Q is saved too. */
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
    store.saveProject('P');
    store.setCables([{ id: 'p1', tag: 'P-1' }, { id: 'p2', tag: 'P-UNSAVED' }]);
  });
});

describe('opening another project with unsaved changes', () => {
  it('Cancel leaves everything as it was', async () => {
    const before = [...browser.stored];
    const result = await run(tab, 'openProjectByName', [[ASK, 'Cancel']], 'Q');
    assert.deepEqual([result.reloads, result.hash, result.left], [0, '#P', 0]);
    assert.match(result.answered[0], /Project "P" has changes that are not saved\. If you open "Q" without saving, they are lost\./);
    assert.deepEqual([...browser.stored], before);
    assert.deepEqual(await working(tab), ['P', ['P-1', 'P-UNSAVED']]);
  });

  it('Save and continue keeps the changes, then opens it', async () => {
    const result = await run(tab, 'openProjectByName', [[ASK, 'Save and continue']], 'Q');
    assert.deepEqual([result.reloads, result.hash], [1, '#Q']);
    assert.deepEqual(await working(tab), ['Q', ['Q-1']]);
    assert.deepEqual(await saved(), { P: ['P-1', 'P-UNSAVED'], Q: ['Q-1'] });
  });

  it('Discard changes opens it and leaves the saved version as it was', async () => {
    const result = await run(tab, 'openProjectByName', [[ASK, 'Discard changes']], 'Q');
    assert.equal(result.reloads, 1);
    assert.deepEqual(await working(tab), ['Q', ['Q-1']]);
    assert.deepEqual(await saved(), { P: ['P-1'], Q: ['Q-1'] });
  });

  it('asks nothing when everything is saved', async () => {
    await tab(({ store }) => store.saveProject('P'));
    const result = await run(tab, 'openProjectByName', [], 'Q');
    assert.deepEqual([result.reloads, result.answered], [1, []]);
  });

  it('asks before Reload restores the open project\'s saved version', async () => {
    const result = await run(tab, 'openProjectByName', [[ASK, 'Discard changes']], 'P');
    assert.match(result.answered[0], /If you reload its saved version without saving/);
    assert.deepEqual(await working(tab), ['P', ['P-1']]);
  });

  it('asks from Load Project too', async () => {
    const result = await run(tab, 'loadProject', [['Load Project', 'Load'], [ASK, 'Cancel']]);
    assert.deepEqual([result.reloads, result.left], [0, 0]);
    assert.deepEqual(await working(tab), ['P', ['P-1', 'P-UNSAVED']]);
  });

  it('opens nothing when the changes could not be saved', async () => {
    await tab(() => {
      const write = globalThis.localStorage.setItem;
      globalThis.localStorage.setItem = (key, value) => {
        if (/^CTR_SAVED_PROJECTS/.test(key)) throw Object.assign(new Error('quota'), { name: 'QuotaExceededError' });
        write.call(globalThis.localStorage, key, value);
      };
    });
    const result = await run(tab, 'openProjectByName', [[ASK, 'Save and continue'], ['Save Failed', 'Close']], 'Q');
    assert.deepEqual([result.reloads, result.hash, result.left], [0, '#P', 0]);
    assert.match(result.answered[1], /nothing was opened and your changes are still here/);
    assert.deepEqual(await working(tab), ['P', ['P-1', 'P-UNSAVED']]);
  });
});

describe('creating a project with unsaved changes', () => {
  it('Cancel stops before the name is asked for', async () => {
    const result = await run(tab, 'newProject', [[ASK, 'Cancel']]);
    assert.deepEqual([result.reloads, result.left], [0, 0]);
    assert.deepEqual(await working(tab), ['P', ['P-1', 'P-UNSAVED']]);
  });

  it('saves first, then creates the project', async () => {
    const result = await run(tab, 'newProject', [
      [ASK, 'Save and continue'], ['Create New Project', 'Create', 'N'], ['Choose a Project Template', 'Skip']
    ]);
    assert.deepEqual([result.reloads, result.hash, result.left], [1, '#N', 0]);
    assert.deepEqual(await saved(), { N: [], P: ['P-1', 'P-UNSAVED'], Q: ['Q-1'] });
  });
});

describe('the other places work can be', () => {
  it('asks about changes made in another tab to the project it has open', async () => {
    // Tab B opens Q and edits it, so this tab's P is out of date.
    const tabB = await browser.openTab({ hash: '#Q' });
    await tabB(({ store }) => {
      store.loadProject('Q');
      store.setCables([{ id: 'q1', tag: 'Q-1' }, { id: 'q2', tag: 'Q-UNSAVED' }]);
    });
    const cancelled = await run(tab, 'openProjectByName', [[ASK, 'Cancel']], 'P');
    assert.match(cancelled.answered[0], /Project "Q" has changes that are not saved\. It is open in another tab\./);
    assert.deepEqual(await working(tabB), ['Q', ['Q-1', 'Q-UNSAVED']]);
    const kept = await run(tab, 'openProjectByName', [[ASK, 'Save and continue']], 'P');
    assert.equal(kept.reloads, 1);
    assert.deepEqual((await saved()).Q, ['Q-1', 'Q-UNSAVED']);
    assert.deepEqual(await working(tab), ['P', ['P-1']]);
  });

  it('keeps a workspace that was never named, under a name of its own', async () => {
    await tab(({ storage }) => storage.setProjectState({ ...storage.getProjectState(), name: '' }));
    await tab(({ window }) => { window.currentProjectId = ''; location.hash = ''; });
    const result = await run(tab, 'openProjectByName', [[ASK, 'Save and continue']], 'Q');
    assert.match(result.answered[0], /This workspace has changes.*Save keeps it in this browser as "Untitled project"/);
    assert.equal(result.reloads, 1);
    assert.deepEqual(await saved(), { P: ['P-1'], Q: ['Q-1'], 'Untitled project': ['P-1', 'P-UNSAVED'] });
  });

  it('asks nothing in an empty workspace', async () => {
    await browser.close();
    browser = new Browser();
    tab = await browser.openTab();
    const { describe: result } = await tab(async ({ load }) => ({ describe: (await load('src/unsavedProjectPrompt.js')).describeUnsavedWork() }));
    assert.equal(result, null);
  });
});
