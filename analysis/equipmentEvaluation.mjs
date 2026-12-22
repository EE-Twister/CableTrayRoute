/**
 * Equipment Duty Evaluation / Compliance Inventory (Gap #80)
 *
 * Pure computation module — no DOM, no direct storage access.
 * Joins protective-device ratings with short-circuit / arc-flash study
 * results to produce a per-equipment pass/warn/fail compliance table.
 *
 * Checks performed:
 *   1. Interrupting rating (AIC) vs. available fault current, on the X/R the rating was tested at
 *   2. Short-time withstand vs. fault current × clearing time (I²t rule)
 *   3. Cable short-circuit thermal duty (NEC 110.10 / IEC 60364-5-54)
 *   4. SCCR (Short-Circuit Current Rating) for MCC / motor-control equipment
 */

import {
  DEVICE_INTERRUPTING_FIELDS,
  ENCLOSURE_INTERRUPTING_FIELDS,
  ONE_SECOND_WITHSTAND_FIELDS,
  SCCR_FIELDS,
  WITHSTAND_CYCLES_FIELDS,
  WITHSTAND_FIELDS,
  deviceInterruptingRating,
  deviceWithstand,
  enteredValues,
  governingRating,
  positiveNumber,
} from './equipmentRatings.mjs';
import { governingFault } from './governingFault.mjs';
import { interruptingDuty } from './interruptingDuty.mjs';
import { guardSpreadsheetText } from '../utils/csv.mjs';

export const EVAL_STATUS = {
  PASS:       'pass',
  FAIL:       'fail',
  INCOMPLETE: 'incomplete',
};

// ---------------------------------------------------------------------------
// Cable k-factors for I²t thermal duty check
// IEC 60364-5-54 / NEC Table B.310.15(B)(2)(a) equivalent
// Units: A·s^0.5 / mm²
// ---------------------------------------------------------------------------
export const CABLE_K_FACTORS = {
  copper_pvc:      115,
  copper_xlpe:     135,
  copper_epr:      143,
  aluminium_pvc:    76,
  aluminium_xlpe:   87,
};

// ---------------------------------------------------------------------------
// Check #1 — Interrupting Rating (AIC)
// ---------------------------------------------------------------------------

/**
 * Compare a protective device's interrupting rating against available fault current.
 *
 * @param {number|null} ratingKA  - device AIC / interrupt rating in kA
 * @param {number|null} faultKA   - available symmetrical fault current in kA (the largest fault type)
 * @param {import('./interruptingDuty.mjs').InterruptingDuty|null} [duty] - the same current on the
 *   X/R basis of the rating; when given, its dutyKA is what the rating has to cover
 * @returns {{ status: string, ratingKA: number|null, faultKA: number|null, marginKA: number|null, dutyKA?: number, xrFactor?: number }}
 */
export function checkInterruptingRating(ratingKA, faultKA, duty = null) {
  if (ratingKA == null || !Number.isFinite(ratingKA)) {
    return { status: EVAL_STATUS.INCOMPLETE, ratingKA: null, faultKA: faultKA ?? null, marginKA: null };
  }
  if (faultKA == null || !Number.isFinite(faultKA)) {
    return { status: EVAL_STATUS.INCOMPLETE, ratingKA, faultKA: null, marginKA: null };
  }
  const dutyKA   = duty?.dutyKA ?? faultKA;
  const marginKA = Number((ratingKA - dutyKA).toFixed(2));
  let status     = dutyKA <= ratingKA ? EVAL_STATUS.PASS : EVAL_STATUS.FAIL;
  // Above the X/R the rating covers, a pass on symmetrical current alone proves nothing.
  if (status === EVAL_STATUS.PASS && duty?.needsReview) status = EVAL_STATUS.INCOMPLETE;
  return {
    status, ratingKA: Number(ratingKA.toFixed(2)), faultKA: Number(faultKA.toFixed(2)), marginKA,
    ...(duty ? { dutyKA: Number(dutyKA.toFixed(2)), xrFactor: Number(duty.factor.toFixed(3)) } : {}),
  };
}

// ---------------------------------------------------------------------------
// Check #2 — Short-Time Withstand Rating
// ---------------------------------------------------------------------------

/**
 * Compare a device's short-time withstand rating against fault current × clearing time.
 * Derates the rated current for clearing times longer than the rated duration using the
 * constant-energy (I²t) rule; shorter clearing times keep the nameplate rating:
 *   I_withstand_at_t = ratingKA × sqrt(ratingSeconds / max(clearingSeconds, ratingSeconds))
 *
 * @param {number|null} ratingKA      - withstand current rating in kA
 * @param {number|null} ratingCycles  - rated duration in cycles (typically 3, 10, or 30)
 * @param {number|null} faultKA       - available symmetrical fault current in kA
 * @param {number|null} clearingTimeS - protective-device clearing time in seconds
 * @returns {{ status: string, ratingKA: number|null, adjustedRatingKA: number|null, faultKA: number|null, clearingTimeS: number|null }}
 */
export function checkWithstand(ratingKA, ratingCycles, faultKA, clearingTimeS) {
  if (ratingKA == null || !Number.isFinite(ratingKA)) {
    return {
      status: EVAL_STATUS.INCOMPLETE,
      ratingKA: null, adjustedRatingKA: null,
      faultKA: faultKA ?? null, clearingTimeS: clearingTimeS ?? null,
    };
  }
  if (faultKA == null || !Number.isFinite(faultKA) ||
      clearingTimeS == null || !Number.isFinite(clearingTimeS)) {
    return {
      status: EVAL_STATUS.INCOMPLETE,
      ratingKA, adjustedRatingKA: null,
      faultKA: faultKA ?? null, clearingTimeS: clearingTimeS ?? null,
    };
  }
  const cycles       = Number.isFinite(ratingCycles) && ratingCycles > 0 ? ratingCycles : 30;
  const ratingS      = cycles / 60;
  // I²t scaling only derates the rating for clearing times LONGER than the rated
  // duration. A faster clear does not raise the withstand above its nameplate value,
  // because the peak (mechanical) capability of the equipment is what limits it.
  const adjustedKA   = ratingKA * Math.sqrt(ratingS / Math.max(clearingTimeS, ratingS));
  const status       = faultKA <= adjustedKA ? EVAL_STATUS.PASS : EVAL_STATUS.FAIL;
  return {
    status,
    ratingKA:         Number(ratingKA.toFixed(2)),
    adjustedRatingKA: Number(adjustedKA.toFixed(2)),
    faultKA:          Number(faultKA.toFixed(2)),
    clearingTimeS:    Number(clearingTimeS.toFixed(3)),
  };
}

// ---------------------------------------------------------------------------
// Check #3 — Cable Short-Circuit Thermal Duty
// ---------------------------------------------------------------------------

/**
 * Check conductor cross-section against the I²t thermal duty at the available fault current.
 * Formula (NEC 110.10 / IEC 60364-5-54):  A_min = (I_fault_A × √t) / k  [mm²]
 *
 * @param {number|null} conductorMm2  - actual conductor cross-section in mm²
 * @param {string}      material      - key from CABLE_K_FACTORS
 * @param {number|null} faultKA       - fault current in kA
 * @param {number|null} clearingTimeS - clearing time in seconds
 * @returns {{ status: string, minMm2: number|null, actualMm2: number|null, faultKA: number|null, clearingTimeS: number|null, k: number }}
 */
export function checkCableThermalDuty(conductorMm2, material, faultKA, clearingTimeS) {
  const k = CABLE_K_FACTORS[material] ?? CABLE_K_FACTORS.copper_xlpe;

  if (conductorMm2 == null || !Number.isFinite(conductorMm2)) {
    return { status: EVAL_STATUS.INCOMPLETE, minMm2: null, actualMm2: null, faultKA: faultKA ?? null, clearingTimeS: clearingTimeS ?? null, k };
  }
  if (faultKA == null || !Number.isFinite(faultKA) ||
      clearingTimeS == null || !Number.isFinite(clearingTimeS)) {
    return { status: EVAL_STATUS.INCOMPLETE, minMm2: null, actualMm2: Number(conductorMm2.toFixed(1)), faultKA: faultKA ?? null, clearingTimeS: clearingTimeS ?? null, k };
  }

  const faultA = faultKA * 1000;
  const minMm2 = (faultA * Math.sqrt(clearingTimeS)) / k;
  const status = conductorMm2 >= minMm2 - 1e-6 ? EVAL_STATUS.PASS : EVAL_STATUS.FAIL;
  return {
    status,
    minMm2:       Number(minMm2.toFixed(1)),
    actualMm2:    Number(conductorMm2.toFixed(1)),
    faultKA:      Number(faultKA.toFixed(2)),
    clearingTimeS: Number(clearingTimeS.toFixed(3)),
    k,
  };
}

// ---------------------------------------------------------------------------
// Check #4 — SCCR (Short-Circuit Current Rating)
// ---------------------------------------------------------------------------

/**
 * Check motor-control equipment SCCR rating against available fault current.
 *
 * @param {number|null} sccrKA  - equipment SCCR in kA
 * @param {number|null} faultKA - available fault current in kA
 * @returns {{ status: string, sccrKA: number|null, faultKA: number|null, marginKA: number|null }}
 */
export function checkSccr(sccrKA, faultKA) {
  if (sccrKA == null || !Number.isFinite(sccrKA)) {
    return { status: EVAL_STATUS.INCOMPLETE, sccrKA: null, faultKA: faultKA ?? null, marginKA: null };
  }
  if (faultKA == null || !Number.isFinite(faultKA)) {
    return { status: EVAL_STATUS.INCOMPLETE, sccrKA, faultKA: null, marginKA: null };
  }
  const marginKA = Number((sccrKA - faultKA).toFixed(2));
  const status   = faultKA <= sccrKA ? EVAL_STATUS.PASS : EVAL_STATUS.FAIL;
  return { status, sccrKA: Number(sccrKA.toFixed(2)), faultKA: Number(faultKA.toFixed(2)), marginKA };
}

// ---------------------------------------------------------------------------
// AWG / kcmil → mm² conversion
// ---------------------------------------------------------------------------

const AWG_TO_MM2 = {
  '14': 2.08, '12': 3.31, '10': 5.26, '8': 8.37, '6': 13.3, '4': 21.1,
  '3': 26.7, '2': 33.6, '1': 42.4, '1/0': 53.5, '2/0': 67.4, '3/0': 85.0,
  '4/0': 107.2, '250': 126.7, '300': 152.0, '350': 177.4, '400': 202.7,
  '500': 253.3, '600': 304.0, '700': 354.7, '750': 380.0, '1000': 506.7,
};

/**
 * Convert AWG or kcmil string to mm².
 * Handles "#4 AWG", "4 AWG", "500 kcmil", "500", "35 mm2", etc.
 * @param {string|null} sizeStr
 * @returns {number|null}
 */
export function conductorSizeToMm2(sizeStr) {
  if (!sizeStr) return null;
  const s = String(sizeStr).trim();

  // Already in mm²
  const mm2Match = s.match(/^(\d+(?:\.\d+)?)\s*mm2?$/i);
  if (mm2Match) return parseFloat(mm2Match[1]);

  // Remove unit suffixes and leading '#'
  const clean = s.replace(/\s*(kcmil|awg|mcm)\s*$/i, '').replace(/^#/, '').trim();
  return AWG_TO_MM2[clean] ?? null;
}

/**
 * Derive cable k-factor key from cable record fields.
 * @param {object} cable
 * @returns {string}
 */
export function conductorMaterial(cable) {
  const mat = (cable.conductor_material ?? cable.material ?? 'copper').toLowerCase();
  const ins = (cable.insulation_type ?? cable.insulation ?? 'xlpe').toLowerCase();
  if (mat.startsWith('al')) {
    return ins.includes('pvc') ? 'aluminium_pvc' : 'aluminium_xlpe';
  }
  if (ins.includes('pvc')) return 'copper_pvc';
  if (ins.includes('epr')) return 'copper_epr';
  return 'copper_xlpe';
}

// ---------------------------------------------------------------------------
// Main evaluator
// ---------------------------------------------------------------------------

const PROTECTIVE_TYPES = new Set([
  'breaker',
  'fuse',
  'relay',
  'recloser',
  'disconnect',
  'switch',
  'contactor',
  'motor_starter',
  'motor_controller'
]);
const ENCLOSURE_TYPES  = new Set(['switchboard', 'panel', 'mcc', 'busway', 'dc_bus']);

/**
 * Evaluate all equipment against short-circuit and arc-flash study results.
 *
 * @param {object[]} components   - flat array of one-line diagram components from all sheets
 * @param {object[]} cables       - cable schedule entries from getCables()
 * @param {{ shortCircuit?: object, arcFlash?: object }} studies
 * @param {object[]} [deviceCatalog] - protectiveDevices array for rating lookup
 * @param {{studyAssessments?: object}} [options] - lifecycle assessments for stored study inputs
 * @returns {EvalEntry[]}
 */
export function evaluateEquipment(components, cables, studies, deviceCatalog = [], options = {}) {
  const studyIsEligible = studyKey => {
    const assessment = options.studyAssessments?.[studyKey];
    if (!assessment) return true;
    const validity = assessment.validity?.state || assessment.validity;
    return assessment.eligible === true && validity !== 'unevaluated' && validity !== 'unknown';
  };
  const sc     = studyIsEligible('shortCircuit') ? (studies?.shortCircuit ?? {}) : {};
  const afRaw  = studyIsEligible('arcFlash') ? (studies?.arcFlash ?? {}) : {};
  const afMap  = Array.isArray(afRaw)
    ? Object.fromEntries(afRaw.map(e => [e.busId ?? e.id, e]))
    : afRaw;

  const catalogMap = new Map((deviceCatalog ?? []).map(d => [d.id, d]));
  const results = [];

  // ── Evaluate protective devices on the one-line ─────────────────────────
  for (const comp of (components ?? [])) {
    if (!PROTECTIVE_TYPES.has(comp.type)) continue;

    const compSc  = sc[comp.id] ?? {};
    const faultKA = _faultKA(compSc);
    const clearing = _clearingFor(comp, afMap[comp.id]);
    const systemKV = _systemKV(comp, compSc);

    const cat = _linkedDevice(comp, catalogMap);
    const interrupting = governingRating(
      enteredValues(comp, DEVICE_INTERRUPTING_FIELDS),
      cat ? deviceInterruptingRating(cat, systemKV) : null,
    );
    const rated  = _withstandRating(comp, cat, systemKV);
    const sccrKA = enteredValues(comp, SCCR_FIELDS)[0] ?? positiveNumber(cat?.sccr);

    const duty = interruptingDuty(compSc, { component: comp, device: cat, ratingKA: interrupting.ratingKA, systemKV });
    const aic       = { ...checkInterruptingRating(interrupting.ratingKA, faultKA, duty), ..._note([interrupting.note, duty?.note].filter(Boolean).join(' ')) };
    const withstand = { ...checkWithstand(rated.ratingKA, rated.cycles, faultKA, clearing.seconds), ..._note(clearing.note) };
    const sccr      = sccrKA != null ? checkSccr(sccrKA, faultKA) : null;

    const checks = { aic, withstand, ...(sccr ? { sccr } : {}) };
    results.push({
      id:           comp.id,
      label:        comp.props?.name ?? comp.props?.tag ?? comp.id,
      type:         comp.type,
      subtype:      comp.props?.subtype ?? comp.subtype ?? null,
      checks,
      status:       _worstStatus(checks),
      faultKA,
      clearingTimeS: clearing.seconds,
    });
  }

  // ── Evaluate enclosures (switchboards, panels, MCC, busway) ─────────────
  for (const comp of (components ?? [])) {
    if (!ENCLOSURE_TYPES.has(comp.type) && !ENCLOSURE_TYPES.has(comp.subtype)) continue;

    const compSc = sc[comp.id] ?? {};
    const faultKA = _faultKA(compSc);
    const clearing = _clearingFor(comp, afMap[comp.id]);

    const props = comp.props ?? {};
    // The library MCC is a panel with subtype 'mcc'.
    const isMcc = comp.type === 'mcc' || comp.subtype === 'mcc';

    // Interrupting rating (panels use main_interrupting_ka; switchboards use interrupting_ka;
    // busways and DC buses use short_circuit_rating_ka, which on an MCC is its SCCR)
    const interrupting = enteredValues(comp, isMcc ? ENCLOSURE_INTERRUPTING_FIELDS : [...ENCLOSURE_INTERRUPTING_FIELDS, 'short_circuit_rating_ka']);
    const interruptKA = interrupting[0] ?? null;
    const rated = _withstandRating(comp, null, null);

    const duty     = interruptingDuty(compSc, { component: comp, ratingKA: interruptKA });
    const aic      = { ...checkInterruptingRating(interruptKA, faultKA, duty), ..._note([governingRating(interrupting, null).note, duty?.note].filter(Boolean).join(' ')) };
    const withstand = { ...checkWithstand(rated.ratingKA, rated.cycles, faultKA, clearing.seconds), ..._note(clearing.note) };

    // An MCC is rated by its SCCR alone; the other two ratings are checked only where entered.
    const sccrKA = isMcc ? (enteredValues(comp, [...SCCR_FIELDS, 'short_circuit_rating_ka'])[0] ?? null) : null;
    const checks = isMcc
      ? {
        sccr: checkSccr(sccrKA, faultKA),
        ...(interruptKA != null ? { aic } : {}),
        ...(rated.ratingKA != null ? { withstand } : {}),
      }
      : { aic, withstand };
    results.push({
      id:           comp.id,
      label:        props.name ?? props.tag ?? comp.id,
      type:         comp.type,
      subtype:      comp.subtype ?? null,
      checks,
      status:       _worstStatus(checks),
      faultKA,
      clearingTimeS: clearing.seconds,
    });
  }

  // ── Evaluate cable segments on the one-line ──────────────────────────────
  for (const comp of (components ?? [])) {
    if (comp.type !== 'cable') continue;

    const props = comp.props ?? {};
    const faultKA  = _cableFaultKA(comp, sc);
    const clearing = _cableClearing(comp, afMap);

    const sizeStr  = props.size_awg_kcmil ?? props.conductor_size;
    const mm2      = numOrNull(props.conductor_mm2) ?? conductorSizeToMm2(sizeStr);
    const matKey   = conductorMaterial(props);
    const thermal  = { ...checkCableThermalDuty(mm2, matKey, faultKA, clearing.seconds), ..._note(clearing.note) };

    const checks = { thermal };
    results.push({
      id:           comp.id,
      label:        props.tag ?? props.name ?? comp.id,
      type:         'cable',
      subtype:      props.cable_type ?? null,
      checks,
      status:       _worstStatus(checks),
      faultKA,
      clearingTimeS: clearing.seconds,
    });
  }

  // ── Evaluate cable schedule entries (external cables with route IDs) ─────
  for (const cable of (cables ?? [])) {
    const scEntry = _findBestScEntry(cable, sc);
    const faultKA  = scEntry ? _faultKA(scEntry) : null;
    const clearing = _arcFlashClearing(scEntry ? afMap[scEntry._id] : null);

    const mm2     = numOrNull(cable.conductor_mm2) ?? conductorSizeToMm2(cable.conductor_size);
    const matKey  = conductorMaterial(cable);
    const thermal = { ...checkCableThermalDuty(mm2, matKey, faultKA, clearing.seconds), ..._note(clearing.note) };

    const checks = { thermal };
    results.push({
      id:    cable.cable_id ?? cable.id ?? `cable-${results.length}`,
      label: cable.cable_tag ?? cable.tag ?? cable.cable_id ?? 'Cable',
      type:  'cable',
      subtype: cable.cable_type ?? null,
      checks,
      status: _worstStatus(checks),
      faultKA,
      clearingTimeS: clearing.seconds,
    });
  }

  return results;
}

// ---------------------------------------------------------------------------
// Report builder
// ---------------------------------------------------------------------------

export const REPORT_HEADERS = [
  'ID', 'Label', 'Type', 'Check', 'Status',
  'Rating (kA)', 'Fault Current (kA)', 'Margin (kA)', 'Notes',
];

/**
 * Flatten evaluation entries into CSV-ready rows (one row per check).
 * @param {EvalEntry[]} evaluations
 * @returns {string[][]}
 */
export function buildEquipmentReport(evaluations) {
  const rows = [];
  for (const entry of (evaluations ?? [])) {
    for (const [checkName, result] of Object.entries(entry.checks)) {
      if (!result) continue;
      const rating  = _checkRatingStr(checkName, result);
      const notes   = _checkNotes(checkName, result);
      rows.push([
        guardSpreadsheetText(entry.id),
        guardSpreadsheetText(entry.label),
        guardSpreadsheetText(entry.type),
        guardSpreadsheetText(checkName),
        guardSpreadsheetText(result.status),
        guardSpreadsheetText(rating),
        guardSpreadsheetText(result.faultKA  != null ? String(result.faultKA)  : ''),
        guardSpreadsheetText(result.marginKA != null ? String(result.marginKA) : ''),
        guardSpreadsheetText(notes),
      ]);
    }
  }
  return rows;
}

/**
 * Summarise counts by status.
 * @param {EvalEntry[]} evaluations
 * @returns {{ total: number, pass: number, fail: number, incomplete: number }}
 */
export function summariseEvaluation(evaluations) {
  const counts = { total: 0, pass: 0, fail: 0, incomplete: 0 };
  for (const e of (evaluations ?? [])) {
    counts.total++;
    counts[e.status] = (counts[e.status] ?? 0) + 1;
  }
  return counts;
}

// ---------------------------------------------------------------------------
// Private helpers
// ---------------------------------------------------------------------------

function numOrNull(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function _worstStatus(checks) {
  const ORDER = [EVAL_STATUS.FAIL, EVAL_STATUS.INCOMPLETE, EVAL_STATUS.PASS];
  let worst = EVAL_STATUS.PASS;
  for (const result of Object.values(checks)) {
    if (!result) continue;
    const rank = ORDER.indexOf(result.status);
    if (rank !== -1 && rank < ORDER.indexOf(worst)) worst = result.status;
  }
  return worst;
}

/** The largest of the three-phase, line-to-ground and double-line-to-ground currents, as the One-Line alerts use. */
function _faultKA(entry) {
  return governingFault(entry)?.kA ?? null;
}

function _cableFaultKA(comp, sc) {
  // Check if the cable itself has a SC result, then try the source/from bus
  const own = _faultKA(sc[comp.id]);
  if (own !== null) return own;
  const fromId = comp.props?.from_id ?? comp.props?.source_bus;
  return fromId ? _faultKA(sc[fromId]) : null;
}

function _note(text) {
  return text ? { note: text } : {};
}

/** The protective-device record linked in the One-Line (tccId), or by the older `device` prop. */
function _linkedDevice(comp, catalogMap) {
  for (const id of [comp.tccId, comp.props?.tccId, comp.props?.device]) {
    if (id && catalogMap.has(id)) return catalogMap.get(id);
  }
  return null;
}

/** System voltage (kV) at the device: from the short-circuit study, else its own rated voltage. */
function _systemKV(comp, scEntry) {
  return positiveNumber(scEntry?.prefaultKV)
    ?? enteredValues(comp, ['rated_voltage_kv', 'kV', 'baseKV'])[0]
    ?? null;
}

/** Withstand rating and its duration in cycles; the lower of the entered and the linked device's. */
function _withstandRating(comp, device, systemKV) {
  const candidates = [];
  const oneSecond = enteredValues(comp, ONE_SECOND_WITHSTAND_FIELDS)[0];
  if (oneSecond) candidates.push({ ratingKA: oneSecond, cycles: 60 });
  else {
    // The One-Line copies a one-second rating into short_time_withstand_ka, so this name comes second.
    const entered = enteredValues(comp, WITHSTAND_FIELDS)[0];
    if (entered) candidates.push({ ratingKA: entered, cycles: enteredValues(comp, WITHSTAND_CYCLES_FIELDS)[0] ?? 30 });
  }
  const linked = device ? deviceWithstand(device, systemKV) : null;
  if (linked) candidates.push({ ratingKA: linked.ratingKA, cycles: linked.cycles ?? 30 });
  // Ratings with different durations are compared by the energy they allow (I²t).
  const energy = item => item.ratingKA ** 2 * item.cycles;
  return candidates.sort((a, b) => energy(a) - energy(b))[0] ?? { ratingKA: null, cycles: 30 };
}

/**
 * Clearing time from an arc-flash result. The study saves `clearingTime`; `clearingTimeSeconds` is
 * the older name. A time the study only assumed because no device was linked is not evidence of how
 * long the equipment carries the fault, so it is reported as missing.
 */
function _arcFlashClearing(entry) {
  const seconds = positiveNumber(entry?.clearingTimeSeconds)
    ?? positiveNumber(entry?.clearingTime)
    ?? positiveNumber(entry?.calculationInputs?.clearingTimeSeconds);
  if (seconds === null) return { seconds: null, note: '' };
  if (/assumption$|^unavailable$/.test(String(entry?.calculationInputs?.clearingTimeSource ?? ''))) {
    return { seconds: null, note: `Arc flash assumed ${seconds} s because the clearing device or its curve is missing. Link a device or enter a clearing time.` };
  }
  return { seconds, note: '' };
}

/** Clearing time for a component: arc flash first, then the time entered on it. */
function _clearingFor(comp, afEntry) {
  const studied = _arcFlashClearing(afEntry);
  if (studied.seconds !== null) return studied;
  const entered = enteredValues(comp, ['clearing_time']);
  return entered.length ? { seconds: entered[entered.length - 1], note: '' } : studied;
}

function _cableClearing(comp, afMap) {
  const own = _clearingFor(comp, afMap[comp.id]);
  if (own.seconds !== null) return own;
  const fromId = comp.props?.from_id ?? comp.props?.source_bus;
  const upstream = fromId ? _arcFlashClearing(afMap[fromId]) : own;
  return upstream.seconds !== null || upstream.note ? upstream : own;
}

function _findBestScEntry(cable, sc) {
  const fromId = cable.from_id ?? cable.source_bus;
  if (fromId && Number.isFinite(sc[fromId]?.threePhaseKA)) {
    return { ...sc[fromId], _id: fromId };
  }
  // Use maximum fault current from all bus results
  let best = null;
  let bestKA = -Infinity;
  for (const [id, entry] of Object.entries(sc)) {
    const faultKA = _faultKA(entry);
    if (faultKA !== null && faultKA > bestKA) {
      bestKA = faultKA;
      best   = { ...entry, _id: id };
    }
  }
  return best;
}

function _checkRatingStr(checkName, result) {
  if (checkName === 'aic')      return result.ratingKA      != null ? String(result.ratingKA)   : '';
  if (checkName === 'withstand') return result.ratingKA     != null ? String(result.ratingKA)   : '';
  if (checkName === 'sccr')      return result.sccrKA       != null ? String(result.sccrKA)     : '';
  if (checkName === 'thermal')   return result.actualMm2    != null ? `${result.actualMm2} mm²` : '';
  return '';
}

function _checkNotes(checkName, result) {
  return [_checkReason(checkName, result), result.note].filter(Boolean).join(' ');
}

function _checkReason(checkName, result) {
  if (result.status === EVAL_STATUS.INCOMPLETE) {
    if (checkName === 'aic' && result.ratingKA == null)      return 'Interrupting rating not entered.';
    if (checkName === 'aic' && result.faultKA == null)       return 'Short-circuit study not run.';
    if (checkName === 'aic')                                 return 'The X/R is outside what the rating covers.';
    if (checkName === 'withstand' && result.ratingKA == null) return 'Withstand rating not entered.';
    if (checkName === 'sccr' && result.sccrKA == null)       return 'SCCR not specified.';
    if (checkName === 'thermal' && result.actualMm2 == null)  return 'Conductor size not specified.';
    if (checkName === 'thermal' && result.faultKA == null)    return 'No short-circuit data for cable route.';
    if ((checkName === 'withstand' || checkName === 'thermal') && result.clearingTimeS == null && result.faultKA != null) return 'No clearing time.';
    return 'Missing data.';
  }
  if (result.status === EVAL_STATUS.FAIL) {
    if (checkName === 'aic')
      return result.xrFactor > 1
        ? `Fault ${result.faultKA} kA counts as ${result.dutyKA} kA at this X/R and exceeds device rating ${result.ratingKA} kA.`
        : `Fault ${result.faultKA} kA exceeds device rating ${result.ratingKA} kA.`;
    if (checkName === 'withstand')
      return `Fault ${result.faultKA} kA exceeds adjusted withstand ${result.adjustedRatingKA} kA.`;
    if (checkName === 'sccr')
      return `Fault ${result.faultKA} kA exceeds SCCR ${result.sccrKA} kA.`;
    if (checkName === 'thermal')
      return `Conductor ${result.actualMm2} mm² < required ${result.minMm2} mm² for I²t duty.`;
  }
  return '';
}
