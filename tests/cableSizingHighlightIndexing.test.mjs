import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as sizingHighlight from '../src/cable-schedule/sizingHighlight.js';

const { applyCableSizingHighlight } = sizingHighlight;

const classList = () => ({ names: new Set(), toggle(name, on) { if (on) this.names.add(name); else this.names.delete(name); }, contains(name) { return this.names.has(name); } });
const field = value => ({ value, classList: classList() });

function createRow(i, { tag = `C-${i}`, load = '40' } = {}) {
  const fields = {
    conductor_size: field('#4 AWG'), conductor_material: field('cu'), insulation_rating: field('90'),
    est_load: field(load), operating_voltage: field('480'), length: field(String(100 + (i % 300))),
    conductors: field('3'), ambient_temp: field('30'), calc_ampacity: field(''), voltage_drop_pct: field(''),
    sizing_warning: field(''), code_reference: field('')
  };
  return {
    fields,
    data: { id: `id-${i}`, tag },
    querySelector(selector) {
      const match = selector.match(/name="([^"]+)"/);
      return match ? fields[match[1]] || null : null;
    }
  };
}

// A body whose `rows` reads and a stored-cable array whose `find` calls are counted:
// the old pass read every row and searched every stored cable once per row.
function createBody(rows) {
  const counts = { rowsReads: 0, finds: 0 };
  const tbody = {
    get rows() { counts.rowsReads += 1; return rows; },
    querySelectorAll: () => rows
  };
  class CountingArray extends Array {
    find(...args) { counts.finds += 1; return super.find(...args); }
  }
  return { tbody, counts, CountingArray };
}

const table = { getRowData: tr => ({ ...tr.data }) };

describe('applyCableSizingHighlight indexing', () => {
  it('reads the rows and the stored cables once per pass, not once per row', () => {
    const rows = Array.from({ length: 400 }, (_, i) => createRow(i));
    const { tbody, counts, CountingArray } = createBody(rows);
    const tableData = CountingArray.from(rows.map(r => ({ ...r.data })));
    applyCableSizingHighlight({ tbody, table, tableData, limit: 3 });
    assert.ok(counts.rowsReads <= 1, `tbody.rows read ${counts.rowsReads} times`);
    assert.equal(counts.finds, 0, 'no linear search of the stored cables per row');
    assert.equal(rows[17].fields.voltage_drop_pct.value !== '', true);
  });

  it('takes stored-only fields from the row\'s own cable, never from one in its place', () => {
    // Row 1 was just inserted above C (id-2) and has not been stored yet.
    const rows = [createRow(0, { tag: 'B' }), createRow(1, { tag: 'A' }), createRow(2, { tag: 'A' })];
    rows.forEach(r => { r.fields.length.value = '1000'; });
    const tableData = [
      { id: 'id-0', tag: 'B', impedance_per_1000ft: 1 },
      { id: 'id-2', tag: 'A', impedance_per_1000ft: 2 }
    ];
    const drops = target => {
      applyCableSizingHighlight({ tbody: createBody(rows).tbody, table, tableData, limit: 3, rows: target });
      return rows.map(r => Number(r.fields.voltage_drop_pct.value));
    };
    // 40 A, 1000 ft, 480 V three-phase: 1 ohm/kft and 2 ohm/kft differ by a factor of 2.
    const [b, inserted, a] = drops(null);
    assert.ok(Math.abs(a / b - 2) < 0.01, `voltage drops ${b}, ${a}`);
    assert.ok(inserted < b, 'the inserted row uses the table impedance of its own size');
    assert.deepEqual(drops(rows), [b, inserted, a], 'rows being typed in match the same way');
  });

  it('sizes only the rows it is given', () => {
    const rows = Array.from({ length: 5 }, (_, i) => createRow(i));
    const { tbody } = createBody(rows);
    applyCableSizingHighlight({ tbody, table, tableData: [], limit: 3, rows: [rows[3]] });
    assert.deepEqual(rows.map(r => r.fields.voltage_drop_pct.value !== ''), [false, false, false, true, false]);
  });

  it('indexes the first stored cable for each non-empty value', () => {
    const { indexStoredRowsBy } = sizingHighlight;
    assert.equal(typeof indexStoredRowsBy, 'function');
    const byTag = indexStoredRowsBy([{ tag: 'A', n: 1 }, { tag: '', n: 2 }, { tag: 'A', n: 3 }, null, { tag: 'B', n: 4 }], 'tag');
    assert.deepEqual([...byTag.keys()], ['A', 'B']);
    assert.equal(byTag.get('A').n, 1);
    assert.equal(indexStoredRowsBy(null, 'tag').size, 0);
  });
});
