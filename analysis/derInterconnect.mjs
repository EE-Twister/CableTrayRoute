/**
 * IEEE 1547-2018 DER Interconnection Study
 *
 * Standards:
 *   IEEE 1547-2018  — Standard for Interconnection and Interoperability of
 *                     Distributed Energy Resources with Associated Electric
 *                     Power Systems Interfaces
 *   IEEE 1547a-2020 — Amendment to IEEE 1547-2018
 *   ANSI C84.1-2020 — American National Standard for Electric Power Systems and
 *                     Equipment — Voltage Ratings (60 Hz)
 *
 * Module overview
 * ───────────────
 * 1. checkPCCVoltage()        — ANSI C84.1 steady-state voltage impact at PCC
 * 2. checkFaultImpact()       — Fault current contribution vs. device interrupting capacity
 * 3. checkAntiIslanding()     — IEEE 1547-2018 §8.1 unintentional islanding clearing time
 * 4. checkRideThrough()       — IEEE 1547-2018 Tables 14 to 16 and 19 V & f ride-through
 * 5. checkHarmonicsCompliance() — IEEE 1547-2018 Tables 26 and 27 harmonic current limits
 * 6. runDERInterconnectStudy() — Unified study entry point (all five criteria)
 */

// ---------------------------------------------------------------------------
// Constants — IEEE 1547-2018 / ANSI C84.1
// ---------------------------------------------------------------------------

/**
 * ANSI C84.1-2020 voltage range limits (per-unit of nominal).
 * Range A applies to sustained normal operating conditions.
 * Range B applies to infrequent/short-duration conditions: 110 to 127 V on a 120 V base.
 *   USDA RUS Bulletin 1724D-113, https://rd.usda.gov/sites/default/files/UEP_Bulletin_1724D-113.pdf
 *   Pacific Power 1C.2.1, https://www.pacificpower.net/content/dam/pcorp/documents/en/pp-rmp/power-quality-standards/1C_2_1_PF.pdf (105.8%)
 * (An earlier limit of 1.083 mirrored the lower one and called 1.06 to 1.083 pu acceptable.)
 */
export const ANSI_C84_1 = {
  rangeA: { min: 0.95, max: 1.05 },
  rangeB: { min: 0.917, max: 1.058 },
};

/**
 * IEEE 1547-2018 clause 8.1: every DER must detect an unintentional island, cease to energize
 * and trip within 2 s. The utility (Area EPS operator) and the DER operator may agree on a longer
 * clearing time, up to 5 s. There is one limit for all units. Categories A and B are about
 * voltage regulation, and there is no Category C.
 *
 * Sources (summaries; not checked against the paid standard):
 *   NREL, https://www.nrel.gov/docs/fy20osti/75184.pdf
 *     "must cease to energize and trip within 2 seconds"; "may be extended to as much as 5 seconds"
 *   NRECA, https://www.cooperative.com/programs-services/bts/Documents/Reports/NRECA-Guide-to-IEEE-1547-2018-March-2019.pdf
 *     "within 2 s"
 *   IEEE Nashville section, https://ewh.ieee.org/r3/nashville/events/2022/IEEEChapter%20Presentation%20Tennessee%20Chapter%20100422%20Final%20Rev.pptx.pdf
 *     "detect, trip, and clear within 2 seconds", which the utility "can extend ... to 5 seconds"
 *
 * (An earlier table allowed 2 s, 1 s and 0.16 s for "Categories A, B and C", so units that comply
 * were rejected.)
 */
export const ISLANDING_CLEARING_TIME_S = 2;
export const ISLANDING_EXTENDED_CLEARING_TIME_S = 5;

/**
 * Voltage window a DER must keep operating through (pu), IEEE 1547-2018 Tables 14, 15 and 16.
 *   v_lo — bottom of the mandatory operation region
 *   v_hi — top of continuous operation (I, II) or of momentary cessation (III)
 * Each step has its own minimum time, which this screening does not check.
 *
 * Values as listed in the EGSA slides, https://egsa.org/Portals/0/IEEE%20US%20Grid%20Code.pdf:
 *   I:   0.70 to 0.88 mandatory, 0.88 to 1.10 continuous, above it permissive
 *   II:  0.65 to 0.88 mandatory, 0.88 to 1.10 continuous, above it permissive
 *   III: 0.50 to 0.88 mandatory, 0.88 to 1.10 continuous, 1.10 to 1.20 momentary cessation
 */
export const VOLTAGE_RIDE_THROUGH = {
  I:   { v_lo: 0.70, v_hi: 1.10 },
  II:  { v_lo: 0.65, v_hi: 1.10 },
  III: { v_lo: 0.50, v_hi: 1.20 },
};

/**
 * Frequency window a DER must keep operating through (Hz, 60 Hz system), IEEE 1547-2018
 * Table 19. It is the same for all three categories: continuous operation from 58.8 to 61.2 Hz,
 * and at least 299 s from 57.0 to 58.8 Hz and from 61.2 to 61.8 Hz.
 *   EGSA, https://egsa.org/Portals/0/IEEE%20US%20Grid%20Code.pdf (ranges and times)
 *   PJM, https://ftp.pjm.com/-/media/planning/plan-standards/pjm-guideline-for-ride-through-performance.ashx
 *     (mandatory operation above 57.0 Hz and below 61.8 Hz)
 *   NRECA guide above ("the same for all three Categories")
 *
 * (An earlier table asked for 58.5 to 61.5, 57.0 to 62.0 and 56.5 to 63.0 Hz by category. It
 * passed Category I units that trip too early, and failed Category II and III units that comply.)
 */
const FREQUENCY_WINDOW = Object.freeze({ f_lo: 57.0, f_hi: 61.8 });
export const FREQUENCY_RIDE_THROUGH = { I: FREQUENCY_WINDOW, II: FREQUENCY_WINDOW, III: FREQUENCY_WINDOW };

/**
 * IEEE 1547-2018 Tables 26 and 27 — maximum harmonic current distortion, % of the DER rated current
 * capability, by harmonic band (odd harmonics). The 2nd, 4th and 6th have limits of their own; from the
 * 8th up an even harmonic has the limit of its band. Total rated-current distortion (TRD) limit: 5%.
 *   AEP interconnection requirements, Tables 19 and 20, https://docs.aep.com/docs/requiredpostings/DER_TIIR_V2_0-2025_12.pdf
 *     (even: 1.0, 2.0, 3.0%, then "associated range" of the odd table)
 *   EPRI 3002010422, https://restservice.epri.com/publicdownload/000000003002010422/0/Product
 *     ("the even and odd harmonic limits are the same" above the 8th)
 * (The older rule of 25% of the odd limit, as in IEEE 519, rejected inverters that comply. One paper,
 * https://www.mdpi.com/2076-3417/15/3/1110, prints 1.5% for the 8th to the 16th; the sources above do not.)
 *
 * (An earlier table listed per-harmonic values such as 3% at h = 3, 0.5% at h = 9 and 0.3% at
 * h = 15 that do not appear in Table 26, so compliant units were reported as violations.)
 */
export const HARMONIC_BANDS_PCT = [
  { from: 3,  to: 10, limit: 4.0 },   // h < 11
  { from: 11, to: 16, limit: 2.0 },   // 11 <= h < 17
  { from: 17, to: 22, limit: 1.5 },   // 17 <= h < 23
  { from: 23, to: 34, limit: 0.6 },   // 23 <= h < 35
  { from: 35, to: 50, limit: 0.3 },   // 35 <= h <= 50
];

/** Limits of the low even harmonics, IEEE 1547-2018 Table 27 (%). @type {Record<number, number>} */
export const EVEN_HARMONIC_LIMITS_PCT = { 2: 1.0, 4: 2.0, 6: 3.0 };

export const HARMONIC_CURRENT_LIMITS_PCT = { thd: 5.0 };

/** Individual harmonic limit (%) for harmonic order h, or null outside 2..50. */
export function harmonicLimitPct(order) {
  const h = Number(order);
  if (!Number.isInteger(h) || h < 2 || h > 50) return null;
  if (EVEN_HARMONIC_LIMITS_PCT[h]) return EVEN_HARMONIC_LIMITS_PCT[h];
  // Each harmonic, odd or even, falls in the band containing its own order.
  const band = HARMONIC_BANDS_PCT.find(b => h >= b.from - 1 && h <= b.to) || HARMONIC_BANDS_PCT[0];
  return band.limit;
}

/**
 * Resistance and reactance of the source on a 1 MVA base, from its fault level and X/R: Z = 1 / S_sc.
 * 100 MVA with X/R 5: Z = 0.01, R = 0.01 / sqrt(26) = 0.00196, X = 0.00981.
 * @param {number} scMva @param {number} xr
 */
export function sourceImpedancePu(scMva, xr) {
  if (!(Number(scMva) > 0)) throw new Error('sc_MVA must be > 0');
  if (!(Number(xr) >= 0)) throw new Error('source X/R must be ≥ 0');
  const r = 1 / Number(scMva) / Math.sqrt(1 + Number(xr) ** 2);
  return { r_pu: r, x_pu: r * Number(xr) };
}

/** Fault level that a source impedance stands for, in MVA, or null for none. @param {number} rPu @param {number} xPu */
export const impedanceMva = (rPu, xPu) => (Math.hypot(rPu, xPu) > 0 ? 1 / Math.hypot(rPu, xPu) : null);

/** Two entries for the same source agree when they are within this share of each other. */
export const SOURCE_TOLERANCE = 0.1;

// ---------------------------------------------------------------------------
// 1. Steady-State PCC Voltage Impact
// ---------------------------------------------------------------------------

/**
 * Estimate DER-induced voltage rise at the PCC using a Thevenin approximation.
 *
 * Formula (simplified voltage regulation per IEC/IEEE distribution practice):
 *   ΔV ≈ (P·R + Q·X) / V²   [per-unit]
 *
 * where R + jX is the Thevenin source impedance looking from the PCC toward
 * the utility source, expressed in per-unit on the DER MVA base.
 *
 * @param {object} p
 * @param {number} p.v_pcc_pu        Pre-DER PCC voltage (pu); default 1.0
 * @param {number} p.der_rated_kW    DER rated active power output (kW, > 0)
 * @param {number} p.der_rated_kVAR  DER rated reactive power injection (kVAR, + = capacitive)
 * @param {number} p.sc_MVA          Short-circuit MVA at the PCC (> 0)
 * @param {number} p.r_pu            Thevenin R in pu on a 1 MVA base (≥ 0)
 * @param {number} p.x_pu            Thevenin X in pu on a 1 MVA base (≥ 0)
 * @returns {{
 *   v_nominal_pu: number,
 *   v_with_der_pu: number,
 *   delta_v_pct: number,
 *   rangeA_pass: boolean,
 *   rangeB_pass: boolean,
 *   impedance_MVA: number | null,
 *   source_agrees: boolean | null,
 *   pass: boolean
 * }}
 */
export function checkPCCVoltage({
  v_pcc_pu = 1.0,
  der_rated_kW,
  der_rated_kVAR = 0,
  sc_MVA,
  r_pu = 0,
  x_pu = 0,
}) {
  const V0 = Number(v_pcc_pu);
  const P = Number(der_rated_kW);
  const Q = Number(der_rated_kVAR);
  const Ssc = Number(sc_MVA);

  if (!Number.isFinite(P) || P <= 0) throw new Error('der_rated_kW must be > 0');
  if (!Number.isFinite(Ssc) || Ssc <= 0) throw new Error('sc_MVA must be > 0');
  if (!Number.isFinite(V0) || V0 <= 0) throw new Error('v_pcc_pu must be > 0');

  const R = Number(r_pu) || 0;
  const X = Number(x_pu) || 0;

  // R and X are per-unit on a 1 MVA base, so P and Q enter in MW and MVAR. (Dividing them by the
  // short-circuit MVA as well, as an earlier version did, applies the source strength twice
  // and understates the rise by a factor of sc_MVA.)
  const P_MW = P / 1000;
  const Q_MVAR = Q / 1000;

  // Thevenin voltage rise (linearized)
  const delta_v_pu = (P_MW * R + Q_MVAR * X) / (V0 * V0);
  const v_with_der = V0 + delta_v_pu;
  const delta_v_pct = delta_v_pu * 100;

  const rangeA_pass = v_with_der >= ANSI_C84_1.rangeA.min &&
                      v_with_der <= ANSI_C84_1.rangeA.max;
  const rangeB_pass = v_with_der >= ANSI_C84_1.rangeB.min &&
                      v_with_der <= ANSI_C84_1.rangeB.max;

  return {
    v_nominal_pu: Math.round(V0 * 10000) / 10000,
    v_with_der_pu: Math.round(v_with_der * 10000) / 10000,
    delta_v_pct: Math.round(delta_v_pct * 1000) / 1000,
    rangeA_pass,
    rangeB_pass,
    // The fault level that R and X stand for. It says whether they belong to the same source as sc_MVA.
    impedance_MVA: impedanceMva(R, X),
    source_agrees: impedanceMva(R, X) === null ? null : Math.abs(/** @type {number} */ (impedanceMva(R, X)) / Ssc - 1) <= SOURCE_TOLERANCE,
    pass: rangeA_pass,
  };
}

// ---------------------------------------------------------------------------
// 2. Fault Current Contribution Impact
// ---------------------------------------------------------------------------

/**
 * Assess the impact of DER fault current contribution on protection devices.
 *
 * IEEE 1547-2018 §6.4 / IEEE 2800-2022 §6.7.1:
 *   Inverter fault current is limited to k_limit × I_rated (typically 1.05–1.2×).
 *
 * @param {object} p
 * @param {number} p.der_rated_kVA          DER inverter apparent power (kVA, > 0)
 * @param {number} p.v_ll_kV                Bus line-to-line voltage (kV, > 0)
 * @param {number} p.existing_fault_kA      Existing (pre-DER) fault current at PCC (kA, > 0)
 * @param {number} p.device_interrupting_kA Device symmetrical interrupting rating (kA, > 0)
 * @param {number} [p.k_limit=1.1]          IBR current limit factor (pu, default 1.1)
 * @returns {{
 *   ibr_rated_A: number,
 *   ibr_fault_A: number,
 *   total_fault_kA: number,
 *   interrupting_margin_pct: number,
 *   pass: boolean
 * }}
 */
export function checkFaultImpact({
  der_rated_kVA,
  v_ll_kV,
  existing_fault_kA,
  device_interrupting_kA,
  k_limit = 1.1,
}) {
  const S = Number(der_rated_kVA);
  const V = Number(v_ll_kV);
  const I_existing = Number(existing_fault_kA);
  const I_device = Number(device_interrupting_kA);
  const k = Number(k_limit);

  if (!Number.isFinite(S) || S <= 0) throw new Error('der_rated_kVA must be > 0');
  if (!Number.isFinite(V) || V <= 0) throw new Error('v_ll_kV must be > 0');
  if (!Number.isFinite(I_existing) || I_existing <= 0) throw new Error('existing_fault_kA must be > 0');
  if (!Number.isFinite(I_device) || I_device <= 0) throw new Error('device_interrupting_kA must be > 0');

  // Rated inverter current (A)
  const I_rated_A = (S * 1000) / (Math.sqrt(3) * V * 1000);

  // IBR fault current (IEEE 1547-2018 §6.4)
  const I_ibr_fault_A = k * I_rated_A;

  // Total fault current at PCC (superposition of grid + IBR)
  const total_fault_kA = I_existing + I_ibr_fault_A / 1000;

  const interrupting_margin_pct = ((I_device - total_fault_kA) / I_device) * 100;
  const pass = total_fault_kA <= I_device;

  return {
    ibr_rated_A: Math.round(I_rated_A * 10) / 10,
    ibr_fault_A: Math.round(I_ibr_fault_A * 10) / 10,
    total_fault_kA: Math.round(total_fault_kA * 1000) / 1000,
    interrupting_margin_pct: Math.round(interrupting_margin_pct * 10) / 10,
    pass,
  };
}

// ---------------------------------------------------------------------------
// 3. Anti-Islanding (Unintentional Islanding) Check
// ---------------------------------------------------------------------------

/**
 * Check the DER's island clearing time against IEEE 1547-2018 clause 8.1. See
 * ISLANDING_CLEARING_TIME_S for the limit and its sources.
 *
 * @param {object} p
 * @param {number} p.trip_time_s             Configured clearing time: detect, cease to energize and trip (s)
 * @param {number} [p.agreed_limit_s=2]      Clearing time agreed with the utility (s), 2 to 5
 * @param {string} [p.monitoring_type='active'] Detection method: 'active', 'passive', or 'none'
 * @returns {{
 *   limit_s: number,
 *   extended: boolean,
 *   trip_time_s: number,
 *   trip_time_compliant: boolean,
 *   monitoring_method_valid: boolean,
 *   pass: boolean
 * }}
 */
export function checkAntiIslanding({
  trip_time_s,
  agreed_limit_s = ISLANDING_CLEARING_TIME_S,
  monitoring_type = 'active',
}) {
  const t = Number(trip_time_s);
  if (!Number.isFinite(t) || t < 0) throw new Error('trip_time_s must be ≥ 0');

  const limit = Number(agreed_limit_s);
  if (!(limit >= ISLANDING_CLEARING_TIME_S && limit <= ISLANDING_EXTENDED_CLEARING_TIME_S)) {
    throw new Error(`The clearing time agreed with the utility must be from ${ISLANDING_CLEARING_TIME_S} to ${ISLANDING_EXTENDED_CLEARING_TIME_S} s.`);
  }
  const trip_time_compliant = t <= limit;

  // Passive methods alone are accepted; active methods (frequency shift, impedance
  // measurement) give more confidence. 'none' does not comply.
  const monitoring_method_valid = monitoring_type !== 'none';

  return {
    limit_s: limit,
    extended: limit > ISLANDING_CLEARING_TIME_S,
    trip_time_s: t,
    trip_time_compliant,
    monitoring_method_valid,
    pass: trip_time_compliant && monitoring_method_valid,
  };
}

// ---------------------------------------------------------------------------
// 4. Voltage / Frequency Ride-Through
// ---------------------------------------------------------------------------

/**
 * Verify that the DER ride-through settings meet IEEE 1547-2018 Tables 14 to 16 (voltage)
 * and Table 19 (frequency) requirements for the specified category.
 *
 * The DER must remain connected within the continuous operating region:
 *   v_rt_lo_pu ≤ V ≤ v_rt_hi_pu  (voltage)
 *   f_rt_lo_hz ≤ f ≤ f_rt_hi_hz  (frequency)
 *
 * Compliance means the DER's configured ride-through window is at least as wide
 * as the IEEE 1547 mandatory minimum for the declared category.
 *
 * @param {object} p
 * @param {string} p.category      DER category: 'I', 'II', or 'III'
 * @param {number} p.v_rt_lo_pu   Configured low-voltage ride-through limit (pu)
 * @param {number} p.v_rt_hi_pu   Configured high-voltage ride-through limit (pu)
 * @param {number} p.f_rt_lo_hz   Configured low-frequency ride-through limit (Hz)
 * @param {number} p.f_rt_hi_hz   Configured high-frequency ride-through limit (Hz)
 * @param {number} [p.frequency_hz=60] Nominal system frequency (Hz)
 * @returns {{
 *   category: string,
 *   voltage_rt_pass: boolean,
 *   freq_rt_pass: boolean,
 *   v_requirement: {lo: number, hi: number},
 *   f_requirement: {lo: number, hi: number},
 *   pass: boolean
 * }}
 */
export function checkRideThrough({
  category,
  v_rt_lo_pu,
  v_rt_hi_pu,
  f_rt_lo_hz,
  f_rt_hi_hz,
  frequency_hz = 60,
}) {
  const cat = String(category).toUpperCase();
  if (!['I', 'II', 'III'].includes(cat)) {
    throw new Error(`category must be 'I', 'II', or 'III'; got '${category}'`);
  }

  const vLo = Number(v_rt_lo_pu);
  const vHi = Number(v_rt_hi_pu);
  const fLo = Number(f_rt_lo_hz);
  const fHi = Number(f_rt_hi_hz);
  const f0 = Number(frequency_hz) || 60;

  if (!Number.isFinite(vLo) || !Number.isFinite(vHi)) throw new Error('v_rt limits must be finite numbers');
  if (!Number.isFinite(fLo) || !Number.isFinite(fHi)) throw new Error('f_rt limits must be finite numbers');

  const vReq = VOLTAGE_RIDE_THROUGH[cat];
  const fReq = FREQUENCY_RIDE_THROUGH[cat];

  // Frequency ride-through limits are defined for 60 Hz; scale for 50 Hz systems
  const fScale = f0 / 60;
  const fReqLo = fReq.f_lo * fScale;
  const fReqHi = fReq.f_hi * fScale;

  // DER settings are compliant if their window is at least as wide as the requirement
  const voltage_rt_pass = vLo <= vReq.v_lo && vHi >= vReq.v_hi;
  const freq_rt_pass = fLo <= fReqLo && fHi >= fReqHi;

  return {
    category: cat,
    voltage_rt_pass,
    freq_rt_pass,
    v_requirement: { lo: vReq.v_lo, hi: vReq.v_hi },
    f_requirement: { lo: Math.round(fReqLo * 100) / 100, hi: Math.round(fReqHi * 100) / 100 },
    pass: voltage_rt_pass && freq_rt_pass,
  };
}

// ---------------------------------------------------------------------------
// 5. Power Quality — Harmonic Current Compliance
// ---------------------------------------------------------------------------

/**
 * Verify that the DER harmonic current injection meets IEEE 1547-2018 Table 26 and 27 limits.
 *
 * @param {object} p
 * @param {number} p.thd_pct                 Total Harmonic Distortion (%), based on fundamental
 * @param {Array<{order:number, pct:number}>} [p.individual_harmonics=[]] Individual harmonic
 *   current components as % of rated fundamental current
 * @returns {{
 *   thd_pct: number,
 *   thd_limit_pct: number,
 *   thd_pass: boolean,
 *   individual_pass: boolean,
 *   violations: Array<{order:number, actual_pct:number, limit_pct:number}>,
 *   pass: boolean
 * }}
 */
export function checkHarmonicsCompliance({
  thd_pct,
  individual_harmonics = [],
}) {
  const thd = Number(thd_pct);
  if (!Number.isFinite(thd) || thd < 0) throw new Error('thd_pct must be ≥ 0');

  const thdLimit = HARMONIC_CURRENT_LIMITS_PCT.thd;
  const thd_pass = thd <= thdLimit;

  const violations = [];
  for (const h of individual_harmonics) {
    const order = Number(h.order);
    const actual = Number(h.pct);
    if (!Number.isFinite(order) || !Number.isFinite(actual)) continue;

    // Orders outside 2 to 50 are not limited.
    const limit = harmonicLimitPct(order);
    if (limit === null) continue;

    if (actual > limit) {
      violations.push({
        order,
        actual_pct: Math.round(actual * 100) / 100,
        limit_pct: limit,
      });
    }
  }

  const individual_pass = violations.length === 0;

  return {
    thd_pct: Math.round(thd * 100) / 100,
    thd_limit_pct: thdLimit,
    thd_pass,
    individual_pass,
    violations,
    pass: thd_pass && individual_pass,
  };
}

// ---------------------------------------------------------------------------
// 6. Unified Study Entry Point
// ---------------------------------------------------------------------------

/**
 * Run the full IEEE 1547-2018 DER Interconnection Study (all five criteria).
 *
 * @param {object} params
 * @param {object} params.pcc_voltage        Parameters for checkPCCVoltage()
 * @param {object} params.fault_impact       Parameters for checkFaultImpact()
 * @param {object} params.anti_islanding     Parameters for checkAntiIslanding()
 * @param {object} params.ride_through       Parameters for checkRideThrough()
 * @param {object} params.harmonics          Parameters for checkHarmonicsCompliance()
 * @returns {{
 *   pcc_voltage: object,
 *   fault_impact: object,
 *   anti_islanding: object,
 *   ride_through: object,
 *   harmonics: object,
 *   overall_pass: boolean,
 *   summary_flags: object
 * }}
 */
export function runDERInterconnectStudy(params) {
  const {
    pcc_voltage: pccParams,
    fault_impact: faultParams,
    anti_islanding: aiParams,
    ride_through: rtParams,
    harmonics: harmParams,
  } = params;

  const pcc_voltage   = checkPCCVoltage(pccParams);
  const fault_impact  = checkFaultImpact(faultParams);
  const anti_islanding = checkAntiIslanding(aiParams);
  const ride_through  = checkRideThrough(rtParams);
  const harmonics     = checkHarmonicsCompliance(harmParams);

  const overall_pass =
    pcc_voltage.pass &&
    fault_impact.pass &&
    anti_islanding.pass &&
    ride_through.pass &&
    harmonics.pass;

  const summary_flags = {
    pcc_voltage:    pcc_voltage.pass,
    fault_impact:   fault_impact.pass,
    anti_islanding: anti_islanding.pass,
    ride_through:   ride_through.pass,
    harmonics:      harmonics.pass,
  };

  return {
    pcc_voltage,
    fault_impact,
    anti_islanding,
    ride_through,
    harmonics,
    overall_pass,
    summary_flags,
  };
}
