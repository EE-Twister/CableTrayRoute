/**
 * Work typed with no project open (src/scratchWorkspace.mjs) must survive
 * everything that replaces the working copy, and never end up in a project it
 * was not meant for. Runs the store and the real dialogs in browser tabs.
 */
import { after, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Browser } from './helpers/browserTabs.mjs';

let browser;
let tab;
after(() => browser?.close());

const tags = inTab => inTab(({ store }) => store.getCables().map(cable => cable.tag));
const nameOf = inTab => inTab(({ storage }) => storage.getProjectState().name);
const kept = inTab => inTab(({ store }) => store.scratch.list().map(entry => entry.text));
const saved = inTab => inTab(({ storage }) => Object.fromEntries(storage.listSavedProjects()
  .map(name => [name, storage.readSavedProject(name).cables.map(cable => cable.tag)])));
const type = (inTab, ...cables) => inTab(({ store }, list) => store.setCables(list.map(tag => ({ id: tag, tag }))), cables);

/** Run a project action, answering its dialogs in order, and count page reloads. */
const run = (inTab, action, script = [], argument = null) => inTab(async ({ load, window }, input) => {
  const { answerDialogs } = await load('tests/helpers/tabDialogs.mjs');
  const answered = answerDialogs(input.script);
  await load('src/projectManager.js');
  let reloads = 0;
  location.reload = () => { reloads += 1; };
  globalThis.history = { replaceState: (state, unused, url) => { location.hash = url.split('#')[1] || ''; } };
  const result = await window.projectManager[input.action](...(input.argument === null ? [] : [input.argument]));
  return { result: result ?? null, reloads, hash: location.hash, answered, left: input.script.length };
}, { action, script, argument });

/** From now on the browser has no room for the keys that match. */
const refuse = (inTab, pattern) => inTab((_tools, source) => {
  const write = globalThis.localStorage.setItem;
  globalThis.localStorage.setItem = (key, value) => {
    if (new RegExp(source).test(key)) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' });
    write.call(globalThis.localStorage, key, value);
  };
}, pattern);

/** Projects P and Q are saved, neither is open, and one cable was typed with no project open. */
beforeEach(async () => {
  await browser?.close();
  browser = new Browser();
  tab = await browser.openTab();
  await tab(({ store }) => {
    for (const name of ['Q', 'P']) {
      store.createNewProject(name);
      store.setCables([{ id: name, tag: `${name}-1` }]);
      store.saveProject(name);
      store.closeProject();
    }
  });
  await type(tab, 'S-1');
});

describe('work typed with no project open', () => {
  it('counts what was typed on Optimal Route, puts it aside and brings it back in the schedules', async () => {
    const session = { fillLimit: 30, cableList: [{ name: 'R-1', start: [0, 0, 0], end: [9, 0, 0], typedWithoutProject: true }, { name: 'FROM-SCHEDULE' }],
      manualTrays: [{ tray_id: 'T-1', start_x: 0, width: 12, height: 4, shape: 'STR', raceway_type: 'tray', typedWithoutProject: true }] };
    const trays = inTab => inTab(({ store }) => store.getTrays().map(tray => [tray.tray_id, tray.inside_width, tray.tray_depth]));
    await tab(({ store }, value) => { store.setCables([]); store.setItem('ctrSession', value); }, session);
    await run(tab, 'openProjectByName', [], 'P');
    assert.deepEqual([await tags(tab), await trays(tab), await kept(tab)], [['P-1'], [], ['1 cable and 1 tray']]);
    await run(tab, 'closeProject');
    assert.deepEqual([await tags(tab), await trays(tab), await kept(tab)], [['R-1'], [['T-1', 12, 4]], []]);
    // The rows of a sample are nobody's work.
    await tab(({ store }, value) => { store.setCables([]); store.setTrays([]); store.setItem('ctrSession', { ...value, sampleDataMode: true }); }, session);
    assert.equal(await tab(({ store }) => store.scratch.describe()), null);
  });

  it('saves trays typed on Optimal Route beside cables that the Cable Schedule has already', async () => {
    const tray = { tray_id: 'T-1', start_x: 0, width: 12, height: 4, shape: 'STR', raceway_type: 'tray', typedWithoutProject: true };
    // Before: refused with "This browser has no room for it.", because the cables had not changed.
    assert.equal(await tab(({ store }, row) => { store.setItem('ctrSession', { manualTrays: [row] }); return store.saveScratchAsProject('Mine'); }, tray), true);
    assert.deepEqual(await tab(({ storage }) => { const { cables, trays } = storage.readSavedProject('Mine'); return [cables.map(cable => cable.tag), trays.map(row => row.tray_id)]; }), [['S-1'], ['T-1']]);
  });

  it('closing a project takes its rows off Optimal Route, and keeps the settings of the page', async () => {
    await tab(({ store }) => { store.setCables([]); store.loadProject('P'); store.setItem('ctrSession', { fillLimit: 30, cableList: [{ name: 'P-1' }], manualTrays: [{ tray_id: 'P-T' }] }); store.closeProject(); });
    assert.deepEqual(await tab(({ storage }) => storage.getProjectState().settings.session), { fillLimit: 30 });
  });

  it('counts a bank drawn on the Ductbank page, so that opening a project puts it aside', async () => {
    await tab(({ store }) => { store.setCables([]); store.setItem('ductbankSession', { ductbankDepth: '36', conduits: [], cables: [] }); });
    assert.equal(await tab(({ store }) => store.scratch.describe()), null, 'the settings of an empty bank are no work');
    await tab(({ store }) => store.setItem('ductbankSession', { ductbankDepth: '36', conduits: [{ conduit_id: 'C1' }], cables: [{ tag: 'CBL1' }] }));
    assert.equal(await tab(({ store }) => store.scratch.describe().text), '1 ductbank section');
    await tab(({ store }) => store.loadProject('P'));
    assert.equal(await tab(({ store }) => store.getItem('ductbankSession', null)), null, 'it is not mixed into the project');
    assert.deepEqual(await kept(tab), ['1 ductbank section']);
    await tab(({ store }) => { store.closeProject(); store.scratch.bringBack(); });
    assert.equal(await tab(({ store }) => store.getItem('ductbankSession').cables[0].tag), 'CBL1');
  });

  it('is kept across a reload and in a new tab, in no saved project', async () => {
    const next = await browser.openTab();
    assert.deepEqual([await nameOf(next), await tags(next)], ['', ['S-1']]);
    assert.equal(await next(({ store }) => store.scratch.describe().text), '1 cable');
    assert.equal(await tab(({ store }) => store.saveProject('default')), false);
    assert.deepEqual(await saved(tab), { P: ['P-1'], Q: ['Q-1'] });
  });

  it('is typed in two tabs at once without either losing the other\'s rows', async () => {
    const other = await browser.openTab();
    await other(({ store }) => store.setTrays([{ tray_id: 'T-1' }]));
    await type(tab, 'S-1', 'S-2');
    for (const inTab of [tab, other]) {
      assert.deepEqual(await inTab(({ store }) => [store.getCables().map(row => row.tag), store.getTrays().map(row => row.tray_id)]), [['S-1', 'S-2'], ['T-1']]);
    }
  });

  it('keeps a One-Line drawing, and puts it into the project it is saved as', async () => {
    await tab(({ store }) => {
      store.setOneLine({ activeSheet: 0, sheets: [{ name: 'Sheet 1', components: [{ id: 'b1', type: 'bus', label: 'BUS-1' }, { id: 'l1', type: 'load', label: 'M-1' }], connections: [] }] });
    });
    const drawn = ({ store }) => store.getOneLine().sheets[0].components.map(item => item.label);
    const next = await browser.openTab();
    assert.deepEqual(await next(drawn), ['BUS-1', 'M-1']);
    assert.match(await next(({ store }) => store.scratch.describe().text), /2 One-Line symbols/);
    await run(next, 'openProjectByName', [], 'P');
    assert.deepEqual(await next(({ store }) => store.getOneLine().sheets.flatMap(sheet => sheet.components)), []);
    await run(next, 'closeProject');
    const back = await browser.openTab();
    assert.deepEqual(await back(drawn), ['BUS-1', 'M-1']);
    assert.equal(await back(({ store }) => store.saveScratchAsProject('Drawn')), true);
    assert.deepEqual(await back(drawn), ['BUS-1', 'M-1']);
    assert.equal(await nameOf(back), 'Drawn');
  });

  it('does not count blank rows, page preferences or what a page fills in by itself', async () => {
    const texts = await tab(({ store, storage }) => {
      storage.clearWorkingCopy();
      const seen = [store.scratch.describe()];
      store.setLoads([]);
      store.setEquipment([{}]);
      store.setPanels([{ id: 'P1', breakers: [], breakerLayout: [], breakerDetails: {}, branchDeviceType: 'breaker', circuitCount: 42, powerType: 'ac', phases: '3', poles: '3' }]);
      store.setItem('equipmentListViewPreset', 'layout');
      store.keepSavedState(() => store.setMccLineups([{ id: 'm', tag: 'MCC-1' }]));
      seen.push(store.scratch.describe());
      store.setMccLineups([{ id: 'm', tag: 'MCC-7' }]);
      seen.push(store.scratch.describe()?.text);
      store.setPanels([{ id: 'P1', voltage: '208' }]);
      seen.push(store.scratch.describe()?.text);
      return seen;
    });
    assert.deepEqual(texts, [null, null, '1 MCC lineup', '1 panel and 1 MCC lineup']);
  });
});

describe('opening a project', () => {
  it('puts it aside without asking, mixes nothing in, and closing brings it back', async () => {
    const opened = await run(tab, 'openProjectByName', [], 'P');
    assert.deepEqual([opened.reloads, opened.hash], [1, '#P']);
    assert.deepEqual([await nameOf(tab), await tags(tab), await kept(tab)], ['P', ['P-1'], ['1 cable']]);
    await tab(({ store }) => store.saveProject('P'));
    assert.deepEqual(await saved(tab), { P: ['P-1'], Q: ['Q-1'] });

    const closed = await run(tab, 'closeProject');
    assert.deepEqual([closed.result, closed.reloads, closed.hash], [true, 1, '']);
    const next = await browser.openTab();
    assert.deepEqual([await nameOf(next), await tags(next), await kept(next)], ['', ['S-1'], []]);
    assert.deepEqual(await saved(next), { P: ['P-1'], Q: ['Q-1'] });
  });

  it('keeps every scenario, setting and study result of it', async () => {
    await tab(({ store }) => {
      store.cloneScenario('future');
      store.setProjectMeta({ client: 'Scratch client' });
      const context = store.captureStudyRunContext('batterySizing', { inputs: { hours: 3 }, options: {} });
      store.saveStudyResult('batterySizing', { valid: true, requiredAh: 12 }, context);
    });
    await run(tab, 'openProjectByName', [], 'P');
    assert.deepEqual(await tab(({ store }) => [store.getProjectMeta(), store.getStudies(), store.listScenarios()]), [{}, {}, ['base']]);
    await run(tab, 'closeProject');
    const back = await browser.openTab();
    await back(({ window }) => { window.currentProjectId = 'default'; }); // as site.js sets it with no project
    assert.deepEqual(await back(({ store }) => ({
      client: store.getProjectMeta().client, scenarios: store.listScenarios(), future: store.getCablesForScenario('future').map(row => row.tag),
      result: store.getStudies().batterySizing.requiredAh, freshness: store.getStudyAssessment('batterySizing').freshness
    })), { client: 'Scratch client', scenarios: ['base', 'future'], future: ['S-1'], result: 12, freshness: 'current' });
  });

  it('works the same from an address, a new project, a sample and a project file', async () => {
    const back = async () => { await tab(({ store }) => store.closeProject()); assert.deepEqual([await tags(tab), await kept(tab)], [['S-1'], []]); };
    assert.equal(await tab(({ store }) => store.openProject('P')), true);
    assert.deepEqual([await tags(tab), await kept(tab)], [['P-1'], ['1 cable']]);
    await back();
    await tab(({ store }) => store.createNewProject('N', { cables: [{ tag: 'TEMPLATE' }] }));
    assert.deepEqual([await tags(tab), await kept(tab)], [['TEMPLATE'], ['1 cable']]);
    await back();
    const imported = await tab(async ({ store, storage, load }) => {
      const { importProjectFileData } = await load('src/projectFileImport.js');
      const file = { ...storage.readSavedProject('Q') };
      delete file.__meta;
      const refused = importProjectFileData({ cables: 'no list' }, { fileName: 'bad.json' });
      const after = [storage.getProjectState().name, store.getCables().map(row => row.tag), store.scratch.list().length];
      return { refused: refused.ok, after, ok: importProjectFileData(file, { fileName: 'Q file.ctr.json' }).ok };
    });
    assert.deepEqual(imported, { refused: false, after: ['', ['S-1'], 0], ok: true });
    assert.deepEqual([await nameOf(tab), await tags(tab), await kept(tab)], ['Q file', ['Q-1'], ['1 cable']]);
    await back();
  });

  it('keeps a form or a ductbank typed on its own page too', async () => {
    for (const [key, value] of [['cathodicProtectionDraft', { values: { 'soil-resistivity': '33' } }], ['ductbankSession', { hSpacing: '3', conduits: [{ conduit_id: 'C1' }], cables: [] }]]) {
      await tab(({ storage }) => storage.clearWorkingCopy());
      await tab(({ store }, [name, stored]) => store.setItem(name, stored), [key, value]);
      assert.equal(await tab(({ store }) => store.loadProject('P')), true);
      assert.equal(await tab(({ store }, name) => store.getItem(name, null), key), null, 'not mixed into the project');
      assert.equal(await tab(({ store }) => store.closeProject()), true);
      assert.deepEqual(await tab(({ store }, name) => store.getItem(name, null), key), value);
    }
    // The page's own spacings are no work.
    await tab(({ storage }) => storage.clearWorkingCopy());
    await tab(({ store }) => store.setItem('ductbankSession', { hSpacing: '3', conduits: [], cables: [] }));
    assert.equal(await tab(({ store }) => store.scratch.describe()), null);
  });

  it('that cannot be opened leaves it where it was', async () => {
    await refuse(tab, '^base:cableSchedule');
    const result = await run(tab, 'openProjectByName', [['Project Not Found', 'Close']], 'P');
    assert.equal(result.reloads, 0);
    assert.deepEqual([await nameOf(tab), await tags(tab), await kept(tab)], ['', ['S-1'], []]);
    const next = await browser.openTab();
    assert.deepEqual([await nameOf(next), await tags(next), await kept(next)], ['', ['S-1'], []]);
  });

  it('asks when the browser has no room to keep both', async () => {
    const ASK = 'Save your changes first?';
    await refuse(tab, '^CTR_SCRATCH');
    // From an address there is nobody to ask, so nothing is opened.
    assert.equal(await tab(({ store }) => store.openProject('P')), false);
    assert.deepEqual([await nameOf(tab), await tags(tab)], ['', ['S-1']]);
    assert.match(await tab(async () => {
      await new Promise(resolve => setTimeout(resolve, 5));
      return document.querySelector('.ctr-quota-banner')?.children[0].textContent ?? '';
    }), /Project "P" was not opened\. What you typed with no project open could not be kept aside/);

    const cancelled = await run(tab, 'openProjectByName', [[ASK, 'Cancel']], 'P');
    assert.match(cancelled.answered[0], /no room to keep what you typed with no project open \(1 cable\).*If you open "P" without saving, it is lost/);
    assert.deepEqual([cancelled.reloads, await nameOf(tab), await tags(tab)], [0, '', ['S-1']]);
    const savedFirst = await run(tab, 'openProjectByName', [[ASK, 'Save and continue']], 'P');
    assert.equal(savedFirst.reloads, 1);
    assert.deepEqual(await saved(tab), { P: ['P-1'], Q: ['Q-1'], 'Untitled project': ['S-1'] });
  });

  it('drops it only when that was agreed to, and only as it was then', async () => {
    const ASK = 'Save your changes first?';
    await refuse(tab, '^CTR_SCRATCH');
    const result = await run(tab, 'openProjectByName', [[ASK, 'Discard changes']], 'P');
    assert.equal(result.reloads, 1);
    assert.deepEqual([await nameOf(tab), await tags(tab)], ['P', ['P-1']]);

    await tab(({ store }) => store.closeProject());
    await type(tab, 'S-2');
    await tab(({ store }) => store.scratch.allowDiscard());
    await type(tab, 'S-2', 'S-3');
    assert.equal(await tab(({ store }) => store.openProject('P')), false, 'a row was added since');
    assert.deepEqual(await tags(tab), ['S-2', 'S-3']);
  });

  it('is not named after an old address, which would store it as that project', async () => {
    const next = await browser.openTab({ hash: '#Deleted' });
    const stored = await next(({ store, storage, window }) => {
      window.currentProjectId = 'Deleted';
      const opened = store.openProject('Deleted');
      store.setCables([...store.getCables(), { id: 'S-2', tag: 'S-2' }]);
      return [opened, store.saveProject('Deleted'), storage.getProjectState().name, window.currentProjectId, storage.listSavedProjects()];
    });
    assert.deepEqual(stored, [false, false, '', 'default', ['P', 'Q']]);
    assert.deepEqual(await tags(next), ['S-1', 'S-2']);
  });
});

describe('Save as a project', () => {
  const TITLE = 'Save as a project';

  it('names it where it is; later edits of the page go into the project', async () => {
    const result = await run(tab, 'saveProject', [[TITLE, 'Save', 'New plant'], ['Project Saved', 'Close']]);
    assert.deepEqual([result.reloads, result.hash], [0, '#New%20plant']);
    assert.deepEqual([await nameOf(tab), await tags(tab), await kept(tab)], ['New plant', ['S-1'], []]);
    // The page was opened with no project, so it still saves under none.
    await type(tab, 'S-1', 'S-2');
    assert.equal(await tab(({ store }) => store.saveProject('default')), true);
    assert.deepEqual((await saved(tab))['New plant'], ['S-1', 'S-2']);
    await tab(({ store }) => store.closeProject());
    assert.deepEqual([await tags(tab), await kept(tab)], [[], []], 'nothing is left in the scratch workspace');
  });

  it('changes nothing when cancelled, and does not take a name in use', async () => {
    const before = [...browser.stored].sort();
    const cancelled = await run(tab, 'saveProject', [[TITLE, 'Cancel']]);
    assert.deepEqual([cancelled.hash, cancelled.left], ['', 0]);
    assert.deepEqual([...browser.stored].sort(), before);
    assert.equal(await tab(({ store }) => store.saveScratchAsProject('p')), false, '"P" is taken, whatever the case');
    assert.deepEqual(await saved(tab), { P: ['P-1'], Q: ['Q-1'] });
  });

  it('puts everything back when the browser cannot store it', async () => {
    const before = [...browser.stored].sort();
    await refuse(tab, '^CTR_SAVED_PROJECTS');
    const result = await run(tab, 'saveProject', [[TITLE, 'Save', 'New plant'], ['Project Not Saved', 'Close']]);
    assert.match(result.answered[1], /What you typed is still here, not in a project/);
    assert.deepEqual([await nameOf(tab), await tags(tab), result.hash], ['', ['S-1'], '']);
    assert.deepEqual([...browser.stored].sort(), before);
  });

  it('works from the Project Name field too, and refuses another project\'s name', async () => {
    const renamed = await tab(async ({ load, window, store, storage }) => {
      await load('src/projectManager.js');
      let refused = '';
      try { window.projectManager.renameProject('Q'); } catch (error) { refused = error.message; }
      const name = window.projectManager.renameProject('Named');
      return [refused, name, storage.getProjectState().name, store.getProjectSaveState().state];
    });
    assert.match(renamed[0], /already exists/);
    assert.deepEqual(renamed.slice(1), ['Named', 'Named', 'saved']);
    assert.deepEqual(await saved(tab), { Named: ['S-1'], P: ['P-1'], Q: ['Q-1'] });
  });

  it('takes the study results in, up to date, also one that used another', async () => {
    const freshness = await tab(({ store }) => {
      const save = key => store.saveStudyResult(key, { valid: true, value: 1 }, store.captureStudyRunContext(key, { inputs: {}, options: {} }));
      save('shortCircuit');
      save('arcFlash'); // reads Short Circuit
      const read = () => ['shortCircuit', 'arcFlash'].map(key => store.getStudyAssessment(key).freshness);
      const before = read();
      store.saveScratchAsProject('New plant');
      return [before, read(), store.getStudyProvenance().arcFlash.projectIdentity.projectId];
    });
    assert.deepEqual(freshness, [['current', 'current'], ['current', 'current'], 'New plant']);
  });
});

describe('New Project with something typed', () => {
  const ASK = 'Start with what you typed?';

  it('Cancel changes nothing', async () => {
    const before = [...browser.stored].sort();
    const result = await run(tab, 'newProject', [[ASK, 'Cancel']]);
    assert.match(result.answered[0], /You typed 1 cable with no project open/);
    assert.deepEqual([...browser.stored].sort(), before);
  });

  it('puts it in the new project', async () => {
    await run(tab, 'newProject', [[ASK, 'Put them in'], ['Save as a project', 'Save', 'N'], ['Project Saved', 'Close']]);
    assert.deepEqual([await nameOf(tab), await tags(tab), await kept(tab)], ['N', ['S-1'], []]);
  });

  it('or starts empty and keeps it aside; cancelling the name keeps it where it was', async () => {
    const cancelled = await run(tab, 'newProject', [[ASK, 'Start empty'], ['Create New Project', 'Cancel']]);
    assert.equal(cancelled.reloads, 0);
    assert.deepEqual([await nameOf(tab), await tags(tab), await kept(tab)], ['', ['S-1'], []]);
    const created = await run(tab, 'newProject', [[ASK, 'Start empty'], ['Create New Project', 'Create', 'N'], ['Choose a Project Template', 'Skip']]);
    assert.equal(created.reloads, 1);
    assert.deepEqual([await nameOf(tab), await tags(tab), await kept(tab)], ['N', [], ['1 cable']]);
  });
});

describe('Close Project', () => {
  it('asks about unsaved changes; Cancel leaves the project open', async () => {
    await tab(({ store }) => store.openProject('P'));
    await type(tab, 'P-1', 'P-2');
    const before = [...browser.stored].sort();
    const cancelled = await run(tab, 'closeProject', [['Save your changes first?', 'Cancel']]);
    assert.match(cancelled.answered[0], /Project "P" has changes that are not saved\. If you close it without saving, they are lost\./);
    assert.deepEqual([cancelled.result, cancelled.reloads, await nameOf(tab)], [false, 0, 'P']);
    assert.deepEqual([...browser.stored].sort(), before);
    await run(tab, 'closeProject', [['Save your changes first?', 'Save and continue']]);
    assert.deepEqual([await nameOf(tab), await tags(tab)], ['', ['S-1']]);
    assert.deepEqual(await saved(tab), { P: ['P-1', 'P-2'], Q: ['Q-1'] });
  });

  it('is not undone by a save the page was about to make', async () => {
    const stored = await tab(async ({ store, storage, load, window }) => {
      const { saveProjectOnChange } = await load('src/projectSaveState.js');
      store.openProject('P');
      window.currentProjectId = 'P';
      saveProjectOnChange([store.STORAGE_KEYS.cables], { delayMs: 5 });
      store.setCables([{ id: 'P', tag: 'P-1' }]);
      store.closeProject();
      const again = store.saveProject('P'); // as a schedule page does under the name it was opened with
      await new Promise(resolve => setTimeout(resolve, 20));
      return [again, storage.getProjectState().name, storage.readSavedProject('P').cables.map(row => row.tag)];
    });
    assert.deepEqual(stored, [false, '', ['P-1']]);
  });

  it('makes another tab that shows the project say so and store nothing', async () => {
    await tab(({ store }) => store.openProject('P'));
    const other = await browser.openTab({ hash: '#P' });
    await other(({ store }) => store.openProject('P'));
    await run(tab, 'closeProject');
    assert.match(await other(({ storage }) => storage.getOutOfDateTabMessage()), /^The project was closed in another tab, so this tab is out of date/);
    assert.equal(await type(other, 'LOST'), false);
    assert.equal(await other(({ store }) => store.saveProject('P')), false);
    assert.equal(await other(({ store }) => store.closeProject()), false);
    assert.deepEqual([await tags(tab), await saved(tab)], [['S-1'], { P: ['P-1'], Q: ['Q-1'] }]);
    // Opening a project there now puts this tab's work aside, as it would here.
    await run(other, 'openProjectByName', [], 'Q');
    assert.deepEqual([await tags(other), await kept(other)], [['Q-1'], ['1 cable']]);
  });

  it('brings the work back after deleting the open project too', async () => {
    await tab(({ store }) => { store.openProject('P'); store.deleteLocalProject('P'); });
    assert.deepEqual([await nameOf(tab), await tags(tab), await kept(tab)], ['', ['S-1'], []]);
  });

  it('keeps the work aside when it cannot be brought back, and offers it', async () => {
    await tab(({ store }) => store.openProject('P'));
    await refuse(tab, '^base:cableSchedule');
    await tab(({ store }) => store.closeProject());
    const next = await browser.openTab();
    assert.deepEqual([await nameOf(next), await tags(next), await kept(next)], ['', [], ['1 cable']]);
    assert.equal(await next(({ store }) => store.scratch.bringBack()), true);
    assert.deepEqual([await tags(next), await kept(next)], [['S-1'], []]);
  });
});

describe('work kept aside', () => {
  it('can become a project of its own while another is open', async () => {
    await tab(({ store }) => {
      const context = store.captureStudyRunContext('batterySizing', { inputs: {}, options: {} });
      store.saveStudyResult('batterySizing', { valid: true, requiredAh: 12 }, context);
      store.openProject('P');
    });
    const id = await tab(({ store }) => store.scratch.list()[0].id);
    const result = await run(tab, 'saveKeptScratch', [['Save as a project', 'Save', 'From scratch']], id);
    assert.deepEqual([result.result, await nameOf(tab), await tags(tab), await kept(tab)], ['From scratch', 'P', ['P-1'], []]);
    assert.deepEqual((await saved(tab))['From scratch'], ['S-1']);
    await tab(({ store }) => store.openProject('From scratch'));
    assert.deepEqual(await tab(({ store }) => [store.getStudies().batterySizing.requiredAh, store.getStudyAssessment('batterySizing').freshness]), [12, 'current']);
  });

  it('is never written over, by this tab or another', async () => {
    await tab(({ store }) => store.openProject('P'));
    const other = await browser.openTab();
    await refuse(other, '^base:cableSchedule'); // so the close cannot bring it back
    await other(({ store }) => { store.openProject('P'); store.closeProject(); });
    const third = await browser.openTab();
    await type(third, 'S-9');
    await third(({ store }) => store.openProject('Q'));
    assert.deepEqual(await third(({ store }) => store.scratch.list().map(entry => entry.snapshot.cables[0].tag)), ['S-1', 'S-9']);
  });

  it('is left alone when its record cannot be read', async () => {
    await tab(() => globalThis.localStorage.setItem('CTR_SCRATCH_V1', '{damaged'));
    assert.equal(await tab(({ store }) => store.openProject('P')), false);
    assert.equal(browser.stored.get('CTR_SCRATCH_V1'), '{damaged');
    assert.deepEqual(await tags(tab), ['S-1']);
  });
});

describe('signed in', () => {
  /** The account's server holds project "Cloud". */
  const signIn = inTab => inTab(({ storage }) => {
    storage.setAuthContextState({ provider: 'server', csrfToken: 'x', expiresAt: Date.now() + 3_600_000, user: 'me' });
    globalThis.requests = [];
    const project = { ...storage.readSavedProject('Q'), cables: [{ id: 'c', tag: 'CLOUD-1' }] };
    delete project.__meta;
    globalThis.fetch = async (url, options = {}) => {
      globalThis.requests.push([options.method || 'GET', url, options.body && JSON.parse(options.body).data.cables.map(row => row.tag)]);
      const found = options.method === 'POST' || /Cloud/.test(url);
      return { ok: found, status: found ? 200 : 404, json: async () => (options.method === 'POST' ? { version: 'v2' } : { data: project, version: 'v1', updatedAt: '2026-01-01T00:00:00Z' }) };
    };
  });

  it('opening the account\'s project puts the work aside, and nothing of it is uploaded', async () => {
    await signIn(tab);
    const result = await run(tab, 'openProjectByName', [], 'Cloud');
    assert.equal(result.reloads, 1);
    assert.deepEqual([await nameOf(tab), await tags(tab), await kept(tab)], ['Cloud', ['CLOUD-1'], ['1 cable']]);
    assert.deepEqual((await tab(() => globalThis.requests)).filter(([method]) => method === 'POST'), []);
    await run(tab, 'closeProject');
    assert.deepEqual([await tags(tab), await kept(tab)], [['S-1'], []]);
  });

  it('Save as a project uploads it under its new name', async () => {
    await signIn(tab);
    await run(tab, 'saveProject', [['Save as a project', 'Save', 'New plant'], ['Project Saved', 'Close']]);
    assert.deepEqual((await tab(() => globalThis.requests)).filter(([method]) => method === 'POST'), [['POST', '/projects/New%20plant', ['S-1']]]);
  });

  it('signing out keeps it', async () => {
    await signIn(tab);
    await tab(({ storage }) => storage.clearAuthContextState());
    assert.deepEqual(await tags(await browser.openTab()), ['S-1']);
  });
});
