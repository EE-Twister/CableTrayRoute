// @ts-check
/** One cost estimate from quantities to parts of the total: for a project's schedules and routes, or for typed quantities. */
import {
  estimateCableCosts, estimateConduitCosts, estimateDuctbankCosts, estimateTrayCosts, estimateTraySupportCosts, summarizeCosts,
} from './costEstimate.mjs';
import { listEveryConduit } from './projectConduits.mjs';
import { buildRouteQuantityLedger, parentOf } from './routeCostAssurance.mjs';

const key = (/** @type {any} */ value) => String(value || '').toLowerCase();
const cableTag = (/** @type {any} */ cable) => cable.cable_tag || cable.tag || cable.name || cable.id;
const trayTag = (/** @type {any} */ tray) => tray.tray_id || tray.id || tray.tag;
const conduitTag = (/** @type {any} */ conduit) => conduit.conduit_id || conduit.id || conduit.tag;

/**
 * Prices a project. With complete routes the quantities are those the routes use. Without them they are the ones of
 * the schedules, and tray supports and ductbank, which are counted from routes, are left out.
 * @param {{ cables?: any[], trays?: any[], conduits?: any[], ductbanks?: any[], routeResults?: any[], prices?: any, supportSpacingFt?: number }} project
 *   `supportSpacingFt` is the project's own, or left out for the usual one
 */
export function runCostEstimate({ cables = [], trays = [], conduits = [], ductbanks = [], routeResults = [], prices = {}, supportSpacingFt }) {
  const ledger = buildRouteQuantityLedger(/** @type {any} */ ({ routeResults, cables, trays, conduits, ductbanks, options: { traySupportSpacingFt: supportSpacingFt } }));
  const rowsOf = (/** @type {string} */ type) => new Map(ledger.rows.filter((/** @type {any} */ row) => row.type === type).map((/** @type {any} */ row) => [key(row.id), row]));
  const [cableRows, trayRows] = ['cable', 'tray'].map(rowsOf);
  // C1 of one ductbank is not C1 of another, so a conduit is found by its ductbank and its ID.
  const placeOf = (/** @type {any} */ parent, /** @type {any} */ id) => `${key(parent)}:${key(id)}`;
  const conduitRows = new Map(ledger.rows.filter((/** @type {any} */ row) => row.type === 'conduit').map((/** @type {any} */ row) => [placeOf(row.ductbankId, row.conduitId), row]));
  const allConduits = listEveryConduit({ conduits, ductbanks });
  const routeScoped = ledger.status === 'pass' && ledger.summary.routes > 0;
  const scopedCables = routeScoped ? cables.filter(cable => cableRows.has(key(cableTag(cable)))) : cables;
  const scopedTrays = routeScoped
    ? trays.filter(tray => trayRows.has(key(trayTag(tray)))).map(tray => { const row = trayRows.get(key(trayTag(tray))); return { ...tray, length_ft: row.quantity, support_quantity: row.supportQuantity || 0 }; })
    : trays;
  const scopedConduits = routeScoped
    ? allConduits.flatMap(conduit => {
      const row = conduitRows.get(placeOf(parentOf(conduit), conduitTag(conduit)));
      return row ? [{ ...conduit, conduit_id: row.id === row.conduitId ? conduitTag(conduit) : row.id, length_ft: row.quantity }] : [];
    })
    : allConduits;
  const ductbank = routeScoped ? estimateDuctbankCosts(ductbanks, ledger.rows, prices) : { lineItems: [], assemblies: [] };
  return {
    lineItems: [
      ...estimateCableCosts(scopedCables, routeResults, prices), ...estimateTrayCosts(scopedTrays, prices), ...estimateConduitCosts(scopedConduits, prices),
      ...(routeScoped ? estimateTraySupportCosts(scopedTrays, prices) : []), ...ductbank.lineItems,
    ],
    ductbankAssemblies: ductbank.assemblies,
    routeScoped,
    /** Parts of the project that no line stands for. */
    leftOut: routeScoped ? [] : [...(trays.length ? ['Tray Support'] : []), ...(ductbanks.length ? ['Ductbank'] : [])],
  };
}

/**
 * Typed quantities, priced by the same functions.
 * @param {Array<{ row: number, item: string, tag?: string, size?: string, conductors?: number | null, sets?: number | null, length?: number | null }>} rows
 * @param {any} [prices]
 * @returns {{ lineItems: any[], problems: Array<{ row: number, field: string, message: string }> }}
 */
export function priceTypedQuantities(rows, prices = {}) {
  /** @type {Array<{ row: number, field: string, message: string }>} */
  const problems = [];
  const lineItems = rows.flatMap(({ row, item, tag, size = '', conductors, sets, length }) => {
    if (!(Number(length) > 0)) problems.push({ row, field: 'length', message: 'enter a length above 0, so that it is counted.' });
    if (!size) problems.push({ row, field: 'size', message: 'enter a size, so that it is priced.' });
    if (!(Number(length) > 0) || !size) return [];
    const name = tag || `Row ${row}`;
    const bare = size.replace(/\s*(in|inch|")\.?$/i, '').trim();
    const [line] = item === 'tray' ? estimateTrayCosts([{ tray_id: name, tray_type: 'Ladder', inside_width: bare, length_ft: length }], prices)
      : item === 'conduit' ? estimateConduitCosts([{ conduit_id: name, trade_size: bare, length_ft: length }], prices)
        : estimateCableCosts([{ tag: name, conductor_size: size, conductors: conductors || 1, parallel_count: sets || 1, length }], [], prices);
    if (line.usedDefaultPrice) problems.push({ row, field: 'size', message: `no price is listed for ${size}, so a general figure is used.` });
    return [line];
  });
  return { lineItems, problems };
}

const ORDER = ['Cable', 'Tray', 'Tray Support', 'Conduit', 'Ductbank'];
/** What a part is called on the page. @type {Record<string, string>} */
const PART_NAMES = { Cable: 'Cable', Tray: 'Tray', 'Tray Support': 'Tray supports', Conduit: 'Conduit', Ductbank: 'Ductbank', Contingency: 'Contingency' };
export const partName = (/** @type {string} */ category) => PART_NAMES[category] || category;

const isUnpriced = (/** @type {any} */ item) => Number(item.quantity) > 0 && !(Number(item.totalCost) > 0);

/**
 * The parts of the total, contingency last. A part with a quantity and no price stays in the list: it is missing from
 * the total, and that has to be seen.
 * @param {any[]} lineItems @param {number} contingency in dollars @param {string[]} [leftOut]
 * @returns {{ total: number, parts: Array<{ category: string, label: string, value: number, share: number, lines: number, unpriced: number, state: 'priced' | 'partly' | 'unpriced' | 'left out' }> }}
 */
export function costSplit(lineItems, contingency, leftOut = []) {
  const { categories, grandTotal } = summarizeCosts(lineItems);
  const total = grandTotal + contingency;
  const share = (/** @type {number} */ value) => (total > 0 ? value / total : 0);
  const names = [...new Set([...ORDER, ...Object.keys(categories)])].filter(category => categories[category] || leftOut.includes(category));
  const parts = names.map(category => {
    const lines = lineItems.filter(item => (item.category || 'Other') === category && Number(item.quantity) > 0);
    const unpriced = lines.filter(isUnpriced).length;
    const value = categories[category]?.totalCost || 0;
    /** @type {'priced' | 'partly' | 'unpriced' | 'left out'} */
    const state = !lines.length && leftOut.includes(category) ? 'left out' : lines.length && unpriced === lines.length ? 'unpriced' : unpriced ? 'partly' : 'priced';
    return { category, label: partName(category), value, share: share(value), lines: lines.length, unpriced, state };
  }).filter(part => part.lines || part.state === 'left out');
  if (contingency > 0) parts.push({ category: 'Contingency', label: PART_NAMES.Contingency, value: contingency, share: share(contingency), lines: 0, unpriced: 0, state: 'priced' });
  return { total, parts };
}
