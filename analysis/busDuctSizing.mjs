/**
 * Bus Duct / Cable Bus Sizing & Voltage Drop — Gap #96
 *
 * Pure calculation helpers for busway (bus duct) ampacity, voltage drop, and
 * IEEE 605 mechanical bus stress. No DOM access; persistence is handled by the
 * page JS layer (busdust.js).
 *
 * Standards:
 *   NEC 368       Bus Duct (Busways) — general installation and ampacity
 *   NEC 368.12    Busway installation — orientation derating
 *   NEC 215.2(A)  Feeder conductor size — 3% voltage drop recommendation
 *   IEEE 605-2008 IEEE Guide for Bus Design in Air Insulated Substations
 *                 — mechanical stress on conductors under fault current
 *
 * Ampacity data source: indicative ratings based on typical Al/Cu busway
 * manufacturer tables (Siemens Sentron, GE, Eaton) — not manufacturer-specific.
 * Final designs must be verified against the selected manufacturer's published
 * ratings.
 */

// ---------------------------------------------------------------------------
// Standard busway ratings
// ---------------------------------------------------------------------------

/**
 * Standard busway ampere ratings available in the market.
 * Manufacturer lines typically offer all of these in both Al and Cu.
 */
export const STANDARD_BUSWAY_RATINGS = Object.freeze([
  800, 1000, 1200, 1350, 1600, 2000, 2500, 3000, 4000, 5000,
]);

/**
 * Indicative busway resistance and reactance per foot (per phase conductor) at 60 Hz.
 *
 * Resistance follows the conductor cross-section: copper at about 1000 A/in² hot and
 * aluminum at about 700 A/in² with skin-effect and joint allowances gives roughly
 *   R_Cu ≈ 20 / I_rating  mΩ/ft     R_Al ≈ 30 / I_rating  mΩ/ft
 * (2000 A copper ≈ 0.010 mΩ/ft, about 1% drop per 100 ft at full load). Reactance falls slowly
 * with rating because larger ducts use closer, interleaved phase spacing:
 *   X ≈ 0.012 × (800 / I_rating)^0.35  mΩ/ft.
 * An earlier table was about ten times higher (a 2000 A copper duct had the resistance of
 * 4/0 AWG cable), which made ordinary runs fail the 3% check. These remain generic
 * order-of-magnitude values: use the manufacturer's published impedance for final design.
 *
 * Weight: three phases without a neutral. Copper is the heavier of two makers' tables, Siemens Sentron (section 13,
 * "Approximate Weight") and ABB ReliaGear (BuyLog section 13): 9 and 8, 10 and 10, 12 and 12, 14 and 14, 17 and 16,
 * 22 and 21, 30 and 26, 33 and 32, 43 and 42, 56 and 52 lb/ft from 800 to 5000 A. Aluminum is at or
 * above both tables. A full neutral and an internal ground bar make the copper duct up to 45% heavier (80 lb/ft at 5000 A).
 */
export const BUSWAY_LIBRARY = Object.freeze({
  //  rating    Cu_R    Cu_X    Al_R    Al_X   weight in lb/ft
  800: { Cu: { r: 0.025, x: 0.012 }, Al: { r: 0.0375, x: 0.0126 }, weightLbPerFt: { Cu: 9, Al: 6.5 } },
  1000: { Cu: { r: 0.02, x: 0.0111 }, Al: { r: 0.03, x: 0.01165 }, weightLbPerFt: { Cu: 10, Al: 7.8 } },
  1200: { Cu: { r: 0.01667, x: 0.01041 }, Al: { r: 0.025, x: 0.01093 }, weightLbPerFt: { Cu: 12, Al: 9.2 } },
  1350: { Cu: { r: 0.01481, x: 0.00999 }, Al: { r: 0.02222, x: 0.01049 }, weightLbPerFt: { Cu: 14, Al: 10.1 } },
  1600: { Cu: { r: 0.0125, x: 0.00942 }, Al: { r: 0.01875, x: 0.00989 }, weightLbPerFt: { Cu: 17, Al: 11.8 } },
  2000: { Cu: { r: 0.01, x: 0.00871 }, Al: { r: 0.015, x: 0.00914 }, weightLbPerFt: { Cu: 22, Al: 14.0 } },
  2500: { Cu: { r: 0.008, x: 0.00805 }, Al: { r: 0.012, x: 0.00846 }, weightLbPerFt: { Cu: 30, Al: 17.2 } },
  3000: { Cu: { r: 0.00667, x: 0.00756 }, Al: { r: 0.01, x: 0.00793 }, weightLbPerFt: { Cu: 33, Al: 20.5 } },
  4000: { Cu: { r: 0.005, x: 0.00683 }, Al: { r: 0.0075, x: 0.00717 }, weightLbPerFt: { Cu: 43, Al: 26.0 } },
  5000: { Cu: { r: 0.004, x: 0.00632 }, Al: { r: 0.006, x: 0.00663 }, weightLbPerFt: { Cu: 56, Al: 32.0 } },
});

// ---------------------------------------------------------------------------
// NEC 368 orientation derating
// ---------------------------------------------------------------------------

/**
 * NEC 368.12 installation limitation factors.
 *
 * Horizontal (flat) installation is the rated condition (factor 1.0).
 * Vertical runs shed convective heat more efficiently; edge-on (vertical flanges
 * facing up/down) concentrates heat in the conductor stack.
 *
 * Typical manufacturer derating for non-horizontal runs:
 *   vertical (edge-on): 0.80 — conductors stacked vertically, worst air path
 *   vertical (flat):    1.00 — conductors side-by-side, acceptable airflow
 *   horizontal (flat):  1.00 — standard rated condition
 *
 * Several manufacturers use 0.80 for any vertical/edge-on installation and
 * allow 1.00 for vertical flat (conductors in a row). We apply the more
 * conservative industry practice.
 */
export const ORIENTATION_DERATING = Object.freeze({
  horizontal: 1.00,
  vertical:   1.00,
  edgeon:     0.80,
});

/**
 * Return the NEC 368.12 orientation derating factor.
 *
 * @param {'horizontal'|'vertical'|'edgeon'} orientation
 * @returns {number}  Derating factor (0 < factor ≤ 1.0)
 */
export function necOrientationDerating(orientation) {
  const key = String(orientation || 'horizontal').toLowerCase().replace(/[^a-z]/g, '');
  return ORIENTATION_DERATING[key] ?? ORIENTATION_DERATING.horizontal;
}

// ---------------------------------------------------------------------------
// Ambient temperature correction
// ---------------------------------------------------------------------------

/**
 * NEC 310.15(B)(1)(a) ambient temperature correction factors for 75°C–rated
 * busway conductors (copper or aluminium, typical insulation class).
 *
 * Busway manufacturers generally publish ampacity at 40°C ambient; many also
 * publish derating tables to 50°C. We use the NEC 310.15 formula as a proxy
 * for installations in other ambient environments:
 *
 *   K = √((T_c − T_a) / (T_c − 40))
 *
 * where T_c = conductor temperature rating (75°C typical for busway
 * insulation), T_a = ambient temperature.
 */

/**
 * Calculate the ambient temperature correction factor for a 75°C-rated busway.
 *
 * @param {number} ambientC  Ambient temperature (°C). Default 40°C matches
 *                           typical manufacturer rated conditions → factor 1.0.
 * @returns {number}  Correction factor (clamped to 0.01–1.20).
 */
export function ambientTempCorrectionFactor(ambientC) {
  const t_c = 75;    // conductor temperature rating (°C)
  const t_ref = 40;  // manufacturer reference ambient (°C)
  const t_a = parseFloat(ambientC);
  if (!Number.isFinite(t_a)) return 1.0;
  if (t_a >= t_c) return 0.01; // near/above conductor limit — essentially zero ampacity
  const factor = Math.sqrt((t_c - t_a) / (t_c - t_ref));
  return Math.max(0.01, Math.min(1.20, round4(factor)));
}

// ---------------------------------------------------------------------------
// Stacking / proximity derating
// ---------------------------------------------------------------------------

/**
 * NEC 368 stacking derating: when two or more busway runs are installed in
 * proximity (stacked directly above each other with ≤ 6 in separation), mutual
 * heating reduces the effective ampacity of each run.
 *
 * Typical manufacturer guidance (Siemens / Eaton):
 *   1 run  : 1.00
 *   2 runs : 0.80
 *   3 runs : 0.70
 *   4+ runs: 0.65
 */
export const STACKING_DERATING = Object.freeze({
  1: 1.00,
  2: 0.80,
  3: 0.70,
  4: 0.65,
});

/**
 * Return the stacking derating factor for N stacked runs.
 *
 * @param {number} stackedRuns  Number of busway runs installed in close proximity.
 * @returns {number}
 */
export function stackingDerating(stackedRuns) {
  const n = Math.max(1, Math.round(Number(stackedRuns) || 1));
  return STACKING_DERATING[Math.min(n, 4)] ?? STACKING_DERATING[4];
}

// ---------------------------------------------------------------------------
// Combined derating and ampacity
// ---------------------------------------------------------------------------

/**
 * Apply NEC 368 combined derating to busway base ampacity.
 *
 * Factors applied in sequence:
 *   1. Orientation derating (NEC 368.12)
 *   2. Ambient temperature correction (based on NEC 310.15(B)(1)(a) formula)
 *   3. Stacking derating (proximity of parallel busway runs)
 *
 * @param {number} baseAmpacity  Manufacturer rated ampacity at 40°C, horizontal.
 * @param {object} opts
 * @param {'horizontal'|'vertical'|'edgeon'} [opts.orientation='horizontal']
 * @param {number} [opts.ambientC=40]
 * @param {number} [opts.stackedRuns=1]
 * @returns {{
 *   deratedAmpacity: number,
 *   orientationFactor: number,
 *   ambientFactor: number,
 *   stackingFactor: number,
 *   combinedFactor: number
 * }}
 */
export function necAmpacityDerating(baseAmpacity, opts = {}) {
  const { orientation = 'horizontal', ambientC = 40, stackedRuns = 1 } = opts;

  const oFactor = necOrientationDerating(orientation);
  const aFactor = ambientTempCorrectionFactor(ambientC);
  const sFactor = stackingDerating(stackedRuns);
  const combined = round4(oFactor * aFactor * sFactor);
  const derated  = round4(parseFloat(baseAmpacity) * combined);

  return {
    deratedAmpacity: derated,
    orientationFactor: oFactor,
    ambientFactor: aFactor,
    stackingFactor: sFactor,
    combinedFactor: combined,
  };
}

// ---------------------------------------------------------------------------
// Voltage drop
// ---------------------------------------------------------------------------

/**
 * Calculate voltage drop along a busway run.
 *
 * Formula (IEC / NEMA standard impedance method):
 *   VD = 2 × I × L × (R × cos φ + X × sin φ)  [single-phase source-to-load loop]
 *   VD_LL = √3 × I × L × (R × cos φ + X × sin φ)  [three-phase line-to-line]
 *
 * For three phase, the function also returns the corresponding per-phase
 * line-to-neutral drop before the √3 conversion.
 *
 * @param {object} params
 * @param {number} params.currentA       Load current (A)
 * @param {number} params.rMohmPerFt     Busway resistance (mΩ/ft)
 * @param {number} params.xMohmPerFt     Busway reactance (mΩ/ft)
 * @param {number} params.lengthFt       Run length (ft)
 * @param {number} [params.pf=0.85]      Load power factor (0–1)
 * @param {number} [params.phases=3]     Number of phases (1 or 3)
 * @param {number} params.systemVoltageV System voltage line-to-line (V)
 * @returns {{
 *   vdLineToNeutralV: number,
 *   vdLineToLineV: number,
 *   vdPercent: number,
 *   passNec: boolean,
 *   necThresholdPct: number,
 *   rOhmTotal: number,
 *   xOhmTotal: number
 * }}
 */
export function voltageDropBusDuct(params) {
  const {
    currentA,
    rMohmPerFt,
    xMohmPerFt,
    lengthFt,
    pf         = 0.85,
    phases     = 3,
    systemVoltageV,
    limitPct   = 3,  // NEC 215.2(A)(4) feeders: 3% recommendation
  } = params;

  const I   = parseFloat(currentA)       || 0;
  const R1  = parseFloat(rMohmPerFt)     || 0;
  const X1  = parseFloat(xMohmPerFt)     || 0;
  const L   = parseFloat(lengthFt)       || 0;
  const PF  = Math.min(1, Math.max(0, parseFloat(pf) || 0.85));
  const Vll = parseFloat(systemVoltageV) || 480;

  // Total impedance over run length (Ω)
  // Kept unrounded: a short run is a few tenths of a milliohm, so four decimals would change the drop.
  const rOhmTotal = (R1 * L) / 1000;  // mΩ/ft × ft / 1000 = Ω
  const xOhmTotal = (X1 * L) / 1000;

  const sinPhi = Math.sqrt(Math.max(0, 1 - PF * PF));
  const zDrop  = rOhmTotal * PF + xOhmTotal * sinPhi;  // effective impedance (Ω)

  let vdLineToNeutralV;
  let vdLineToLineV;
  if (phases === 1) {
    // Single-phase: two conductors carry the current (forward + return)
    vdLineToLineV = I * 2 * zDrop;
    vdLineToNeutralV = vdLineToLineV;
  } else {
    // Three-phase: line-to-neutral drop
    vdLineToNeutralV = I * zDrop;
    vdLineToLineV = vdLineToNeutralV * Math.sqrt(3);
  }

  const vdPercent     = (vdLineToLineV / Vll) * 100;

  const passNec    = vdPercent <= limitPct;

  return {
    vdLineToNeutralV: round4(vdLineToNeutralV),
    vdLineToLineV: round4(vdLineToLineV),
    vdPercent: round4(vdPercent),
    passNec,
    necThresholdPct: limitPct,
    rOhmTotal: round7(rOhmTotal),
    xOhmTotal: round7(xOhmTotal),
  };
}

// ---------------------------------------------------------------------------
// IEEE 605 mechanical bus stress
// ---------------------------------------------------------------------------

/**
 * Peak-to-RMS ratio of the first-cycle asymmetrical fault current for a symmetrical fault level.
 * Uses the short-circuit test peak factors of UL 857 / NEMA BU 1.1 busway (test power factor
 * 0.50, 0.30, 0.20 → 1.7, 2.0, 2.2), which correspond to κ·√2 with κ = 1.02 + 0.98·e^(−3R/X).
 *
 * @param {number} faultCurrentKA  Symmetrical RMS fault current (kA)
 * @returns {number}
 */
export function peakFactorForFault(faultCurrentKA) {
  const I = parseFloat(faultCurrentKA) || 0;
  if (I <= 10) return 1.7;
  if (I <= 20) return 2.0;
  return 2.2;
}

/**
 * IEEE 605-2008 §5.2 / IEC 60865-1 — maximum electromagnetic force on a bus conductor during
 * a fault, three-phase unless `phases` is 1. The force follows the PEAK (first-cycle, asymmetrical) current, not the
 * symmetrical RMS value:
 *
 *   F/L = (√3 / 2) × (μ₀ / 2π) × I_peak² / d
 *   with μ₀/2π = 2×10⁻⁷ N/A², which in lbf/ft with d in inches is 5.4×10⁻⁷ × I_peak² / d_in,
 *   so F/L [lbf/ft] = 0.866 × 5.4×10⁻⁷ × I_peak² / d_in
 *
 * The √3/2 belongs to three currents out of phase. Two conductors that carry the same current out and back have
 * the factor 1 (Schneider Cahier Technique 162, chapter 4: "0.87 if the fault is three phase, 1 if the fault is two phase").
 *
 * I_peak = peakFactor × I_rms. Using I_rms directly (as an earlier version did) understates
 * the force by the square of the peak factor, about 5×.
 *
 * @param {number} faultCurrentKA  Symmetrical RMS fault current (kA)
 * @param {number} conductorSpacingIn  Centre-to-centre conductor spacing (in)
 * @param {number} [peakFactor]  I_peak / I_rms; default from peakFactorForFault()
 * @param {1|3} [phases=3]
 * @returns {number}  Maximum electromagnetic force per foot of bus (lbf/ft)
 */
export function busStressForcePerFt(faultCurrentKA, conductorSpacingIn, peakFactor, phases = 3) {
  const I = parseFloat(faultCurrentKA)    || 0;
  const d = parseFloat(conductorSpacingIn)|| 0;
  if (d <= 0) return 0;
  const kp = Number.isFinite(peakFactor) && peakFactor > 0 ? peakFactor : peakFactorForFault(I);
  const peakA = I * 1000 * kp;
  return round4((phases === 1 ? 1 : Math.sqrt(3) / 2) * 5.4e-7 * peakA * peakA / d);
}

/**
 * IEEE 605-2008 §5.3 — Maximum allowable span between supports based on
 * conductor mechanical rating.
 *
 * The maximum support span (ft) is derived from the allowable bending stress:
 *
 *   M_allow = S_y × Z   (ft-lbf per support span, assuming simply supported)
 *
 * For a uniformly loaded beam:
 *   M_max = F/L × L² / 8   →   L = √(8 × S_y × Z / (F/L))
 *
 * where:
 *   S_y  = yield stress of conductor material (psi)
 *   Z    = section modulus of conductor cross-section (in³)
 *   F/L  = force per unit length (lbf/ft)
 *
 * @param {number} forcePerFt      Electromagnetic force per foot (lbf/ft)
 * @param {number} allowableStressPsi   Allowable bending stress (psi)
 *                                      Cu: 10 000 psi (ASTM B187 half-hard)
 *                                      Al: 6 000 psi (ASTM B273 6101-T63)
 * @param {number} sectionModulusIn3  Section modulus Z of conductor bar (in³)
 * @returns {number}  Maximum support span (ft). Returns Infinity if force is 0.
 */
export function maxSupportSpan(forcePerFt, allowableStressPsi, sectionModulusIn3) {
  const F = parseFloat(forcePerFt)        || 0;
  const Sy = parseFloat(allowableStressPsi)|| 0;
  const Z  = parseFloat(sectionModulusIn3) || 0;
  if (F <= 0) return Infinity;
  if (Sy <= 0 || Z <= 0) return 0;
  // Convert stress × section modulus to ft-lbf per linear foot of span:
  //   M_allow [in-lbf] = Sy × Z  →  [ft-lbf] = Sy × Z / 12
  //   max span L [ft]  = √(8 × Sy × Z / 12 / F)
  return round4(Math.sqrt((8 * Sy * Z / 12) / F));
}

/**
 * Allowable bending stress by conductor material (psi).
 * Values per IEEE 605-2008 Table 1.
 */
export const ALLOWABLE_STRESS_PSI = Object.freeze({
  Cu: 10000,  // ASTM B187 hard-drawn copper bus bar, half-hard
  Al:  6000,  // ASTM B273 6101-T63 aluminium alloy bus bar
});

/**
 * Typical section modulus Z (in³) for common rectangular bus bar cross-sections.
 * Z = b × h² / 6 for bending about the strong axis (h = vertical dimension).
 * All busway manufacturers publish exact Z values in their product data.
 *
 * These representative values are for a single-conductor bar of the
 * cross-section typical of each current rating:
 */
export const TYPICAL_SECTION_MODULUS = Object.freeze({
  //  rating   Z_in3_Cu  Z_in3_Al
  800:  { Cu: 0.25, Al: 0.30 },
  1000: { Cu: 0.30, Al: 0.36 },
  1200: { Cu: 0.35, Al: 0.42 },
  1350: { Cu: 0.40, Al: 0.48 },
  1600: { Cu: 0.48, Al: 0.58 },
  2000: { Cu: 0.58, Al: 0.70 },
  2500: { Cu: 0.72, Al: 0.87 },
  3000: { Cu: 0.88, Al: 1.06 },
  4000: { Cu: 1.15, Al: 1.38 },
  5000: { Cu: 1.44, Al: 1.73 },
});

// ---------------------------------------------------------------------------
// Standard busway selection
// ---------------------------------------------------------------------------

/**
 * Select the smallest standard busway rating ≥ the required derated ampacity.
 *
 * @param {number} requiredAmps  Required continuous current (A), already derated.
 * @returns {{ rating: number, adequate: boolean }}
 *   adequate = true if a standard size was found; false if requirement exceeds
 *   the largest available standard size.
 */
export function selectStandardBusway(requiredAmps) {
  const req = parseFloat(requiredAmps) || 0;
  const match = STANDARD_BUSWAY_RATINGS.find(r => r >= req);
  if (match !== undefined) {
    return { rating: match, adequate: true };
  }
  return { rating: STANDARD_BUSWAY_RATINGS[STANDARD_BUSWAY_RATINGS.length - 1], adequate: false };
}

// ---------------------------------------------------------------------------
// Master run function
// ---------------------------------------------------------------------------

/**
 * @typedef {Object} BusDuctInputs
 * @property {string}  [label]              Run identifier
 * @property {number}  systemVoltageV       System line-to-line voltage (V)
 * @property {1|3}     [phases=3]           Number of phases
 * @property {number}  [frequency=60]       System frequency (Hz) — informational
 * @property {string}  [material='Al']      Conductor material: 'Al' or 'Cu'
 * @property {number}  currentA             Design load current (A)
 * @property {number}  lengthFt             Busway run length (ft)
 * @property {'horizontal'|'vertical'|'edgeon'} [orientation='horizontal']
 * @property {number}  [ambientC=40]        Ambient temperature (°C)
 * @property {number}  [stackedRuns=1]      Number of adjacent parallel busway runs
 * @property {number}  faultCurrentKA       Available fault current (kA)
 * @property {number}  [conductorSpacingIn=6]  Phase conductor spacing (in)
 * @property {number}  [supportSpanFt=10]   Installed support span (ft)
 */

/**
 * Run the full bus duct sizing study for one busway run.
 *
 * @param {BusDuctInputs} inputs
 * @returns {{
 *   label: string,
 *   ampacity: object,
 *   selectedBusway: object,
 *   voltageDrop: object,
 *   faultStress: object,
 *   warnings: string[],
 *   errors: string[],
 *   valid: boolean
 * }}
 */
export function runBusDuctStudy(inputs) {
  const {
    label             = 'Bus Duct Run',
    systemVoltageV    = 480,
    phases            = 3,
    frequency         = 60,
    material          = 'Al',
    currentA,
    lengthFt,
    orientation       = 'horizontal',
    ambientC          = 40,
    stackedRuns       = 1,
    faultCurrentKA,
    conductorSpacingIn = 6,
    supportSpanFt      = 10,
    powerFactor,
    voltageDropLimitPct,
  } = inputs || {};

  const errors   = [];
  const warnings = [
    'PRELIMINARY SCREENING ONLY: impedance, orientation/stacking derating, and section-modulus values are generic. Manufacturer-certified ampacity, voltage-drop, short-circuit withstand, and support data govern final selection.',
  ];

  // Input validation
  const I  = parseFloat(currentA)      || 0;
  const L  = parseFloat(lengthFt)      || 0;
  const Vc = parseFloat(systemVoltageV)|| 480;
  const Ik = parseFloat(faultCurrentKA)|| 0;

  if (I  <= 0) errors.push('Load current must be greater than zero.');
  if (L  <= 0) errors.push('Run length must be greater than zero.');
  if (Vc <= 0) errors.push('System voltage must be greater than zero.');
  // Blank means unknown: the load and the voltage drop are still answered, and the span is left unchecked.
  const faultUnknown = faultCurrentKA === undefined || faultCurrentKA === null || faultCurrentKA === '' || Number.isNaN(faultCurrentKA);
  if (Ik <= 0 && !faultUnknown) errors.push('Fault current must be greater than zero.');

  if (errors.length > 0) {
    return { label, valid: false, errors, warnings, ampacity: null, selectedBusway: null, voltageDrop: null, faultStress: null };
  }

  const mat = (String(material || 'Al').toUpperCase() === 'CU') ? 'Cu' : 'Al';

  // 1. Select the smallest standard busway that meets load current
  const prelimSelected = selectStandardBusway(I);
  const rating         = prelimSelected.rating;
  const libEntry       = BUSWAY_LIBRARY[rating] || BUSWAY_LIBRARY[800];
  const baseAmpacity   = rating;  // nominal rating = base ampacity

  // 2. Apply derating
  const derating = necAmpacityDerating(baseAmpacity, { orientation, ambientC, stackedRuns: parseFloat(stackedRuns) || 1 });

  // Re-select if derating reduces below load
  let finalRating = rating;
  if (derating.deratedAmpacity < I) {
    const upsized = selectStandardBusway(I / derating.combinedFactor);
    finalRating = upsized.rating;
    warnings.push(
      `Initial ${rating} A selection derated to ${round2(derating.deratedAmpacity)} A — upsized to ${finalRating} A.`
    );
  }

  const finalLibEntry  = BUSWAY_LIBRARY[finalRating] || libEntry;
  const finalBase      = finalRating;
  const finalDerating  = necAmpacityDerating(finalBase, { orientation, ambientC, stackedRuns: parseFloat(stackedRuns) || 1 });
  const finalDerated   = finalDerating.deratedAmpacity;
  const utilization    = round2((I / finalDerated) * 100);

  // A catalog rating alone does not establish adequacy.  The final installed
  // ampacity must still meet the load after every requested derating factor.
  const catalogAdequate = prelimSelected.adequate && finalRating <= STANDARD_BUSWAY_RATINGS[STANDARD_BUSWAY_RATINGS.length - 1];
  const deratingAdequate = finalDerated >= I;
  const adequate = catalogAdequate && deratingAdequate;
  const adequacyStatus = adequate
    ? 'adequate'
    : !catalogAdequate
    ? 'catalog-exceeded'
    : 'derated-insufficient';

  if (!catalogAdequate) {
    warnings.push(
      `Required busway load (${I} A) exceeds the available catalog after derating; no adequate standard busway is available.`
    );
  } else if (!deratingAdequate) {
    warnings.push(
      `Final derated ampacity (${finalDerated} A) is below the ${I} A load; the selected busway is inadequate under the applied derating.`
    );
  }

  if (utilization > 100) {
    warnings.push(`Busway utilization ${utilization}% exceeds 100%. Specify a larger rating.`);
  } else if (utilization > 80) {
    warnings.push(`Busway utilization ${utilization}% is above 80%. Consider upsizing for future load growth.`);
  }

  const ampacityResult = {
    requestedCurrentA:   I,
    baseAmpacity:        finalBase,
    deratedAmpacity:     finalDerated,
    utilizationPct:      utilization,
    orientationFactor:   finalDerating.orientationFactor,
    ambientFactor:       finalDerating.ambientFactor,
    stackingFactor:      finalDerating.stackingFactor,
    combinedFactor:      finalDerating.combinedFactor,
  };

  const selectedBuswayResult = {
    rating: finalRating,
    adequate,
    catalogAdequate,
    deratingAdequate,
    adequacyStatus,
    material: mat,
    rMohmPerFt: finalLibEntry[mat]?.r ?? finalLibEntry.Al.r,
    xMohmPerFt: finalLibEntry[mat]?.x ?? finalLibEntry.Al.x,
    weightLbPerFt: finalLibEntry.weightLbPerFt[mat] ?? finalLibEntry.weightLbPerFt.Al,
  };

  // 3. Voltage drop
  const enteredPf = positiveOrNull(powerFactor);
  const pf = enteredPf === null ? 0.85 : Math.min(1, enteredPf);
  const vdResult = voltageDropBusDuct({
    currentA: I,
    rMohmPerFt: selectedBuswayResult.rMohmPerFt,
    xMohmPerFt: selectedBuswayResult.xMohmPerFt,
    lengthFt: L,
    pf,
    limitPct: positiveOrNull(voltageDropLimitPct) ?? undefined,
    phases: parseInt(phases) === 1 ? 1 : 3,
    systemVoltageV: Vc,
  });

  if (!vdResult.passNec) {
    warnings.push(
      `Voltage drop ${vdResult.vdPercent}% exceeds ${vdResult.necThresholdPct === 3 ? 'the NEC 215.2(A)(4) recommendation' : 'the project limit'} of ${vdResult.necThresholdPct}%. ` +
      `Consider a shorter run, higher-rated busway, or intermediate sub-feed.`
    );
  }

  // 4. Fault stress. Spacing and span come from the chosen product and drawings, so a blank one is not filled in.
  const spacing       = positiveOrNull(conductorSpacingIn);
  const forcePerFt    = spacing === null || faultUnknown ? null : busStressForcePerFt(Ik, spacing, undefined, parseInt(phases) === 1 ? 1 : 3);
  const Sy            = ALLOWABLE_STRESS_PSI[mat];
  const ZEntry        = TYPICAL_SECTION_MODULUS[finalRating] || TYPICAL_SECTION_MODULUS[800];
  const Z             = ZEntry[mat];
  const maxSpan       = forcePerFt === null ? null : maxSupportSpan(forcePerFt, Sy, Z);
  const actualSpan    = positiveOrNull(supportSpanFt);
  const spanMissing   = [faultUnknown ? 'the available fault current' : '', spacing === null ? 'the conductor spacing' : '', actualSpan === null ? 'the installed support span' : ''].filter(Boolean).join(' and ');
  const spanPass      = spanMissing ? null : actualSpan <= maxSpan;

  if (spanMissing) {
    warnings.push(`The support span was not checked. Enter ${spanMissing}.`);
  } else if (!spanPass) {
    warnings.push(
      `Support span ${actualSpan} ft exceeds IEEE 605 maximum ${round2(maxSpan)} ft for ` +
      `${finalRating} A ${mat} busway at ${Ik} kA fault. Reduce span or increase section modulus.`
    );
  }

  const faultStressResult = {
    faultCurrentKA:       faultUnknown ? null : Ik,
    conductorSpacingIn:   spacing,
    forcePerFt,
    allowableStressPsi:   Sy,
    sectionModulusIn3:    Z,
    maxSupportSpanFt:     maxSpan === null ? null : round2(maxSpan === Infinity ? 9999 : maxSpan),
    installedSpanFt:      actualSpan,
    spanPass,
    spanUnchecked:        spanMissing ? `Enter ${spanMissing}.` : '',
  };

  return {
    label,
    valid: true,
    powerFactor: pf,
    calculationStatus: 'screening-only',
    standardCompliance: null,
    requiredInputs: [
      'Selected manufacturer busway impedance and ambient/orientation derating data.',
      'Manufacturer short-circuit withstand rating and certified support-spacing limits.',
    ],
    errors,
    warnings,
    ampacity:      ampacityResult,
    selectedBusway: selectedBuswayResult,
    voltageDrop:   vdResult,
    faultStress:   faultStressResult,
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function positiveOrNull(value) {
  const n = parseFloat(value);
  return n > 0 ? n : null;
}

function round2(n) { return Math.round(n * 100) / 100; }
function round4(n) { return Math.round(n * 10000) / 10000; }
function round7(n) { return Math.round(n * 1e7) / 1e7; }
