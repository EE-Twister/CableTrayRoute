/**
 * With no project open a page worked out its answer, failed to store it and
 * showed Create New Project instead. The result now stays in the page's memory,
 * reads back as if saved, and is stored only when the user picks a project.
 */
import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import './helpers/builtVendorModule.mjs';

class MemoryStorage {
  constructor() { this.values = new Map(); }
  get length() { return this.values.size; }
  key(index) { return [...this.values.keys()][index] ?? null; }
  getItem(key) { return this.values.has(key) ? this.values.get(key) : null; }
  setItem(key, value) { this.values.set(key, String(value)); }
  removeItem(key) { this.values.delete(key); }
  clear() { this.values.clear(); }
}
const browserStorage = new MemoryStorage();
const tabStorage = new MemoryStorage();
globalThis.localStorage = browserStorage;
globalThis.sessionStorage = tabStorage;

// An ordinary browser page, so the store takes the real no-project path.
const events = [];
let reloads = 0;
globalThis.location = { href: 'https://app.test/sagtension.html', pathname: '/sagtension.html', search: '', hash: '', reload() { reloads += 1; } };
globalThis.window = {
  currentProjectId: 'default', location, navigator: { userAgent: 'Chrome' }, addEventListener() {}, dispatchEvent() { return true; }
};
globalThis.document = {
  readyState: 'loading', addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], getElementById: () => null,
  dispatchEvent(event) { events.push(event); return true; }
};

const storage = await import('../projectStorage.js');
await storage.initializeProjectStorage();
const store = await import('../dataStore.mjs');
const { discardUnsavedStudies, listUnsavedStudyKeys } = await import('../src/unsavedStudies.mjs');
const { CARRY_MAX_AGE_MS, readPageInputs, stashPageInputs, takePageInputs, writePageInputs } = await import('../src/pageInputCarryOver.mjs');
const { saveUnsavedStudies } = await import('../src/projectManager.js');
const { describeStudyChanges } = await import('../analysis/studyChanges.mjs');
// Without a document the dialogs answer "cancel" at once; these tests answer them directly.
const page = globalThis.document;

const KEY = 'sagTension';
const inputs = { spans: '500, 600' };
const run = (result = { rulingSpan: 552.2, converged: true }, studyKey = KEY) => store
  .saveStudyResult(studyKey, result, store.captureStudyRunContext(studyKey, { inputs, options: {} }));
const typed = { page: 'sagtension.html', fields: [{ key: '#spans|0', value: '500, 600' }] };
const choose = (name, isNew) => ({ chooseProject: async () => ({ name, isNew }) });
const namesOf = type => events.filter(event => event.type === type);
/** What a reload in the tab does: the project's name comes back from storage. */
const closeProject = () => {
  storage.clearWorkingCopy();
  window.currentProjectId = 'default';
};

beforeEach(() => {
  closeProject();
  storage.listSavedProjects().forEach(name => storage.removeSavedProject(name));
  discardUnsavedStudies();
  tabStorage.clear();
  store.switchScenario('base');
  events.length = 0;
  reloads = 0;
  globalThis.document = page;
});

describe('a study run with no project open', () => {
  it('keeps the result for the page and asks for no project', () => {
    assert.equal(store.hasNamedProjectContext(), false);
    const heard = [];
    const listener = studies => heard.push(studies);
    store.on('studyResults', listener);
    const record = run();
    store.off('studyResults', listener);
    assert.equal(record.studyKey, KEY);
    assert.equal(store.getStudies()[KEY].rulingSpan, 552.2);
    assert.equal(store.getStudyProvenance()[KEY].resultHash, record.resultHash);
    assert.equal(store.getStudyAssessment(KEY).freshness, 'current');
    assert.equal(store.getStudyAssessment(KEY).eligible, true, 'the page can export it');
    assert.equal(heard.length, 1);
    assert.equal(namesOf('ctr:project-required').length, 0);
    assert.deepEqual(namesOf('ctr:study-unsaved').at(-1).detail.studyKeys, [KEY]);
  });

  it('writes nothing to storage, exports or saved projects', () => {
    const before = JSON.stringify([...browserStorage.values, ...tabStorage.values]);
    run();
    store.setStudies({ ...store.getStudies(), lighting: { averageLux: 12 } });
    assert.equal(JSON.stringify([...browserStorage.values, ...tabStorage.values]), before);
    assert.equal(JSON.stringify(store.exportProject()).includes('552.2'), false);
    assert.equal(JSON.stringify(store.getScenarioSnapshot('base').studies).includes('552.2'), false);
    assert.deepEqual(storage.listSavedProjects(), []);
  });

  it('does not offer to save a run that was refused for want of input', () => {
    run({ valid: false, errors: ['Enter a span.'] });
    assert.deepEqual(store.getStudies()[KEY].errors, ['Enter a span.'], 'the page can still read it');
    assert.deepEqual(namesOf('ctr:study-unsaved').at(-1).detail.studyKeys, []);
  });

  it('hands the page copies, as storage does', () => {
    run();
    store.getStudies()[KEY].rulingSpan = 1;
    assert.equal(store.getStudies()[KEY].rulingSpan, 552.2);
    assert.equal(store.getStudyAssessment(KEY).freshness, 'current');
  });

  it('lets the page take a result away again', () => {
    run();
    store.setStudies({});
    assert.deepEqual(store.getStudies(), {});
    assert.deepEqual(listUnsavedStudyKeys(), []);
  });

  it('never shows up in a project opened later', () => {
    run();
    assert.equal(store.createNewProject('Plant'), true);
    assert.deepEqual(store.getStudies(), {});
    assert.deepEqual(store.getStudyProvenance(), {});
    assert.equal(store.saveProject('Plant'), true);
    assert.equal(JSON.stringify(storage.readSavedProject('Plant')).includes('552.2'), false);
    closeProject();
    assert.deepEqual(store.getStudies(), {}, 'nor on the page once that project is closed');
    assert.deepEqual(namesOf('ctr:study-unsaved').at(-1).detail.studyKeys, []);
  });

  it('is kept in the browser beside schedules typed with no project open', () => {
    store.setTrays([{ tray_id: 'T-1' }]);
    run();
    assert.equal(storage.readScenarioValue('studyResults', {})[KEY].rulingSpan, 552.2);
    discardUnsavedStudies(); // as leaving the page does
    assert.equal(store.getStudies()[KEY].rulingSpan, 552.2);
    assert.equal(store.getStudyAssessment(KEY).freshness, 'current');
    store.setTrays([{ tray_id: 'T-1' }, { tray_id: 'T-2' }]);
    assert.equal(store.getStudyAssessment(KEY).freshness, 'current', 'it does not read trays');
  });

  it('saves into the open project as before', () => {
    assert.equal(store.createNewProject('Plant'), true);
    events.length = 0;
    run();
    assert.equal(storage.readScenarioValue('studyResults', {})[KEY].rulingSpan, 552.2);
    assert.equal(namesOf('ctr:study-unsaved').length, 0);
  });
});

describe('Save to a project', () => {
  it('stores the result in a new project, where it reads current, and carries the inputs over the reload', async () => {
    run();
    assert.equal(await saveUnsavedStudies(typed, choose('Line 7', true)), true);
    assert.equal(reloads, 1);
    assert.equal(location.hash, 'Line%207');
    assert.equal(window.currentProjectId, 'Line 7');
    assert.equal(store.getStudies()[KEY].rulingSpan, 552.2);
    assert.equal(store.getStudyAssessment(KEY).freshness, 'current');
    assert.equal(storage.readSavedProject('Line 7').settings.studyResults[KEY].rulingSpan, 552.2);
    assert.equal(store.getProjectSaveState().state, 'saved');
    assert.deepEqual(listUnsavedStudyKeys(), []);
    const carried = takePageInputs({ page: 'sagtension.html', project: 'Line 7' });
    assert.deepEqual(carried.fields, typed.fields);
    assert.deepEqual(carried.studyKeys, [KEY]);
    assert.equal(takePageInputs({ page: 'sagtension.html', project: 'Line 7' }), null, 'used once');
  });

  it('reads out of date in a project whose data differs, when the study reads that data', async () => {
    assert.equal(store.createNewProject('Plant', { cables: [{ tag: 'C-1', from_tag: 'A', to_tag: 'B' }] }), true);
    closeProject();
    run();
    run({ results: [{ tag: 'C-9', dropPct: 1 }], status: 'pass' }, 'voltageDropStudy');
    assert.equal(await saveUnsavedStudies(typed, choose('Plant', false)), true);
    assert.deepEqual(store.getCables().map(cable => cable.tag), ['C-1']);
    assert.equal(store.getStudyAssessment(KEY).freshness, 'current', 'sag and tension runs on what is typed on its page');
    const assessment = store.getStudyAssessment('voltageDropStudy');
    assert.equal(assessment.freshness, 'stale');
    assert.deepEqual(assessment.reasons, ['project_inputs_changed']);
    assert.deepEqual(describeStudyChanges(assessment).items, ['C-1 was added to the Cable Schedule.']);
  });

  it('asks before replacing a saved result, names it, and changes nothing on Cancel', async () => {
    assert.equal(store.createNewProject('Plant'), true);
    run({ rulingSpan: 400 });
    store.setStudies({ ...store.getStudies(), lighting: { averageLux: 12 } });
    assert.equal(store.saveProject('Plant'), true);
    closeProject();
    run();
    const before = JSON.stringify(storage.readSavedProject('Plant'));
    const asked = [];
    const answer = reply => ({ ...choose('Plant', false), confirmReplace: async (...question) => { asked.push(question); return reply; } });
    assert.equal(await saveUnsavedStudies(typed, answer(false)), false);
    assert.deepEqual(asked, [['Plant', ['Conductor Sag-Tension']]]);
    assert.equal(JSON.stringify(storage.readSavedProject('Plant')), before);
    assert.equal(store.hasNamedProjectContext(), false);
    assert.equal(store.getStudies()[KEY].rulingSpan, 552.2, 'the result is still on the page');
    assert.equal(tabStorage.length, 0);
    assert.equal(reloads, 0);

    assert.equal(await saveUnsavedStudies(typed, answer(true)), true);
    assert.equal(asked.length, 2, 'asked once per save');
    assert.equal(store.getStudies()[KEY].rulingSpan, 552.2);
    assert.equal(store.getStudies().lighting.averageLux, 12, 'other results are kept');
  });

  it('puts the page back when a result found only after opening is not to be replaced', async () => {
    // As when the account's copy holds a result this browser's copy does not.
    assert.equal(store.createNewProject('Plant'), true);
    run({ rulingSpan: 400 });
    assert.equal(store.saveProject('Plant'), true);
    closeProject();
    run();
    let asked = 0;
    // The first question is about the saved copy; make it find nothing there.
    const saved = storage.readSavedProject('Plant');
    const options = {
      chooseProject: async () => {
        storage.writeSavedProject('Plant', { ...saved, settings: {} }, { replace: true });
        return { name: 'Plant', isNew: false };
      },
      confirmReplace: async (_name, names) => {
        asked += 1;
        if (asked === 1) {
          assert.deepEqual(names, []);
          storage.writeSavedProject('Plant', saved, { replace: true });
          return true;
        }
        assert.deepEqual(names, ['Conductor Sag-Tension']);
        return false;
      }
    };
    assert.equal(await saveUnsavedStudies(typed, options), false);
    assert.equal(asked, 2);
    assert.equal(store.hasNamedProjectContext(), false);
    assert.equal(store.getStudies()[KEY].rulingSpan, 552.2);
    assert.deepEqual(namesOf('ctr:study-unsaved').at(-1).detail.studyKeys, [KEY], 'the line comes back');
    assert.equal(reloads, 0);
    assert.equal(tabStorage.length, 0);
  });

  it('takes the rows typed with no project open into a new project, and leaves them out of one that exists', async () => {
    assert.equal(store.createNewProject('Plant'), true);
    closeProject();
    store.setTrays([{ tray_id: 'T-1' }]);
    run();
    let offered = '';
    const pick = (name, isNew) => ({ chooseProject: async (_existing, typedRows) => { offered = typedRows; return { name, isNew }; } });
    assert.equal(await saveUnsavedStudies(typed, pick('Plant', false)), true);
    assert.equal(offered, '1 tray and 1 study result');
    assert.deepEqual([store.getTrays(), store.getStudies()[KEY].rulingSpan], [[], 552.2]);
    assert.equal(store.closeProject(), true);
    assert.deepEqual(store.getTrays().map(tray => tray.tray_id), ['T-1'], 'they are back');

    run();
    assert.equal(await saveUnsavedStudies(typed, pick('Line 7', true)), true);
    assert.deepEqual([store.getTrays().map(tray => tray.tray_id), store.getStudyAssessment(KEY).freshness], [['T-1'], 'current']);
    assert.equal(store.closeProject(), true);
    assert.deepEqual([store.getTrays(), store.scratch.list()], [[], []]);
  });

  it('keeps the result on the page when the choice is cancelled or the project cannot be opened', async () => {
    run();
    assert.equal(await saveUnsavedStudies(typed, { chooseProject: async () => null }), false);
    delete globalThis.document; // its alert has no page to open on
    assert.equal(await saveUnsavedStudies(typed, choose('Missing', false)), false);
    globalThis.document = page;
    assert.equal(store.hasNamedProjectContext(), false);
    assert.equal(store.getStudies()[KEY].rulingSpan, 552.2);
    assert.equal(tabStorage.length, 0);
    assert.equal(reloads, 0);
  });
});

describe('typed inputs carried over the reload', () => {
  const where = { page: 'battery.html', project: 'Plant' };
  const carried = { ...where, fields: [], studyKeys: ['batterySizing'] };

  it('are dropped when old, or for another page or project', () => {
    stashPageInputs(carried, 1000);
    assert.equal(takePageInputs(where, 1000 + CARRY_MAX_AGE_MS + 1), null);
    assert.equal(tabStorage.length, 0, 'and not kept for later');
    stashPageInputs(carried, 1000);
    assert.equal(takePageInputs({ ...where, project: 'Other' }, 2000), null);
    stashPageInputs(carried, 1000);
    assert.equal(takePageInputs({ ...where, page: 'lighting.html' }, 2000), null);
    stashPageInputs(carried, 1000);
    assert.deepEqual(takePageInputs(where, 2000).studyKeys, ['batterySizing']);
  });

  const field = (tagName, properties) => ({
    tagName, id: '', name: '', className: '', type: 'text', value: '', checked: false, heard: [], closest: () => null,
    dispatchEvent(event) { this.heard.push(event.type); this.onevent?.(event); }, ...properties
  });
  const form = (fields, buttons = []) => ({ querySelector: () => null, querySelectorAll: selector => (selector.startsWith('input') ? fields : buttons) });

  it('tell the page about each value that differs, and win over what the page then fills in', () => {
    const build = () => {
      const voltage = field('INPUT', { id: 'voltage', value: '125' });
      const cells = field('INPUT', { id: 'cells', value: '60', onevent() { voltage.value = String(Number(cells.value) * 2); } });
      const arc = field('INPUT', { id: 'arc', type: 'checkbox' });
      const rows = ['F1', 'F2'].map(value => field('INPUT', { className: 'dev-tag', value }));
      const secret = field('INPUT', { id: 'secret', type: 'password', value: 'x' });
      return { voltage, cells, arc, rows, secret, root: form([voltage, cells, arc, ...rows, secret]) };
    };
    const left = build();
    left.voltage.value = '130';
    left.cells.value = '58';
    left.arc.checked = true;
    left.rows[1].value = 'CB-9';
    const saved = readPageInputs(left.root);
    assert.equal(saved.some(entry => entry.value === 'x'), false);

    const back = build();
    globalThis.Event ??= class { constructor(type) { this.type = type; } };
    writePageInputs(back.root, saved);
    assert.equal(back.voltage.value, '130', 'not 116, which the page works out from 58 cells');
    assert.equal(back.cells.value, '58');
    assert.equal(back.arc.checked, true);
    assert.deepEqual(back.rows.map(row => row.value), ['F1', 'CB-9']);
    assert.deepEqual(back.rows[0].heard, [], 'an unchanged value is left alone');
    assert.deepEqual(back.arc.heard, ['input', 'change']);
  });

  it('press the units the numbers were typed in before filling them', () => {
    const build = unit => {
      const width = field('INPUT', { id: 'width', value: '20' });
      const button = name => ({
        dataset: { carriedChoice: name },
        getAttribute: () => String(unit.now === name),
        click() { unit.now = name; width.value = String(Number(width.value) * 3.28); }
      });
      return { width, root: form([width], [button('metric'), button('imperial')]) };
    };
    const leftUnit = { now: 'imperial' };
    const left = build(leftUnit);
    left.width.value = '65';
    const saved = readPageInputs(left.root);
    const unit = { now: 'metric' };
    const back = build(unit);
    writePageInputs(back.root, saved);
    assert.equal(unit.now, 'imperial');
    assert.equal(back.width.value, '65');
  });

  it('leave rows alone when the project has more or fewer of them', () => {
    const saved = readPageInputs(form([field('INPUT', { className: 'tag', value: 'TYPED' }), field('INPUT', { id: 'span', value: '7' })]));
    const rows = ['A', 'B'].map(value => field('INPUT', { className: 'tag', value }));
    const span = field('INPUT', { id: 'span', value: '5' });
    writePageInputs(form([...rows, span]), saved);
    assert.deepEqual(rows.map(row => row.value), ['A', 'B']);
    assert.equal(span.value, '7');
  });

  it('skip a choice the project no longer offers', () => {
    const select = field('SELECT', { id: 'scope', type: 'select-one', value: 'a', options: [{ value: 'a' }] });
    writePageInputs(form([select]), [{ key: '#scope|0', value: 'gone' }]);
    assert.equal(select.value, 'a');
  });
});
