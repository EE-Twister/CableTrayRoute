// @ts-check
/**
 * Results that go back into the Cable Schedule: what would change, side by side, and nothing written until it is ticked.
 *
 *   const proposal = proposeCableChanges(getCables(), [{ cable: 'CBL-101', values: { length: 132.4 } }]);
 *   const { cables, written, skipped } = applyCableProposals(getCables(), proposal.rows.filter(row => row.ticked));
 *
 * src/components/scheduleProposalDialog.js shows the rows and writes them.
 */
import { cableLengthFt, withoutReplacedLengths } from '../utils/cableLength.mjs';
import { replacedDimensionNotes, withoutReplacedDimensions } from '../utils/cableDimensions.mjs';
import { conductorMaterialOf, conductorSizeKey } from '../utils/conductorSize.mjs';
import { cableRunCount } from './cableScheduleFields.mjs';
import { cableTag } from './racewayAssignments.mjs';

/**
 * @typedef {{
 *   key: string, id: string, tag: string, field: string, label: string, unit: string,
 *   before: any, after: any, note: string, ticked: boolean
 * }} ProposedChange
 */

/** @param {any} value */
const text = value => String(value ?? '').trim();
/** @param {any} value */
const number = value => (text(value) !== '' && Number.isFinite(Number(value)) ? Number(value) : null);
/** @param {string} field */
const typed = field => ({
  /** @param {any} cable */
  read: cable => text(cable?.[field]),
  /** @param {any} cable @param {any} value */
  write: (cable, value) => ({ ...cable, [field]: value }),
});
/** @param {any} a @param {any} b */
const sameNumber = (a, b) => number(a) !== null && number(b) !== null && Math.abs(Number(a) - Number(b)) < 0.05;
/** @param {any} a @param {any} b */
const sameText = (a, b) => text(a).toLowerCase() === text(b).toLowerCase();
/** @param {any} a @param {any} b */
const sameSize = (a, b) => text(a) !== '' && conductorSizeKey(a) === conductorSizeKey(b);

/**
 * The Cable Schedule columns that a result can fill: how each is read as it stands, compared and written.
 * @type {Record<string, { label: string, unit: string, read: (cable: any) => any, same: (a: any, b: any) => boolean, write: (cable: any, value: any) => any }>}
 */
export const PROPOSAL_FIELDS = {
  length: { label: 'Length', unit: 'ft', same: sameNumber, ...typed('length'), read: cable => (cableLengthFt(cable) > 0 ? Number(cableLengthFt(cable).toFixed(2)) : '') },
  conductor_size: { label: 'Conductor size', unit: '', same: sameSize, ...typed('conductor_size') },
  conductor_material: { label: 'Conductor material', unit: '', same: sameText, ...typed('conductor_material'), read: cable => text(cable?.conductor_material) && conductorMaterialOf(cable.conductor_material, cable.conductor_size) },
  parallel_count: {
    label: 'Sets in parallel', unit: '', same: sameNumber,
    read: cable => cableRunCount(cable),
    // Older names of the same column, which some pages read first.
    write: (cable, value) => ({ ...cable, parallel_count: value, ...(cable.parallel_runs !== undefined ? { parallel_runs: value } : {}), ...(cable.parallel !== undefined ? { parallel: value } : {}) }),
  },
  ground_size: { label: 'Ground conductor size', unit: '', same: sameSize, ...typed('ground_size') },
  ocpd_rating: { label: 'Breaker or fuse rating', unit: 'A', same: sameNumber, ...typed('ocpd_rating') },
  cable_od: { label: 'Cable O.D.', unit: 'in', same: (a, b) => number(a) !== null && number(b) !== null && Math.abs(Number(a) - Number(b)) < 0.0005, ...typed('cable_od') },
};

/** @param {any[]} cables @param {any} wanted a row, an id or a tag @returns {any} null when none or several fit */
function findCable(cables, wanted) {
  if (wanted && typeof wanted === 'object') {
    if (cables.includes(wanted)) return wanted;
    return (text(wanted.id) && cables.find(cable => text(cable.id) === text(wanted.id))) || findCable(cables, cableTag(wanted) || wanted.name);
  }
  const byId = cables.filter(cable => text(cable?.id) !== '' && text(cable.id) === text(wanted));
  if (byId.length === 1) return byId[0];
  const byTag = cables.filter(cable => text(cableTag(cable)) !== '' && sameText(cableTag(cable), wanted));
  return byTag.length === 1 ? byTag[0] : null;
}

/**
 * @param {any[]} cables the Cable Schedule as it is stored now
 * @param {Array<{ cable: any, values: Record<string, any>, note?: string }>} results `cable` is a row, id or tag; `values` by column
 * @param {{ tick?: 'blank'|'all' }} [options] 'blank' ticks only what fills an empty cell, so replacing a value is the
 *   user's own choice; 'all' suits a result that somebody just sent to one cable
 * @returns {{ rows: ProposedChange[], same: number, notFound: string[] }} `same` counts the values that already agree
 */
export function proposeCableChanges(cables, results, { tick = 'blank' } = {}) {
  const schedule = Array.isArray(cables) ? cables : [];
  /** @type {ProposedChange[]} */
  const rows = [];
  /** @type {string[]} */
  const notFound = [];
  let same = 0;
  for (const { cable: wanted, values, note = '' } of results || []) {
    const cable = findCable(schedule, wanted);
    if (!cable) { notFound.push(text(typeof wanted === 'object' ? cableTag(wanted) || wanted?.name || wanted?.cable : wanted)); continue; }
    for (const [field, value] of Object.entries(values || {})) {
      const column = PROPOSAL_FIELDS[field];
      if (!column) throw new Error(`Unknown Cable Schedule column: ${field}`);
      if (text(value) === '') continue;
      const before = column.read(cable);
      if (column.same(before, value)) { same += 1; continue; }
      const id = text(cable.id) || text(cableTag(cable));
      rows.push({
        key: `${id}:${field}`, id, tag: text(cableTag(cable)), field, label: column.label, unit: column.unit,
        before, after: value, note, ticked: tick === 'all' || text(before) === '',
      });
    }
  }
  return { rows, same, notFound };
}

/**
 * Write the accepted rows. A cell that was changed since the list was made is left alone.
 * @param {any[]} cables the Cable Schedule as it is stored now
 * @param {ProposedChange[]} accepted
 * @returns {{ cables: any[], written: ProposedChange[], skipped: Array<{ change: ProposedChange, reason: string }>, notes: string[] }}
 *   `notes` say which outside diameters went with the cables they belonged to
 */
export function applyCableProposals(cables, accepted) {
  const schedule = Array.isArray(cables) ? cables : [];
  /** @type {ProposedChange[]} */
  const written = [];
  /** @type {Array<{ change: ProposedChange, reason: string }>} */
  const skipped = [];
  /** @type {Map<any, any>} */
  const changed = new Map();
  for (const change of accepted || []) {
    const cable = findCable(schedule, change.id);
    const column = PROPOSAL_FIELDS[change.field];
    if (!cable) { skipped.push({ change, reason: `${change.tag} is no longer in the Cable Schedule.` }); continue; }
    const now = column.read(cable);
    if (text(now) !== text(change.before)) {
      skipped.push({ change, reason: `${change.label} of ${change.tag} was changed to ${text(now) || 'blank'} in the meantime.` });
      continue;
    }
    changed.set(cable, column.write(changed.get(cable) ?? cable, change.after));
    written.push(change);
  }
  const next = schedule.map(cable => {
    const after = changed.get(cable);
    return after ? withoutReplacedDimensions(cable, withoutReplacedLengths(cable, after)) : cable;
  });
  return { cables: next, written, skipped, notes: replacedDimensionNotes(schedule.filter(cable => changed.has(cable)), next) };
}
