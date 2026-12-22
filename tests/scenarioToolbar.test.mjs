/**
 * Two things the One-Line's scenario toolbar did without being asked:
 * - Duplicating a scenario to a name in use replaced that scenario.
 * - Opening the page adds the "future" and "emergency" scenarios, so a sample
 *   nobody had edited showed "Unsaved changes" there and on later pages.
 */
import { after, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Browser } from './helpers/browserTabs.mjs';

let browser;
let tab;
after(() => browser?.close());

/** Open the One-Line's toolbar in a tab, as its page does. */
const openToolbar = inTab => inTab(async ({ load, window }) => {
  const { answerDialogs } = await load('tests/helpers/tabDialogs.mjs');
  answerDialogs([]);
  for (const id of ['scenario-select', 'scenario-duplicate-btn']) {
    const element = document.createElement('div');
    element.id = id;
    document.body.children.push(element);
  }
  window.currentProjectId = 'P';
  await load('src/scenarios.js');
  document.dispatchEvent({ type: 'DOMContentLoaded' });
});
const duplicateTo = (inTab, name) => inTab(async ({ load }, input) => {
  const { answerDialogs } = await load('tests/helpers/tabDialogs.mjs');
  const button = document.getElementById('scenario-duplicate-btn');
  const answered = answerDialogs([['Scenario Name In Use', 'Close']]);
  document.body.children.push(button);
  let reloads = 0;
  location.reload = () => { reloads += 1; };
  globalThis.prompt = () => input;
  button.click();
  await new Promise(resolve => setTimeout(resolve, 5));
  return { reloads, message: answered[0] ?? '' };
}, name);
const cables = (inTab, scenario) => inTab(({ store }, name) => store.getCablesForScenario(name).map(cable => cable.tag), scenario);
const saveState = inTab => inTab(({ store }) => store.getProjectSaveState('P').state);

beforeEach(async () => {
  await browser?.close();
  browser = new Browser();
  tab = await browser.openTab({ hash: '#P' });
  await tab(({ store }) => {
    store.createNewProject('P');
    store.setCables([{ id: 'b1', tag: 'BASE' }]);
    store.cloneScenario('option2');
    store.setItem('cableSchedule', [{ id: 'o1', tag: 'OPTION2-ONLY' }], 'option2');
    store.saveProject('P');
  });
});

describe('duplicating a scenario to a name in use', () => {
  it('refuses, and changes neither scenario', async () => {
    await openToolbar(tab);
    const before = [...browser.stored];
    for (const name of ['option2', 'Option2']) {
      const result = await duplicateTo(tab, name);
      assert.equal(result.reloads, 0);
      assert.match(result.message, /already has a scenario named "option2"/);
    }
    assert.deepEqual([...browser.stored], before);
    assert.deepEqual(await cables(tab, 'option2'), ['OPTION2-ONLY']);
  });

  it('refuses a name another tab has just used', async () => {
    await openToolbar(tab);
    const other = await browser.openTab({ hash: '#P' });
    await other(({ store }) => {
      store.cloneScenario('from-other-tab');
      store.setItem('cableSchedule', [{ id: 't1', tag: 'OTHER-TAB' }], 'from-other-tab');
    });
    assert.match((await duplicateTo(tab, 'from-other-tab')).message, /already has a scenario/);
    assert.deepEqual(await cables(tab, 'from-other-tab'), ['OTHER-TAB']);
  });

  it('still copies to a new name', async () => {
    await openToolbar(tab);
    assert.equal((await duplicateTo(tab, 'option3')).reloads, 1);
    assert.deepEqual(await cables(tab, 'option3'), ['BASE']);
  });
});

describe('the save badge of a project nobody has edited', () => {
  it('stays "Saved" when the One-Line adds the default scenarios, there and on the next page', async () => {
    assert.equal(await saveState(tab), 'saved');
    await openToolbar(tab);
    assert.deepEqual(await tab(({ store }) => store.listScenarios()), ['base', 'option2', 'future', 'emergency']);
    assert.equal(await saveState(tab), 'saved');
    assert.equal(await saveState(await browser.openTab({ hash: '#P' })), 'saved');
  });

  it('does not hide changes that were already unsaved, or made afterwards', async () => {
    await tab(({ store }) => store.setCables([{ id: 'b1', tag: 'EDITED' }]));
    await openToolbar(tab);
    assert.equal(await saveState(tab), 'unsaved');
    await tab(({ store }) => store.saveProject('P'));
    assert.equal(await saveState(tab), 'saved');
    await tab(({ store }) => store.setCables([{ id: 'b1', tag: 'EDITED AGAIN' }]));
    assert.equal(await saveState(tab), 'unsaved');
  });

  it('agrees between the scripts of one page after one of them adds a scenario', async () => {
    // Page scripts are separate bundles, each with its own copy of the modules.
    const result = await tab(async ({ store, load }) => {
      const otherBundle = await load('projectStorage.js?other-bundle');
      const before = otherBundle.getScenarioListState();
      store.cloneScenario('added-later');
      const after = otherBundle.getScenarioListState();
      // A write of its own list must not drop the scenario either.
      otherBundle.registerScenario('from-other-bundle');
      return { before, after, stored: JSON.parse(globalThis.localStorage.getItem('ctr_scenarios_v1')) };
    });
    assert.deepEqual(result.before, ['base', 'option2']);
    assert.deepEqual(result.after, ['base', 'option2', 'added-later']);
    assert.deepEqual(result.stored, ['base', 'option2', 'added-later', 'from-other-bundle']);
  });

  it('does not change while the page saves its own change, and does when that save fails', async () => {
    const seen = await tab(async ({ store, load, window }) => {
      const { saveProjectOnChange, startProjectSaveStateTracking } = await load('src/projectSaveState.js');
      window.currentProjectId = 'P';
      const labels = [];
      window.addEventListener('ctr:project-save-state', event => labels.push(event.detail.label));
      const tracker = startProjectSaveStateTracking({ delayMs: 1 });
      tracker.flush();
      saveProjectOnChange(['tccSettings'], { delayMs: 15 });
      const wait = () => new Promise(resolve => setTimeout(resolve, 60));
      const { onProjectChange } = await load('projectStorage.js');
      onProjectChange(() => tracker.schedule());
      store.setItem('tccSettings', { rangePreset: 'auto' });
      await wait();
      const whenSaved = [...labels];
      const write = globalThis.localStorage.setItem;
      globalThis.localStorage.setItem = (key, value) => {
        if (/^CTR_SAVED_PROJECTS/.test(key)) throw new Error('refused');
        write.call(globalThis.localStorage, key, value);
      };
      store.setItem('tccSettings', { rangePreset: 'fault' });
      await wait();
      return { whenSaved, whenRefused: labels };
    });
    assert.deepEqual(seen, { whenSaved: ['Saved'], whenRefused: ['Saved', 'Unsaved changes'] });
  });
});
