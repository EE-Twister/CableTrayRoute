/**
 * BESS Hazard / Thermal Runaway Screening — Gap #91
 *
 * Pure calculation module. No DOM access; persistence is handled by the page
 * JS layer (bessHazard.js).
 *
 * References:
 *   NFPA 855  Installation requirements and the project-specific HMA process
 *   NFPA 68   Deflagration vent design methods and applicability limits
 *   UL 9540A  Test method used to obtain installation-specific fire and gas data
 *
 * Module overview
 * ───────────────
 * 1. separationDistance()   — advisory distance used to flag layouts for review
 * 2. testedSpread()         — spread times from the project's UL 9540A report; none are built in
 * 3. deflagrationVentArea() — preliminary equation screening from project gas test data
 * 4. hmaSummary()           — review flags; never a code-compliance determination
 * 5. runBessHazardStudy()   — Unified entry point; validates inputs, returns structured result
 *
 * Disclaimer: These generic assumptions cannot establish NFPA 855 compliance or
 * replace UL 9540A test data. Final separation, propagation, gas, ventilation,
 * deflagration, suppression, and HMA decisions require the listed system's test
 * reports, the adopted code edition, a qualified engineer, and AHJ review.
 */

// ---------------------------------------------------------------------------
// Chemistry parameters
// ---------------------------------------------------------------------------

/**
 * The chemistries a study can name. No spread time and no gas data is listed: both depend on the tested cell and
 * its arrangement, so they are study inputs.
 */
export const CHEMISTRY_PARAMS = Object.freeze({
  LFP:         { name: 'LiFePO₄ (LFP)' },
  NMC:         { name: 'NMC (NiMnCo)' },
  NCA:         { name: 'NCA (NiCoAl)' },
  'lead-acid': { name: 'Lead-Acid (VRLA)' },
  NiCd:        { name: 'NiCd' },
});

// ---------------------------------------------------------------------------
// Advisory separation screening defaults
// ---------------------------------------------------------------------------

/**
 * Advisory layout-screening distances. These are deliberately not represented
 * as NFPA 855 minimums: required separation depends on the installation type,
 * adopted code edition, listings, UL 9540A results, fire protection features,
 * and AHJ-approved alternatives.
 *
 * Keyed by exposure type. Each array is evaluated in order; the first entry
 * whose maxKwh ≥ system rated capacity is used.
 *
 * Screening values in metres:
 *   property_line   : 0.9 m (3 ft) for ≤ 50 kWh; 1.5 m (5 ft) for > 50 kWh
 *   occupied_building: 1.5 m (5 ft) for ≤ 50 kWh; 3.0 m (10 ft) for > 50 kWh
 *   ignition_source : 0.9 m (3 ft) for all capacities
 */
export const SCREENING_SEPARATION_DEFAULTS = Object.freeze({
  property_line: [
    { maxKwh: 50,       minDistM: 0.9 },
    { maxKwh: Infinity, minDistM: 1.5 },
  ],
  occupied_building: [
    { maxKwh: 50,       minDistM: 1.5 },
    { maxKwh: Infinity, minDistM: 3.0 },
  ],
  ignition_source: [
    { maxKwh: Infinity, minDistM: 0.9 },
  ],
});

// Backward-compatible export name for saved studies and external imports.
export const SEPARATION_TABLE = SCREENING_SEPARATION_DEFAULTS;

export const EXPOSURE_TYPES = Object.freeze([
  { value: 'property_line',    label: 'Property Line' },
  { value: 'occupied_building', label: 'Occupied Building' },
  { value: 'ignition_source',  label: 'Ignition / Electrical Source' },
]);

// ---------------------------------------------------------------------------
// 1. Advisory separation-distance screening
// ---------------------------------------------------------------------------

/**
 * Return the advisory screening distance for a given exposure type and system
 * rated energy capacity. The result is not a code-required clearance.
 *
 * @param {'property_line'|'occupied_building'|'ignition_source'} exposureType
 * @param {number} ratedKwh — total ESS rated energy capacity (kWh)
 * @returns {{ minDistM: number, minDistFt: number, basis: string, requiresProjectSpecificBasis: boolean }}
 */
export function separationDistance(exposureType, ratedKwh) {
  const table = SCREENING_SEPARATION_DEFAULTS[exposureType];
  if (!table) throw new RangeError(`Unknown exposure type: ${exposureType}`);
  const entry = table.find(e => ratedKwh <= e.maxKwh);
  const minDistM = entry ? entry.minDistM : table[table.length - 1].minDistM;
  return {
    minDistM,
    minDistFt: +(minDistM * 3.28084).toFixed(1),
    basis: 'advisory-screening-default',
    requiresProjectSpecificBasis: true,
  };
}

/**
 * Compare exposure distances with advisory screening defaults. A result never
 * constitutes a compliance pass or fail.
 *
 * @param {number} ratedKwh — total system rated energy (kWh)
 * @param {Array<{label: string, type: string, actualDistM: number}>} exposures
 * @returns {Array<{label, type, actualDistM, actualDistFt, minDistM, minDistFt, margin, pass, meetsScreeningDistance, status}>}
 */
export function checkSeparations(ratedKwh, exposures = []) {
  return exposures.map(exp => {
    const { minDistM, minDistFt } = separationDistance(exp.type, ratedKwh);
    if (!Number.isFinite(exp.actualDistM)) {
      return { label: exp.label || exp.type, type: exp.type, actualDistM: null, actualDistFt: null, minDistM, minDistFt, margin: null, pass: null, meetsScreeningDistance: null, status: 'not-checked' };
    }
    const meetsScreeningDistance = exp.actualDistM >= minDistM;
    const margin = +(exp.actualDistM - minDistM).toFixed(2);
    return {
      label:       exp.label || exp.type,
      type:        exp.type,
      actualDistM: +exp.actualDistM.toFixed(2),
      actualDistFt: +(exp.actualDistM * 3.28084).toFixed(1),
      minDistM,
      minDistFt,
      margin,
      pass: null,
      meetsScreeningDistance,
      status: meetsScreeningDistance ? 'review' : 'screening-alert',
    };
  });
}

// ---------------------------------------------------------------------------
// 2. How a cell failure spreads, from the maker's test
// ---------------------------------------------------------------------------

/** Marks spread times that come from a test report; older saved results hold built-in times. */
export const SPREAD_BASIS = 'entered-test-result';

/** A whole rack that burns sooner than this after the first module is an alert. */
export const SPREAD_SCREEN_MIN = 30;

/** Where the failure stopped in the test, if it stopped. */
export const SPREAD_STOPS = Object.freeze([
  { value: 'cell',   label: 'It stayed in the first cell' },
  { value: 'module', label: 'It stayed in the first module' },
]);

const SPREAD_HOLDS_FOR = 'only for the cell, module and rack arrangement, the state of charge and the start of the failure that were tested.';

/**
 * Spread times as the UL 9540A report of the maker gives them. There are no built-in times, because published tests
 * differ by far more than any default could cover: in Sandia's tests of battery packs seven touching NMC pouch cells
 * were all lost in 64 to 198 s, and ten LFP 26650 cells did not spread the failure at all
 * (https://www.osti.gov/servlets/purl/1605985).
 *
 * @param {{
 *   spreadStop?: string,            — '' or one of SPREAD_STOPS
 *   cellSpreadMin?: number|null,    — first cell to the next cell [min]
 *   moduleSpreadMin?: number|null,  — first cell to the whole module [min]
 *   rackSpreadMin?: number|null,    — first module to the whole rack [min]
 *   ambientC?: number,
 * }} test
 */
export function testedSpread({ spreadStop = '', cellSpreadMin = null, moduleSpreadMin = null, rackSpreadMin = null, ambientC = 25 } = {}) {
  const stop = SPREAD_STOPS.find(item => item.value === spreadStop)?.value || null;
  const warnings = [];
  if (stop) {
    warnings.push(`The test report is entered as: the failure stayed in the first ${stop}. It holds ${SPREAD_HOLDS_FOR}`);
  } else if (rackSpreadMin === null) {
    warnings.push('Spread not checked: enter how the failure spread from the UL 9540A report of the maker. There is no built-in time, because cells in tests have taken from seconds to never.');
  } else {
    warnings.push(`The spread times are entered from a test report. They hold ${SPREAD_HOLDS_FOR}`);
  }
  if (ambientC > 40) {
    warnings.push(`Ambient temperature ${ambientC}°C is above 40°C — verify the listed equipment temperature limits and project cooling design.`);
  }
  return {
    cellToCell_min: cellSpreadMin,
    cellToModule_min: moduleSpreadMin,
    moduleToRack_min: rackSpreadMin,
    stoppedIn: stop,
    basis: SPREAD_BASIS,
    requiresUl9540aData: true,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// 3. Deflagration vent area
// ---------------------------------------------------------------------------

/** Marks a vent result made with the correlation below; older saved results lack it. */
export const VENT_AREA_BASIS = 'bartknecht-kg-correlation';

/** What a qualified NFPA 68 calculation needs beyond this screen. */
export const NFPA_68_DESIGN_INPUTS =
  'A qualified NFPA 68 calculation needs the reduced pressure the room can withstand (P_red), project gas test data ' +
  '(K_G or burning velocity, and P_max), the room length-to-diameter ratio and internal surface area, obstructions, ' +
  'and the vent panel opening pressure, mass and discharge duct.';

/**
 * Calculate a preliminary deflagration-vent screening area for a BESS room with
 * the Bartknecht K_G correlation (as in EN 14994 and earlier NFPA 68 editions):
 *
 *   A_v = [(0.1265·log10(K_G) − 0.0567)·P_red^−0.5817
 *          + 0.1754·P_red^−0.5722·(P_stat − 0.1)] · V^(2/3)
 *
 * with pressures in bar gauge, K_G in bar·m/s and V in m³. It holds for near-cubic
 * rooms (L/D ≤ 2), V ≤ 1000 m³, K_G 50–550, 0.1 ≤ P_stat ≤ 0.5, P_red ≤ 2 and
 * P_red ≥ P_stat + 0.05. Vents that open below 0.1 bar are sized as if P_stat were
 * 0.1 bar, because the second term would otherwise reduce the area.
 *
 * The area is withheld (null) when P_red or K_G is missing or the inputs are outside
 * those limits: both drive the answer by several times, so neither is assumed.
 *
 * @param {{
 *   volumeM3:   number,  — room volume [m³]
 *   pstatKpa:   number,  — vent opening (static activation) pressure [kPa], typically 3–10 kPa
 *   predKpa?:   number,  — reduced pressure the room can withstand [kPa]
 *   kgBarMs?:   number,  — deflagration index K_G from the project gas test [bar·m/s]
 * }} room
 * @returns {{
 *   ventAreaM2:   number|null,  — screening vent area [m²]
 *   ventAreaFt2:  number|null,  — screening vent area [ft²]
 *   kG_barMs:     number|null,
 *   pRed_bar:     number|null,
 *   pStat_bar:    number,       — vent opening pressure [bar]
 *   warnings:     string[],
 * }}
 */
export function deflagrationVentArea({ volumeM3, pstatKpa = 5, predKpa, kgBarMs }) {
  const pStat_bar = pstatKpa / 100;         // kPa → bar
  const pRed_bar = predKpa > 0 ? predKpa / 100 : null;
  const kG = kgBarMs > 0 ? kgBarMs : null;

  const reasons = [];
  if (pRed_bar === null) reasons.push('enter the reduced pressure the room can withstand (P_red)');
  if (kG === null) reasons.push('enter the deflagration index K_G from the project gas test data');
  if (kG !== null && (kG < 50 || kG > 550)) reasons.push(`K_G (${kG} bar·m/s) is outside the 50 to 550 bar·m/s range of the correlation`);
  if (volumeM3 > 1000) reasons.push(`the room volume (${volumeM3} m³) is above the 1000 m³ limit of the correlation`);
  if (pStat_bar > 0.5) reasons.push(`P_stat (${pstatKpa} kPa) is above the 50 kPa limit of the correlation`);
  if (pRed_bar !== null && pRed_bar > 2) reasons.push(`P_red (${predKpa} kPa) is above the 200 kPa limit of the correlation`);
  if (pRed_bar !== null && predKpa < pstatKpa + 5) reasons.push(`P_red (${predKpa} kPa) must be at least 5 kPa above P_stat (${pstatKpa} kPa)`);

  const result = {
    ventAreaM2:  null,
    ventAreaFt2: null,
    kG_barMs:    kG,
    pRed_bar,
    pStat_bar:   +pStat_bar.toFixed(4),
    basis:       VENT_AREA_BASIS,
    requiresGasTestData: true,
    warnings:    [],
  };
  if (reasons.length) {
    result.warnings.push(`Vent area not calculated, so the installed vents were not compared: ${reasons.join('; ')}. ${NFPA_68_DESIGN_INPUTS}`);
    return result;
  }

  const ventAreaM2 = (
    (0.1265 * Math.log10(kG) - 0.0567) * Math.pow(pRed_bar, -0.5817) +
    0.1754 * Math.pow(pRed_bar, -0.5722) * (Math.max(pStat_bar, 0.1) - 0.1)
  ) * Math.pow(volumeM3, 2 / 3);

  result.ventAreaM2 = +ventAreaM2.toFixed(3);
  result.ventAreaFt2 = +(ventAreaM2 * 10.7639).toFixed(2);
  result.warnings.push(
    'The vent area is a preliminary K_G-correlation estimate for a near-cubic room (length no more than twice the diameter) without ' +
    `dense obstructions. Longer or congested rooms need more. ${NFPA_68_DESIGN_INPUTS}`
  );
  return result;
}

/**
 * Bring a saved study up to date for display. Studies saved before P_red was an input hold a vent area several times
 * too small, and studies saved before the test times were inputs hold built-in ones. Both are taken out, and what was
 * compared with them is redone.
 *
 * @param {object|null} saved — stored runBessHazardStudy() result
 * @returns {object|null}
 */
export function withCurrentScreening(saved) {
  if (!saved?.valid || !saved.ventArea) return saved;
  const ventIsCurrent = saved.ventArea.basis === VENT_AREA_BASIS;
  const spreadIsCurrent = saved.propagation?.basis === SPREAD_BASIS;
  if (ventIsCurrent && spreadIsCurrent) return saved;
  const ventArea = ventIsCurrent ? saved.ventArea : deflagrationVentArea(saved);
  const propagation = spreadIsCurrent ? saved.propagation : testedSpread({ ambientC: saved.ambientC });
  const summary = hmaSummary({
    separationChecks: saved.separationChecks || [],
    propagation,
    ventArea,
    providedVentAreaM2: saved.providedVentAreaM2,
    ratedKwh: saved.ratedKwh,
    chemistry: saved.chemistry,
  });
  return { ...saved, ventArea, propagation, summary };
}

// ---------------------------------------------------------------------------
// 4. Engineering-review summary
// ---------------------------------------------------------------------------

/**
 * Aggregate engineering-review summary.
 *
 * The diagnostic comparisons help prioritize review, but the function always
 * returns `review`; it cannot approve an HMA or determine code compliance.
 *
 * @param {{
 *   separationChecks:  ReturnType<checkSeparations>,
 *   propagation:       ReturnType<testedSpread>,
 *   ventArea:          ReturnType<deflagrationVentArea>,
 *   providedVentAreaM2: number,
 *   ratedKwh:          number,
 *   chemistry:         string,
 * }} args
 * @returns {{
 *   status:        'review',
 *   requiresEngineeringReview: true,
 *   separationOk:  null,
 *   ventOk:        null,
 *   propagationOk: null,
 *   issues:        string[],
 * }}
 */
export function hmaSummary({ separationChecks, propagation, ventArea, providedVentAreaM2, ratedKwh, chemistry }) {
  const issues = [];
  let meetsScreeningSeparation = true;
  let meetsScreeningVentArea = null;
  // Null when the test report gives no time to compare: not entered, or the failure didn't get that far.
  const meetsScreeningPropagationThreshold = Number.isFinite(propagation.moduleToRack_min) ? propagation.moduleToRack_min >= SPREAD_SCREEN_MIN : null;

  issues.push(
    'Engineering review required: this screening does not establish NFPA 855 compliance, an approved HMA, or UL 9540A performance.'
  );

  // Separation failures
  for (const check of separationChecks) {
    if (check.actualDistM === null) {
      issues.push(`Separation to ${check.label}: no distance is entered, so it was not checked.`);
    } else if (!check.meetsScreeningDistance) {
      meetsScreeningSeparation = false;
      issues.push(`Separation to ${check.label}: ${check.actualDistM} m is below the ${check.minDistM} m advisory screening distance; establish the project-specific requirement with the AHJ.`);
    } else if (check.margin < 0.3) {
      issues.push(`Separation to ${check.label}: only ${check.margin} m above the advisory screening distance; verify the project-specific clearance.`);
    }
  }

  // Vent area
  if (typeof providedVentAreaM2 === 'number' && providedVentAreaM2 >= 0 && Number.isFinite(ventArea.ventAreaM2)) {
    meetsScreeningVentArea = providedVentAreaM2 >= ventArea.ventAreaM2;
    if (providedVentAreaM2 < ventArea.ventAreaM2) {
      issues.push(
        `Deflagration vent: ${providedVentAreaM2.toFixed(2)} m² provided, ` +
        `${ventArea.ventAreaM2} m² from the preliminary screening equation. Obtain project gas data and complete the NFPA 68 design.`
      );
    }
  }

  if (meetsScreeningPropagationThreshold === false) {
    issues.push(
      `Module-to-rack propagation time (${propagation.moduleToRack_min} min) is less than ` +
      `the ${SPREAD_SCREEN_MIN} min screening threshold; review UL 9540A results, suppression, and inter-module barriers.`
    );
  }

  // Collect propagation warnings
  for (const w of propagation.warnings) {
    if (!issues.includes(w)) issues.push(w);
  }
  for (const w of ventArea.warnings) {
    if (!issues.includes(w)) issues.push(w);
  }

  return {
    status: 'review',
    requiresEngineeringReview: true,
    separationOk: null,
    ventOk: null,
    propagationOk: null,
    meetsScreeningSeparation,
    meetsScreeningVentArea,
    meetsScreeningPropagationThreshold,
    issues,
  };
}

// ---------------------------------------------------------------------------
// 5. Unified study runner
// ---------------------------------------------------------------------------

/**
 * Validate study inputs, run all screening calculations, and return a structured result.
 *
 * @param {{
 *   ratedKwh:           number,   — total ESS rated energy (kWh)
 *   chemistry:          string,   — battery chemistry key
 *   cellsPerModule:     number|null, — for the record; the entered times belong to the tested arrangement
 *   modulesPerRack:     number|null,
 *   spreadStop:         string,   — where the failure stopped in the test, '' if it didn't or isn't known
 *   cellSpreadMin, moduleSpreadMin, rackSpreadMin: number|null, — times from the UL 9540A report (min)
 *   ambientC:           number,   — ambient temperature (°C)
 *   volumeM3:           number,   — room volume (m³)
 *   pstatKpa:           number,   — vent opening pressure (kPa)
 *   predKpa:            number,   — reduced pressure the room can withstand (kPa), optional
 *   kgBarMs:            number,   — K_G from project gas test data (bar·m/s), optional
 *   providedVentAreaM2: number|null, — installed vent area (m²); 0 if unvented, null when not entered
 *   exposures: Array<{label: string, type: string, actualDistM: number|null}>, — null when no distance is entered
 * }} inputs
 * @returns {{ valid: boolean, errors: string[], ...results }}
 */
export function runBessHazardStudy(inputs) {
  const errors = [];

  if (!inputs || typeof inputs !== 'object') return { valid: false, errors: ['No inputs provided.'] };

  const {
    ratedKwh,
    chemistry,
    cellsPerModule = null,
    modulesPerRack = null,
    spreadStop = '',
    cellSpreadMin = null,
    moduleSpreadMin = null,
    rackSpreadMin = null,
    ambientC = 25,
    volumeM3,
    pstatKpa = 5,
    predKpa = null,
    kgBarMs = null,
    providedVentAreaM2 = 0,
    exposures = [],
  } = inputs;

  // Validate
  if (!ratedKwh || ratedKwh <= 0)     errors.push('Rated energy capacity must be > 0 kWh.');
  if (!chemistry)                     errors.push('Choose the battery chemistry, as the test report names it.');
  else if (!CHEMISTRY_PARAMS[chemistry]) errors.push(`Unknown chemistry "${chemistry}". Valid: ${Object.keys(CHEMISTRY_PARAMS).join(', ')}.`);
  if (cellsPerModule !== null && !(cellsPerModule >= 1)) errors.push('Cells per module must be ≥ 1, or blank.');
  if (modulesPerRack !== null && !(modulesPerRack >= 1)) errors.push('Modules per rack must be ≥ 1, or blank.');
  [['next cell', cellSpreadMin], ['whole module', moduleSpreadMin], ['whole rack', rackSpreadMin]].forEach(([name, minutes]) => {
    if (minutes !== null && !(minutes > 0)) errors.push(`The tested time to the ${name} must be > 0 min, or blank.`);
  });
  if (spreadStop === 'cell' && (cellSpreadMin !== null || moduleSpreadMin !== null || rackSpreadMin !== null)) {
    errors.push('Where the failure stopped: it can\'t stay in the first cell and also have a time to spread. Clear one of them.');
  } else if (spreadStop === 'module' && rackSpreadMin !== null) {
    errors.push('Where the failure stopped: it can\'t stay in the first module and also have a time to the whole rack. Clear one of them.');
  }
  if (cellSpreadMin > 0 && moduleSpreadMin > 0 && cellSpreadMin > moduleSpreadMin) {
    errors.push('The tested time to the whole module can\'t be shorter than the time to the next cell.');
  }
  if (!(ambientC >= -20 && ambientC <= 60)) errors.push('Ambient temperature must be between −20°C and 60°C.');
  if (!volumeM3 || volumeM3 <= 0)     errors.push('Room volume must be > 0 m³.');
  if (!(pstatKpa > 0))                errors.push('Vent opening pressure (P_stat) must be > 0 kPa.');
  if (predKpa !== null && !(predKpa > 0)) errors.push('Reduced pressure (P_red) must be > 0 kPa, or blank.');
  if (kgBarMs !== null && !(kgBarMs > 0)) errors.push('Deflagration index (K_G) must be > 0 bar·m/s, or blank.');
  if (exposures.some(exp => exp.actualDistM < 0)) errors.push('A distance cannot be negative.');
  if (providedVentAreaM2 < 0)         errors.push('Provided vent area cannot be negative.');

  if (errors.length) return { valid: false, errors };

  const separationChecks  = checkSeparations(ratedKwh, exposures);
  const propagation       = testedSpread({ spreadStop, cellSpreadMin, moduleSpreadMin, rackSpreadMin, ambientC });
  const ventArea          = deflagrationVentArea({ volumeM3, pstatKpa, predKpa, kgBarMs });
  const summary           = hmaSummary({ separationChecks, propagation, ventArea, providedVentAreaM2, ratedKwh, chemistry });

  return {
    valid: true,
    errors: [],
    ratedKwh,
    chemistry,
    chemistryName: CHEMISTRY_PARAMS[chemistry].name,
    cellsPerModule,
    modulesPerRack,
    ambientC,
    volumeM3,
    pstatKpa,
    predKpa,
    kgBarMs,
    providedVentAreaM2,
    separationChecks,
    propagation,
    ventArea,
    summary,
  };
}
