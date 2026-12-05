// Builds research candidates from S&C Electric's published TCC workbooks (the Excel files on
// https://www.sandc.com/en/support/time-current-characteristic-curves/) using the curve importer.
//
//   node scripts/buildScTccCandidates.mjs --source-dir <folder with the tcc-number-*.xlsx files>
//        --accessed YYYY-MM-DD [--out <candidates.json>] [--report <report.json>]
//
// The workbooks are S&C's, so they are not stored in this repository: download them from the page
// above into a folder and point --source-dir at it. The script reads each workbook's own title rows
// (family, speed, curve kind, date, tolerance statement) and rating columns, pairs each total-clearing
// workbook with its minimum-melting workbook by TCC number, and writes one candidate per rating. It does
// not guess: a workbook it cannot read with confidence is skipped and listed with the reason.
// Records are screening candidates with no reviewer (see docs/protective-device-curve-import.md).

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as XLSX from 'xlsx';

import { importFromManifest } from './importManufacturerCurves.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE_URL = 'https://www.sandc.com/globalassets/sac-electric/documents/public---documents/sales-manual-library---external-view/';
const INDEX_URL = 'https://www.sandc.com/en/support/time-current-characteristic-curves/';
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const slug = value => String(value).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

/** "Dated July 14, 2015" -> "2015-07-14" (null when the sheet states no date). */
export function parseDated(text) {
  const match = /Dated\s+([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})/i.exec(text || '');
  if (!match) return null;
  const month = MONTHS.indexOf(match[1].toLowerCase()) + 1;
  return month ? `${match[3]}-${String(month).padStart(2, '0')}-${String(Number(match[2])).padStart(2, '0')}` : null;
}

/** The numeric part of a rating label such as "25E" or "7 KSR"; null for "2-250E" or other compound labels. */
export function ratingNumber(label) {
  const match = /^(\d+(?:\.\d+)?)\s?[A-Za-z]*$/.exec(String(label).trim());
  return match ? Number(match[1]) : null;
}

/**
 * The tolerance percentage S&C states for a rating, read from its own sentence ("Plus 10% for fuse units
 * rated 10E thru 400E"). A statement with one percentage and no rating ranges applies to every rating.
 * Returns null when the rating is not covered or is a compound label: nothing is inferred.
 */
export function statedCurrentTolerance(text, label) {
  const ranged = [...String(text).matchAll(/Plus\s+(\d+(?:\.\d+)?)\s*%\s+for\s+[a-z ]*?rated\s+(\d+)\s*[A-Za-z.]*\s+thru\s+(\d+)/gi)];
  const number = ratingNumber(label);
  if (ranged.length) {
    if (number === null) return null;
    const hit = ranged.find(match => number >= Number(match[2]) && number <= Number(match[3]));
    return hit ? Number(hit[1]) : null;
  }
  const single = /Plus\s+(\d+(?:\.\d+)?)\s*%/i.exec(text);
  return single ? Number(single[1]) : null;
}

/**
 * Read one workbook's titles and curve columns.
 *
 * @param {string} dir
 * @param {string} file
 */
export function scanWorkbook(dir, file) {
  const id = file.replace(/^tcc-number-/, '').replace(/\.xlsx$/i, '');
  const info = { file, id, skip: null, titles: [], kind: null, date: null, tolerance: '', sheet: '', ratings: [] };
  const workbook = XLSX.read(fs.readFileSync(path.join(dir, file)), { type: 'buffer' });
  if (workbook.SheetNames.length !== 1) { info.skip = `${workbook.SheetNames.length} worksheets (one curve table per workbook is expected)`; return info; }
  info.sheet = workbook.SheetNames[0];
  const sheet = workbook.Sheets[info.sheet];
  // Anchor at A1: a sheet's used range can start lower or further right, and the row and column numbers
  // recorded for each curve must be the worksheet's own.
  const used = XLSX.utils.decode_range(sheet['!ref'] || 'A1');
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, blankrows: true, range: { s: { r: 0, c: 0 }, e: used.e } });
  const header = rows.findIndex(row => (row || []).some((value, column) => value === 'Current' && row[column + 1] === 'Time'));
  if (header < 1) { info.skip = 'no Current/Time column header'; return info; }
  const above = new Set();
  rows.slice(0, header).forEach(row => (row || []).forEach(value => { if (typeof value === 'string' && value.trim()) above.add(value.trim()); }));
  info.titles = [...above].filter(text => !/^Tolerance/i.test(text) && !/^(Plus|Curves are plotted)/i.test(text));
  const text = [...above].join(' | ');
  info.date = parseDated(text);
  info.tolerance = [...above].filter(item => /^Tolerance|^Plus\s|^Curves are plotted/i.test(item)).join(' ');
  info.kind = /Total Clearing/i.test(text) ? 'clearing' : /Minimum Melting/i.test(text) ? 'melting' : null;
  if (!info.kind) { info.skip = 'not a minimum-melting or total-clearing curve table'; return info; }
  if (!/S&C (Power Fuses|Positrol Fuse Links)/i.test(text)) { info.skip = 'not a power-fuse or Positrol fuse-link table (control-module and recloser curves are laid out differently)'; return info; }
  // Most sheets put each rating above its Current/Time heading. The standard-speed SM-4 and SM-5 sheets
  // (TCC 153-4) put it on the row below, over the Time column, with the points starting one row later.
  const labelsAbove = rows[header - 1] || [];
  const labelsBelow = rows[header + 1] || [];
  const names = rows[header] || [];
  // a label sits over the Current column or, in some sheets, over the Time column beside it
  const labelOf = (row, column) => (String(row[column] ?? '').trim() ? row[column] : row[column + 1]);
  const hasLabelAbove = names.some((value, column) => value === 'Current' && String(labelOf(labelsAbove, column) ?? '').trim());
  const labels = hasLabelAbove ? labelsAbove : labelsBelow;
  const dataStart = hasLabelAbove ? header + 1 : header + 2;
  names.forEach((value, column) => {
    if (value !== 'Current' || names[column + 1] !== 'Time') return;
    const label = hasLabelAbove ? labelOf(labels, column) : (labels[column + 1] ?? labels[column]);
    if (label === undefined || label === null || !String(label).trim()) return;
    // a label read from below must be text with a rating letter, not the first data value of a sheet that has none
    if (!hasLabelAbove && !(typeof label === 'string' && /[A-Za-z]/.test(label))) return;
    let last = dataStart;
    for (let row = dataStart; row < rows.length; row += 1) {
      const current = rows[row]?.[column];
      const time = rows[row]?.[column + 1];
      if (typeof current !== 'number' || typeof time !== 'number') break;
      if (current <= 0 || time <= 0) info.badValues = true;
      last = row + 1;
    }
    const count = last - dataStart;
    if (count >= 2) info.ratings.push({ label: String(label).trim(), currentColumn: XLSX.utils.encode_col(column), timeColumn: XLSX.utils.encode_col(column + 1), firstRow: dataStart + 1, lastRow: last, count });
  });
  if (!info.ratings.length) info.skip = 'no rating columns found';
  else if (info.badValues) info.skip = 'a curve has a zero or negative current or time, so the sheet is not a plain curve table';
  return info;
}

/** TCC number of the minimum-melting table a clearing table belongs to: 153-2-2 -> 153-2. */
export const baseTccId = id => id.split('-').slice(0, 2).join('-');

const LABEL_SHAPE = /^(?:2-)?\d+(?:\.\d+)?\s?(?:E|K|T|N|QR|KSR|DR|A)?$/;
// "1 (4.8 kV)" or "2 (14.4-25 kV)": the ampere rating of a fuse link whose curve depends on the system voltage
const VOLTAGE_LABEL = /^(\d+(?:\.\d+)?)\s*\((\d+(?:\.\d+)?(?:\s*-\s*\d+(?:\.\d+)?)?)\s*kV\)$/;

/**
 * @param {string} dir
 * @param {{ accessed: string }} options
 */
export function buildManifest(dir, { accessed }) {
  const files = fs.readdirSync(dir).filter(file => /^tcc-number-.*\.xlsx$/i.test(file)).sort();
  const scans = new Map(files.map(file => [file.replace(/^tcc-number-/, '').replace(/\.xlsx$/i, ''), scanWorkbook(dir, file)]));
  const skipped = [...scans.values()].filter(scan => scan.skip).map(scan => ({ id: scan.id, reason: scan.skip }));
  // S&C's own U.S. support page, which publishes these curves: it supports that the products are sold in
  // the U.S. market (it says nothing about ratings, which stay missing until a bulletin is cited).
  const sources = new Map([['sc_tcc_index', {
    id: 'sc_tcc_index', sourceType: 'manufacturer', purposes: ['technical_data', 'market_prevalence'], publisher: 'S&C Electric Company',
    title: 'Time-Current Characteristic (TCC) Curves', url: INDEX_URL, accessedOn: accessed,
    notes: 'The S&C U.S. support page that publishes these TCC curves as PDF and Excel. It supports U.S. availability only, not ratings or catalog numbers.'
  }]]);
  const tables = {};
  const devices = [];
  const addSource = scan => {
    const id = `sc_tcc_${slug(scan.id)}_xlsx`;
    if (!sources.has(id)) {
      sources.set(id, {
        id, sourceType: 'manufacturer', purposes: ['curve_data', 'technical_data'], publisher: 'S&C Electric Company',
        title: scan.titles.join(' - '), url: `${BASE_URL}${scan.file}`, documentNumber: `TCC ${scan.id}`,
        date: scan.date, accessedOn: accessed, page: `Worksheet ${scan.sheet}`,
        notes: `S&C worksheet of the published TCC curve points. ${scan.tolerance}`.trim()
      });
      tables[id] = { file: scan.file, sheet: scan.sheet, currentUnit: 'A', timeUnit: 's' };
    }
    return id;
  };
  for (const clearing of scans.values()) {
    if (clearing.skip || clearing.kind !== 'clearing') continue;
    const melting = scans.get(baseTccId(clearing.id));
    const meltingOk = melting && !melting.skip && melting.kind === 'melting' ? melting : null;
    const family = clearing.titles.find(title => /^S&C (Power Fuses|Positrol Fuse Links)/i.test(title)) || clearing.titles[0];
    const speed = clearing.titles.find(title => /\(TCC /i.test(title)) || '';
    const positrol = /Positrol/i.test(family);
    const shortFamily = family.replace(/^S&C\s+/i, '').replace(/^Power Fuses\s*-\s*/i, '').replace(/\s*\([^)]*\bthru\b[^)]*\)/gi, '').replace(/\s+/g, ' ').trim();
    const speedName = speed.replace(/\s*\(TCC .*$/, '').replace(/\s+/g, ' ').trim();
    for (const rating of clearing.ratings) {
      const ranged = VOLTAGE_LABEL.exec(rating.label);
      if (!LABEL_SHAPE.test(rating.label) && !ranged) { skipped.push({ id: `${clearing.id} ${rating.label}`, reason: 'rating label is not a plain rating or a rating with a voltage range, so it cannot be matched to a minimum-melting column safely' }); continue; }
      // a rating with a voltage range is matched to the melting column of the same ampere rating ("1" and "1A")
      const ratingLabel = ranged ? ranged[1] : rating.label;
      const voltageRange = ranged ? ranged[2].replace(/\s+/g, '').split('-').map(value => Number(value)).join('-') : null;
      const meltingRating = meltingOk?.ratings.find(item => item.label === ratingLabel || (ranged && item.label === `${ratingLabel}A`)) || null;
      const deviceId = `sc_tcc_${slug(clearing.id)}_${slug(rating.label)}`;
      const clearingSource = addSource(clearing);
      const meltingSource = meltingRating ? addSource(meltingOk) : null;
      const profiles = [];
      const semantics = [];
      if (meltingRating && meltingOk) {
        const percent = statedCurrentTolerance(meltingOk.tolerance, ratingLabel);
        profiles.push({
          id: `${deviceId}_minimum_melting`, name: `${rating.label} minimum melting (TCC ${meltingOk.id})`, role: 'melting', table: meltingSource, operationalBoundary: 'lower',
          range: { sheet: meltingOk.sheet, currentColumn: meltingRating.currentColumn, timeColumn: meltingRating.timeColumn, firstRow: meltingRating.firstRow, lastRow: meltingRating.lastRow },
          evidence: { document: `S&C TCC ${meltingOk.id} worksheet`, date: meltingOk.date || `not stated on the worksheet (accessed ${accessed})`, curveNumber: meltingOk.id, page: `Worksheet ${meltingOk.sheet} ${meltingRating.currentColumn}${meltingRating.firstRow}:${meltingRating.timeColumn}${meltingRating.lastRow}`, representation: 'minimum_melt', extractionMethod: 'manufacturer spreadsheet; full source-point transcription; no curve reduction', sourceId: meltingSource }
        });
        semantics.push({
          profileId: `${deviceId}_minimum_melting`, plottedBoundary: 'other', variationAxis: 'current', variationDirection: /Plus/i.test(meltingOk.tolerance) ? 'plus' : 'not_quantified',
          variationPercent: percent, operationalBoundary: 'lower', sourceId: meltingSource,
          notes: `Manufacturer statement, verbatim: "${meltingOk.tolerance || 'none on the worksheet'}". The percentage is set only where that statement gives one for this rating.`
        });
      }
      profiles.push({
        id: `${deviceId}_total_clearing`, name: `${rating.label} total clearing (TCC ${clearing.id})`, role: 'clearing', table: clearingSource, operationalBoundary: 'upper',
        range: { sheet: clearing.sheet, currentColumn: rating.currentColumn, timeColumn: rating.timeColumn, firstRow: rating.firstRow, lastRow: rating.lastRow },
        evidence: { document: `S&C TCC ${clearing.id} worksheet`, date: clearing.date || `not stated on the worksheet (accessed ${accessed})`, curveNumber: clearing.id, page: `Worksheet ${clearing.sheet} ${rating.currentColumn}${rating.firstRow}:${rating.timeColumn}${rating.lastRow}`, representation: 'total_clearing', extractionMethod: 'manufacturer spreadsheet; full source-point transcription; no curve reduction', sourceId: clearingSource }
      });
      const maxPoints = /maximum test points/i.test(clearing.tolerance);
      semantics.push({
        profileId: `${deviceId}_total_clearing`, plottedBoundary: maxPoints ? 'maximum_test_points' : 'other', variationAxis: 'manufacturer_curve',
        variationDirection: /variations are minus/i.test(clearing.tolerance) ? 'minus' : 'not_quantified', variationPercent: null, operationalBoundary: 'upper', sourceId: clearingSource,
        notes: `Manufacturer statement, verbatim: "${clearing.tolerance || 'none on the worksheet'}". No percentage is given and none is assumed.`
      });
      devices.push({
        id: deviceId,
        sourceDocumentIds: ['sc_tcc_index'],
        // The long title (with its rating ranges and voltages) stays in the source document; the name and
        // series carry the type and this rating, which keeps the startup locator small.
        name: `S&C ${voltageRange ? shortFamily.replace(/\s*\([^)]*kV\)/g, '') : shortFamily} ${rating.label} ${speedName} (TCC ${clearing.id})`.replace(/\s+/g, ' '),
        subtype: positrol ? `distribution_fuse_link_${slug(speedName)}` : `medium_voltage_power_fuse_${slug(speedName)}`,
        series: positrol ? 'Positrol Fuse Links' : (voltageRange ? `${shortFamily.replace(/\s*\([^)]*kV\)/g, '').replace(/\s+/g, ' ').trim()} (${voltageRange} kV)` : shortFamily.replace(/^Power Fuses\s*-\s*/i, '')),
        settings: { ampRating: ratingNumber(ratingLabel), ratingLabel },
        fieldSources: { '/type': [clearingSource], '/vendor': [clearingSource], '/series': [clearingSource] },
        fieldStatus: { '/type': 'verified', '/vendor': 'verified', '/series': 'verified' },
        tolerance: semantics,
        profiles
      });
    }
  }
  const manifest = {
    schemaVersion: 1,
    purpose: 'protective_device_curve_import',
    researchedOn: accessed,
    scope: 'S&C Electric power fuses (SM, SMU, SMD) and Positrol fuse links: minimum-melting and total-clearing time-current curves from the manufacturer\'s published TCC workbooks.',
    sourceDocuments: [...sources.values()],
    tables,
    common: { type: 'fuse', voltageClass: 'MV', vendor: 'S&C Electric Company', manufacturer: 'S&C Electric Company', lifecycleStatus: 'unknown', region: ['US'] },
    devices
  };
  return { manifest, skipped, scans };
}

function parseArgs(args) {
  const options = { sourceDir: null, accessed: null, out: null, report: null };
  for (let index = 0; index < args.length; index += 1) {
    const key = { '--source-dir': 'sourceDir', '--accessed': 'accessed', '--out': 'out', '--report': 'report' }[args[index]];
    if (!key) throw new Error(`Unknown argument: ${args[index]}`);
    if (!args[index + 1] || args[index + 1].startsWith('--')) throw new Error(`${args[index]} requires a value`);
    options[key] = key === 'accessed' ? args[index + 1] : path.resolve(args[index + 1]);
    index += 1;
  }
  if (!options.sourceDir || !options.accessed) throw new Error('--source-dir <folder> and --accessed YYYY-MM-DD are required');
  return options;
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const { manifest, skipped } = buildManifest(options.sourceDir, { accessed: options.accessed });
  // Tolerance entries were collected per device above; the importer takes them as a profileSemantics list.
  manifest.devices.forEach(device => { device.tolerance = { profileSemantics: device.tolerance }; });
  const result = importFromManifest(manifest, options.sourceDir);
  result.issues.filter(item => item.level === 'error').slice(0, 40).forEach(item => console.log(`ERROR ${item.path}: ${item.message}`));
  result.schemaErrors.slice(0, 20).forEach(message => console.log(`ERROR schema ${message}`));
  result.validation?.errors.slice(0, 20).forEach(item => console.log(`ERROR validator ${item.path}: ${item.message}`));
  console.log(`${manifest.devices.length} devices from ${manifest.sourceDocuments.length} workbooks; ${skipped.length} workbooks or columns skipped.`);
  if (!result.ok || !result.batch) { console.log('Nothing was written.'); process.exitCode = 1; return; }
  if (options.out) fs.writeFileSync(options.out, `${JSON.stringify(result.batch)}\n`);
  if (options.report) {
    // SHA-256 of every workbook read, so a reviewer can confirm they are checking the same files.
    const workbooks = manifest.sourceDocuments.filter(source => source.id !== 'sc_tcc_index').map(source => ({
      tcc: source.documentNumber, url: source.url, dated: source.date,
      sha256: createHash('sha256').update(fs.readFileSync(path.join(options.sourceDir, path.basename(source.url)))).digest('hex')
    }));
    const report = { accessedOn: options.accessed, source: INDEX_URL, records: result.batch.records.length, workbooksRead: workbooks.length, workbooks, skipped, warnings: result.issues.filter(item => item.level === 'warning').length };
    fs.writeFileSync(options.report, `${JSON.stringify(report, null, 2)}\n`);
  }
  console.log(`Wrote ${result.batch.records.length} candidate records${options.out ? ` to ${options.out}` : ' (no --out)'}.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(); } catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; }
}
