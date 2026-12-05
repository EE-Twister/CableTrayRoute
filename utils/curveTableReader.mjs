// Reads the current/time columns of a manufacturer curve table, from a CSV file or a worksheet range,
// into numbers. It does not interpret units or decide what a curve means: that is curveImport.mjs.
// Every failure names the cell or row it came from, so a bad transcription is easy to find.

import Papa from 'papaparse';
import * as XLSX from 'xlsx';

/** @typedef {{ current: number, time: number, ref: string }} RawPoint */

/**
 * @param {unknown} value
 * @returns {number | null} the number, or null when the cell is not a plain number
 */
function plainNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!/^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i.test(trimmed)) return null;
  const number = Number(trimmed);
  return Number.isFinite(number) ? number : null;
}

/**
 * Rows of a CSV table (first row is the header), optionally filtered by column values.
 *
 * @param {string} csvText
 * @param {{ columns: { current: string, time: string }, where?: Record<string, string>, label?: string }} spec `label` names the file in the reported source range
 * @returns {{ points: RawPoint[], errors: string[], range: string }}
 */
export function readCsvPoints(csvText, spec) {
  const parsed = Papa.parse(String(csvText).replace(/^﻿/, ''), { header: true, skipEmptyLines: true });
  const errors = parsed.errors.map(error => `CSV row ${(error.row ?? 0) + 2}: ${error.message}`);
  const header = parsed.meta.fields || [];
  for (const column of [spec.columns.current, spec.columns.time, ...Object.keys(spec.where || {})]) {
    if (!header.includes(column)) errors.push(`CSV has no column "${column}" (columns: ${header.join(', ') || 'none'}).`);
  }
  if (errors.length) return { points: [], errors, range: '' };
  /** @type {RawPoint[]} */
  const points = [];
  /** @type {Record<string, string>[]} */ (parsed.data).forEach((row, index) => {
    const line = index + 2;
    const keep = Object.entries(spec.where || {}).every(([column, expected]) => String(row[column] ?? '').trim() === String(expected).trim());
    if (!keep) return;
    const current = plainNumber(row[spec.columns.current]);
    const time = plainNumber(row[spec.columns.time]);
    if (current === null) errors.push(`CSV row ${line}, column "${spec.columns.current}": "${row[spec.columns.current]}" is not a number.`);
    if (time === null) errors.push(`CSV row ${line}, column "${spec.columns.time}": "${row[spec.columns.time]}" is not a number.`);
    if (current !== null && time !== null) points.push({ current, time, ref: `row ${line}` });
  });
  if (!points.length && !errors.length) errors.push('No CSV rows matched the selection.');
  const lines = points.map(point => Number(point.ref.slice(4)));
  const span = lines.length ? (Math.min(...lines) === Math.max(...lines) ? `row ${lines[0]}` : `rows ${Math.min(...lines)}-${Math.max(...lines)}`) : '';
  return { points, errors, range: `${spec.label ? `${spec.label} ` : ''}${span}${Object.keys(spec.where || {}).length ? ` (${Object.entries(spec.where || {}).map(([column, value]) => `${column}=${value}`).join(', ')})` : ''}`.trim() };
}

// A workbook holds many curves, and each is read separately, so parse each workbook once.
/** @type {WeakMap<object, any>} */
const parsedWorkbooks = new WeakMap();

/** @param {ArrayBuffer | Uint8Array | Buffer} data */
function parsedWorkbook(data) {
  if (!parsedWorkbooks.has(data)) parsedWorkbooks.set(data, XLSX.read(data, { type: 'array', cellDates: false }));
  return parsedWorkbooks.get(data);
}

/**
 * Cells of a worksheet range, one current and one time column, rows first to last inclusive.
 *
 * @param {ArrayBuffer | Uint8Array | Buffer} data
 * @param {{ sheet: string, currentColumn: string, timeColumn: string, firstRow: number, lastRow: number }} spec
 * @returns {{ points: RawPoint[], errors: string[], range: string }}
 */
export function readWorksheetPoints(data, spec) {
  const workbook = parsedWorkbook(data);
  const sheet = workbook.Sheets[spec.sheet];
  const range = `${spec.sheet}!${spec.currentColumn}${spec.firstRow}:${spec.timeColumn}${spec.lastRow}`;
  if (!sheet) return { points: [], errors: [`Workbook has no sheet "${spec.sheet}" (sheets: ${workbook.SheetNames.join(', ')}).`], range };
  /** @type {RawPoint[]} */
  const points = [];
  /** @type {string[]} */
  const errors = [];
  for (let row = spec.firstRow; row <= spec.lastRow; row += 1) {
    const currentCell = `${spec.currentColumn}${row}`;
    const timeCell = `${spec.timeColumn}${row}`;
    const current = plainNumber(sheet[currentCell]?.v);
    const time = plainNumber(sheet[timeCell]?.v);
    if (current === null) errors.push(`${spec.sheet}!${currentCell}: "${sheet[currentCell]?.v ?? ''}" is not a number.`);
    if (time === null) errors.push(`${spec.sheet}!${timeCell}: "${sheet[timeCell]?.v ?? ''}" is not a number.`);
    if (current !== null && time !== null) points.push({ current, time, ref: `${spec.sheet}!${currentCell}:${timeCell}` });
  }
  return { points, errors, range };
}
