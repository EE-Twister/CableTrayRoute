import assert from 'node:assert/strict';
import { it } from 'node:test';
import { buildStudyCaseRows, CASE_STATES, compareStudyCases, describeCaseState, worstCaseState } from '../analysis/studyCaseView.mjs';
import { summarizeCases } from '../src/dashboardStudies.mjs';

const { none, unevaluated, current, unknown, incomplete, stale, changed } = CASE_STATES;

it('says how a case stands', () => {
  assert.equal(describeCaseState(null, null), none);
  assert.equal(describeCaseState([], { eligible: true }), none);
  assert.equal(describeCaseState({ a: 1 }, { eligible: true, freshness: 'current' }), current);
  assert.equal(describeCaseState({ a: 1 }, { eligible: true }, true), changed);
  assert.equal(describeCaseState({ a: 1 }, { freshness: 'stale' }), stale);
  assert.equal(describeCaseState({ a: 1 }, { freshness: 'current', validity: 'partial' }), incomplete);
  assert.equal(describeCaseState({ a: 1 }, { freshness: 'current', validity: { state: 'unevaluated' } }), unevaluated);
  assert.equal(describeCaseState({ a: 1 }, null), unknown, 'nothing is known about it, so it is not called current');
});

it('gives a page with several studies the state that needs attention most', () => {
  assert.equal(worstCaseState([]), none);
  assert.equal(worstCaseState([none, current]), current);
  assert.equal(worstCaseState([current, stale]), stale);
  assert.equal(worstCaseState([current, unevaluated]), current, 'one that does not apply takes nothing away from the other');
  assert.equal(worstCaseState([unevaluated, none]), unevaluated);
  assert.equal(worstCaseState([current, incomplete, unknown]), incomplete);
});

it('puts results side by side and lists only the inputs that differ', () => {
  const field = (key, value) => ({ key, value });
  const kw = (value, warn = false) => ({ label: 'Size', value, unit: 'kW', warn });
  const table = compareStudyCases([
    { name: 'A', fields: [field('#kw|0', '100'), field('#pf|0', '0.8'), field('rows|x', 1)], results: [kw(200)] },
    { name: 'B', fields: [field('#kw|0', '400'), field('#pf|0', '0.8'), field('rows|x', 2)], results: [kw(500, true), { label: 'Fuel', value: 9, unit: 'L' }] },
    { name: 'C', fields: null, results: [] }
  ], ({ key, value }) => ({ label: key, text: String(value) }));
  // 200 of 500 is 0.4 of the longest bar.
  assert.deepEqual(table.results[0].cells.map(cell => [cell.share, cell.warn]), [[0.4, false], [1, true], [null, false]]);
  assert.deepEqual(table.results[1].cells.map(cell => cell.share), [null, null, null], 'one number has nothing to be compared with');
  assert.deepEqual(table.inputs, [{ label: '#kw|0', cells: ['100', '400', ''].map(text => ({ text, share: null, warn: false })) }]);
  assert.equal(table.sameInputs, 1);
  assert.deepEqual(table.withoutInputs, ['C']);
});

it('withholds the numbers of a result that is not current', () => {
  const entry = (name, active, assessment, inputsChanged = false) => ({ name, active, assessment, inputsChanged, note: '', provenance: null, approval: null, result: { selectedSizeKw: 350 } });
  const rows = buildStudyCaseRows([{ studyKey: 'generatorSizing', label: 'Generator Sizing', cases: [
    entry('A', true, { eligible: true }), entry('B', false, { freshness: 'stale' }), entry('C', false, { eligible: true }, true), { ...entry('D', false, null), result: null }
  ] }]);
  assert.deepEqual(rows.map(row => [row.case, row.results.includes('350'), row.state]), [['A', true, 'Current'], ['B', false, 'Out of date'], ['C', false, 'Inputs changed']]);
});

it('counts the cases of a study in one sentence', () => {
  assert.equal(summarizeCases([{ name: 'Case 1', active: true, state: current }]), '');
  assert.equal(summarizeCases([{ name: 'GEN-1', active: true, state: current }]), 'Case: GEN-1');
  assert.equal(summarizeCases([{ name: 'GEN-1', active: true, state: none }, { name: 'GEN-2', active: false, state: stale }, { name: 'GEN-3', active: false, state: current }]),
    'GEN-1 is the active case. 3 cases: 1 current, 1 out of date, 1 not run.');
});
