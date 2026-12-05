import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { describe, it } from 'node:test';
import * as XLSX from 'xlsx';
import { buildCandidateBatch } from '../analysis/curveImport.mjs';
import { importFromManifest, parseArgs } from '../scripts/importManufacturerCurves.mjs';
import { readCsvPoints, readWorksheetPoints } from '../utils/curveTableReader.mjs';

// Every device here is synthetic: invented ids and points, never a manufacturer's data.
const CSV = [
  'rating,profile,current_A,time_s',
  '25E,melt,50,40', '25E,melt,100,4', '25E,melt,200,0.5', '25E,melt,200,0.2', '25E,melt,1000,0.01',
  '25E,clear,60,600', '25E,clear,150,3', '25E,clear,150,5', '25E,clear,1000,0.03'
].join('\n');

const evidence = (representation, extra = {}) => ({
  document: 'Synthetic TCC', date: '2026-01-01', curveNumber: 'T-1', page: '1', representation,
  extractionMethod: 'csv transcription', sourceId: 'test_tcc', referenceAmbientC: 25, ...extra
});
const manifest = (overrides = {}) => ({
  schemaVersion: 1,
  purpose: 'protective_device_curve_import',
  researchedOn: '2026-12-04',
  scope: 'Synthetic test fixture',
  sourceDocuments: [{ id: 'test_tcc', sourceType: 'manufacturer', purposes: ['curve_data', 'technical_data', 'lifecycle', 'market_prevalence'], publisher: 'Test Maker', title: 'Synthetic TCC', url: 'https://example.invalid/tcc', accessedOn: '2026-12-04', documentNumber: 'T-1', date: '2026-01-01', page: '1', notes: 'Synthetic fixture.' }],
  tables: { curves: { file: 'curves.csv', currentUnit: 'A', timeUnit: 's', columns: { current: 'current_A', time: 'time_s' } } },
  common: { type: 'fuse', subtype: 'synthetic_test_fuse', voltageClass: 'LV', vendor: 'Test Maker', manufacturer: 'Test Maker', series: 'Synthetic', lifecycleStatus: 'current', ratedVoltageVac: 600, poles: [1], frequencyHz: [60] },
  devices: [{
    id: 'test_fuse_25e', name: 'Synthetic 25E test fuse', catalogNumber: 'T-25E', continuousCurrentA: 25, settings: { ampRating: 25 },
    profiles: [
      { id: 'test_25e_melt', name: 'melt', role: 'melting', table: 'curves', where: { rating: '25E', profile: 'melt' }, operationalBoundary: 'lower', evidence: evidence('minimum_melt') },
      { id: 'test_25e_clear', name: 'clear', role: 'clearing', table: 'curves', where: { rating: '25E', profile: 'clear' }, operationalBoundary: 'upper', evidence: evidence('total_clearing') }
    ]
  }],
  ...overrides
});
const csvReader = (text = CSV) => ({ profile, table }) => readCsvPoints(text, { columns: profile.columns || table.columns, where: profile.where, label: 'curves.csv' });
const errorsOf = result => result.issues.filter(item => item.level === 'error').map(item => `${item.path}: ${item.message}`);

describe('Curve table reader', () => {
  it('reads CSV rows with a filter and names the row of a bad cell', () => {
    const good = readCsvPoints(CSV, { columns: { current: 'current_A', time: 'time_s' }, where: { rating: '25E', profile: 'melt' }, label: 'curves.csv' });
    assert.equal(good.points.length, 5);
    assert.equal(good.range, 'curves.csv rows 2-6 (rating=25E, profile=melt)');
    const bad = readCsvPoints(CSV.replace('100,4', '1e2x,4'), { columns: { current: 'current_A', time: 'time_s' }, where: { profile: 'melt' } });
    assert.match(bad.errors[0], /CSV row 3, column "current_A": "1e2x" is not a number/);
    assert.match(readCsvPoints(CSV, { columns: { current: 'amps', time: 'time_s' } }).errors[0], /no column "amps"/);
    assert.match(readCsvPoints(CSV, { columns: { current: 'current_A', time: 'time_s' }, where: { rating: '99E' } }).errors[0], /No CSV rows matched/);
  });

  it('reads a worksheet range and names the cell of a bad value', () => {
    const sheet = XLSX.utils.aoa_to_sheet([['I', 't'], [10, 100], [20, 10], [40, 1]]);
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, 'Curve');
    const data = XLSX.write(book, { type: 'array', bookType: 'xlsx' });
    const read = readWorksheetPoints(data, { sheet: 'Curve', currentColumn: 'A', timeColumn: 'B', firstRow: 2, lastRow: 4 });
    assert.deepEqual(read.points.map(point => [point.current, point.time]), [[10, 100], [20, 10], [40, 1]]);
    assert.equal(read.range, 'Curve!A2:B4');
    assert.match(readWorksheetPoints(data, { sheet: 'Curve', currentColumn: 'A', timeColumn: 'B', firstRow: 2, lastRow: 6 }).errors[0], /Curve!A5/);
    assert.match(readWorksheetPoints(data, { sheet: 'Nope', currentColumn: 'A', timeColumn: 'B', firstRow: 2, lastRow: 4 }).errors[0], /no sheet "Nope"/);
  });
});

describe('Candidate batch builder', () => {
  it('keeps every source point, records its origin, and runs automated spot checks', () => {
    const result = buildCandidateBatch(manifest(), csvReader());
    assert.deepEqual(errorsOf(result), []);
    const record = result.batch.records[0];
    assert.equal(record.curveProfiles.length, 2);
    assert.equal(record.curveProfiles[0].curve.length, 5, 'duplicate-current points are kept');
    assert.deepEqual(record.curveProfiles[0].curve[2], { current: 200, time: 0.5 });
    assert.equal(record.curveProfiles[0].settings.sourceRange, 'curves.csv rows 2-6 (rating=25E, profile=melt)');
    assert.equal(record.curveProfiles[0].settings.duplicateCurrentPolicy, 'select shortest time');
    assert.equal(record.curveProfiles[1].settings.duplicateCurrentPolicy, 'select longest time');
    assert.equal(record.curveValidation.spotChecks.length, 6);
    assert.ok(record.curveValidation.spotChecks.every(check => check.relativeError === 0));
    assert.equal(record.curveReduction.method, 'none_full_source_geometry');
    assert.deepEqual(record.fieldSources['/curveProfiles'], ['test_tcc']);
    assert.equal(record.fieldStatus['/curveProfiles'], 'verified');
    assert.equal(record.fieldStatus['/curve'], 'not_applicable');
  });

  it('is always a screening candidate with no reviewer, and lists the independent review as missing', () => {
    const record = buildCandidateBatch(manifest(), csvReader()).batch.records[0];
    assert.equal(record.researchStatus, 'candidate');
    assert.equal(record.libraryStatus, 'screening');
    assert.deepEqual(record.review.reviewer, null);
    assert.equal(record.review.reviewedOn, null);
    assert.ok(record.missingForProduction.includes('independent engineering review'));
    assert.ok(record.missingForProduction.includes('voltage-specific interrupting ratings'), 'nothing was invented to fill the gaps');
    assert.deepEqual(record.interruptingRatings, []);
    assert.equal(record.catalogNumber, 'T-25E');
  });

  it('lists on each record only the source documents it cites', () => {
    const m = manifest();
    m.sourceDocuments.push({ ...m.sourceDocuments[0], id: 'unused_source', url: 'https://example.invalid/unused' });
    m.sourceDocuments.push({ ...m.sourceDocuments[0], id: 'listed_source', url: 'https://example.invalid/listed' });
    m.devices[0].sourceDocumentIds = ['listed_source'];
    const record = buildCandidateBatch(m, csvReader()).batch.records[0];
    assert.deepEqual(record.sourceDocuments.map(source => source.id).sort(), ['listed_source', 'test_tcc']);
    assert.deepEqual(record.sourceUrls.sort(), ['https://example.invalid/listed', 'https://example.invalid/tcc']);
    assert.equal('sourceDocumentIds' in record, false, 'the helper list is not kept on the record');
  });

  it('refuses to let a manifest set any review-owned field', () => {
    for (const field of ['researchStatus', 'libraryStatus', 'review', 'lastVerified', 'missingForProduction']) {
      const result = buildCandidateBatch(manifest({ common: { ...manifest().common, [field]: 'x' } }), csvReader());
      assert.equal(result.ok, false, field);
      assert.match(errorsOf(result).join('\n'), new RegExp(`${field} is set only by a qualified human review`));
    }
    const onDevice = manifest();
    onDevice.devices[0].libraryStatus = 'calculation_ready';
    assert.match(errorsOf(buildCandidateBatch(onDevice, csvReader())).join('\n'), /libraryStatus is set only by a qualified human review/);
  });

  it('converts units and says so in the scaling basis', () => {
    const csv = 'rating,profile,current_kA,time_ms\n25E,melt,0.05,40000\n25E,melt,0.1,4000\n';
    const m = manifest({ tables: { curves: { file: 'c.csv', currentUnit: 'kA', timeUnit: 'ms', columns: { current: 'current_kA', time: 'time_ms' } } } });
    m.devices[0].profiles = [m.devices[0].profiles[0]];
    const record = buildCandidateBatch(m, csvReader(csv)).batch.records[0];
    assert.deepEqual(record.curveProfiles[0].curve, [{ current: 50, time: 40 }, { current: 100, time: 4 }]);
    assert.match(record.curveProfiles[0].curveEvidence.scalingBasis, /Converted current from kA to A \(x1000\) and time from ms to s \(x0.001\)/);
    assert.equal(record.curveProfiles[0].curveEvidence.currentUnit, 'A');
  });

  it('rejects missing evidence, an unknown source, a missing boundary and too few points', () => {
    const m = manifest();
    delete m.devices[0].profiles[0].evidence.curveNumber;
    m.devices[0].profiles[1].evidence.sourceId = 'not_listed';
    delete m.devices[0].profiles[1].operationalBoundary;
    const result = buildCandidateBatch(m, csvReader());
    const text = errorsOf(result).join('\n');
    assert.match(text, /evidence\.curveNumber/);
    assert.match(text, /"not_listed" is not one of the manifest's source documents/);
    assert.match(text, /"lower" or "upper" operational boundary/);
    assert.equal(result.batch, null, 'nothing is produced from a manifest with errors');
    const few = buildCandidateBatch(manifest(), csvReader('rating,profile,current_A,time_s\n25E,melt,50,40\n25E,clear,60,600\n25E,clear,70,500\n'));
    assert.match(errorsOf(few).join('\n'), /a curve needs at least two points \(found 1\)/);
  });

  it('rejects a verified field with no source document, and a tolerance for a profile the device does not have', () => {
    const m = manifest();
    m.common.fieldStatus = { '/series': 'verified' };
    assert.match(errorsOf(buildCandidateBatch(m, csvReader())).join('\n'), /\/series is marked verified but has no source document/);
    const t = manifest();
    t.devices[0].tolerance = { profileSemantics: [{ profileId: 'other', plottedBoundary: 'minimum_test_points', variationAxis: 'current', variationDirection: 'plus', variationPercent: 10, operationalBoundary: 'lower', sourceId: 'test_tcc', notes: 'x' }] };
    assert.match(errorsOf(buildCandidateBatch(t, csvReader())).join('\n'), /names profile "other"/);
  });

  it('flags non-positive points and warns when the source order is not ascending in current', () => {
    const bad = buildCandidateBatch(manifest(), csvReader(CSV.replace('50,40', '50,0')));
    assert.match(errorsOf(bad).join('\n'), /must have a positive current and time/);
    const unsorted = buildCandidateBatch(manifest(), csvReader(CSV.replace('25E,melt,100,4\n', '').replace('25E,melt,50,40', '25E,melt,300,1')));
    assert.ok(unsorted.issues.some(item => item.level === 'warning' && /not ascending/.test(item.message)));
  });

  it('rejects duplicate device and profile ids and a wrong manifest header', () => {
    const twice = manifest();
    twice.devices.push(structuredClone(twice.devices[0]));
    assert.match(errorsOf(buildCandidateBatch(twice, csvReader())).join('\n'), /Duplicate device id/);
    assert.equal(buildCandidateBatch({ schemaVersion: 2 }, csvReader()).ok, false);
  });
});

describe('Importer command', () => {
  it('produces a batch the repository\'s own schema and research validator accept', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'curve-import-'));
    try {
      fs.writeFileSync(path.join(dir, 'curves.csv'), CSV);
      fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest()));
      const result = importFromManifest(JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')), dir);
      assert.deepEqual(result.issues.filter(item => item.level === 'error'), []);
      assert.deepEqual(result.schemaErrors, []);
      assert.deepEqual(result.validation?.errors, []);
      assert.equal(result.ok, true);

      const out = path.join(dir, 'out.json');
      const output = execFileSync(process.execPath, ['scripts/importManufacturerCurves.mjs', '--manifest', path.join(dir, 'manifest.json'), '--out', out], { encoding: 'utf8' });
      assert.match(output, /Wrote 1 candidate records \(screening, no reviewer\)/);
      assert.equal(JSON.parse(fs.readFileSync(out, 'utf8')).records[0].libraryStatus, 'screening');
      execFileSync(process.execPath, ['scripts/validateProtectiveDevices.mjs', '--research', out], { encoding: 'utf8' });
      const dry = execFileSync(process.execPath, ['scripts/promoteProtectiveDeviceCandidates.mjs', '--input', out], { encoding: 'utf8' });
      assert.match(dry, /Prepared 1 screening candidates/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('writes nothing and exits non-zero when the manifest has errors', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'curve-import-'));
    try {
      fs.writeFileSync(path.join(dir, 'curves.csv'), CSV);
      const broken = manifest();
      delete broken.devices[0].profiles[0].evidence.page;
      fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(broken));
      const out = path.join(dir, 'out.json');
      let status = 0;
      let stdout = '';
      try {
        execFileSync(process.execPath, ['scripts/importManufacturerCurves.mjs', '--manifest', path.join(dir, 'manifest.json'), '--out', out], { encoding: 'utf8' });
      } catch (error) {
        status = /** @type {any} */ (error).status;
        stdout = String(/** @type {any} */ (error).stdout);
      }
      assert.equal(status, 1);
      assert.match(stdout, /evidence\.page/);
      assert.match(stdout, /Nothing was written/);
      assert.equal(fs.existsSync(out), false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('parses its arguments', () => {
    assert.deepEqual(parseArgs(['--manifest', 'a.json', '--check']).check, true);
    assert.throws(() => parseArgs([]), /--manifest <file> is required/);
    assert.throws(() => parseArgs(['--manifest']), /requires a path/);
    assert.throws(() => parseArgs(['--manifest', 'a.json', '--wat']), /Unknown argument/);
  });
});
