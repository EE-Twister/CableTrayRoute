import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { installFakeTableDom, addFakeTable } from './helpers/fakeTableDom.mjs';

const document = installFakeTableDom();
const { createTable } = await import('../tableUtils.mjs');

const COLUMNS = [
  { key: 'tag', label: 'Tag' },
  { key: 'length', label: 'Length', type: 'number' }
];

// Count calls to the per-row bookkeeping that scans every row.
function countCalls(table, names) {
  const counts = Object.fromEntries(names.map(name => [name, 0]));
  names.forEach(name => {
    const original = table[name];
    table[name] = function counted(...args) {
      counts[name] += 1;
      return original.apply(this, args);
    };
  });
  return counts;
}

function createSortedTable(id) {
  addFakeTable(document, id);
  const table = createTable({ tableId: id, storageKey: `${id}-rows`, selectable: true, showActionColumn: false, enableHeaderContextMenu: false, columns: COLUMNS });
  table.toggleSort(1); // sort by length, ascending
  return table;
}

describe('TableManager batch row loading', () => {
  it('setData sorts and counts rows once, not once per row', () => {
    const table = createSortedTable('set-data-table');
    const counts = countCalls(table, ['applySort', 'updateRowCount', 'updateSelectAllState']);
    const rows = Array.from({ length: 300 }, (_, i) => ({ id: `r${i}`, tag: `C-${i}`, length: 300 - i }));
    table.setData(rows);
    assert.equal(counts.applySort, 1);
    assert.equal(counts.updateRowCount, 1);
    assert.ok(counts.updateSelectAllState <= 3, `updateSelectAllState ran ${counts.updateSelectAllState} times`);
    const data = table.getData();
    assert.equal(data.length, 300);
    assert.deepEqual(data.slice(0, 3).map(r => r.length), [1, 2, 3], 'rows end up sorted');
    assert.equal(data[0].tag, 'C-299');
  });

  it('reads the list of rows a fixed number of times, however many rows are added', () => {
    const readsFor = total => {
      const table = createSortedTable(`row-reads-${total}`);
      const { tbody } = table;
      const rowsOf = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(tbody), 'rows').get;
      let reads = 0;
      Object.defineProperty(tbody, 'rows', { get() { reads += 1; return rowsOf.call(tbody); } });
      tbody.insertRow = () => { throw new Error('insertRow counts the rows'); };
      table.setData(Array.from({ length: total }, (_, i) => ({ id: `r${i}`, tag: `C-${i}`, length: i })));
      assert.equal(rowsOf.call(tbody).at(-1).querySelector('[name="tag"]').getAttribute('aria-label'), `Tag, C-${total - 1}, row ${total}`);
      return reads;
    };
    assert.equal(readsFor(200), readsFor(20));
  });

  it('keeps a stable order for equal sort keys, as sorting after each row did', () => {
    const table = createSortedTable('stable-sort-table');
    table.setData([
      { id: 'a', tag: 'A', length: 5 },
      { id: 'b', tag: 'B', length: 1 },
      { id: 'c', tag: 'C', length: 5 },
      { id: 'd', tag: 'D', length: '' },
      { id: 'e', tag: 'E', length: 1 }
    ]);
    assert.deepEqual(table.getData().map(r => r.tag), ['B', 'E', 'A', 'C', 'D']);
  });

  it('a single added row still updates the count and sort at once', () => {
    const table = createSortedTable('single-row-table');
    table.setData([{ id: 'a', tag: 'A', length: 5 }]);
    const counts = countCalls(table, ['applySort', 'updateRowCount']);
    table.addRow({ id: 'b', tag: 'B', length: 1 });
    assert.deepEqual(counts, { applySort: 1, updateRowCount: 1 });
    assert.deepEqual(table.getData().map(r => r.tag), ['B', 'A']);
  });

  it('loads stored rows with one count on construction', () => {
    const id = 'load-table';
    globalThis.localStorage.clear();
    addFakeTable(document, id);
    const rows = Array.from({ length: 50 }, (_, i) => ({ id: `r${i}`, tag: `C-${i}`, length: i }));
    const table = createTable({ tableId: id, storageKey: `${id}-rows`, showActionColumn: false, enableHeaderContextMenu: false, columns: COLUMNS });
    const counts = countCalls(table, ['updateRowCount']);
    table.setData(rows);
    table.save();
    table.tbody.innerHTML = '';
    table.rowRecords.clear();
    table.load();
    assert.equal(counts.updateRowCount, 2, 'one count for setData, one for load');
    assert.equal(table.getData().length, 50);
  });
});

describe('TableManager input events', () => {
  it('sends keystrokes to onInput with their row, and other changes to onChange', () => {
    const id = 'input-table';
    addFakeTable(document, id);
    const calls = [];
    const table = createTable({
      tableId: id,
      storageKey: `${id}-rows`,
      showActionColumn: false,
      enableHeaderContextMenu: false,
      columns: [...COLUMNS, { key: 'size', label: 'Size', type: 'select', options: ['#12 AWG', '#10 AWG'] }],
      onChange: () => calls.push('change'),
      onInput: (tr, el) => calls.push(`input:${tr.dataset.rowId}:${el.name}`)
    });
    table.setData([{ id: 'r1', tag: 'C-1', length: 1, size: '#12 AWG' }]);
    const row = table.tbody.rows[0];
    const tag = row.querySelector('[name="tag"]');
    ['C', 'C-', 'C-2'].forEach(value => { tag.value = value; tag.dispatchEvent({ type: 'input' }); });
    const size = row.querySelector('[name="size"]');
    size.value = '#10 AWG';
    size.dispatchEvent({ type: 'input' });
    size.dispatchEvent({ type: 'change' });
    assert.deepEqual(calls, ['input:r1:tag', 'input:r1:tag', 'input:r1:tag', 'input:r1:size', 'change']);
  });

  it('keeps calling onChange per keystroke for tables without onInput', () => {
    const id = 'plain-input-table';
    addFakeTable(document, id);
    let changes = 0;
    const table = createTable({ tableId: id, storageKey: `${id}-rows`, showActionColumn: false, enableHeaderContextMenu: false, columns: COLUMNS, onChange: () => { changes += 1; } });
    table.setData([{ id: 'r1', tag: 'C-1', length: 1 }]);
    const tag = table.tbody.rows[0].querySelector('[name="tag"]');
    tag.value = 'C-12';
    tag.dispatchEvent({ type: 'input' });
    tag.dispatchEvent({ type: 'input' });
    assert.equal(changes, 2);
  });
});
