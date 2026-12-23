/**
 * IEC 60909-0:2016 Short-Circuit Current Calculation Engine
 *
 * Implements the equivalent voltage source method per IEC 60909-0:2016 for
 * calculating short-circuit currents in three-phase AC systems. This module
 * is invoked automatically when method === 'IEC' in runShortCircuit().
 *
 * Supported output quantities:
 *   I"k3  — initial symmetrical three-phase short-circuit current (kA)
 *   I"k2  — initial symmetrical line-to-line short-circuit current (kA)
 *   I"k1  — initial symmetrical line-to-ground short-circuit current (kA)
 *   I"k2E — initial symmetrical double-line-to-ground short-circuit current (kA)
 *   ip    — peak short-circuit current (kA)  [IEC §4.3.1]
 *   Ib    — symmetrical short-circuit breaking current (kA)  [IEC §8]
 *   Ith   — thermal equivalent short-circuit current (kA)  [IEC §4.8]
 *   kappa — peak factor κ
 *   mu    — breaking-current decay factor μ  [IEC §8.1.5.2]
 *   cFactor — voltage factor c used in this calculation
 *
 * Impedance corrections:
 *   - K_T for transformers (§6.3.3) and K_G for synchronous generators
 *     (§6.6.1) are applied per element by shortCircuit.mjs before the
 *     impedance cascade, since each factor corrects only its own element's
 *     impedance rather than the summed impedance at the bus.
 *
 * Assumptions / simplifications:
 *   - Near-to-generator decay is applied to the synchronous-machine share of
 *     I"k only; the remaining infeed is carried through undecayed. Callers that
 *     cannot apportion the generator contribution get μ = 1 (far-from-
 *     generator), which is the conservative result for breaker breaking duty.
 *   - Ith uses the simplified m+n method (IEC 60909-0:2016 §4.8.1)
 */

// ---------------------------------------------------------------------------
// Re-export core helpers (kept DRY — these are shared with shortCircuit.mjs)
// ---------------------------------------------------------------------------

function add(a, b) {
  return { r: (a.r || 0) + (b.r || 0), x: (a.x || 0) + (b.x || 0) };
}

function mag(z) {
  return Math.sqrt((z.r || 0) ** 2 + (z.x || 0) ** 2);
}

function mult(a, b) {
  return { r: a.r * b.r - a.x * b.x, x: a.r * b.x + a.x * b.r };
}

function div(a, b) {
  const denom = (b.r || 0) ** 2 + (b.x || 0) ** 2;
  if (!Number.isFinite(denom) || denom <= 1e-24) return null;
  return { r: (a.r * b.r + a.x * b.x) / denom, x: (a.x * b.r - a.r * b.x) / denom };
}

function parallel(a, b) {
  const product = mult(a, b);
  return div(product, add(a, b));
}

function toImpedance(value) {
  if (!value || typeof value !== 'object') return { r: 0, x: 0 };
  const r = Number(value.r);
  const x = Number(value.x);
  return {
    r: Number.isFinite(r) ? r : 0,
    x: Number.isFinite(x) ? x : 0
  };
}

// ---------------------------------------------------------------------------
// IEC 60909-0:2016 — Voltage factor c (Table 1)
// ---------------------------------------------------------------------------

/**
 * The voltage factors a run used, for the page's summary line. They differ by voltage level, and a bus with no
 * result has none.
 * @param {Array<{ cFactor?: number | null }>} results
 */
export function usedVoltageFactors(results) {
  const factors = [...new Set(results.map(result => Number(result.cFactor)).filter(factor => factor > 0))];
  return factors.sort((a, b) => b - a).join(' / ') || 'not calculated';
}

/**
 * Returns the IEC 60909-0:2016 voltage factor c per Table 1.
 *
 * @param {number} kV       - Nominal line-to-line voltage (kV)
 * @param {'max'|'min'} mode - 'max' for maximum fault current (equipment rating);
 *                             'min' for minimum fault current (protection setting)
 * Table 1 gives low voltage two rows: systems with a tolerance of +6 % (c_max 1.05, c_min 0.95) and
 * systems with a tolerance of +10 % (c_max 1.10, c_min 0.90). The 2001 edition had 0.95 in both rows.
 * Sources: TÜV SÜD on DIN EN 60909-0 (VDE 0102):2016-12,
 * https://www.tuvsud.com/de-de/indust-re/elektrotechnik-info/kurzschlussstromberechnung, and
 * https://docs.adaptricity.com/static-calculations/short-circuit/ (lists both editions).
 *
 * @param {number} lvTolerancePct - LV system voltage tolerance in %: up to 6 % uses the +6 % row, above
 *                                   it the +10 % row (default 10, most common for IEC LV systems)
 * @returns {number} c factor
 */
export function cFactor(kV, mode = 'max', lvTolerancePct = 10) {
  const nominalKV = Number(kV);
  if (!Number.isFinite(nominalKV) || nominalKV <= 0) return null;
  const tolerancePct = Number(lvTolerancePct);
  if (!Number.isFinite(tolerancePct) || tolerancePct < 0) return null;
  if (nominalKV <= 1.0) {
    // Low voltage (100 V to 1000 V)
    const tightTolerance = tolerancePct <= 6;
    if (mode === 'min') return tightTolerance ? 0.95 : 0.90;
    return tightTolerance ? 1.05 : 1.10;
  }
  // Medium voltage (>1 kV to ≤35 kV) and high voltage (>35 kV)
  return mode === 'min' ? 1.00 : 1.10;
}

// ---------------------------------------------------------------------------
// Conductor temperature for cable resistance
// ---------------------------------------------------------------------------

/**
 * Conductor temperature at the end of the fault where none is entered: the short-circuit limit of XLPE and EPR
 * insulation, the highest in the table, so the minimum current isn't overstated. PVC is 160 up to 300 mm².
 * https://www.electrical-installation.org/enwiki/Verification_of_the_withstand_capabilities_of_cables_under_short-circuit_conditions
 */
export const DEFAULT_END_TEMPERATURE_C = 250;
export const END_TEMPERATURE_RANGE_C = Object.freeze([20, 400]);

/**
 * The conductor temperature IEC 60909 asks for: 20 °C for the maximum current, the end of the fault for the minimum.
 * https://mycableengineering.com/iec-60909-fault-calculations/
 * @param {{ cMode?: string, endTemperatureC?: any }} [options]
 * @returns {{ temperatureC: number, text: string }}
 */
export function cableTemperature({ cMode = 'max', endTemperatureC } = {}) {
  const typed = 'Ohms entered for a cable are used as entered.';
  if (cMode !== 'min') return { temperatureC: 20, text: `NEC Table 9 resistance brought from 75 °C to 20 °C, for the maximum current. ${typed}` };
  const entered = Number(endTemperatureC);
  if (entered >= END_TEMPERATURE_RANGE_C[0] && entered <= END_TEMPERATURE_RANGE_C[1]) {
    return { temperatureC: entered, text: `NEC Table 9 resistance brought from 75 °C to ${entered} °C, the end temperature entered. ${typed}` };
  }
  return { temperatureC: DEFAULT_END_TEMPERATURE_C, text: `NEC Table 9 resistance brought from 75 °C to ${DEFAULT_END_TEMPERATURE_C} °C, the short-circuit limit of XLPE and EPR insulation, because no end temperature was entered. ${typed}` };
}

// ---------------------------------------------------------------------------
// IEC 60909-0:2016 — Peak factor κ (§4.3.1.1, Equation 14)
// ---------------------------------------------------------------------------

/**
 * Calculates the IEC 60909-0 peak factor κ.
 *
 * κ = 1.02 + 0.98 × e^(−3 × R/X)
 *
 * Range: 1.02 (high R/X, resistive circuit) to 2.0 (purely inductive X/R → ∞).
 *
 * @param {number} xr - X/R ratio at the fault point (dimensionless)
 * @returns {number} κ factor
 */
export function kappaIEC(xr) {
  const ratio = Number(xr);
  if (!Number.isFinite(ratio) || ratio <= 0) return null;
  // Guard against zero / very small X/R (purely resistive — κ → 1.02)
  const safeXR = Math.max(ratio, 0.01);
  return 1.02 + 0.98 * Math.exp(-3 / safeXR);
}

/**
 * Equivalent frequency of method (c) as a share of the system frequency: 20 Hz at 50 Hz, 24 Hz at 60 Hz.
 *
 * Where a fault is fed through more than one path, κ from the R/X of the total impedance is only
 * method (b)'s starting point. Method (c) solves the network again with every reactance scaled to the
 * equivalent frequency f_c, and takes R/X = (R_c / X_c) x (f_c / f). On a single path it gives the same
 * κ as the plain formula. Method (b) multiplies κ by 1.15 and limits it to 1.8 at low voltage and 2.0
 * above. Sources: https://www.diva-portal.org/smash/get/diva2:714792/FULLTEXT01.pdf (formulas and f_c),
 * https://www.easypower.com/resources/article/iec-60909-short-circuit-in-easypower,
 * https://pandapower.readthedocs.io/en/v3.5.2/_sources/shortcircuit/ip.rst.txt (method b limits).
 */
export const METHOD_C_FREQUENCY_RATIO = 0.4;

/**
 * Peak factor κ for a fault, by the method that suits its feed.
 *
 * @param {{ xr: number, equivalentZ?: { r: number, x: number } | null, meshed?: boolean, kV: number }} p
 *   `equivalentZ` is the fault impedance with every reactance at f_c; `meshed` says there are parallel
 *   paths, which without `equivalentZ` calls for method (b)
 * @returns {{ kappa: number | null, method: 'single-path' | 'b' | 'c' }}
 */
export function peakFactor({ xr, equivalentZ = null, meshed = false, kV }) {
  if (equivalentZ && Math.hypot(equivalentZ.r, equivalentZ.x) > 0) {
    // R/X = (Rc/Xc)(fc/f), so X/R = (Xc/Rc) / 0.4
    return { kappa: kappaIEC(xrFromImpedance(equivalentZ) / METHOD_C_FREQUENCY_RATIO), method: 'c' };
  }
  const plain = kappaIEC(xr);
  if (!meshed || plain === null) return { kappa: plain, method: 'single-path' };
  return { kappa: Math.min(1.15 * plain, kV <= 1 ? 1.8 : 2.0), method: 'b' };
}

// ---------------------------------------------------------------------------
// IEC 60909-0:2016 — Thermal m-factor (§4.8.1, Equation 74 simplified)
// ---------------------------------------------------------------------------

/**
 * Calculates the thermal factor m for the DC component heating effect
 * (IEC 60909-0:2016 Eq. 102, Fig. 21):
 *
 *   m = (e^(4 × f × Tk × ln(κ − 1)) − 1) / (2 × f × Tk × ln(κ − 1))
 *
 * m tends to 2 as κ → 2 (a DC component that never decays) and to 0 for
 * long fault durations with a strongly damped DC component. Invalid inputs
 * (non-finite values, Tk ≤ 0, κ outside 1.02–2) return null.
 *
 * @param {number} kappa - Peak factor κ (1.02 ≤ κ ≤ 2)
 * @param {number} faultDurationS - Fault duration Tk in seconds (default 1.0 s)
 * @param {number} freqHz - System frequency in Hz (default 50 Hz per IEC)
 * @returns {number} m factor (≥ 0)
 */
export function thermalMFactor(kappa, faultDurationS = 1.0, freqHz = 50) {
  const k = Number(kappa);
  const duration = Number(faultDurationS);
  const frequency = Number(freqHz);
  if (!Number.isFinite(k) || k < 1.02 || k > 2.0
    || !Number.isFinite(duration) || duration <= 0
    || !Number.isFinite(frequency) || frequency <= 0) return null;
  const Tk = Math.max(duration, 0.02);
  const lnTerm = Math.log(k - 1);
  const y = 2 * frequency * Tk * lnTerm;
  // κ = 2 gives ln(1) = 0: the DC component does not decay and m = 2.
  if (Math.abs(y) < 1e-9) return 2;
  const m = (Math.exp(2 * y) - 1) / y;
  return Number.isFinite(m) ? m : null;
}

// ---------------------------------------------------------------------------
// IEC 60909-0:2016 — Transformer impedance correction factor K_T (§3.3.3)
// ---------------------------------------------------------------------------

/**
 * Calculates the IEC 60909-0 transformer impedance correction factor K_T.
 *
 * K_T = 0.95 × c_max / (1 + 0.6 × |xT|)
 *
 * where xT is the per-unit transformer reactance based on rated MVA.
 *
 * @param {number} xTPu   - Per-unit transformer reactance (e.g. 0.06 for 6%)
 * @param {number} cMax   - c_max voltage factor for the voltage level
 * @returns {number} K_T (correction factor, typically 0.9 – 1.0)
 */
export function transformerCorrectionKT(xTPu, cMax = 1.10) {
  const xT = Math.abs(xTPu);
  return (0.95 * cMax) / (1 + 0.6 * xT);
}

// ---------------------------------------------------------------------------
// IEC 60909-0:2016 — Generator impedance correction factor K_G (§6.6.1, Eq. 18)
// ---------------------------------------------------------------------------

/**
 * Calculates the IEC 60909-0:2016 synchronous generator impedance correction
 * factor K_G for a generator connected directly to the faulted network (no
 * unit transformer).
 *
 *   K_G = (U_n / U_rG) × c_max / (1 + x"_d × sin φ_rG)
 *
 * The corrected generator impedance is Z_GK = K_G × Z_G, applied to the
 * positive-, negative- and zero-sequence generator impedance alike.
 *
 * @param {object} params
 * @param {number|null} params.unKV    - Nominal system voltage U_n at the generator terminals (kV)
 * @param {number|null} params.urgKV   - Generator rated voltage U_rG (kV)
 * @param {number|null} params.xdppPu  - Subtransient reactance x"_d, per unit on the generator rating
 * @param {number|null} params.ratedPF - Generator rated power factor cos φ_rG (0 < pf ≤ 1)
 * @param {number} params.cMax    - c_max voltage factor for the generator voltage level
 * @returns {number|null} K_G, or null when the required generator data is absent
 */
export function generatorCorrectionKG({ unKV, urgKV, xdppPu, ratedPF, cMax = 1.10 } = {}) {
  const un = Number(unKV);
  const urg = Number(urgKV);
  const xdpp = Number(xdppPu);
  const pf = Number(ratedPF);
  if (!Number.isFinite(un) || un <= 0) return null;
  if (!Number.isFinite(urg) || urg <= 0) return null;
  if (!Number.isFinite(xdpp) || xdpp <= 0) return null;
  // cos φ_rG must be a genuine power factor for sin φ_rG to be meaningful.
  if (!Number.isFinite(pf) || pf <= 0 || pf > 1) return null;
  const sinPhi = Math.sqrt(Math.max(1 - pf * pf, 0));
  return (un / urg) * (cMax / (1 + xdpp * sinPhi));
}

// ---------------------------------------------------------------------------
// IEC 60909-0:2016 — Breaking current decay factor μ (§8.1.5.2)
// ---------------------------------------------------------------------------

// μ curves are tabulated against the minimum time delay t_min. Each entry is
// [t_min (s), a, b, k] for μ = a + b × e^(−k × q), where q = I"kG / I_rG.
const MU_CURVES = [
  [0.02, 0.84, 0.26, 0.26],
  [0.05, 0.71, 0.51, 0.30],
  [0.10, 0.62, 0.72, 0.32],
  [0.25, 0.56, 0.94, 0.38]
];

function muFromCurve([, a, b, k], q) {
  return a + b * Math.exp(-k * q);
}

/**
 * Calculates the IEC 60909-0:2016 decay factor μ for the symmetrical
 * short-circuit breaking current of a near-to-generator fault.
 *
 * μ accounts for the decay of the AC component between fault inception and
 * contact separation. It is tabulated for minimum time delays of 0.02, 0.05,
 * 0.10 and ≥0.25 s; IEC permits linear interpolation between those curves.
 *
 * μ = 1 when I"kG / I_rG ≤ 2 — the fault is then treated as far-from-generator
 * and the AC component is taken as non-decaying (§8.1.5.2).
 *
 * @param {number} q      - Ratio I"kG / I_rG (generator contribution over rated current)
 * @param {number} tMinS  - Minimum time delay t_min in seconds (default 0.05 s)
 * @returns {number} μ in the range (0, 1]
 */
export function muFactor(q, tMinS = 0.05) {
  const ratio = Number(q);
  if (!Number.isFinite(ratio) || ratio <= 2) return 1;

  const t = Number.isFinite(Number(tMinS)) ? Number(tMinS) : 0.05;

  let mu;
  if (t <= MU_CURVES[0][0]) {
    mu = muFromCurve(MU_CURVES[0], ratio);
  } else if (t >= MU_CURVES[MU_CURVES.length - 1][0]) {
    mu = muFromCurve(MU_CURVES[MU_CURVES.length - 1], ratio);
  } else {
    // Linear interpolation between the two bracketing tabulated curves.
    let upper = 1;
    while (upper < MU_CURVES.length && MU_CURVES[upper][0] < t) upper += 1;
    const lowCurve = MU_CURVES[upper - 1];
    const highCurve = MU_CURVES[upper];
    const span = highCurve[0] - lowCurve[0];
    const weight = span > 0 ? (t - lowCurve[0]) / span : 0;
    const low = muFromCurve(lowCurve, ratio);
    const high = muFromCurve(highCurve, ratio);
    mu = low + weight * (high - low);
  }

  // μ is a decay factor: it can never amplify the initial symmetrical current.
  return Math.min(Math.max(mu, 0), 1);
}

/**
 * q factors for the breaking current of asynchronous motors (IEC 60909-0 §9.1.2). q = c + d ln m,
 * where m is the rated active power per pole pair in MW and c and d depend on the minimum time delay:
 * 1.03 + 0.12 ln m (0.02 s), 0.79 + 0.12 ln m (0.05 s), 0.57 + 0.12 ln m (0.10 s) and
 * 0.26 + 0.10 ln m (0.25 s or more). Interpolated linearly between the tabulated delays like mu, and
 * limited to 1. Source: Phase to Phase, Vision help, IEC 60909-0 second edition,
 * https://www.phasetophase.nl/help/vision/9.8.1/en/iec_60909__algemeen.htm
 */
const Q_CURVES = [
  [0.02, 1.03, 0.12],
  [0.05, 0.79, 0.12],
  [0.10, 0.57, 0.12],
  [0.25, 0.26, 0.10]
];

/**
 * @param {number} powerPerPolePairMW rated active power per pole pair, MW
 * @param {number} [tMinS] minimum time delay t_min, s
 * @returns {number} q in [0, 1]
 */
export function qFactor(powerPerPolePairMW, tMinS = 0.05) {
  const m = Number(powerPerPolePairMW);
  if (!Number.isFinite(m) || m <= 0) return 1;
  const t = Number.isFinite(Number(tMinS)) ? Number(tMinS) : 0.05;
  const qAt = (/** @type {number[]} */ [, c, d]) => Math.min(1, Math.max(0, c + d * Math.log(m)));
  const last = Q_CURVES[Q_CURVES.length - 1];
  if (t <= Q_CURVES[0][0]) return qAt(Q_CURVES[0]);
  if (t >= last[0]) return qAt(last);
  let upper = 1;
  while (upper < Q_CURVES.length && Q_CURVES[upper][0] < t) upper += 1;
  const low = Q_CURVES[upper - 1];
  const high = Q_CURVES[upper];
  return qAt(low) + ((t - low[0]) / (high[0] - low[0])) * (qAt(high) - qAt(low));
}

/**
 * Symmetrical breaking current of one asynchronous motor (IEC 60909-0 Table 4 form):
 * I_bM = mu x q x I"kM, with mu from I"kM / I_rM and q from the power per pole pair. The motor's
 * breaking current is never above its initial current.
 *
 * @param {{ ikMotorKA: number, ratedCurrentKA: number, powerPerPolePairMW: number, minTimeDelayS?: number }} p
 * @returns {{ ibKA: number, mu: number, q: number, ratio: number }}
 */
export function motorBreakingCurrent({ ikMotorKA, ratedCurrentKA, powerPerPolePairMW, minTimeDelayS = 0.05 }) {
  const ratio = ratedCurrentKA > 0 ? ikMotorKA / ratedCurrentKA : 0;
  const mu = muFactor(ratio, minTimeDelayS);
  const q = qFactor(powerPerPolePairMW, minTimeDelayS);
  return { ibKA: Math.min(ikMotorKA, mu * q * ikMotorKA), mu, q, ratio };
}

/**
 * Resolves the symmetrical short-circuit breaking current I_b (IEC 60909-0 §8).
 *
 * Only the synchronous-machine contribution decays, so μ is applied to that
 * portion alone and the remainder (network / utility infeed) is carried through
 * undecayed:
 *
 *   I_b = μ × I"kG + (I"k − I"kG)
 *
 * When no generator contribution is supplied the fault is treated as
 * far-from-generator and I_b = I"k, which is the conservative result for
 * breaker breaking duty.
 *
 * @param {object} params
 * @param {number} params.ikTotalKA               - Initial symmetrical current I"k at the bus (kA)
 * @param {number|null} params.generatorContributionKA - Synchronous-machine share of I"k (kA)
 * @param {number|null} params.generatorRatedCurrentKA - Summed generator rated current I_rG (kA)
 * @param {number} params.minTimeDelayS           - Minimum time delay t_min (s)
 * @returns {{Ib: number, mu: number, nearToGenerator: boolean, ratio: number|null}}
 */
export function breakingCurrent({
  ikTotalKA,
  generatorContributionKA = null,
  generatorRatedCurrentKA = null,
  minTimeDelayS = 0.05
} = {}) {
  const ik = Number(ikTotalKA);
  const safeIk = Number.isFinite(ik) && ik > 0 ? ik : 0;
  const iGen = Number(generatorContributionKA);
  const iRated = Number(generatorRatedCurrentKA);

  const hasGeneratorData = Number.isFinite(iGen) && iGen > 0
    && Number.isFinite(iRated) && iRated > 0;

  if (!hasGeneratorData) {
    return { Ib: safeIk, mu: 1, nearToGenerator: false, ratio: null };
  }

  // The generator share cannot exceed the total current at the bus.
  const genShare = Math.min(iGen, safeIk);
  const ratio = genShare / iRated;
  const mu = muFactor(ratio, minTimeDelayS);
  const Ib = mu * genShare + (safeIk - genShare);

  return {
    Ib,
    mu,
    nearToGenerator: mu < 1,
    ratio
  };
}

// ---------------------------------------------------------------------------
// IEC 60909-0:2016 — X/R ratio at fault point
// ---------------------------------------------------------------------------

/**
 * Derives the effective X/R ratio from a complex impedance object.
 *
 * @param {{r: number, x: number}} z - Fault impedance
 * @returns {number} X/R ratio (≥ 0.01)
 */
/**
 * X/R of an impedance at the fault point; 100 when R is zero (practically infinite).
 * @param {{ r?: number, x?: number }} z
 * @returns {number}
 */
export function xrFromImpedance(z) {
  const r = Math.abs(z.r || 0);
  const x = Math.abs(z.x || 0);
  if (r < 1e-12) return 100; // practically infinite X/R
  return Math.max(x / r, 0.01);
}

function scaleComplex(z, scalar) {
  return { r: z.r * scalar, x: z.x * scalar };
}

function sequenceImpedance(value, name) {
  if (!value || typeof value !== 'object') {
    return { value: null, error: `${name} is required.` };
  }
  const coordinate = coordinateValue => {
    if (coordinateValue === null || coordinateValue === undefined
      || coordinateValue === '' || typeof coordinateValue === 'boolean') return null;
    const number = Number(coordinateValue);
    return Number.isFinite(number) ? number : null;
  };
  const r = coordinate(value.r);
  const x = coordinate(value.x);
  if (r === null || x === null) {
    return { value: null, error: `${name} must contain finite resistance and reactance.` };
  }
  if (Math.hypot(r, x) <= 1e-12) {
    return { value: null, error: `${name} must have a finite, non-zero impedance.` };
  }
  return { value: { r, x }, error: null };
}

function roundFinite(value, digits = 2) {
  return Number.isFinite(value) ? Number(value.toFixed(digits)) : null;
}

function invalidIECResult(requiredInputs, warnings = [], provenance = {}) {
  const uniqueInputs = [...new Set(requiredInputs.filter(Boolean))];
  const uniqueWarnings = [...new Set(warnings.filter(Boolean))];
  const modelLimits = {
    thermalEquivalent: 'Screening-only simplified m+n approximation; verify against the adopted study method before issue.',
    nearGeneratorThermal: 'Near-generator thermal decay is not a validated time-domain integration.'
  };
  return {
    validity: 'unevaluated',
    calculationStatus: 'incomplete',
    requiredInputs: uniqueInputs,
    warnings: uniqueWarnings,
    provenance: { ...provenance, standard: 'IEC 60909-0:2016', method: 'equivalent-voltage-source' },
    modelLimits,
    cFactor: null,
    kappa: null,
    kappaMethod: null,
    mu: null,
    nearToGenerator: false,
    generatorRatioIkgIrg: null,
    threePhaseKA: null,
    lineToLineKA: null,
    lineToGroundKA: null,
    doubleLineGroundKA: null,
    doubleLineGroundPhaseBKA: null,
    doubleLineGroundPhaseCKA: null,
    doubleLineGroundEarthKA: null,
    ip: null,
    Ib: null,
    Ith: null,
    asymKA: null
  };
}

function phaseCurrentsForDoubleLineGround(i0, i1, i2) {
  const a = { r: -0.5, x: Math.sqrt(3) / 2 };
  const a2 = { r: -0.5, x: -Math.sqrt(3) / 2 };
  return {
    a: add(add(i0, i1), i2),
    b: add(add(i0, mult(a2, i1)), mult(a, i2)),
    c: add(add(i0, mult(a, i1)), mult(a2, i2))
  };
}

/**
 * Calculates the physical B/C phase currents and earth residual for a bolted
 * B-C-to-earth fault. `phaseVoltage` is the positive-sequence Thevenin source
 * voltage in kV. The returned values are RMS magnitudes in kA.
 */
export function computeDoubleLineGroundCurrents({ phaseVoltage, z1, z2, z0 } = {}) {
  const voltage = Number(phaseVoltage);
  const z1Result = sequenceImpedance(z1, 'Positive-sequence impedance z1');
  const z2Result = sequenceImpedance(z2, 'Negative-sequence impedance z2');
  const z0Result = sequenceImpedance(z0, 'Zero-sequence impedance z0');
  if (!Number.isFinite(voltage) || voltage <= 0 || z1Result.error || z2Result.error || z0Result.error) return null;
  const z1n = z1Result.value;
  const z2n = z2Result.value;
  const z0n = z0Result.value;
  const z2z0 = add(z2n, z0n);
  const z2z0Parallel = parallel(z2n, z0n);
  const i1 = z2z0Parallel ? div({ r: voltage, x: 0 }, add(z1n, z2z0Parallel)) : null;
  const i2 = i1 ? div(scaleComplex(mult(i1, z0n), -1), z2z0) : null;
  const i0 = i1 ? div(scaleComplex(mult(i1, z2n), -1), z2z0) : null;
  if (!i1 || !i2 || !i0) return null;
  const phases = phaseCurrentsForDoubleLineGround(i0, i1, i2);
  const phaseBKA = mag(phases.b);
  const phaseCKA = mag(phases.c);
  const earthKA = 3 * mag(i0);
  if (![phaseBKA, phaseCKA, earthKA].every(Number.isFinite)) return null;
  return {
    phaseBKA,
    phaseCKA,
    earthKA,
    compatibilityKA: Math.max(phaseBKA, phaseCKA)
  };
}

// ---------------------------------------------------------------------------
// Main IEC 60909-0:2016 engine
// ---------------------------------------------------------------------------

/**
 * Runs the IEC 60909-0:2016 short-circuit calculation for a set of buses.
 *
 * Inputs are pre-computed impedances and voltages from shortCircuit.mjs
 * (which handles impedance cascade, transformer models, and protection limits).
 * This function applies IEC-specific voltage factors, formulas, and computes
 * the additional quantities ip, Ib, and Ith.
 *
 * @param {object} params
 * @param {{r:number,x:number}} params.z1          - Positive-sequence impedance (pu or Ω on system base)
 * @param {{r:number,x:number}} params.z2          - Negative-sequence impedance
 * @param {{r:number,x:number}} params.z0          - Zero-sequence impedance
 * @param {number}              params.prefaultKV   - Nominal line-to-line voltage (kV)
 * @param {'max'|'min'}         params.cMode        - Voltage factor mode
 * @param {number}              params.lvTolerancePct - LV voltage tolerance %
 * @param {number}              params.faultDurationS - Fault duration Tk (s), for Ith
 * @param {number}              params.freqHz        - System frequency (Hz)
 * @param {number|null}         params.xrOverride    - Override X/R (from comp.xr_ratio)
 * @param {{r:number,x:number}|null} [params.equivalentZ] - Fault impedance with every reactance at method (c)'s equivalent frequency
 * @param {boolean}             [params.meshed]       - Parallel paths feed the fault; without equivalentZ, κ is by method (b)
 * @param {number|null}         [params.generatorContributionKA] - Synchronous-machine share of I"k (kA), for the Ib decay
 * @param {number|null}         [params.generatorRatedCurrentKA] - Summed generator rated current I_rG (kA)
 * @param {number}              [params.minTimeDelayS] - Minimum time delay t_min (s)
 * @param {object}              [params.provenance]   - Source notes carried into the result
 * @returns {object} IEC 60909 result fields
 */
export function computeIEC60909Bus(params) {
  const {
    z1,
    z2,
    z0,
    prefaultKV,
    cMode = 'max',
    lvTolerancePct = 10,
    faultDurationS = 1.0,
    freqHz = 50,
    xrOverride = null,
    equivalentZ = null,
    meshed = false,
    generatorContributionKA = null,
    generatorRatedCurrentKA = null,
    minTimeDelayS = 0.05,
    provenance = {}
  } = params || {};

  const requiredInputs = [];
  const impedances = [
    sequenceImpedance(z1, 'Positive-sequence impedance z1'),
    sequenceImpedance(z2, 'Negative-sequence impedance z2'),
    sequenceImpedance(z0, 'Zero-sequence impedance z0')
  ];
  impedances.forEach(item => { if (item.error) requiredInputs.push(item.error); });
  const nominalKV = Number(prefaultKV);
  if (!Number.isFinite(nominalKV) || nominalKV <= 0) {
    requiredInputs.push('prefaultKV must be a finite, positive line-to-line voltage.');
  }
  const c = cFactor(nominalKV, cMode, lvTolerancePct);
  if (requiredInputs.length || c === null) {
    if (c === null && !requiredInputs.some(input => input.includes('voltage'))) {
      requiredInputs.push('Voltage factor inputs must be finite and valid.');
    }
    return invalidIECResult(requiredInputs, [], provenance);
  }
  const [z1n, z2n, z0n] = impedances.map(item => item.value);

  // Phase voltage with IEC c-factor: V = c × Un / √3
  const V = (nominalKV * c) / Math.sqrt(3); // kV

  // Determine X/R at fault point from positive-sequence impedance
  const requestedXR = Number(xrOverride);
  const xrEntered = xrOverride !== null && Number.isFinite(requestedXR) && requestedXR > 0;
  const peak = xrEntered
    ? { kappa: kappaIEC(requestedXR), method: 'entered' }
    : peakFactor({ xr: xrFromImpedance(z1n), equivalentZ, meshed, kV: nominalKV });
  const kappa = peak.kappa;
  if (!Number.isFinite(kappa)) {
    return invalidIECResult(['X/R ratio must be finite and positive.'], [], provenance);
  }

  // --- Four fault type initial short-circuit currents ---

  // IEC 60909-0 §4.2 (Eq. 29): Three-phase
  const Ik3 = V / mag(z1n);

  // IEC 60909-0 §4.4: use the supplied complex positive/negative sequence
  // impedances. The √3/2 shortcut is valid only when Z2 = Z1.
  const z1z2 = add(z1n, z2n);
  const Ik2 = (Math.sqrt(3) * V) / mag(z1z2);

  // IEC 60909-0 §4.3 (Eq. 35): Line-to-ground
  // I"k1 = √3 × c × Un / |2Z1 + Z0|  (with Z2 = Z1)
  const z1z2z0 = add(add(z1n, z2n), z0n);
  const Ik1 = (3 * V) / mag(z1z2z0);

  // IEC 60909-0 §4.5: Two-phase-to-earth (double-line-to-ground)
  // Using symmetrical components: Ia1 = V / (Z1 + Z2||Z0)
  // Physical B/C phase and earth-return RMS currents are derived below from
  // the three sequence currents; no 3×|I1| surrogate is reported.
  const doubleLineGroundCurrents = computeDoubleLineGroundCurrents({ phaseVoltage: V, z1: z1n, z2: z2n, z0: z0n });
  if (mag(z1z2) <= 1e-12 || mag(z1z2z0) <= 1e-12 || !doubleLineGroundCurrents) {
    return invalidIECResult(['Sequence impedance network contains a zero or singular denominator.'], [], provenance);
  }
  const doubleLineGroundPhaseB = doubleLineGroundCurrents.phaseBKA;
  const doubleLineGroundPhaseC = doubleLineGroundCurrents.phaseCKA;
  const doubleLineGroundEarth = doubleLineGroundCurrents.earthKA;
  const doubleLineGround = doubleLineGroundCurrents.compatibilityKA;

  // --- Peak factor and peak current (IEC 60909-0 §4.3.1.1) ---
  const ip = kappa * Math.sqrt(2) * Ik3; // kA

  // --- Breaking current (IEC 60909-0 §8) ---
  // μ decays the synchronous-machine share of I"k3 when the fault is
  // near-to-generator; with no generator data μ = 1 and Ib = I"k3.
  const breaking = breakingCurrent({
    ikTotalKA: Ik3,
    generatorContributionKA,
    generatorRatedCurrentKA,
    minTimeDelayS
  });
  const Ib = breaking.Ib;

  // --- Thermal equivalent current (IEC 60909-0 §4.8.1) ---
  // Ith = I"k3 × √(m + n)
  // m = DC component factor from the documented exponential screening model
  // n accounts for AC decay. It is 1.0 for a far-from-generator fault; for a
  // near-to-generator fault the AC component decays, which IEC represents with
  // n < 1. Using n = 1 there would overstate Ith, so scale it by the same decay
  // ratio μ that sets Ib (n ≈ (Ib/I"k)²).
  const m = thermalMFactor(kappa, faultDurationS, freqHz);
  if (!Number.isFinite(m)) {
    return invalidIECResult(['faultDurationS and freqHz must be finite and positive.'], [], provenance);
  }
  const decayRatio = Ik3 > 0 ? Math.min(Ib / Ik3, 1) : 1;
  const n = decayRatio * decayRatio;
  const Ith = Ik3 * Math.sqrt(m + n);

  const warnings = breaking.nearToGenerator
    ? ['Near-generator Ith uses a simplified m+n screening approximation; verify with an authoritative time-domain study before issue.']
    : [];
  const modelLimits = {
    thermalEquivalent: 'Screening-only simplified m+n approximation; verify against the adopted study method before issue.',
    nearGeneratorThermal: 'Near-generator AC decay is represented by n=(Ib/I″k3)²; no time-domain thermal integration is performed.',
    doubleLineGround: 'B/C faulted-phase RMS currents and earth residual are computed from complex symmetrical components; compatibility current is max(B,C).'
  };
  const resultProvenance = {
    ...provenance,
    standard: 'IEC 60909-0:2016',
    method: 'equivalent-voltage-source',
    sequenceImpedances: 'caller-supplied positive, negative, and zero sequence impedances'
  };
  return {
    validity: 'evaluated',
    calculationStatus: 'screening-only',
    requiredInputs: [],
    warnings,
    provenance: resultProvenance,
    modelLimits,
    cFactor: c,
    kappa: Number(kappa.toFixed(4)),
    kappaMethod: peak.method,
    mu: Number(breaking.mu.toFixed(4)),
    nearToGenerator: breaking.nearToGenerator,
    generatorRatioIkgIrg: breaking.ratio === null ? null : Number(breaking.ratio.toFixed(3)),
    // IEC standard notation
    threePhaseKA: roundFinite(Ik3),
    lineToLineKA: roundFinite(Ik2),
    lineToGroundKA: roundFinite(Ik1),
    doubleLineGroundKA: roundFinite(doubleLineGround),
    doubleLineGroundPhaseBKA: roundFinite(doubleLineGroundPhaseB),
    doubleLineGroundPhaseCKA: roundFinite(doubleLineGroundPhaseC),
    doubleLineGroundEarthKA: roundFinite(doubleLineGroundEarth),
    ip: roundFinite(ip),
    Ib: roundFinite(Ib),
    Ith: roundFinite(Ith),
    // asymKA kept as alias for ip to remain compatible with arc flash / TCC consumers
    asymKA: roundFinite(ip)
  };
}

/**
 * Batch IEC 60909-0:2016 study runner.
 *
 * Called by runShortCircuit() when method === 'IEC'. Accepts the already-resolved
 * per-bus impedance and voltage data computed by the main engine, applies
 * IEC-specific corrections, and returns enriched result entries.
 *
 * @param {Array<{id, z1, z2, z0, prefaultKV, xr_ratio}>} busData - Pre-computed bus data
 * @param {object} opts
 * @param {'max'|'min'} opts.cMode          - Voltage factor mode (default 'max')
 * @param {number}      opts.lvTolerancePct - LV voltage tolerance % (default 10)
 * @param {number}      opts.faultDurationS - Fault duration for Ith (default 1.0 s)
 * @param {number}      opts.freqHz         - System frequency Hz (default 50)
 * @returns {Object.<string, object>} result map keyed by bus id
 */
export function runIEC60909Batch(busData, opts = {}) {
  const cMode = opts.cMode || 'max';
  const lvTolerancePct = opts.lvTolerancePct ?? 10;
  const faultDurationS = opts.faultDurationS ?? 1.0;
  const freqHz = opts.freqHz ?? 50;
  const minTimeDelayS = opts.minTimeDelayS ?? 0.05;

  const results = {};
  for (const bus of busData) {
    const iecResult = computeIEC60909Bus({
      z1: bus.z1,
      z2: bus.z2,
      z0: bus.z0,
      prefaultKV: bus.prefaultKV,
      cMode,
      lvTolerancePct,
      faultDurationS,
      freqHz,
      xrOverride: (typeof bus.xr_ratio === 'number' && bus.xr_ratio > 0) ? bus.xr_ratio : null,
      generatorContributionKA: bus.generatorContributionKA ?? null,
      generatorRatedCurrentKA: bus.generatorRatedCurrentKA ?? null,
      minTimeDelayS: bus.minTimeDelayS ?? minTimeDelayS
    });
    const busVoltage = Number(bus.prefaultKV);
    results[bus.id] = {
      method: 'IEC',
      prefaultKV: Number.isFinite(busVoltage) && busVoltage > 0 ? Number(busVoltage.toFixed(3)) : null,
      ...iecResult
    };
  }
  return results;
}
