/**
 * ASCE 7-22 Section 2.3 LRFD Load Combinations for Cable Tray Support Structures
 *
 * Computes factored load combinations and identifies the controlling (envelope)
 * case for cable tray structural support design.
 *
 * Applicable combinations for cable tray (no live load L, no roof live load Lr,
 * no rain load R):
 *
 *   LC-D1:  1.4D                    Dead load alone
 *   LC-G1:  1.2D + 1.0S + 0.5W      Snow dominant, with companion wind
 *   LC-W1:  1.2D + 1.6W             Wind dominant
 *   LC-W2:  0.9D + 1.0W             Wind + minimum gravity
 *   LC-W3:  1.2D + 1.0W + 0.3S      Wind dominant, with companion snow
 *   LC-S1:  1.2D + 1.0E + 0.2S     Seismic + snow (vertical E_v included in E)
 *   LC-S2:  0.9D + E_h - E_v         Seismic + minimum gravity (adverse E_v sign)
 *
 * where:
 *   D  = dead load (tray self-weight + cable weight), lbs/ft — always downward
 *   W  = wind lateral force per linear foot, lbs/ft
 *        (from windLoad.calcWindForce → windForce_per_ft)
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

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** LRFD load factors per ASCE 7-22 §2.3. */
const FACTORS = {
  LC_D1: { D: 1.4 },
  LC_G1: { D: 1.2, S: 1.0, W: 0.5 },
  LC_W1: { D: 1.2, W: 1.6 },
  LC_W2: { D: 0.9, W: 1.0 },
  LC_W3: { D: 1.2, W: 1.0, S: 0.3 },
  LC_S1: { D: 1.2, E: 1.0, S: 0.2 },
  LC_S2: { D: 0.9, E: 1.0 },
};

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

  const windApplicable    = W > 0;
  const seismicApplicable = E_l > 0 || E_v > 0;
  const snowApplicable    = S > 0;

  function round2(v) { return Math.round(v * 100) / 100; }
  function resultant(v, h) { return round2(Math.sqrt(v * v + h * h)); }

  // LC-D1: 1.4D
  const d1_v = round2(FACTORS.LC_D1.D * D);
  const LC_D1 = {
    id:               'LC-D1',
    label:            'Dead Load Alone (1.4D)',
    formula:          '1.4D',
    vertical_lbs_ft:  d1_v,
    horizontal_lbs_ft: 0,
    resultant_lbs_ft: d1_v,
    applicable:       true,
    nec: {
      rule:        'ASCE 7-22 Section 2.3.1',
      description: 'LRFD combination with dead load alone, factored 1.4D.',
    },
  };

  // LC-G1: 1.2D + 1.0S + 0.5W
  const g1_v = round2(FACTORS.LC_G1.D * D + FACTORS.LC_G1.S * S);
  const g1_h = round2(FACTORS.LC_G1.W * W);
  const LC_G1 = {
    id:               'LC-G1',
    label:            'Snow Governing (1.2D + 1.0S + 0.5W)',
    formula:          '1.2D + 1.0S + 0.5W',
    vertical_lbs_ft:  g1_v,
    horizontal_lbs_ft: g1_h,
    resultant_lbs_ft: resultant(g1_v, g1_h),
    applicable:       snowApplicable,
    nec: {
      rule:        'ASCE 7-22 Section 2.3.1',
      description: 'LRFD combination with snow as the dominant load. ' +
                   'Factored dead load 1.2D plus strength-level snow 1.0S and companion wind 0.5W.',
    },
  };

  // LC-W1: 1.2D + 1.6W
  const w1_v = round2(FACTORS.LC_W1.D * D);
  const w1_h = round2(FACTORS.LC_W1.W * W);
  const LC_W1 = {
    id:               'LC-W1',
    label:            'Wind Governing (1.2D + 1.6W)',
    formula:          '1.2D + 1.6W',
    vertical_lbs_ft:  w1_v,
    horizontal_lbs_ft: w1_h,
    resultant_lbs_ft: resultant(w1_v, w1_h),
    applicable:       windApplicable,
    nec: {
      rule:        'ASCE 7-22 Section 2.3.2',
      description: 'LRFD combination with wind as the dominant lateral load. ' +
                   'Factored dead load 1.2D plus factored wind 1.6W.',
    },
  };

  // LC-W2: 0.9D + 1.0W
  const w2_v = round2(FACTORS.LC_W2.D * D);
  const w2_h = round2(FACTORS.LC_W2.W * W);
  const LC_W2 = {
    id:               'LC-W2',
    label:            'Wind + Minimum Gravity (0.9D + 1.0W)',
    formula:          '0.9D + 1.0W',
    vertical_lbs_ft:  w2_v,
    horizontal_lbs_ft: w2_h,
    resultant_lbs_ft: resultant(w2_v, w2_h),
    applicable:       windApplicable,
    nec: {
      rule:        'ASCE 7-22 Section 2.3.2',
      description: 'LRFD combination with minimum gravity and wind. ' +
                   'Minimum factored dead 0.9D plus unfactored wind 1.0W.',
    },
  };

  // LC-W3: 1.2D + 1.0W + 0.3S
  const w3_v = round2(FACTORS.LC_W3.D * D + FACTORS.LC_W3.S * S);
  const w3_h = round2(FACTORS.LC_W3.W * W);
  const LC_W3 = {
    id:               'LC-W3',
    label:            'Wind + Snow (1.2D + 1.0W + 0.3S)',
    formula:          '1.2D + 1.0W + 0.3S',
    vertical_lbs_ft:  w3_v,
    horizontal_lbs_ft: w3_h,
    resultant_lbs_ft: resultant(w3_v, w3_h),
    applicable:       windApplicable && snowApplicable,
    nec: {
      rule:        'ASCE 7-22 Section 2.3.1',
      description: 'LRFD combination with wind as the dominant load. ' +
                   'Factored dead load 1.2D plus wind 1.0W and companion snow 0.3S.',
    },
  };

  // LC-S1: 1.2D + 1.0E + 0.2S
  // Vertical: 1.2D + E_v (seismic vertical additive) + 0.2S
  // Horizontal: 1.0 × E_lat
  const s1_v = round2(FACTORS.LC_S1.D * D + FACTORS.LC_S1.E * E_v + FACTORS.LC_S1.S * S);
  const s1_h = round2(FACTORS.LC_S1.E * E_l);
  const LC_S1 = {
    id:               'LC-S1',
    label:            'Seismic + Snow (1.2D + 1.0E + 0.2S)',
    formula:          '1.2D + 1.0E + 0.2S',
    vertical_lbs_ft:  s1_v,
    horizontal_lbs_ft: s1_h,
    resultant_lbs_ft: resultant(s1_v, s1_h),
    applicable:       seismicApplicable,
    nec: {
      rule:        'ASCE 7-22 Section 2.3.2',
      description: 'LRFD combination with seismic as dominant lateral load plus snow. ' +
                   '1.2D + seismic (lateral + vertical) + 0.2S.',
    },
  };

  // LC-S2: 0.9D + E_h - E_v
  // Vertical: 0.9D - E_v (adverse vertical seismic sign for uplift)
  // Horizontal: 1.0 × E_lat
  const s2_v = round2(FACTORS.LC_S2.D * D - FACTORS.LC_S2.E * E_v);
  const s2_h = round2(FACTORS.LC_S2.E * E_l);
  const LC_S2 = {
    id:               'LC-S2',
    label:            'Seismic + Minimum Gravity (0.9D + Eh − Ev)',
    formula:          '0.9D + Eh − Ev',
    vertical_lbs_ft:  s2_v,
    horizontal_lbs_ft: s2_h,
    resultant_lbs_ft: resultant(s2_v, s2_h),
    applicable:       seismicApplicable,
    nec: {
      rule:        'ASCE 7-22 Section 2.3.2',
      description: 'LRFD combination with minimum gravity and seismic. ' +
                   'Minimum factored dead 0.9D plus lateral seismic and the adverse subtractive vertical seismic effect.',
    },
  };

  return { LC_D1, LC_G1, LC_W1, LC_W2, LC_W3, LC_S1, LC_S2 };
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
