// @ts-check
/**
 * What the routes of Optimal Route depend on, as one fingerprint.
 *
 * Routes used to be compared with the whole project, so a breaker placed on a panel made every route old. The router
 * reads only the fields below (src/routing/routingProjectAdapter.mjs) and the fill limit of the Design Basis, so only
 * they count. tests/routeInputs.test.mjs fails when the adapter reads a field that is not listed.
 *
 * Routes saved without this record are compared with the whole project, as before.
 */

import { normalizeDesignBasis } from './designBasis.mjs';
import { trayInsideWidthIn, trayPlanningAllowance, trayUsableDepthIn } from './trayAllowance.mjs';

/** Raised when the same project would give another fingerprint. */
export const ROUTE_INPUTS_VERSION = 1;

const ENDS = ['start_x', 'start_y', 'start_z', 'end_x', 'end_y', 'end_z'];

/** What the router keeps a tray to, saved with the routes. Before December 2026 it was the share of the cross-section alone. */
const TRAY_LIMIT = 'nec';

/** The fields that decide a route, for each kind of row. @type {Readonly<Record<'cables' | 'trays' | 'conduits' | 'ductbanks', readonly string[]>>} */
export const ROUTE_FIELDS = Object.freeze({
  cables: Object.freeze([
    'id', 'tag', 'cable_tag', 'name', 'from_tag', 'to_tag', ...ENDS, 'raceway_ids', 'manual_path', 'allowed_cable_group', 'parallel_count',
    // The outside diameter as entered, and what it is estimated from when it is blank
    'cable_od', 'diameter', 'OD', 'od', 'conductor_size', 'conductors', 'conductor_material', 'insulation_thickness', 'shielding_jacket', 'weight',
  ]),
  trays: Object.freeze([
    'tray_id', ...ENDS, 'inside_width', 'insideWidth', 'width', 'usable_inside_depth', 'usableInsideDepth', 'tray_depth', 'load_depth', 'height',
    'depth', 'num_slots', 'slot_groups', 'tray_type', 'allowed_cable_group', 'path',
  ]),
  conduits: Object.freeze([
    'id', 'tag', 'tray_id', 'conduit_id', 'ductbankTag', 'ductbank_tag', 'ductbank', 'type', 'conduit_type', 'trade_size', 'diameter', ...ENDS, 'path',
    'row', 'column', 'col', 'allowed_cable_group',
  ]),
  ductbanks: Object.freeze([
    'id', 'tag', 'ductbank_id', 'outline', ...ENDS, 'width', 'inside_width', 'height', 'depth', 'conduit_spacing', 'spacing',
  ]),
});

/** Nothing entered reads the same however it is stored, and so do 4 and "4". @param {any} value */
function comparable(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') {
    const text = JSON.stringify(value);
    return text === '[]' || text === '{}' ? '' : text;
  }
  return String(value).trim();
}

/** @param {any} row @param {readonly string[]} fields */
const rowText = (row, fields) => JSON.stringify(fields.flatMap(field => {
  const value = comparable(row?.[field]);
  return value ? [[field, value]] : [];
}));

/** The rows as text, in an order of their own: where a row stands in its schedule is no input. @param {any} rows @param {readonly string[]} fields */
const rowTexts = (rows, fields) => (Array.isArray(rows) ? rows : []).map(row => rowText(row, fields)).filter(text => text !== '[]').sort();

/** Two 32-bit hashes of one text, so that two projects do not agree by chance. @param {string} text */
function fingerprint(text) {
  let first = 0x811c9dc5;
  let second = 0x9e3779b9;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    first = Math.imul(first ^ code, 0x01000193);
    second = Math.imul(second ^ code, 0x5bd1e995);
    second ^= second >>> 15;
  }
  return `${(first >>> 0).toString(36)}-${(second >>> 0).toString(36)}`;
}

/**
 * @param {{ cables?: any[], trays?: any[], conduits?: any[], ductbanks?: any[], designBasis?: any }} project
 * @returns {{ version: number, trayLimit: string, fingerprint: string }} saved with the routes as `routeInputs`
 */
export function captureRouteInputs({ cables = [], trays = [], conduits = [], ductbanks = [], designBasis = null } = {}) {
  const banks = Array.isArray(ductbanks) ? ductbanks : [];
  return {
    version: ROUTE_INPUTS_VERSION,
    trayLimit: TRAY_LIMIT,
    fingerprint: fingerprint(JSON.stringify([
      rowTexts(cables, ROUTE_FIELDS.cables), rowTexts(trays, ROUTE_FIELDS.trays), rowTexts(conduits, ROUTE_FIELDS.conduits),
      // A conduit belongs to its ductbank, so the two stay together.
      banks.map(bank => [rowText(bank, ROUTE_FIELDS.ductbanks), rowTexts(bank?.conduits, ROUTE_FIELDS.conduits)]).sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1)),
      /** @type {any} */ (normalizeDesignBasis(designBasis)).routingDefaults?.fillLimitPct ?? null,
    ])),
  };
}

/**
 * Whether saved routes hold a record that can be compared.
 * @param {any} saved
 */
export const hasRouteInputs = saved => saved?.routeInputs?.version === ROUTE_INPUTS_VERSION && Boolean(saved.routeInputs.fingerprint);

/**
 * Whether saved routes were made when a tray could be filled past its NEC allowance, in a project where that makes a
 * difference: one with a tray whose share of the cross-section is more than the allowance. Conduits have not changed.
 * @param {any} saved @param {{ trays?: any[], designBasis?: any }} project
 */
export function madeWithEarlierTrayLimit(saved, { trays = [], designBasis = null } = {}) {
  if (!saved || saved.routeInputs?.trayLimit === TRAY_LIMIT) return false;
  const share = Number(/** @type {any} */ (normalizeDesignBasis(designBasis)).routingDefaults?.fillLimitPct) / 100;
  return (Array.isArray(trays) ? trays : []).some(tray => {
    const allowance = trayPlanningAllowance(tray);
    return allowance !== null && (trayInsideWidthIn(tray) || 0) * (trayUsableDepthIn(tray) || 0) * share > allowance * (1 + 1e-9);
  });
}
