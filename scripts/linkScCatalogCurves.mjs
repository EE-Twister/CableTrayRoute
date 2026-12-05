// Points S&C catalog-number records that have no curve of their own at the imported curve record for the
// same TCC number, rating and voltage, using the ordering tables extracted by extractScOrderingTables.mjs.
//
//   node scripts/linkScCatalogCurves.mjs --tables <tables.json> [--tables <more.json>] [--data <devices.json>] [--check]
//
// It adds `curveLink`, a source document and its field status, and nothing else. A number whose table
// rows disagree, or that matches no curve or more than one, is left unlinked and listed in the report.
// Re-running changes nothing. With --check it exits non-zero when a write would change the data.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveCurveLink } from '../analysis/scCatalogLinks.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const hasCurve = device => Boolean((device.curve && device.curve.length) || (device.curveProfiles && device.curveProfiles.length));
const isCurveRecord = device => String(device.id).startsWith('sc_tcc_');

const documentId = table => `sc_bulletin_${String(table.file).replace(/^sb/, '').replace(/\.pdf$/i, '').replace(/[^a-z0-9]+/gi, '_').toLowerCase()}`;

/**
 * @param {any[]} devices the protective-device library
 * @param {any[]} tables extracted ordering tables, earlier ones taking precedence
 */
export function applyCurveLinks(devices, tables) {
  const rowsByNumber = new Map();
  for (const table of tables) {
    for (const entry of table.entries) {
      const rows = rowsByNumber.get(entry.catalogNumber) || [];
      rows.push({ table, entry });
      rowsByNumber.set(entry.catalogNumber, rows);
    }
  }
  const curveRecords = devices.filter(isCurveRecord);
  const report = { linked: 0, unchanged: 0, removed: 0, conflicting: [], noCurve: [], ambiguous: [] };
  // a link that no longer resolves (the rules got stricter, or the table was re-read) is removed with its evidence
  const unlink = device => {
    if (!device.curveLink) return device;
    report.removed += 1;
    const id = device.curveLink.sourceDocumentId;
    const { curveLink, ...rest } = device;
    const { '/curveLink': dropped, ...fieldSources } = rest.fieldSources || {};
    const { '/curveLink': droppedStatus, ...fieldStatus } = rest.fieldStatus || {};
    return { ...rest, sourceDocuments: (rest.sourceDocuments || []).filter(doc => doc.id !== id), fieldSources, fieldStatus };
  };
  const next = devices.map(device => {
    const rows = rowsByNumber.get(device.catalogNumber);
    if (isCurveRecord(device) || hasCurve(device) || !/S&C/i.test(device.manufacturer || '')) return device;
    if (!rows) return unlink(device);
    const keys = new Set(rows.map(({ entry }) => [entry.tcc, entry.rating, entry.nominalKv].join('|')));
    if (keys.size > 1) { report.conflicting.push(device.catalogNumber); return unlink(device); }
    const { table, entry } = rows[0];
    const result = resolveCurveLink(entry, curveRecords, device.series);
    if (result.status === 'none') { report.noCurve.push(device.catalogNumber); return unlink(device); }
    if (result.status === 'ambiguous') { report.ambiguous.push(device.catalogNumber); return unlink(device); }
    const sourceDocumentId = `${device.id}_${documentId(table)}`.replace(/[^A-Za-z0-9_-]/g, '_').toLowerCase();
    const curveLink = { recordId: result.record.id, tcc: entry.tcc, rating: entry.rating, nominalKv: entry.nominalKv, sourceDocumentId, page: entry.page };
    if (JSON.stringify(device.curveLink) === JSON.stringify(curveLink)) { report.unchanged += 1; return device; }
    report.linked += 1;
    const sourceDocument = {
      id: sourceDocumentId,
      sourceType: 'manufacturer',
      purposes: ['technical_data'],
      publisher: 'S&C Electric Company',
      title: table.title,
      url: table.url,
      documentNumber: String(table.file).replace(/^sb/, '').replace(/\.pdf$/i, ''),
      accessedOn: table.accessedOn,
      page: String(entry.page),
      notes: `Ordering table row for catalog number ${device.catalogNumber}: rating ${entry.rating}, TCC ${entry.tcc}, ${entry.nominalKv} kV nominal. PDF SHA-256 ${table.sha256}.`
    };
    return {
      ...device,
      curveLink,
      sourceDocuments: [...(device.sourceDocuments || []).filter(doc => doc.id !== sourceDocumentId), sourceDocument],
      fieldSources: { ...(device.fieldSources || {}), '/curveLink': [sourceDocumentId] },
      fieldStatus: { ...(device.fieldStatus || {}), '/curveLink': 'derived' }
    };
  });
  return { devices: next, report };
}

function parseArgs(args) {
  const options = { tables: [], data: path.join(root, 'data', 'protectiveDevices.json'), check: false };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--tables' || arg === '--data') {
      const value = args[index + 1];
      if (!value || value.startsWith('--')) throw new Error(`${arg} requires a path`);
      if (arg === '--tables') options.tables.push(path.resolve(value)); else options.data = path.resolve(value);
      index += 1;
    } else if (arg === '--check') options.check = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!options.tables.length) throw new Error('--tables <file> is required');
  return options;
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const devices = JSON.parse(fs.readFileSync(options.data, 'utf8'));
  const tables = options.tables.map(file => JSON.parse(fs.readFileSync(file, 'utf8')));
  const { devices: next, report } = applyCurveLinks(devices, tables);
  console.log(`[sc-links] linked ${report.linked}, removed ${report.removed}, already linked ${report.unchanged}, no curve ${report.noCurve.length}, ambiguous ${report.ambiguous.length}, conflicting table rows ${report.conflicting.length}`);
  if (report.conflicting.length) console.log(`[sc-links] conflicting rows (left unlinked): ${report.conflicting.join(', ')}`);
  if (options.check) {
    if (report.linked || report.removed) { console.error('[sc-links] --check: links are out of date; run without --check.'); process.exitCode = 1; }
    return;
  }
  if (report.linked || report.removed) fs.writeFileSync(options.data, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
}

if (process.argv[1]?.endsWith('linkScCatalogCurves.mjs')) {
  try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
