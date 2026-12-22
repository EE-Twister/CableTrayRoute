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

import { conductorMaterialOf, parseConductorSize } from '../utils/conductorSize.mjs';
import { isAluminumName } from './conductorData.mjs';
import { NEC_AMPACITY_TABLE } from './autoSize.mjs';

/**
 * NEC Table 250.122, minimum copper and aluminum (or copper-clad aluminum) EGC by overcurrent device rating.
 * Source: NFPA grounding and bonding fact sheet (June 2020), page with the full table:
 * https://www.salinas.gov/files/sharedassets/city/v/1/fire-department/documents/grounding-bonding-fact-sheet.pdf
 * Copper, and aluminum to 3000 A, also match https://docs.tep.com/doc/ESR/SR-453.pdf, a copy of an older
 * edition that lists 800, 1200 and 1200 kcmil aluminum at 4000, 5000 and 6000 A.
 */
export const EGC_MINIMUMS_BY_OCPD = [
  { maxOcpd: 15, copper: '#14 AWG', aluminum: '#12 AWG' },
  { maxOcpd: 20, copper: '#12 AWG', aluminum: '#10 AWG' },
  { maxOcpd: 60, copper: '#10 AWG', aluminum: '#8 AWG' },
  { maxOcpd: 100, copper: '#8 AWG', aluminum: '#6 AWG' },
  { maxOcpd: 200, copper: '#6 AWG', aluminum: '#4 AWG' },
  { maxOcpd: 300, copper: '#4 AWG', aluminum: '#2 AWG' },
  { maxOcpd: 400, copper: '#3 AWG', aluminum: '#1 AWG' },
  { maxOcpd: 500, copper: '#2 AWG', aluminum: '1/0 AWG' },
  { maxOcpd: 600, copper: '#1 AWG', aluminum: '2/0 AWG' },
  { maxOcpd: 800, copper: '1/0 AWG', aluminum: '3/0 AWG' },
  { maxOcpd: 1000, copper: '2/0 AWG', aluminum: '4/0 AWG' },
  { maxOcpd: 1200, copper: '3/0 AWG', aluminum: '250 kcmil' },
  { maxOcpd: 1600, copper: '4/0 AWG', aluminum: '350 kcmil' },
  { maxOcpd: 2000, copper: '250 kcmil', aluminum: '400 kcmil' },
  { maxOcpd: 2500, copper: '350 kcmil', aluminum: '600 kcmil' },
  { maxOcpd: 3000, copper: '400 kcmil', aluminum: '600 kcmil' },
  { maxOcpd: 4000, copper: '500 kcmil', aluminum: '750 kcmil' },
  { maxOcpd: 5000, copper: '700 kcmil', aluminum: '1250 kcmil' },
  { maxOcpd: 6000, copper: '800 kcmil', aluminum: '1250 kcmil' },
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
 * The Table 250.122 minimum for a device rating, null above 6000 A or without a rating.
 * @param {unknown} ocpdRating
 * @param {'copper'|'aluminum'} [material]
 * @returns {string|null}
 */
export function requiredEgcSize(ocpdRating, material = 'copper') {
  const rating = Number.parseFloat(String(ocpdRating ?? ''));
  if (!(rating > 0)) return null;
  return EGC_MINIMUMS_BY_OCPD.find(entry => rating <= entry.maxOcpd)?.[material] ?? null;
}

/**
 * Circular mils of a conductor size, metric included; 0 when it cannot be read.
 * @param {unknown} size
 */
export const conductorCircularMils = size => parseConductorSize(size).circularMils;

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
    /** @type {Record<string, any>} */
    const next = { ...cable, conductor_size: toSize };
    // '3-#2 AL' also said how many conductors and of what; keep that when the size is replaced.
    const written = parseConductorSize(cable.conductor_size);
    if (written.conductors && !String(cable.conductors ?? '').trim()) next.conductors = written.conductors;
    if (written.material && !String(cable.conductor_material ?? '').trim()) {
      next.conductor_material = written.material === 'aluminum' ? 'Aluminum' : 'Copper';
    }
    const fromSize = String(cable.conductor_size ?? '');
    const field = EGC_SIZE_FIELDS.find(name => String(cable[name] ?? '').trim()) || '';
    const egcFrom = field ? String(cable[field]).trim() : '';
    const change = { tag, fromSize, toSize, egcFrom, egcTo: egcFrom, egcNote: '' };
    changes.push(change);
    if (!egcFrom) {
      change.egcNote = 'no EGC size recorded; check NEC 250.122(B)';
      return next;
    }
    const material = isAluminumName(conductorMaterialOf(cable.ground_material ?? cable.egc_material, egcFrom)) ? 'aluminum' : 'copper';
    // Start from the table minimum when the recorded EGC is below it, within the size of
    // the old phase conductor.
    const tableSize = requiredEgcSize(cable.ocpd_rating, material);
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
