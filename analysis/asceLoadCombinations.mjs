/**
 * The one list of ASCE 7-22 load combinations for cable tray supports. Structural Load
 * Combinations, Seismic + Wind and Load Combinations all read it, so one tray gets one answer.
 *
 * Load effects per foot of tray:
 *   D   dead load, down
 *   S   snow, down, from the strength-level ground snow loads of ASCE 7-22
 *   W   wind, sideways, from the strength-level wind speeds of ASCE 7-10 and later
 *   Eh  seismic, sideways
 *   Ev  seismic, vertical (0.2 SDS D), as a magnitude. The sign of its factor gives the direction.
 * Live, roof live and rain loads are zero for a cable tray.
 *
 * Wind factor. The wind speed maps of ASCE 7-10 and later are strength level, so wind takes 1.0
 * in strength design and 0.6 in allowable stress design. The 1.6 factor belongs to the
 * allowable-stress maps of ASCE 7-05 and earlier. A speed from those maps is multiplied by
 * sqrt(1.6) to get the later one.
 *   https://awc.org/wp-content/uploads/2021/12/D-CodeUpdates-Line-Jan121.pdf
 *   https://www.floridabuilding.org/fbc/wind_2010/flyer_wind_january2012.pdf
 *
 * Equations 4a, 5a, 6 and 7 (strength) and 5a, 7a, 8 and 10 (allowable stress), with 1.0W,
 * 0.6W, 0.3S and 0.15S:
 *   https://www.iccsafe.org/wp-content/uploads/DemystifyingLoads_24IBC_ASCE7-22_EC-85122-Part2.pdf
 * Every combination of both lists, on one slide each:
 *   https://www.iccsafe.org/wp-content/uploads/DemystifyingLoads_24IBC_ASCE7-22_EC-85122-Part1.pdf
 * The whole strength list again, and the snow factor beside seismic (0.15S, it was 0.2S in ASCE 7-16):
 *   https://engblueprint.wordpress.com/2025/07/27/load-combinations/
 *   https://prose-eng.com/resources/asce-7-22-snow-load-changes
 * None of this was checked against the paid standard itself.
 */

export const LOAD_COMBINATION_EDITION = 'ASCE 7-22';

export { OLD_WIND_MAP_SPEED_FACTOR } from './siteData.mjs';

const entry = (id, formula, name, section, equation, factors, builtAround = []) => Object.freeze({
  id,
  key: id.replace('-', '_'),
  formula,
  name,
  section,
  equation,
  standard: `ASCE 7-22 §${section}, combination ${equation}`,
  factors: Object.freeze({ D: 0, S: 0, W: 0, Eh: 0, Ev: 0, ...factors }),
  builtAround: Object.freeze(builtAround),
});

/** Strength design (LRFD), ASCE 7-22 §2.3.1 and §2.3.6. */
export const LRFD_COMBINATIONS = Object.freeze([
  entry('LC-D1', '1.4D', 'Dead load alone', '2.3.1', '1a', { D: 1.4 }),
  entry('LC-D2', '1.2D + 0.3S', 'Gravity', '2.3.1', '2a', { D: 1.2, S: 0.3 }),
  entry('LC-G1', '1.2D + 1.0S + 0.5W', 'Snow governing', '2.3.1', '3a', { D: 1.2, S: 1.0, W: 0.5 }, ['S']),
  entry('LC-W1', '1.2D + 1.0W', 'Wind governing', '2.3.1', '4a', { D: 1.2, W: 1.0 }, ['W']),
  entry('LC-W2', '0.9D + 1.0W', 'Wind with minimum gravity', '2.3.1', '5a', { D: 0.9, W: 1.0 }, ['W']),
  entry('LC-W3', '1.2D + 1.0W + 0.3S', 'Wind with companion snow', '2.3.1', '4a', { D: 1.2, W: 1.0, S: 0.3 }, ['W', 'S']),
  entry('LC-S1', '1.2D + Ev + Eh + 0.15S', 'Seismic, pushing down', '2.3.6', '6', { D: 1.2, Ev: 1.0, Eh: 1.0, S: 0.15 }, ['E']),
  entry('LC-S2', '0.9D − Ev + Eh', 'Seismic, lifting up', '2.3.6', '7', { D: 0.9, Ev: -1.0, Eh: 1.0 }, ['E']),
]);

/**
 * Allowable stress design (ASD), ASCE 7-22 §2.4.1 and §2.4.5. The snow rows are combinations 3a, 6a and 9 with live
 * load zero: 3a is D + 0.7S, 6a is D + 0.75(0.6W) + 0.75(0.7S) and 9 is D + 0.525Ev + 0.525Eh + 0.1S (slides above,
 * part 1). Combination 4a, D + 0.75(0.7S), is always below 3a and is not listed.
 */
export const ASD_COMBINATIONS = Object.freeze([
  entry('ASD-1', 'D', 'Dead load alone', '2.4.1', '1a', { D: 1.0 }),
  entry('ASD-2', 'D + 0.6W', 'Wind governing', '2.4.1', '5a', { D: 1.0, W: 0.6 }, ['W']),
  entry('ASD-3', '0.6D + 0.6W', 'Wind with minimum gravity', '2.4.1', '7a', { D: 0.6, W: 0.6 }, ['W']),
  entry('ASD-4', 'D + 0.7Ev + 0.7Eh', 'Seismic, pushing down', '2.4.5', '8', { D: 1.0, Ev: 0.7, Eh: 0.7 }, ['E']),
  entry('ASD-5', '0.6D − 0.7Ev + 0.7Eh', 'Seismic, lifting up', '2.4.5', '10', { D: 0.6, Ev: -0.7, Eh: 0.7 }, ['E']),
  entry('ASD-6', 'D + 0.7S', 'Snow governing', '2.4.1', '3a', { D: 1.0, S: 0.7 }, ['S']),
  entry('ASD-7', 'D + 0.45W + 0.525S', 'Wind with snow', '2.4.1', '6a', { D: 1.0, W: 0.45, S: 0.525 }, ['W', 'S']),
  entry('ASD-8', 'D + 0.525Ev + 0.525Eh + 0.1S', 'Seismic with snow', '2.4.5', '9', { D: 1.0, Ev: 0.525, Eh: 0.525, S: 0.1 }, ['E', 'S']),
]);

/** The formula without its companion snow term, for a page that takes no snow load. */
export const formulaWithoutSnow = combination => combination.formula.replace(/ \+ [\d.]+S$/, '');

/**
 * Factored load of one combination, unrounded. Vertical is positive downward, so a negative
 * value is uplift.
 *
 * @param {(typeof LRFD_COMBINATIONS)[number]} combination
 * @param {{ D: number, S?: number, W?: number, Eh?: number, Ev?: number }} loads
 * @returns {{ vertical: number, horizontal: number, applicable: boolean }}
 *   applicable is false when a load the combination is built around is zero
 */
export function factorLoads(combination, { D, S = 0, W = 0, Eh = 0, Ev = 0 }) {
  const f = combination.factors;
  const present = { S: S > 0, W: W > 0, E: Eh > 0 || Ev > 0 };
  return {
    vertical: f.D * D + f.S * S + f.Ev * Ev,
    horizontal: f.W * W + f.Eh * Eh,
    applicable: combination.builtAround.every(load => present[load]),
  };
}
