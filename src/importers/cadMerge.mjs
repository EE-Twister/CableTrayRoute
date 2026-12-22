// @ts-check
/**
 * Merge trays and conduits read from a CAD file (./revit.mjs) into the
 * project's schedules. Rows are matched by their ID, only the values the file
 * gives are changed, and rows the file does not have are kept. Pure: the
 * caller shows the plan and stores the result.
 */

import { listEveryConduit } from '../../analysis/projectConduits.mjs';

/** @typedef {Record<string, any>} Row */
/** @typedef {{ id: string, ductbankTag?: string, changes: Array<{ field: string, from: any, to: any }> }} RowUpdate */
/**
 * @typedef {object} MergePlan
 * @property {Row[]} rows The schedule after the import.
 * @property {string[]} added IDs added ('' for a row without one).
 * @property {RowUpdate[]} updated
 * @property {number} unchanged Rows of the file that match the project already.
 * @property {string[]} ambiguous IDs left alone: more than one row has that ID.
 * @property {number} unsized Added rows the file gives no size for.
 */

const GEOMETRY_FIELDS = ['start_x', 'start_y', 'start_z', 'end_x', 'end_y', 'end_z'];

/** @param {unknown} value */
const text = value => String(value ?? '').trim();
/** @param {unknown} value */
const matchKey = value => text(value).toLowerCase();
/** @param {unknown} value */
const isBlank = value => value === undefined || value === null || text(value) === '';
/** @param {unknown} value */
const positive = value => (Number(value) > 0 ? value : undefined);

/**
 * @param {unknown} left
 * @param {unknown} right
 */
function sameValue(left, right) {
  if (!isBlank(left) && !isBlank(right) && Number.isFinite(Number(left)) && Number.isFinite(Number(right))) {
    return Math.abs(Number(left) - Number(right)) < 1e-6;
  }
  if (typeof left === 'object' || typeof right === 'object') return JSON.stringify(left) === JSON.stringify(right);
  return text(left) === text(right);
}

/**
 * The parser names a tray's ID, width and height `id`, `width` and `height`;
 * the Raceway Schedule reads `tray_id`, `inside_width` and `tray_depth`.
 * @param {Row} item
 * @returns {Row}
 */
function trayRow(item) {
  const { id, width, height, ...rest } = item;
  return { ...rest, tray_id: text(id), inside_width: positive(width), tray_depth: positive(height) };
}

/**
 * @param {Row} item
 * @returns {Row}
 */
function conduitRow(item) {
  const { id, ...rest } = item;
  return { ...rest, conduit_id: text(item.conduit_id) || text(id) };
}

/**
 * @param {Row[]} rows
 * @param {(row: Row) => string} idOf
 * @returns {Map<string, Row[]>}
 */
function groupById(rows, idOf) {
  /** @type {Map<string, Row[]>} */
  const groups = new Map();
  rows.forEach(row => {
    const key = matchKey(idOf(row));
    if (!key) return;
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  });
  return groups;
}

/**
 * Conduits are numbered per ductbank, so C1 can exist in several of them. An
 * item that names no ductbank can mean any of them.
 * @param {Row} row
 * @param {Row} item
 */
const sameDuctbank = (row, item) => isBlank(item.ductbankTag) || matchKey(row.ductbankTag) === matchKey(item.ductbankTag);

/**
 * @param {Row[]} incoming
 * @param {Row[]} existing
 * @param {{ idField: string, requiredFields: string[], sizeFields: string[] }} options
 * @returns {MergePlan}
 */
function mergeRows(incoming, existing, { idField, requiredFields, sizeFields }) {
  const rows = existing.map(row => ({ ...row }));
  /** @type {MergePlan} */
  const plan = { rows, added: [], updated: [], unchanged: 0, ambiguous: [], unsized: 0 };
  // Rows an earlier version imported have their ID only in `id`.
  const existingById = groupById(rows, row => text(row[idField]) || text(row.id));
  const incomingById = groupById(incoming, row => row[idField]);
  incoming.forEach(item => {
    const id = text(item[idField]);
    const targets = (existingById.get(matchKey(id)) || []).filter(row => sameDuctbank(row, item));
    const repeated = targets.length > 0
      && (incomingById.get(matchKey(id)) || []).some(other => other !== item && targets.some(row => sameDuctbank(row, other)));
    if (targets.length > 1 || repeated) {
      if (!plan.ambiguous.includes(id)) plan.ambiguous.push(id);
      return;
    }
    const given = Object.entries(item).filter(([, value]) => !isBlank(value));
    if (!targets.length) {
      // An empty value shows as missing on the schedule; an absent one would
      // take the first choice of the list, such as a 2 in wide tray.
      const blanks = Object.fromEntries([...GEOMETRY_FIELDS, ...requiredFields].map(field => [field, '']));
      rows.push({ [idField]: id, ...blanks, ...Object.fromEntries(given) });
      plan.added.push(id);
      if (sizeFields.some(field => isBlank(item[field]))) plan.unsized += 1;
      return;
    }
    const [target] = targets;
    const changes = given
      .filter(([field, value]) => field !== idField && !sameValue(target[field], value))
      .map(([field, to]) => ({ field, from: target[field] ?? '', to }));
    if (!changes.length) {
      plan.unchanged += 1;
      return;
    }
    if (isBlank(target[idField])) target[idField] = id;
    changes.forEach(({ field, to }) => { target[field] = to; });
    plan.updated.push({ id: text(target[idField]), ...(isBlank(target.ductbankTag) ? {} : { ductbankTag: text(target.ductbankTag) }), changes });
  });
  return plan;
}

/**
 * Plan a CAD import against the project's current raceways.
 * @param {{ trays?: Row[], conduits?: Row[] }} parsed Result of parseRevit().
 * @param {{ trays?: Row[], conduits?: Row[], ductbanks?: Row[] }} project
 * @returns {{ trays: MergePlan, conduits: MergePlan, ductbanks: Row[] | null, hasChanges: boolean, isEmpty: boolean }}
 *   `ductbanks` is set only when a conduit inside a ductbank changes.
 */
export function planCadImport(parsed = {}, project = {}) {
  const incomingTrays = (parsed.trays || []).map(trayRow);
  const incomingConduits = (parsed.conduits || []).map(conduitRow);
  const trays = mergeRows(incomingTrays, project.trays || [], {
    idField: 'tray_id',
    requiredFields: ['inside_width', 'tray_depth', 'tray_type'],
    sizeFields: ['inside_width', 'tray_depth']
  });
  // A ductbank's conduits are matched too. They are stored with the ductbank and not added to the list.
  const listed = project.conduits || [];
  const inDuctbanks = listEveryConduit({ ductbanks: project.ductbanks }).filter(conduit => !listed.some(row => (
    matchKey(row.ductbankTag) === matchKey(conduit.ductbankTag) && matchKey(row.conduit_id) === matchKey(conduit.conduit_id))));
  const conduits = mergeRows(incomingConduits, [...listed, ...inDuctbanks], {
    idField: 'conduit_id',
    requiredFields: ['type', 'trade_size'],
    sizeFields: ['trade_size']
  });
  conduits.rows.splice(listed.length, inDuctbanks.length);
  const embedded = conduits.updated.filter(update => update.ductbankTag);
  const hasChanges = [trays, conduits].some(plan => plan.added.length || plan.updated.length);
  return {
    trays,
    conduits,
    ductbanks: embedded.length ? updateEmbeddedConduits(project.ductbanks || [], embedded) : null,
    hasChanges,
    isEmpty: !incomingTrays.length && !incomingConduits.length
  };
}

/**
 * The Raceway Schedule also keeps a ductbank's conduits inside the ductbank.
 * @param {Row[]} ductbanks
 * @param {RowUpdate[]} updates
 * @returns {Row[]}
 */
function updateEmbeddedConduits(ductbanks, updates) {
  return ductbanks.map(bank => (Array.isArray(bank.conduits) ? {
    ...bank,
    conduits: bank.conduits.map((/** @type {Row} */ conduit) => {
      const update = updates.find(entry => matchKey(entry.ductbankTag) === matchKey(bank.tag)
        && matchKey(entry.id) === matchKey(conduit.conduit_id));
      return update ? { ...conduit, ...Object.fromEntries(update.changes.map(({ field, to }) => [field, to])) } : conduit;
    })
  } : bank));
}

const FIELD_LABELS = /** @type {Record<string, string>} */ ({
  inside_width: 'width', tray_depth: 'depth', tray_type: 'type', trade_size: 'trade size', cover_condition: 'cover',
  num_slots: 'slots', slot_groups: 'slot groups', allowed_cable_group: 'allowed group', bim_guid: 'BIM ID'
});

/** @param {RowUpdate} update */
function describeUpdate(update) {
  const moved = update.changes.some(change => GEOMETRY_FIELDS.includes(change.field));
  const show = (/** @type {any} */ value) => (isBlank(value) ? 'blank' : typeof value === 'object' ? JSON.stringify(value) : text(value));
  const parts = update.changes
    .filter(change => !GEOMETRY_FIELDS.includes(change.field))
    .map(change => `${FIELD_LABELS[change.field] || change.field.replace(/_/g, ' ')} ${show(change.from)} to ${show(change.to)}`);
  if (moved) parts.unshift('new start or end point');
  return `${update.ductbankTag ? `${update.ductbankTag} ` : ''}${update.id}: ${parts.join(', ')}`;
}

/** @param {number} count @param {string} noun */
const counted = (count, noun) => `${count} ${noun}${count === 1 ? '' : 's'}`;

/**
 * The lines shown before a CAD import is applied.
 * @param {ReturnType<typeof planCadImport>} plan
 * @param {{ maxUpdates?: number }} [options]
 * @returns {string[]}
 */
export function describeCadImport(plan, { maxUpdates = 12 } = {}) {
  /** @type {string[]} */
  const lines = [];
  /** @type {Array<[string, MergePlan]>} */
  const kinds = [['tray', plan.trays], ['conduit', plan.conduits]];
  kinds.forEach(([noun, part]) => {
    if (part.added.length) {
      const names = part.added.filter(Boolean).slice(0, maxUpdates).join(', ');
      lines.push(`Add ${counted(part.added.length, noun)}${names ? `: ${names}` : ''}${part.added.filter(Boolean).length > maxUpdates ? ', …' : ''}.`);
      const unnamed = part.added.filter(id => !id).length;
      if (unnamed) lines.push(`${counted(unnamed, noun)} in the file ${unnamed === 1 ? 'has' : 'have'} no ID. Enter one in the Raceway Schedule.`);
      if (part.unsized) lines.push(`The file gives no size for ${part.unsized} of the added ${noun}s. Enter it in the Raceway Schedule.`);
    }
    if (part.updated.length) {
      lines.push(`Change ${counted(part.updated.length, `existing ${noun}`)}:`);
      part.updated.slice(0, maxUpdates).forEach(update => lines.push(describeUpdate(update)));
      if (part.updated.length > maxUpdates) lines.push(`and ${part.updated.length - maxUpdates} more.`);
    }
    if (part.ambiguous.length) {
      lines.push(`Leave ${part.ambiguous.join(', ')} unchanged: more than one ${noun} has that ID.`);
    }
  });
  if (plan.hasChanges) lines.push('Trays and conduits that are not in the file are kept.');
  return lines;
}
