/** Rows typed or pasted into the small tables, without a page. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cablesToAdd, isFilled, parsePastedRows, readNumber } from '../analysis/typedTable.mjs';
import { VOLTAGE_DROP_COLUMNS as columns } from '../src/voltage-drop/typedCables.js';

describe('pasting from a spreadsheet', () => {
  it('reads numbers as people write them, and no others', () => {
    assert.deepEqual(['1200', '1,200', '1,234,567.5', '0,85', ' 3.5 ', '.9', '-4'].map(readNumber), [1200, 1200, 1234567.5, 0.85, 3.5, 0.9, -4]);
    assert.deepEqual(['', 'n/a', '12 ft', '1,2', '3-4'].map(readNumber), [null, null, null, null, null], '1,2 can be 1.2 or a slip, so it is asked about');
  });

  it('finds the columns by their headings, in any order, and believes a unit', () => {
    const { rows, notes } = parsePastedRows('Amps\tCable Tag\tLength (m)\tWire size\tColor\r\n34\tP-1\t30.48\t8\tred\r\n120\tP-2\t61\t1/0\t\r\n', columns);
    // 30.48 m is 100 ft; 61 m is 200.131 ft.
    assert.deepEqual(rows[0], { est_load: '34', tag: 'P-1', length: '100', conductor_size: '#8 AWG' });
    assert.equal(rows[1].conductor_size, '1/0 AWG');
    assert.ok(Math.abs(Number(rows[1].length) - 200.131) < 0.001);
    assert.deepEqual(notes, ['Left out: Color. This table has no such column.']);
  });

  it('goes to the right of the cell without headings, in the unit on the screen', () => {
    const metric = parsePastedRows('30.48\t34\t480\n10\t20\t480', columns, { from: 'length', shownUnit: base => (base === 'ft' ? 'm' : base) });
    assert.deepEqual(metric.rows.map(row => [row.length, row.est_load, row.operating_voltage]), [['100', '34', '480'], ['32.8083989501', '20', '480']]);
  });

  it('says what it could not read instead of guessing', () => {
    const { rows, notes } = parsePastedRows('P-1\tA\tB\t9 mm\tCopper\t1\tabout 100\t20\t480', columns);
    assert.deepEqual(rows[0], { tag: 'P-1', from_tag: 'A', to_tag: 'B', conductor_material: 'Copper', parallel_count: '1', est_load: '20', operating_voltage: '480' });
    assert.equal(notes.length, 2);
    assert.match(notes[1], /“about 100” isn’t a number for length/);
  });

  it('counts a row only once something was typed', () => {
    assert.equal(isFilled({ phases: '3', conductor_material: 'Copper', parallel_count: '1' }, columns), false);
    assert.equal(isFilled({ phases: '3', length: '20' }, columns), true);
  });
});

it('adds only new, tagged cables to the Cable Schedule', () => {
  const { add, already, untagged, twice } = cablesToAdd([{ tag: 'A', length: 10, est_load: null }, { tag: 'cbl-1' }, { tag: '' }, { tag: 'a' }], [{ cable_tag: 'CBL-1' }]);
  assert.deepEqual(add, [{ tag: 'A', length: 10 }]);
  assert.deepEqual([already, untagged, twice], [['cbl-1'], 1, ['a']]);
});
