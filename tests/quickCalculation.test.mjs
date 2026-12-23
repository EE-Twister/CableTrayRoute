/**
 * Quick calculation (src/quickCalculation.mjs): with a project open, what a
 * page works out is not written to it until "Save to project". Until then the
 * page reads its own values back, and the project, its saved copy, its exports
 * and other tabs see nothing of them.
 */
import { after, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { Browser } from './helpers/browserTabs.mjs';

/** Battery Sizing in project "Plant", through its own page script and the switch on the page. */
async function runPage(stage, storage) {
  const { openBlankPage } = await import('./helpers/blankPage.mjs');
  const page = await openBlankPage({
    html: 'battery.html', scripts: ['src/battery.js', 'src/projectManager.js'], project: 'Plant', storage,
    before: store => { if (!storage) { store.createNewProject('Plant', { cables: [{ tag: 'C-1' }] }); store.saveProject('Plant'); } }
  });
  const store = await import('../dataStore.mjs');
  await page.wait(300);
  let reloads = 0;
  location.reload = () => { reloads += 1; };
  const line = () => page.document.getElementById('workspace-lines')?.textContent || '';
  const press = async (label, root = page.document) => {
    const button = root.querySelectorAll('button').findLast(element => element.textContent.trim() === label);
    if (!button) throw new Error(`no "${label}" in: ${line()}`);
    button.click();
    await page.wait(400);
  };
  const run = async hours => {
    page.type('runtime-hours', hours);
    page.byId('battery-form').requestSubmit();
    await page.wait(300);
  };
  const stored = () => /batterySizing/.test(page.stored());
  const shownHours = () => store.getStudies().batterySizing?.inputs?.runtimeHours ?? store.getStudyProvenance().batterySizing?.inputsSnapshot?.runtimeHours;
  const seen = [];
  const look = () => seen.push({ line: line(), stored: stored(), result: Boolean(store.getStudies().batterySizing), state: store.getProjectSaveState().state });
  look();
  if (stage === 'later') return { seen, hours: shownHours(), field: page.byId('runtime-hours').value, problems: page.problems };
  await press('Quick calculation: off');
  look();
  await run('3');
  look();
  if (stage === 'save') await press('Save to project');
  if (stage === 'drop') {
    await press('Quick calculation: on');
    await press('Do not keep', page.document.querySelectorAll('[role="dialog"]').find(element => /Keep this quick calculation/.test(element.textContent)));
  }
  look();
  if (stage === 'save') {
    await run('5'); // the switch is off again
    look();
  }
  return { seen, reloads, problems: page.problems, storage: page.storage() };
}

const [, self, stage] = process.argv;
if (['save', 'drop', 'later'].includes(stage)) {
  let text = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) text += chunk;
  try {
    fs.writeSync(1, `${JSON.stringify(await runPage(stage, text ? JSON.parse(text) : null))}\n`);
  } catch (error) {
    process.stderr.write(`${error.stack}\n`, () => process.exit(1));
    await new Promise(() => {});
  }
  process.exit(0);
}
const inPage = (name, storage = null) => new Promise((resolve, reject) => {
  const child = execFile(process.execPath, [...process.execArgv, self, name], { timeout: 60_000, maxBuffer: 64 * 1024 * 1024 },
    (error, stdout) => (error ? reject(error) : resolve(JSON.parse(stdout.trim().split('\n').at(-1)))));
  child.stdin.end(storage ? JSON.stringify(storage) : '');
});

let browser;
let tab;
after(() => browser?.close());

/** Start a quick calculation and work out one study, plus an input the page stores. */
const calculate = (inTab, key = 'batterySizing', value = 12) => inTab(async ({ store, load }, input) => {
  (await load('src/quickCalculation.mjs')).startQuickCalculation();
  store.setItem('studySettings', { ...store.getItem('studySettings', {}), [input.key]: { value: input.value } });
  store.saveStudyResult(input.key, { valid: true, value: input.value }, store.captureStudyRunContext(input.key, { inputs: { value: input.value }, options: {} }));
}, { key, value });
const resultsOf = inTab => inTab(({ store }) => Object.fromEntries(Object.entries(store.getStudies()).map(([key, result]) => [key, result.value])));

beforeEach(async () => {
  await browser?.close();
  browser = new Browser();
  tab = await browser.openTab({ hash: '#P' });
  await tab(({ store }) => {
    store.createNewProject('P', { cables: [{ id: 'c', tag: 'C-1', from_tag: 'A', to_tag: 'B' }] });
    store.saveStudyResult('batterySizing', { valid: true, value: 1 }, store.captureStudyRunContext('batterySizing', { inputs: {}, options: {} }));
    store.saveProject('P');
  });
});

describe('a quick calculation', () => {
  it('is read back by the page and written nowhere', async () => {
    const before = [...browser.stored].sort();
    await calculate(tab);
    await tab(({ store }) => { store.setCables([{ id: 'c', tag: 'C-9', from_tag: 'A', to_tag: 'B' }]); store.removeItem('tccSettings'); });
    const page = await tab(({ store }) => ({
      result: store.getStudies().batterySizing.value, freshness: store.getStudyAssessment('batterySizing').freshness,
      settings: store.getItem('studySettings').batterySizing, cables: store.getCables().map(cable => cable.tag),
      exported: JSON.stringify(store.exportProject()).includes('C-9'), state: store.getProjectSaveState().state
    }));
    assert.deepEqual(page, { result: 12, freshness: 'current', settings: { value: 12 }, cables: ['C-9'], exported: false, state: 'saved' });
    assert.deepEqual([...browser.stored].sort(), before);
    // Save Project in the menu saves the project without it.
    await tab(({ store }) => store.saveProject('P'));
    assert.deepEqual(await resultsOf(await browser.openTab({ hash: '#P' })), { batterySizing: 1 });
  });

  it('is gone after a reload', async () => {
    await calculate(tab);
    assert.deepEqual(await resultsOf(await browser.openTab({ hash: '#P' })), { batterySizing: 1 });
  });

  it('holds nothing when the page stores the same values again', async () => {
    assert.equal(await tab(async ({ store, load }) => {
      const quick = await load('src/quickCalculation.mjs');
      quick.startQuickCalculation();
      store.setItem('note', 'x');
      store.removeItem('note');
      store.setItem('units', 'metric'); // a display choice is not part of it
      return quick.hasQuickResults();
    }), false);
  });

  it('is dropped, not mixed in, when a project is opened, imported or closed', async () => {
    await tab(({ store }) => { store.createNewProject('Q'); store.saveProject('Q'); store.openProject('P'); });
    const after = await tab(async ({ store, storage, load }) => {
      const quick = await load('src/quickCalculation.mjs');
      const outcomes = [];
      const project = storage.readSavedProject('Q');
      delete project.__meta;
      for (const replace of [() => store.openProject('Q'), () => store.importProject(project), () => store.closeProject()]) {
        store.openProject('P');
        quick.startQuickCalculation();
        store.setTrays([{ tray_id: 'QUICK' }]);
        const done = replace();
        outcomes.push([done, quick.isQuickCalculationOn(), store.getTrays().length, store.getCables().length]);
        if (storage.getProjectState().name === 'P') store.loadProject('Q');
      }
      return outcomes;
    });
    assert.deepEqual(after, [[true, false, 0, 0], [true, false, 0, 0], [true, false, 0, 0]]);
    assert.equal([...browser.stored.values()].some(value => value.includes('QUICK')), false);
  });
});

describe('Save to project', () => {
  it('writes it, up to date, as one step to undo, and keeps a saved project saved', async () => {
    await calculate(tab);
    const outcome = await tab(({ store, storage }) => {
      const answer = store.saveQuickCalculation();
      const state = [store.getStudies().batterySizing.value, store.getStudyAssessment('batterySizing').freshness, store.getProjectSaveState().state,
        storage.readSavedProject('P').settings.studySettings.batterySizing.value];
      storage.undoProjectChange();
      return { answer, state, undone: [store.getStudies().batterySizing.value, store.getItem('studySettings')] };
    });
    assert.deepEqual(outcome.answer, { saved: true, conflicts: [] });
    assert.deepEqual(outcome.state, [12, 'current', 'saved', 12]);
    assert.deepEqual(outcome.undone, [1, null]);
  });

  it('leaves other unsaved changes unsaved', async () => {
    await tab(({ store }) => store.setTrays([{ tray_id: 'T-1' }]));
    await calculate(tab);
    const state = await tab(({ store, storage }) => {
      store.saveQuickCalculation();
      return [store.getProjectSaveState().state, storage.readSavedProject('P').trays.length, store.getStudies().batterySizing.value];
    });
    assert.deepEqual(state, ['unsaved', 0, 12]);
  });

  it('keeps what another tab did to the same project meanwhile', async () => {
    await calculate(tab);
    await tab(({ store }) => store.setCables([{ id: 'c', tag: 'C-QUICK', from_tag: 'A', to_tag: 'B' }]));
    const other = await browser.openTab({ hash: '#P' });
    await other(({ store }) => {
      store.saveStudyResult('lighting', { valid: true, value: 7 }, store.captureStudyRunContext('lighting', { inputs: {}, options: {} }));
      store.setCables([...store.getCables(), { id: 'd', tag: 'C-OTHER' }]);
    });
    assert.deepEqual(await tab(({ store }) => store.saveQuickCalculation()), { saved: true, conflicts: ['cableSchedule'] });
    assert.deepEqual(await resultsOf(tab), { batterySizing: 12, lighting: 7 });
    assert.deepEqual(await tab(({ store }) => store.getCables().map(cable => cable.tag)), ['C-1', 'C-OTHER'], 'a list changed in both places stays as the other tab left it');
  });

  it('names project data that was changed in it as part of the run', async () => {
    const state = await tab(async ({ store, load }) => {
      const words = (await load('analysis/studyChanges.mjs')).describeStudyChanges;
      const save = value => store.saveStudyResult('windLoad', { valid: true, value }, store.captureStudyRunContext('windLoad', { inputs: {}, options: {} }));
      save(1);
      (await load('src/quickCalculation.mjs')).startQuickCalculation();
      store.updateSiteData({ windSpeedMph: 115 });
      const before = words(store.getStudyAssessment('windLoad')).items;
      save(2);
      const during = store.getStudyAssessment('windLoad').freshness;
      store.saveQuickCalculation();
      return { before, during, after: words(store.getStudyAssessment('windLoad')).text };
    });
    assert.deepEqual(state, { before: ['The wind speed in the site data was blank and is now 115 mph.'], during: 'current', after: 'Up to date.' });
  });

  it('leaves the cases of a study alone, whichever tab changed them', async () => {
    const createCase = async ({ load }, name) => {
      const { caseSetForStudy } = await load('src/studyCases.mjs');
      return (await load('src/studyCaseStore.mjs')).createCase(caseSetForStudy('batterySizing'), { name }).then(() => 'stored', error => error.message);
    };
    const list = async ({ store, load }) => ({
      battery: (await load('src/studyCaseStore.mjs')).getStudyCaseList('batterySizing').map(entry => `${entry.name}:${entry.result?.value ?? '-'}`),
      generator: (await load('src/studyCaseStore.mjs')).getStudyCaseList('generatorSizing').map(entry => entry.name), cases: Boolean(store.getStudyCases().sets)
    });
    await tab(async ({ load }) => {
      const { caseSetForStudy, setShownCase } = await load('src/studyCases.mjs');
      (await load('src/studyCaseStore.mjs')).describeCase(caseSetForStudy('batterySizing'), 'case-1', { name: 'A' });
      setShownCase('batterySizing', 'case-1');
    });
    await calculate(tab);
    // A case made now would be gone when the page opens again, and the result with it.
    assert.match(await tab(createCase, 'B'), /Quick calculation is on/);
    assert.deepEqual((await tab(list)).battery, ['A:12']);

    // Another tab adds cases to another study. They stay when this page writes its own.
    const other = await browser.openTab({ hash: '#P' });
    await tab(async ({ load }) => {
      const { caseSetForStudy } = await load('src/studyCases.mjs');
      const cases = await load('src/studyCaseStore.mjs');
      cases.keepActiveInputs(caseSetForStudy('batterySizing'), { fields: [{ key: '#x', value: '1' }], changedStudies: [], savedAt: '' });
    });
    await other(async ({ load }) => {
      const { caseSetForStudy } = await load('src/studyCases.mjs');
      await (await load('src/studyCaseStore.mjs')).createCase(caseSetForStudy('generatorSizing'), { name: 'GEN-2' });
    });
    assert.equal((await tab(({ store }) => store.saveQuickCalculation())).saved, true);
    assert.deepEqual(await tab(list), { battery: ['A:12'], generator: ['GEN-2', 'Case 1'], cases: true });

    // Another tab shows another case of this study. The result here belongs to case A and must not go into B.
    await calculate(tab, 'batterySizing', 33);
    assert.equal(await other(createCase, 'B'), 'stored');
    const answer = await tab(({ store }) => store.saveQuickCalculation());
    assert.equal(answer.saved, false);
    assert.match(answer.reason, /active case changed/);
    assert.deepEqual((await other(list)).battery, ['B:-', 'A:12']);
  });

  it('writes nothing into a project another tab opened, or a full browser, and keeps it on the page', async () => {
    await calculate(tab);
    const other = await browser.openTab({ hash: '#P' });
    await other(({ store }) => store.createNewProject('Q'));
    assert.equal((await tab(({ store }) => store.saveQuickCalculation())).saved, false);
    assert.deepEqual(await resultsOf(other), {});
    await other(({ store }) => store.openProject('P'));
    await tab(() => { globalThis.localStorage.setItem = () => { throw Object.assign(new Error('full'), { name: 'QuotaExceededError' }); }; });
    const before = [...browser.stored].sort();
    assert.equal((await tab(({ store }) => store.saveQuickCalculation())).saved, false);
    assert.deepEqual([...browser.stored].sort(), before);
    assert.deepEqual(await resultsOf(tab), { batterySizing: 12 });
  });
});

describe('the switch on a study page', () => {
  it('is off to start with, holds the result, and Save to project writes it', async () => {
    const page = await inPage('save');
    assert.deepEqual(page.problems, []);
    assert.deepEqual(page.seen, [
      { line: 'Results on this page go into "Plant".Quick calculation: off', stored: false, result: false, state: 'saved' },
      { line: 'Nothing on this page is written to "Plant".Quick calculation: on', stored: false, result: false, state: 'saved' },
      { line: 'Nothing on this page is written to "Plant". It is lost when you leave this page.Quick calculation: onSave to project', stored: false, result: true, state: 'saved' },
      { line: 'Results on this page go into "Plant".Quick calculation: offSaved to "Plant".', stored: true, result: true, state: 'saved' },
      { line: 'Results on this page go into "Plant".Quick calculation: offSaved to "Plant".', stored: true, result: true, state: 'unsaved' }
    ]);
    const later = await inPage('later', page.storage);
    assert.equal(later.seen[0].result, true);
  });

  it('Do not keep goes back to the project', async () => {
    const page = await inPage('drop');
    assert.deepEqual([page.reloads, page.seen.at(-1).stored, page.seen.at(-1).result], [1, false, false]);
  });
});
