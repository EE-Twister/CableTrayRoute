// A schedule table stores only the cells someone changed. It used to read every
// cell of every row on any save, so a field a record lacked took the first
// option of its list ("60" °C, "Conduit") or blank text, on all rows at once.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { installFakeTableDom, FakeElement } from './helpers/fakeTableDom.mjs';
import { makeField } from './helpers/fakePage.mjs';

const document = installFakeTableDom();
// Fields behave as in a browser: a list box without a value shows its first option.
const create = document.createElement.bind(document);
document.createElement = tag => (/^(input|select)$/.test(tag) ? makeField(create(tag)) : create(tag));
globalThis.Event = class { constructor(type) { this.type = type; } };
globalThis.HTMLElement = FakeElement;
const { createTable, readTypedNumbers } = await import('../tableUtils.mjs');
const { getItem, setItem } = await import('../dataStore.mjs');

const COLUMNS = [
  { key: 'tag', label: 'Tag', group: 'Identification' },
  { key: 'raceway_ids', label: 'Raceway(s)', type: 'select', multiple: true, options: ['T-1', 'T-2'], group: 'Terminations' },
  { key: 'install_method', label: 'Install Method', type: 'select', options: ['Conduit', 'Tray'], group: 'Construction' },
  { key: 'insulation_rating', label: 'Insul Rating', type: 'select', options: ['60', '75', '90'], group: 'Construction' },
  { key: 'load_type', label: 'Load Type', type: 'select', options: ['', 'Motor'], group: 'Construction' },
  { key: 'cable_od', label: 'Cable O.D.', type: 'number', group: 'Construction' },
  { key: 'length', label: 'Length', type: 'number', group: 'Electrical' }
];
let count = 0;
function openTable(rows, options = {}) {
  const id = `untouched-${count += 1}`;
  const element = document.createElement('table');
  element.id = id;
  document.body.appendChild(element);
  setItem(id, rows);
  return createTable({ tableId: id, storageKey: id, showActionColumn: false, enableHeaderContextMenu: false, columns: COLUMNS.map(col => ({ ...col })), ...options });
}
const cell = (table, row, key) => table.tbody.rows[row].querySelector(`[name="${key}"]`);
const type = (table, row, key, value) => { cell(table, row, key).value = value; cell(table, row, key).dispatchEvent({ type: 'input' }); };
const stored = table => getItem(table.storageKey, []);
const shown = cell => !['column-hidden', 'group-hidden'].some(name => cell.classList.contains(name));

const ROWS = [
  { id: 'a', tag: 'C-1', length: 95, diameter: 2.1, raceway_ids: ['T-1'], insulation_type: 'THHN' },
  { id: 'b', tag: 'C-2', length: '120', install_method: 'Tray', insulation_rating: '90', raceway_ids: 'T-1, T-2', length_note: 'keep' },
  { id: 'c', tag: 'C-3', length: '95 ft', insulation_rating: '105', cable_od: 0 }
];

describe('cells nobody touched', () => {
  it('leave every row as it was when another cell is edited', () => {
    const table = openTable(ROWS);
    type(table, 0, 'length', '300');
    table.save();
    assert.deepEqual(stored(table), [{ ...ROWS[0], length: 300 }, ROWS[1], ROWS[2]]);
  });

  it('show an empty "Not set" choice where the record has no value', () => {
    const table = openTable(ROWS);
    assert.equal(cell(table, 0, 'insulation_rating').value, '');
    assert.equal(cell(table, 0, 'insulation_rating').options[0].textContent, 'Not set');
    assert.deepEqual(cell(table, 0, 'load_type').options.map(option => option.value), ['', 'Motor'], 'a list with its own blank choice gets no second one');
    assert.equal(cell(table, 2, 'insulation_rating').value, '105', 'a value the list does not offer stays');
  });

  it('are stored once a value is chosen, and can be set back to blank', () => {
    const table = openTable(ROWS);
    type(table, 0, 'install_method', 'Conduit');
    table.save();
    assert.equal(stored(table)[0].install_method, 'Conduit');
    type(table, 0, 'install_method', '');
    table.save();
    assert.equal(stored(table)[0].install_method, '');
    type(table, 0, 'install_method', 'Conduit');
    table.save();
    assert.equal(stored(table)[0].install_method, 'Conduit');
  });

  it('stay out of a new, a copied and an imported row', () => {
    const table = openTable([ROWS[0]]);
    table.addRow({ tag: 'C-NEW', length: '40', install_method: '', cable_od: '' });
    table.addRow(table.getRowData(table.tbody.rows[0]));
    const [, added, copy] = table.getData();
    assert.deepEqual({ ...added, id: 0 }, { id: 0, tag: 'C-NEW', length: 40 });
    assert.deepEqual({ ...copy, id: 'a' }, ROWS[0]);
    assert.deepEqual(readTypedNumbers({ tag: '7', length: ' 12.5', cable_od: '', note: '3' }, COLUMNS), { tag: '7', length: 12.5, cable_od: '', note: '3' });
  });

  it('stay out of a bulk edit, which writes only the fields it names', () => {
    const table = openTable(ROWS);
    table.applyValuesToRow(table.tbody.rows[0], { insulation_rating: '75' }, { skipUndefined: true });
    table.applyValuesToRow(table.tbody.rows[1], { insulation_rating: '120' }, { skipUndefined: true });
    table.save();
    assert.deepEqual(stored(table), [{ ...ROWS[0], insulation_rating: '75' }, { ...ROWS[1], insulation_rating: '120' }, ROWS[2]]);
  });
});

describe('headings and cells', () => {
  const lined = table => {
    const heads = table.headerRow.cells;
    table.tbody.rows.forEach(row => row.cells.forEach((entry, index) => {
      assert.equal(entry.dataset.columnKey, heads[index].dataset.columnKey);
      assert.equal(shown(entry), shown(heads[index]), `${heads[index].dataset.columnKey} is hidden in both or in neither`);
    }));
    return heads.filter(head => shown(head)).map(head => head.dataset.columnKey);
  };

  it('hide together when rows are drawn after the columns were chosen', () => {
    const table = openTable(ROWS);
    table.setVisibleColumns(['tag', 'length']);
    table.setData(ROWS);
    table.addRow({ tag: 'C-4' });
    assert.deepEqual(lined(table), ['tag', 'length']);
  });

  it('stay together, and values with their fields, when a heading is dragged', () => {
    const table = openTable(ROWS);
    table.setVisibleColumns(['tag', 'raceway_ids', 'install_method', 'length']);
    table.setGroupVisibility('Terminations', true);
    const drop = table.headerRow.cells[0];
    table.handleHeaderDrop({ target: { closest: () => drop }, preventDefault() {}, dataTransfer: { getData: () => '6' } });
    assert.equal(table.columns[0].key, 'length');
    assert.deepEqual(stored(table), ROWS);
    assert.deepEqual(lined(table), ['length', 'tag', 'install_method']);
    assert.equal(table.groupToggles.Terminations.textContent, '+');
    type(table, 0, 'length', '36');
    table.save();
    assert.deepEqual(stored(table)[0], { ...ROWS[0], length: 36 });
  });

  it('do not decide where an edit goes: the field name of the cell does', () => {
    const table = openTable(ROWS);
    type(table, 0, 'length', '36');
    table.columns.unshift(table.columns.pop());
    assert.deepEqual(table.getData()[0], { ...ROWS[0], length: 36 });
  });
});
