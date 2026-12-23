/**
 * IEC 60287-1-1:2023 Cable Current Rating (Ampacity) — Thermal Circuit Model
 *
 * Implements the steady-state current rating method for power cables per
 * IEC 60287-1-1:2023 (Calculation of the current rating — current rating equations
 * for 100% load factor and calculation of losses).
 *
 * Supported installation methods:
 *   - Direct burial (single-circuit and multi-circuit flat/trefoil grouping)
 *   - In conduit/duct (buried or in air)
 *   - Cable tray / ladder (in air)
 *   - Free air (single cable or touching trefoil/flat)
 *
 * Exported API:
 *   calcAmpacity(params)      → full result object
 *   thermalResistances(params) → T1/T2/T3/T4 breakdown
 *   groupDerating(n, arrangement) → grouping correction factor
 *   conductorAcResistance(params) → R_ac at operating temperature
 *
 * Key assumptions / simplifications:
 *   - Single-phase and three-phase cables; not DC.
 *   - Skin and proximity effects modelled via ys/yp (IEC §2.1.2 and §2.1.4,
 *     Table 2 ks/kp) with the conductor diameter and core/cable spacing.
 *   - No armour loss (λ2 = 0) for unarmoured cables; basic steel-wire armour λ2
 *     is included when armoured=true.
 *   - No screen or sheath loss (λ1 = 0) and a fixed low filler resistance T2. Above 1 kV both
 *     rate the cable too high, and the result says so.
 *   - Dielectric losses W_d included for HV cables (> 36 kV) only.
 *   - External thermal resistance T4 uses Kennelly's formula for direct burial.
 *   - Buried groups use the IEC 60287-2-1 image method on the cable positions.
 *     Cables sharing one conduit send all their heat through its one air gap,
 *     wall and soil path. Groups in air (tray, free air) use a screening factor
 *     table whose source is not substantiated.
 *
 * References:
 *   IEC 60287-1-1:2023 — Calculation of the current rating
 *   IEC 60287-2-1:2023 — Thermal resistivity of soil, T4 calculation
 *   IEC 60287-3-1:2017 — Operating conditions for cables
 */

import { R20_AL, R20_CU } from './iec60228.mjs';
import { MAX_SPACED_CABLES, airFormation, airGroupFactor, airT4, threeCoreAirNote } from './cablesInAir.mjs';
import {
  buriedGroupSources,
  bundleEnvelopeRatio,
  bundleEquivalentRatio,
  mutualHeatingT4,
} from './buriedCableThermal.mjs';

// Conductor DC resistance at 20 °C (mΩ/m), IEC 60228 class 2 stranded.
export { R20_CU, R20_AL };

/** Temperature coefficient of resistance (per °C) for conductors at 20 °C. */
const ALPHA_20 = { Cu: 3.93e-3, Al: 4.03e-3 };

/** Maximum conductor operating temperature (°C) by insulation type. */
export const MAX_TEMP_C = {
  XLPE: 90,
  EPR: 90,
  PVC: 70,
  LSZH: 70,
  'XLPE-HT': 105,
  'Paper-MV': 80,
  'Paper-HV': 65,
};

/** Insulation thermal resistivity (K·m/W), for rated voltages up to 3 kV where the voltage matters. */
const INSULATION_RESISTIVITY = {
  XLPE: 3.5,
  EPR: 3.5,
  PVC: 5.0,
  LSZH: 5.0,
  'XLPE-HT': 3.5,
  'Paper-MV': 6.0,
  'Paper-HV': 6.0,
};

/**
 * EPR and PVC for rated voltages above 3 kV (K·m/W): the insulation is a different compound there.
 * IEC 60287-2-1 Table 1, as listed at https://www.cableizer.com/documentation/rho_i/ and
 * https://www.buyawg.com/wp-content/uploads/thermal-resistivities-of-materials.pdf
 */
const INSULATION_RESISTIVITY_ABOVE_3_KV = { EPR: 5.0, PVC: 6.0 };

/**
 * Rated voltage between phases (kV): the higher of the voltage class ('12/20kV' is 20) and √3 times the
 * phase-to-earth voltage. 0 when neither is known, which is taken as low voltage.
 */
function ratedVoltageKv(voltageClass, U0_kV) {
  const named = Number.parseFloat(String(voltageClass ?? '').split('/')[1]) || 0;
  // 1.8 kV to earth is the 3 kV class, not 3.12 kV.
  const fromEarth = finitePositive(U0_kV) ? Math.round(U0_kV * Math.sqrt(3) * 10) / 10 : 0;
  return Math.max(named, fromEarth);
}

/**
 * Log-log interpolation of tabulated R20 for non-preferred cross-sections
 * (e.g. AWG/kcmil sizes expressed in mm²). Returns null outside the table.
 */
function interpolateR20(table, sizeMm2) {
  const sizes = Object.keys(table).map(Number).sort((a, b) => a - b);
  const hi = sizes.findIndex(s => s > sizeMm2);
  if (hi <= 0) return null;
  const [a, b] = [sizes[hi - 1], sizes[hi]];
  const t = Math.log(sizeMm2 / a) / Math.log(b / a);
  return Math.exp(Math.log(table[a]) + t * (Math.log(table[b]) - Math.log(table[a])));
}

// ---------------------------------------------------------------------------
// conductorAcResistance
// ---------------------------------------------------------------------------

/**
 * AC conductor resistance at the operating temperature per IEC 60287-1-1 §2.1.
 *
 * R_ac = R_dc_θ × (1 + y_s + y_p)
 *
 * Skin effect coefficient y_s and proximity effect coefficient y_p use the
 * formulae of §2.1.2 and §2.1.4 with the ks / kp values of Table 2.
 * y_p = F(x_p)·(dc/s)²·[0.312·(dc/s)² + 1.18/(F(x_p) + 0.27)] for three-core
 * cables and three single-core cables, F(x_p)·(dc/s)²·2.9 for two-core,
 * where F(x) = x⁴/(192 + 0.8·x⁴).
 *
 * @param {object} p
 * @param {number} p.sizeMm2        Conductor cross-section (mm²)
 * @param {'Cu'|'Al'} p.material    Conductor material
 * @param {number} p.operatingTempC Operating conductor temperature (°C); defaults to max for insulation
 * @param {number} [p.frequencyHz=50] System frequency (Hz)
 * @param {'round'|'sector'} [p.shape='round'] Conductor shape
 * @param {boolean} [p.interpolateResistance=false] Interpolate R20 for non-IEC cross-sections (e.g. AWG sizes)
 * @param {string} [p.insulation='XLPE'] Insulation type; Paper-* is treated as dried and impregnated
 * @param {number} [p.nCores=3]          2 uses the two-core proximity formula; otherwise three-phase
 * @param {number} [p.conductorDiameterMm] Conductor diameter dc (mm); defaults to 2·√(A/π)
 * @param {number} [p.spacingMm]         Axial spacing s between conductors (mm); defaults to touching cores
 * @param {number} [p.insulThickMm]      Insulation thickness used for the default spacing (mm)
 * @returns {{ R_ac: number, R_dc20: number, R_dcTheta: number, ys: number, yp: number }}
 *   All resistances in Ω/m.
 */
export function conductorAcResistance({
  sizeMm2,
  material = 'Cu',
  operatingTempC = 90,
  frequencyHz = 50,
  shape = 'round',
  interpolateResistance = false,
  insulation = 'XLPE',
  nCores = 3,
  conductorDiameterMm,
  spacingMm,
  insulThickMm,
}) {
  const mat = String(material);
  if (mat !== 'Al' && mat !== 'Cu') throw new Error(`Unsupported conductor material: ${material}. Use Cu or Al.`);
  if (!finitePositive(sizeMm2)) throw new Error('Conductor cross-section must be a finite positive number.');
  if (!finiteNumber(operatingTempC)) throw new Error('Operating conductor temperature must be finite.');
  if (!finitePositive(frequencyHz)) throw new Error('System frequency must be a finite positive number.');
  if (shape !== 'round' && shape !== 'sector') throw new Error(`Unsupported conductor shape: ${shape}. Use round or sector.`);
  const R20_table = mat === 'Al' ? R20_AL : R20_CU;
  // Interpolation accepts sizes between preferred cross-sections (e.g. AWG/kcmil
  // converted to mm²); without it the size must be a tabulated cross-section.
  if (!interpolateResistance && R20_table[sizeMm2] === undefined && !Number.isInteger(Number(sizeMm2))) {
    throw new Error('Conductor cross-section must be a supported whole-number size in mm².');
  }
  const R20 = R20_table[sizeMm2] ?? (interpolateResistance ? interpolateR20(R20_table, sizeMm2) : null);
  if (R20 == null) {
    throw new Error(`No R20 data for ${sizeMm2} mm² ${material}. Supported sizes: ${Object.keys(R20_table).join(', ')} mm²`);
  }

  const alpha = ALPHA_20[material];
  const R20_SI = R20 * 1e-3; // convert mΩ/m → Ω/m
  const R_dcTheta = R20_SI * (1 + alpha * (operatingTempC - 20));

  // Experimental ks / kp (IEC 60287-1-1 Table 2). Copper round stranded and
  // sector-shaped conductors use kp = 0.8 only when dried and impregnated
  // (fluid/paper insulation); with extruded insulation kp = 1. Aluminium round
  // stranded uses kp = 0.8 for all insulation systems.
  const impregnated = /^paper/i.test(String(insulation || ''));
  let ks;
  let kp;
  if (mat === 'Cu') {
    ks = 1.0;
    kp = impregnated ? 0.8 : 1.0;
  } else if (shape === 'round') {
    ks = 1.0;
    kp = 0.8;
  } else {
    // Aluminium sector-shaped conductors are not listed in Table 2; these
    // legacy values are kept unverified.
    ks = 0.435;
    kp = 0.37;
  }

  // Skin effect (IEC §2.1.2)
  const xs2 = (8 * Math.PI * frequencyHz * ks * 1e-7) / R_dcTheta;
  const xs = Math.sqrt(xs2);
  let ys;
  if (xs <= 2.8) ys = besselApproxF(xs2);
  else if (xs <= 3.8) ys = -0.136 - 0.0177 * xs + 0.0563 * xs ** 2;
  else ys = 0.354 * xs - 0.733;

  // Proximity effect (IEC §2.1.4) with the conductor diameter dc and the
  // axial spacing s between conductors. When s is not given, the cores are
  // taken as touching inside a multi-core cable: s = dc + 2·insulation.
  const xp2 = (8 * Math.PI * frequencyHz * kp * 1e-7) / R_dcTheta;
  const Fp = besselApproxF(xp2);
  const dc = finitePositive(conductorDiameterMm) ? conductorDiameterMm : 2 * Math.sqrt(sizeMm2 / Math.PI);
  const insulation_mm = finitePositive(insulThickMm) ? insulThickMm : defaultInsulThickMm(sizeMm2);
  const s = finitePositive(spacingMm) ? spacingMm : dc + 2 * insulation_mm;
  if (!(s >= dc)) throw new Error('Conductor spacing must not be less than the conductor diameter.');
  const ratio2 = (dc / s) ** 2;
  const yp = nCores === 2
    // §2.1.4.1 two-core cable / two single-core cables
    ? Fp * ratio2 * 2.9
    // §2.1.4.2 three-core cable / three single-core cables
    : Fp * ratio2 * (0.312 * ratio2 + 1.18 / (Fp + 0.27));

  const R_ac = R_dcTheta * (1 + ys + yp);

  return {
    R_ac,
    R_dc20: R20_SI,
    R_dcTheta,
    ys: Math.round(ys * 1e6) / 1e6,
    yp: Math.round(yp * 1e6) / 1e6,
  };
}

// ---------------------------------------------------------------------------
// Dielectric losses (IEC §2.3) — for HV cables only
// ---------------------------------------------------------------------------

/**
 * Dielectric loss per unit length W_d (W/m) per IEC 60287-1-1 §2.3.
 *
 * W_d = ω × C × U_0² × tan_δ
 *
 * Only meaningful for cables with rated voltage U_0 > ~18 kV (36 kV system).
 * For LV/MV cables W_d is negligible and returns 0.
 *
 * @param {object} p
 * @param {number} p.U0_kV        Phase-to-ground voltage (kV)
 * @param {number} p.sizeMm2      Conductor cross-section (mm²) — used to estimate capacitance
 * @param {number} p.insulThickMm Insulation wall thickness (mm)
 * @param {number} [p.tanDelta=0.001] Dielectric loss tangent (XLPE ≈ 0.001, Paper ≈ 0.005)
 * @param {number} [p.epsilonR=2.5] Relative permittivity (XLPE ≈ 2.5, EPR ≈ 3.0)
 * @param {number} [p.frequencyHz=50]
 * @returns {number} W_d in W/m
 */
export function dielectricLoss({
  U0_kV,
  sizeMm2,
  insulThickMm,
  tanDelta = 0.001,
  epsilonR = 2.5,
  frequencyHz = 50,
}) {
  if (!finiteNumber(U0_kV) || U0_kV < 0) throw new Error('U0_kV must be a finite non-negative number.');
  if (!finitePositive(sizeMm2)) throw new Error('Conductor cross-section must be a finite positive number.');
  if (!finitePositive(insulThickMm)) throw new Error('Insulation thickness must be a finite positive number.');
  if (!finiteNumber(tanDelta) || tanDelta < 0) throw new Error('Dielectric loss tangent must be finite and non-negative.');
  if (!finitePositive(epsilonR)) throw new Error('Relative permittivity must be a finite positive number.');
  if (!finitePositive(frequencyHz)) throw new Error('System frequency must be a finite positive number.');
  if (U0_kV <= 18) return 0; // negligible for LV/MV cables
  const EPSILON_0 = 8.854e-12; // F/m
  // Approximate conductor outer diameter from cross-section
  const d_c_mm = 2 * Math.sqrt(sizeMm2 / Math.PI); // mm
  const D_i_mm = d_c_mm + 2 * insulThickMm; // insulation outer diameter (mm)
  // Capacitance per unit length: C = 2π·ε₀·εr / ln(D_i/d_c) (F/m)
  const C = (2 * Math.PI * EPSILON_0 * epsilonR) / Math.log(D_i_mm / d_c_mm);
  const omega = 2 * Math.PI * frequencyHz;
  const U0_V = U0_kV * 1000;
  const loss = omega * C * U0_V ** 2 * tanDelta;
  if (!Number.isFinite(loss)) throw new Error('Dielectric-loss calculation produced a non-finite result; check voltage and insulation inputs.');
  return loss;
}

// ---------------------------------------------------------------------------
// thermalResistances
// ---------------------------------------------------------------------------

/**
 * Calculate the four thermal resistance components T1–T4 per IEC 60287-1-1 §2.4.
 *
 * T1 — conductor insulation thermal resistance (K·m/W)
 * T2 — bedding/filler between insulation and sheath (set to 0 for single-core)
 * T3 — jacket/outer sheath (set to 0 if no oversheath specified)
 * T4 — external thermal resistance (soil, conduit wall, air)
 *
 * @param {object} p
 * @param {number} p.sizeMm2         Conductor cross-section (mm²)
 * @param {string} p.insulation      Insulation type key (e.g. 'XLPE')
 * @param {number} p.insulThickMm    Insulation wall thickness (mm)
 * @param {number} [p.outerSheathMm=3] Outer sheath thickness (mm); 0 if none
 * @param {'direct-burial'|'conduit'|'tray'|'air'} p.installMethod
 * @param {number} [p.burialDepthMm=800]  Burial depth to cable centre-line (mm)
 * @param {number} [p.soilResistivity=1.0] Soil thermal resistivity ρ (K·m/W)
 * @param {number} [p.conduitOD_mm=0]  Outer diameter of conduit (mm), used for conduit T4
 * @param {number} [p.nCores=3]       Number of current-carrying cores (1, 2, or 3)
 * @param {boolean} [p.armoured=false] Whether cable has metallic armour
 * @param {string} [p.voltageClass]   Rated voltage U0/U such as '12/20kV'; sets the resistivity of EPR and PVC
 * @param {number} [p.U0_kV=0]        Phase-to-earth voltage (kV), used the same way
 * @param {number} [p.temperatureRiseK] Conductor over air (K), for cables in air; from 30 °C air when left out
 * @param {import('./cablesInAir.mjs').AirFormation} [p.formation='single'] How single-core cables lie, in air
 * @returns {{ T1: number, T2: number, T3: number, T4: number, lambdaSheath: number }}
 */
export function thermalResistances({
  sizeMm2,
  insulation = 'XLPE',
  insulThickMm,
  outerSheathMm = 3,
  installMethod = 'direct-burial',
  burialDepthMm = 800,
  soilResistivity = 1.0,
  conduitOD_mm = 0,
  nCores = 3,
  armoured = false,
  voltageClass = '',
  U0_kV = 0,
  temperatureRiseK,
  formation = 'single',
}) {
  if (!finitePositive(sizeMm2)) throw new Error('Conductor cross-section must be a finite positive number.');
  if (!finitePositive(insulThickMm)) throw new Error('Insulation thickness must be a finite positive number.');
  if (!finiteNumber(outerSheathMm) || outerSheathMm < 0) throw new Error('Outer sheath thickness must be finite and non-negative.');
  if (!finitePositive(burialDepthMm)) throw new Error('Burial depth must be a finite positive number.');
  if (!finitePositive(soilResistivity)) throw new Error('Soil thermal resistivity must be a finite positive number.');
  if (!finiteNumber(conduitOD_mm) || conduitOD_mm < 0) throw new Error('Conduit outer diameter must be finite and non-negative.');
  if (typeof nCores !== 'number' || !Number.isInteger(nCores) || nCores < 1 || nCores > 3) {
    throw new Error('Number of current-carrying cores must be an integer from 1 to 3.');
  }
  if (!Object.prototype.hasOwnProperty.call(INSULATION_RESISTIVITY, insulation)) {
    throw new Error(`Unknown insulation type: ${insulation}. Use: ${Object.keys(INSULATION_RESISTIVITY).join(', ')}`);
  }
  const supportedMethods = ['direct-burial', 'conduit', 'tray', 'air'];
  if (!supportedMethods.includes(installMethod)) throw new Error(`Unsupported installation method: ${installMethod}.`);
  const rho_i = (ratedVoltageKv(voltageClass, U0_kV) > 3.1 ? INSULATION_RESISTIVITY_ABOVE_3_KV[insulation] : undefined)
    ?? INSULATION_RESISTIVITY[insulation]; // K·m/W

  // Conductor outer diameter (mm) — circle of equivalent cross-section
  const d_c = 2 * Math.sqrt(sizeMm2 / Math.PI);

  // T1 — Insulation thermal resistance (IEC §2.4.1, cylindrical wall formula)
  // For single-core: T1 = (ρ_i / 2π) × ln(1 + 2t/d_c)
  // For multi-core (3-core belted): T1 = (ρ_i / 2π) × ln(1 + 2t/d_c) [same per core]
  const T1 = (rho_i / (2 * Math.PI)) * Math.log(1 + (2 * insulThickMm) / d_c);

  // T2 — Filler/bedding between insulation screen and metallic sheath (for multi-core)
  // Simplified: for screened single-core cables T2 ≈ 0 (the screen is directly on insulation).
  // For multicore cables a small filler gap exists. 0.02 K·m/W suits low voltage cable, whose ratings match
  // the published tables with it. For separately screened cores the standard has T2 = ρ/(6π)·G
  // (https://eprints.soton.ac.uk/415374/1/SCETM_DChatz_JAPilg_Final.pdf), with G from the filler's shape and ρ
  // of 6 to 13 K·m/W from its material. The page asks for neither, so it warns instead (lossWarnings).
  const T2 = nCores > 1 ? 0.02 : 0.0;

  // T3 — Outer jacket thermal resistance (cylindrical wall)
  // D_s = overall diameter to outside of sheath (mm)
  const D_insCoreGroup_mm = d_c + 2 * insulThickMm; // single-core insulated OD
  // For three-core cable the cabled OD is approximately: D_cable ≈ 2.16 × D_insCoreGroup for trefoil
  const D_cable_mm = nCores === 3
    ? 2.16 * D_insCoreGroup_mm
    : nCores === 2
    ? 1.65 * D_insCoreGroup_mm
    : D_insCoreGroup_mm;

  const rho_j = 6.0; // Outer jacket PVC/LSZH thermal resistivity (K·m/W) — conservative
  const T3 = outerSheathMm > 0
    ? (rho_j / (2 * Math.PI)) * Math.log(1 + (2 * outerSheathMm) / D_cable_mm)
    : 0.0;

  // Overall cable outer diameter
  const D_e_mm = D_cable_mm + 2 * outerSheathMm + (armoured ? 6 : 0);
  const D_e = D_e_mm / 1000; // convert to m for T4 formulae
  if (!finitePositive(D_e_mm) || !finitePositive(D_cable_mm)) throw new Error('Cable geometry is not finite and positive; check conductor and insulation dimensions.');

  // T4 — External thermal resistance
  let T4;
  let conduitParts = null;
  if (installMethod === 'direct-burial') {
    // Kennelly's formula (IEC 60287-2-1 §2.2.1):
    // T4 = (ρ_s / 2π) × ln(2L/D_e + sqrt((2L/D_e)² − 1))
    // where L = burial depth to cable centre-line (m)
    const L = burialDepthMm / 1000;
    const ratio = 2 * L / D_e;
    if (!Number.isFinite(ratio) || ratio <= 1) throw new Error('Burial depth is too small for the calculated cable diameter; check cable geometry.');
    T4 = soilT4(soilResistivity, ratio);
  } else if (installMethod === 'conduit') {
    // Two-part resistance: soil external + conduit air gap
    // Soil part: same Kennelly formula using conduit OD
    const D_cond = conduitOD_mm > 0 ? conduitOD_mm / 1000 : Math.max(D_e * 2, 0.05);
    if (conduitOD_mm > 0 && conduitOD_mm <= D_e_mm) throw new Error('Conduit outer diameter must exceed the cable outer diameter.');
    const L = burialDepthMm / 1000;
    const ratio = 2 * L / D_cond;
    if (!Number.isFinite(ratio) || ratio <= 1) throw new Error('Conduit burial depth is too small for the conduit geometry; check inputs.');
    const T4_soil = soilT4(soilResistivity, ratio);
    // Air gap between cable and duct, IEC 60287-2-1 §4.2.7.2:
    //   T4' = U / (1 + 0.1 (V + Y θm) D_e)      (D_e in mm)
    // with the constants for non-metallic (PVC/PE) ducts in earth
    // (U = 1.87, V = 0.312, Y = 0.0037) and θm the mean gap temperature.
    // This is about 0.7 K·m/W for a 35 mm cable, not the 0.1 K·m/W the model
    // previously assumed, which rated ducts above direct burial.
    const T4_air = ductGapT4(D_e_mm);
    // Duct wall: cylindrical resistance of PVC/PE (ρ = 6 K·m/W), wall ~ 4.5% of OD
    const RHO_DUCT = 6.0;
    const D_duct_od = D_cond * 1000;
    const T4_wall = (RHO_DUCT / (2 * Math.PI)) * Math.log(D_duct_od / (D_duct_od * DUCT_ID_RATIO));
    T4 = T4_soil + T4_air + T4_wall;
    conduitParts = { soil: T4_soil, gap: T4_air, wall: T4_wall, outerDiameterMm: D_duct_od };
  }

  // Sheath/screen loss factor λ1 (simplified — screen dissipation factor)
  // For a copper screen with no sheath circulating currents (solidly bonded single-point): λ1 ≈ 0
  // With the screens bonded at both ends it is not zero: 0.294 in CIGRE TB 880 Case 0.
  // The screen and its bonding are not inputs, so λ1 stays 0 and the result warns above 1 kV (lossWarnings).
  const lambdaSheath = 0.0;

  if (T4 === undefined) {
    // Free air, and a perforated tray or ladder, which IEC 60364-5-52 rates as free air (methods E and F).
    const share = 1 + lambdaSheath + (armoured ? ARMOUR_LOSS : 0);
    T4 = airT4({
      diameterMm: D_e_mm, formation, riseK: temperatureRiseK ?? MAX_TEMP_C[insulation] - 30,
      inside: T1 / nCores + (1 + lambdaSheath) * T2 + share * T3, share,
    });
  }

  if (![T1, T2, T3, T4, D_e_mm, d_c].every(Number.isFinite)) {
    throw new Error('Thermal geometry produced a non-finite result; check installation and cable dimensions.');
  }

  return {
    T1: round4(T1),
    T2: round4(T2),
    T3: round4(T3),
    T4: round4(T4),
    lambdaSheath,
    D_e_mm: Math.round(D_e_mm * 10) / 10,
    d_c_mm: Math.round(d_c * 10) / 10,
    ...(conduitParts ? { conduitParts } : {}),
  };
}

/** Armour loss factor λ2 for steel wire armour, simplified. */
const ARMOUR_LOSS = 0.06;

/** Duct inside diameter as a share of its outside diameter (wall about 4.5 % of OD). */
const DUCT_ID_RATIO = 1 - 0.09;

/** Kennelly soil term, IEC 60287-2-1 §2.2.1, with u = 2L / D. */
function soilT4(rho, u) {
  return (rho / (2 * Math.PI)) * Math.log(u + Math.sqrt(u ** 2 - 1));
}

/** Air gap in a non-metallic duct in earth for a cable or bundle diameter in mm. */
function ductGapT4(diameterMm) {
  const THETA_M = 60; // °C, mean temperature of the gap medium
  return 1.87 / (1 + 0.1 * (0.312 + 0.0037 * THETA_M) * diameterMm);
}

/**
 * External resistance of the hottest cable in a buried group (K·m/W), with the
 * heat of its neighbours included. All cables carry the same load.
 *
 * Cables in a conduit share it when they fit; the whole bundle's heat then
 * crosses one air gap, wall and soil path, so each term counts n times. When
 * they don't fit, each cable gets its own conduit in the chosen arrangement.
 */
function buriedGroupT4({ nCables, groupArrangement, burialDepthMm, soilResistivity, D_e_mm, conduitParts }) {
  if (conduitParts) {
    const innerDiameterMm = conduitParts.outerDiameterMm * DUCT_ID_RATIO;
    if (bundleEnvelopeRatio(nCables) * D_e_mm <= innerDiameterMm) {
      const gap = ductGapT4(bundleEquivalentRatio(nCables) * D_e_mm);
      return {
        T4: nCables * (conduitParts.soil + conduitParts.wall + gap),
        method: 'shared-conduit',
        note: `${nCables} cables are rated together in one conduit, so all their heat passes through one soil path.`,
      };
    }
  }

  const diameterMm = conduitParts ? conduitParts.outerDiameterMm : D_e_mm;
  const sources = buriedGroupSources({
    count: nCables, arrangement: groupArrangement, diameterMm, depthMm: burialDepthMm,
  });
  const ownPath = conduitParts ? conduitParts.gap + conduitParts.wall : 0;
  const T4 = Math.max(...sources.map((source, index) => (
    ownPath + soilT4(soilResistivity, 2 * source.y / diameterMm) + mutualHeatingT4(sources, index, soilResistivity)
  )));
  return {
    T4,
    method: 'image-method',
    note: conduitParts
      ? `${nCables} cables of ${D_e_mm} mm do not fit in one ${Math.round(diameterMm)} mm conduit, so each is rated in its own conduit, `
        + `with the conduits ${groupArrangement === 'flat' ? 'one conduit diameter apart' : 'touching'}.`
      : '',
  };
}

// ---------------------------------------------------------------------------
// groupDerating
// ---------------------------------------------------------------------------

/**
 * Group factor for cables in air (tray, free air), from the tables of IEC 60364-5-52: see cablesInAir.mjs.
 *
 * It does not depend on depth or soil, and overrates buried groups, so calcAmpacity() uses the image method
 * for those.
 *
 * @param {number} n              Number of cables in the group (≥ 1)
 * @param {'flat'|'trefoil'|'flat-touching'} [arrangement='flat']
 * @param {number} [nCores=3]
 * @returns {number} Derating factor f (0 < f ≤ 1.0)
 */
export function groupDerating(n, arrangement = 'flat', nCores = 3) {
  return airGroupFactor(n, arrangement, nCores);
}

// ---------------------------------------------------------------------------
// Ambient temperature correction
// ---------------------------------------------------------------------------

/**
 * Correction factor for ambient temperature other than the 20 °C reference.
 *
 * Per IEC 60287-1-1, the current rating formula inherently uses Δθ = θ_max − θ_ambient
 * so a change in ambient temperature is handled automatically within calcAmpacity.
 * This helper returns the ratio of ampacity at θ_ambient vs. the 20 °C standard ambient,
 * useful for de-rating pre-tabulated values.
 *
 * @param {string} insulation    Insulation type
 * @param {number} thetaAmbient  Ambient temperature (°C)
 * @param {number} [thetaRef=20] Reference ambient temperature (°C)
 * @returns {number} Correction factor c_θ
 */
export function ambientTempCorrection(insulation, thetaAmbient, thetaRef = 20) {
  const thetaMax = MAX_TEMP_C[insulation] ?? 90;
  if (!finiteNumber(thetaAmbient) || !finiteNumber(thetaRef)) throw new Error('Ambient and reference temperatures must be finite.');
  if (thetaRef >= thetaMax) throw new Error(`Reference ambient temperature ${thetaRef} °C must be below maximum conductor temperature ${thetaMax} °C.`);
  if (thetaAmbient >= thetaMax) throw new Error(
    `Ambient temperature ${thetaAmbient} °C exceeds maximum conductor temperature ${thetaMax} °C for ${insulation}`
  );
  const cTheta = Math.sqrt((thetaMax - thetaAmbient) / (thetaMax - thetaRef));
  if (!Number.isFinite(cTheta)) throw new Error('Ambient temperature correction produced a non-finite result.');
  return Math.round(cTheta * 10000) / 10000;
}

// ---------------------------------------------------------------------------
// calcAmpacity — main entry point
// ---------------------------------------------------------------------------

/**
 * Calculate the continuous current rating (ampacity) of a cable per IEC 60287-1-1:2023.
 *
 * The steady-state rating formula (IEC 60287-1-1 §3.1.1):
 *
 *   I = sqrt{ [Δθ − W_d·(0.5·T1 + n·(T2 + T3 + T4))] / [R_ac·(T1 + n·(1+λ1)·T2 + n·(1+λ1+λ2)·(T3+T4))] }
 *
 * where:
 *   Δθ     = maximum conductor temperature rise above ambient (K)
 *   W_d    = dielectric loss (W/m) — 0 for cables ≤ 36 kV
 *   T1–T4  = thermal resistances (K·m/W)
 *   R_ac   = AC conductor resistance at operating temperature (Ω/m)
 *   n      = number of conductors in the cable carrying load current
 *   λ1, λ2 = sheath and armour loss factors
 *
 * @param {object} p
 * @param {number} p.sizeMm2               Conductor cross-section (mm²)
 * @param {'Cu'|'Al'} [p.material='Cu']    Conductor material
 * @param {string} [p.insulation='XLPE']   Insulation type
 * @param {number} p.insulThickMm          Insulation wall thickness (mm)
 * @param {number} [p.outerSheathMm=3]     Outer sheath thickness (mm)
 * @param {number} [p.nCores=3]            Number of current-carrying cores
 * @param {boolean} [p.armoured=false]     Steel-wire armour present
 * @param {'direct-burial'|'conduit'|'tray'|'air'} [p.installMethod='direct-burial']
 * @param {number} [p.burialDepthMm=800]   Burial depth to cable centre (mm)
 * @param {number} [p.soilResistivity=1.0] Soil thermal resistivity (K·m/W)
 * @param {number} [p.conduitOD_mm=0]      Conduit outer diameter (mm)
 * @param {number} [p.ambientTempC=20]     Ambient temperature (°C)
 * @param {number} [p.frequencyHz=50]      System frequency (Hz)
 * @param {number} [p.U0_kV=0]            Phase-to-earth voltage (kV); for W_d calculation
 * @param {string} [p.voltageClass]       Rated voltage U0/U such as '12/20kV'; low voltage when neither it nor U0_kV says otherwise
 * @param {number} [p.nCables=1]           Number of cables in group. Buried groups are rated
 *   from the cable positions; cables in a conduit share it when they fit
 * @param {'flat'|'trefoil'|'flat-touching'} [p.groupArrangement='flat'] Grouping arrangement
 * @param {boolean} [p.interpolateResistance=false] Allow non-IEC cross-sections (AWG sizes) by interpolating R20
 * @param {number} [p.externalT4Extra=0]   Additional external thermal resistance (K·m/W) added to T4,
 *   e.g. mutual heating from neighbouring cables computed by a geometry-aware caller. When supplied,
 *   the caller should normally leave nCables = 1 to avoid double-counting grouping effects.
 * @returns {AmpacityResult}
 */
export function calcAmpacity({
  sizeMm2,
  material = 'Cu',
  insulation = 'XLPE',
  insulThickMm,
  outerSheathMm = 3,
  nCores = 3,
  armoured = false,
  installMethod = 'direct-burial',
  burialDepthMm = 800,
  soilResistivity = 1.0,
  conduitOD_mm = 0,
  ambientTempC = 20,
  frequencyHz = 50,
  U0_kV = 0,
  nCables = 1,
  groupArrangement = 'flat',
  externalT4Extra = 0,
  interpolateResistance = false,
  voltageClass = '',
}) {
  // --- Validate ---
  if (!finitePositive(sizeMm2)) throw new Error('sizeMm2 must be a finite positive number.');
  if (!finitePositive(insulThickMm)) throw new Error('insulThickMm must be a finite positive number.');
  if (!finiteNumber(outerSheathMm) || outerSheathMm < 0) throw new Error('outerSheathMm must be finite and non-negative.');
  if (!finiteNumber(ambientTempC)) throw new Error('ambientTempC must be finite.');
  if (!finitePositive(frequencyHz)) throw new Error('frequencyHz must be a finite positive number.');
  if (!finiteNumber(U0_kV) || U0_kV < 0) throw new Error('U0_kV must be finite and non-negative.');
  if (!finitePositive(burialDepthMm)) throw new Error('burialDepthMm must be a finite positive number.');
  if (!finitePositive(soilResistivity)) throw new Error('soilResistivity must be a finite positive number.');
  if (!finiteNumber(conduitOD_mm) || conduitOD_mm < 0) throw new Error('conduitOD_mm must be finite and non-negative.');
  if (typeof nCores !== 'number' || !Number.isInteger(nCores) || nCores < 1 || nCores > 3) throw new Error('nCores must be an integer from 1 to 3.');
  if (typeof nCables !== 'number' || !Number.isInteger(nCables) || nCables < 1) throw new Error('nCables must be a positive integer.');
  if (!['flat', 'trefoil', 'flat-touching'].includes(groupArrangement)) throw new Error(`Unsupported group arrangement: ${groupArrangement}.`);
  if (!['Cu', 'Al'].includes(String(material))) throw new Error(`Unsupported conductor material: ${material}. Use Cu or Al.`);

  const thetaMax = MAX_TEMP_C[insulation];
  if (!thetaMax) throw new Error(`Unknown insulation type: ${insulation}. Use: ${Object.keys(MAX_TEMP_C).join(', ')}`);
  if (ambientTempC >= thetaMax) throw new Error(
    `Ambient temperature ${ambientTempC} °C ≥ max conductor temperature ${thetaMax} °C for ${insulation}`
  );

  const deltaTheta = thetaMax - ambientTempC; // temperature rise budget (K)

  // --- Thermal resistances (and cable geometry) ---
  const resistances = (/** @type {import('./cablesInAir.mjs').AirFormation} */ formation) => thermalResistances({
    sizeMm2, insulation, insulThickMm, outerSheathMm,
    installMethod, burialDepthMm, soilResistivity, conduitOD_mm, nCores, armoured, voltageClass, U0_kV,
    temperatureRiseK: deltaTheta, formation,
  });
  const {
    T1, T2, T3, T4: T4_self, lambdaSheath, D_e_mm, d_c_mm, conduitParts,
  } = resistances('single');

  // --- AC resistance at operating temperature ---
  // Proximity-effect spacing s: cores touching inside a multi-core cable
  // (s = dc + 2t); for single-core cables, touching cables (s = De) in trefoil
  // or touching flat formation, and one cable diameter apart (s = 2·De) in
  // spaced flat formation.
  const conductorDiameterMm = 2 * Math.sqrt(sizeMm2 / Math.PI);
  let spacingMm = conductorDiameterMm + 2 * insulThickMm;
  if (nCores === 1) spacingMm = groupArrangement === 'flat' ? 2 * D_e_mm : D_e_mm;
  const { R_ac, R_dc20, R_dcTheta, ys, yp } = conductorAcResistance({
    sizeMm2, material, operatingTempC: thetaMax, frequencyHz, interpolateResistance,
    insulation, nCores, conductorDiameterMm, spacingMm,
  });

  // --- Dielectric losses ---
  const W_d = dielectricLoss({ U0_kV, sizeMm2, insulThickMm, frequencyHz });
  const T4_extra = Math.max(0, Number(externalT4Extra) || 0);
  const T4_single = T4_self + T4_extra;
  const buriedGroup = nCables > 1 && (installMethod === 'direct-burial' || installMethod === 'conduit')
    ? buriedGroupT4({ nCables, groupArrangement, burialDepthMm, soilResistivity, D_e_mm, conduitParts })
    : null;
  const inAir = installMethod === 'tray' || installMethod === 'air';
  const formation = airFormation(nCores, nCables, groupArrangement);
  const T4 = buriedGroup ? round4(buriedGroup.T4) + T4_extra
    : inAir && formation !== 'single' ? resistances(formation).T4 + T4_extra : T4_single;

  const lambda1 = lambdaSheath;
  // Armour loss factor λ2 — conservative simplified model for steel-wire armour
  const lambda2 = armoured ? ARMOUR_LOSS : 0.0;

  const n = nCores; // number of load-carrying conductors

  // --- IEC 60287-1-1 §3.1.1 current rating ---
  const rate = external => {
    const numerator = deltaTheta - W_d * (0.5 * T1 + n * (T2 + T3 + external));
    const denominator = R_ac * (T1 + n * (1 + lambda1) * T2 + n * (1 + lambda1 + lambda2) * (T3 + external));
    if (!(denominator > 0)) throw new Error('Thermal circuit denominator ≤ 0 — check insulation thickness and installation inputs');
    if (!(numerator > 0)) throw new Error('Dielectric losses exceed the temperature budget — cable voltage rating or insulation input is likely incorrect');
    return Math.sqrt(numerator / denominator);
  };

  const I_base = rate(T4_single); // A (ungrouped)

  // --- Grouping ---
  // Buried: rate the hottest cable with its neighbours' heat in T4.
  // In air: the cooling of the formation, then the factor for more than one circuit or multicore cable.
  const I_rated = rate(T4) * (buriedGroup ? 1 : groupDerating(nCables, groupArrangement, nCores));
  const f_group = I_rated / I_base;

  // --- Conductor temperature at rated current (reverse-check) ---
  const thetaConductor = ambientTempC
    + (I_rated ** 2) * R_ac * (T1 + n * (1 + lambda1) * T2 + n * (1 + lambda1 + lambda2) * (T3 + T4))
    + W_d * (0.5 * T1 + n * (T2 + T3 + T4));

  const computedValues = [I_base, I_rated, thetaConductor, W_d, f_group];
  if (!computedValues.every(Number.isFinite)) {
    throw new Error('IEC 60287 produced a non-finite result; check cable geometry, thermal inputs, and frequency.');
  }

  return {
    // Primary result
    I_rated: Math.round(I_rated * 10) / 10,    // A
    I_base: Math.round(I_base * 10) / 10,      // A (ungrouped)
    // Inputs echoed
    sizeMm2, material, insulation, nCores, installMethod,
    ambientTempC, frequencyHz,
    thetaMax, deltaTheta,
    // Thermal circuit
    thermalResistances: { T1, T2, T3, T4 },
    lossFactors: { lambda1, lambda2 },
    W_d: round6(W_d),
    // Conductor details
    R_ac: round6(R_ac),
    R_dc20: round6(R_dc20),
    R_dcTheta: round6(R_dcTheta),
    ys, yp,
    // Geometry
    D_e_mm, d_c_mm,
    // Grouping
    nCables, groupArrangement,
    f_group: round4(f_group),
    groupingMethod: nCables > 1 ? (buriedGroup?.method ?? 'iec-60364-table') : 'none',
    // Derived
    thetaConductorActual: Math.round(thetaConductor * 10) / 10,
    warnings: [
      ...(buriedGroup?.note ? [buriedGroup.note] : []),
      ...(inAir ? airWarnings({ nCables, nCores, groupArrangement, ratedKv: ratedVoltageKv(voltageClass, U0_kV), sizeMm2, material, insulation, touching: () => rate(resistances(airFormation(nCores, nCables, 'flat-touching')).T4 + T4_extra) * groupDerating(nCables, 'flat-touching', nCores) }) : []),
      ...lossWarnings(nCores, ratedVoltageKv(voltageClass, U0_kV)),
      ...buildWarnings({ sizeMm2, ambientTempC, thetaMax, f_group, I_rated, installMethod, soilResistivity }),
    ],
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function round4(v) { return Math.round(v * 10000) / 10000; }
/** IEC 60287-1-1 F(x) = x⁴ / (192 + 0.8·x⁴), given x². */
function besselApproxF(x2) { return (x2 ** 2) / (192 + 0.8 * x2 ** 2); }
function round6(v) { return Math.round(v * 1e6) / 1e6; }
function finiteNumber(v) { return typeof v === 'number' && Number.isFinite(v); }
function finitePositive(v) { return finiteNumber(v) && v > 0; }

/**
 * What the model leaves out for screened cables, and how far off that has been against published ratings.
 *   Single core: CIGRE TB 880 Case 0 is 821.8 A with the screens bonded at both ends and this model gives 875.5 A
 *     (+6.5 %); Eupen's 12/20 kV 500 mm² copper laid flat is 672 A against 717 A (+6.7 %).
 *   Three core: Eupen's 12/20 kV 95 and 240 mm² copper are 262 and 434 A against 276 and 460 A (+5.4 and +6.0 %).
 *     https://www.eupen.com/cable/wp-content/uploads/sites/2/EUPEN_Technical_Data_for_Medium_Voltage_XLPE_insulated_cables_Ed_09-2023.pdf
 */
function lossWarnings(nCores, ratedKv) {
  if (!(ratedKv > 1.1)) return [];
  return [nCores === 1
    ? 'The heat of currents in the screens is not included. With the screens bonded at both ends, this rating can be about 7 % too high. The detailed direct-burial screen on the IEC 60287 page takes a sheath loss factor.'
    : 'The filling between the screened cores of cable above 1 kV holds back more heat than this model allows for. This rating can be about 6 % too high.'];
}

/** @param {{ nCables: number, nCores: number, groupArrangement: string, touching: () => number, ratedKv: number, sizeMm2: number, material: string, insulation: string }} cable */
function airWarnings({ nCables, nCores, groupArrangement, touching, ratedKv, sizeMm2, material, insulation }) {
  const spaced = groupArrangement === 'flat' && nCables > 1;
  return [
    ...(spaced && nCables <= MAX_SPACED_CABLES ? [`This rating needs a gap of one cable diameter between the cables along the whole run. Where they touch it is ${Math.round(touching())} A.`] : []),
    ...(spaced && nCables > MAX_SPACED_CABLES ? [`The published factors for spaced cables stop at ${MAX_SPACED_CABLES}, so the factor for touching cables is used.`] : []),
    ...(nCores === 3 && !(ratedKv > 1.1) ? [threeCoreAirNote({ sizeMm2, material, insulation })] : []),
  ];
}

function buildWarnings({ sizeMm2, ambientTempC, thetaMax, f_group, I_rated, installMethod, soilResistivity }) {
  const warnings = [];
  if (ambientTempC > thetaMax - 15) {
    warnings.push(`Ambient temperature (${ambientTempC} °C) is within 15 °C of the maximum conductor temperature — rating is very sensitive to temperature variation.`);
  }
  if (f_group < 0.70) {
    warnings.push(`Grouping derating factor is ${round4(f_group)} — consider using a larger conductor or reducing the number of cables in the group.`);
  }
  if (installMethod === 'direct-burial' && soilResistivity > 2.5) {
    warnings.push(`Soil thermal resistivity ${soilResistivity} K·m/W is high (dry/rocky soil). Verify with field measurements. Consider thermal backfill (ρ ≤ 1.0 K·m/W) to improve rating.`);
  }
  if (I_rated < 10) {
    warnings.push('Rated current is unusually low — check insulation thickness and installation depth inputs.');
  }
  return warnings;
}

/**
 * Default insulation thickness estimates (mm) for standard voltage classes.
 * Use when no data sheet thickness is available.
 *
 * @param {number} sizeMm2
 * @param {string} voltageClass  '0.6/1kV', '3.6/6kV', '6/10kV', '8.7/15kV', '12/20kV', '18/30kV'
 * @returns {number} Insulation wall thickness (mm)
 */
export function defaultInsulThickMm(sizeMm2, voltageClass = '0.6/1kV') {
  // IEC 60502-1/-2 typical minimum insulation thickness by voltage class and size
  const tables = {
    '0.6/1kV': { 1.5: 0.7, 2.5: 0.9, 4: 1.0, 6: 1.0, 10: 1.0, 16: 1.0, 25: 1.2, 35: 1.2, 50: 1.4, 70: 1.4, 95: 1.6, 120: 1.6, 150: 1.8, 185: 2.0, 240: 2.2, 300: 2.4, 400: 2.6, 500: 2.8, 630: 3.0 },
    '3.6/6kV': { 16: 3.4, 25: 3.4, 35: 3.4, 50: 3.4, 70: 3.4, 95: 3.4, 120: 3.4, 150: 3.4, 185: 3.4, 240: 3.4, 300: 3.4, 400: 3.4, 500: 3.4, 630: 3.4 },
    '6/10kV':  { 16: 4.5, 25: 4.5, 35: 4.5, 50: 4.5, 70: 4.5, 95: 4.5, 120: 4.5, 150: 4.5, 185: 4.5, 240: 4.5, 300: 4.5, 400: 4.5 },
    '8.7/15kV':{ 25: 5.5, 35: 5.5, 50: 5.5, 70: 5.5, 95: 5.5, 120: 5.5, 150: 5.5, 185: 5.5, 240: 5.5, 300: 5.5 },
    '12/20kV': { 35: 6.0, 50: 6.0, 70: 6.0, 95: 6.0, 120: 6.0, 150: 6.0, 185: 6.0, 240: 6.0, 300: 6.0 },
    '18/30kV': { 50: 8.0, 70: 8.0, 95: 8.0, 120: 8.0, 150: 8.0, 185: 8.0, 240: 8.0, 300: 8.0 },
  };
  const table = tables[voltageClass];
  if (!table) throw new Error(`Unknown voltage class: ${voltageClass}. Use: ${Object.keys(tables).join(', ')}`);

  const sizes = Object.keys(table).map(Number).sort((a, b) => a - b);
  const key = sizes.find(s => s >= sizeMm2) ?? sizes[sizes.length - 1];
  return table[key];
}
