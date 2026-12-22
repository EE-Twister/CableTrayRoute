// @ts-check
/**
 * Add a list of conduits (Raceway Schedule, Add/Import Conduits) to the
 * project. A conduit goes into the ductbank its row names, else it stands
 * alone. A conduit already on the schedule keeps its values; only its blanks
 * are filled.
 */
import { applyRecordImport } from '../../analysis/scheduleWorkflow.mjs';

/** @typedef {Record<string, any>} Row */

/** @param {unknown} value */
const key = value => String(value ?? '').trim().toLowerCase();
const GEOMETRY_FIELDS = ['start_x', 'start_y', 'start_z', 'end_x', 'end_y', 'end_z'];

/**
 * @param {Row[]} rows conduits with `conduit_id`, and `ductbankTag` or `ductbank_id`
 * @param {{ ductbanks?: Row[], conduits?: Row[] }} project `conduits` are the standalone ones
 * @returns {{ ductbanks: Row[], conduits: Row[], rows: Array<{ ductbankTag: string, conduit_id: string, status: 'added' | 'kept' | 'no-ductbank' | 'no-id' }> }}
 */
export function planConduitListImport(rows, { ductbanks = [], conduits = [] } = {}) {
  /** @type {Row[]} */
  const banks = ductbanks.map(bank => ({ ...bank, conduits: [...(Array.isArray(bank.conduits) ? bank.conduits : [])] }));
  let standalone = [...conduits];
  /** @param {Row[]} list @param {Row} row @returns {[Row[], boolean]} */
  const merge = (list, row) => {
    const next = applyRecordImport(list, [row], { mode: 'merge', identityFields: ['conduit_id'] });
    return [next, next.length > list.length];
  };
  const results = (Array.isArray(rows) ? rows : []).map(source => {
    const { ductbank_id: bankId, ...row } = source || {};
    const ductbankTag = String(row.ductbankTag ?? '').trim();
    const conduitId = String(row.conduit_id ?? '').trim();
    const result = { ductbankTag: ductbankTag || String(bankId ?? '').trim(), conduit_id: conduitId };
    if (!conduitId) return { ...result, status: /** @type {const} */ ('no-id') };
    const bank = banks.find(entry => key(entry.tag) && key(entry.tag) === key(ductbankTag))
      || (ductbankTag ? undefined : banks.find(entry => key(bankId) && [entry.ductbank_id, entry.id, entry.tag].some(value => key(value) === key(bankId))));
    let added;
    if (bank) {
      const ends = Object.fromEntries(GEOMETRY_FIELDS.map(field => [field, String(row[field] ?? '').trim() === '' ? bank[field] ?? '' : row[field]]));
      [bank.conduits, added] = merge(bank.conduits, { ...row, ...ends, conduit_id: conduitId, ductbankTag: bank.tag });
      return { ...result, ductbankTag: String(bank.tag), status: /** @type {'added' | 'kept'} */ (added ? 'added' : 'kept') };
    }
    [standalone, added] = merge(standalone, { ...row, conduit_id: conduitId, ...(result.ductbankTag ? { ductbankTag: result.ductbankTag } : {}) });
    return { ...result, status: /** @type {'added' | 'kept' | 'no-ductbank'} */ (added && result.ductbankTag ? 'no-ductbank' : added ? 'added' : 'kept') };
  });
  return { ductbanks: banks, conduits: standalone, rows: results };
}

/** What the import did, for the dialog. @param {ReturnType<typeof planConduitListImport>} plan */
export function describeConduitListImport({ rows }) {
  const count = (/** @type {string} */ status) => rows.filter(row => row.status === status).length;
  const conduits = (/** @type {number} */ total) => `${total} conduit${total === 1 ? '' : 's'}`;
  const orphans = [...new Set(rows.filter(row => row.status === 'no-ductbank').map(row => row.ductbankTag))];
  const added = count('added') + count('no-ductbank');
  return [
    added ? `${conduits(added)} added to the schedule and saved.` : 'No conduits were added.',
    count('kept') ? `${conduits(count('kept'))} already on the schedule: only blank values were filled.` : '',
    orphans.length ? `No ductbank ${orphans.join(', ')} on the schedule: ${conduits(count('no-ductbank'))} added as standalone. They move into the ductbank once it is added.` : '',
    count('no-id') ? `${count('no-id')} row${count('no-id') === 1 ? ' has' : 's have'} no conduit ID and ${count('no-id') === 1 ? 'was' : 'were'} left out.` : ''
  ].filter(Boolean).join(' ');
}
