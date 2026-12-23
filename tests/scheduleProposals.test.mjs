/** Results go back into the Cable Schedule only where the user ticked them, and never over a newer edit. */
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { MiniDocument, MiniElement, MiniEvent } from './helpers/miniDom.mjs';
import { applyCableProposals, proposeCableChanges } from '../analysis/scheduleProposals.mjs';

const schedule = () => [
  { id: 'a', tag: 'C-1', length: '', conductor_size: '#4 AWG', diameter: 0.75, weight: 1.15 },
  { id: 'b', tag: 'C-2', length: 95, length_ft: 95, conductor_size: '1/0 AWG', parallel_count: 1, parallel_runs: 1 },
  { id: 'c', tag: 'C-3', length: 40 },
];

it('lists old and new, ticks what fills a blank and leaves a replacement to the user', () => {
  const { rows, same, notFound } = proposeCableChanges(schedule(), [
    { cable: 'C-1', values: { length: 132.4 } },
    { cable: 'b', values: { length: 101.2, conductor_size: '1/0' } },
    { cable: 'C-3', values: { length: 40.0 } },
    { cable: 'C-9', values: { length: 5 } },
  ]);
  assert.deepEqual(rows.map(row => [row.tag, row.before, row.after, row.ticked]), [['C-1', '', 132.4, true], ['C-2', 95, 101.2, false]]);
  assert.equal(same, 2, '1/0 and 1/0 AWG are one size, and 40 ft is there already');
  assert.deepEqual(notFound, ['C-9']);
  assert.ok(proposeCableChanges(schedule(), [{ cable: 'b', values: { length: 101.2 } }], { tick: 'all' }).rows[0].ticked);
});

it('writes the accepted rows alone, and takes the copies of the replaced value with them', () => {
  const before = schedule();
  const { rows } = proposeCableChanges(before, [{ cable: 'C-1', values: { conductor_size: '1/0 AWG', length: 132.4 } }, { cable: 'C-2', values: { length: 101.2, parallel_count: 2 } }]);
  const { cables, written, notes } = applyCableProposals(before, rows.filter(row => !(row.tag === 'C-1' && row.field === 'length')));
  assert.equal(written.length, 3);
  assert.equal(cables[0].conductor_size, '1/0 AWG');
  assert.equal(cables[0].length, '', 'not ticked, not written');
  assert.equal(cables[0].diameter, undefined, 'the #4 diameter does not describe a 1/0 cable');
  assert.match(notes[0], /C-1: the outside diameter of 0\.75 in/);
  assert.deepEqual([cables[1].length, cables[1].length_ft, cables[1].parallel_count, cables[1].parallel_runs], [101.2, undefined, 2, 2]);
  assert.equal(cables[2], before[2], 'other rows are untouched');
  assert.equal(before[1].length, 95, 'the stored rows are not edited in place');
});

it('leaves a cell alone that changed since the list was made', () => {
  const { rows } = proposeCableChanges(schedule(), [{ cable: 'C-2', values: { length: 101.2 } }, { cable: 'C-3', values: { length: 55 } }]);
  const now = schedule().filter(cable => cable.id !== 'c');
  now[0] = { ...now[0] };
  now[1] = { id: 'b', tag: 'C-2', length: 120 };
  const { cables, written, skipped } = applyCableProposals(now, rows);
  assert.equal(written.length, 0);
  assert.equal(cables[1].length, 120);
  assert.deepEqual(skipped.map(item => item.reason), ['Length of C-2 was changed to 120 in the meantime.', 'C-3 is no longer in the Cable Schedule.']);
});

it('does not guess between two cables with one tag', () => {
  const twins = [{ id: 'x', tag: 'T' }, { id: 'y', tag: 'T' }];
  assert.deepEqual(proposeCableChanges(twins, [{ cable: 'T', values: { length: 5 } }]).notFound, ['T']);
  assert.equal(proposeCableChanges(twins, [{ cable: 'y', values: { length: 5 } }]).rows[0].id, 'y');
});

it('asks in a dialog, and writes what is ticked there', async () => {
  globalThis.document = new MiniDocument('<html><head></head><body></body></html>');
  globalThis.HTMLElement = MiniElement;
  globalThis.Event = MiniEvent;
  const { offerCableChanges, proposalOutcomeText } = await import('../src/components/scheduleProposalDialog.js');
  let stored = schedule();
  const store = { getCables: () => stored, setCables: next => { stored = next; return true; } };
  const results = [{ cable: 'C-1', values: { length: 132.4 } }, { cable: 'C-2', values: { length: 101.2 } }];

  const waiting = offerCableChanges({ results, store });
  const dialog = document.querySelector('[role="dialog"]');
  const [all, first, second] = dialog.querySelectorAll('input');
  assert.deepEqual([first.checked, second.checked], [true, false]);
  assert.equal(second.getAttribute('aria-label'), 'Write length of C-2: 95 ft becomes 101.2 ft');
  const write = dialog.querySelector('.primary-btn');
  assert.equal(write.textContent, 'Write 1 change');
  all.checked = true;
  all.dispatchEvent(new MiniEvent('change'));
  assert.equal(write.textContent, 'Write 2 changes');
  first.checked = false;
  first.dispatchEvent(new MiniEvent('change'));
  write.dispatchEvent(new MiniEvent('click'));
  const outcome = await waiting;
  assert.equal(proposalOutcomeText(outcome), '1 value written to 1 cable in the Cable Schedule.');
  assert.deepEqual(stored.map(cable => cable.length), ['', 101.2, 40]);

  const cancelled = offerCableChanges({ results, store });
  document.querySelector('.secondary-btn').dispatchEvent(new MiniEvent('click'));
  assert.equal(await cancelled, null);
  assert.equal(stored[0].length, '', 'cancel writes nothing');
});
