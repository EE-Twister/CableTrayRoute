/**
 * Named cases in a real project: everything that stores, copies or carries a
 * project takes them along, and a change is stored whole or not at all.
 */
import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { Browser } from './helpers/browserTabs.mjs';

class MemoryStorage {
  constructor() { this.values = new Map(); this.limit = Infinity; }
  get length() { return this.values.size; }
  key(index) { return [...this.values.keys()][index] ?? null; }
  getItem(key) { return this.values.has(key) ? this.values.get(key) : null; }
  setItem(key, value) {
    if (String(value).length > this.limit) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' });
    this.values.set(key, String(value));
  }
  removeItem(key) { this.values.delete(key); }
  clear() { this.values.clear(); }
}
globalThis.localStorage = new MemoryStorage();
globalThis.sessionStorage = new MemoryStorage();

const storage = await import('../projectStorage.js');
await storage.initializeProjectStorage();
const store = await import('../dataStore.mjs');
const cases = await import('../src/studyCaseStore.mjs');
const { caseSetForStudy, readCaseSet, setShownCase } = await import('../src/studyCases.mjs');
const { decodeProjectFromUrl, encodeProjectForUrl, readSharedProject } = await import('../src/projectShareLinkCodec.mjs');
const { buildSharedProject } = await import('../src/projectShareLink.js');

const generator = caseSetForStudy('generatorSizing');
const typed = value => ({ fields: [{ key: '#motor-hp|0', value }], changedStudies: [], savedAt: '2026-12-22T00:00:00.000Z' });
const run = (kw, key = 'generatorSizing') => store.saveStudyResult(key, { selectedSizeKw: kw }, store.captureStudyRunContext(key, { inputs: { kw }, options: {} }));
const names = () => cases.getStudyCaseList('generatorSizing').map(entry => `${entry.name}:${entry.result?.selectedSizeKw ?? '-'}${entry.active ? '*' : ''}`);

/** GEN-1 (350 kW, reviewed) and GEN-2 (500 kW), GEN-2 shown. */
async function twoCases() {
  store.createNewProject('Plant');
  setShownCase(generator.id, 'case-1');
  run(350);
  store.setStudyApproval('generatorSizing', { reviewedBy: 'DK' });
  cases.describeCase(generator, 'case-1', { name: 'GEN-1', note: 'One set' });
  const set = await cases.createCase(generator, { name: 'GEN-2', inputs: typed('50') });
  setShownCase(generator.id, set.active);
  run(500);
  return set.active;
}

beforeEach(() => { localStorage.limit = Infinity; });

describe('cases in a project', () => {
  it('leave a project that has none as it was', () => {
    store.createNewProject('Old plant');
    run(200);
    const before = JSON.stringify(store.exportProject());
    assert.deepEqual(names(), ['Case 1:200*']);
    assert.deepEqual(cases.listStudiesWithCases(), []);
    assert.equal(cases.getAssessedStudyCases('generatorSizing')[0].assessment.eligible, true);
    assert.equal(JSON.stringify(store.exportProject()), before, 'reading the cases writes nothing');
    assert.equal(/studyCases/.test(before), false);
  });

  it('keep each result, its provenance and its review with its own case', async () => {
    await twoCases();
    assert.deepEqual(names(), ['GEN-2:500*', 'GEN-1:350']);
    assert.equal(store.getStudyApprovals().generatorSizing, undefined, 'GEN-1\'s review is not shown as GEN-2\'s');
    assert.deepEqual(store.getStudies(), { generatorSizing: { selectedSizeKw: 500 } });
    await cases.activateCase(generator, 'case-1', typed('75'));
    setShownCase(generator.id, 'case-1');
    assert.deepEqual(names(), ['GEN-1:350*', 'GEN-2:500']);
    assert.equal(store.getStudyApprovals().generatorSizing.reviewedBy, 'DK');
    assert.equal(store.getStudyAssessment('generatorSizing').eligible, true, 'a result that comes back is still current');
    assert.equal(readCaseSet(store.getStudyCases(), generator.id).cases[1].inputs.fields[0].value, '75');
    assert.deepEqual(cases.listStudiesWithCases(), ['generatorSizing']);
  });

  it('say for each case whether it still matches the project', async () => {
    await twoCases();
    assert.deepEqual(cases.getAssessedStudyCases('generatorSizing').map(entry => entry.assessment.freshness), ['current', 'current']);
    store.setLoads([{ id: 'L1', tag: 'P-1', kw: 10 }]);
    assert.deepEqual(cases.getAssessedStudyCases('generatorSizing').map(entry => entry.assessment.freshness), ['stale', 'stale']);
    run(510);
    assert.deepEqual(cases.getAssessedStudyCases('generatorSizing').map(entry => entry.assessment.freshness), ['current', 'stale']);
  });

  it('put a study that used the shown case out of date when another is shown, and back', async () => {
    store.createNewProject('Plant');
    setShownCase('motorStart', 'case-1');
    setShownCase('generatorSizing', 'case-1');
    run(1, 'motorStart');
    run(350);
    assert.equal(store.getStudyAssessment('generatorSizing').freshness, 'current');
    const motor = caseSetForStudy('motorStart');
    const set = await cases.createCase(motor, { name: 'On generator' });
    setShownCase('motorStart', set.active);
    run(2, 'motorStart');
    assert.equal(store.getStudyAssessment('generatorSizing').freshness, 'stale');
    await cases.activateCase(motor, 'case-1');
    setShownCase('motorStart', 'case-1');
    assert.equal(store.getStudyAssessment('generatorSizing').freshness, 'current');
  });

  it('go through undo and redo as one step', async () => {
    await twoCases();
    const shown = JSON.stringify([store.getStudyCases(), store.getStudies(), store.getStudyProvenance(), store.getStudyApprovals()]);
    await cases.activateCase(generator, 'case-1', typed('75'));
    const switched = JSON.stringify([store.getStudyCases(), store.getStudies(), store.getStudyProvenance(), store.getStudyApprovals()]);
    storage.undoProjectChange();
    assert.equal(JSON.stringify([store.getStudyCases(), store.getStudies(), store.getStudyProvenance(), store.getStudyApprovals()]), shown);
    storage.redoProjectChange();
    assert.equal(JSON.stringify([store.getStudyCases(), store.getStudies(), store.getStudyProvenance(), store.getStudyApprovals()]), switched);
    // Deleting too.
    setShownCase(generator.id, 'case-1');
    await cases.removeCase(generator, 'case-1');
    assert.deepEqual(names(), ['GEN-2:500*']);
    storage.undoProjectChange();
    assert.deepEqual(names(), ['GEN-1:350*', 'GEN-2:500']);
  });
});

describe('cases travel with the project', () => {
  const contents = () => JSON.stringify([store.getStudyCases(), store.getStudies(), store.getStudyProvenance(), store.getStudyApprovals()]);

  it('through a project file, a share link and saving', async () => {
    await twoCases();
    const before = contents();
    const file = JSON.parse(JSON.stringify(store.exportProject()));
    const link = await encodeProjectForUrl(buildSharedProject());
    assert.equal(store.saveProject('Plant'), true);
    assert.equal(store.getProjectSaveState('Plant').state, 'saved');

    store.createNewProject('Another');
    assert.deepEqual(names(), ['Case 1:-*'], 'nothing of the first project shows in another');
    assert.equal(JSON.stringify(localStorage.values.get('base:studyCases') ?? null), 'null');

    assert.equal(store.importProject(file), true);
    assert.equal(contents(), before);
    store.createNewProject('Third');
    assert.equal(store.importProject(readSharedProject(await decodeProjectFromUrl(link), storage.migrateProject).snapshot), true, store.getLastProjectImportError());
    assert.deepEqual(names(), ['GEN-2:500*', 'GEN-1:350']);

    assert.equal(store.loadProject('Plant'), true);
    assert.equal(contents(), before);
    assert.equal(cases.getAssessedStudyCases('generatorSizing').every(entry => entry.assessment.eligible), true);
  });

  it('through a colleague\'s save, and are gone with the project', async () => {
    await twoCases();
    const theirs = JSON.parse(JSON.stringify(store.exportProject()));
    await cases.removeCase(generator, readCaseSet(store.getStudyCases(), generator.id).active);
    assert.deepEqual(names(), ['GEN-1:350*']);
    store.applyRemoteSnapshot(theirs, 'Plant');
    assert.deepEqual(names(), ['GEN-2:500*', 'GEN-1:350']);
    store.saveProject('Plant');
    assert.equal(store.deleteLocalProject('Plant'), true);
    assert.equal([...localStorage.values.values()].some(text => /GEN-1/.test(text)), false);
  });

  it('into a copy of a scenario, and stay apart there', async () => {
    await twoCases();
    store.cloneScenario('winter', 'base');
    store.switchScenario('winter');
    assert.deepEqual(names(), ['GEN-2:500*', 'GEN-1:350']);
    await cases.removeCase(generator, 'case-1');
    assert.deepEqual(names(), ['GEN-2:500*']);
    store.switchScenario('base');
    assert.deepEqual(names(), ['GEN-2:500*', 'GEN-1:350']);
    const file = JSON.parse(JSON.stringify(store.exportProject()));
    assert.equal(store.importProject(file), true);
    store.switchScenario('winter');
    assert.deepEqual(names(), ['GEN-2:500*']);
    store.switchScenario('base');
  });

  it('and a damaged record in a file opens as one case, with the result', async () => {
    await twoCases();
    for (const damaged of ['x', [], { sets: 'x' }, { sets: { generatorSizing: { active: 'gone', cases: 'x' } } }]) {
      const file = JSON.parse(JSON.stringify(store.exportProject()));
      file.settings.studyCases = damaged;
      delete file.scenarioData;
      assert.equal(store.importProject(file), true, JSON.stringify(damaged));
      assert.deepEqual(names(), ['Case 1:500*']);
    }
  });
});

describe('a change is whole or nothing', () => {
  it('when the browser has no room for it', async () => {
    await twoCases();
    const before = [store.getStudyCases(), store.getStudies(), store.getStudyApprovals()].map(value => JSON.stringify(value));
    localStorage.limit = 10;
    await assert.rejects(cases.createCase(generator, { name: 'GEN-3', copy: true, inputs: typed('5') }), /could not store the change, so nothing was changed/);
    localStorage.limit = Infinity;
    assert.deepEqual([store.getStudyCases(), store.getStudies(), store.getStudyApprovals()].map(value => JSON.stringify(value)), before);
  });

  it('when the name is taken', async () => {
    await twoCases();
    await assert.rejects(cases.createCase(generator, { name: 'gen-1' }), /already has a case named/);
    assert.deepEqual(names(), ['GEN-2:500*', 'GEN-1:350']);
  });

  it('and a page that shows another case can\'t save its result into the active one', async () => {
    await twoCases();
    setShownCase(generator.id, 'case-1'); // this page still shows GEN-1
    assert.throws(() => run(999), /active case changed/);
    assert.deepEqual(names(), ['GEN-2:500*', 'GEN-1:350']);
  });

  it('while a run from a page without cases, such as the One-Line, goes to the active case', async () => {
    const id = await twoCases();
    cases.keepActiveInputs(generator, typed('12'));
    assert.equal(readCaseSet(store.getStudyCases(), generator.id).cases.find(entry => entry.id === id).inputs.fields[0].value, '12');
    run(600);
    assert.deepEqual(names(), ['GEN-2:600*', 'GEN-1:350']);
    assert.equal(readCaseSet(store.getStudyCases(), generator.id).cases.find(entry => entry.id === id).inputs, undefined, 'fields typed for another result are not put over this one');
  });
});

describe('two tabs', () => {
  it('see each other\'s cases, and a tab on another project changes nothing', async () => {
    const browser = new Browser();
    try {
      const first = await browser.openTab();
      await first(({ store: data }) => {
        data.createNewProject('Plant');
        data.setStudies({ generatorSizing: { selectedSizeKw: 350 } });
      });
      const second = await browser.openTab({ hash: '#Plant' });
      await second(({ store: data }) => { data.openProject('Plant'); });
      await first(async ({ load }) => {
        const { caseSetForStudy: find } = await load('src/studyCases.mjs');
        const { createCase } = await load('src/studyCaseStore.mjs');
        await createCase(find('generatorSizing'), { name: 'GEN-2' });
      });
      const list = async ({ load }) => (await load('src/studyCaseStore.mjs')).getStudyCaseList('generatorSizing').map(entry => `${entry.name}${entry.active ? '*' : ''}`);
      assert.deepEqual(await second(list), ['GEN-2*', 'Case 1']);
      await second(({ store: data }) => { data.createNewProject('Other'); });
      const refused = await first(async ({ load }) => {
        const { caseSetForStudy: find } = await load('src/studyCases.mjs');
        const { createCase } = await load('src/studyCaseStore.mjs');
        return createCase(find('generatorSizing'), { name: 'GEN-3' }).then(() => 'stored', error => error.message);
      });
      assert.match(refused, /Another tab opened a different project/);
      assert.deepEqual(await second(list), ['Case 1*']);
    } finally {
      await browser.close();
    }
  });
});
