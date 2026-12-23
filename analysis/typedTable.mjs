// @ts-check
/** Rows typed or pasted into a small table: reading them, and turning them into Cable Schedule rows on request. */
import { importedMeasure, headerUnit, headerWithoutUnit } from '../src/units/unitText.mjs';
import { convert } from '../src/units/unitTable.mjs';

/**
 * @typedef {{
 *   key: string, label: string, kind?: 'text' | 'number' | 'list', unit?: string, baseUnit?: string, names?: string[],
 *   options?: ReadonlyArray<{ value: string, label: string, names?: string[] }>, match?: (text: string) => string, start?: string, signed?: boolean
 * }} TypedColumn `names` are other headings a spreadsheet may use. `match` turns a pasted text into one of the options, '' when it is none.
 *   `start` is what a new row holds, such as "3" for the phases; it doesn't make a row count as filled.
 * @typedef {Record<string, string>} TypedRow
 */

const plain = (/** @type {any} */ text) => String(text ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');

/** A number as people write it: 1,200 and 0,85. Null for anything else, so that it is asked about and not guessed. @param {any} text @returns {number | null} */
export function readNumber(text) {
  const raw = String(text ?? '').trim().replace(/\s/g, '');
  if (!raw) return null;
  const tidy = /^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(raw) ? raw.replace(/,/g, '') : /^-?0,\d+$/.test(raw) ? raw.replace(',', '.') : raw;
  return /^-?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(tidy) ? Number(tidy) : null;
}

/** @param {TypedColumn} column @param {string} heading */
const isNamed = (column, heading) => [column.label, column.key, ...(column.names || [])].some(name => plain(name) === plain(headerWithoutUnit(heading)) || plain(name) === plain(heading));

/** @param {TypedColumn} column @param {string} text @returns {string | null} the option meant, null when there is none */
function matchOption(column, text) {
  const wanted = plain(text);
  const option = (column.options || []).find(item => [item.value, item.label, ...(item.names || [])].some(name => plain(name) === wanted));
  return option ? option.value : column.match?.(text) || null;
}

/**
 * Cells copied from a spreadsheet. With a heading row the columns may stand in any order, and a heading such as
 * "Length (m)" is believed. Without one they go in from `from` to the right. A number with no unit is in the one on the screen.
 * @param {string} text tab separated, or comma separated when it holds no tab
 * @param {ReadonlyArray<TypedColumn>} columns
 * @param {{ from?: string, shownUnit?: (base: string) => string }} [options]
 * @returns {{ rows: TypedRow[], notes: string[] }} values in the base unit of each column
 */
export function parsePastedRows(text, columns, { from = columns[0]?.key, shownUnit = base => base } = {}) {
  const separator = text.includes('\t') ? '\t' : text.includes(';') ? ';' : /,/.test(text) && /\n/.test(text.trim()) ? ',' : '\t';
  const lines = String(text).replace(/\r/g, '').split('\n').map(item => item.split(separator).map(cell => cell.trim().replace(/^"(.*)"$/, '$1'))).filter(cells => cells.some(Boolean));
  if (!lines.length) return { rows: [], notes: [] };
  const named = lines[0].map(heading => (heading ? columns.find(column => isNamed(column, heading)) || null : null));
  // A heading names columns; a first data row doesn't. One lucky match among many cells is not a heading.
  const hasHeading = named.filter(Boolean).length >= Math.min(2, lines[0].filter(Boolean).length) && !lines[0].some(cell => readNumber(cell) !== null);
  const start = Math.max(0, columns.findIndex(column => column.key === from));
  /** @type {Array<TypedColumn | null>} */
  const order = hasHeading ? named : columns.slice(start);
  const headings = hasHeading ? lines[0] : [];
  /** @type {string[]} */
  const notes = [];
  const unknown = headings.filter((heading, index) => heading && !named[index]);
  if (unknown.length) notes.push(`Left out: ${unknown.join(', ')}. This table has no such column.`);
  const rows = lines.slice(hasHeading ? 1 : 0).map((cells, index) => {
    /** @type {TypedRow} */
    const row = {};
    cells.forEach((cell, place) => {
      const column = order[place];
      if (!column || cell === '') return;
      if (column.kind === 'list') {
        const option = matchOption(column, cell);
        if (option === null) notes.push(`Row ${index + 1}: “${cell}” isn’t in the list for ${column.label.toLowerCase()}, so it was left blank.`);
        else row[column.key] = option;
      } else if (column.kind === 'number') {
        const number = readNumber(cell.replace(/[%]$/, ''));
        if (number === null) { notes.push(`Row ${index + 1}: “${cell}” isn’t a number for ${column.label.toLowerCase()}, so it was left blank.`); return; }
        const heading = headings[place] || '';
        const base = column.baseUnit;
        const value = !base ? number : heading && headerUnit(heading, base) ? importedMeasure(heading, number, base) : convert(number, shownUnit(base), base);
        row[column.key] = String(Number(Number(value).toPrecision(12)));
      } else row[column.key] = cell;
    });
    return row;
  });
  return { rows, notes };
}

/** True when somebody filled in anything but what a new row starts with. @param {TypedRow} row @param {ReadonlyArray<TypedColumn>} columns */
export const isFilled = (row, columns) => columns.some(column => String(row[column.key] ?? '').trim() !== '' && String(row[column.key]) !== String(column.start ?? ''));

const sameTag = (/** @type {any} */ a, /** @type {any} */ b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();
const tagOf = (/** @type {any} */ cable) => cable?.tag || cable?.cable_tag || cable?.id || '';

/**
 * Which typed cables can go into the Cable Schedule. A tag that is there already is left alone: typed trials must not
 * replace a project's cable.
 * @param {any[]} cables rows with a `tag`, in the columns of the Cable Schedule
 * @param {any[]} schedule
 * @returns {{ add: any[], already: string[], untagged: number, twice: string[] }}
 */
export function cablesToAdd(cables, schedule) {
  /** @type {{ add: any[], already: string[], untagged: number, twice: string[] }} */
  const sorted = { add: [], already: [], untagged: 0, twice: [] };
  cables.forEach(cable => {
    if (!String(cable.tag ?? '').trim()) sorted.untagged += 1;
    else if (schedule.some(row => sameTag(tagOf(row), cable.tag))) sorted.already.push(cable.tag);
    else if (sorted.add.some(row => sameTag(row.tag, cable.tag))) sorted.twice.push(cable.tag);
    else sorted.add.push(Object.fromEntries(Object.entries(cable).filter(([, value]) => value !== '' && value !== null && value !== undefined)));
  });
  return sorted;
}
