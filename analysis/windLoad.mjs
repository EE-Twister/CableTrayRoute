/**
 * Wind Load Analysis for Outdoor Cable Tray Installations
 * Per ASCE 7-22 Chapter 26 (Wind Loads — General Requirements) and
 * Chapter 29 (Wind Loads on Other Structures and Building Appurtenances)
 *
 * Calculates design wind pressure on exposed cable trays and the resulting
 * lateral wind force per span. Used for outdoor petrochemical, utility,
 * and industrial tray installations.
 *
 * Methodology:
 *   Velocity pressure at height z:
 *     q_z = 0.00256 × K_z × K_zt × K_e × V²   (lbs/ft²)
 *
 *   Design wind force on tray (projected area method, ASCE 7-22 §29.4):
 *     F = q_z × K_d × G × C_f × A_f, and at least 16 lbs/ft² × A_f (ASCE 7 §29.7)
 *
 *   where:
 *     K_z  = velocity pressure exposure coefficient (ASCE 7-22 Table 26.10-1)
 *     K_zt = topographic factor (1.0 flat terrain, up to 3.0 hillcrest)
 *     K_e  = ground elevation factor (1.0 at sea level — conservative default)
 *     V    = basic wind speed (mph), from ASCE 7-22 Fig. 26.5-1A/B/C
 *     G    = gust factor (0.85 for rigid structures per ASCE 7-22 §26.11)
 *     K_d  = wind directionality factor (0.85). ASCE 7-16 has it in q_z, ASCE 7-22 in the force.
 *     C_f  = force coefficient
 *     A_f  = projected area exposed to wind (side height × span, ft²)
 *
 * The wind blows sideways at a level tray, so it meets the side rail and not the width:
 *   ABB: 0.00256 V² × H / 12, H = height of the side rail. 100 mph on a 6 in rail: 25.6 × 6 / 12 = 12.8 lbs/ft
 *   https://tnb.ca.abb.com/en/pdf-catalogues/cable-tray-systems/tnb-cable-tray/Technical_information.pdf
 *   Eaton: "the most severe wind loading will be the impact pressure to the cable tray side rails"
 *   https://www.eaton.com/content/dam/eaton/products/support-systems/cable-management/b-line-cable-tray-design-considerations.pdf
 * A tray that rises shows its width to the wind, see traySideForWind() in projectTrayLoads.mjs.
 *
 * Force coefficient C_f: 2.0 for every fill, cover and construction, because the wind meets the solid side rail
 * whatever lies in the tray. ASCE 7 has no value for cable tray. "Use a minimum force coefficient of Cf = 2.0 on cable
 * trays" is ASCE's guide for petrochemical plants, as quoted in Drake and Walter, "Design of Structural Steel Pipe
 * Racks", AISC Engineering Journal 2010:
 *   https://ej.aisc.org/index.php/engj/article/download/991/990
 * An engineer can enter another value.
 *
 * References:
 *   ASCE 7-22  — Minimum Design Loads and Associated Criteria for Buildings and
 *                Other Structures, Chapters 26 and 29
 *   ASCE 7-22 Table 26.10-1 — Velocity pressure exposure coefficients K_z
 *   NEMA VE 1-2017           — Metallic Cable Tray Systems (structural properties)
 *   NEMA VE 2-2006           — Cable Tray Installation Guidelines
 */

// ---------------------------------------------------------------------------
// Velocity pressure exposure coefficient K_z (ASCE 7-22 Table 26.10-1)
// ---------------------------------------------------------------------------

/**
 * Compute K_z using power-law interpolation per ASCE 7-22 Table 26.10-1.
 *
 * For heights from 15 ft up to z_g:
 *   K_z = 2.41 × (z / z_g)^(2/α)
 * For z < 15 ft, use z = 15 ft (minimum per ASCE 7-22 Table 26.10-1 note).
 *
 * Exposure category parameters (ASCE 7-22 Table 26.11-1):
 *   B: α = 7.5,  z_g = 3280 ft
 *   C: α = 9.8,  z_g = 2460 ft
 *   D: α = 11.5, z_g = 1935 ft
 * ASCE 7-16 had 2.01 with 7.0 / 1200, 9.5 / 900 and 11.5 / 700. Both sets, with table values, are in
 * https://iccsafe.org/wp-content/uploads/Ever-changing-Structural-Provisions-of-our-Building-Codes-Wind.pdf
 *
 * @param {number} z_ft  – Height above ground (ft); minimum 15 ft applied
 * @param {'B'|'C'|'D'} exposure
 * @returns {number} K_z (dimensionless)
 */
export function calcKz(z_ft, exposure) {
  const params = {
    B: { alpha: 7.5,  zg: 3280 },
    C: { alpha: 9.8,  zg: 2460 },
    D: { alpha: 11.5, zg: 1935 },
  };
  const { alpha, zg } = params[exposure] || params['C'];
  // Table 26.10-1: 15 ft at least, and no increase above z_g.
  const z = Math.min(Math.max(z_ft, 15), zg);
  return 2.41 * Math.pow(z / zg, 2 / alpha);
}

// ---------------------------------------------------------------------------
// Velocity pressure q_z
// ---------------------------------------------------------------------------

/**
 * Velocity pressure at height z per ASCE 7-22 Eq. 26.10-1.
 *
 * @param {object} params
 * @param {number} params.V          – Basic wind speed (mph)
 * @param {number} params.z_ft       – Height above ground (ft)
 * @param {'B'|'C'|'D'} params.exposure
 * @param {number} [params.K_zt=1.0] – Topographic factor (1.0 flat, >1.0 hill/ridge)
 * @param {number} [params.K_e=1.0]  – Ground elevation factor (conservative = 1.0)
 * @returns {number} q_z in lbs/ft²
 */
export function calcVelocityPressure(params) {
  const { V, z_ft, exposure } = params;
  const K_zt = params.K_zt ?? 1.0;
  const K_e  = params.K_e  ?? 1.0;

  if (!Number.isFinite(V) || V <= 0) throw new Error('Basic wind speed V must be positive (mph)');
  if (!Number.isFinite(z_ft) || z_ft < 0) throw new Error('Height z must be non-negative (ft)');
  if (!['B', 'C', 'D'].includes(exposure)) throw new Error("Exposure must be 'B', 'C', or 'D'");

  const Kz = calcKz(z_ft, exposure);
  return 0.00256 * Kz * K_zt * K_e * V * V;
}

// ---------------------------------------------------------------------------
// Force coefficient C_f for cable trays
// ---------------------------------------------------------------------------

// Labels and normalizers are exported so UI pages can share the same
// assumptions used by the calculation engine.
export const TRAY_CONSTRUCTION_LABELS = {
  ladder: 'Ladder / open rung',
  ventilated: 'Ventilated / wire basket',
  'solid-bottom': 'Solid bottom',
};

export const COVER_CONDITION_LABELS = {
  none: 'No cover',
  ventilated: 'Ventilated cover',
  solid: 'Solid cover / hood',
};

export const FILL_LEVEL_LABELS = {
  empty: 'Empty',
  partial: 'Partially filled',
  full: 'Fully filled',
};

/** Force coefficient of a cable tray, whatever its fill, cover or construction. */
export const TRAY_CF = 2.0;
/** Wind directionality factor, ASCE 7 Table 26.6-1: the value for signs and similar structures. */
export const WIND_KD = 0.85;
/** The least wind pressure on the projected area of a structure that isn't a building, ASCE 7 §29.7 (lbs/ft²). */
export const MIN_WIND_PRESSURE_PSF = 16;
/** What the wind force counts, for the pages and the report. */
export const SIDE_HEIGHT_NOTE = 'Only the side height is counted. Add the height of a cover, or of cables above the side rail, to it.';
/** The same for every tray of the schedule. ABB's rails of 4, 5, 6 and 7 in have loading depths of 3, 4, 5 and 6 in (page A30 of the guide above). */
export const SCHEDULE_SIDE_NOTE = 'The depth in the Raceway Schedule is taken as the height of the side rail. The outside height is often 1 in more than the inside depth. Raise the projected area factor for that, for covers and for cables above the rail.';
/** Beside the side height that the pages start with. */
export const DEFAULT_SIDE_NOTE = 'It is also the value the page starts with, so check it against your tray.';
/** For a result saved before the side height was asked for. */
export const OLD_WIND_NOTE = 'This saved result has no side height: the wind was taken on the width of the tray, not on its side. Calculate it again.';
/** Where the side height of a tray comes from, as the pages and the answers say it. */
export const SIDE_FROM = Object.freeze({ schedule: 'Raceway Schedule', typed: 'typed on the page', rising: 'width of a tray that rises' });
/** Side height used where nobody gave one (in): the side rail of the example above. */
export const DEFAULT_SIDE_HEIGHT_IN = 6;

/** @param {any} result @param {any} row */
export const sideOf = (result, row) => row.sideHeight_in ?? row.windResult?.sideHeight_in ?? result.inputs.sideHeight_in;
/** The trays of a result, or the result itself for one tray. @param {any} result */
export const windRows = result => (result.mode === 'schedule' ? result.trays || [] : [result]);
/** Saved before the side height was asked for: its wind is not one to rely on. @param {any} result */
export const windOnWidth = result => result.inputs.windSpeed_mph !== 0 && windRows(result).some((/** @type {any} */ row) => !(sideOf(result, row) > 0));
function normalizeToken(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[_/]+/g, '-')
    .replace(/\s+/g, '-');
}

export function normalizeFillLevel(value, fallback = 'partial') {
  const token = normalizeToken(value);
  if (token.includes('empty') || token === '0' || token === 'none') return 'empty';
  if (token.includes('full') || token.includes('filled') || token === '100') return 'full';
  if (token.includes('partial') || token.includes('partially')) return 'partial';
  const numeric = Number(value);
  if (Number.isFinite(numeric)) {
    if (numeric <= 0) return 'empty';
    if (numeric >= 100) return 'full';
    return 'partial';
  }
  return Object.prototype.hasOwnProperty.call(FILL_LEVEL_LABELS, fallback) ? fallback : 'partial';
}

export function normalizeTrayConstruction(value, fallback = 'ladder') {
  const token = normalizeToken(value);
  if (token.includes('solid')) return 'solid-bottom';
  if (
    token.includes('wire') ||
    token.includes('basket') ||
    token.includes('vent') ||
    token.includes('mesh') ||
    token.includes('perforated') ||
    token.includes('trough')
  ) {
    return 'ventilated';
  }
  if (token.includes('ladder') || token.includes('rung') || token.includes('open')) return 'ladder';
  return Object.prototype.hasOwnProperty.call(TRAY_CONSTRUCTION_LABELS, fallback) ? fallback : 'ladder';
}

export function normalizeCoverCondition(value, fallback = 'none') {
  const token = normalizeToken(value);
  if (
    !token ||
    token === 'none' ||
    token === 'no' ||
    token === 'no-cover' ||
    token === 'uncovered' ||
    token === 'open'
  ) {
    return 'none';
  }
  if (token.includes('vent') || token.includes('louver') || token.includes('perforated')) return 'ventilated';
  if (token.includes('solid') || token.includes('hood') || token.includes('cover') || token === 'yes') return 'solid';
  return Object.prototype.hasOwnProperty.call(COVER_CONDITION_LABELS, fallback) ? fallback : 'none';
}

function optionalPositiveNumber(value, label) {
  if (value === undefined || value === null || value === '') return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`${label} must be a positive number`);
  }
  return parsed;
}

export function trayForceCf(fillLevel, options = {}) {
  return trayWindProfile({ ...options, fillLevel }).Cf;
}

export function trayWindProfile(params = {}) {
  const trayConstruction = normalizeTrayConstruction(
    params.trayConstruction ?? params.construction ?? params.trayType,
  );
  const fillLevel = normalizeFillLevel(params.fillLevel);
  const coverCondition = normalizeCoverCondition(params.coverCondition ?? params.cover);
  const override = optionalPositiveNumber(
    params.forceCoefficientOverride ?? params.CfOverride,
    'Force coefficient override',
  );

  const Cf = override ?? TRAY_CF;

  return {
    Cf,
    trayConstruction,
    trayConstructionLabel: TRAY_CONSTRUCTION_LABELS[trayConstruction],
    fillLevel,
    fillLevelLabel: FILL_LEVEL_LABELS[fillLevel],
    coverCondition,
    coverConditionLabel: COVER_CONDITION_LABELS[coverCondition],
    forceCoefficientSource: override === null ? 'ASCE guide for petrochemical plants, for every fill, cover and tray type' : 'engineer override',
  };
}

// ---------------------------------------------------------------------------
// Design wind force on a cable tray span
// ---------------------------------------------------------------------------

/**
 * Calculate the design wind force on a cable tray span.
 *
 * @param {object} params
 * @param {number} params.V             – Basic wind speed (mph)
 * @param {number} params.z_ft          – Tray installation height above grade (ft)
 * @param {'B'|'C'|'D'} params.exposure – Terrain exposure category
 * @param {number} [params.sideHeight_in=6] – Height of what the wind meets: the side rail, plus any cover or cables above it (inches)
 * @param {number} params.spanLength_ft – Support span length (ft)
 * @param {'empty'|'partial'|'full'} params.fillLevel – Tray fill level
 * @param {'ladder'|'ventilated'|'solid-bottom'} [params.trayConstruction] – Tray construction
 * @param {'none'|'ventilated'|'solid'} [params.coverCondition] – Cover condition
 * @param {number} [params.forceCoefficientOverride] – Optional engineer-entered C_f
 * @param {number} [params.projectedAreaFactor=1.0] – Optional exposed-area multiplier
 * @param {number} [params.K_zt=1.0]   – Topographic factor
 * @param {number} [params.G=0.85]     – Gust factor (0.85 rigid per ASCE 7-22)
 * @param {number} [params.K_d=0.85]   – Wind directionality factor
 * @returns {{
 *   Kz:              number,  // Velocity pressure exposure coefficient
 *   q_z_psf:         number,  // Velocity pressure (lbs/ft²)
 *   Cf:              number,  // Force coefficient
 *   G:               number,  // Gust factor
 *   K_d:             number,  // Wind directionality factor
 *   sideHeight_in:   number,
 *   sideHeightAssumed: boolean, // nobody gave a side height, so the default was used
 *   minimumGoverns:  boolean, // the 16 lbs/ft² minimum is more than the calculated pressure
 *   baseProjectedArea_ft2: number, // Side height x span before factor (ft²)
 *   projectedAreaFactor: number,
 *   projectedArea_ft2: number, // Tray projected area (ft²)
 *   windForce_lbs:   number,  // Total wind force per span (lbs)
 *   windForce_per_ft: number, // Wind force per linear foot of tray (lbs/ft)
 *   windPressure_psf: number, // Effective wind pressure on tray face (lbs/ft²)
 * }}
 */
export function calcWindForce(params) {
  const {
    V, z_ft, exposure, spanLength_ft,
  } = params;
  const G   = params.G   ?? 0.85;
  const K_d = params.K_d ?? WIND_KD;
  const enteredSideHeight = optionalPositiveNumber(params.sideHeight_in, 'Side height');
  const sideHeight_in = enteredSideHeight ?? DEFAULT_SIDE_HEIGHT_IN;
  const windProfile = trayWindProfile(params);
  const Cf = windProfile.Cf;
  const projectedAreaFactor = optionalPositiveNumber(
    params.projectedAreaFactor ?? 1.0,
    'Projected area factor',
  ) ?? 1.0;

  if (!Number.isFinite(spanLength_ft) || spanLength_ft <= 0) {
    throw new Error('Span length must be a positive number (ft)');
  }

  const baseProjectedArea_ft2 = (sideHeight_in / 12) * spanLength_ft;
  const projectedArea_ft2 = baseProjectedArea_ft2 * projectedAreaFactor;

  const q_z_psf = calcVelocityPressure({ V, z_ft, exposure, K_zt: params.K_zt, K_e: params.K_e });
  const Kz      = calcKz(z_ft, exposure);

  const calculatedPressure_psf = q_z_psf * K_d * G * Cf;
  const windPressure_psf = Math.max(calculatedPressure_psf, MIN_WIND_PRESSURE_PSF);
  const windForce_lbs    = windPressure_psf * projectedArea_ft2;
  const windForce_per_ft = windForce_lbs / spanLength_ft;

  return {
    Kz:               Math.round(Kz * 10000) / 10000,
    q_z_psf:          Math.round(q_z_psf * 100) / 100,
    Cf,
    G,
    K_d,
    ...windProfile,
    sideHeight_in,
    sideHeightAssumed: enteredSideHeight === null,
    calculatedPressure_psf: Math.round(calculatedPressure_psf * 100) / 100,
    minimumGoverns: calculatedPressure_psf < MIN_WIND_PRESSURE_PSF,
    baseProjectedArea_ft2: Math.round(baseProjectedArea_ft2 * 100) / 100,
    projectedAreaFactor,
    projectedArea_ft2: Math.round(projectedArea_ft2 * 100) / 100,
    windForce_lbs:    Math.round(windForce_lbs * 10) / 10,
    windForce_per_ft: Math.round(windForce_per_ft * 10) / 10,
    windPressure_psf: Math.round(windPressure_psf * 100) / 100,
  };
}

// ---------------------------------------------------------------------------
// Zero-wind detail (indoor / sheltered installations)
// ---------------------------------------------------------------------------

/**
 * Construct a zero-wind detail object when the wind speed is 0.
 * All forces are zero; the wind combinations (LC-W1, LC-W2, LC-W3) will be N/A.
 *
 * @param {object} params - Same parameters as calcWindForce(); only G is used
 * @returns {object}
 */
export function zeroWindDetail(params = {}) {
  return {
    Kz: 0,
    q_z_psf: 0,
    Cf: 0,
    G: params.G ?? 0.85,
    projectedArea_ft2: 0,
    windForce_lbs: 0,
    windForce_per_ft: 0,
    windPressure_psf: 0,
    note: 'Wind speed = 0: wind load not applied (indoor / sheltered installation). ' +
          'LC-W1, LC-W2 and LC-W3 are not applicable.',
  };
}

// ---------------------------------------------------------------------------
// NEMA load class capacity check
// ---------------------------------------------------------------------------

/**
 * NEMA VE 1-2017 cable tray load classes and their approximate safe uniform
 * distributed loads (lbs per linear foot of tray).
 *
 * These are approximate values; actual capacity depends on tray width, span,
 * and manufacturer. Use manufacturer load tables for design.
 *
 * Load class definitions (NEMA VE 1-2017 Table 1):
 *   8A  = 50 lbs/ft   at 8 ft span
 *   8B  = 75 lbs/ft   at 8 ft span
 *   8C  = 100 lbs/ft  at 8 ft span
 *   12A = 50 lbs/ft   at 12 ft span
 *   12B = 75 lbs/ft   at 12 ft span
 *   12C = 100 lbs/ft  at 12 ft span
 *   16A = 50 lbs/ft   at 16 ft span
 *   16B = 75 lbs/ft   at 16 ft span
 *   16C = 100 lbs/ft  at 16 ft span
 *   20A = 50 lbs/ft   at 20 ft span
 *   20B = 75 lbs/ft   at 20 ft span
 *   20C = 100 lbs/ft  at 20 ft span
 */
export const NEMA_LOAD_CLASSES = {
  '8A':  { designLoad_lbs_ft: 50,  referenceSpan_ft: 8  },
  '8B':  { designLoad_lbs_ft: 75,  referenceSpan_ft: 8  },
  '8C':  { designLoad_lbs_ft: 100, referenceSpan_ft: 8  },
  '12A': { designLoad_lbs_ft: 50,  referenceSpan_ft: 12 },
  '12B': { designLoad_lbs_ft: 75,  referenceSpan_ft: 12 },
  '12C': { designLoad_lbs_ft: 100, referenceSpan_ft: 12 },
  '16A': { designLoad_lbs_ft: 50,  referenceSpan_ft: 16 },
  '16B': { designLoad_lbs_ft: 75,  referenceSpan_ft: 16 },
  '16C': { designLoad_lbs_ft: 100, referenceSpan_ft: 16 },
  '20A': { designLoad_lbs_ft: 50,  referenceSpan_ft: 20 },
  '20B': { designLoad_lbs_ft: 75,  referenceSpan_ft: 20 },
  '20C': { designLoad_lbs_ft: 100, referenceSpan_ft: 20 },
};

/**
 * Check whether the total load (cable weight + wind) stays within the
 * NEMA load class capacity. Wind load acts laterally but for a simplified
 * combined check the horizontal and vertical loads are compared to capacity.
 *
 * @param {object} params
 * @param {number} params.cableWeight_lbs_ft – Vertical cable load (lbs/ft)
 * @param {number} params.windForce_per_ft   – Lateral wind force (lbs/ft)
 * @param {string} params.nemaClass          – NEMA load class (e.g. '12B')
 * @param {number} params.spanLength_ft
 * @returns {{
 *   verticalCapacity_lbs_ft: number,
 *   verticalLoad_lbs_ft:     number,
 *   lateralLoad_lbs_ft:      number,
 *   verticalUtilization:     number,  // 0..1+ (>1 = over capacity)
 *   overCapacity:            boolean,
 *   beyondRatedSpan:         boolean, // span is longer than the class is rated for
 *   note:                    string,
 * }}
 */
export function checkNemaCapacity(params) {
  const { cableWeight_lbs_ft, windForce_per_ft, nemaClass, spanLength_ft } = params;
  const cls = NEMA_LOAD_CLASSES[nemaClass];
  if (!cls) {
    return {
      verticalCapacity_lbs_ft: null,
      verticalLoad_lbs_ft: cableWeight_lbs_ft,
      lateralLoad_lbs_ft: windForce_per_ft,
      verticalUtilization: null,
      overCapacity: false,
      beyondRatedSpan: false,
      note: `Unknown NEMA class '${nemaClass}'. Verify capacity with manufacturer data.`,
    };
  }

  // The class is a strength rating (collapse load / 1.5), so on a shorter span
  // wL² is constant, as in the makers' load tables. On a longer span the class
  // doesn't apply; the L/100 deflection figure (wL³ constant) is shown for
  // comparison only and never as a pass.
  const spanRatio = cls.referenceSpan_ft / spanLength_ft;
  const beyondRatedSpan = spanRatio < 1 - 1e-9;
  const scaledCapacity = cls.designLoad_lbs_ft * Math.pow(spanRatio, beyondRatedSpan ? 3 : 2);
  const utilization = cableWeight_lbs_ft / scaledCapacity;

  return {
    verticalCapacity_lbs_ft: Math.round(scaledCapacity * 10) / 10,
    verticalLoad_lbs_ft:     Math.round(cableWeight_lbs_ft * 10) / 10,
    lateralLoad_lbs_ft:      Math.round(windForce_per_ft * 10) / 10,
    verticalUtilization:     Math.round(utilization * 1000) / 1000,
    overCapacity:            utilization > 1.0,
    beyondRatedSpan,
    note: utilization > 1.0
      ? `Vertical load exceeds NEMA ${nemaClass} capacity at ${spanLength_ft} ft span. ` +
        `Reduce span or upgrade tray class.`
      : beyondRatedSpan
      ? `NEMA ${nemaClass} is rated for spans up to ${cls.referenceSpan_ft} ft, not ${spanLength_ft} ft. ` +
        `Reduce the span, or use the manufacturer's load table for this span.`
      : `Vertical load is within NEMA ${nemaClass} capacity (${(utilization * 100).toFixed(1)}% utilized).`,
  };
}
