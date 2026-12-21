import assert from 'node:assert/strict';
import test from 'node:test';
import nec from '../codes/necTables.js';
import { NEC_AMPACITY_TABLE } from '../analysis/autoSize.mjs';
import { sizeConductor, calculateAmpacity, summarizeCable } from '../sizing.js';

function tableKey(size) {
  return size.replace(/#/, '').replace(/\s*(AWG|kcmil)/i, '').trim();
}

test('NEC ampacity table matches NEC_AMPACITY_TABLE row for row', () => {
  for (const row of NEC_AMPACITY_TABLE) {
    const key = tableKey(row.size);
    assert.deepEqual(nec.ampacity.cu[key], { 60: row.cu60, 75: row.cu75, 90: row.cu90 }, `Cu ${row.size}`);
    if (row.al60 == null) {
      assert.equal(nec.ampacity.al[key], undefined, `no Al ${row.size} row`);
    } else {
      assert.deepEqual(nec.ampacity.al[key], { 60: row.al60, 75: row.al75, 90: row.al90 }, `Al ${row.size}`);
    }
  }
  assert.equal(Object.keys(nec.ampacity.cu).length, NEC_AMPACITY_TABLE.length);
});

test('NEC Table 310.16 small-conductor values', () => {
  assert.deepEqual(nec.ampacity.cu['14'], { 60: 15, 75: 20, 90: 25 });
  assert.deepEqual(nec.ampacity.cu['12'], { 60: 20, 75: 25, 90: 30 });
  assert.deepEqual(nec.ampacity.al['12'], { 60: 15, 75: 20, 90: 25 });
  assert.equal(nec.ampacity.cu['500'][60], 320);
});

test('13 A continuous load on 60 C conductor needs #12, not #14', () => {
  const r = sizeConductor({ current: 13, voltage: 120, phases: 1 }, { insulation_rating: 60 });
  assert.equal(r.size, '#12 AWG');
  assert.equal(r.ampacity, 20);
});

test('22 A load on a 100 A-or-less circuit is limited to the 60 C column (NEC 110.14(C)(1)(a))', () => {
  const r = sizeConductor({ current: 22, voltage: 480, phases: 3 }, { insulation_rating: 75 });
  assert.equal(r.size, '#10 AWG');
  assert.equal(r.report.terminalRating, 60);
});

test('90 C conductor is capped at the 75 C terminal column above 100 A', () => {
  const r = sizeConductor({ current: 100, voltage: 480, phases: 3 }, {});
  // 125 A required: #2 is 130 A at 90 C but only 115 A at 75 C.
  assert.equal(r.size, '#1 AWG');
  assert.equal(r.report.terminalRating, 75);
  assert.equal(r.ampacity, 130);
});

test('a stated 90 C terminal rating lifts the cap', () => {
  const r = sizeConductor({ current: 100, voltage: 480, phases: 3 }, { terminal_rating: 90 });
  assert.equal(r.size, '#2 AWG');
});

test('terminal cap uses the uncorrected terminal column even when ambient correction raises ampacity', () => {
  const r = sizeConductor({ current: 100, voltage: 480, phases: 3 }, { ambient: 20, terminal_rating: 90 });
  assert.equal(r.size, '#2 AWG');
  assert.equal(r.ampacity, 130);
});

test('ambients below 30 C use the NEC correction factors instead of being rejected', () => {
  const r = sizeConductor({ current: 20, voltage: 480, phases: 3 }, { ambient: 20 });
  assert.equal(r.violation, null);
  assert.equal(r.report.tempFactor, 1.08);
  const cold = sizeConductor({ current: 20, voltage: 480, phases: 3 }, { ambient: -10 });
  assert.equal(cold.report.tempFactor, 1.15);
});

test('60 C conductors are not allowed above 55 C ambient', () => {
  const r = sizeConductor({ current: 20, voltage: 480, phases: 3 }, { ambient: 58, insulation_rating: 60 });
  assert.equal(r.size, null);
  assert.ok(r.violation);
  assert.equal(calculateAmpacity({ conductor_size: '#10 AWG', insulation_rating: 90 }, { ambient: 58 }), 40 * 0.71);
});

test('calculateAmpacity uses the corrected #12 Cu value', () => {
  assert.equal(calculateAmpacity({ conductor_size: '#12 AWG', insulation_rating: 90 }, {}), 30);
});

test('an OCPD over 100 A selects the 75 C terminal column for a small load', () => {
  const r = sizeConductor({ current: 80, voltage: 480, phases: 3 }, { insulation_rating: 75, ocpd_rating: 110 });
  // 100 A required: #3 (100 A at 75 C) carries the load but NEC 240.4(B) only
  // lets it take a 100 A device, so the 110 A OCPD needs #2 (115 A at 75 C).
  // In the 60 C column #2 would be 95 A and #1 would be needed.
  assert.equal(r.report.terminalRating, 75);
  assert.equal(r.size, '#2 AWG');
  assert.equal(r.report.governingRule, 'NEC 240.4(B)');
});

test('summarizeCable passes the Cable Schedule terminal temperature through', () => {
  const r = summarizeCable({ tag: 'C-1', est_load: 100, operating_voltage: 480, phases: 3, conductor_size: '#2 AWG', terminal_temp_rating: 90 });
  assert.equal(r.requiredSize, '#2 AWG');
});

test('summarizeCable ignores a neutral label when counting phases', () => {
  const r = summarizeCable({ tag: 'C-N', est_load: 40, operating_voltage: 480, phases: 'A,B,C,N', conductor_size: '#8 AWG', length: 100 });
  assert.notEqual(r.selectedVoltageDrop, null);
  assert.equal(r.violation, null);
});
