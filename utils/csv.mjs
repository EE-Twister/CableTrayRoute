const PLAIN_NUMBER = /^\s*[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?\s*$/i;

/**
 * Text that a spreadsheet would run as a formula, with an apostrophe in front. Numbers, and text
 * that is just a number ("-8.4"), come back unchanged so that they stay numbers in the spreadsheet.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function guardSpreadsheetText(value) {
  const cell = String(value ?? '');
  return typeof value === 'string' && /^[\s]*[=+\-@\t\r]/.test(cell) && !PLAIN_NUMBER.test(cell) ? `'${cell}` : cell;
}

/**
 * Format one value as a CSV cell.
 *
 * - Text starting with =, +, -, @, tab or CR would run as a spreadsheet formula when the
 *   file is opened in Excel, so it is prefixed with an apostrophe. Plain numbers
 *   ("-5") are left alone.
 * - Anything containing a comma, quote or line break is quoted so the row cannot split.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function csvCell(value) {
  let cell = guardSpreadsheetText(value);
  if (/[",\r\n]/.test(cell)) {
    cell = `"${cell.replace(/"/g, '""')}"`;
  }
  return cell;
}

/**
 * Undo the apostrophe `csvCell` adds in front of formula-like text, so a file the
 * app exported imports back to the original value. Other values pass through.
 *
 * @param {unknown} value
 * @returns {unknown}
 */
export function stripCsvFormulaGuard(value) {
  if (typeof value !== 'string') return value;
  return /^'[\s]*[=+\-@\t\r]/.test(value) && !PLAIN_NUMBER.test(value.slice(1)) ? value.slice(1) : value;
}
