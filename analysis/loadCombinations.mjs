/**
 * ASCE 7-22 Section 2.3 LRFD Load Combinations for Cable Tray Support Structures
 *
 * Computes factored load combinations and identifies the controlling (envelope)
 * case for cable tray structural support design.
 *
 * The combinations and their factors come from the shared list in
 * asceLoadCombinations.mjs, with the sources for each factor.
 *
 * where:
 *   D  = dead load (tray self-weight + cable weight), lbs/ft — always downward
 *   W  = wind lateral force per linear foot, lbs/ft
 *        (from windLoad.calcWindForce → windForce_per_ft), strength level, because its
 *        wind speed comes from the ASCE 7-22 maps
 *   E  = seismic force, resolved into lateral (E_lat) and vertical (E_v) components
 *        (from seismicBracing.calcBraceForces → lateralForce, verticalForce)
 *   S  = snow load per linear foot of tray, lbs/ft, from the strength-level ground
 *        snow loads of ASCE 7-22. Its 1.0 factor is too low for the 50-year ground
 *        snow loads of ASCE 7-16 and earlier, which carry a 1.6 factor.
 *
 * The seismic vertical force (E_v = ±0.2 × SDS × D per ASCE 7-22 §12.4.2) is
 * passed in as the magnitude already computed by seismicBracing.mjs (verticalForce).
 * The downward LC-S1 case adds E_v; the uplift LC-S2 case subtracts E_v.
 *
 * References:
 *   ASCE 7-22 — Minimum Design Loads, §2.3 (LRFD combinations)
 *   ASCE 7-22 — §12.4.2 (seismic load effect E definition)
 */

import { LRFD_COMBINATIONS, factorLoads } from './asceLoadCombinations.mjs';

// ---------------------------------------------------------------------------
// Input validation
// ---------------------------------------------------------------------------

/**
 * @param {object} inputs
 * @param {number} inputs.D_lbs_ft      Dead load (lbs/ft), required > 0
 * @param {number} [inputs.E_lat_lbs_ft=0]  Seismic lateral force (lbs/ft)
 * @param {number} [inputs.E_v_lbs_ft=0]    Seismic vertical force (lbs/ft, magnitude)
 * @param {number} [inputs.W_lbs_ft=0]      Wind lateral force (lbs/ft)
 * @param {number} [inputs.S_lbs_ft=0]      Snow load (lbs/ft)
 */
function validateInputs(inputs) {
  const { D_lbs_ft, E_lat_lbs_ft = 0, E_v_lbs_ft = 0, W_lbs_ft = 0, S_lbs_ft = 0 } = inputs;

  if (!Number.isFinite(D_lbs_ft) || D_lbs_ft <= 0) {
    throw new Error('D_lbs_ft (dead load) must be a positive number (lbs/ft)');
  }
  if (!Number.isFinite(E_lat_lbs_ft)) {
    throw new Error('E_lat_lbs_ft must be a finite number');
  }
  if (!Number.isFinite(E_v_lbs_ft)) {
    throw new Error('E_v_lbs_ft must be a finite number');
  }
  if (!Number.isFinite(W_lbs_ft)) {
    throw new Error('W_lbs_ft must be a finite number');
  }
  if (!Number.isFinite(S_lbs_ft) || S_lbs_ft < 0) {
    throw new Error('S_lbs_ft (snow load) must be a non-negative number');
  }
}

// ---------------------------------------------------------------------------
// Core combination calculator
// ---------------------------------------------------------------------------

/**
 * Compute the ASCE 7-22 §2.3 LRFD load combinations for cable tray.
 *
 * @param {object} inputs
 * @param {number} inputs.D_lbs_ft          Dead load per linear foot (lbs/ft), required > 0
 * @param {number} [inputs.E_lat_lbs_ft=0]  Seismic lateral force (lbs/ft) — from
 *   seismicBracing.calcBraceForces().lateralForce
 * @param {number} [inputs.E_v_lbs_ft=0]    Seismic vertical force (lbs/ft, magnitude) — from
 *   seismicBracing.calcBraceForces().verticalForce
 * @param {number} [inputs.W_lbs_ft=0]      Wind lateral force (lbs/ft) — from
 *   windLoad.calcWindForce().windForce_per_ft
 * @param {number} [inputs.S_lbs_ft=0]      Snow load per linear foot of tray (lbs/ft).
 *   = ASCE 7-22 ground snow load × tray width × Ce × Ct × Cs. Use 0 for indoor/warm sites.
 * @returns {{
 *   LC_D1: CombinationResult,
 *   LC_D2: CombinationResult,
 *   LC_G1: CombinationResult,
 *   LC_W1: CombinationResult,
 *   LC_W2: CombinationResult,
 *   LC_W3: CombinationResult,
 *   LC_S1: CombinationResult,
 *   LC_S2: CombinationResult,
 * }}
 *
 * @typedef {object} CombinationResult
 * @property {string}  id                  Identifier, such as 'LC-W1'
 * @property {string}  label               Human-readable name
 * @property {string}  formula             Literal combination formula string
 * @property {number}  vertical_lbs_ft     Net factored vertical force (lbs/ft, downward positive)
 * @property {number}  horizontal_lbs_ft   Net factored horizontal force (lbs/ft)
 * @property {number}  resultant_lbs_ft    √(vertical² + horizontal²)
 * @property {boolean} applicable          false when a load the combination is built around is zero
 * @property {object}  nec                 Code citation
 * @property {string}  nec.rule
 * @property {string}  nec.description
 */
export function calcLoadCombinations(inputs) {
  validateInputs(inputs);

  const D   = inputs.D_lbs_ft;
  const E_l = inputs.E_lat_lbs_ft ?? 0;
  const E_v = inputs.E_v_lbs_ft   ?? 0;
  const W   = inputs.W_lbs_ft     ?? 0;
  const S   = inputs.S_lbs_ft     ?? 0;

  const round2 = v => Math.round(v * 100) / 100;

  return Object.fromEntries(LRFD_COMBINATIONS.map(combination => {
    const { vertical, horizontal, applicable } = factorLoads(combination, { D, S, W, Eh: E_l, Ev: E_v });
    const vertical_lbs_ft = round2(vertical);
    const horizontal_lbs_ft = round2(horizontal);
    return [combination.key, {
      id:               combination.id,
      label:            `${combination.name} (${combination.formula})`,
      formula:          combination.formula,
      vertical_lbs_ft,
      horizontal_lbs_ft,
      resultant_lbs_ft: round2(Math.sqrt(vertical_lbs_ft ** 2 + horizontal_lbs_ft ** 2)),
      applicable,
      nec: {
        rule:        `ASCE 7-22 Section ${combination.section}`,
        description: `Strength design combination ${combination.equation}: ${combination.formula}. ${combination.name}.`,
      },
    }];
  }));
}

// ---------------------------------------------------------------------------
// Envelope (controlling combination)
// ---------------------------------------------------------------------------

/**
 * Identify the controlling (envelope) load combination by maximum resultant force.
 *
 * Only applicable combinations are considered. Returns null if none is applicable.
 *
 * @param {Record<string, CombinationResult>} combinations  Result of calcLoadCombinations
 * @returns {{
 *   controllingId:           string,
 *   controllingLabel:        string,
 *   maxResultant_lbs_ft:     number,
 *   maxVertical_lbs_ft:      number,
 *   minVertical_lbs_ft:      number,
 *   maxAbsVertical_lbs_ft:   number,
 *   maxHorizontal_lbs_ft:    number,
 *   recommendation:          string,
 * } | null}
 */
export function findControllingCombination(combinations) {
  const applicable = Object.values(combinations).filter(c => c.applicable);
  if (!applicable.length) return null;

  const controlling = applicable.reduce((best, c) =>
    c.resultant_lbs_ft > best.resultant_lbs_ft ? c : best
  );

  // Envelope vertical and horizontal across all applicable combinations
  const maxVertical   = Math.max(...applicable.map(c => c.vertical_lbs_ft));
  const minVertical   = Math.min(...applicable.map(c => c.vertical_lbs_ft));
  const maxAbsVertical = Math.max(...applicable.map(c => Math.abs(c.vertical_lbs_ft)));
  const maxHorizontal = Math.max(...applicable.map(c => c.horizontal_lbs_ft));

  return {
    controllingId:        controlling.id,
    controllingLabel:     controlling.label,
    maxResultant_lbs_ft:  controlling.resultant_lbs_ft,
    maxVertical_lbs_ft:   Math.round(maxVertical * 100) / 100,
    minVertical_lbs_ft:   Math.round(minVertical * 100) / 100,
    maxAbsVertical_lbs_ft: Math.round(maxAbsVertical * 100) / 100,
    maxHorizontal_lbs_ft: Math.round(maxHorizontal * 100) / 100,
    recommendation:
      `Controlling combination: ${controlling.id} — ${controlling.label}. ` +
      `Design resultant = ${controlling.resultant_lbs_ft.toFixed(2)} lbs/ft ` +
      `(vertical = ${controlling.vertical_lbs_ft.toFixed(2)} lbs/ft, ` +
      `horizontal = ${controlling.horizontal_lbs_ft.toFixed(2)} lbs/ft). ` +
      `Envelope: downward vertical = ${maxVertical.toFixed(2)} lbs/ft, ` +
      `minimum vertical = ${minVertical.toFixed(2)} lbs/ft ` +
      `(downward positive; a negative value denotes uplift), ` +
      `max horizontal = ${maxHorizontal.toFixed(2)} lbs/ft. ` +
      `Per ASCE 7-22 §2.3.`,
  };
}

// ---------------------------------------------------------------------------
// Convenience wrapper
// ---------------------------------------------------------------------------

/**
 * Compute load combinations and identify the controlling (envelope) case in one call.
 *
 * @param {object} inputs  See calcLoadCombinations for full parameter description.
 * @returns {{ combinations: ReturnType<calcLoadCombinations>, envelope: ReturnType<findControllingCombination> }}
 */
export function evaluateLoadCombinations(inputs) {
  const combinations = calcLoadCombinations(inputs);
  const envelope     = findControllingCombination(combinations);
  return { combinations, envelope };
}
