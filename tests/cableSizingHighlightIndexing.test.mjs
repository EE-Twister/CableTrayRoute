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

  it('takes stored-only fields from the first cable with the row tag, else the same position', () => {
    const rows = [createRow(0, { tag: 'B' }), createRow(1, { tag: '' }), createRow(2, { tag: 'A' })];
    rows.forEach(r => { r.fields.length.value = '1000'; });
    const { tbody } = createBody(rows);
    const tableData = [
      { tag: 'A', impedance_per_1000ft: 0.05 },
      { tag: 'X', impedance_per_1000ft: 2 },
      { tag: 'A', impedance_per_1000ft: 9 },
      { tag: 'B', impedance_per_1000ft: 1 }
    ];
    applyCableSizingHighlight({ tbody, table, tableData, limit: 3 });
    const vd = rows.map(r => Number(r.fields.voltage_drop_pct.value));
    // B uses 1 ohm/kft, the untagged row its position (X, 2 ohm/kft), A the first A (0.05).
    assert.ok(vd[1] > vd[0] && vd[0] > vd[2], `voltage drops ${vd.join(', ')}`);
    const again = [createRow(0, { tag: 'B' }), createRow(1, { tag: '' }), createRow(2, { tag: 'A' })];
    again.forEach(r => { r.fields.length.value = '1000'; });
    applyCableSizingHighlight({ tbody: createBody(again).tbody, table, tableData: [tableData[3], tableData[1], tableData[0]], limit: 3 });
    assert.deepEqual(again.map(r => r.fields.voltage_drop_pct.value), rows.map(r => r.fields.voltage_drop_pct.value));
  });

  it('sizes only the rows it is given', () => {
    const rows = Array.from({ length: 5 }, (_, i) => createRow(i));
    const { tbody } = createBody(rows);
    applyCableSizingHighlight({ tbody, table, tableData: [], limit: 3, rows: [rows[3]] });
    assert.deepEqual(rows.map(r => r.fields.voltage_drop_pct.value !== ''), [false, false, false, true, false]);
  });

  it('indexes the first stored cable for each non-empty tag', () => {
    const { indexStoredRowsByTag } = sizingHighlight;
    assert.equal(typeof indexStoredRowsByTag, 'function');
    const byTag = indexStoredRowsByTag([{ tag: 'A', n: 1 }, { tag: '', n: 2 }, { tag: 'A', n: 3 }, null, { tag: 'B', n: 4 }]);
    assert.deepEqual([...byTag.keys()], ['A', 'B']);
    assert.equal(byTag.get('A').n, 1);
    assert.equal(indexStoredRowsByTag(null).size, 0);
  });
});
