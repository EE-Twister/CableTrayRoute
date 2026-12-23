/** Named cases of a study: the plain-object rules of src/studyCases.mjs. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CASE_SETS, FIRST_CASE, addCase, caseNameProblem, caseSetForPage, caseSetForStudy, casesAfterRun, deleteCase, editCase, hasNamedCases,
  listStudyCases, migrateStudyCases, readCaseSet, suggestCaseName, switchCase, writeCaseSet
} from '../src/studyCases.mjs';
import { STUDY_ROUTE_METADATA } from '../src/components/studyLifecycleMetadata.js';
import { STUDIES_WITH_KEY_RESULTS } from '../analysis/studyKeyResults.mjs';

const generator = caseSetForStudy('generatorSizing');
const live = () => ({
  studies: { generatorSizing: { selectedSizeKw: 350 }, loadFlow: { buses: [1] } },
  provenance: { generatorSizing: { resultHash: 'a' }, loadFlow: { resultHash: 'lf' } },
  approvals: { generatorSizing: { reviewedBy: 'DK' } },
  settings: {}
});
const inputs = value => ({ fields: [{ key: '#motor-hp|0', value }], changedStudies: [], savedAt: '2026-12-22T00:00:00Z' });

describe('the pages with cases', () => {
  it('are every page that saves a study result, except the TCC page', () => {
    const saving = STUDY_ROUTE_METADATA.filter(route => route.resultKeys.length && route.href !== 'tcc.html').map(route => route.href);
    assert.deepEqual(CASE_SETS.map(set => set.href).sort(), [...saving, 'conduitbend.html'].sort());
    assert.ok(CASE_SETS.length >= 35);
    assert.equal(caseSetForPage('GeneratorSizing.html'), generator);
    assert.equal(caseSetForPage('/app/generatorsizing.html').id, 'generatorSizing');
    assert.equal(caseSetForPage('cableschedule.html'), null);
  });
  it('switch the studies of one page together', () => {
    assert.equal(caseSetForStudy('harmonicNetwork').id, 'harmonics');
    assert.deepEqual([...caseSetForStudy('cableThermalDetailed').studyKeys], ['iec60287', 'cableThermalDetailed']);
  });
  it('can name a main result for each study', () => {
    const without = CASE_SETS.flatMap(set => set.studyKeys).filter(key => !STUDIES_WITH_KEY_RESULTS.includes(key));
    assert.deepEqual(without, []);
  });
});

describe('a study with one case', () => {
  it('reads as Case 1 and stores nothing', () => {
    for (const store of [undefined, null, {}, 'damaged', { sets: null }, { sets: { generatorSizing: 'x' } }, { sets: { generatorSizing: { cases: [null, 7, {}] } } }]) {
      assert.deepEqual(readCaseSet(store, 'generatorSizing'), { active: 'case-1', cases: [{ ...FIRST_CASE }] });
    }
    assert.deepEqual(writeCaseSet({}, 'generatorSizing', readCaseSet({}, 'generatorSizing')).sets, {});
    assert.equal(hasNamedCases({}, 'generatorSizing'), false);
  });
  it('lists its result as the active case', () => {
    const [only, ...others] = listStudyCases({}, 'generatorSizing', live());
    assert.deepEqual([others.length, only.name, only.active, only.result.selectedSizeKw, only.approval.reviewedBy], [0, 'Case 1', true, 350, 'DK']);
  });
});

describe('adding, switching and deleting', () => {
  it('parks the shown case with its result, review and inputs, and leaves other studies alone', () => {
    const start = readCaseSet({}, generator.id);
    const added = addCase(start, live(), generator, { name: ' GEN-2 ', note: 'Two sets', inputs: inputs('50'), id: 'g2' });
    assert.deepEqual(added.live.studies, { loadFlow: { buses: [1] } });
    assert.deepEqual(added.live.provenance, { loadFlow: { resultHash: 'lf' } });
    assert.deepEqual(added.live.approvals, {});
    assert.deepEqual(added.set.cases.map(entry => entry.name), ['Case 1', 'GEN-2']);
    assert.equal(added.set.cases[0].held.studies.generatorSizing.selectedSizeKw, 350);
    assert.equal(added.set.cases[1].inputs, undefined, 'a blank case starts with the page\'s own values');

    const ran = { ...added.live, studies: { ...added.live.studies, generatorSizing: { selectedSizeKw: 500 } } };
    const back = switchCase(added.set, ran, generator, 'case-1', inputs('75'));
    assert.deepEqual(back.live.studies.generatorSizing, { selectedSizeKw: 350 });
    assert.deepEqual(back.live.provenance.generatorSizing, { resultHash: 'a' });
    assert.deepEqual(back.live.approvals.generatorSizing, { reviewedBy: 'DK' });
    const [first, second] = back.set.cases;
    assert.equal(first.held, undefined);
    assert.equal(first.inputs.fields[0].value, '50', 'the fields wait for the page');
    assert.deepEqual([second.held.studies.generatorSizing.selectedSizeKw, second.inputs.fields[0].value], [500, '75']);

    // The review moves with the case it was made for, never onto another.
    assert.equal(listStudyCases(writeCaseSet({}, generator.id, back.set), 'generatorSizing', back.live).find(entry => entry.name === 'GEN-2').approval, null);
  });
  it('copies inputs and result but not the review, beside the case it copies', () => {
    const two = addCase(readCaseSet({}, generator.id), live(), generator, { name: 'Last', id: 'last' });
    const first = switchCase(two.set, two.live, generator, 'case-1');
    const copied = addCase(first.set, first.live, generator, { name: 'Case 1 copy', copy: true, inputs: inputs('5'), id: 'copy' });
    assert.deepEqual(copied.set.cases.map(entry => entry.name), ['Case 1', 'Case 1 copy', 'Last']);
    assert.deepEqual(copied.live.studies.generatorSizing, { selectedSizeKw: 350 });
    assert.deepEqual(copied.live.approvals, {});
    assert.equal(copied.set.cases[1].inputs.fields[0].value, '5');
  });
  it('shows the neighbour of a deleted case, and keeps the last one', () => {
    const two = addCase(readCaseSet({}, generator.id), live(), generator, { name: 'GEN-2', id: 'g2' });
    const one = deleteCase(two.set, two.live, generator, 'g2');
    assert.equal(one.set.active, 'case-1');
    assert.deepEqual(one.live.studies.generatorSizing, { selectedSizeKw: 350 });
    assert.throws(() => deleteCase(one.set, one.live, generator, 'case-1'), /at least one case/);
    const kept = deleteCase(two.set, two.live, generator, 'case-1');
    assert.equal(kept.set.active, 'g2');
    assert.equal(kept.live.studies.generatorSizing, undefined, 'an inactive case is deleted without touching the shown one');
    assert.throws(() => switchCase(kept.set, kept.live, generator, 'case-1'), /no longer in the project/);
  });
  it('moves the page\'s own settings with the case', () => {
    const cathodic = caseSetForStudy('cathodicProtection');
    const state = { studies: {}, provenance: {}, approvals: {}, settings: { cathodicProtectionDraft: { a: 1 } } };
    const added = addCase(readCaseSet({}, cathodic.id), state, cathodic, { name: 'B', id: 'b' });
    assert.deepEqual(added.live.settings, {});
    assert.deepEqual(switchCase(added.set, added.live, cathodic, 'case-1').live.settings, { cathodicProtectionDraft: { a: 1 } });
  });
});

describe('names', () => {
  const set = { active: 'a', cases: [{ id: 'a', name: 'GEN-1', note: '' }, { id: 'b', name: 'Case 3', note: '' }] };
  it('are asked for, short, and used once', () => {
    assert.match(caseNameProblem(set, '  '), /Enter a name/);
    assert.match(caseNameProblem(set, 'gen-1'), /already has a case named/);
    assert.equal(caseNameProblem(set, 'gen-1', 'a'), '');
    assert.match(caseNameProblem(set, 'x'.repeat(61)), /60 characters/);
    assert.throws(() => addCase(set, live(), generator, { name: 'Gen-1' }), /already has/);
    assert.throws(() => editCase(set, 'b', { name: 'GEN-1', note: '' }), /already has/);
  });
  it('are suggested free of clashes', () => {
    assert.equal(suggestCaseName(set), 'Case 4');
    assert.equal(suggestCaseName(set, 'GEN-1'), 'GEN-1 copy');
    assert.equal(suggestCaseName({ ...set, cases: [...set.cases, { id: 'c', name: 'GEN-1 COPY', note: '' }] }, 'GEN-1'), 'GEN-1 copy 2');
  });
});

describe('the stored record', () => {
  it('keeps what this version does not know', () => {
    const store = { version: 9, more: 1, sets: { other: { cases: 'unreadable' }, generatorSizing: { active: 'a', cases: [{ id: 'a', name: 'A', later: true }], extra: 2 } } };
    const written = writeCaseSet(store, generator.id, editCase(readCaseSet(store, generator.id), 'a', { name: 'B', note: 'n' }));
    assert.deepEqual(written, { version: 9, more: 1, sets: { other: { cases: 'unreadable' }, generatorSizing: { active: 'a', extra: 2, cases: [{ id: 'a', name: 'B', note: 'n', later: true }] } } });
    assert.equal(migrateStudyCases(store), store);
    assert.deepEqual(migrateStudyCases('damaged'), { version: 1, sets: {} });
  });
  it('drops what was typed before a run of that study, and only then', () => {
    const store = writeCaseSet({}, generator.id, { active: 'a', cases: [{ id: 'a', name: 'A', note: '', inputs: inputs('1') }, { id: 'b', name: 'B', note: '', inputs: inputs('2'), held: {} }] });
    assert.equal(casesAfterRun(store, 'loadFlow'), null);
    assert.equal(casesAfterRun({}, 'generatorSizing'), null);
    const after = casesAfterRun(store, 'generatorSizing').sets.generatorSizing.cases;
    assert.deepEqual([after[0].inputs, after[1].inputs.fields[0].value], [undefined, '2']);
  });
});
