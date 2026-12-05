// Builds a governed research-candidate batch from manufacturer curve tables (CSV or XLSX) and a manifest.
//
//   node scripts/importManufacturerCurves.mjs --manifest <manifest.json> [--out <candidates.json>] [--check]
//
// The output is checked against data/protectiveDevices.schema.json and the research-mode validator, the
// same gates `npm run validate:protective-devices -- --research` applies, so a batch that is written can
// go straight to review and `npm run promote:protective-devices`. It is always screening and candidate
// state with no reviewer: only a qualified human review changes that. See
// docs/protective-device-curve-import.md.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { buildCandidateBatch } from '../analysis/curveImport.mjs';
import { validateProtectiveDeviceCollection } from '../analysis/protectiveDeviceValidation.mjs';
import { createSchemaValidator } from '../utils/jsonSchemaValidator.mjs';
import { readCsvPoints, readWorksheetPoints } from '../utils/curveTableReader.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** @param {string[]} args */
export function parseArgs(args) {
  /** @type {{ manifest: string | null, out: string | null, check: boolean }} */
  const options = { manifest: null, out: null, check: false };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--manifest' || arg === '--out') {
      const next = args[index + 1];
      if (!next || next.startsWith('--')) throw new Error(`${arg} requires a path`);
      options[arg === '--manifest' ? 'manifest' : 'out'] = path.resolve(next);
      index += 1;
    } else if (arg === '--check') {
      options.check = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (!options.manifest) throw new Error('--manifest <file> is required');
  return options;
}

/**
 * @param {any} manifest
 * @param {string} baseDir folder the manifest's table files are relative to
 * @param {(file: string) => Buffer} [readFile]
 */
export function importFromManifest(manifest, baseDir, readFile = file => fs.readFileSync(file)) {
  /** @type {Map<string, Buffer>} */
  const cache = new Map();
  const load = (/** @type {string} */ file) => {
    const resolved = path.resolve(baseDir, file);
    if (!cache.has(resolved)) cache.set(resolved, readFile(resolved));
    return /** @type {Buffer} */ (cache.get(resolved));
  };
  const result = buildCandidateBatch(manifest, ({ profile, table }) => {
    try {
      const data = load(table.file);
      if (/\.xlsx?$/i.test(table.file)) {
        const range = profile.range || {};
        return readWorksheetPoints(data, { sheet: range.sheet || table.sheet, currentColumn: range.currentColumn, timeColumn: range.timeColumn, firstRow: range.firstRow, lastRow: range.lastRow });
      }
      return readCsvPoints(data.toString('utf8'), { columns: profile.columns || table.columns, where: profile.where, label: path.basename(table.file) });
    } catch (error) {
      return { points: [], errors: [`Could not read ${table.file}: ${error instanceof Error ? error.message : String(error)}`] };
    }
  });
  if (!result.batch) return { ...result, validation: null, schemaErrors: [] };

  const schema = JSON.parse(fs.readFileSync(path.join(root, 'data', 'protectiveDevices.schema.json'), 'utf8'));
  const ajv = createSchemaValidator();
  const schemaValid = ajv.validate(schema, result.batch);
  const schemaErrors = schemaValid ? [] : (ajv.errors || []).map(item => `${item.instancePath || '/'}: ${item.message}`);
  const validation = validateProtectiveDeviceCollection(result.batch, { mode: 'research' });
  return { ...result, ok: result.ok && schemaErrors.length === 0 && validation.valid, validation, schemaErrors };
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const manifest = JSON.parse(fs.readFileSync(/** @type {string} */ (options.manifest), 'utf8'));
  const result = importFromManifest(manifest, path.dirname(/** @type {string} */ (options.manifest)));
  result.issues.forEach(item => console.log(`${item.level === 'error' ? 'ERROR' : 'warning'} ${item.path}: ${item.message}`));
  result.schemaErrors.forEach(message => console.log(`ERROR schema ${message}`));
  result.validation?.errors.forEach(item => console.log(`ERROR validator ${item.path}: ${item.message}`));
  result.validation?.warnings.forEach(item => console.log(`warning validator ${item.path}: ${item.message}`));
  result.devices.forEach(device => {
    console.log(`${device.id}: ${device.profiles.map(profile => `${profile.id} ${profile.points} points`).join(', ')}`);
    console.log(`  still missing for production: ${device.missingForProduction.join('; ')}`);
  });
  if (!result.ok || !result.batch) {
    console.log('Nothing was written: fix the errors above.');
    process.exitCode = 1;
    return;
  }
  if (options.check || !options.out) {
    console.log(`Checked ${result.batch.records.length} candidate records${options.out ? '' : ' (no --out, nothing written)'}.`);
    return;
  }
  fs.writeFileSync(options.out, `${JSON.stringify(result.batch, null, 2)}\n`);
  console.log(`Wrote ${result.batch.records.length} candidate records (screening, no reviewer) to ${options.out}.`);
  console.log(`Next: npm run validate:protective-devices -- --research ${path.relative(root, options.out)}, then a qualified review.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
