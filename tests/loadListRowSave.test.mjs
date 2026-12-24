// A Load List row is saved whenever a cell is left. One value that cannot be
// saved used to stop the whole row without a message; the page's own 125%
// demand factor for motors was such a value.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { MAX_DEMAND_FACTOR_PCT, loadRowEntries, rejectedEntriesMessage, rejectedLoadEntries } from '../analysis/loadWorkflow.mjs';
import { calculateDerived } from '../src/pages/loadlist.mjs';

const pageSource = fs.readFileSync(new URL('../src/pages/loadlist.mjs', import.meta.url), 'utf8');
const motor = { tag: 'MTR-101', loadType: 'Motor', voltage: '480', kw: '99', powerFactor: '0.85', loadFactor: '100', efficiency: '92', demandFactor: '125', phases: '3' };

test('a motor starts at 100% demand, and one saved at 125% can still be saved', () => {
  const defaults = [...pageSource.matchAll(/demandFactor: '(\d+)'/g)].map(match => Number(match[1]));
  assert.match(pageSource, /Motor: \{[^}]*demandFactor: '100'/, 'the Demand Schedule adds the 25% of the largest motor');
  assert.ok(defaults.every(value => value <= MAX_DEMAND_FACTOR_PCT), 'every load type default is accepted');
  assert.deepEqual(rejectedLoadEntries(motor), {});
  // 99 kW / 0.92 efficiency x 1.25 = 134.51 kW demand
  assert.ok(Math.abs(calculateDerived(motor).demandKw - 134.5109) < 1e-3);
  assert.equal(/name="demandFactor"[^>]*max="100"/.test(pageSource), false, 'the browser limit matches');
  assert.equal(/data-batch-field="demandFactor"[^>]*max="100"/.test(pageSource), false);
});

test('names every value that cannot be saved', () => {
  assert.deepEqual(rejectedLoadEntries({ demandFactor: '125.1' }), { demandFactor: 'Demand Factor (%) must be between 0 and 125.' });
  assert.deepEqual(rejectedLoadEntries({ powerFactor: '85', loadFactor: '101', efficiency: '-1', hp: '-5', kw: 'abc' }), {
    kw: 'kW must be a number.',
    hp: 'HP must be zero or greater.',
    powerFactor: 'Power Factor must be between 0 and 1.',
    loadFactor: 'Load Factor (%) must be between 0 and 100.',
    efficiency: 'Efficiency (%) must be between 0 and 100.'
  });
  assert.deepEqual(rejectedLoadEntries({ breakerTripA: '100', breakerFrameA: '60' }), {
    breakerTripA: 'Breaker Trip (A) cannot exceed Breaker Frame (A).',
    breakerFrameA: 'Breaker Trip (A) cannot exceed Breaker Frame (A).'
  });
  assert.deepEqual(rejectedLoadEntries({ kw: '' }, ['kw']), { kw: 'kW must be a number.' }, 'text the browser cannot read is not a cleared cell');
  assert.deepEqual(rejectedLoadEntries({ kw: '', powerFactor: '' }), {});
});

test('the message says what the project keeps', () => {
  const typed = { tag: 'MTR-101', powerFactor: '85', kw: '99' };
  assert.equal(rejectedEntriesMessage(rejectedLoadEntries(typed), typed, { powerFactor: '0.85' }),
    'MTR-101: Power Factor must be between 0 and 1. Not saved: Power Factor stays 0.85 in the project. The other values in the row are saved.');
  assert.equal(rejectedEntriesMessage(rejectedLoadEntries(typed), typed, { powerFactor: 85 }),
    'MTR-101: Power Factor must be between 0 and 1. The other values in the row are saved.', 'an imported value that was already out of range');
  assert.equal(rejectedEntriesMessage({}, typed, {}), '');
});

test('a value that cannot be saved does not stop the row', () => {
  const saveRow = pageSource.slice(pageSource.indexOf('function saveRow(tr)'), pageSource.indexOf('function insertLoad('));
  assert.equal(/if \(!valid\) return/.test(saveRow), false);
  assert.match(saveRow, /setRowSaveMessage\(idx, message\)/);
  assert.match(fs.readFileSync(new URL('../loadlist.html', import.meta.url), 'utf8'), /id="load-save-message"[^>]*role="alert"/);
});

test('leaving a row keeps the stored values its cells cannot show', () => {
  const stored = { tag: 'LP-1', voltage: '480/277', duty: 'Cyclic', kw: 15 };
  // A number cell shows nothing for "480/277", and the duty list has no "Cyclic".
  const cells = [{ name: 'tag', value: 'LP-1', shown: 'LP-1' }, { name: 'voltage', value: '', shown: '' }, { name: 'duty', value: '', shown: '' }, { name: 'notes', value: '', shown: '' }];
  assert.deepEqual(loadRowEntries([...cells, { name: 'kw', value: ' 20 ', shown: '15' }], stored), { tag: 'LP-1', voltage: '480/277', duty: 'Cyclic', notes: '', kw: '20' });
  assert.equal(loadRowEntries([{ name: 'kw', value: '', shown: '15' }], stored).kw, '', 'a cleared cell is a change');
  const page = pageSource.slice(pageSource.indexOf('function saveRow(tr)'), pageSource.indexOf('function insertLoad('));
  assert.match(page, /updateLoad\(idx, load\)[\s\S]*rememberRow\(tr, rejected\)/, 'a saved row is remembered, a rejected value is not');
});
