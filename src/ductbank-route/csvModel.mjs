// @ts-check
import { parseOneLineDataCsv } from '../../analysis/oneLineDataManager.mjs';
import { csvCell, stripCsvFormulaGuard } from '../../utils/csv.mjs';
import { validateCsvHeaders } from '../validation.mjs';
import { CONDUIT_SPECS, INSULATION_TEMP_LIMIT } from './thermalPrimitives.js';

/**
 * The CSV files of the Ductbank Route page. An export starts with `# name:
 * value` lines about the file; the header row follows them.
 */

/** @typedef {Record<string, string>} CsvRow */
/**
 * @typedef {object} CsvTable
 * @property {string} noun
 * @property {string[]} headers The columns of an export and of the template.
 * @property {string[]} required Columns the file must have.
 * @property {Record<string, string[]>} [choices] The values a column's list offers.
 * @property {string[]} [numbers] Columns that hold numbers.
 * @property {(row: CsvRow) => string} [problem] Why a row cannot be shown in the table, or ''.
 */

/** @type {CsvTable} */
export const DUCTBANK_CONDUIT_CSV = {
  noun: 'conduit',
  headers: ['conduit_id', 'conduit_type', 'trade_size', 'x', 'y'],
  // The page lays the conduits out itself, so x and y can be left out.
  required: ['conduit_id', 'conduit_type', 'trade_size'],
  problem: ({ conduit_type: type, trade_size: size }) => {
    if (!Object.hasOwn(CONDUIT_SPECS, type)) return `conduit type "${type}" is not one of ${Object.keys(CONDUIT_SPECS).join(', ')}.`;
    if (!Object.hasOwn(/** @type {any} */ (CONDUIT_SPECS)[type], size)) return `trade size "${size}" is not available for ${type}.`;
    return '';
  }
};

/** @type {Record<string, string[]>} */
export const DUCTBANK_CABLE_CHOICES = {
  cable_type: ['Power', 'Control', 'Signal'],
  conductor_material: ['Copper', 'Aluminum'],
  insulation_type: Object.keys(INSULATION_TEMP_LIMIT),
  insulation_rating: ['60', '75', '90'],
  shielding_jacket: ['', 'Lead', 'Copper Tape']
};

/** @type {CsvTable} */
export const DUCTBANK_CABLE_CSV = {
  noun: 'cable',
  headers: [
    'tag', 'cable_type', 'diameter', 'conductors', 'conductor_size', 'insulation_thickness',
    'weight', 'est_load', 'conduit_id', 'conductor_material', 'insulation_type',
    'insulation_rating', 'voltage_rating', 'shielding_jacket'
  ],
  // The last two may be blank on a complete cable.
  required: [
    'tag', 'cable_type', 'diameter', 'conductors', 'conductor_size', 'insulation_thickness',
    'weight', 'est_load', 'conduit_id', 'conductor_material', 'insulation_type', 'insulation_rating'
  ],
  choices: DUCTBANK_CABLE_CHOICES,
  numbers: ['diameter', 'conductors', 'insulation_thickness', 'weight', 'est_load']
};

/**
 * @param {string[]} headers
 * @param {Array<Record<string, unknown>>} rows
 * @param {Record<string, unknown>} [meta]
 * @returns {string}
 */
export function buildDuctbankCsv(headers, rows, meta = {}) {
  return [
    ...Object.entries(meta).map(([name, value]) => `# ${name}: ${value}`),
    headers.join(','),
    ...rows.map(row => headers.map(header => csvCell(row[header])).join(','))
  ].join('\n');
}

/**
 * Read an exported file, a filled-in template or a hand-made CSV. A file that
 * cannot be used gives an `error` and no rows, so the caller can keep its table.
 * @param {string} source
 * @param {CsvTable} table
 * @returns {{ rows: CsvRow[], error: string, warnings: string[] }}
 */
export function readDuctbankCsv(source, table) {
  const fail = (/** @type {string} */ error) => ({ rows: [], error, warnings: [] });
  const lines = String(source ?? '').replace(/^\uFEFF/, '').split(/\r?\n/);
  // Only the lines before the header are notes: a cable tag can start with #.
  // A spreadsheet may have quoted a note or padded it with commas.
  const first = lines.findIndex(line => /[^\s,]/.test(line) && !/^\s*"?#/.test(line));
  if (first < 0) return fail('The file is empty.');
  const body = lines.slice(first).join('\n');
  if ((body.match(/"/g) || []).length % 2) return fail('A quotation mark in the file is not closed.');
  const headerRow = parseOneLineDataCsv(`${lines[first]}\n${lines[first]}`)[0] || {};
  const { missing } = validateCsvHeaders(Object.keys(headerRow), table.required);
  if (missing.length) {
    return fail(`The file has no ${missing.join(', ')} column${missing.length === 1 ? '' : 's'}. Download the template to see the columns it needs.`);
  }
  const rows = parseOneLineDataCsv(body).map(row => Object.fromEntries(
    Object.entries(row).map(([header, value]) => [header, String(stripCsvFormulaGuard(value.trim()))])
  ));
  if (!rows.length) return fail(`The file has no ${table.noun} rows.`);
  const problems = rows.map((row, index) => ({ index, text: table.problem?.(row) || '' })).filter(entry => entry.text);
  if (problems.length) {
    const more = problems.length > 5 ? ` ${problems.length - 5} more rows have a problem.` : '';
    return fail(`${problems.slice(0, 5).map(({ index, text }) => `Row ${index + 1}: ${text}`).join(' ')}${more}`);
  }
  /** @type {string[]} */
  const warnings = [];
  rows.forEach((row, index) => {
    Object.entries(table.choices || {}).forEach(([column, values]) => {
      if (row[column] && !values.includes(row[column])) warnings.push(`Row ${index + 1}: ${column} "${row[column]}"`);
    });
    (table.numbers || []).forEach(column => {
      if (row[column] && !Number.isFinite(Number(row[column]))) warnings.push(`Row ${index + 1}: ${column} "${row[column]}"`);
    });
  });
  return { rows, error: '', warnings };
}

/**
 * Import a CSV file into one of the page's tables. The table is replaced only
 * once the whole file has been read and checked.
 * @param {{ text: () => Promise<string> }} file
 * @param {CsvTable} table
 * @param {{ replaceRows: (rows: CsvRow[]) => void, report: (message: string) => unknown }} page
 * @returns {Promise<boolean>} Whether the table was replaced.
 */
export async function importDuctbankCsv(file, table, { replaceRows, report }) {
  let result;
  try {
    result = readDuctbankCsv(await file.text(), table);
  } catch (error) {
    console.error('Ductbank CSV import failed', error);
    result = { rows: [], error: 'The file could not be read.', warnings: [] };
  }
  if (result.error) {
    await report(`${result.error} The ${table.noun} table was not changed.`);
    return false;
  }
  replaceRows(result.rows);
  if (result.warnings.length) {
    const more = result.warnings.length > 8 ? `, and ${result.warnings.length - 8} more` : '';
    await report(`These values were not recognized and were left blank. ${result.warnings.slice(0, 8).join('; ')}${more}.`);
  }
  return true;
}
