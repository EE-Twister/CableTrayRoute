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

/**
 * Join values into one line of a delimited file. Every value goes through
 * `csvCell`; a value holding another delimiter (a tab in clipboard text) is
 * quoted as well.
 *
 * @param {unknown[]} values
 * @param {string} [delimiter]
 * @returns {string}
 */
export function csvRow(values, delimiter = ',') {
  return values.map(value => {
    const cell = csvCell(value);
    return delimiter !== ',' && cell.includes(delimiter) && !cell.startsWith('"') ? `"${cell}"` : cell;
  }).join(delimiter);
}

/**
 * Read delimited text into rows of trimmed cells. A quoted cell can hold the
 * delimiter, quotes and line breaks. A quote inside an unquoted cell is an inch
 * mark, not the start of a quoted part; two in a row are one, as older Load
 * List exports wrote them (`12"" pump`). Rows with no text are left out.
 *
 * @param {unknown} text
 * @param {string} [delimiter]
 * @returns {string[][]}
 */
export function parseDelimitedRows(text, delimiter = ',') {
  const source = String(text ?? '');
  /** @type {string[][]} */
  const rows = [];
  /** @type {string[]} */
  let row = [];
  let cell = '';
  let inQuotes = false;
  const endCell = () => {
    row.push(/** @type {string} */ (stripCsvFormulaGuard(cell.trim())));
    cell = '';
  };
  const endRow = () => {
    endCell();
    if (row.some(value => value !== '')) rows.push(row);
    row = [];
  };
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    const doubled = ch === '"' && source[i + 1] === '"';
    if (inQuotes) {
      if (ch !== '"') cell += ch;
      else if (doubled) {
        cell += '"';
        i += 1;
      } else inQuotes = false;
    } else if (ch === '"' && cell.trim() === '') {
      cell = '';
      inQuotes = true;
    } else if (ch === '"') {
      cell += '"';
      if (doubled) i += 1;
    } else if (ch === delimiter) endCell();
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && source[i + 1] === '\n') i += 1;
      endRow();
    } else cell += ch;
  }
  endRow();
  return rows;
}
