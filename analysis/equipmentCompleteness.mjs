// @ts-check
/** What the Equipment List still misses: how many items have a tag, a voltage, a category, a size, a place and a power. */
import { countOf, tidyNumber } from './answerModel.mjs';
import { loadPower } from './loadPower.mjs';
import { isMeaningfulEquipment } from './equipmentWorkflow.mjs';

const filled = value => value !== null && value !== undefined && String(value).trim() !== '';
const key = value => String(value ?? '').trim().toLowerCase();
const isNumber = value => filled(value) && Number.isFinite(Number(value));

/** The loads of the Load List by the tag, reference or id that an equipment row carries. @param {any[]} loads @returns {(row: any) => any} */
export function findLoadOf(loads) {
  const index = new Map();
  (Array.isArray(loads) ? loads : []).forEach(load => [load?.equipmentId, load?.tag, load?.ref, load?.id].map(key).filter(Boolean).forEach(name => { if (!index.has(name)) index.set(name, load); }));
  return row => [row?.id, row?.tag, row?.ref].map(key).filter(Boolean).map(name => index.get(name)).find(Boolean) || null;
}

/**
 * The power of an item: its own, or the one of its row in the Load List, which is where a load is kept.
 * @param {any} row @param {any} load
 * @returns {{ kw: number | null, source: 'Equipment List' | 'Load List' | '' }}
 */
export function powerOf(row, load) {
  if (filled(row?.kw) && Number(row.kw) > 0) return { kw: Number(row.kw), source: 'Equipment List' };
  const kw = load ? loadPower(load).inputKw : 0;
  return kw > 0 ? { kw, source: 'Load List' } : { kw: null, source: '' };
}

/** @type {ReadonlyArray<{ key: string, label: string, use: string, has: (row: any, load: any) => boolean }>} */
export const COMPLETENESS_FIELDS = Object.freeze([
  { key: 'tag', label: 'Tag', use: 'ties the item to loads, cables and the One-Line', has: row => filled(row.tag) },
  { key: 'voltage', label: 'Voltage', use: 'sets the studies and the working space', has: row => filled(row.voltage) },
  { key: 'category', label: 'Category', use: 'groups the item in reports', has: row => filled(row.category) },
  { key: 'size', label: 'Size', use: 'draws the item in a room layout', has: row => ['width', 'depth', 'height'].every(name => Number(row[name]) > 0) },
  { key: 'location', label: 'Plan position', use: 'gives a cable its length before it is routed', has: row => ['x', 'y', 'z'].every(name => isNumber(row[name])) },
  { key: 'power', label: 'Load', use: 'comes from the Load List', has: (row, load) => powerOf(row, load).kw !== null },
]);

/**
 * @param {any[]} rows
 * @param {any[]} loads
 */
export function equipmentCompleteness(rows, loads) {
  const items = (Array.isArray(rows) ? rows : []).filter(isMeaningfulEquipment);
  const loadOf = findLoadOf(loads);
  return COMPLETENESS_FIELDS.map(field => {
    const done = items.filter(row => field.has(row, loadOf(row))).length;
    return { key: field.key, label: field.label, use: field.use, done, total: items.length };
  });
}

/** Whether a row misses one of the fields. @param {string} field @param {any[]} loads @returns {(row: any) => boolean} */
export function missesField(field, loads) {
  const wanted = COMPLETENESS_FIELDS.find(item => item.key === field);
  const loadOf = findLoadOf(loads);
  return row => Boolean(wanted) && isMeaningfulEquipment(row) && !wanted?.has(row, loadOf(row));
}

/**
 * The answer above the list. Only a tag, a voltage and faults in them hold the next steps up.
 * @param {ReturnType<typeof equipmentCompleteness>} fields
 * @param {{ field: string, code: string }[]} issues from validateEquipmentRows()
 * @returns {import('./answerModel.mjs').AnswerInput | null}
 */
export function describeEquipment(fields, issues) {
  const total = fields[0]?.total || 0;
  if (!total) return null;
  const faults = issues.filter(issue => issue.field !== 'manufacturer');
  const missing = name => { const field = fields.find(item => item.key === name); return field ? field.total - field.done : 0; };
  const count = code => faults.filter(issue => issue.code === code).length;
  const parts = [
    count('missing-tag') && `${tidyNumber(count('missing-tag'))} without a tag`,
    count('duplicate-tag') && `${tidyNumber(count('duplicate-tag'))} with a tag that is used twice`,
    count('missing-voltage') && `${tidyNumber(count('missing-voltage'))} without a voltage`,
    count('invalid-voltage') && `${tidyNumber(count('invalid-voltage'))} with a voltage that can’t be read`,
  ].filter(Boolean);
  const later = [missing('size') && `${countOf(missing('size'), 'items')} without a size`, missing('location') && `${countOf(missing('location'), 'items')} without a plan position`].filter(Boolean);
  return {
    status: faults.length ? 'warn' : 'info',
    label: faults.length ? 'Needs values' : 'Core values in',
    headline: faults.length ? `Of ${countOf(total, 'items')}, ${parts.slice(0, -1).join(', ')}${parts.length > 1 ? ' and ' : ''}${parts[parts.length - 1]}.` : `${total === 1 ? 'The item has' : `All ${total} items have`} a tag and a voltage.`,
    meaning: `Tag and voltage are what the Load List, the One-Line and the studies read. ${later.length ? `Only room layouts and cable lengths need the rest: ${later.join(' and ')}.` : 'Sizes and plan positions are in too.'}`,
    next: [{ label: 'Open the Load List', href: 'loadlist.html' }],
  };
}
