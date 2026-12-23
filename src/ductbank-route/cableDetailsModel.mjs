// @ts-check
// What the cable key and the cable pop-up beside the ductbank drawing say. No DOM: cableDetailsView.mjs shows it.
import { conduitFillLimit, normalizeDuctbankId } from './issueModel.js';

/**
 * @typedef {import('./crossSectionModel.mjs').CableKeyEntry} CableKeyEntry
 * @typedef {{ conduitId: string, focused: boolean, open: boolean, cables: CableKeyEntry[] }} CableKeyGroup
 * @typedef {{ label: string, detail: string, tone: 'success' | 'warning' | 'error' | 'neutral' }} CableStatus
 */

/** With this many cables or fewer, every group of the key starts open. */
const ALL_OPEN_LIMIT = 12;

/** @param {number} count @param {string} word */
const counted = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

/** @param {any} value @param {string} [suffix] @param {string} [empty] */
export function valueText(value, suffix = '', empty = 'Not provided') {
  const text = String(value ?? '').trim();
  return text ? `${text}${suffix}` : empty;
}

/** @param {any} amps */
const loadText = amps => {
  const load = Number.parseFloat(amps);
  return Number.isFinite(load) ? `${load.toFixed(0)} A` : 'Not provided';
};

/**
 * The cable key by conduit: the conduit opened from Routing Results first, then in natural order.
 * @param {CableKeyEntry[]} entries
 * @param {string} focusedConduitId '' when no conduit was opened from Routing Results
 * @returns {{ summary: string, groups: CableKeyGroup[] }}
 */
export function cableKey(entries, focusedConduitId) {
  if (!entries.length) return { summary: 'No assigned cables', groups: [] };
  /** @type {Map<string, CableKeyEntry[]>} */
  const byConduit = new Map();
  entries.forEach(entry => {
    const conduitId = normalizeDuctbankId(entry.conduitId) || 'Unassigned';
    byConduit.set(conduitId, [...(byConduit.get(conduitId) || []), entry]);
  });
  const groups = [...byConduit]
    .sort(([left], [right]) => {
      if (left === focusedConduitId) return -1;
      if (right === focusedConduitId) return 1;
      return left.localeCompare(right, undefined, { numeric: true, sensitivity: 'base' });
    })
    .map(([conduitId, cables], index) => {
      const focused = Boolean(focusedConduitId) && conduitId === focusedConduitId;
      return { conduitId, focused, open: focused || (!focusedConduitId && index === 0) || entries.length <= ALL_OPEN_LIMIT, cables };
    });
  return { summary: `${counted(entries.length, 'cable')} across ${counted(groups.length, 'conduit')}`, groups };
}

/**
 * How full the cable's conduit is against its limit.
 * @param {{ conduit_id: string }} cable
 * @param {{ cables: any[], fillPct: number } | undefined} fill of its conduit
 * @returns {CableStatus}
 */
export function cableFillStatus(cable, fill) {
  if (!fill) return { label: 'No conduit fill data', detail: 'Assign this cable to an existing conduit.', tone: 'warning' };
  const count = fill.cables.length;
  const limit = conduitFillLimit(count);
  const fillPct = Number.isFinite(fill.fillPct) ? fill.fillPct : 0;
  return {
    label: `${fillPct.toFixed(1)}% fill`,
    detail: `${cable.conduit_id} limit ${limit}% with ${counted(count, 'cable')}`,
    tone: fillPct > limit ? 'error' : fillPct > limit * 0.8 ? 'warning' : 'success'
  };
}

/**
 * @param {boolean | undefined} over whether the cable is over its limit, undefined when that isn't known yet
 * @returns {CableStatus}
 */
export function cableAmpacityStatus(over) {
  if (over === undefined) {
    return { label: 'Ampacity not calculated', detail: 'Run thermal analysis or refresh ampacity estimates for more detail.', tone: 'neutral' };
  }
  return over
    ? { label: 'Ampacity warning', detail: 'Estimated load exceeds an available ampacity estimate.', tone: 'error' }
    : { label: 'Ampacity OK', detail: 'Estimated load is within available ampacity estimates.', tone: 'success' };
}

/**
 * The properties in the pop-up, as [label, value].
 * @param {Record<string, any>} cable
 * @param {string} diameter in the chosen units
 * @returns {[string, string][]}
 */
export function cableProperties(cable, diameter) {
  return [
    ['Type', valueText(cable.cable_type)],
    ['Conduit', valueText(cable.conduit_id, '', 'Unassigned')],
    ['Diameter', diameter],
    ['Conductors', valueText(cable.conductors)],
    ['Size', valueText(cable.conductor_size)],
    ['Load', loadText(cable.est_load)],
    ['Insulation', valueText(cable.insulation_type)],
    ['Rating', valueText(cable.insulation_rating, ' C')]
  ];
}

/**
 * The tooltip of a cable in the drawing.
 * @param {string} tag
 * @param {string} conduitId where it is drawn
 * @param {Record<string, any> | null} cable its row, or null when there is none
 */
export function cableTitle(tag, conduitId, cable) {
  return cable
    ? `${tag}: ${valueText(cable.cable_type)} cable in ${valueText(cable.conduit_id, '', 'unassigned conduit')}`
    : `${tag}: cable in ${conduitId}`;
}
