/**
 * Preliminary Insulation Coordination Screening — IEC 60071-1/2 / IEEE 1313
 *
 * Implements the deterministic and simplified-statistical insulation
 * coordination procedure for AC systems per:
 *   IEC 60071-1:2006+AMD1:2010 — Definitions, standard insulation levels (Tables 2 & 3)
 *   IEC 60071-2:2023 — Current application guide; detailed simulation and
 *                      project-specific stress studies are outside this screen
 *   IEEE 1313.2-1999 — Guide for the application of insulation coordination
 *
 * Procedure summary (IEC 60071-2 §2):
 *   1. Identify the highest voltage for equipment Um for the system nominal voltage.
 *   2. Determine representative overvoltages for each stress class
 *      (temporary/TOV, switching impulse, lightning impulse).
 *   3. Compute the required coordination withstand voltage:
 *        Ucw = Urp × Ks × Ka
 *      where Ks is the safety factor (1.15 internal / 1.05 external insulation) and
 *      Ka is the atmospheric correction factor for altitude.
 *   4. Select the lowest standard insulation level from IEC 60071-1 Table 2/3 with
 *      BIL (LIWV) ≥ Ucw_LI and PFWV ≥ Ucw_TOV.
 *   5. Verify protective margins of the surge arrester, for lightning at the equipment and not only at the arrester:
 *        U_equipment = Ures_LI + 2 × S × L / 300, at most 2 × Ures_LI
 *        Mp_LI (%) = (BIL_selected / U_equipment − 1) × 100  ≥ 20 %
 *        Mp_SI (%) = (SIL_selected / Ures_SI − 1) × 100  ≥ 15 %
 *   6. (Optional) Estimate statistical risk of failure per IEC 60071-2 Annex A using
 *      a simplified Gaussian convolution model.
 *
 * References:
 *   IEC 60071-1:2006+AMD1:2010 Table 2 (Range I: 1–245 kV) and Table 3 (Range II: >245 kV)
 *   IEC 60071-2:2023 — Current application guidance and detailed simulation
 *   IEEE 1313.2-1999 §6 — Protective margins
 */

// ---------------------------------------------------------------------------
// Standard insulation levels — IEC 60071-1 Table 2 (Range I, Um 1–245 kV)
// Each entry: Um (highest voltage for equipment, kV rms),
//             liwv (standard lightning impulse withstand voltages, kV peak),
//             pfwv (standard power-frequency withstand voltages, kV rms).
// Multiple liwv/pfwv values are the alternative standard levels in ascending order.
// ---------------------------------------------------------------------------
export const IEC60071_RANGE_I = [
  { um: 3.6,  liwv: [20, 40],        pfwv: [10] },
  { um: 7.2,  liwv: [40, 60],        pfwv: [20] },
  { um: 12,   liwv: [60, 75, 95],    pfwv: [28] },
  { um: 17.5, liwv: [75, 95],        pfwv: [38] },
  { um: 24,   liwv: [95, 125, 145],  pfwv: [50] },
  { um: 36,   liwv: [145, 170],      pfwv: [70] },
  { um: 52,   liwv: [250],           pfwv: [95] },
  { um: 72.5, liwv: [325],           pfwv: [140] },
  { um: 100,  liwv: [380, 450],      pfwv: [185] },
  { um: 123,  liwv: [450, 550],      pfwv: [230] },
  { um: 145,  liwv: [550, 650],      pfwv: [275] },
  { um: 170,  liwv: [650, 750],      pfwv: [325] },
  { um: 245,  liwv: [850, 950, 1050], pfwv: [395, 460] },
];

// IEC 60071-1 Table 3 (Range II, Um > 245 kV).
// PFWV is not listed separately (SIWV governs for this range).
// siwv = standard switching impulse withstand voltage (kV peak).
export const IEC60071_RANGE_II = [
  { um: 300,  liwv: [850, 950, 1050],           siwv: [750, 850] },
  { um: 362,  liwv: [950, 1050, 1175],           siwv: [850, 950] },
  { um: 420,  liwv: [1050, 1175, 1300, 1425],   siwv: [850, 950, 1050] },
  { um: 550,  liwv: [1175, 1300, 1425, 1550],   siwv: [950, 1050, 1175] },
  { um: 800,  liwv: [1675, 1800, 1950, 2100],   siwv: [1300, 1425, 1550] },
  // The levels at 1200 kV could not be confirmed in two readable sources, so none are given and the study
  // stays incomplete there. Take them from IEC 60071-1 Table 3.
  { um: 1200, liwv: [],                          siwv: [], levelsNotHeld: true },
];

/** Minimum protective margin for lightning impulse (%) per IEEE 1313.2 §6. */
export const MIN_PROTECTIVE_MARGIN_LI_PCT = 20;

/** Minimum protective margin for switching impulse (%) per IEEE 1313.2 §6. */
export const MIN_PROTECTIVE_MARGIN_SI_PCT = 15;

/**
 * Safety factor Ks by kind of insulation (IEC 60071-2, recommended safety factors; ABB Switchgear Manual, chapter 4).
 * It covers aging and the spread between pieces, so it follows the insulation and not the coordination approach.
 *   internal: windings, oil, solid or gas inside a tank.  external: gaps and surfaces in open air.
 */
export const SAFETY_FACTOR = { internal: 1.15, external: 1.05 };

/** The factor for a kind of insulation. One that isn't stated counts as internal, the higher factor. @param {unknown} insulationType */
export const safetyFactorFor = insulationType => (insulationType === 'external' ? SAFETY_FACTOR.external : SAFETY_FACTOR.internal);

/**
 * System temporary overvoltage (TOV) factors by earthing type.
 * Values represent U_TOV / (Um / √3) — the TOV expressed as a multiple
 * of the phase-to-earth voltage at Um, on the healthy phases during an earth fault.
 * A solidly earthed neutral still lets them rise, by up to 1.4 times. A neutral resistor limits the fault
 * current but not this rise, so a resistance earthed system goes to the phase-to-phase voltage.
 * Sources: Hinrichsen, Metal-Oxide Surge Arrester Fundamentals 2024 (k up to 1.4 and 1.73);
 * Hitachi Energy, MV surge arrester guidelines (k up to 1.4 directly earthed).
 */
export const TOV_FACTOR = {
  solidly_grounded:    1.4,
  low_resistance:      1.73,
  high_resistance:     1.73,
  isolated:            1.73,
};

/** Speed of a surge along an overhead conductor, in m/µs. */
const SURGE_SPEED = 300;

/**
 * Lightning voltage at equipment that stands away from its arrester. The surge is reflected there, so the voltage rises
 * above what the arrester holds until the relief from the arrester arrives.
 *
 *   Urp = Upl + 2 × S × T for Upl ≥ 2 × S × T, otherwise Urp = 2 × Upl, with T = L / 300 m/µs
 *   L is the conductor between arrester and equipment, plus both leads of the arrester and its own length.
 *
 * Source: IS/IEC 60071-2:1996, clause 2.3.4.5 (law.resource.org/pub/in/bis/S05/is.iec.60071.2.1996.pdf). It is a
 * simplified estimate, and the clause warns that the capacitance of a transformer can raise the voltage further.
 * For switching surges the distance doesn't count within a substation (clause 2.3.3.7).
 *
 * @param {number} arresterResKvPeak  Lightning residual voltage of the arrester (kV peak)
 * @param {number} steepnessKvPerUs   Steepness S of the incoming surge (kV/µs)
 * @param {number} distanceM          Distance L (m)
 * @returns {number} Voltage at the equipment (kV peak)
 */
export function voltageAtEquipment(arresterResKvPeak, steepnessKvPerUs, distanceM) {
  if (![arresterResKvPeak, steepnessKvPerUs, distanceM].every(value => Number.isFinite(value) && value > 0)) {
    throw new Error('The residual voltage, the steepness and the distance must be greater than zero');
  }
  return round(Math.min(2 * arresterResKvPeak, arresterResKvPeak + (2 * steepnessKvPerUs * distanceM) / SURGE_SPEED), 2);
}

/** The lightning margin at the equipment, or null. A study saved before the distance counted holds only the one at the arrester. @param {any} li */
export const marginAtEquipment = li => (li?.equipmentKvPeak > 0 ? li.protectiveMargin ?? null : null);

/** The lightning margin at the terminals of the arrester, also of a study saved before the distance counted. @param {any} li */
export const marginAtArrester = li => (li && 'arresterMargin' in li ? li.arresterMargin : li?.protectiveMargin) ?? null;

function round(v, d = 3) {
  const p = 10 ** d;
  return Math.round(v * p) / p;
}

/**
 * Look up the standard insulation level row for a given Um value (kV rms).
 * Returns the exact match or the next higher Um in the combined Range I + II tables.
 *
 * @param {number} umKv  Highest voltage for equipment (kV rms)
 * @returns {{ um: number, liwv: number[], pfwv?: number[], siwv?: number[], rangeII: boolean, levelsNotHeld?: boolean } | null}
 *   `levelsNotHeld` marks a voltage whose standard levels this module does not hold: nothing is chosen there.
 */
export function getStandardLevels(umKv) {
  if (!Number.isFinite(umKv) || umKv <= 0) throw new Error('umKv must be a positive number');

  const all = [
    ...IEC60071_RANGE_I.map(e => ({ ...e, rangeII: false })),
    ...IEC60071_RANGE_II.map(e => ({ ...e, rangeII: true })),
  ];

  // Exact match first
  const exact = all.find(e => e.um === umKv);
  if (exact) return exact;

  // Next higher Um
  const higher = all.filter(e => e.um > umKv).sort((a, b) => a.um - b.um);
  return higher.length > 0 ? higher[0] : null;
}

/**
 * Compute the atmospheric correction factor Ka for a given altitude.
 *
 * Per IEC 60071-2 §3.3 and IEC 60060-1:2010 §4.2:
 *   Ka = e^(m × H / 8150)
 *
 * where H is the altitude above sea level (m) and m is an exponent depending
 * on the type of discharge path:
 *   m = 1.0 for self-restoring insulation under lightning impulse (air gaps, surge arresters)
 *   m = 1.0 for power frequency on air gaps and clean insulators
 *   m below 1.0 for polluted insulators under power frequency and long gaps under switching impulse
 * Internal insulation doesn't see the thin air. This study corrects it all the same, which is on the safe side.
 *
 * @param {number} altitudeM   Altitude above sea level (m, ≥ 0)
 * @param {number} [m=1.0]     Exponent (1.0 for impulses and for power frequency on clean insulators)
 * @returns {number} Ka (dimensionless; > 1 for altitudes above sea level)
 */
export function atmosphericCorrectionFactor(altitudeM, m = 1.0) {
  if (!Number.isFinite(altitudeM) || altitudeM < 0) {
    throw new Error('altitudeM must be a non-negative number');
  }
  if (!Number.isFinite(m) || m <= 0) {
    throw new Error('exponent m must be a positive number');
  }
  return round(Math.exp(m * altitudeM / 8150), 4);
}

/**
 * Compute the required coordination withstand voltage (Ucw).
 *
 *   Ucw = Urp × Ks × Ka  (IEC 60071-2 §3)
 *
 * @param {number} representativeKvPeak  Representative overvoltage at the equipment (kV peak)
 * @param {number} safetyFactor          Ks (1.15 internal or 1.05 external insulation, see SAFETY_FACTOR)
 * @param {number} ka                    Atmospheric correction factor (from atmosphericCorrectionFactor())
 * @returns {number} Required coordination withstand voltage (kV peak)
 */
export function coordinationWithstandVoltage(representativeKvPeak, safetyFactor, ka) {
  if (!Number.isFinite(representativeKvPeak) || representativeKvPeak <= 0) {
    throw new Error('representativeKvPeak must be greater than zero');
  }
  if (!Number.isFinite(safetyFactor) || safetyFactor < 1.0) {
    throw new Error('safetyFactor must be ≥ 1.0');
  }
  if (!Number.isFinite(ka) || ka < 1.0) {
    throw new Error('ka must be ≥ 1.0 (sea level = 1.0)');
  }
  return round(representativeKvPeak * safetyFactor * ka, 2);
}

/**
 * Compute the protective margin of a surge arrester.
 *
 *   Mp (%) = (Uwithstand / Ures − 1) × 100
 *
 * A positive Mp means the insulation withstand exceeds the arrester protective level.
 * Required margins per IEEE 1313.2 §6:
 *   Lightning impulse: Mp ≥ 20 %
 *   Switching impulse: Mp ≥ 15 %
 *
 * @param {number} withstandKvPeak Selected equipment BIL/SIL withstand voltage (kV peak)
 * @param {number} arresterResKvPeak  Arrester residual/protective level (kV peak)
 * @returns {{ marginPct: number, pass: boolean, stressClass: string }}
 */
export function protectiveMargin(withstandKvPeak, arresterResKvPeak, stressClass = 'li') {
  if (!Number.isFinite(withstandKvPeak) || withstandKvPeak <= 0) {
    throw new Error('withstandKvPeak must be greater than zero');
  }
  if (!Number.isFinite(arresterResKvPeak) || arresterResKvPeak <= 0) {
    throw new Error('arresterResKvPeak must be greater than zero');
  }
  const marginPct = round((withstandKvPeak / arresterResKvPeak - 1) * 100, 1);
  const minMargin = stressClass === 'si' ? MIN_PROTECTIVE_MARGIN_SI_PCT : MIN_PROTECTIVE_MARGIN_LI_PCT;
  return { marginPct, pass: marginPct >= minMargin, minMarginPct: minMargin };
}

/**
 * Determine the minimum surge arrester MCOV (Maximum Continuous Operating Voltage)
 * for a given system nominal voltage and earthing type.
 *
 *   MCOV ≥ Um / √3  (solidly grounded)
 *   MCOV ≥ Um       (isolated / resistance grounded, per IEC 60099-5 §5.1)
 *
 * @param {number} umKv           Highest voltage for equipment (kV rms)
 * @param {string} groundingType  One of: 'solidly_grounded', 'low_resistance',
 *                                'high_resistance', 'isolated'
 * @returns {{ mcovMinKv: number, rationale: string }}
 */
export function surgeArresterMcov(umKv, groundingType) {
  if (!Number.isFinite(umKv) || umKv <= 0) throw new Error('umKv must be greater than zero');

  const earthed = groundingType === 'solidly_grounded' || groundingType === 'low_resistance';
  const mcovMinKv = earthed
    ? round(umKv / Math.sqrt(3), 2)
    : round(umKv, 2);
  const rationale = earthed
    ? `Solidly / low-resistance earthed: MCOV ≥ Um / √3 = ${mcovMinKv} kV rms (IEC 60099-5 §5.1)`
    : `Isolated / high-resistance earthed: MCOV ≥ Um = ${mcovMinKv} kV rms (IEC 60099-5 §5.1)`;
  return { mcovMinKv, rationale };
}

/**
 * Temporary overvoltage (TOV) magnitude at the equipment.
 *
 *   U_TOV (kV rms, phase-to-earth) = (Um / √3) × tovFactor
 *   U_TOV_peak (kV peak) = U_TOV × √2
 *
 * @param {number} umKv           Highest voltage for equipment (kV rms)
 * @param {string} groundingType  Earthing type key (see TOV_FACTOR)
 * @returns {{ tovKvRms: number, tovKvPeak: number, factor: number }}
 */
export function temporaryOvervoltage(umKv, groundingType) {
  if (!Number.isFinite(umKv) || umKv <= 0) throw new Error('umKv must be greater than zero');

  const factor = TOV_FACTOR[groundingType] ?? TOV_FACTOR.solidly_grounded;
  const tovKvRms  = round((umKv / Math.sqrt(3)) * factor, 3);
  const tovKvPeak = round(tovKvRms * Math.sqrt(2), 3);
  return { tovKvRms, tovKvPeak, factor };
}

/**
 * Select the lowest standard BIL (lightning impulse withstand voltage) from the
 * IEC 60071-1 table for the given Um that satisfies BIL ≥ ucwLiKvPeak.
 *
 * @param {number} umKv          Highest voltage for equipment (kV rms)
 * @param {number} ucwLiKvPeak   Required coordination withstand voltage, lightning (kV peak)
 * @returns {{ selectedBilKv: number | null, availableBilKv: number[] }}
 */
export function selectStandardBil(umKv, ucwLiKvPeak) {
  const row = getStandardLevels(umKv);
  if (!row) return { selectedBilKv: null, availableBilKv: [] };

  const suitable = row.liwv.filter(v => v >= ucwLiKvPeak);
  const selectedBilKv = suitable.length > 0 ? Math.min(...suitable) : null;
  return { selectedBilKv, availableBilKv: row.liwv };
}

/**
 * Estimate statistical risk of failure per IEC 60071-2 Annex A (simplified).
 *
 * Uses a Gaussian convolution approximation:
 *   R ≈ Φ((μs − U50) / √(σs² + σw²))
 *
 * where:
 *   μs  = mean representative overvoltage (kV peak)
 *   σs  = standard deviation of overvoltage distribution = μs × covStress
 *   U50 = 50% disruptive-discharge voltage = withstand / (1 − 1.28 × covWithstand),
 *          because the standard withstand voltage is the 10 % point U10 = U50 × (1 − 1.28 β_w)
 *   σw  = U50 × covWithstand
 *   Φ   = standard normal cumulative distribution function
 *
 * Typical coefficient of variation values (IEC 60071-2 Annex A):
 *   Lightning:  covWithstand ≈ 0.03 (self-restoring), 0.06 (non-SR)
 *   Switching:  covWithstand ≈ 0.06
 *
 * @param {object} params
 * @param {number} params.meanOvervoltageKv     Mean representative overvoltage (kV peak)
 * @param {number} params.covStress             Coefficient of variation of overvoltage (e.g. 0.20)
 * @param {number} params.selectedWithstandKv   Selected standard BIL or SIL (kV peak)
 * @param {number} [params.covWithstand=0.03]   Coefficient of variation of withstand voltage
 * @param {'li'|'si'} [params.stressClass='li'] 'li' for lightning, 'si' for switching impulse
 * @returns {{ riskOfFailure: number, riskPerYear: number | null, z: number }}
 */
export function statisticalRiskOfFailure({
  meanOvervoltageKv,
  covStress,
  selectedWithstandKv,
  covWithstand = 0.03,
  stressClass = 'li',
}) {
  if (!Number.isFinite(meanOvervoltageKv) || meanOvervoltageKv <= 0) {
    throw new Error('meanOvervoltageKv must be greater than zero');
  }
  if (!Number.isFinite(covStress) || covStress <= 0 || covStress >= 1) {
    throw new Error('covStress must be between 0 and 1');
  }
  if (!Number.isFinite(selectedWithstandKv) || selectedWithstandKv <= 0) {
    throw new Error('selectedWithstandKv must be greater than zero');
  }
  if (!Number.isFinite(covWithstand) || covWithstand <= 0) {
    throw new Error('covWithstand must be positive');
  }

  // Back-calculate U50 from selected standard withstand voltage.
  // For lightning: BIL = U50 × (1 − 1.28 × β_w)  [IEC 60071-2 Annex A]
  // For switching: SIL = U50 × (1 − 1.28 × β_w) × truncation factor ≈ U50 × (1 − 1.3 × β_w)
  const u50 = selectedWithstandKv / (1 - 1.28 * covWithstand);

  const sigmaS = meanOvervoltageKv * covStress;
  const sigmaW = u50 * covWithstand;
  const z = (meanOvervoltageKv - u50) / Math.sqrt(sigmaS ** 2 + sigmaW ** 2);

  const riskOfFailure = round(standardNormalCDF(z), 8);
  return { riskOfFailure, u50: round(u50, 2), z: round(z, 4) };
}

/**
 * Standard normal cumulative distribution function Φ(z).
 * Uses the Abramowitz & Stegun rational approximation (error < 7.5e-8).
 *
 * @param {number} z
 * @returns {number} Φ(z) ∈ (0, 1)
 */
function standardNormalCDF(z) {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const poly =
    t * (0.319381530 +
    t * (-0.356563782 +
    t * (1.781477937 +
    t * (-1.821255978 +
    t * 1.330274429))));
  const p = 1 - (1 / Math.sqrt(2 * Math.PI)) * Math.exp(-0.5 * z * z) * poly;
  return z >= 0 ? p : 1 - p;
}

/**
 * Run a complete insulation coordination study.
 *
 * @param {object}   inputs
 * @param {string}   [inputs.studyLabel]            Descriptive label
 * @param {number}   inputs.nominalVoltageKv         System nominal voltage kV (L-L rms, e.g. 138)
 * @param {number}   inputs.umKv                     Highest voltage for equipment (kV rms, from IEC table)
 * @param {number}   [inputs.altitudeM=0]            Site altitude above sea level (m)
 * @param {string}   [inputs.groundingType]          'solidly_grounded' | 'low_resistance' |
 *                                                   'high_resistance' | 'isolated'
 * @param {string}   [inputs.approach='deterministic'] 'deterministic' | 'statistical' (adds the risk of a flashover)
 * @param {string}   [inputs.insulationType='internal'] 'internal' | 'external'; sets the safety factor Ks
 * @param {object}   [inputs.lightningImpulse]       Lightning stress inputs
 * @param {number}   [inputs.lightningImpulse.representativeKvPeak]  Urp for LI (kV peak, = arrester Ures_LI)
 * @param {number}   [inputs.lightningImpulse.arresterResidualKvPeak] Surge arrester LI residual voltage (kV peak)
 * @param {number}   [inputs.lightningImpulse.distanceM] Distance from arrester to equipment, with the leads (m)
 * @param {number}   [inputs.lightningImpulse.steepnessKvPerUs] Steepness of the incoming lightning surge (kV/µs)
 * @param {object}   [inputs.switchingImpulse]       Switching stress inputs (Range II or large systems)
 * @param {number}   [inputs.switchingImpulse.representativeKvPeak]  Urp for SI (kV peak, = arrester Ures_SI)
 * @param {number}   [inputs.switchingImpulse.arresterResidualKvPeak] Surge arrester SI residual voltage (kV peak)
 * @param {number}   [inputs.surgeArresterMcovKv]    Surge arrester MCOV (kV rms)
 * @param {object}   [inputs.statisticalLI]          Statistical parameters for LI risk estimation
 * @param {number}   [inputs.statisticalLI.meanKvPeak]  Mean LI overvoltage (kV peak)
 * @param {number}   [inputs.statisticalLI.cov]         Coefficient of variation of LI distribution
 * @returns {object} Study result. `status` is 'pass', 'fail', 'incomplete' or 'not-fully-checked'; a
 *   switched-on check with a blank field is listed in `missingInputs` and is never a pass. A check that was
 *   switched off, or that has no standard level, is listed in `notChecked` and is never part of a pass either.
 */
export function runInsulationCoordinationStudy(inputs) {
  validateInputs(inputs);

  const {
    studyLabel = '',
    nominalVoltageKv,
    umKv,
    altitudeM = 0,
    groundingType = 'solidly_grounded',
    approach = 'deterministic',
    insulationType = 'internal',
    lightningImpulse,
    switchingImpulse,
    surgeArresterMcovKv,
    statisticalLI,
  } = inputs;

  const warnings = [];
  // Inputs a switched-on check needs but doesn't have, and checks nobody asked for.
  const missingInputs = [];
  const notChecked = [];

  // 1. Standard levels for this Um
  const standardRow = getStandardLevels(umKv);
  if (!standardRow) {
    throw new Error(`No IEC 60071-1 standard insulation level found for Um = ${umKv} kV. Check IEC 60071-1 Tables 2 and 3.`);
  }
  if (standardRow.um !== umKv) {
    warnings.push(
      `Um = ${umKv} kV is not a standard value. Using the next higher standard Um = ${standardRow.um} kV.`
    );
  }

  if (standardRow.levelsNotHeld) {
    missingInputs.push(`Standard insulation levels for Um = ${standardRow.um} kV (this study does not hold them; take them from IEC 60071-1 Table 3)`);
  }

  // 2. Atmospheric correction factor
  const ks = safetyFactorFor(insulationType);
  const kaLI = atmosphericCorrectionFactor(altitudeM, 1.0);
  const kaPF = atmosphericCorrectionFactor(altitudeM, 1.0);

  // 3. Temporary overvoltage
  const tov = temporaryOvervoltage(umKv, groundingType);
  const ucwTovKvPeak = coordinationWithstandVoltage(tov.tovKvPeak, ks, kaPF);

  // 4. MCOV check
  const mcovReq = surgeArresterMcov(umKv, groundingType);
  let mcovCheck = null;
  if (Number.isFinite(surgeArresterMcovKv) && surgeArresterMcovKv > 0) {
    const mcovPass = surgeArresterMcovKv >= mcovReq.mcovMinKv;
    mcovCheck = {
      providedMcovKv: surgeArresterMcovKv,
      requiredMcovKv: mcovReq.mcovMinKv,
      pass: mcovPass,
      rationale: mcovReq.rationale,
    };
    if (!mcovPass) {
      warnings.push(
        `Surge arrester MCOV (${surgeArresterMcovKv} kV) is less than the required minimum of ${mcovReq.mcovMinKv} kV for a ${groundingType.replace(/_/g, ' ')} system. Select a higher MCOV rating.`
      );
    }
  } else {
    notChecked.push('Surge arrester MCOV (no rating entered)');
  }

  // 5. Lightning impulse coordination
  let liResult = null;
  if (!lightningImpulse) {
    notChecked.push('Lightning impulse (BIL)');
  } else {
    if (!Number.isFinite(lightningImpulse.representativeKvPeak)) {
      missingInputs.push('Lightning representative overvoltage Urp (kV peak)');
    }
    if (!Number.isFinite(lightningImpulse.arresterResidualKvPeak)) {
      missingInputs.push('Lightning arrester residual voltage Ures (kV peak)');
    }
    // Zero is no distance: the leads of the arrester always count.
    if (!(lightningImpulse.distanceM > 0)) missingInputs.push('Distance from the arrester to the equipment, with its leads (m)');
    if (!(lightningImpulse.steepnessKvPerUs > 0)) missingInputs.push('Steepness of the lightning surge (kV/µs)');
    if (approach === 'statistical' && statisticalLI && !Number.isFinite(statisticalLI.meanKvPeak)) {
      missingInputs.push('Mean lightning overvoltage for the statistical risk (kV peak)');
    }
  }
  if (lightningImpulse && Number.isFinite(lightningImpulse.representativeKvPeak)) {
    const { representativeKvPeak: enteredKv, arresterResidualKvPeak: residualKv, steepnessKvPerUs, distanceM } = lightningImpulse;
    const equipmentKvPeak = [residualKv, steepnessKvPerUs, distanceM].every(value => value > 0) ? voltageAtEquipment(residualKv, steepnessKvPerUs, distanceM) : null;
    // The surge that was entered can leave the distance out. The level then goes by the higher of the two.
    const surgeKvPeak = Math.max(enteredKv, equipmentKvPeak ?? 0);
    if (surgeKvPeak > enteredKv) {
      warnings.push(
        `${equipmentKvPeak} kV works out at the equipment, ${distanceM} m from the arrester. That is more than the ${enteredKv} kV entered as the lightning surge, so the level is chosen for ${equipmentKvPeak} kV.`
      );
    }
    const ucwLI = coordinationWithstandVoltage(surgeKvPeak, ks, kaLI);
    const { selectedBilKv, availableBilKv } = selectStandardBil(umKv, ucwLI);

    const marginOver = kvPeak => (selectedBilKv !== null && Number.isFinite(kvPeak) ? protectiveMargin(selectedBilKv, kvPeak, 'li') : null);
    const arresterMargin = marginOver(residualKv);
    const liMargin = marginOver(equipmentKvPeak ?? NaN);
    if (liMargin?.pass === false) {
      warnings.push(
        `The lightning margin at the equipment (${liMargin.marginPct}%) is below the required ${MIN_PROTECTIVE_MARGIN_LI_PCT}%. At the arrester it is ${arresterMargin.marginPct}%. Move the arrester closer, or choose a lower arrester protective level or a higher BIL.`
      );
    } else if (arresterMargin?.pass === false) {
      warnings.push(
        `Lightning impulse protective margin (${arresterMargin.marginPct}%) is below the required ${MIN_PROTECTIVE_MARGIN_LI_PCT}%, even at the arrester itself. Consider a lower arrester protective level or higher BIL.`
      );
    }

    if (selectedBilKv === null && !standardRow.levelsNotHeld) {
      warnings.push(
        `No standard BIL in IEC 60071-1 Table 2/3 for Um = ${standardRow.um} kV satisfies the required Ucw = ${ucwLI} kV. Consider a higher voltage class.`
      );
    }

    let liRisk = null;
    if (selectedBilKv !== null && statisticalLI && Number.isFinite(statisticalLI.meanKvPeak)) {
      liRisk = statisticalRiskOfFailure({
        meanOvervoltageKv: statisticalLI.meanKvPeak,
        covStress: statisticalLI.cov ?? 0.20,
        selectedWithstandKv: selectedBilKv,
        covWithstand: 0.03,
        stressClass: 'li',
      });
    }

    liResult = {
      representativeKvPeak: lightningImpulse.representativeKvPeak,
      surgeKvPeak,
      equipmentKvPeak,
      ucwKvPeak: ucwLI,
      ks,
      ka: kaLI,
      selectedBilKv,
      availableBilKv,
      protectiveMargin: liMargin, // at the equipment; null while the distance or the steepness is missing
      arresterMargin,
      risk: liRisk,
    };
  }

  // 6. Switching impulse coordination (primarily Range II, but included for completeness)
  let siResult = null;
  if (!switchingImpulse) {
    if (standardRow.rangeII) {
      missingInputs.push('Switching impulse check (it governs above Um = 245 kV)');
    } else {
      notChecked.push('Switching impulse (SIL)');
    }
  } else {
    if (!Number.isFinite(switchingImpulse.representativeKvPeak)) {
      missingInputs.push('Switching representative overvoltage Urp (kV peak)');
    }
    if (!Number.isFinite(switchingImpulse.arresterResidualKvPeak)) {
      missingInputs.push('Switching arrester residual voltage Ures (kV peak)');
    }
  }
  if (switchingImpulse && Number.isFinite(switchingImpulse.representativeKvPeak)) {
    const ucwSI = coordinationWithstandVoltage(switchingImpulse.representativeKvPeak, ks, kaLI);

    // For Range II, check against standard siwv if available
    const availableSiwv = standardRow.siwv ?? [];
    const suitableSiwv = availableSiwv.filter(v => v >= ucwSI);
    const selectedSilKv = suitableSiwv.length > 0 ? Math.min(...suitableSiwv) : null;

    let siMargin = null;
    if (selectedSilKv !== null && Number.isFinite(switchingImpulse.arresterResidualKvPeak)) {
      siMargin = protectiveMargin(selectedSilKv, switchingImpulse.arresterResidualKvPeak, 'si');
      if (!siMargin.pass) {
        warnings.push(
          `Switching impulse protective margin (${siMargin.marginPct}%) is below the required ${MIN_PROTECTIVE_MARGIN_SI_PCT}%. Consider a lower arrester protective level or higher SIL.`
        );
      }
    }

    if (availableSiwv.length === 0 && !standardRow.levelsNotHeld) {
      warnings.push(
        `IEC 60071-1 lists no standard switching impulse withstand voltage for Um = ${standardRow.um} kV (Range I). The switching-impulse stress was not assessed against a standard level; verify it in a detailed study.`
      );
    }

    if (availableSiwv.length > 0 && selectedSilKv === null) {
      warnings.push(
        `No standard SIL in IEC 60071-1 Table 3 for Um = ${standardRow.um} kV satisfies the required Ucw = ${ucwSI} kV.`
      );
    }

    siResult = {
      representativeKvPeak: switchingImpulse.representativeKvPeak,
      ucwKvPeak: ucwSI,
      ks,
      ka: kaLI,
      selectedSilKv,
      availableSiwv,
      protectiveMargin: siMargin,
    };
  }

  // 7. Power frequency / TOV check against PFWV
  let tovResult = null;
  if (!standardRow.rangeII) {
    const pfwvOptions = standardRow.pfwv ?? [];
    const suitablePfwv = pfwvOptions.filter(v => v >= ucwTovKvPeak / Math.sqrt(2)); // peak → rms
    const selectedPfwvKv = suitablePfwv.length > 0 ? Math.min(...suitablePfwv) : null;

    if (pfwvOptions.length > 0 && selectedPfwvKv === null) {
      warnings.push(
        `No standard PFWV in IEC 60071-1 Table 2 for Um = ${standardRow.um} kV satisfies the required Ucw_TOV = ${round(ucwTovKvPeak / Math.sqrt(2), 2)} kV rms.`
      );
    }

    tovResult = {
      groundingType,
      tovFactor: tov.factor,
      tovKvRms: tov.tovKvRms,
      tovKvPeak: tov.tovKvPeak,
      ucwTovKvPeak,
      ucwTovKvRms: round(ucwTovKvPeak / Math.sqrt(2), 2),
      selectedPfwvKv,
      availablePfwvKv: pfwvOptions,
    };
  }

  // Summary
  const liPass = liResult && !standardRow.levelsNotHeld
    ? (liResult.selectedBilKv !== null && [liResult.arresterMargin, liResult.protectiveMargin].every(margin => margin?.pass !== false))
    : null;
  // With no standard switching level for this Um (Range I) there is nothing to pass.
  const siPass = siResult && siResult.availableSiwv.length > 0
    ? siResult.selectedSilKv !== null && (siResult.protectiveMargin ? siResult.protectiveMargin.pass : true)
    : siResult?.protectiveMargin?.pass === false ? false : null;
  const mcovPass = mcovCheck ? mcovCheck.pass : null;
  // A TOV that no standard power-frequency withstand level covers is a failure too.
  const tovPass = tovResult && tovResult.availablePfwvKv.length > 0 ? tovResult.selectedPfwvKv !== null : null;
  // Neither impulse check assessed means no withstand level was checked at all.
  if (liPass === null && siPass === null && !missingInputs.length) {
    missingInputs.push('A lightning or switching impulse check');
  }
  if (siResult && siResult.availableSiwv.length === 0 && !standardRow.levelsNotHeld) {
    notChecked.push(`Switching impulse (no standard level for Um = ${standardRow.um} kV)`);
  }
  // A failed check decides the result even when others are blank; a pass needs
  // every check to have been made. One that nobody asked for is not a pass either.
  const anyFailed = [liPass, siPass, mcovPass, tovPass].some(p => p === false);
  const status = anyFailed ? 'fail' : missingInputs.length ? 'incomplete' : notChecked.length ? 'not-fully-checked' : 'pass';
  const allPassed = status === 'pass';
  if (missingInputs.length) {
    warnings.push(`Not enough input to finish the study. Missing: ${missingInputs.join('; ')}.`);
  }

  return {
    inputs: {
      studyLabel,
      nominalVoltageKv,
      umKv,
      altitudeM,
      groundingType,
      approach,
      insulationType,
      surgeArresterMcovKv: surgeArresterMcovKv ?? null,
      lightningImpulse: savedImpulse(lightningImpulse, { distanceM: finiteOrNull(lightningImpulse?.distanceM), steepnessKvPerUs: finiteOrNull(lightningImpulse?.steepnessKvPerUs) }),
      switchingImpulse: savedImpulse(switchingImpulse),
      statisticalLI: statisticalLI
        ? { meanKvPeak: finiteOrNull(statisticalLI.meanKvPeak), cov: finiteOrNull(statisticalLI.cov) }
        : null,
    },
    standardRow: {
      um: standardRow.um,
      liwv: standardRow.liwv,
      pfwv: standardRow.pfwv ?? null,
      siwv: standardRow.siwv ?? null,
      rangeII: standardRow.rangeII,
      ...(standardRow.levelsNotHeld ? { levelsNotHeld: true } : {}),
    },
    atmosphericCorrection: { kaLI, kaPF, altitudeM },
    safetyFactor: ks,
    approach,
    mcovCheck,
    tovResult,
    liResult,
    siResult,
    status,
    allPassed,
    missingInputs,
    notChecked,
    warnings,
    calculationStatus: 'screening-only',
    standardEdition: 'IEC 60071-2:2023 review required',
    requiredInputs: [
      'Confirm representative overvoltages, arrester protective levels, and selected withstand ratings against the project insulation-coordination study.',
      'Review the result using IEC 60071-2:2023 detailed simulation and application guidance where applicable.',
    ],
    timestamp: new Date().toISOString(),
  };
}

/**
 * The overall verdict of a study, also of one saved while a pass did not yet need every check to be made.
 *
 * @param {any} result
 * @returns {'pass'|'fail'|'incomplete'|'not-fully-checked'}
 */
export function insulationVerdict(result) {
  const status = result?.status ?? (result?.allPassed === true ? 'pass' : result?.allPassed === false ? 'fail' : 'incomplete');
  if (status !== 'pass') return status;
  // Saved before the distance from the arrester counted: the margin at the equipment was never worked out.
  if (result.liResult && !marginAtEquipment(result.liResult)) return 'not-fully-checked';
  const complete = Array.isArray(result.notChecked)
    ? !result.notChecked.length
    : Boolean(result.liResult && result.mcovCheck && result.siResult?.availableSiwv?.length);
  return complete ? 'pass' : 'not-fully-checked';
}

function finiteOrNull(value) {
  return Number.isFinite(value) ? value : null;
}

function savedImpulse(impulse, lightningPath = {}) {
  return impulse
    ? {
        representativeKvPeak: finiteOrNull(impulse.representativeKvPeak),
        arresterResidualKvPeak: finiteOrNull(impulse.arresterResidualKvPeak),
        ...lightningPath,
      }
    : null;
}

function validateInputs(inputs) {
  if (!inputs || typeof inputs !== 'object') {
    throw new Error('inputs must be an object');
  }
  if (!Number.isFinite(inputs.nominalVoltageKv) || inputs.nominalVoltageKv <= 0) {
    throw new Error('nominalVoltageKv must be greater than zero');
  }
  if (!Number.isFinite(inputs.umKv) || inputs.umKv <= 0) {
    throw new Error('umKv must be greater than zero');
  }
  if (inputs.altitudeM != null && (!Number.isFinite(inputs.altitudeM) || inputs.altitudeM < 0)) {
    throw new Error('altitudeM must be a non-negative number');
  }
  if (inputs.groundingType != null && !Object.keys(TOV_FACTOR).includes(inputs.groundingType)) {
    throw new Error(`groundingType must be one of: ${Object.keys(TOV_FACTOR).join(', ')}`);
  }
  if (inputs.approach != null && !['deterministic', 'statistical'].includes(inputs.approach)) {
    throw new Error("approach must be 'deterministic' or 'statistical'");
  }
  if (inputs.insulationType != null && !Object.keys(SAFETY_FACTOR).includes(inputs.insulationType)) {
    throw new Error("insulationType must be 'internal' or 'external'");
  }
}
