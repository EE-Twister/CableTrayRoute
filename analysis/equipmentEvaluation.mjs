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
 *   3. Cable short-circuit thermal duty (NEC 110.10, ICEA P-32-382 by insulation type), at the end
 *      of the cable where the fault heats it most
 *   4. SCCR (Short-Circuit Current Rating) for MCC / motor-control equipment
 *   5. First-cycle peak (close and latch) and momentary (rms asymmetrical) ratings
 */

import { parseConductorSize } from '../utils/conductorSize.mjs';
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
  ratingVoltageGap,
} from './equipmentRatings.mjs';
import { cableDamageConstant } from './cableDamage.mjs';
import { governingFault } from './governingFault.mjs';
import { PROTECTIVE_TYPES, clearingFor, createCableFaultEnds } from './cableFaultEnds.mjs';
import { interruptingDuty, interruptingDutyClass, interruptingVoltageGap } from './interruptingDuty.mjs';
import { MOMENTARY_RATING_FIELDS, checkFirstCycle, peakRating } from './peakDuty.mjs';
import { resolveSystemFrequencyHz } from './systemFrequency.mjs';
import { guardSpreadsheetText } from '../utils/csv.mjs';
import { roundApart } from './roundApart.mjs';
import { checkNotes, EVAL_STATUS } from './equipmentChecks.mjs';

export { CHECK_NAMES, evaluationChecks, EVAL_STATUS } from './equipmentChecks.mjs';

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
  const [marginKA] = roundApart(ratingKA - dutyKA, 0);
  const [shownDutyKA, shownRatingKA] = roundApart(dutyKA, ratingKA);
  let status     = dutyKA <= ratingKA ? EVAL_STATUS.PASS : EVAL_STATUS.FAIL;
  // Above the X/R the rating covers, a pass on symmetrical current alone proves nothing.
  if (status === EVAL_STATUS.PASS && duty?.needsReview) status = EVAL_STATUS.INCOMPLETE;
  return {
    status, ratingKA: shownRatingKA, faultKA: roundApart(faultKA, ratingKA)[0], marginKA,
    ...(duty ? { dutyKA: shownDutyKA, xrFactor: Number(duty.factor.toFixed(3)) } : {}),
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
 * @param {number|null} ratingCycles  - rated duration in cycles (typically 3, 10, or 30). Without it a fault
 *   above the rating still fails, but nothing passes: 3 and 30 cycles differ tenfold in the energy they allow.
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
  const cycles       = Number.isFinite(ratingCycles) && ratingCycles > 0 ? ratingCycles : null;
  if (cycles === null && faultKA <= ratingKA) {
    return {
      status: EVAL_STATUS.INCOMPLETE, durationMissing: true,
      ratingKA: Number(ratingKA.toFixed(2)), adjustedRatingKA: null,
      faultKA: Number(faultKA.toFixed(2)), clearingTimeS: Number(clearingTimeS.toFixed(3)),
    };
  }
  const ratingS      = cycles === null ? clearingTimeS : cycles / 60;
  // I²t scaling only derates the rating for clearing times LONGER than the rated
  // duration. A faster clear does not raise the withstand above its nameplate value,
  // because the peak (mechanical) capability of the equipment is what limits it.
  const adjustedKA   = ratingKA * Math.sqrt(ratingS / Math.max(clearingTimeS, ratingS));
  const status       = faultKA <= adjustedKA ? EVAL_STATUS.PASS : EVAL_STATUS.FAIL;
  const [shownFaultKA, shownAdjustedKA] = roundApart(faultKA, adjustedKA);
  return {
    status,
    ratingKA:         Number(ratingKA.toFixed(2)),
    adjustedRatingKA: shownAdjustedKA,
    faultKA:          shownFaultKA,
    clearingTimeS:    Number(clearingTimeS.toFixed(3)),
  };
}

// ---------------------------------------------------------------------------
// Check #3 — Cable Short-Circuit Thermal Duty
// ---------------------------------------------------------------------------

/**
 * A fault current starts with a DC part, which has mostly gone after a few cycles. Eaton's Bussmann series guide
 * on conductor withstand takes 1.3 times the symmetrical current for a device
 * that clears in half a cycle. It is used here for any device that clears within one cycle.
 */
export const FAST_CLEARING_FACTOR = 1.3;

/** @param {number|null} seconds @param {number} frequencyHz */
const clearsWithinOneCycle = (seconds, frequencyHz) => seconds !== null && Number.isFinite(seconds) && seconds <= 1 / frequencyHz + 1e-9;

/**
 * Check conductor cross-section against the I²t thermal duty at the available fault current.
 * Formula (NEC 110.10, ICEA P-32-382):  A_min = (I_fault_A × √t) / k  [mm²]
 *
 * @param {number|null} conductorMm2  - actual conductor cross-section in mm²
 * @param {number}      k             - damage constant in A·s^0.5/mm², from cableDamageConstant()
 * @param {number|null} faultKA       - fault current in kA
 * @param {number|null} clearingTimeS - clearing time in seconds
 * @param {{ sharedBy?: number, frequencyHz?: number }} [cable] sets in parallel that share the current, and the system frequency
 * @returns {{ status: string, minMm2: number|null, actualMm2: number|null, faultKA: number|null, clearingTimeS: number|null, k: number, sharedBy?: number, asymmetryFactor?: number }}
 */
export function checkCableThermalDuty(conductorMm2, k, faultKA, clearingTimeS, { sharedBy = 1, frequencyHz = 60 } = {}) {
  if (conductorMm2 == null || !Number.isFinite(conductorMm2)) {
    return { status: EVAL_STATUS.INCOMPLETE, minMm2: null, actualMm2: null, faultKA: faultKA ?? null, clearingTimeS: clearingTimeS ?? null, k };
  }
  if (faultKA == null || !Number.isFinite(faultKA) ||
      clearingTimeS == null || !Number.isFinite(clearingTimeS)) {
    return { status: EVAL_STATUS.INCOMPLETE, minMm2: null, actualMm2: Number(conductorMm2.toFixed(1)), faultKA: faultKA ?? null, clearingTimeS: clearingTimeS ?? null, k };
  }

  const asymmetryFactor = clearsWithinOneCycle(clearingTimeS, frequencyHz) ? FAST_CLEARING_FACTOR : 1;
  const faultA = faultKA * 1000 * asymmetryFactor / sharedBy;
  const minMm2 = (faultA * Math.sqrt(clearingTimeS)) / k;
  const status = conductorMm2 >= minMm2 - 1e-6 ? EVAL_STATUS.PASS : EVAL_STATUS.FAIL;
  const [shownMinMm2, shownActualMm2] = roundApart(minMm2, conductorMm2, 1);
  return {
    status,
    minMm2:       shownMinMm2,
    actualMm2:    shownActualMm2,
    faultKA:      Number(faultKA.toFixed(2)),
    clearingTimeS: Number(clearingTimeS.toFixed(3)),
    k: Number(k.toFixed(1)),
    ...(sharedBy > 1 ? { sharedBy } : {}),
    ...(asymmetryFactor > 1 ? { asymmetryFactor } : {}),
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
  const [marginKA] = roundApart(sccrKA - faultKA, 0);
  const status   = faultKA <= sccrKA ? EVAL_STATUS.PASS : EVAL_STATUS.FAIL;
  const [shownFaultKA, shownSccrKA] = roundApart(faultKA, sccrKA);
  return { status, sccrKA: shownSccrKA, faultKA: shownFaultKA, marginKA };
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
 * Conductor cross-section in mm² from an AWG, kcmil or metric size.
 * Handles "#4 AWG", "4 AWG", "3-#1/0 CU", "500 kcmil", "500", "35 mm2".
 * @param {string|null} sizeStr
 * @returns {number|null}
 */
export function conductorSizeToMm2(sizeStr) {
  const { key, areaMm2 } = parseConductorSize(sizeStr);
  return AWG_TO_MM2[key] ?? (areaMm2 || null);
}

// ---------------------------------------------------------------------------
// Main evaluator
// ---------------------------------------------------------------------------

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
  const frequencyHz = resolveSystemFrequencyHz(components ?? []);

  // ── Evaluate protective devices on the one-line ─────────────────────────
  for (const comp of (components ?? [])) {
    if (!PROTECTIVE_TYPES.has(comp.type)) continue;

    const compSc  = sc[comp.id] ?? {};
    const faultKA = governingFault(compSc)?.kA ?? null;
    const clearing = clearingFor(comp, afMap[comp.id]);
    const systemKV = _systemKV(comp, compSc);

    const cat = _linkedDevice(comp, catalogMap);
    const interrupting = governingRating(
      enteredValues(comp, DEVICE_INTERRUPTING_FIELDS),
      cat ? deviceInterruptingRating(cat, systemKV) : null,
    );
    const rated  = _withstandRating(comp, cat, systemKV);
    const sccrKA = enteredValues(comp, SCCR_FIELDS)[0] ?? positiveNumber(cat?.sccr);

    const duty = interruptingDuty(compSc, { component: comp, device: cat, ratingKA: interrupting.ratingKA, systemKV });
    // An SCCR typed on the drawing holds at the component's rated voltage, whatever device is linked.
    const voltageGap = enteredValues(comp, SCCR_FIELDS).length ? ratingVoltageGap(comp, compSc.prefaultKV) : '';
    const aic       = { ...checkInterruptingRating(interrupting.ratingKA, faultKA, duty), ..._note([...new Set([interrupting.note, duty?.note])].filter(Boolean).join(' ')) };
    const withstand = { ...checkWithstand(rated.ratingKA, rated.cycles, faultKA, clearing.seconds), ..._note(clearing.note) };
    const sccr      = sccrKA != null ? _withVoltageGap(checkSccr(sccrKA, faultKA), voltageGap) : null;

    const firstCycle = _firstCycleChecks(comp, cat, compSc, {
      mediumVoltageBreaker: interruptingDutyClass(comp, cat, systemKV) === 'mv-breaker',
      interruptingKA: interrupting.ratingKA,
      frequencyHz,
    }, interruptingVoltageGap(comp, cat, Number(compSc.prefaultKV), systemKV));

    const checks = { aic, withstand, ...(sccr ? { sccr } : {}), ...firstCycle };
    results.push({
      id:           comp.id,
      label:        tagOf(comp),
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
    const faultKA = governingFault(compSc)?.kA ?? null;
    const clearing = clearingFor(comp, afMap[comp.id]);

    const props = comp.props ?? {};
    // The library MCC is a panel with subtype 'mcc'.
    const isMcc = comp.type === 'mcc' || comp.subtype === 'mcc';

    // Interrupting rating (panels use main_interrupting_ka; switchboards use interrupting_ka;
    // busways and DC buses use short_circuit_rating_ka, which on an MCC is its SCCR)
    const interrupting = enteredValues(comp, isMcc ? ENCLOSURE_INTERRUPTING_FIELDS : [...ENCLOSURE_INTERRUPTING_FIELDS, 'short_circuit_rating_ka']);
    const interruptKA = interrupting[0] ?? null;
    const rated = _withstandRating(comp, null, null);

    const duty     = interruptingDuty(compSc, { component: comp, ratingKA: interruptKA });
    const voltageGap = ratingVoltageGap(comp, compSc.prefaultKV);
    const aic      = { ...checkInterruptingRating(interruptKA, faultKA, duty), ..._note([governingRating(interrupting, null).note, duty?.note].filter(Boolean).join(' ')) };
    const withstand = { ...checkWithstand(rated.ratingKA, rated.cycles, faultKA, clearing.seconds), ..._note(clearing.note) };

    // An MCC is rated by its SCCR alone; the other two ratings are checked only where entered.
    const sccrKA = isMcc ? (enteredValues(comp, [...SCCR_FIELDS, 'short_circuit_rating_ka'])[0] ?? null) : null;
    const firstCycle = _firstCycleChecks(comp, null, compSc, {}, voltageGap);
    const checks = isMcc
      ? {
        sccr: _withVoltageGap(checkSccr(sccrKA, faultKA), voltageGap),
        ...(interruptKA != null ? { aic } : {}),
        ...(rated.ratingKA != null ? { withstand } : {}),
        ...firstCycle,
      }
      : { aic, withstand, ...firstCycle };
    results.push({
      id:           comp.id,
      label:        tagOf(comp),
      type:         comp.type,
      subtype:      comp.subtype ?? null,
      checks,
      status:       _worstStatus(checks),
      faultKA,
      clearingTimeS: clearing.seconds,
    });
  }

  // ── Evaluate cables, drawn on the one-line and in the cable schedule ─────
  const faultEnds = createCableFaultEnds({ components, cables, shortCircuit: sc, arcFlash: afMap });
  for (const comp of (components ?? [])) {
    if (comp.type !== 'cable') continue;

    const props = comp.props ?? {};
    const sizeStr  = props.size_awg_kcmil ?? props.conductor_size;
    const mm2      = numOrNull(props.conductor_mm2) ?? conductorSizeToMm2(sizeStr);
    const thermal  = _worstCableEnd(faultEnds.drawn(comp), mm2, cableDamageConstant(props, sizeStr), frequencyHz);
    results.push(_cableEntry(comp.id, tagOf(comp), props.cable_type, thermal));
  }

  for (const cable of (cables ?? [])) {
    const mm2     = numOrNull(cable.conductor_mm2) ?? conductorSizeToMm2(cable.conductor_size);
    const thermal = _worstCableEnd(faultEnds.scheduled(cable), mm2, cableDamageConstant(cable), frequencyHz);
    results.push(_cableEntry(
      cable.cable_id ?? cable.id ?? `cable-${results.length}`,
      cable.cable_tag ?? cable.tag ?? cable.cable_id ?? 'Cable',
      cable.cable_type,
      thermal,
    ));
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
      const notes   = checkNotes(checkName, result);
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

/** How one device by itself is rated, as the drawing would describe it. */
const SINGLE_DEVICES = Object.freeze({
  'ul489-breaker': { type: 'breaker', subtype: 'molded case' }, 'power-breaker': { type: 'breaker', subtype: 'power breaker' }, 'lv-fuse': { type: 'fuse', subtype: 'fuse' },
  'mv-breaker': { type: 'breaker', subtype: 'medium voltage' }, other: { type: 'switchboard', subtype: '' },
});

/**
 * The same checks for one item that is typed in and not drawn. A blank is null. A check nobody gave a rating for is left out.
 * @param {{ tag?: string, device?: string, faultKA: number|null, xr?: number|null, ratingKA?: number|null, withstandKA?: number|null, withstandCycles?: number|null, clearingTimeS?: number|null }} item
 * @returns {EvalEntry[]} one entry, for evaluationChecks() and the answer
 */
export function evaluateOneItem({ tag = '', device = 'ul489-breaker', faultKA, xr = null, ratingKA = null, withstandKA = null, withstandCycles = null, clearingTimeS = null }) {
  const component = SINGLE_DEVICES[device] ?? SINGLE_DEVICES.other;
  const duty = faultKA === null ? null : interruptingDuty({ threePhaseKA: faultKA, asymXR: xr }, { component, ratingKA, typed: true });
  const checks = {
    ...(ratingKA !== null || withstandKA === null ? { aic: { ...checkInterruptingRating(ratingKA, faultKA, duty), ..._note(duty?.note) } } : {}),
    ...(withstandKA !== null ? { withstand: checkWithstand(withstandKA, withstandCycles, faultKA, clearingTimeS) } : {}),
  };
  return [{ id: 'one-item', label: tag || 'This item', type: component.type, subtype: component.subtype || null, checks, status: _worstStatus(checks), faultKA, clearingTimeS }];
}

/**
 * Tags of the buses drawn on the one-line. They are not in the results, because no rating check applies to
 * a plain bus, so the pages name them instead of leaving them out without a word.
 * @param {any[]} components
 * @returns {string[]}
 */
export function uncheckedBuses(components) {
  return (components ?? [])
    .filter(comp => comp?.type === 'bus' && !ENCLOSURE_TYPES.has(comp.subtype))
    .map(comp => String(comp.props?.tag ?? comp.tag ?? comp.label ?? comp.id));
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

/** What people call it: a name or tag that somebody entered, and its id on the drawing only when there is none. */
function tagOf(comp) {
  return [comp.props?.name, comp.props?.tag, comp.ref, comp.tag, comp.label, comp.id].map(name => String(name ?? '').trim()).find(Boolean) ?? '';
}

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

function _cableEntry(id, label, subtype, thermal) {
  const checks = { thermal };
  return {
    id, label, type: 'cable', subtype: subtype ?? null, checks,
    status: _worstStatus(checks), faultKA: thermal.faultKA, clearingTimeS: thermal.clearingTimeS,
  };
}

/** The check at the end of the cable that comes out worst. */
function _worstCableEnd(ends, mm2, damage, frequencyHz) {
  const order = [EVAL_STATUS.FAIL, EVAL_STATUS.INCOMPLETE, EVAL_STATUS.PASS];
  return ends
    .map(end => {
      const check = checkCableThermalDuty(mm2, damage.k, end.faultKA, end.seconds, { sharedBy: end.sharedBy, frequencyHz });
      return { ...check, ..._note(_cableNote(end, damage, check)) };
    })
    .sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status)
      || (b.minMm2 ?? 0) - (a.minMm2 ?? 0)
      || (b.faultKA ?? 0) - (a.faultKA ?? 0))[0];
}

function _note(text) {
  return text ? { note: text } : {};
}

/** Says which fault is checked, and when the insulation, and so the damage temperature, had to be assumed. */
function _cableNote(clearing, damage, check) {
  const fast = check.asymmetryFactor ? `The device clears within one cycle, so the current counts ${check.asymmetryFactor} times.` : '';
  return [clearing.note, fast, damage.insulationAssumed ? 'Insulation type not entered or not recognised: the thermoplastic limit of 150 °C is used.' : ''].filter(Boolean).join(' ');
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
    if (entered) candidates.push({ ratingKA: entered, cycles: enteredValues(comp, WITHSTAND_CYCLES_FIELDS)[0] ?? null });
  }
  const linked = device ? deviceWithstand(device, systemKV) : null;
  if (linked) candidates.push({ ratingKA: linked.ratingKA, cycles: linked.cycles ?? null });
  // Ratings with different durations are compared by the energy they allow (I²t).
  // One with no duration is known only by its current, so the lowest current decides then.
  const known = candidates.every(item => item.cycles);
  const energy = item => item.ratingKA ** 2 * (known ? item.cycles : 1);
  return candidates.sort((a, b) => energy(a) - energy(b))[0] ?? { ratingKA: null, cycles: null };
}

/**
 * Peak and momentary checks. Each is added only where its rating is known, except on a breaker above 1 kV,
 * which always has a closing and latching duty.
 */
function _firstCycleChecks(comp, device, compSc, breaker, voltageGap) {
  const peak = peakRating(comp, device, breaker);
  const momentaryKA = enteredValues(comp, MOMENTARY_RATING_FIELDS)[0] ?? null;
  const check = (ratingKA, basis, coveredXR, note) => {
    const result = checkFirstCycle(ratingKA, compSc, basis, coveredXR);
    return _withVoltageGap({ ...result, ..._note([note, result.note].filter(Boolean).join(' ')) }, voltageGap);
  };
  return {
    ...(peak.ratingKA != null || breaker.mediumVoltageBreaker ? { peak: check(peak.ratingKA, 'peak', peak.coveredXR, peak.note) } : {}),
    ...(momentaryKA != null ? { momentary: check(momentaryKA, 'rms', null, '') } : {}),
  };
}

/** A pass on a rating that does not hold at this voltage is not a pass. A failure stays one. */
function _withVoltageGap(result, voltageGap) {
  if (!voltageGap || result.status !== EVAL_STATUS.PASS) return result;
  return { ...result, status: EVAL_STATUS.INCOMPLETE, voltageGap: true, note: [voltageGap, result.note].filter(Boolean).join(' ') };
}

function _checkRatingStr(checkName, result) {
  if (checkName === 'aic')      return result.ratingKA      != null ? String(result.ratingKA)   : '';
  if (checkName === 'peak' || checkName === 'momentary') return result.ratingKA != null ? String(result.ratingKA) : '';
  if (checkName === 'withstand') return result.ratingKA     != null ? String(result.ratingKA)   : '';
  if (checkName === 'sccr')      return result.sccrKA       != null ? String(result.sccrKA)     : '';
  if (checkName === 'thermal')   return result.actualMm2    != null ? `${result.actualMm2} mm²` : '';
  return '';
}
