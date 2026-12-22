// @ts-check
// Equipment grounding conductor (EGC) sizes under NEC 250.122.
//
// 250.122(A): at least the Table 250.122 size for the overcurrent device, but never
// required to be larger than the circuit conductors.
// 250.122(B): when the ungrounded conductors are made larger than the minimum for a reason
// other than ambient or conductor-count correction (voltage drop, mostly), a wire-type EGC
// grows by the same circular-mil ratio.
// Rule text and the worked example used in the tests:
// https://www.mikeholt.com/files/PDF/20_BG_250.122.pdf

import ampacity from '../ampacity.mjs';
import { NEC_AMPACITY_TABLE } from './autoSize.mjs';

/** Selected NEC Table 250.122 copper minimums. */
export const COPPER_EGC_MINIMUMS_BY_OCPD = [
  { maxOcpd: 15, size: '#14 AWG' },
  { maxOcpd: 20, size: '#12 AWG' },
  { maxOcpd: 60, size: '#10 AWG' },
  { maxOcpd: 100, size: '#8 AWG' },
  { maxOcpd: 200, size: '#6 AWG' },
  { maxOcpd: 300, size: '#4 AWG' },
  { maxOcpd: 400, size: '#3 AWG' },
  { maxOcpd: 500, size: '#2 AWG' },
  { maxOcpd: 600, size: '#1 AWG' },
  { maxOcpd: 800, size: '1/0 AWG' },
  { maxOcpd: 1000, size: '2/0 AWG' },
  { maxOcpd: 1200, size: '3/0 AWG' },
];

/** Cable fields that may hold the EGC size, in reading order. */
export const EGC_SIZE_FIELDS = [
  'ground_size',
  'egc_size',
  'ground_conductor',
  'grounding_conductor',
  'equipment_grounding_conductor',
];

/**
 * @param {unknown} ocpdRating
 * @returns {string|null}
 */
export function requiredCopperEgcSize(ocpdRating) {
  const rating = Number.parseFloat(String(ocpdRating ?? ''));
  if (!(rating > 0)) return null;
  return COPPER_EGC_MINIMUMS_BY_OCPD.find(entry => rating <= entry.maxOcpd)?.size ?? null;
}

/**
 * Circular mils of an AWG or kcmil size; 0 when it cannot be read as one.
 * @param {unknown} size
 */
export function conductorCircularMils(size) {
  const text = String(size ?? '').trim();
  return !text || /mm/i.test(text) ? 0 : ampacity.sizeToArea(text);
}

/**
 * The EGC size 250.122(B) asks for after the phase conductors grow: the smallest standard
 * size with at least baseSize x (toSize / fromSize) circular mils, and no larger than the
 * new phase conductor (250.122(A)).
 * @param {{ baseSize: string, fromSize: string, toSize: string }} sizes
 * @returns {string|null} null when a size cannot be read
 */
export function proportionalEgcSize({ baseSize, fromSize, toSize }) {
  const base = conductorCircularMils(baseSize);
  const from = conductorCircularMils(fromSize);
  const to = conductorCircularMils(toSize);
  if (!base || !from || !to) return null;
  const needed = Math.min(Math.max(base, base * to / from), to);
  return NEC_AMPACITY_TABLE.find(row => conductorCircularMils(row.size) >= needed - 1e-6)?.size ?? null;
}

/**
 * Write new conductor sizes to the schedule rows they were recommended for, growing the
 * recorded EGC with them. A row with no EGC size is left without one and reported, so
 * the user can add it.
 * @param {Record<string, any>[]} cables
 * @param {Map<string, string>} sizeByTag recommended conductor size by cable tag
 * @returns {{ cables: Record<string, any>[], changes: { tag: string, fromSize: string, toSize: string, egcFrom: string, egcTo: string, egcNote: string }[] }}
 */
export function applyConductorRecommendations(cables, sizeByTag) {
  /** @type {{ tag: string, fromSize: string, toSize: string, egcFrom: string, egcTo: string, egcNote: string }[]} */
  const changes = [];
  const updated = cables.map(cable => {
    const tag = cable.cable_tag || cable.tag || cable.id || '';
    const toSize = sizeByTag.get(tag);
    if (!toSize) return cable;
    const next = { ...cable, conductor_size: toSize };
    const fromSize = String(cable.conductor_size ?? '');
    const field = EGC_SIZE_FIELDS.find(name => String(cable[name] ?? '').trim()) || '';
    const egcFrom = field ? String(cable[field]).trim() : '';
    const change = { tag, fromSize, toSize, egcFrom, egcTo: egcFrom, egcNote: '' };
    changes.push(change);
    if (!egcFrom) {
      change.egcNote = 'no EGC size recorded; check NEC 250.122(B)';
      return next;
    }
    const aluminum = /al/i.test(String(cable.ground_material ?? cable.egc_material ?? ''));
    // Start from the table minimum when the recorded EGC is below it, within the size of
    // the old phase conductor.
    const tableSize = aluminum ? null : requiredCopperEgcSize(cable.ocpd_rating);
    const tableArea = tableSize ? Math.min(conductorCircularMils(tableSize), conductorCircularMils(fromSize)) : 0;
    const baseSize = tableSize && tableArea > conductorCircularMils(egcFrom)
      ? (tableArea < conductorCircularMils(tableSize) ? fromSize : tableSize)
      : egcFrom;
    const egcTo = proportionalEgcSize({ baseSize, fromSize, toSize });
    if (!egcTo) {
      change.egcNote = `EGC size "${egcFrom}" could not be read; check NEC 250.122(B)`;
    } else if (conductorCircularMils(egcTo) > conductorCircularMils(egcFrom)) {
      change.egcTo = egcTo;
      next[field] = egcTo;
    }
    return next;
  });
  return { cables: updated, changes };
}
