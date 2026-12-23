// @ts-check
/** Sizes and positions of an imported equipment file, in the feet that the list stores. */
import { headerUnit, headerWithoutUnit, importedMeasure } from '../units/unitText.mjs';

/**
 * Converts the cells whose heading names another unit, such as "Width (m)". A heading with no unit means feet.
 * @param {any[]} rows arrays in the order of the headings, or objects by heading
 * @param {string[]} headers @param {Record<string, string>} mapping heading to column key
 * @param {{ key: string, baseUnit?: string }[]} columns
 */
export function rowsInBaseUnits(rows, headers, mapping, columns) {
  const units = new Map(columns.flatMap(column => (column.baseUnit ? [[column.key, column.baseUnit]] : [])));
  const measured = headers.flatMap((header, index) => (units.has(mapping[header]) ? [{ header, index, base: units.get(mapping[header]) }] : []));
  if (!measured.length) return rows;
  return rows.map(row => {
    const next = Array.isArray(row) ? [...row] : { ...row };
    measured.forEach(({ header, index, base }) => {
      const key = Array.isArray(row) ? index : header;
      next[key] = importedMeasure(header, row[key], base);
    });
    return next;
  });
}

/** The column of a heading in another unit, such as "Width (m)", or "". @param {string} header @param {Record<string, string>} known headings by name @param {{ key: string, baseUnit?: string }[]} columns */
export function fieldForMeasure(header, known, columns) {
  const plain = headerWithoutUnit(header);
  const key = known[plain] || known[`${plain} (ft)`] || '';
  const base = columns.find(column => column.key === key)?.baseUnit;
  return base && headerUnit(header, base) ? key : '';
}
