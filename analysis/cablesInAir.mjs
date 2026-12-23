// @ts-check
// Cables in free air or on a perforated tray or ladder: how fast the surface cools, and how much a group
// takes off. The two belong together. The group factors are for ratings that already have the full
// cooling of a single cable, so neither may be used without the other.
import { CABLE_SIZES_MM2, GROUPING_BUNCHED, GROUPING_TRAY_LAYER, lookupAmpacity } from './intlCableSize.mjs';

/** @typedef {'single' | 'two-touching' | 'trefoil' | 'flat-touching'} AirFormation */

/**
 * Constants of the heat dissipation coefficient h = Z / De^g + E (De in m), IEC 60287-2-1, for cables off
 * the wall, out of the sun, in still air. With them this app is within these limits of the IEC 60364-5-52
 * ratings at 30 °C (methods E, F and G), 25 to 300 mm²:
 *   single copper -8 to -3 %, trefoil -3 to +7 %, three touching in a row, copper -5 to +3 %,
 *   one three-core cable -3 to +5 % in copper and -2 to +9 % in aluminium.
 * With the one cooling value used before (8 or 9 W/m²K) they were 5 to 27 % low.
 * @type {Record<AirFormation, { Z: number, E: number, g: number }>}
 */
const DISSIPATION = {
  single: { Z: 0.21, E: 3.94, g: 0.60 },
  'two-touching': { Z: 0.29, E: 2.35, g: 0.50 },
  trefoil: { Z: 0.96, E: 1.25, g: 0.20 },
  'flat-touching': { Z: 0.62, E: 1.95, g: 0.25 }
};

/**
 * One layer on a perforated tray with a gap of one cable diameter: IEC 60364-5-52 Table B.52.20, one tray.
 * It stops at six cables, and has no column for five, so five takes the value for six. Read from Prysmian,
 * Electrical Information for Low Voltage Cables, section 2.8.
 * @type {Record<number, number>}
 */
export const GROUPING_TRAY_SPACED = { 1: 1.00, 2: 1.00, 3: 0.98, 4: 0.95, 5: 0.91, 6: 0.91 };
export const MAX_SPACED_CABLES = 6;

/** The factor for n, taking the next larger group where the table has no column for n. @param {Record<number, number>} table @param {number} n */
function fromTable(table, n) {
  const counts = Object.keys(table).map(Number).sort((a, b) => a - b);
  return table[counts.find(count => count >= n) ?? /** @type {number} */ (counts.at(-1))];
}

/**
 * How single-core cables of one circuit lie, which sets their cooling. A multicore cable cools as a single cable.
 * @param {number} nCores @param {number} nCables @param {string} arrangement
 * @returns {AirFormation}
 */
export function airFormation(nCores, nCables, arrangement) {
  if (nCores > 1 || nCables === 1 || arrangement === 'flat') return 'single';
  if (nCables === 2) return 'two-touching';
  return arrangement === 'trefoil' ? 'trefoil' : 'flat-touching';
}

/**
 * External thermal resistance of a cable in air, IEC 60287-2-1: T4 = 1 / (π De h Δθs^¼). The rise Δθs of the
 * surface over the air depends on T4 itself, so the two are solved together.
 * @param {{ diameterMm: number, formation: AirFormation, riseK: number, inside: number, share: number }} cable
 *   riseK: conductor over air; inside: resistance from conductor to surface per unit of heat; share: heat at the
 *   surface for each unit of conductor heat, which is more than 1 with losses in the sheath or armour
 */
export function airT4({ diameterMm, formation, riseK, inside, share }) {
  const { Z, E, g } = DISSIPATION[formation];
  const diameter = diameterMm / 1000;
  const h = Z / diameter ** g + E;
  let T4 = 1;
  for (let pass = 0; pass < 100; pass += 1) {
    const surfaceRise = riseK * share * T4 / (inside + share * T4);
    const next = 1 / (Math.PI * diameter * h * surfaceRise ** 0.25);
    if (Math.abs(next - T4) < 1e-9) return next;
    T4 = next;
  }
  return T4;
}

/**
 * Factor for a group of like, equally loaded cables in air.
 *   multicore, touching in one layer: IEC 60364-5-52 Table B.52.17 item 4, and no lower after nine
 *   multicore, in a bundle ("trefoil"): item 1
 *   one cable diameter apart: Table B.52.20, and the touching factor beyond its six cables
 *   single core, touching: one circuit of three has its own cooling and no factor; more circuits count as cables
 * @param {number} nCables @param {string} arrangement @param {number} [nCores]
 */
export function airGroupFactor(nCables, arrangement, nCores = 3) {
  if (nCables <= 1) return 1;
  if (arrangement === 'flat') return nCables <= MAX_SPACED_CABLES ? fromTable(GROUPING_TRAY_SPACED, nCables) : fromTable(GROUPING_TRAY_LAYER, nCables);
  if (nCores === 1) return fromTable(GROUPING_TRAY_LAYER, Math.ceil(nCables / 3));
  return fromTable(arrangement === 'trefoil' ? GROUPING_BUNCHED : GROUPING_TRAY_LAYER, nCables);
}

/**
 * The formula reads a little above the table for large three-core cables, so the result says what the table has.
 * @param {{ sizeMm2: number, material: string, insulation: string }} cable
 */
export function threeCoreAirNote({ sizeMm2, material, insulation }) {
  const family = insulation === 'PVC' ? 'PVC' : ['XLPE', 'EPR'].includes(insulation) ? 'XLPE' : null;
  const more = material === 'Al' ? '9 %' : '6 %';
  if (!family || !CABLE_SIZES_MM2.includes(sizeMm2)) return `For three-core cables in air this formula can read up to ${more} above the tables of IEC 60364-5-52. Where that standard applies, use its table.`;
  return `The table of IEC 60364-5-52 gives ${lookupAmpacity('IEC_60364', 'E', 3, material, family, sizeMm2)} A for this cable alone in 30 °C air. This formula can read up to ${more} more. Where that standard applies, use the table.`;
}
