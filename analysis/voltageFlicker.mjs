/**
 * Voltage Flicker Assessment — IEC 61000-4-15 Pst / Plt
 *
 * Computes short-term (Pst) and long-term (Plt) flicker severity indices
 * for fluctuating loads at the point of common coupling (PCC), for sudden,
 * rectangular voltage changes.
 *
 * Method:
 *   1. Voltage change of each step:  d = (ΔP·R + ΔQ·X) / V²
 *   2. Pst by the analytical method for step changes (see FLICKER_IMPRESSION_S), never below the published curve
 *   3. Plt = (1/N × Σ Pst_i³)^(1/3)  over N = 12 observation periods (2 hr)
 *
 * Limits (IEC 61000-3-3 / IEEE 1453):
 *   Pst ≤ 1.0  at PCC — mandatory limit
 *   Pst ≤ 0.8  planning level (utility allocation target)
 *
 * References:
 *   IEC 61000-4-15:2010+AMD1:2012 — Flickermeter; Functional and design specs
 *   IEC 61000-3-3:2013 — Voltage fluctuations in public LV supply systems
 *   IEEE 1453-2022 — IEEE Recommended Practice — Voltage Fluctuations
 */

/** IEC 61000-3-3 planning-level target at the PCC. */
export const PST_PASS_THRESHOLD = 0.8;

/** Mandatory Pst limit at the PCC per IEC 61000-3-3 / IEEE 1453. */
export const PST_LIMIT = 1.0;

/** IEC 61000-3-3 long-term flicker limit (Plt, 2-hour) at the PCC. */
export const PLT_LIMIT = 0.65;

/** Default load power factor for step voltage-change calculations (lagging). */
export const DEFAULT_LOAD_POWER_FACTOR = 0.9;

/** Number of 10-minute Pst periods in a standard 2-hour Plt observation. */
export const PLT_OBSERVATION_PERIODS = 12;

/**
 * The analytical method for step-like voltage changes. IEC 61000-3-3 clause 4.2.3 (eq. 5 and 6, read in the Indian
 * adoption IS 14700-3-3:2008, https://law.resource.org/pub/in/bis/S04/is.14700.3.3.2008.pdf): each change d (in percent)
 * leaves a flicker impression of 2.3 · (F · d)^3.2 seconds, F = 1 for a step, and Pst = (sum of the impressions /
 * 600 s)^(1/3.2). It is "not recommended" when changes follow each other within 1 s. The D-A-CH-CZ Technical Rules,
 * Part A, clause 4.2.1.1 use 2.4 in place of 2.3, which is 1.3% stricter and is what is used here. For r changes a
 * minute that is Pst = 0.365 · d · r^0.31.
 */
export const FLICKER_IMPRESSION_S = 2.4;
export const FLICKER_EXPONENT = 3.2;
const PST_PERIOD_S = 600;
const PST_PERIODS_PER_HOUR = 6;
/** A load that starts also recovers or stops, so the worst ten minutes hold two changes, however rare the starts are. */
const FEWEST_CHANGES = 2;
/** Above one change a second the analytical method doesn't hold, and only the published curve counts. */
export const HIGHEST_RATE_PER_HOUR = 3600;

/**
 * Points of the published Pst = 1 curve for rectangular changes: changes a minute and the change in percent.
 * 1 to 110 a minute: flickermeter test of IEC 61000-4-15, 230 V, 50 Hz lamp, as printed in the Fluke 5520A PQ Option
 * manual, table 6 (https://s3.amazonaws.com/download.flukecal.com/pub/literature/5520apq_omeng0000.pdf). The same table
 * allows more for the 120 V, 60 Hz lamp (3.166% at 1 and 0.841% at 110 a minute), so the 230 V values are on the safe side.
 * 1052 a minute, 0.29%: the lowest point of the curve (https://icrepq.com/icrepq'14/218.14-Albadi.pdf). The curve rises
 * again after it (0.402% at 1620), and here it stays at 0.29%.
 */
export const FLICKER_CURVE_POINTS = Object.freeze([[1, 2.724], [2, 2.211], [7, 1.459], [39, 0.906], [110, 0.725], [1052, 0.29]]);

function round(v, d = 4) {
  const p = 10 ** d;
  return Math.round(v * p) / p;
}

/**
 * Compute the single-event voltage dip at the PCC for a rectangular load step.
 *
 * Two forms:
 *
 *  - With `powerFactor` (lagging), the Thevenin relative voltage change
 *      d = (ΔP·R + ΔQ·X) / V² = (ΔS / S_sc) · cos(ψ − φ)
 *    with ψ = atan(X/R) the source impedance angle and φ = acos(pf) the load angle.
 *    A resistive step on a stiff X/R = 10 source changes the voltage ~10× less than
 *    ΔP / S_sc; a low-power-factor motor start changes it ~3× more.
 *  - Without `powerFactor`, the simplified ΔV% = ΔP / S_sc × 100, which is exact only when
 *    the load angle equals the source angle. It understates low-pf steps.
 *
 * @param {number} loadKw       Step change in active power (kW, > 0)
 * @param {number} systemKva    Short-circuit kVA at the PCC (> 0)
 * @param {number} [xrRatio=10] Source X/R ratio (used when powerFactor is given)
 * @param {number} [powerFactor] Load power factor of the step, lagging (0 < pf ≤ 1)
 * @returns {{ deltaVPercent: number, dipPu: number }}
 */
export function calcVoltageDip(loadKw, systemKva, xrRatio = 10, powerFactor) {
  if (!Number.isFinite(loadKw) || loadKw <= 0) throw new Error('loadKw must be greater than zero');
  if (!Number.isFinite(systemKva) || systemKva <= 0) throw new Error('systemKva must be greater than zero');
  if (!Number.isFinite(xrRatio) || xrRatio <= 0) throw new Error('xrRatio must be a positive number');

  let dipPu = loadKw / systemKva;
  if (powerFactor !== undefined && powerFactor !== null) {
    if (!Number.isFinite(powerFactor) || powerFactor <= 0 || powerFactor > 1) {
      throw new Error('powerFactor must be in (0, 1]');
    }
    const psi = Math.atan(xrRatio);
    const phi = Math.acos(powerFactor);
    dipPu = (loadKw / powerFactor / systemKva) * Math.cos(psi - phi);
  }
  const deltaVPercent = round(dipPu * 100, 4);
  return { deltaVPercent, dipPu: round(dipPu, 6) };
}

/** The published curve between its points (a straight line on log scales); null below its first point. @param {number} perMinute */
function curveStepPercent(perMinute) {
  const points = FLICKER_CURVE_POINTS;
  if (perMinute < points[0][0]) return null;
  const next = points.findIndex(([rate]) => rate >= perMinute);
  if (next < 0) return points[points.length - 1][1];
  if (next === 0) return points[0][1];
  const [[r1, d1], [r2, d2]] = [points[next - 1], points[next]];
  return d1 * (d2 / d1) ** (Math.log(perMinute / r1) / Math.log(r2 / r1));
}

/**
 * The largest step, in percent, that keeps Pst at a level: the flicker curve. It is the smaller one of the analytical
 * method and the published curve, so it never allows more than either.
 * @param {number} repetitionsPerHour @param {number} [level]
 */
export function allowedStepPercent(repetitionsPerHour, level = PST_LIMIT) {
  const changes = Math.max(FEWEST_CHANGES, repetitionsPerHour / PST_PERIODS_PER_HOUR);
  const byMethod = ((FLICKER_IMPRESSION_S * changes) / PST_PERIOD_S) ** (-1 / FLICKER_EXPONENT);
  const lowest = FLICKER_CURVE_POINTS[FLICKER_CURVE_POINTS.length - 1][1];
  const byCurve = curveStepPercent(changes / 10);
  // Past the curve's lowest point the formula would go on falling; the curve doesn't.
  return level * (byCurve === null ? byMethod : byCurve === lowest ? lowest : Math.min(byMethod, byCurve));
}

/**
 * Pst of equal voltage steps. The worst ten minutes hold at least a start and its return, however rare they are.
 *
 * @param {number} deltaVPercent      Voltage change (%, > 0)
 * @param {number} repetitionsPerHour Voltage changes per hour (> 0)
 * @returns {number} Pst, rounded to 3 decimals
 */
export function pstOfSteps(deltaVPercent, repetitionsPerHour) {
  return round(deltaVPercent / allowedStepPercent(repetitionsPerHour), 3);
}

/**
 * How often an hour a step may happen. Null when even one start with its return is too much, Infinity when the step is
 * too small to matter at any rate.
 * @param {number} deltaVPercent @param {number} [level]
 */
export function allowedRatePerHour(deltaVPercent, level = PST_LIMIT) {
  let [low, high] = [FEWEST_CHANGES * PST_PERIODS_PER_HOUR, FLICKER_CURVE_POINTS[FLICKER_CURVE_POINTS.length - 1][0] * 60];
  if (deltaVPercent > allowedStepPercent(low, level)) return null;
  if (deltaVPercent <= allowedStepPercent(high, level)) return Infinity;
  // The curve only falls with the rate, so halving a (log) range finds the one place where it meets the step.
  for (let turn = 0; turn < 60; turn += 1) {
    const middle = Math.sqrt(low * high);
    if (deltaVPercent <= allowedStepPercent(middle, level)) low = middle; else high = middle;
  }
  return low;
}

/**
 * Pst of all steps together: their flicker impressions add up. Each step counts as often as it happens on average, so
 * several rare steps aren't all put in the same ten minutes; the result is never below that of the worst step alone.
 * @param {Array<{ deltaVPercent: number, repetitionsPerHour: number, pst: number }>} steps
 */
export function combinedPstOf(steps) {
  const impressions = steps.reduce((sum, step) => {
    const share = Math.min(1, step.repetitionsPerHour / PST_PERIODS_PER_HOUR / FEWEST_CHANGES);
    return sum + share * (step.deltaVPercent / allowedStepPercent(step.repetitionsPerHour)) ** FLICKER_EXPONENT;
  }, 0);
  return round(Math.max(impressions ** (1 / FLICKER_EXPONENT), ...steps.map(step => step.pst)), 3);
}

/**
 * Compute long-term flicker severity per IEC 61000-4-15 §4.7.
 *
 *   Plt = (1/N × Σ Pst_i³)^(1/3)
 *
 * @param {number[]} pstValues Array of Pst values (≥ 1 element, all > 0)
 * @returns {number} Plt, rounded to 3 d.p.
 */
export function pltFromPst(pstValues) {
  if (!Array.isArray(pstValues) || pstValues.length === 0) {
    throw new Error('pstValues must be a non-empty array');
  }
  for (const v of pstValues) {
    if (!Number.isFinite(v) || v < 0) throw new Error(`pstValues contains invalid entry: ${v}`);
  }
  const meanCube = pstValues.reduce((acc, p) => acc + p ** 3, 0) / pstValues.length;
  return round(Math.cbrt(meanCube), 3);
}

/**
 * Classify flicker severity against IEC 61000-3-3 / IEEE 1453 thresholds.
 *
 * @param {number} pst Pst or Plt value
 * @param {number} [limit=PST_LIMIT] Applicable limit (PST_LIMIT for Pst, PLT_LIMIT for Plt)
 * @returns {'pass' | 'marginal' | 'fail'}
 */
export function classifyFlickerRisk(pst, limit = PST_LIMIT) {
  // The planning level is 80% of the limit (0.8 for Pst, 0.52 for Plt).
  if (pst <= limit * (PST_PASS_THRESHOLD / PST_LIMIT)) return 'pass';
  if (pst <= limit)                                   return 'marginal';
  return 'fail';
}

/**
 * Run a complete voltage flicker assessment study.
 *
 * @param {object}   inputs
 * @param {string}   [inputs.studyLabel]           Descriptive label
 * @param {number}   [inputs.nominalVoltageKv]      System nominal voltage kV (display only)
 * @param {number}   inputs.systemKva               Short-circuit kVA at the PCC (> 0)
 * @param {number}   [inputs.xrRatio=10]            Source X/R ratio (> 0)
 * @param {object[]} inputs.loadSteps               One or more disturbance load steps
 * @param {string}   inputs.loadSteps[].label       Descriptive label
 * @param {number}   inputs.loadSteps[].loadKw      Step active power (kW, > 0)
 * @param {number}   [inputs.loadSteps[].powerFactor] Power factor of this step, lagging. Left out, loadPowerFactor
 * @param {number}   inputs.loadSteps[].repetitionsPerHour  Events per hour (> 0)
 * @param {number[]} [inputs.pstSeriesForPlt]        Up to 12 measured Pst values for Plt
 * @returns {object} Study result — see return structure below
 */
export function runVoltageFlickerStudy(inputs) {
  validateInputs(inputs);

  const {
    studyLabel = '',
    nominalVoltageKv = null,
    systemKva,
    xrRatio = 10,
    loadPowerFactor = DEFAULT_LOAD_POWER_FACTOR,
    loadSteps,
    pstSeriesForPlt,
  } = inputs;

  const warnings = [];
  const loadStepResults = [];

  for (const step of loadSteps) {
    const powerFactor = step.powerFactor ?? loadPowerFactor;
    const { deltaVPercent } = calcVoltageDip(step.loadKw, systemKva, xrRatio, powerFactor);
    const pst = pstOfSteps(deltaVPercent, step.repetitionsPerHour);
    const pstRisk = classifyFlickerRisk(pst);
    const pstLimitPct = round((pst / PST_LIMIT) * 100, 1);

    loadStepResults.push({
      label: step.label || 'Load Step',
      loadKw: step.loadKw,
      powerFactor,
      type: step.type || 'Other',
      repetitionsPerHour: step.repetitionsPerHour,
      deltaVPercent,
      pst,
      pstRisk,
      pstLimitPct,
    });
  }

  const worstPst = Math.max(...loadStepResults.map(r => r.pst));
  const worstPstRisk = classifyFlickerRisk(worstPst);
  const combinedPst = combinedPstOf(loadStepResults);
  const combinedPstRisk = classifyFlickerRisk(combinedPst);

  // Plt: use provided series or fall back to worst-case constant estimate
  let plt;
  let pltSource;
  if (Array.isArray(pstSeriesForPlt) && pstSeriesForPlt.length > 0) {
    plt = pltFromPst(pstSeriesForPlt);
    pltSource = 'measured';
  } else {
    plt = pltFromPst([combinedPst]);
    pltSource = 'estimated';
    warnings.push(
      'Plt is estimated from the short-term value of all steps, as if it lasted two hours (conservative). Enter a series of 12 measured Pst values for an accurate long-term assessment.'
    );
  }
  const pltRisk = classifyFlickerRisk(plt, PLT_LIMIT);
  if (plt > PLT_LIMIT) {
    warnings.push(`Plt = ${plt} exceeds the IEC 61000-3-3 long-term limit of ${PLT_LIMIT}.`);
  }
  warnings.push('Pst is worked out with the analytical method for sudden steps and the flicker curve of the 230 V, 60 W lamp. A 120 V lamp flickers less. Use it for screening, and confirm a close result with a measurement or the flicker study of the utility.');
  if (loadSteps.some(step => step.repetitionsPerHour > HIGHEST_RATE_PER_HOUR)) {
    warnings.push('A step repeats more than once a second. The analytical method doesn\'t hold there, so that step is read from the published flicker curve, on its safe side.');
  }

  if (combinedPst > PST_LIMIT) {
    warnings.push(
      `Pst = ${combinedPst} is above the IEC 61000-3-3 / IEEE 1453 limit of ${PST_LIMIT} at the PCC. Make the steps smaller, space them out, or add fast voltage support such as an SVC.`
    );
  } else if (combinedPst > PST_PASS_THRESHOLD) {
    warnings.push(
      `Pst = ${combinedPst} is above the planning level of ${PST_PASS_THRESHOLD}. Ask the utility which share of the limit you may use.`
    );
  }

  return {
    inputs: { studyLabel, nominalVoltageKv, systemKva, xrRatio, loadPowerFactor, loadSteps, pstSeriesForPlt: pstSeriesForPlt || null },
    loadStepResults,
    worstPst,
    worstPstRisk,
    combinedPst,
    combinedPstRisk,
    plt,
    pltRisk,
    pltSource,
    warnings,
    timestamp: new Date().toISOString(),
  };
}

function validateInputs(inputs) {
  if (!inputs || typeof inputs !== 'object') {
    throw new Error('inputs must be an object');
  }
  if (!Number.isFinite(inputs.systemKva) || inputs.systemKva <= 0) {
    throw new Error('systemKva must be greater than zero');
  }
  if (inputs.loadPowerFactor != null && (!Number.isFinite(inputs.loadPowerFactor) || inputs.loadPowerFactor <= 0 || inputs.loadPowerFactor > 1)) {
    throw new Error('loadPowerFactor must be in (0, 1]');
  }
  if (inputs.xrRatio != null && (!Number.isFinite(inputs.xrRatio) || inputs.xrRatio <= 0)) {
    throw new Error('xrRatio must be a positive number');
  }
  if (!Array.isArray(inputs.loadSteps) || inputs.loadSteps.length === 0) {
    throw new Error('loadSteps must be a non-empty array');
  }
  for (let i = 0; i < inputs.loadSteps.length; i++) {
    const s = inputs.loadSteps[i];
    if (!Number.isFinite(s.loadKw) || s.loadKw <= 0) {
      throw new Error(`loadSteps[${i}].loadKw must be greater than zero`);
    }
    if (s.powerFactor != null && !(s.powerFactor > 0 && s.powerFactor <= 1)) {
      throw new Error(`loadSteps[${i}].powerFactor must be in (0, 1]`);
    }
    if (!Number.isFinite(s.repetitionsPerHour) || s.repetitionsPerHour <= 0) {
      throw new Error(`loadSteps[${i}].repetitionsPerHour must be greater than zero`);
    }
  }
  if (inputs.pstSeriesForPlt != null) {
    if (!Array.isArray(inputs.pstSeriesForPlt)) {
      throw new Error('pstSeriesForPlt must be an array');
    }
    for (const v of inputs.pstSeriesForPlt) {
      if (!Number.isFinite(v) || v < 0) {
        throw new Error(`pstSeriesForPlt contains invalid value: ${v}`);
      }
    }
  }
}
