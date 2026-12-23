/**
 * DC System Short-Circuit & Arc Flash Analysis
 *
 * Standards:
 *   IEEE 946-2004   — Recommended Practice for the Design of DC Auxiliary Power
 *                     Systems for Generating Stations (fault current model)
 *   IEC 61660-1:1997 — Short-circuit currents in DC auxiliary installations
 *                     in power plants and substations
 *   NFPA 70E-2024   — Annex D.8 / D.8.1 DC arc flash (Ammerman method)
 *   IEEE P1458      — Recommended Practice for the Design, Operation, and
 *                     Maintenance of DC Systems in Industrial and Commercial
 *                     Applications (arc flash reference)
 *
 * Calculation overview
 * ────────────────────
 * 1. Bolted fault current:   I_bf = V_oc / R_total   (IEEE 946)
 * 2. DC arcing current:      Iterative Stokes–Oppenlander arc voltage model
 *                             V_arc = 20 + 0.534 × gap_mm × I_arc^0.12
 *                             I_arc = (V_oc − V_arc) / R_total
 * 3. Incident energy:        Ammerman/Wilkins DC energy-density models
 *                             Open air: E = E_arc / (4πd²)
 *                             Enclosed: E = kE_arc / (a² + d²)
 * 4. Protection check:       Fuse/CB interrupt rating vs. available fault current
 */

import { digitsApart } from './roundApart.mjs';

/** Battery chemistry open-circuit voltage per cell (V/cell) */
export const CELL_VOLTAGE = {
  'lead-acid':      2.0,
  'lead-acid-vrla': 2.0,
  'lead-acid-agm':  2.0,
  'nickel-cadmium': 1.2,
  'lithium-ion':    3.6,
  'lithium-iron-phosphate': 3.2,
};

/**
 * Incident-energy selections retained for display and validation only.
 *
 * NFPA 70E does not permit converting a calculated incident-energy result into
 * a PPE category. The incident-energy analysis and PPE-category table methods
 * are separate selection methods. Calculated results therefore report the
 * required minimum arc rating directly and do not assign a category.
 */
export const PPE_CATEGORIES = Object.freeze([
  { maxCalCm2: 1.2, category: null, label: 'Below the 1.2 cal/cm² arc-flash boundary threshold' },
  { maxCalCm2: Infinity, category: null, label: 'Use the incident-energy method; arc rating must meet or exceed the calculated exposure' },
]);

const JOULES_PER_CALORIE = 4.184;
const MM2_PER_CM2 = 100;
const OPEN_AIR_SOLID_ANGLE = 4 * Math.PI;
const LV_SWITCHGEAR_ENCLOSURE = Object.freeze({ aMm: 400, k: 0.312 });

/** Standard DC bus voltages for validation hints */
export const STANDARD_DC_VOLTAGES = [12, 24, 48, 125, 250, 480, 600];

/**
 * Return incident-energy PPE-selection information without assigning a
 * task-based PPE category. Arc-rating values are rounded upward so the
 * displayed requirement never understates the calculated energy.
 * @param {number} incidentEnergyCalCm2
 * @returns {{ category: null, minimumArcRatingCalCm2: number|null, label: string }}
 */
export function ppeCategoryForEnergy(incidentEnergyCalCm2) {
  const E = Number(incidentEnergyCalCm2);
  if (!Number.isFinite(E) || E < 0) {
    return { category: null, minimumArcRatingCalCm2: null, label: 'Incident energy is unavailable.' };
  }
  if (E <= 1.2) {
    return {
      category: null,
      minimumArcRatingCalCm2: 0,
      label: 'Below the 1.2 cal/cm² arc-flash boundary threshold; no PPE category is assigned.',
    };
  }
  const minimumArcRatingCalCm2 = Math.ceil(E * 100) / 100;
  return {
    category: null,
    minimumArcRatingCalCm2,
    label: `Incident-energy method: select arc-rated PPE with an arc rating of at least ${minimumArcRatingCalCm2.toFixed(2)} cal/cm².`,
  };
}

/**
 * Calculate the total circuit resistance for a DC system.
 *
 * @param {object} p
 * @param {number} p.batteryInternalResistanceOhm  — total battery string resistance (Ω)
 * @param {number} [p.cableResistanceOhm=0]        — one-way cable resistance (Ω)
 * @param {number} [p.busbarResistanceOhm=0]        — bus/busbar resistance (Ω)
 * @param {number} [p.parallelStrings=1]            — identical battery strings in parallel
 * @returns {number} Total resistance in Ω
 */
export function totalCircuitResistance({ batteryInternalResistanceOhm, cableResistanceOhm = 0, busbarResistanceOhm = 0, parallelStrings = 1 }) {
  const strings = Number(parallelStrings ?? 1);
  if (!Number.isInteger(strings) || strings < 1) throw new Error('parallelStrings must be a positive integer');
  // Identical strings on the same bus share the fault: the source resistance is R / N.
  const Rb = Number(batteryInternalResistanceOhm) / strings;
  const Rc = Number(cableResistanceOhm) || 0;
  const Rbus = Number(busbarResistanceOhm) || 0;
  if (!Number.isFinite(Rb) || Rb <= 0) throw new Error('batteryInternalResistanceOhm must be a positive number');
  if (!Number.isFinite(Rc) || Rc < 0) throw new Error('cableResistanceOhm must be ≥ 0');
  if (!Number.isFinite(Rbus) || Rbus < 0) throw new Error('busbarResistanceOhm must be ≥ 0');
  // The UI/API defines Rc as the one-way conductor resistance. A dc line-to-line
  // fault current travels from the source to the fault and back on the return
  // conductor, so the cable portion of the loop is 2 × Rc.
  return Rb + 2 * Rc + Rbus;
}

/**
 * Calculate the battery string open-circuit voltage.
 *
 * @param {object} p
 * @param {number} p.batteryCells       — number of cells in series
 * @param {string} [p.chemistry='lead-acid'] — battery chemistry key
 * @param {number} [p.batteryVoltage]    — override: direct bus voltage (V), skips cell calculation
 * @returns {number} Open-circuit voltage V_oc in volts
 */
export function openCircuitVoltage({ batteryCells, chemistry = 'lead-acid', batteryVoltage }) {
  if (batteryVoltage !== undefined && batteryVoltage !== null) {
    const v = Number(batteryVoltage);
    if (!Number.isFinite(v) || v <= 0) throw new Error('batteryVoltage must be a positive number');
    return v;
  }
  const cells = Number(batteryCells);
  if (!Number.isFinite(cells) || cells <= 0 || !Number.isInteger(cells)) {
    throw new Error('batteryCells must be a positive integer');
  }
  const vPerCell = CELL_VOLTAGE[chemistry];
  if (!vPerCell) {
    const valid = Object.keys(CELL_VOLTAGE).join(', ');
    throw new Error(`Unknown chemistry "${chemistry}". Valid values: ${valid}`);
  }
  return cells * vPerCell;
}

/**
 * Compute the DC bolted (maximum) fault current.
 *
 * Uses the simple Thevenin equivalent: I_bf = V_oc / R_total.
 * This gives the maximum prospective short-circuit current at the fault point
 * (IEEE 946-2004 Section 5, IEC 61660-1 Annex A).
 *
 * @param {object} p
 * @param {number} p.batteryVoltageV             — DC bus / open-circuit voltage (V)
 * @param {number} p.batteryInternalResistanceOhm — total battery internal resistance (Ω)
 * @param {number} [p.cableResistanceOhm=0]       — one-way cable resistance, round-trip = 2× (Ω)
 * @param {number} [p.busbarResistanceOhm=0]       — bus/bar resistance (Ω)
 * @param {number} [p.inductanceMH=0]              — total circuit inductance (mH)
 * @returns {{ boltedFaultCurrentA: number, timeConstantMs: number, totalResistanceOhm: number }}
 */
export function calcDcFaultCurrent({
  batteryVoltageV,
  batteryInternalResistanceOhm,
  cableResistanceOhm = 0,
  busbarResistanceOhm = 0,
  inductanceMH = 0,
  parallelStrings = 1,
}) {
  const V_oc = Number(batteryVoltageV);
  if (!Number.isFinite(V_oc) || V_oc <= 0) throw new Error('batteryVoltageV must be a positive number');

  const R_total = totalCircuitResistance({ batteryInternalResistanceOhm, cableResistanceOhm, busbarResistanceOhm, parallelStrings });
  const L_mH = Number(inductanceMH) || 0;
  if (!Number.isFinite(L_mH) || L_mH < 0) throw new Error('inductanceMH must be ≥ 0');

  const I_bf = V_oc / R_total;
  // L/R time constant (ms) — negligible for most DC distribution systems
  const timeConstantMs = L_mH > 0 ? (L_mH / (R_total * 1000)) * 1000 : 0;

  return {
    boltedFaultCurrentA: Number(I_bf.toFixed(1)),
    timeConstantMs: Number(timeConstantMs.toFixed(2)),
    totalResistanceOhm: Number(R_total.toFixed(6)),
    openCircuitVoltageV: Number(V_oc.toFixed(1)),
  };
}

/**
 * Stokes–Oppenlander arc voltage as used by Ammerman et al. (NFPA 70E Annex D):
 * R_arc = (20 + 0.534·G) / I_arc^0.88, so V_arc = I_arc·R_arc = (20 + 0.534·G)·I_arc^0.12.
 *
 * @param {number} arcCurrentA — arcing current (A)
 * @param {number} gapMm       — electrode gap G (mm)
 * @returns {number} arc voltage (V)
 */
export function dcArcVoltage(arcCurrentA, gapMm) {
  const I = Math.max(Number(arcCurrentA) || 0, 0);
  return (20 + 0.534 * gapMm) * Math.pow(I, 0.12);
}

/**
 * Stokes–Oppenlander transition current I_t = 10 + 0.2·G (A, G in mm). The arc V–I
 * characteristic above applies only at currents above it.
 *
 * @param {number} gapMm
 * @returns {number}
 */
export function dcArcTransitionCurrent(gapMm) {
  return 10 + 0.2 * gapMm;
}

/**
 * Compute DC arcing current using the Stokes–Oppenlander arc voltage model.
 *
 * The arc voltage is: V_arc = (20 + 0.534 × G) × I_arc^0.12  (G in mm)
 * The circuit equation is: V_oc = I_arc × R_total + V_arc(I_arc)
 *
 * I × R_total + V_arc(I) rises monotonically from 0 at I = 0 to above V_oc at
 * I = V_oc / R_total, so the operating point is unique and is found by bisection.
 * When it falls below the transition current I_t = 10 + 0.2·G the model does not
 * apply and no sustained arc is predicted (arcSustained false, current and voltage 0).
 *
 * Reference: Stokes & Oppenlander, "Electric Arcs in Open Air,"
 *            J. Phys. D: Appl. Phys. 24 (1991) 26–35.
 *            Ammerman et al., "DC Arc Models and Incident Energy Calculations,"
 *            IEEE Trans. Ind. Appl. 46(5), 2010.
 *
 * @param {number} V_oc         — open-circuit voltage (V)
 * @param {number} R_total      — total circuit resistance (Ω)
 * @param {number} I_bf         — bolted fault current (A); the arc current never exceeds it
 * @param {number} gapMm        — electrode gap (mm)
 * @returns {{ arcCurrentA: number, arcVoltageV: number, arcSustained: boolean, transitionCurrentA: number }}
 */
export function calcDcArcingCurrent(V_oc, R_total, I_bf, gapMm) {
  const g = Math.max(Number(gapMm) || 25, 1);
  const transitionCurrentA = dcArcTransitionCurrent(g);
  const V = Number(V_oc);
  const R = Number(R_total);
  const boltedA = Number.isFinite(Number(I_bf)) && Number(I_bf) > 0 ? Number(I_bf) : V / R;
  const notSustained = { arcCurrentA: 0, arcVoltageV: 0, arcSustained: false, transitionCurrentA: Number(transitionCurrentA.toFixed(1)) };
  if (!(V > 0) || !(R > 0) || !(boltedA > 0)) return notSustained;

  const excess = I => I * R + dcArcVoltage(I, g) - V;
  let lo = 0;
  let hi = Math.min(boltedA, V / R);
  if (excess(hi) <= 0) {
    lo = hi;
  } else {
    for (let i = 0; i < 200 && hi - lo > 1e-9 * hi; i++) {
      const mid = 0.5 * (lo + hi);
      if (excess(mid) > 0) hi = mid;
      else lo = mid;
    }
  }
  const I_arc = 0.5 * (lo + hi);
  if (!(I_arc >= transitionCurrentA)) return notSustained;

  return {
    arcCurrentA: Number(I_arc.toFixed(1)),
    arcVoltageV: Number(dcArcVoltage(I_arc, g).toFixed(2)),
    arcSustained: true,
    transitionCurrentA: Number(transitionCurrentA.toFixed(1)),
  };
}

/**
 * Compute DC arc flash incident energy and arc flash boundary.
 *
 * Uses the Ammerman open-air / arc-in-a-box energy-density method referenced by
 * NFPA 70E Annex D.
 *
 * Arc energy:
 *   E_arc = P_arc × t_arc                              [J]
 *
 * Open-air incident energy density:
 *   E_s = E_arc / (4π × d_mm²)                         [J/mm²]
 *
 * Low-voltage-switchgear enclosure model:
 *   E_1 = k × E_arc / (a² + d_mm²)                     [J/mm²]
 *   where a = 400 mm and k = 0.312.
 *
 * J/mm² is converted to cal/cm² by multiplying by 100 / 4.184.
 *
 * @param {object} p
 * @param {number} p.batteryVoltageV              — DC system voltage (V)
 * @param {number} p.batteryInternalResistanceOhm — battery string resistance (Ω)
 * @param {number} [p.cableResistanceOhm=0]        — cable resistance (Ω)
 * @param {number} [p.busbarResistanceOhm=0]        — bus resistance (Ω)
 * @param {number} [p.gapMm=25]                    — electrode gap (mm)
 * @param {number} [p.workingDistanceMm=455]       — working distance (mm)
 * @param {number} p.arcDurationMs                 — protection clearing time (ms)
 * @param {string} [p.enclosureType='open_air']    — 'open_air' | 'enclosed_box'
 * @returns {object} Full arc flash result
 */
export function calcDcArcFlash({
  batteryVoltageV,
  batteryInternalResistanceOhm,
  cableResistanceOhm = 0,
  busbarResistanceOhm = 0,
  gapMm = 25,
  workingDistanceMm = 455,
  arcDurationMs,
  enclosureType = 'open_air',
  parallelStrings = 1,
}) {
  const V_oc = Number(batteryVoltageV);
  if (!Number.isFinite(V_oc) || V_oc <= 0) throw new Error('batteryVoltageV must be a positive number');

  const t_ms = Number(arcDurationMs);
  if (!Number.isFinite(t_ms) || t_ms <= 0) throw new Error('arcDurationMs must be a positive number');

  const D_mm = Number(workingDistanceMm) || 455;
  if (!Number.isFinite(D_mm) || D_mm <= 0) throw new Error('workingDistanceMm must be a positive number');

  const gap = Math.max(Number(gapMm) || 25, 1);
  const t_s = t_ms / 1000;

  const R_total = totalCircuitResistance({ batteryInternalResistanceOhm, cableResistanceOhm, busbarResistanceOhm, parallelStrings });
  const I_bf = V_oc / R_total;

  const { arcCurrentA, arcVoltageV, arcSustained, transitionCurrentA } = calcDcArcingCurrent(V_oc, R_total, I_bf, gap);

  // Arc flash power (W)
  const P_arc = arcCurrentA * arcVoltageV;

  const arcEnergyJ = P_arc * t_s;
  const thresholdJPerMm2 = 1.2 * JOULES_PER_CALORIE / MM2_PER_CM2;
  const openAirDensityJPerMm2 = arcEnergyJ > 0
    ? arcEnergyJ / (OPEN_AIR_SOLID_ANGLE * D_mm * D_mm)
    : 0;

  let densityJPerMm2 = openAirDensityJPerMm2;
  let arcFlashBoundaryMm = arcEnergyJ > 0
    ? Math.sqrt(arcEnergyJ / (OPEN_AIR_SOLID_ANGLE * thresholdJPerMm2))
    : 0;
  let enclosureCorrectionFactor = 1;

  if (enclosureType === 'enclosed_box' && arcEnergyJ > 0) {
    const { aMm, k } = LV_SWITCHGEAR_ENCLOSURE;
    densityJPerMm2 = k * arcEnergyJ / (aMm * aMm + D_mm * D_mm);
    enclosureCorrectionFactor = openAirDensityJPerMm2 > 0
      ? densityJPerMm2 / openAirDensityJPerMm2
      : 1;
    const boundarySquared = k * arcEnergyJ / thresholdJPerMm2 - aMm * aMm;
    arcFlashBoundaryMm = boundarySquared > 0 ? Math.sqrt(boundarySquared) : 0;
  }

  const incidentEnergyCalCm2 = densityJPerMm2 * MM2_PER_CM2 / JOULES_PER_CALORIE;

  const ppeResult = ppeCategoryForEnergy(incidentEnergyCalCm2);

  const notes = [];
  if (incidentEnergyCalCm2 > 40) {
    notes.push('Incident energy exceeds 40 cal/cm²; verify protection clearing time and consider arc flash mitigation measures.');
  }
  if (!arcSustained) {
    notes.push(`No sustained arc is predicted: the Stokes–Oppenlander operating point is below the ${transitionCurrentA} A transition current (10 + 0.2 × gap) for this voltage, resistance and gap, so the arc model does not apply and incident energy is reported as 0. Verify protection and the gap.`);
  }
  if (t_s > 2.0) {
    notes.push('Arc duration exceeds 2 s; confirm the upstream fuse/breaker clearing time.');
  }

  return {
    boltedFaultCurrentA: Number(I_bf.toFixed(1)),
    arcCurrentA,
    arcVoltageV,
    arcSustained,
    transitionCurrentA,
    arcPowerW: Number(P_arc.toFixed(0)),
    incidentEnergyCalCm2: Number(incidentEnergyCalCm2.toFixed(2)),
    arcFlashBoundaryMm: Number(arcFlashBoundaryMm.toFixed(0)),
    ppeCategory: ppeResult.category,
    ppeCategoryLabel: ppeResult.label,
    ppeSelectionMethod: 'incident-energy',
    minimumArcRatingCalCm2: ppeResult.minimumArcRatingCalCm2,
    enclosureCorrectionFactor: Number(enclosureCorrectionFactor.toFixed(4)),
    energyModel: enclosureType === 'enclosed_box'
      ? 'Ammerman/Wilkins low-voltage-switchgear enclosure'
      : 'Ammerman open-air spherical energy density',
    arcDurationMs: Number(t_ms.toFixed(1)),
    workingDistanceMm: Number(D_mm.toFixed(0)),
    gapMm: Number(gap.toFixed(0)),
    totalResistanceOhm: Number(R_total.toFixed(6)),
    notes,
  };
}

/**
 * Verdict and reasons for one DC protective device.
 *
 * A fuse or breaker interrupts a DC fault only up to a stated voltage, current and circuit time constant (L/R):
 * "A L/R value must always be associated to the voltage and the range of possible fault current levels" and an
 * AC-rated fuse may be used on DC only where its maker publishes the DC capability. Source: Mersen, Fuse
 * operation under DC conditions,
 *   https://www.mersen.com/sites/default/files/files_imported_ep/TT-CPN1-Fuse-Operation-Under-DC-Conditions-EN.pdf
 * So a rating that is missing leaves the device not checked. A rating known to be too low fails it whatever
 * else is missing.
 *
 * @returns {{ pass: boolean|null, failures: string[], unchecked: string[] }}
 */
function judgeDcDevice({ type, interruptA, voltRatingV, ratedLrMs, availableA, systemV, circuitLrMs }) {
  const known = value => Number.isFinite(value) && value > 0;
  const failures = [];
  const unchecked = [];

  if (type === 'disconnect' && !known(interruptA)) {
    unchecked.push('A disconnect does not clear a fault, so it has no interrupting rating to compare. Check its short-time withstand rating and the device that protects it.');
  } else if (!known(interruptA)) {
    unchecked.push('Interrupt rating not provided. Enter the DC interrupt rating from the nameplate.');
  } else if (availableA > interruptA) {
    const digits = digitsApart(availableA, interruptA, 0);
    failures.push(`Interrupt rating ${interruptA.toFixed(digits)} A is insufficient for available fault current ${availableA.toFixed(digits)} A. Replace with a higher-rated device.`);
  }

  if (!known(voltRatingV)) {
    unchecked.push('DC voltage rating not provided. Enter the DC voltage rating from the nameplate. An AC rating does not count.');
  } else if (!known(systemV)) {
    unchecked.push('DC system voltage not provided, so the voltage rating was not compared.');
  } else if (voltRatingV < systemV) {
    const digits = digitsApart(systemV, voltRatingV, 0);
    failures.push(`DC voltage rating ${voltRatingV.toFixed(digits)} V is below the ${systemV.toFixed(digits)} V system voltage; the interrupt rating is only valid up to the rated DC voltage.`);
  }

  if (known(circuitLrMs) && known(interruptA)) {
    if (!known(ratedLrMs)) {
      unchecked.push(`The circuit time constant is ${circuitLrMs.toFixed(1)} ms and the device's rated L/R was not provided. Enter the L/R that its DC interrupt rating is based on.`);
    } else if (circuitLrMs > ratedLrMs) {
      const digits = digitsApart(circuitLrMs, ratedLrMs, 1);
      unchecked.push(`The circuit time constant of ${circuitLrMs.toFixed(digits)} ms is above the ${ratedLrMs.toFixed(digits)} ms that the interrupt rating is based on, so the rating does not cover this circuit. Ask the manufacturer for a rating at this time constant.`);
    }
  }

  return { pass: failures.length ? false : unchecked.length ? null : true, failures, unchecked };
}

/**
 * Status of a saved or new device result. Results saved before voltage and L/R ratings were required can say
 * pass: true without them. They stay as saved, and read as not checked.
 *
 * @param {object} dev — one entry of a protectionCheck list
 * @param {number} [circuitTimeConstantMs] — L/R of the same study's fault current (ms)
 * @returns {{ pass: boolean|null, note: string }}
 */
export function dcDeviceStatus(dev = {}, circuitTimeConstantMs = 0) {
  const missing = [];
  if (!(Number(dev.voltageRatingV) > 0)) missing.push('DC voltage rating not provided. Enter the DC voltage rating from the nameplate. An AC rating does not count.');
  if (Number(circuitTimeConstantMs) > 0 && !(Number(dev.ratedTimeConstantMs) > 0)) missing.push('Rated L/R not provided. Enter the L/R that the DC interrupt rating is based on.');
  if (dev.pass === true && missing.length) {
    return { pass: null, note: [...missing, 'Then run the analysis again.', dev.note].filter(Boolean).join(' ') };
  }
  return { pass: dev.pass ?? null, note: dev.note || '' };
}

/**
 * Check protection devices against the available fault current, the system voltage and the circuit time constant.
 *
 * @param {object} p
 * @param {number} p.availableFaultCurrentA  — available bolted fault current (A)
 * @param {Array}  p.devices                 — array of { tag, type, ratedCurrentA, interruptRatingA, voltageRatingV, ratedTimeConstantMs, clearingTimeMs }
 * @param {number} [p.systemVoltageV]        — DC system voltage (V)
 * @param {number} [p.circuitTimeConstantMs] — circuit L/R (ms); 0 when no inductance was entered
 * @returns {Array} Per-device results: pass is true, false, or null when a rating is missing
 */
export function selectDcProtection({ availableFaultCurrentA, devices, systemVoltageV = null, circuitTimeConstantMs = 0 }) {
  const I_avail = Number(availableFaultCurrentA);
  if (!Number.isFinite(I_avail) || I_avail <= 0) throw new Error('availableFaultCurrentA must be a positive number');
  if (!Array.isArray(devices)) throw new Error('devices must be an array');

  const positive = value => (Number(value) > 0 && Number.isFinite(Number(value)) ? Number(value) : null);

  return devices.map((dev, idx) => {
    const tag = dev.tag || dev.label || `Device ${idx + 1}`;
    const interruptA = positive(dev.interruptRatingA);
    const ratedA = positive(dev.ratedCurrentA);
    const clearMs = Number(dev.clearingTimeMs);
    const voltRatingV = positive(dev.voltageRatingV);
    const ratedLrMs = positive(dev.ratedTimeConstantMs);
    const circuitLrMs = Number(circuitTimeConstantMs) || 0;

    const { pass, failures, unchecked } = judgeDcDevice({
      type: dev.type, interruptA, voltRatingV, ratedLrMs, circuitLrMs,
      availableA: I_avail, systemV: Number(systemVoltageV),
    });
    const margin = interruptA === null ? null : interruptA - I_avail;

    const notes = [...failures, ...unchecked];
    if (pass === true && !(circuitLrMs > 0)) {
      notes.push('No inductance was entered, so the circuit time constant was not compared with the device rating.');
    }
    if (ratedA && I_avail > ratedA * 10) {
      notes.push(`Available fault current is ${(I_avail / ratedA).toFixed(1)}× the device continuous rating — verify device type is appropriate for DC fault duty.`);
    }
    if (Number.isFinite(clearMs) && clearMs > 100) {
      notes.push(`Clearing time ${clearMs.toFixed(0)} ms is long; incident energy will be elevated. Consider a current-limiting fuse.`);
    }

    return {
      tag,
      type: dev.type || 'unknown',
      ratedCurrentA: ratedA,
      interruptRatingA: interruptA,
      voltageRatingV: voltRatingV,
      ratedTimeConstantMs: ratedLrMs,
      pass,
      marginA: margin === null ? null : Number(margin.toFixed(0)),
      marginPct: margin === null ? null : Number(((margin / I_avail) * 100).toFixed(1)),
      note: notes.join(' '),
    };
  });
}

/**
 * Full DC short-circuit study: fault current + optional arc flash + protection check.
 *
 * @param {object} inputs — all parameters, see individual function docs
 * @returns {object} Complete study result
 */
export function runDcShortCircuitStudy(inputs) {
  const {
    batteryVoltageV,
    batteryInternalResistanceOhm,
    cableResistanceOhm = 0,
    busbarResistanceOhm = 0,
    inductanceMH = 0,
    parallelStrings = 1,
    runArcFlash = false,
    gapMm = 25,
    workingDistanceMm = 455,
    arcDurationMs,
    enclosureType = 'open_air',
    devices = [],
    studyLabel = '',
    studyDate = new Date().toISOString().slice(0, 10),
  } = inputs || {};

  const faultResult = calcDcFaultCurrent({
    batteryVoltageV,
    batteryInternalResistanceOhm,
    cableResistanceOhm,
    busbarResistanceOhm,
    inductanceMH,
    parallelStrings,
  });

  const result = {
    studyLabel,
    studyDate,
    faultCurrent: faultResult,
  };

  if (runArcFlash) {
    if (!arcDurationMs || Number(arcDurationMs) <= 0) {
      throw new Error('arcDurationMs must be provided and positive when runArcFlash is true');
    }
    result.arcFlash = calcDcArcFlash({
      batteryVoltageV,
      batteryInternalResistanceOhm,
      cableResistanceOhm,
      busbarResistanceOhm,
      gapMm,
      workingDistanceMm,
      arcDurationMs,
      enclosureType,
      parallelStrings,
    });
  }

  if (Array.isArray(devices) && devices.length > 0) {
    result.protectionCheck = selectDcProtection({
      availableFaultCurrentA: faultResult.boltedFaultCurrentA,
      systemVoltageV: faultResult.openCircuitVoltageV,
      circuitTimeConstantMs: faultResult.timeConstantMs,
      devices,
    });
  }

  return result;
}
