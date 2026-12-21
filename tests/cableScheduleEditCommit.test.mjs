import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { installFakeTableDom, addFakeTable } from './helpers/fakeTableDom.mjs';

const document = installFakeTableDom();
const { createTable } = await import('../tableUtils.mjs');
const { UndoRedoManager } = await import('../undoRedo.mjs');
const {
  SCHEDULE_EDIT_COMMIT_DELAY_MS,
  bindScheduleEditFlushTriggers,
  createScheduleEditCommitter,
  mergeScheduleRows
} = await import('../src/cable-schedule/scheduleEditCommit.mjs');

function createFakeTimers() {
  let now = 0;
  let nextId = 1;
  const timers = new Map();
  return {
    setTimer: (callback, ms) => { const id = nextId++; timers.set(id, { at: now + ms, callback }); return id; },
    clearTimer: id => { timers.delete(id); },
    get size() { return timers.size; },
    advance(ms) {
      now += ms;
      [...timers.entries()]
        .filter(([, timer]) => timer.at <= now)
        .sort((a, b) => a[1].at - b[1].at)
        .forEach(([id, timer]) => { if (timers.delete(id)) timer.callback(); });
    }
  };
}

// The merge the Cable Schedule ran before: a find over the stored cables per row.
function legacyMerge(visibleData, tableData) {
  return visibleData.map((row, index) => {
    const storedRow = tableData?.find(entry => entry?.id && row.id && entry.id === row.id) || tableData?.find(entry => entry?.tag && entry.tag === row.tag) || tableData?.[index] || {};
    const next = { ...storedRow, ...row };
    if (row.impedance !== undefined) {
      if (row.impedance === '' || row.impedance == null) delete next.impedance_per_1000ft;
      else next.impedance_per_1000ft = row.impedance;
    }
    if (row.parallel_count !== undefined) {
      if (row.parallel_count === '' || row.parallel_count == null) {
        delete next.parallel_runs;
        delete next.parallel;
      } else {
        next.parallel_runs = row.parallel_count;
        next.parallel = row.parallel_count;
      }
    }
    return next;
  });
}

describe('mergeScheduleRows', () => {
  it('matches stored cables by id, then tag, then position, as before', () => {
    const stored = [
      { id: 'a', tag: 'C-1', power_factor: 0.9, impedance_per_1000ft: 0.2 },
      { id: 'b', tag: 'C-2', parallel_runs: 2, parallel: 2 },
      { tag: 'C-3', notes_hidden: 'kept by tag' },
      { tag: 'C-3', notes_hidden: 'second C-3 is never matched by tag' },
      { id: 'e', notes_hidden: 'positional' },
      { id: 'f', tag: '', notes_hidden: 'positional untagged' }
    ];
    const visible = [
      { id: 'a', tag: 'C-1 renamed', impedance: '' },
      { id: 'zz', tag: 'C-2', parallel_count: 3 },
      { id: 'new', tag: 'C-3', parallel_count: '' },
      { id: 'b', tag: 'C-9', impedance: 0.31 },
      { id: 'nomatch', tag: 'C-404' },
      { id: '', tag: '' },
      { id: 'beyond', tag: 'C-500' }
    ];
    const merged = mergeScheduleRows(visible, stored);
    assert.deepEqual(merged, legacyMerge(visible, stored));
    assert.equal(merged[0].power_factor, 0.9);
    assert.equal('impedance_per_1000ft' in merged[0], false);
    assert.equal(merged[1].parallel_runs, 3);
    assert.equal(merged[2].notes_hidden, 'kept by tag');
    assert.equal(merged[3].impedance_per_1000ft, 0.31);
    assert.equal(merged[4].notes_hidden, 'positional');
    assert.equal(merged[5].notes_hidden, 'positional untagged');
    assert.deepEqual(merged[6], { id: 'beyond', tag: 'C-500' });
  });

  it('handles missing stored cables', () => {
    assert.deepEqual(mergeScheduleRows([{ id: 'x', tag: 'T' }], null), [{ id: 'x', tag: 'T' }]);
    assert.deepEqual(mergeScheduleRows([], undefined), []);
  });

  it('merges 20,000 cables in linear time with the same result as before', () => {
    const N = 20000;
    const stored = Array.from({ length: N }, (_, i) => ({
      id: `id-${i}`, tag: `C-${i}`, from_tag: `MCC-${i % 50}`, to_tag: `M-${i}`, power_factor: 0.85, impedance_per_1000ft: 0.1
    }));
    // The table is sorted differently from the stored cables, a few rows lost their id.
    const visible = stored.map((row, i) => ({ id: i % 997 === 0 ? '' : row.id, tag: row.tag, length: 100 + (i % 300) })).reverse();
    const start = performance.now();
    const merged = mergeScheduleRows(visible, stored);
    const elapsed = performance.now() - start;
    assert.ok(elapsed < 1000, `merge of ${N} rows took ${elapsed.toFixed(0)} ms`);
    assert.equal(merged.length, N);
    assert.deepEqual(merged[0], { ...stored[N - 1], ...visible[0] });
    assert.equal(merged[N - 1].tag, 'C-0');
    assert.equal(merged[N - 1].power_factor, 0.85);
    // Spot-check against the old merge on a slice (the old one is O(n²)).
    const sliceVisible = visible.slice(0, 2000);
    const sliceStored = stored.slice(N - 2000);
    assert.deepEqual(mergeScheduleRows(sliceVisible, sliceStored), legacyMerge(sliceVisible, sliceStored));
  });
});

describe('createScheduleEditCommitter', () => {
  it('commits a burst once, after the last keystroke', () => {
    const timers = createFakeTimers();
    const commits = [];
    const committer = createScheduleEditCommitter({ commit: reason => commits.push(reason), ...timers });
    for (let i = 0; i < 12; i += 1) {
      committer.schedule();
      timers.advance(SCHEDULE_EDIT_COMMIT_DELAY_MS - 1);
    }
    assert.equal(commits.length, 0);
    assert.equal(committer.pending, true);
    timers.advance(1);
    assert.deepEqual(commits, [{ burst: true }]);
    assert.equal(committer.pending, false);
    assert.equal(timers.size, 0);
  });

  it('flush commits a pending burst now and is a no-op otherwise', () => {
    const timers = createFakeTimers();
    let commits = 0;
    const committer = createScheduleEditCommitter({ commit: () => { commits += 1; }, ...timers });
    assert.equal(committer.flush(), false);
    committer.schedule();
    assert.equal(committer.flush(), true);
    assert.equal(commits, 1);
    timers.advance(SCHEDULE_EDIT_COMMIT_DELAY_MS * 2);
    assert.equal(commits, 1);
  });

  it('commitNow replaces a pending burst with one full commit; cancel drops it', () => {
    const timers = createFakeTimers();
    const commits = [];
    const committer = createScheduleEditCommitter({ commit: reason => commits.push(reason), ...timers });
    committer.schedule();
    committer.commitNow();
    timers.advance(SCHEDULE_EDIT_COMMIT_DELAY_MS);
    assert.deepEqual(commits, [{ burst: false }]);
    committer.schedule();
    assert.equal(committer.cancel(), true);
    timers.advance(SCHEDULE_EDIT_COMMIT_DELAY_MS);
    assert.equal(commits.length, 1);
  });

  it('requires a commit function', () => {
    assert.throws(() => createScheduleEditCommitter({}), TypeError);
  });
});

function createTarget() {
  const listeners = [];
  return {
    listeners,
    addEventListener(type, listener, capture) { listeners.push({ type, listener, capture }); },
    removeEventListener(type, listener, capture) {
      const index = listeners.findIndex(entry => entry.type === type && entry.listener === listener && entry.capture === capture);
      if (index >= 0) listeners.splice(index, 1);
    },
    fire(type, event = {}) { listeners.filter(entry => entry.type === type).forEach(entry => entry.listener({ type, ...event })); }
  };
}

describe('bindScheduleEditFlushTriggers', () => {
  function setup() {
    let flushes = 0;
    const committer = { flush: () => { flushes += 1; return true; } };
    const documentRef = { ...createTarget(), visibilityState: 'visible' };
    const windowRef = createTarget();
    const cell = { id: 'cell-input' };
    const tbody = { ...createTarget(), contains: node => node === cell };
    const unbind = bindScheduleEditFlushTriggers({ committer, documentRef, windowRef, tbody });
    return { documentRef, windowRef, tbody, cell, unbind, get flushes() { return flushes; } };
  }

  it('keeps the burst open while typing in the table', () => {
    const t = setup();
    t.documentRef.fire('keydown', { key: 'a', target: t.cell });
    t.documentRef.fire('keydown', { key: 'Backspace', target: t.cell });
    t.documentRef.fire('keydown', { key: 'Shift', shiftKey: true, target: t.cell });
    assert.equal(t.flushes, 0);
  });

  it('commits before shortcuts, outside keys, pointer input, change, focus loss, hide, unload and remote patches', () => {
    const t = setup();
    t.documentRef.fire('keydown', { key: 'z', ctrlKey: true, target: t.cell });
    t.documentRef.fire('keydown', { key: 'z', metaKey: true, target: t.cell });
    t.documentRef.fire('keydown', { key: 'Enter', target: { id: 'toolbar-button' } });
    t.documentRef.fire('pointerdown', { target: t.cell });
    t.tbody.fire('change', { target: t.cell });
    t.tbody.fire('focusout', { target: t.cell });
    t.documentRef.fire('visibilitychange');
    assert.equal(t.flushes, 6, 'visible page does not flush on visibilitychange');
    t.documentRef.visibilityState = 'hidden';
    t.documentRef.fire('visibilitychange');
    t.windowRef.fire('beforeunload');
    t.windowRef.fire('pagehide');
    t.windowRef.fire('ctr:remote-patch');
    assert.equal(t.flushes, 10);
    const capturing = [...t.documentRef.listeners, ...t.windowRef.listeners].every(entry => entry.capture === true);
    assert.equal(capturing, true, 'document and window listeners run before the page handlers');
  });

  it('removes its listeners', () => {
    const t = setup();
    t.unbind();
    assert.equal(t.documentRef.listeners.length + t.windowRef.listeners.length + t.tbody.listeners.length, 0);
  });
});

// The Cable Schedule's wiring of TableManager: a keystroke previews and
// schedules, any other change commits at once, and each commit saves the
// cables and pushes one undo step.
describe('TableManager typing burst', () => {
  function createSchedule(id) {
    addFakeTable(document, id);
    const timers = createFakeTimers();
    const undo = new UndoRedoManager({ maxSize: 50 });
    const saves = [];
    const previews = [];
    let committer = null;
    const table = createTable({
      tableId: id,
      storageKey: `${id}-rows`,
      selectable: true,
      showActionColumn: false,
      enableHeaderContextMenu: false,
      columns: [
        { key: 'tag', label: 'Tag' },
        { key: 'conductor_size', label: 'Size', type: 'select', options: ['#12 AWG', '#10 AWG'] },
        { key: 'length', label: 'Length', type: 'number' }
      ],
      onChange: () => committer.commitNow(),
      onInput: tr => { previews.push(tr); committer.schedule(); }
    });
    committer = createScheduleEditCommitter({
      commit: () => {
        const data = table.getData();
        saves.push(data);
        undo.push(() => {}, () => {}, 'Edit cable schedule');
      },
      ...timers
    });
    table.setData([{ id: 'r1', tag: 'C-1', conductor_size: '#12 AWG', length: 10 }, { id: 'r2', tag: 'C-2', conductor_size: '#12 AWG', length: 20 }]);
    return { table, timers, undo, saves, previews, committer };
  }

  it('turns a burst of input events into one save and one undo step', () => {
    const s = createSchedule('burst-table');
    const row = s.table.tbody.rows[0];
    const input = row.querySelector('[name="tag"]');
    'C-100A'.split('').forEach((_, i, chars) => {
      input.value = chars.slice(0, i + 1).join('');
      input.dispatchEvent({ type: 'input' });
      s.timers.advance(50);
    });
    assert.equal(s.saves.length, 0, 'no save per keystroke');
    assert.equal(s.previews.length, 6);
    assert.equal(s.previews.every(tr => tr === row), true, 'each keystroke previews its own row');
    s.timers.advance(SCHEDULE_EDIT_COMMIT_DELAY_MS);
    assert.equal(s.saves.length, 1);
    assert.equal(s.saves[0][0].tag, 'C-100A');
    assert.equal(s.undo._undo.length, 1);
  });

  it('commits a select change once (its input and change events)', () => {
    const s = createSchedule('select-table');
    const select = s.table.tbody.rows[1].querySelector('[name="conductor_size"]');
    select.value = '#10 AWG';
    select.dispatchEvent({ type: 'input' });
    select.dispatchEvent({ type: 'change' });
    s.timers.advance(SCHEDULE_EDIT_COMMIT_DELAY_MS * 2);
    assert.equal(s.saves.length, 1);
    assert.equal(s.saves[0][1].conductor_size, '#10 AWG');
    assert.equal(s.undo._undo.length, 1);
  });
});
