/**
 * Structural Load Combinations for Cable Tray Supports (ASCE 7-22)
 *
 * Combines seismic forces (from analysis/seismicBracing.mjs) and wind forces
 * (from analysis/windLoad.mjs) per ASCE 7-22 Section 2.3 (LRFD) and Section 2.4
 * (ASD) to determine the governing combined load demand on cable tray supports.
 *
 * ASCE 7-22 references:
 *  §2.3.1  — Basic LRFD load combinations
 *  §2.3.6  — LRFD combinations including seismic load effect E
 *  §2.4.1  — Basic ASD load combinations
 *  §12.4.2 — Seismic load effect E = E_h ± E_v, where E_v = 0.2·S_DS·D
 *
 * This is the one engine behind the Load Combinations page, which replaced three pages: Structural Load
 * Combinations, Seismic + Wind and LRFD Load Combinations. It takes snow, checks strength (LRFD) or allowable
 * stress (ASD) design, compares with a capacity, and runs one tray or every tray of the project.
 *
 * @module structuralLoadCombinations
 */

import { ANCHOR_OVERSTRENGTH, calcBraceForces } from './seismicBracing.mjs';
import { calcWindForce, zeroWindDetail } from './windLoad.mjs';
import { ASD_COMBINATIONS, LRFD_COMBINATIONS, factorLoads, formulaWithoutSnow } from './asceLoadCombinations.mjs';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function requireFinitePositive(value, name) {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${name} must be a finite non-negative number (got ${value}).`);
  }
}

function requireFiniteAbove(value, min, name) {
  if (!Number.isFinite(value) || value <= min) {
    throw new Error(`${name} must be > ${min} (got ${value}).`);
  }
}

function requireEnum(value, allowed, name) {
  if (!allowed.includes(value)) {
    throw new Error(`${name} must be one of ${allowed.join(', ')} (got ${JSON.stringify(value)}).`);
  }
}

// ---------------------------------------------------------------------------
// Load combinations, from the list shared with the other two load pages
// ---------------------------------------------------------------------------

/**
 * Every combination of the design method. A row whose own load is zero (snow, wind or seismic) does not apply and
 * can't govern. Vertical is positive downward, so a negative value is uplift.
 *
 * @param {'LRFD'|'ASD'} designMethod
 * @param {{ D: number, S: number, W: number, Eh: number, Ev: number }} loads  lbs/ft
 */
function buildCombinations(designMethod, loads) {
  return (designMethod === 'LRFD' ? LRFD_COMBINATIONS : ASD_COMBINATIONS).map(combination => {
    const { vertical, horizontal, applicable } = factorLoads(combination, loads);
    const formula = loads.S > 0 || combination.builtAround.includes('S') ? combination.formula : formulaWithoutSnow(combination);
    return {
      id: combination.id,
      name: combination.name,
      formula,
      label: `${formula} (${combination.name.toLowerCase()})`,
      standard: combination.standard,
      applicable,
      verticalDemand: vertical,
      lateralDemand: horizontal,
    };
  });
}

const round2 = value => Math.round(value * 100) / 100;

// ---------------------------------------------------------------------------
// Main exported function
// ---------------------------------------------------------------------------

/**
 * Calculate ASCE 7-22 structural load combinations for a cable tray support.
 *
 * Internally calls `calcBraceForces` (seismicBracing.mjs) and `calcWindForce`
 * (windLoad.mjs), then evaluates each load combination to find the governing
 * vertical and lateral demands.
 *
 * @param {object} params
 * @param {number} params.trayWeight_lbs_ft       - Tray self-weight (lbs/ft), ≥ 0
 * @param {number} params.cableWeight_lbs_ft      - Cable load (lbs/ft), ≥ 0
 * @param {number} params.windSpeed_mph           - Basic wind speed V (mph), 0 for an indoor or sheltered tray
 * @param {string} params.windExposure            - Terrain exposure: 'B', 'C', or 'D'
 * @param {number} [params.windK_zt=1.0]          - Topographic factor K_zt
 * @param {number} [params.windG=0.85]            - Gust factor G
 * @param {number} params.sds                     - S_DS design spectral accel (g), ≥ 0
 * @param {number} params.sd1                     - S_D1 design spectral accel (g), ≥ 0
 * @param {string} params.riskCategory            - 'I', 'II', 'III', or 'IV'
 * @param {number} [params.ip=1.0]                - Component importance factor
 * @param {number} params.height_ft               - Tray height above grade z (ft), > 0
 * @param {number} params.buildingHeight_ft       - Avg roof height h (ft), > 0
 * @param {number} params.trayWidth_in            - Tray inside width (in), > 0
 * @param {number} params.spanLength_ft           - Support span length (ft), > 0
 * @param {string} [params.fillLevel='partial']   - 'empty', 'partial', or 'full'
 * @param {number} [params.snow_lbs_ft=0]         - Snow on the tray (lbs/ft), strength level (ASCE 7-22 ground snow)
 * @param {number} [params.seismicWeight_lbs_ft]  - Weight that the earthquake moves, if it isn't the dead load (lbs/ft)
 * @param {number} [params.sideHeight_in=6]       - Height of the side the wind meets (in), as on Wind Load
 * @param {number} [params.windHeight_ft]         - Height for the wind pressure, if it isn't height_ft (ft)
 * @param {string} [params.trayConstruction]      - 'ladder', 'ventilated' or 'solid-bottom', as on Wind Load
 * @param {string} [params.coverCondition]        - 'none', 'ventilated' or 'solid', as on Wind Load
 * @param {number} [params.forceCoefficientOverride] - Force coefficient C_f to use instead of the table
 * @param {number} [params.projectedAreaFactor=1] - Multiplies the area the wind sees
 * @param {number} [params.ap=2.5]                - Component amplification factor a_p
 * @param {number} [params.rp=6]                  - Component response modification factor R_p
 * @param {string} [params.seismicEdition='ASCE 7-16'] - Edition of the earthquake force, or 'ASCE 7-22'
 * @param {number} [params.car=1]                 - CAR of ASCE 7-22, in place of a_p
 * @param {number} [params.rpo=1.5]               - R_po of ASCE 7-22, in place of R_p
 * @param {number} [params.verticalCapacity_lbs_ft] - Optional vertical support capacity
 * @param {number} [params.lateralCapacity_lbs_ft]  - Optional lateral support capacity
 * @param {string} [params.designMethod='LRFD']   - 'LRFD' or 'ASD'
 *
 * @returns {{
 *   deadLoad_lbs_ft: number,
 *   windLateral_lbs_ft: number,
 *   seismicLateral_lbs_ft: number,
 *   seismicVertical_lbs_ft: number,
 *   windResult: object,
 *   seismicResult: object,
 *   loadCombinations: Array,
 *   governingVertical: object,
 *   governingLateral: object,
 *   governingResultant: object,
 *   anchorSeismic_lbs_ft: number, the earthquake sideways with the overstrength factor
 *   governingAnchor: object, the largest sideways load on an anchor in concrete or masonry
 *   lightest: object, the least downward load; negative would be uplift
 *   capacityCheck: object,
 * }}
 */
export function calcStructuralCombinations(params) {
  // ---- Validate inputs ----
  const {
    trayWeight_lbs_ft,
    cableWeight_lbs_ft,
    windSpeed_mph,
    windExposure,
    windK_zt = 1.0,
    windG = 0.85,
    sds,
    sd1,
    riskCategory,
    ip = 1.0,
    height_ft,
    buildingHeight_ft,
    trayWidth_in,
    spanLength_ft,
    fillLevel = 'partial',
    verticalCapacity_lbs_ft,
    lateralCapacity_lbs_ft,
    designMethod = 'LRFD',
    snow_lbs_ft = 0,
    trayConstruction,
    coverCondition,
    forceCoefficientOverride,
    projectedAreaFactor,
    ap,
    rp,
    car,
    rpo,
    seismicEdition,
  } = params;
  const seismicWeight_lbs_ft = params.seismicWeight_lbs_ft ?? trayWeight_lbs_ft + cableWeight_lbs_ft;
  const windHeight_ft = params.windHeight_ft ?? height_ft;

  requireFinitePositive(trayWeight_lbs_ft, 'trayWeight_lbs_ft');
  requireFinitePositive(cableWeight_lbs_ft, 'cableWeight_lbs_ft');
  requireFinitePositive(windSpeed_mph, 'windSpeed_mph');
  requireEnum(windExposure, ['B', 'C', 'D'], 'windExposure');
  requireFinitePositive(sds, 'sds');
  requireFinitePositive(sd1, 'sd1');
  requireEnum(riskCategory, ['I', 'II', 'III', 'IV'], 'riskCategory');
  requireFinitePositive(height_ft, 'height_ft');
  requireFiniteAbove(buildingHeight_ft, 0, 'buildingHeight_ft');
  requireFiniteAbove(trayWidth_in, 0, 'trayWidth_in');
  requireFiniteAbove(spanLength_ft, 0, 'spanLength_ft');
  requireEnum(fillLevel, ['empty', 'partial', 'full'], 'fillLevel');
  requireFinitePositive(snow_lbs_ft, 'snow_lbs_ft');
  requireFiniteAbove(seismicWeight_lbs_ft, 0, 'seismicWeight_lbs_ft');
  requireFinitePositive(windHeight_ft, 'windHeight_ft');
  requireEnum(designMethod, ['LRFD', 'ASD'], 'designMethod');

  // ---- Dead load ----
  const D = trayWeight_lbs_ft + cableWeight_lbs_ft;
  requireFiniteAbove(D, 0, 'dead load');

  // ---- Wind load ----
  const windResult = windSpeed_mph > 0
    ? calcWindForce({
      V: windSpeed_mph,
      z_ft: windHeight_ft,
      exposure: windExposure,
      sideHeight_in: params.sideHeight_in,
      spanLength_ft,
      fillLevel,
      K_zt: windK_zt,
      G: windG,
      trayConstruction,
      coverCondition,
      forceCoefficientOverride,
      projectedAreaFactor,
    })
    : zeroWindDetail({ G: windG });
  const W = windResult.windForce_per_ft;

  // ---- Seismic load ----
  // wp = total operating weight per unit length for seismic force calculation
  const seismicResult = calcBraceForces({
    sds,
    sd1,
    riskCategory,
    wp: seismicWeight_lbs_ft,
    z: height_ft,
    h: buildingHeight_ft,
    traySpan: spanLength_ft,
    ip,
    ap,
    rp,
    car,
    rpo,
    edition: seismicEdition,
  });
  const Eh = seismicResult.lateralForce;   // horizontal seismic demand (lbs/ft)

  // Vertical seismic effect per ASCE 7-22 §12.4.2.2: E_v = 0.2·S_DS·D
  const Ev = 0.2 * sds * seismicWeight_lbs_ft;

  // ---- Build load combinations ----
  const rows = buildCombinations(designMethod, { D, S: snow_lbs_ft, W, Eh, Ev }).map(row => ({
    ...row,
    resultant: Math.hypot(row.verticalDemand, row.lateralDemand),
  }));

  // ---- Find governing combinations, among those that apply ----
  const applicable = rows.filter(row => row.applicable);
  const highest = value => applicable.reduce((best, row) => (value(row) > value(best) ? row : best));
  const down = highest(row => row.verticalDemand);
  const side = highest(row => row.lateralDemand);
  const total = highest(row => row.resultant);
  const light = highest(row => -row.verticalDemand);

  const loadCombinations = rows.map(row => ({
    ...row,
    verticalDemand_lbs_ft: round2(row.verticalDemand),
    lateralDemand_lbs_ft: round2(row.lateralDemand),
    resultantDemand_lbs_ft: round2(row.resultant),
    governingVertical: row.applicable && row.verticalDemand === down.verticalDemand,
    governingLateral: row.applicable && row.lateralDemand === side.lateralDemand,
  }));
  // An anchor in concrete or masonry takes the earthquake force with the overstrength factor, and the wind as it is.
  const anchorRows = buildCombinations(designMethod, { D, S: snow_lbs_ft, W, Eh: ANCHOR_OVERSTRENGTH * Eh, Ev }).filter(row => row.applicable);
  const anchor = anchorRows.reduce((best, row) => (row.lateralDemand > best.lateralDemand ? row : best));

  const shown = id => loadCombinations.find(row => row.id === id);
  const govVerticalLC = shown(down.id);
  const govLateralLC = shown(side.id);
  const govResultantLC = shown(total.id);
  const governing = (row, demand) => ({ id: row.id, label: row.label, demand_lbs_ft: demand });

  // ---- Capacity check ----
  const hasVertCap = Number.isFinite(verticalCapacity_lbs_ft) && verticalCapacity_lbs_ft > 0;
  const hasLatCap = Number.isFinite(lateralCapacity_lbs_ft) && lateralCapacity_lbs_ft > 0;

  const capacityCheck = {
    verticalUtilization: hasVertCap
      ? Math.round((govVerticalLC.verticalDemand_lbs_ft / verticalCapacity_lbs_ft) * 1000) / 1000
      : null,
    lateralUtilization: hasLatCap
      ? Math.round((govLateralLC.lateralDemand_lbs_ft / lateralCapacity_lbs_ft) * 1000) / 1000
      : null,
    verticalAdequate: hasVertCap
      ? govVerticalLC.verticalDemand_lbs_ft <= verticalCapacity_lbs_ft
      : null,
    lateralAdequate: hasLatCap
      ? govLateralLC.lateralDemand_lbs_ft <= lateralCapacity_lbs_ft
      : null,
    // Whether the capacity would also do for anchors in concrete or masonry. The page doesn't know what the capacity is of.
    anchorAdequate: hasLatCap
      ? round2(anchor.lateralDemand) <= lateralCapacity_lbs_ft
      : null,
  };

  return {
    deadLoad_lbs_ft: Math.round(D * 100) / 100,
    windLateral_lbs_ft: Math.round(W * 100) / 100,
    seismicLateral_lbs_ft: Math.round(Eh * 100) / 100,
    anchorSeismic_lbs_ft: round2(ANCHOR_OVERSTRENGTH * Eh),
    seismicVertical_lbs_ft: Math.round(Ev * 100) / 100,
    snow_lbs_ft: round2(snow_lbs_ft),
    designMethod,
    windResult,
    seismicResult,
    loadCombinations,
    governingVertical: governing(govVerticalLC, govVerticalLC.verticalDemand_lbs_ft),
    governingLateral: governing(govLateralLC, govLateralLC.lateralDemand_lbs_ft),
    governingResultant: governing(govResultantLC, govResultantLC.resultantDemand_lbs_ft),
    governingAnchor: governing(anchor, round2(anchor.lateralDemand)),
    lightest: governing(shown(light.id), shown(light.id).verticalDemand_lbs_ft),
    capacityCheck,
  };
}

/**
 * The same combinations for every tray of a project. The site, wind, seismic and geometry values are shared; the
 * weights, the width and the side height are each tray's own.
 *
 * @param {Array<{ tray_id: string, trayWeight_lbs_ft: number, cableWeight_lbs_ft: number, trayWidth_in?: number, sideHeight_in?: number }>} trays
 * @param {object} shared  parameters of calcStructuralCombinations
 * @returns {Array<{ tray_id: string, result: ReturnType<typeof calcStructuralCombinations> }>}
 */
export function evaluateTrayCombinations(trays, shared) {
  if (!Array.isArray(trays)) throw new Error('trays must be an array.');
  return trays.map(tray => ({
    tray_id: tray.tray_id || '?',
    result: calcStructuralCombinations({
      ...shared,
      seismicWeight_lbs_ft: undefined,
      trayWeight_lbs_ft: tray.trayWeight_lbs_ft,
      cableWeight_lbs_ft: tray.cableWeight_lbs_ft,
      trayWidth_in: tray.trayWidth_in ?? shared.trayWidth_in,
      sideHeight_in: tray.sideHeight_in ?? shared.sideHeight_in,
    }),
  }));
}
