/**
 * A page opened at `#Name` opens that project over the working copy with no
 * chance to ask. Unsaved work in the project that was open was dropped, and a
 * name with no saved project was adopted: the page then saved the open
 * project's records under it, so a deleted project came back holding another
 * project's data.
 */
import { after, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Browser } from './helpers/browserTabs.mjs';

let browser;
let tab;
after(() => browser?.close());

const saved = inTab => inTab(({ storage }) => Object.fromEntries(storage.listSavedProjects()
  .map(name => [name, storage.readSavedProject(name).cables.map(cable => cable.tag)])));
const openPage = (hash, edit = null) => browser.openTab({ hash }).then(async page => {
  // As a schedule page does: open the address's project, then save each edit under that name.
  const result = await page(async ({ store, storage, window }, tag) => {
    const projectId = decodeURIComponent(window.location.hash.slice(1));
    window.currentProjectId = projectId;
    const opened = store.openProject(projectId);
    store.on(store.STORAGE_KEYS.cables, () => store.saveProject(projectId));
    if (tag) store.setCables([...store.getCables(), { id: tag, tag }]);
    await new Promise(resolve => setTimeout(resolve, 5));
    return {
      opened,
      name: storage.getProjectState().name,
      pageProject: window.currentProjectId,
      banner: document.querySelector('.ctr-quota-banner')?.children[0].textContent ?? ''
    };
  }, edit);
  return { page, ...result };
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
    store.saveProject('P');
  });
});

describe('a page opened at another project\'s address', () => {
  it('keeps the open project\'s unsaved work as a project of its own', async () => {
    await tab(({ store }) => store.setCables([{ id: 'p1', tag: 'P-1' }, { id: 'p2', tag: 'P-UNSAVED' }]));
    const { page, opened, name, banner } = await openPage('#Q');
    assert.deepEqual([opened, name], [true, 'Q']);
    assert.match(banner, /"P" had changes that were not saved when "Q" was opened\. They were kept as the project "P \(unsaved changes\)"/);
    assert.deepEqual(await saved(page), { P: ['P-1'], 'P (unsaved changes)': ['P-1', 'P-UNSAVED'], Q: ['Q-1'] });
  });

  it('adds no copy when nothing was unsaved', async () => {
    const { page, opened, banner } = await openPage('#Q');
    assert.deepEqual([opened, banner], [true, '']);
    assert.deepEqual(Object.keys(await saved(page)), ['P', 'Q']);
  });

  it('adds no copy for a project saved before baselines were recorded', async () => {
    await tab(({ storage }) => storage.listAppSettingKeys('ctrProjectSaveBaseline').forEach(key => storage.writeAppSetting(key, null)));
    const { page } = await openPage('#Q');
    assert.deepEqual(Object.keys(await saved(page)), ['P', 'Q']);
  });

  it('stays on the open project when the name is not saved here', async () => {
    const { page, opened, name, pageProject, banner } = await openPage('#Deleted', 'EDIT');
    assert.deepEqual([opened, name, pageProject], [false, 'P', 'P']);
    assert.match(banner, /"Deleted" was not opened: it is not saved in this browser\. "P" is still open/);
    assert.deepEqual(await saved(page), { P: ['P-1', 'EDIT'], Q: ['Q-1'] });
  });

  it('still lets that name be used for a copy on purpose', async () => {
    const { page } = await openPage('#Deleted');
    await page(({ store, storage }) => {
      // What Save Project does with a name the user typed.
      storage.setProjectState({ ...storage.getProjectState(), name: 'Deleted' });
      store.saveProject('Deleted');
    });
    assert.deepEqual((await saved(page)).Deleted, ['P-1']);
  });

  it('names an empty workspace after the address, as before', async () => {
    await browser.close();
    browser = new Browser();
    const { page, opened } = await openPage('#Fresh', 'F-1');
    assert.equal(opened, false);
    assert.deepEqual(await saved(page), { Fresh: ['F-1'] });
  });
});

describe('what an address names', () => {
  it('is not a project for page anchors, field links and share links', async () => {
    const names = await tab(async ({ load }) => {
      const { projectNameFromHash } = await load('src/projectContext.js');
      document.getElementById = id => (id === 'main' ? {} : null);
      const read = (hash, pathname = '/oneline.html') => { Object.assign(location, { hash, pathname }); return projectNameFromHash(); };
      return [read('#Plant%20A'), read('#main'), read('#cable=C-1'), read('#tray=T-1'), read('#project=H4sIAAA'), read('#iec60287-case', '/validation.html'), read('#%E0%A4%A'), read('')];
    });
    assert.deepEqual(names, ['Plant A', '', '', '', '', '', '', '']);
  });
});
