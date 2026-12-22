// @ts-check
// Schedule rows whose One-Line symbol is gone: deleted, or taken back with
// Undo. Such a row still counts in the Load List and the demand totals. The
// person decides about each one; nothing here removes a row by itself.

import { assignScheduleRows } from '../../analysis/scheduleRowOwners.mjs';

/** @typedef {'equipment' | 'panels' | 'loads'} Collection */
/** @typedef {Record<string, any>} Row */
/**
 * `made`: the One-Line made the row and nothing was entered in it since.
 * @typedef {{ key: string, collection: Collection, id: string, tag: string, detail: string, made: boolean }} OrphanRow
 */

export const ORPHAN_COLLECTIONS = /** @type {const} */ ({ loads: 'Load List', equipment: 'Equipment List', panels: 'Panel Schedule' });
const COLLECTIONS = /** @type {Collection[]} */ (Object.keys(ORPHAN_COLLECTIONS));

/** Bookkeeping, and values worked out from the others. */
const IGNORED_FIELDS = new Set(['id', 'ref', 'entityId', 'equipmentId', 'scheduleLink', 'x', 'y', 'z']);

/** @param {unknown} value */
const token = value => String(value ?? '').trim().toLowerCase();
/** @param {unknown} value */
const isBlank = value => (Array.isArray(value) ? !value.length : value && typeof value === 'object' ? !Object.keys(value).length : token(value) === '');
/** @param {unknown} a @param {unknown} b */
const same = (a, b) => token(typeof a === 'object' ? JSON.stringify(a) : a) === token(typeof b === 'object' ? JSON.stringify(b) : b) || (!isBlank(a) && Number(a) === Number(b));

/**
 * True for a row this app made for a symbol: its id is the symbol's id, and
 * that has the form the editor gives new symbols (src/one-line/entityIds.mjs).
 * @param {Row} row
 */
function madeForSymbol(row) {
  const ref = token(row.ref);
  return /^n(?=[a-z]*\d)[a-z0-9]{9,}$/.test(ref) && token(row.id) === ref;
}

/** @param {Collection} collection @param {Row} row */
function describe(collection, row) {
  const size = !isBlank(row.hp) ? `${row.hp} hp` : !isBlank(row.kw) ? `${row.kw} kW` : !isBlank(row.rating) ? String(row.rating) : '';
  const description = !isBlank(row.description) && token(row.description) !== token(row.tag) ? String(row.description) : '';
  return [ORPHAN_COLLECTIONS[collection], size, description].filter(Boolean).join(', ');
}

/**
 * Follows which row belongs to which symbol from one save to the next.
 */
export function createOrphanRowTracker() {
  /** @type {Map<string, Row>} row key -> the symbol's last record */
  let held = new Map();
  /** @type {Map<string, Row>} the same for symbols that are gone */
  let lost = new Map();

  return {
    /**
     * @param {Record<string, any>} records what the diagram shows now
     * @param {Record<string, any>} schedules
     * @param {{ restart?: boolean }} [options] `restart` when the diagram was read again, not edited
     */
    update(records, schedules, { restart = false } = {}) {
      /** @type {Map<string, Row>} */
      const now = new Map();
      COLLECTIONS.forEach(collection => {
        const rows = schedules[collection] || [];
        const symbols = records[collection] || [];
        assignScheduleRows(rows, symbols).forEach((row, index) => { if (row >= 0) now.set(`${collection}:${rows[row].id}`, symbols[index]); });
      });
      if (restart) lost = new Map();
      else held.forEach((record, key) => { if (!now.has(key)) lost.set(key, record); });
      now.forEach((_record, key) => lost.delete(key));
      held = now;
    },
    /**
     * @param {Record<string, any>} schedules
     * @returns {OrphanRow[]}
     */
    rows(schedules) {
      return COLLECTIONS.flatMap(collection => (schedules[collection] || []).flatMap((/** @type {Row} */ row) => {
        const key = `${collection}:${row.id}`;
        const record = lost.get(key);
        if (!row.id || held.has(key) || !(record || madeForSymbol(row))) return [];
        // A symbol from an imported drawing has an id of its own form.
        const forSymbol = madeForSymbol(row) || Boolean(record && token(row.ref) === token(record.ref) && token(row.id) === token(record.id));
        const made = Boolean(record) && forSymbol && Object.keys(row)
          .every(field => field.startsWith('_') || IGNORED_FIELDS.has(field) || isBlank(row[field]) || same(row[field], record?.[field]));
        return [{ key, collection, id: row.id, tag: String(row.tag || row.description || row.id), detail: describe(collection, row), made }];
      }));
    },
    /** @param {Iterable<string>} keys rows that are settled */
    forget(keys) {
      for (const key of keys) lost.delete(key);
    }
  };
}

/**
 * The schedules after the person's choice: rows to remove are gone, and rows
 * to keep no longer name a symbol, so they are not asked about again.
 *
 * @param {Record<string, any>} schedules
 * @param {readonly OrphanRow[]} orphans
 * @param {ReadonlySet<string>} removeKeys
 * @returns {Record<string, Row[]>} the collections that changed
 */
export function settleOrphanRows(schedules, orphans, removeKeys) {
  /** @type {Record<string, Row[]>} */
  const changed = {};
  COLLECTIONS.forEach(collection => {
    const keys = new Set(orphans.filter(row => row.collection === collection).map(row => row.key));
    if (!keys.size) return;
    changed[collection] = (schedules[collection] || []).flatMap((/** @type {Row} */ row) => {
      const key = `${collection}:${row.id}`;
      if (!keys.has(key)) return [row];
      return removeKeys.has(key) ? [] : [{ ...row, ref: '' }];
    });
  });
  return changed;
}

/**
 * @param {readonly OrphanRow[]} orphans
 */
export function orphanRowsMessage(orphans) {
  const tags = [...new Set(orphans.map(row => row.tag))];
  const names = `${tags.slice(0, 4).join(', ')}${tags.length > 4 ? ` and ${tags.length - 4} more` : ''}`;
  const loads = orphans.some(row => row.collection === 'loads') ? ' and still count in the load and demand totals' : '';
  return tags.length === 1
    ? `${names} is no longer on the One-Line, but its schedule rows are kept${loads}.`
    : `${names} are no longer on the One-Line, but their schedule rows are kept${loads}.`;
}
