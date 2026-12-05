import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import * as XLSX from 'xlsx';
import { baseTccId, buildManifest, parseDated, ratingNumber, scanWorkbook, statedCurrentTolerance } from '../scripts/buildScTccCandidates.mjs';
import { importFromManifest } from '../scripts/importManufacturerCurves.mjs';

// Every workbook here is synthetic: an S&C-style layout with invented values, never S&C's data.
function writeWorkbook(dir, file, { titles, labels, header = 'Current', columns, origin = 'A1', sheetName = 'SYN' }) {
  const rows = [...titles.map(text => [null, text]), [], labels, columns.map((_, index) => (index === 0 ? null : index % 2 === 1 ? header : 'Time'))];
  const length = Math.max(...columns.map(column => column.length));
  for (let row = 0; row < length; row += 1) rows.push(columns.map(column => column[row] ?? null));
  const sheet = XLSX.utils.aoa_to_sheet([]);
  XLSX.utils.sheet_add_aoa(sheet, rows, { origin });
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, sheetName);
  fs.writeFileSync(path.join(dir, file), XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }));
}

const fixture = (origin = 'A1') => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-tcc-'));
  const meltTitles = ['S&C Power Fuses - Types SYN-1 and SYN-2', 'Standard Speed (TCC 900-2)', 'Minimum Melting Time-Current Characteristic Curves Dated July 14, 2015', 'Tolerance in Terms of Current:', 'Plus 10% for fuse units rated 10E thru 400E', 'Plus 20% for fuse units rated 3E'];
  const clearTitles = ['S&C Power Fuses - Type SYN-1 (14.4 kV)', 'Standard Speed (TCC 900-2-2)', 'Total Clearing Time-Current Characteristic Curves Dated August 29, 1988', 'Tolerance: Curves are plotted to maximum test points.  All variations are minus.'];
  const melt25 = [[50, 100, 200, 1000], [40, 4, 0.5, 0.01]];
  const clear25 = [[60, 150, 1000], [600, 3, 0.03]];
  // columns: a blank first column, then a Current and a Time column per rating, with the label row above
  writeWorkbook(dir, 'tcc-number-900-2.xlsx', { titles: meltTitles, labels: [null, '3E', null, '25E', null], columns: [[], [30, 60, 90], [200, 2, 0.3], melt25[0], melt25[1]].slice(0, 5), origin });
  writeWorkbook(dir, 'tcc-number-900-2-2.xlsx', { titles: clearTitles, labels: [null, '25E', null, '2-50E', null], columns: [[], clear25[0], clear25[1], [70, 160], [90, 6]], origin });
  writeWorkbook(dir, 'tcc-number-901-4.xlsx', { titles: ['S&C Fault Fiter Electronic Power Fuses', 'Control Module (TCC 901-4)', 'Total Clearing Time-Current Characteristic Curves'], labels: [null, '1', null], columns: [[], [1, 2], [3, 4]], origin });
  writeWorkbook(dir, 'tcc-number-902-2.xlsx', { titles: ['S&C Power Fuses - Type SYN-3', 'Standard Speed (TCC 902-2)', 'Something Else Entirely'], labels: [null, '5E', null], columns: [[], [1, 2], [3, 4]], origin });
  return dir;
};

function writeRows(dir, file, rows) {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), 'SYN');
  fs.writeFileSync(path.join(dir, file), XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }));
}

describe('S&C sheets that lay out ratings differently', () => {
  const titles = [[null, 'S&C Power Fuses - Type SYN-4 (3E thru 5E)'], [null, 'Standard Speed (TCC 903-4-2)'], [null, 'Total Clearing Time-Current Characteristic Curves Dated March 18, 1985'], []];
  const header = [null, 'Current', 'Time', 'Current', 'Time'];
  const points = [[null, 100, 10, 200, 20], [null, 1000, 1, 2000, 2], [null, 10000, 0.1, 20000, 0.2]];
  const scan = rows => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-layout-'));
    try { writeRows(dir, 'tcc-number-903-4-2.xlsx', rows); return scanWorkbook(dir, 'tcc-number-903-4-2.xlsx'); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  };

  it('reads ratings from the row below the Current/Time heading', () => {
    const info = scan([...titles, header, [null, null, '3E', null, '5E'], ...points]);
    assert.deepEqual(info.ratings.map(item => [item.label, item.currentColumn, item.firstRow, item.lastRow, item.count]), [['3E', 'B', 7, 9, 3], ['5E', 'D', 7, 9, 3]]);
  });

  it('reads ratings written over the Time column, with stray spaces', () => {
    const info = scan([...titles, [null, null, '3E   ', null, '5E '], header, ...points]);
    assert.deepEqual(info.ratings.map(item => [item.label, item.firstRow, item.lastRow]), [['3E', 7, 9], ['5E', 7, 9]]);
  });

  it('does not take a data value for a rating when the sheet has no rating labels', () => {
    assert.match(scan([...titles, header, ...points]).skip, /no rating columns/);
  });

  it('skips a sheet whose curve has a zero or negative value', () => {
    const info = scan([...titles, [null, '4DR', null], header, [null, 100, 10], [null, -5, 1], [null, 1000, 0.1]]);
    assert.match(info.skip, /zero or negative/);
  });
});

describe('S&C ratings that carry a voltage range', () => {
  it('makes one record per range, matched to the melting column of the same ampere rating, with the range in the series', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-range-'));
    try {
      writeWorkbook(dir, 'tcc-number-905-2.xlsx', { titles: ['S&C Power Fuses - Type SYN-5 (4.8 and 14.4 kV)', 'Standard Speed (TCC 905-2)', 'Minimum Melting Time-Current Characteristic Curves Dated July 1, 2010', 'Tolerance in Terms of Current:', 'Plus 20%'], labels: [null, '1A', null], columns: [[], [2, 4, 8], [300, 30, 3]] });
      writeWorkbook(dir, 'tcc-number-905-2-4.xlsx', { titles: ['S&C Power Fuses - Type SYN-5 (4.8 and 14.4 kV)', 'Standard Speed (TCC 905-2-4)', 'Total Clearing Time-Current Characteristic Curves Dated July 1, 2010', 'Tolerance: Curves are plotted to maximum test points.  All variations are minus.'], labels: [null, '1 (4.8 kV)', null, '1 (14.4-25 kV)', null], columns: [[], [3, 6, 12], [400, 40, 4], [3.5, 7, 14], [450, 45, 5]] });
      const { manifest, skipped } = buildManifest(dir, { accessed: '2026-12-05' });
      assert.deepEqual(manifest.devices.map(device => device.series), ['Type SYN-5 (4.8 kV)', 'Type SYN-5 (14.4-25 kV)']);
      assert.deepEqual(manifest.devices.map(device => device.settings), [{ ampRating: 1, ratingLabel: '1' }, { ampRating: 1, ratingLabel: '1' }]);
      assert.ok(manifest.devices.every(device => device.profiles.some(profile => profile.role === 'melting')), 'the "1A" melting column is the same rating');
      assert.equal(skipped.filter(item => /voltage/.test(item.reason)).length, 0);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });

  it('still skips a label that is neither a plain rating nor a rating with a voltage range', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-range-'));
    try {
      writeWorkbook(dir, 'tcc-number-906-2-4.xlsx', { titles: ['S&C Power Fuses - Type SYN-6', 'Standard Speed (TCC 906-2-4)', 'Total Clearing Time-Current Characteristic Curves Dated July 1, 2010', 'Tolerance: x'], labels: [null, 'spare (see note)', null], columns: [[], [3, 6, 12], [400, 40, 4]] });
      const { manifest, skipped } = buildManifest(dir, { accessed: '2026-12-05' });
      assert.equal(manifest.devices.length, 0);
      assert.equal(skipped.length, 1);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});

describe('S&C workbook helpers', () => {
  it('reads dates, rating numbers and base TCC numbers', () => {
    assert.equal(parseDated('Minimum Melting Time-Current Characteristic Curves Dated July 14, 2015'), '2015-07-14');
    assert.equal(parseDated('Total Clearing ... Dated August 29, 1988'), '1988-08-29');
    assert.equal(parseDated('no date here'), null);
    assert.equal(ratingNumber('25E'), 25);
    assert.equal(ratingNumber('7 KSR'), 7);
    assert.equal(ratingNumber('2-250E'), null);
    assert.equal(baseTccId('153-2-2'), '153-2');
    assert.equal(baseTccId('119-1-5-1'), '119-1');
    assert.equal(baseTccId('123-6-2'), '123-6');
  });

  it('takes a tolerance percentage only from the manufacturer\'s own sentence, never inferred', () => {
    const text = 'Tolerance in Terms of Current: Plus 10% for fuse units rated 10E thru 400E Plus 15% for fuse units rated 5E thru 7E Plus 20% for fuse units rated 3E';
    assert.equal(statedCurrentTolerance(text, '25E'), 10);
    assert.equal(statedCurrentTolerance(text, '7E'), 15);
    assert.equal(statedCurrentTolerance(text, '3E'), null, 'a single-rating clause with no range is not guessed');
    assert.equal(statedCurrentTolerance(text, '2-250E'), null, 'a compound label is not guessed');
    assert.equal(statedCurrentTolerance(text, '1E'), null, 'a rating the statement does not cover');
    assert.equal(statedCurrentTolerance('Tolerance in Terms of Current: Plus 10%', '200E'), 10, 'one percentage with no ranges applies to all');
    assert.equal(statedCurrentTolerance('Curves are plotted to maximum test points. All variations are minus.', '25E'), null);
  });
});

describe('S&C workbook scan and import', () => {
  for (const origin of ['A1', 'C4']) {
    it(`finds the curve columns, titles, date and tolerance with the sheet range starting at ${origin}`, () => {
      const dir = fixture(origin);
      try {
        const scan = scanWorkbook(dir, 'tcc-number-900-2.xlsx');
        assert.equal(scan.skip, null);
        assert.equal(scan.kind, 'melting');
        assert.equal(scan.date, '2015-07-14');
        assert.match(scan.tolerance, /Plus 10% for fuse units rated 10E thru 400E/);
        assert.deepEqual(scan.ratings.map(rating => rating.label), ['3E', '25E']);
        const melt = scan.ratings.find(rating => rating.label === '25E');
        assert.equal(melt.count, 4);
        // the worksheet's own cell addresses, whatever the used range
        const shift = origin === 'C4' ? { column: 2, row: 3 } : { column: 0, row: 0 };
        assert.equal(melt.currentColumn, XLSX.utils.encode_col(3 + shift.column));
        assert.equal(melt.firstRow, 10 + shift.row);
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });
  }

  it('skips what it cannot read with confidence, and says why', () => {
    const dir = fixture();
    try {
      assert.match(scanWorkbook(dir, 'tcc-number-901-4.xlsx').skip, /not a power-fuse or Positrol/);
      assert.match(scanWorkbook(dir, 'tcc-number-902-2.xlsx').skip, /not a minimum-melting or total-clearing/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('pairs each total-clearing table with its minimum-melting table and produces valid candidates', () => {
    const dir = fixture();
    try {
      const { manifest, skipped } = buildManifest(dir, { accessed: '2026-12-04' });
      manifest.devices.forEach(device => { device.tolerance = { profileSemantics: device.tolerance }; });
      assert.deepEqual(manifest.devices.map(device => device.id), ['sc_tcc_900_2_2_25e', 'sc_tcc_900_2_2_2_50e']);
      assert.ok(skipped.some(item => item.id === '901-4'));
      const result = importFromManifest(manifest, dir);
      assert.deepEqual(result.issues.filter(item => item.level === 'error'), []);
      assert.deepEqual(result.schemaErrors, []);
      assert.deepEqual(result.validation?.errors, []);
      const [paired, clearingOnly] = result.batch.records;
      assert.equal(paired.curveProfiles.length, 2, '25E has a minimum-melting column to pair');
      assert.equal(clearingOnly.curveProfiles.length, 1, '2-50E has none, so it is clearing only');
      assert.equal(paired.researchStatus, 'candidate');
      assert.equal(paired.libraryStatus, 'screening');
      assert.equal(paired.review.reviewer, null);
      assert.equal(paired.name, 'S&C Type SYN-1 (14.4 kV) 25E Standard Speed (TCC 900-2-2)');
      const melt = paired.tolerance.profileSemantics.find(entry => entry.profileId.endsWith('minimum_melting'));
      assert.equal(melt.variationPercent, 10, 'taken from the stated "Plus 10% ... 10E thru 400E"');
      assert.match(melt.notes, /Plus 10% for fuse units rated 10E thru 400E/);
      const clearing = paired.tolerance.profileSemantics.find(entry => entry.profileId.endsWith('total_clearing'));
      assert.deepEqual([clearing.plottedBoundary, clearing.variationDirection, clearing.variationPercent], ['maximum_test_points', 'minus', null]);
      assert.deepEqual(clearingOnly.tolerance.profileSemantics.map(entry => entry.variationPercent), [null]);
      assert.equal(paired.curveEvidence.sourceId.startsWith('sc_tcc_900_2'), true);
      // a record cites only the documents it uses, plus the U.S. availability page
      assert.deepEqual(paired.sourceDocuments.map(source => source.id).sort(), ['sc_tcc_900_2_2_xlsx', 'sc_tcc_900_2_xlsx', 'sc_tcc_index']);
      assert.deepEqual(clearingOnly.sourceDocuments.map(source => source.id).sort(), ['sc_tcc_900_2_2_xlsx', 'sc_tcc_index']);
      assert.ok(paired.missingForProduction.includes('independent engineering review'));
      assert.ok(paired.missingForProduction.includes('exact catalog number or trip-unit model'), 'no catalog number was invented');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
