/**
 * Cable Tray Fill reads the Cable Schedule's voltage rating, so cables over
 * 2000 V are checked with NEC 392.22(C) and not the 392.22(A) area tables.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { evaluateTrayFill } from '../analysis/trayFill.mjs';
import { trayFillRowFromCable } from '../src/tray-fill/scheduleCableRow.mjs';

function describe(name, fn) { console.log(name); fn(); }
function it(name, fn) {
  try { fn(); console.log('  ✓', name); }
  catch (error) { console.error('  ✗', name, error.message || error); process.exitCode = 1; }
}

const TRAY = { tray_id: 'TR-1', tray_type: 'ladder', inside_width: 12, tray_depth: 4 };

// A Cable Schedule record as stored.
const scheduleCable = (index, extra = {}) => ({
  tag: `MV-${index}`,
  cable_type: 'Power',
  conductors: 3,
  conductor_size: '2/0 AWG',
  cable_rating: 15000,
  operating_voltage: 13800,
  cable_od: 1.0,
  weight: 2.5,
  raceway_ids: ['TR-1'],
  ...extra,
});

// The shape Draw Tray builds from a row's inputs.
const drawn = row => ({
  tag: row.tag,
  cableType: row.cableType,
  count: parseInt(row.count, 10),
  size: row.size,
  rating: parseFloat(row.rating),
  cable_rating: parseFloat(row.rating),
  voltage: parseFloat(row.voltage),
  OD: parseFloat(row.od),
  weight: parseFloat(row.weight),
  zone: row.zone,
  parallelCount: row.parallelCount,
});

const evaluate = cables => evaluateTrayFill(TRAY, cables.map(trayFillRowFromCable).map(drawn));

describe('trayFillRowFromCable', () => {
  it('fails 14 schedule cables rated 15 kV, 1.0 in OD, in a 12 in ladder tray', () => {
    // 392.22(C): 14 x 1.0 in = 14.0 in of diameters / 12 in width = 116.67 %.
    // The 392.22(A)(1)(b) area rule would give 14 x pi/4 / 14.0 in2 = 78.5 %, a pass.
    const result = evaluate(Array.from({ length: 14 }, (_, i) => scheduleCable(i + 1)));
    assert.equal(result.status, 'fail');
    assert.equal(result.clause, '392.22(C)');
    assert.equal(result.used.cableDiameterIn, 14);
    assert.ok(Math.abs(result.utilizationPercent - 14 / 12 * 100) < 1e-9);
  });

  it('reads the schedule names, the older names, and a rating typed with units', () => {
    assert.equal(trayFillRowFromCable(scheduleCable(1)).rating, 15000);
    assert.equal(trayFillRowFromCable(scheduleCable(1)).voltage, 13800);
    const legacy = trayFillRowFromCable({ tag: 'A', rating: 5000, voltage: 4160 });
    assert.equal(legacy.rating, 5000);
    assert.equal(legacy.voltage, 4160);
    const typed = trayFillRowFromCable({ tag: 'B', cable_rating: '15 kV', operating_voltage: '13.8kV' });
    assert.equal(typed.rating, 15000);
    assert.equal(typed.voltage, 13800);
  });

  it('uses the schedule rating when a record carries both names', () => {
    assert.equal(trayFillRowFromCable({ rating: 600, cable_rating: 15000 }).rating, 15000);
    // An empty schedule field does not hide an older value.
    assert.equal(trayFillRowFromCable({ rating: 600, cable_rating: '' }).rating, 600);
  });

  it('leaves a missing rating blank instead of taking the operating voltage', () => {
    const row = trayFillRowFromCable(scheduleCable(1, { cable_rating: undefined }));
    assert.equal(row.rating, '');
    assert.equal(row.voltage, 13800);
  });

  it('keeps the other row fields', () => {
    assert.deepEqual(trayFillRowFromCable(scheduleCable(3, { parallel_count: 2, cable_zone: 2, circuit_group: 4 })), {
      tag: 'MV-3', cableType: 'Power', count: 3, size: '2/0 AWG', rating: 15000, voltage: 13800,
      od: '1.00', parallelCount: 2, weight: '2.5', zone: 2, circuitGroup: 4,
    });
  });

  it('still passes the same cables at 600 V under the area rule', () => {
    const result = evaluate(Array.from({ length: 14 }, (_, i) => scheduleCable(i + 1, { cable_rating: 600, operating_voltage: 480 })));
    assert.equal(result.status, 'pass');
    assert.equal(result.clause, '392.22(A)(1)(b)');
  });
});

describe('Cable Tray Fill page', () => {
  it('builds its rows with the shared mapper', () => {
    const page = readFileSync(new URL('../src/pages/cabletrayfill.js', import.meta.url), 'utf8');
    assert.match(page, /table\.set\(list\.map\(cable => \{ const row = trayFillRowFromCable\(cable\);/);
  });
});
