// @ts-check
/**
 * Design Rule Checker (DRC) — Electrical Cable Routing Validation
 *
 * Runs a post-routing validation pass and reports violations at three severity
 * levels: ERROR, WARNING, and INFO.
 *
 * Rules implemented:
 *   DRC-01  NEC 392.22(A)  — Selected multiconductor tray-fill arrangement
 *   DRC-02  NEC 392.6(H)   — Voltage-class segregation (mixed cable groups)
 *   DRC-03  NEC 392.80(A)(1)(a); Table 310.15(C)(1) — Cable in tray exceeds adjusted ampacity
 *   DRC-04  NEC 250.122    — Power cables have no EGC, or selected EGC is undersized
 *   DRC-05  (advisory)     — Cables with no assigned route (unrouted cables)
 *   DRC-06  TIA-568.0-D §4.5 — Structured cabling (Data/Fiber) shares tray with Power cables
 *   DRC-07  NEC 310.10(H) — Parallel conductor requirements (min size, equal length)
 *   DRC-08  NEC 500/IEC 60079 — Equipment Ex protection type or T-rating incompatible with classified area
 *   DRC-09  NEC 240.4 / 240.6(A) — Conductor OCPD protection screening
 *   DRC-10  NEC Chapter 9 Table 1 / Informative Annex C - Conduit fill screening
 *
 * @module designRuleChecker
 */

import {
  evaluateConduitFill,
  recordId,
} from './conduitFill.mjs';
import { assignConduitCables, ductbanksWithoutConduit } from './conduitCableAssignments.mjs';
import {
  NEC_AMPACITY_TABLE,
  bundlingFactor,
  inferTerminalTempRating,
  nextStandardOcpd,
  normalizeConductorMaterial,
  normalizeTemperatureRating,
  ocpdProtectsAmpacity,
  selectConductorSize,
  smallConductorMaxOcpd,
  tableAmpacity,
} from './autoSize.mjs';
import { EGC_SIZE_FIELDS, conductorCircularMils, proportionalEgcSize, requiredEgcSize } from './egcSizing.mjs';
import { cableLengthFt, cableRunCount } from './cableScheduleFields.mjs';
import { isAluminumName } from './conductorData.mjs';
import { getCableAssignedRacewayIds } from './scheduleWorkflow.mjs';
import { addToGroup } from '../utils/addToGroup.mjs';
import { awgSizeProblem, conductorMaterialOf, conductorSizeLabel, parseConductorSize } from '../utils/conductorSize.mjs';
import { collectMotorTags, isMotorCircuitCable } from './motorCircuit.mjs';
import { createConduitConductorCounter } from './conduitConductorCount.mjs';
import { calculateInstalledAmpacity } from '../sizing.js';
import { collectRacewayOptions } from '../src/cable-schedule/optionModel.js';
import { INSULATION_TEMP_LIMIT } from '../src/cable-schedule/scheduleConfig.js';
import { cableGroupKey } from './cableGroups.mjs';
import { checkedCountText, createRuleCoverage, DRC_RULE_STATUS_TEXT, overallCoverage, summarizeRuleCoverage } from './designRuleCoverage.mjs';
import { evaluateTrayFill, evaluateTrayFillWithCompartments, summarizeTrayFillResult, trayFillTableReference, trayInsideWidthIn, traySlotCount, trayUsableDepthIn } from './trayFill.mjs';

// ---------------------------------------------------------------------------
// Severity constants
// ---------------------------------------------------------------------------
export const DRC_SEVERITY = Object.freeze({
  ERROR:   'error',    // Code violation — must resolve before construction
  WARNING: 'warning',  // Code advisory or best-practice concern
  INFO:    'info',     // Informational / optimization opportunity
});

// ---------------------------------------------------------------------------
// Aggregate-fill fallback used only when cable-level Article 392 inputs are
// unavailable. This is a project capacity screen, not an NEC compliance rule.
// ---------------------------------------------------------------------------
const DEFAULT_TRAY_CAPACITY_SCREENING_LIMIT = 0.40;

// ---------------------------------------------------------------------------
// NEC 392.80(A)(1)(a) — Multiconductor cables in cable tray
//   The Table 310.15(C)(1) adjustment factors apply only to multiconductor
//   cables with more than three current-carrying conductors, and the
//   adjustment is limited to the number of current-carrying conductors in the
//   cable, not the number of conductors in the tray. The factor table itself
//   (4–6 → 0.80 … 41+ → 0.35) is shared with autoSize.mjs via bundlingFactor().
// ---------------------------------------------------------------------------
const AMPACITY_REFERENCE = 'NEC 392.80(A)(1)(a); Table 310.15(C)(1)';

// Load-current fields read in priority order. `est_load` is the Cable Schedule
// "Est Load (A)" column; `load_amps` is written by workflow automation.
const DESIGN_CURRENT_FIELDS = ['design_current', 'load_amps', 'est_load'];

/** @typedef {{ amps: number, highestAmps: number, source: string, feeds: number }} CurrentOnFile `feeds`: how many loads were added up, `highestAmps`: with all single-phase ones on one phase */

// DRC-03 baseline: the shared NEC Table 310.16 75 °C column (tableAmpacity in
// autoSize.mjs) for the cable's conductor material, used when the cable
// record has no explicit ampacity.
const BASELINE_AMPACITY_TEMP_C = 75;
/** Ambient temperature that NEC Table 310.16 is for. */
const TABLE_AMBIENT_C = 30;

const EGC_MATERIAL_FIELDS = [
  'ground_material',
  'egc_material',
  'ground_conductor_material',
  'grounding_conductor_material',
  'equipment_grounding_conductor_material',
];

const OCPD_RATING_FIELDS = [
  'ocpd_rating',
  'ocpd_amps',
  'ocpd_size',
  'ocpdRating',
  'breaker_size',
  'breaker_amps',
  'breakerAmps',
  'fuse_size',
  'fuse_amps',
  'fuseAmps',
  'protective_device_rating',
  'protectiveDeviceRating',
  'protection_amps',
  'protection_size',
  'overcurrent_device_rating',
  'overcurrent_protection_amps',
  'max_ocpd',
  'maxOcpd',
  'mocp',
];

const CONDUCTOR_SIZE_FIELDS = [
  'conductor_size',
  'conductorSize',
  'cable_size',
  'wire_size',
  'conductor',
  'size',
  'awg',
];

const CONDUCTOR_MATERIAL_FIELDS = [
  'conductor_material',
  'conductorMaterial',
  'material',
  'phase_conductor_material',
  'phaseConductorMaterial',
  'wire_material',
];

const TERMINAL_TEMP_FIELDS = [
  'terminal_temp_rating',
  'terminalTempRating',
  'terminal_rating',
  'termination_temp_rating',
  'terminationTempRating',
  'equipment_terminal_temp',
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Return the tray fill percentage (0–100) for a tray.
 *
 * @param {object} tray  Raceway schedule row.
 * @param {number} [fillInSqIn]  Override for current fill area (sq in).
 *   If omitted the tray's stored `current_fill` field is used.
 * @returns {number|null}  Fill percentage, or null if dimensions are unknown.
 */
export function trayFillPercent(tray, fillInSqIn) {
  const width = trayInsideWidthIn(tray) || 0;
  const depth = trayUsableDepthIn(tray) || 0;
  if (width <= 0 || depth <= 0) return null;
  const numSlots = Math.max(1, parseInt(tray.num_slots) || 1);
  const totalArea = (width * depth) / numSlots;
  const fill = fillInSqIn !== undefined ? fillInSqIn : (parseFloat(tray.current_fill) || 0);
  return (fill / totalArea) * 100;
}

/**
 * Return the fill percentage (0–100) for a single slot of a multi-compartment tray.
 *
 * @param {object} tray        Raceway schedule row (must have width/height dimensions).
 * @param {number} slotIndex   Zero-based slot index.
 * @param {number} slotFillSqIn  Current fill area for this slot in square inches.
 * @returns {number|null}  Fill percentage, or null if dimensions are unknown.
 */
export function traySlotFillPercent(tray, slotIndex, slotFillSqIn) {
  const width = trayInsideWidthIn(tray) || 0;
  const depth = trayUsableDepthIn(tray) || 0;
  if (width <= 0 || depth <= 0) return null;
  const numSlots = Math.max(1, parseInt(tray.num_slots) || 1);
  if (slotIndex < 0 || slotIndex >= numSlots) return null;
  const slotArea = (width * depth) / numSlots;
  return (slotFillSqIn / slotArea) * 100;
}

function parseSlotGroupAssignments(rawSlotGroups, slotGroupsMap, numSlots) {
  const assignments = new Map();
  const addAssignment = (slotKey, groupValue) => {
    const slotIndex = Number.parseInt(String(slotKey), 10);
    const group = cableGroupKey(groupValue);
    if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex >= numSlots || !group) return false;
    // A group may have more than one slot.
    assignments.set(group, (assignments.get(group) ?? new Set()).add(slotIndex));
    return true;
  };

  const applyEntries = (entries) => {
    for (const [slotKey, groupValue] of entries) {
      if (!addAssignment(slotKey, groupValue)) return false;
    }
    return true;
  };

  if (rawSlotGroups) {
    try {
      const parsed = typeof rawSlotGroups === 'string' ? JSON.parse(rawSlotGroups) : rawSlotGroups;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
      if (!applyEntries(Object.entries(parsed))) return null;
      return assignments;
    } catch {
      return null;
    }
  }

  if (slotGroupsMap instanceof Map) {
    if (!applyEntries(slotGroupsMap.entries())) return null;
    return assignments;
  }

  return null;
}

function cableSlotIndex(cable) {
  const raw = cable.slot_index ?? cable.slotIndex ?? cable.tray_slot;
  if (raw === undefined || raw === null || raw === '') return null;
  const parsed = Number.parseInt(String(raw), 10);
  return Number.isInteger(parsed) ? parsed : null;
}

/**
 * Number of current-carrying conductors in one multiconductor cable. The
 * schedule records the equipment grounding conductor separately
 * (`ground_size`), so the `conductors` count is treated as the CCC count.
 * Parallel sets are separate cables and do not multiply this count.
 * @param {object} cable
 * @returns {number}
 */
function cableCurrentCarryingConductors(cable) {
  const count = Number.parseInt(cable.conductors, 10);
  if (Number.isFinite(count) && count > 0) return count;
  return parseConductorSize(firstDefinedText(cable, CONDUCTOR_SIZE_FIELDS)).conductors || 3;
}

/**
 * NEC 392.80(A)(1)(a) adjustment factor for a multiconductor cable in tray:
 * 1.0 for three or fewer current-carrying conductors, otherwise the Table
 * 310.15(C)(1) factor for the cable's own CCC count.
 * @param {number} cccCount
 * @returns {number}
 */
function cableTrayAdjustmentFactor(cccCount) {
  return cccCount > 3 ? bundlingFactor(cccCount) : 1.0;
}

/**
 * First finite, positive load current from design_current, load_amps, est_load.
 * @param {object} cable
 * @returns {number|null}
 */
function cableDesignCurrent(cable) {
  for (const field of DESIGN_CURRENT_FIELDS) {
    const value = cable[field];
    if (value === null || value === undefined || value === '') continue;
    const amps = typeof value === 'number' ? value : Number.parseFloat(String(value).trim());
    if (Number.isFinite(amps) && amps > 0) return amps;
  }
  return null;
}

/**
 * Baseline NEC Table 310.16 75 °C ampacity for the cable's conductor size and
 * material. Returns null when the size is missing or not a Table 310.16 size,
 * or the table has no value for that material (e.g. #14 AWG aluminum).
 * @param {object} cable
 * @returns {number|null}
 */
function baselineAmpacity(cable) {
  const size = normalizeConductorSize(firstDefinedText(cable, CONDUCTOR_SIZE_FIELDS));
  if (!size) return null;
  return tableAmpacity(size, cableConductorMaterial(cable), BASELINE_AMPACITY_TEMP_C);
}

function firstDefinedText(record, fields) {
  for (const field of fields) {
    const value = record[field];
    if (value == null) continue;
    const text = String(value).trim();
    if (text) return text;
  }
  return '';
}

function parsePositiveNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? value : null;
  const text = String(value ?? '').trim();
  if (!text) return null;
  const direct = Number.parseFloat(text);
  if (Number.isFinite(direct) && direct > 0) return direct;
  const match = text.match(/(\d+(?:\.\d+)?)/);
  if (!match) return null;
  const parsed = Number.parseFloat(match[1]);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/** Sizes with a row in NEC Table 310.16. */
const TABLE_310_16_SIZES = new Set(NEC_AMPACITY_TABLE.map(row => row.size));

/** The Table 310.16 name of a size however it is written, or null when the table has no such size. */
function normalizeConductorSize(value) {
  const label = conductorSizeLabel(value);
  return TABLE_310_16_SIZES.has(label) ? label : null;
}

function cableEgcMaterial(cable) {
  const text = conductorMaterialOf(firstDefinedText(cable, EGC_MATERIAL_FIELDS), firstDefinedText(cable, EGC_SIZE_FIELDS)).toLowerCase();
  if (!text || /\bcu\b|copper/.test(text) && !/clad/.test(text)) return 'copper';
  // Table 250.122 has one column for aluminum and copper-clad aluminum.
  return isAluminumName(text) || /clad/.test(text) ? 'aluminum' : text;
}

function cableOcpdRating(cable) {
  for (const field of OCPD_RATING_FIELDS) {
    const rating = parsePositiveNumber(cable[field]);
    if (rating) return rating;
  }
  return null;
}

/**
 * The smallest phase conductor the circuit needs before any increase for voltage drop:
 * for a motor with a known load 125% of it (NEC 430.22), otherwise an ampacity of at least the OCPD
 * rating. The row's own ambient and conductor count are applied, since 250.122(B) leaves
 * increases for those out. Null when there is not enough on the row to tell.
 * @param {object} cable
 * @param {number} ocpdRating
 * @param {Set<string>} [motorTags]
 * @returns {string|null}
 */
function minimumPhaseConductor(cable, ocpdRating, motorTags) {
  const motor = isMotorCircuitCable(cable, motorTags);
  const sets = cableRunCount(cable);
  const load = cableDesignCurrent(cable);
  // Without a load the breaker stands in, which asks for the larger minimum.
  const required = motor && load ? load * 1.25 : Math.max(ocpdRating, load || 0);
  const ambient = Number.parseFloat(cable.ambient_temp);
  const selected = selectConductorSize(required / sets, cableConductorMaterial(cable), normalizeTemperatureRating(cable.insulation_rating, 90), {
    ambientTempC: Number.isFinite(ambient) ? ambient : 30,
    bundledConductors: cableCurrentCarryingConductors(cable),
    terminalTempRating: motor && load
      ? cableTerminalTempRating(cable, required)
      : cableTerminalTempRating(cable, ocpdRating),
    minimumSize: sets > 1 ? '1/0 AWG' : null,
  });
  return selected?.size ?? null;
}

function cableConductorMaterial(cable) {
  return normalizeConductorMaterial(conductorMaterialOf(
    firstDefinedText(cable, CONDUCTOR_MATERIAL_FIELDS),
    firstDefinedText(cable, CONDUCTOR_SIZE_FIELDS)
  ));
}

function cableTerminalTempRating(cable, ocpdRating) {
  const text = firstDefinedText(cable, TERMINAL_TEMP_FIELDS);
  if (text) return normalizeTemperatureRating(text, inferTerminalTempRating({ requiredOcpd: ocpdRating }));
  return inferTerminalTempRating({ requiredOcpd: ocpdRating });
}

function hasCircuitSpecificOcpdAllowance(cable) {
  const text = [
    cable.circuit_type,
    cable.load_type,
    cable.service_description,
    cable.notes,
    cable.engineer_note,
  ].map(value => String(value ?? '').toLowerCase()).join(' ');
  return /\b(motor|hvac|air conditioning|refrigeration|transformer|tap)\b/.test(text);
}

function normalizedCableType(cable) {
  return (cable.cable_type ?? cable.type ?? '').toLowerCase();
}

// Types whose conductors carry no load. Any other name counts as power, also ones from imported files such as
// "VFD Power" or "MV Power", so that a name the app does not know is never left out of the power cable rules.
const NON_POWER_TYPE = /control|signal|instrument|comm|data|fib(er|re)|coax|telephone|alarm|thermocouple|ground|bonding/;

export function isPowerCable(cable) {
  const cableType = normalizedCableType(cable).trim();
  return /power|pwr/.test(cableType) || !NON_POWER_TYPE.test(cableType);
}

// ---------------------------------------------------------------------------
// Rule implementations
// ---------------------------------------------------------------------------

function aggregateTrayFillFinding(tray, pct, limit, location = tray.tray_id, detail = '') {
  if (pct / 100 <= limit * 0.9) return null;
  const overTarget = pct / 100 > limit;
  return {
    ruleId: 'DRC-01',
    severity: DRC_SEVERITY.WARNING,
    location,
    message: overTarget
      ? `Aggregate tray fill ${pct.toFixed(1)} % exceeds the ${(limit * 100).toFixed(0)} % project screening target; cable-level Article 392 inputs are required before reporting a selected-rule result.`
      : `Aggregate tray fill ${pct.toFixed(1)} % is within 10 % of the ${(limit * 100).toFixed(0)} % project screening target; cable-level Article 392 inputs are required before reporting a selected-rule result.`,
    detail,
    reference: 'Project tray-capacity screen; not an Article 392 arrangement determination',
    remediation: 'Load assigned cables with conductor count, conductor size, cable outside diameter, and tray construction so the selected NEC 2023 Article 392 evaluator can run.',
  };
}

function article392Finding(tray, result, location = tray.tray_id) {
  const tableReference = trayFillTableReference(result);
  const reference = `NFPA 70 (NEC) 2023 ${result.clause}${tableReference ? `, ${tableReference}` : ''}`;
  if (result.status === 'fail') {
    return {
      ruleId: 'DRC-01',
      severity: DRC_SEVERITY.ERROR,
      location,
      message: `Selected Article 392 tray-fill check exceeds the applicable allowance: ${summarizeTrayFillResult(result)}`,
      detail: `Arrangement: ${result.arrangement}. Inside width: ${result.widthIn} in; construction: ${result.construction}.`,
      reference,
      remediation: 'Reduce assigned cable quantity, use a wider applicable tray, separate cable groups into a verified compartment, or reroute cables and rerun the selected Article 392 check.',
    };
  }
  if (result.status === 'pass' && result.utilizationPercent > 90) {
    return {
      nearLimit: true,
      ruleId: 'DRC-01',
      severity: DRC_SEVERITY.WARNING,
      location,
      message: `Selected Article 392 tray-fill check is within 10 % of its allowance: ${summarizeTrayFillResult(result)}`,
      detail: `Arrangement: ${result.arrangement}. Inside width: ${result.widthIn} in; construction: ${result.construction}.`,
      reference,
      remediation: 'Review future capacity and verify installed cable dimensions before adding cables to this tray section.',
    };
  }
  if (result.status === 'incomplete' || result.status === 'screening') {
    return {
      notEvaluated: true,
      ruleId: 'DRC-01',
      severity: DRC_SEVERITY.WARNING,
      location,
      message: summarizeTrayFillResult(result),
      detail: `No selected Article 392 pass is reported for arrangement "${result.arrangement}".`,
      reference,
      remediation: 'Complete the missing cable/tray inputs or use the governing single-conductor, mixed-voltage, manufacturer, and AHJ basis applicable to the installation.',
    };
  }
  return null;
}

function trackTrayFill(track, location, result, trayId) {
  if (result.status === 'pass' || result.status === 'fail') track.check('DRC-01', location, trayId);
  else track.miss('DRC-01', location, 'cable or tray data is missing, or this arrangement is not covered', trayId);
}

/**
 * DRC-01 — selected NEC 2023 Article 392 check when cable inputs exist;
 * otherwise retain only a clearly labeled aggregate project-capacity screen.
 */
function checkTrayFill(trays, trayCableMap, options, track) {
  const limit = options.fillLimit ?? DEFAULT_TRAY_CAPACITY_SCREENING_LIMIT;
  /** @type {DrcFinding[]} */
  const findings = [];
  for (const tray of trays) {
    const trayId = String(tray.tray_id ?? tray.id ?? tray.tag ?? '').trim();
    const assignedCables = trayCableMap.get(trayId) ?? [];
    if (assignedCables.length > 0) {
      if (traySlotCount(tray) > 1) {
        // Shared with the Raceway Schedule, project report, and submittal so every
        // surface resolves compartments (slot index, slot-group label, zone) the same way.
        const compartmented = evaluateTrayFillWithCompartments(tray, assignedCables);
        if (compartmented.unresolvedCables?.length) {
          track.miss('DRC-01', trayId, 'some cables have no compartment');
          findings.push({
            notEvaluated: true,
            ruleId: 'DRC-01',
            severity: DRC_SEVERITY.WARNING,
            location: trayId,
            message: 'Compartmented tray fill is incomplete because one or more assigned cables do not resolve to a physical compartment.',
            detail: `No whole-tray average is substituted for the missing compartment assignment. Unassigned: ${compartmented.unresolvedCables.join(', ')}.`,
            reference: 'NFPA 70 (NEC) 2023 392.22(A)',
            remediation: 'Set each cable\'s zone (compartment number), slot index, or a cable group matching the tray\'s slot groups, then rerun the check.',
          });
          continue;
        }
        for (const compartment of compartmented.compartments || []) {
          const location = `${trayId} (${compartment.label})`;
          trackTrayFill(track, location, compartment.result, trayId);
          const finding = article392Finding(tray, compartment.result, location);
          if (finding) findings.push(finding);
        }
        continue;
      }

      const result = evaluateTrayFill(tray, assignedCables);
      trackTrayFill(track, trayId, result, trayId);
      const finding = article392Finding(tray, result, trayId);
      if (finding) findings.push(finding);
      continue;
    }

    // A typed fill area is only a capacity screen; NEC 392.22 needs the cables.
    if (hasEnteredFill(tray)) track.miss('DRC-01', trayId || '(no ID)', 'only a fill area is entered, not the cables');
    if (Array.isArray(tray.slotFills) && tray.slotFills.length > 1) {
      const numSlots = tray.slotFills.length;
      for (let index = 0; index < numSlots; index += 1) {
        const pct = traySlotFillPercent(tray, index, tray.slotFills[index]);
        if (pct === null) continue;
        const slotLabel = tray.slotGroups?.get?.(index) ?? `slot ${index + 1}`;
        const finding = aggregateTrayFillFinding(
          tray,
          pct,
          limit,
          `${trayId} (${slotLabel})`,
          `Slot ${index + 1} aggregate fill: ${tray.slotFills[index].toFixed(2)} in².`
        );
        if (finding) findings.push(finding);
      }
      continue;
    }

    const pct = trayFillPercent(tray);
    if (pct === null) continue;
    const finding = aggregateTrayFillFinding(
      tray,
      pct,
      limit,
      trayId,
      `Inside width: ${trayInsideWidthIn(tray) ?? '?'} in, depth: ${trayUsableDepthIn(tray) ?? '?'} in, aggregate fill: ${parseFloat(tray.current_fill).toFixed(2)} in².`
    );
    if (finding) findings.push(finding);
  }
  return findings;
}

/**
 * DRC-02 — Voltage-class segregation check.
 * Flags tray segments where cables from different cable groups share the same tray
 * without a physical divider being modelled.
 *
 * @param {object[]}                trays          Raceway schedule rows.
 * @param {Map<string, object[]>}   trayCableMap   Map of tray_id → cable objects.
 * @param {import('./designRuleCoverage.mjs').CoverageRecorder} track
 * @returns {DrcFinding[]}
 */
function checkSegregation(trays, trayCableMap, track) {
  /** @type {DrcFinding[]} */
  const findings = [];
  for (const tray of trays) {
    const cables = trayCableMap.get(tray.tray_id) ?? [];
    if (cables.length < 2) continue;

    // By comparison key, so "Power" and "POWER" are one group; shown as entered.
    const groupNames = new Map();
    cables.forEach(c => {
      const name = String(c.allowed_cable_group ?? c.cable_group ?? '').trim();
      if (name && !groupNames.has(cableGroupKey(name))) groupNames.set(cableGroupKey(name), name);
    });
    const groups = new Set(groupNames.keys());
    if (cables.some(c => !cableGroupKey(c.allowed_cable_group ?? c.cable_group))) {
      track.miss('DRC-02', String(tray.tray_id), 'some cables have no cable group');
    } else {
      track.check('DRC-02', String(tray.tray_id));
    }

    if (groups.size > 1) {
      const numSlots = Math.max(1, parseInt(tray.num_slots) || 1);
      if (numSlots > 1) {
        const assignments = parseSlotGroupAssignments(tray.slot_groups, tray.slotGroups, numSlots);
        if (assignments) {
          const groupsCovered = [...groups].every(group => assignments.has(group));
          const assignedSlots = [...groups].flatMap(group => [...(assignments.get(group) ?? [])]);
          const groupsSeparated = new Set(assignedSlots).size === assignedSlots.length;
          const cablesRespectAssignments = cables.every((cable) => {
            const group = cableGroupKey(cable.allowed_cable_group ?? cable.cable_group);
            if (!group || !assignments.has(group)) return true;
            const slotIndex = cableSlotIndex(cable);
            if (slotIndex === null) return true;
            return assignments.get(group).has(slotIndex);
          });
          if (groupsCovered && groupsSeparated && cablesRespectAssignments) continue;
        }
      }

      const trayGroup = (tray.allowed_cable_group ?? '').trim();
      findings.push({
        ruleId: 'DRC-02',
        severity: DRC_SEVERITY.ERROR,
        location: tray.tray_id,
        message:
          `Voltage segregation violation: cables from groups [${[...groupNames.values()].join(', ')}] ` +
          `share tray "${tray.tray_id}" (allowed group: "${trayGroup || 'any'}").`,
        detail:
          `Cables: ${cables.slice(0, 5).map(c => c.name ?? c.tag).join(', ')}` +
          (cables.length > 5 ? ` … +${cables.length - 5} more` : '.'),
        reference: 'NEC 392.6(H)',
        remediation: 'Assign each cable group to a dedicated tray, or install a listed metallic divider strip to physically separate voltage classes within the same tray.',
      });
    }
  }
  return findings;
}

/**
 * DRC-03 — Ampacity of multiconductor power cables installed in cable tray.
 * Per NEC 392.80(A)(1)(a), the Table 310.15(C)(1) adjustment applies only to
 * cables with more than three current-carrying conductors and is based on the
 * conductors in the cable itself, not the total in the tray. The adjusted
 * ampacity (rated or baseline Table 310.16 value × parallel sets × factor) is
 * compared against the cable's design current (design_current, load_amps, or
 * the schedule's est_load), or, where its row has none, with the one the project holds (`currents`).
 *
 * @param {object[]}                cables        Cable schedule rows.
 * @param {Map<string, object[]>}   trayCableMap  Map of tray_id → cable objects.
 * @param {import('./designRuleCoverage.mjs').CoverageRecorder} track
 * @param {Map<any, CurrentOnFile>}  currents      Currents of cables without one of their own.
 * @returns {DrcFinding[]}
 */
function checkAmpacity(cables, trayCableMap, track, currents) {
  /** @type {DrcFinding[]} */
  const findings = [];

  // Build a map of cable name → tray_ids containing that cable
  const cableTrayMap = new Map();
  for (const [trayId, cabs] of trayCableMap) {
    for (const c of cabs) {
      const key = c.name ?? c.tag;
      if (!key) continue;
      if (!cableTrayMap.has(key)) cableTrayMap.set(key, []);
      cableTrayMap.get(key).push(trayId);
    }
  }

  for (const [index, cable] of cables.entries()) {
    // Only check power cables (not control/signal — those are not ampacity-rated)
    if (!isPowerCable(cable)) continue;
    const name = cable.name ?? cable.tag;
    if (!name) {
      track.miss('DRC-03', `row ${index + 1}`, 'the cable has no tag');
      continue;
    }
    // This rule looks at trays only, so a cable in a conduit or with no raceway is not checked by it.
    if (!cableTrayMap.has(name)) {
      track.miss('DRC-03', String(name), 'not in a tray, so its ampacity is not checked here');
      continue;
    }
    const isHot = Number.parseFloat(cable.ambient_temp) > TABLE_AMBIENT_C;

    const ratedAmpacity =
      parseFloat(cable.ampacity) ||
      baselineAmpacity(cable) ||
      null;

    if (ratedAmpacity === null) {
      // Say so instead of passing silently when there is nothing to check.
      const sizeText = firstDefinedText(cable, CONDUCTOR_SIZE_FIELDS);
      const normalizedSize = normalizeConductorSize(sizeText);
      const reason = !sizeText
        ? 'no conductor size or ampacity is entered'
        : normalizedSize
          ? `NEC Table 310.16 has no 75 °C ${cableConductorMaterial(cable)} value for ${normalizedSize} and no ampacity is entered`
          : `conductor size "${sizeText}" is not a recognised NEC Table 310.16 size and no ampacity is entered`;
      for (const trayId of cableTrayMap.get(name) ?? []) {
        track.miss('DRC-03', `${name} @ ${trayId}`, 'no usable conductor size or ampacity');
        findings.push({
          notEvaluated: true,
          ruleId: 'DRC-03',
          severity: DRC_SEVERITY.INFO,
          location: `${name} @ ${trayId}`,
          message: `Ampacity of cable "${name}" not evaluated: ${reason}.`,
          detail: `Cable routed in tray "${trayId}".`,
          reference: AMPACITY_REFERENCE,
          remediation:
            'Enter the conductor size as AWG (for example "#4 AWG" or "4/0") or kcmil (for example "300 kcmil"), ' +
            'or enter the cable ampacity.',
        });
      }
      continue;
    }

    // Parallel sets multiply the effective ampacity (NEC 310.10(H)). Each
    // parallel cable is its own cable, so the per-cable CCC count is unchanged.
    const parallelCount = cableRunCount(cable);
    const aggregateAmpacity = ratedAmpacity * parallelCount;

    const cccCount = cableCurrentCarryingConductors(cable);
    const factor = cableTrayAdjustmentFactor(cccCount);
    const adjustedAmpacity = aggregateAmpacity * factor;
    const entered = cableDesignCurrent(cable);
    const onFile = entered === null ? currents.get(cable) : undefined;
    const designCurrent = entered ?? onFile?.amps ?? null;
    const parallelLabel = parallelCount > 1 ? ` (${parallelCount} × ${ratedAmpacity} A)` : '';
    const adjusted = factor < 1.0;
    // The Cable Schedule caps the same cable at its terminals, so the two figures differ. Each says what it rests on.
    const basis = parseFloat(cable.ampacity)
      ? `${ratedAmpacity} A is the ampacity entered for the cable.`
      : `${ratedAmpacity} A is from the ${BASELINE_AMPACITY_TEMP_C} °C column of NEC Table 310.16. The Cable Schedule can show less, because it also applies the limit of the terminals (NEC 110.14(C)).`;

    const trayIds = cableTrayMap.get(name) ?? [];
    for (const trayId of trayIds) {
      if (designCurrent === null) track.miss('DRC-03', `${name} @ ${trayId}`, 'no load current is entered');
      else if (isHot) track.miss('DRC-03', `${name} @ ${trayId}`, `ambient above ${TABLE_AMBIENT_C} °C, which this check does not correct for`);
      // A sum of loads has no demand factors in it and doesn't know the phase of each load. It passes a cable that
      // carries it with every single-phase load on one phase, and it never fails one.
      else if (onFile && onFile.highestAmps > adjustedAmpacity && !(onFile.feeds <= 1 && designCurrent > adjustedAmpacity)) track.miss('DRC-03', `${name} @ ${trayId}`, 'the loads it feeds may be more than it carries, depending on demand factors and phases');
      else track.check('DRC-03', `${name} @ ${trayId}`);
      if (onFile && onFile.feeds > 1 && designCurrent !== null && designCurrent > adjustedAmpacity) {
        findings.push({
          notEvaluated: true,
          ruleId: 'DRC-03',
          severity: DRC_SEVERITY.WARNING,
          location: `${name} @ ${trayId}`,
          message: `The ${onFile.feeds} loads fed through cable "${name}" add up to ${designCurrent} A at full load, more than its ampacity of ${adjustedAmpacity.toFixed(1)} A.`,
          detail: 'The sum has no demand factors in it, because the Cable Schedule has no load current for this cable.',
          reference: AMPACITY_REFERENCE,
          remediation: `Work out the feeder load and enter it as the Est Load of "${name}", or use a larger conductor.`,
        });
      } else if (designCurrent !== null && designCurrent > adjustedAmpacity) {
        findings.push({
          ruleId: 'DRC-03',
          severity: DRC_SEVERITY.ERROR,
          location: `${name} @ ${trayId}`,
          message:
            `Cable "${name}" design current ${designCurrent} A${onFile ? ` from the ${onFile.source}` : ''} exceeds ${adjusted ? 'adjusted ' : ''}ampacity ` +
            `${adjustedAmpacity.toFixed(1)} A (${aggregateAmpacity} A aggregate${parallelLabel}` +
            `${adjusted ? ` × ${factor} adjustment` : ''}).`,
          detail: adjusted
            ? `${cccCount} current-carrying conductors in cable → Table 310.15(C)(1) factor ${factor} ` +
              `(NEC 392.80(A)(1)(a)); cable routed in tray "${trayId}". ${basis}`
            : `${cccCount} current-carrying conductors in cable; NEC 392.80(A)(1)(a) applies no ` +
              `Table 310.15(C)(1) adjustment to cables with three or fewer. Cable routed in tray "${trayId}". ${basis}`,
          reference: AMPACITY_REFERENCE,
          remediation:
            `Upgrade the conductor to the next larger standard size, increase the number of parallel sets (NEC 310.10(H)), ` +
            `${adjusted ? 'use cables with fewer current-carrying conductors each, ' : ''}` +
            `or reduce the design load current for "${name}".`,
        });
      } else if (adjusted) {
        // Advisory: adjustment applied even though the design current is within limits
        findings.push({
          ruleId: 'DRC-03',
          severity: DRC_SEVERITY.INFO,
          location: `${name} @ ${trayId}`,
          message:
            `Ampacity adjustment applied: ${cccCount} current-carrying conductors in cable → factor ${factor} ` +
            `(NEC 392.80(A)(1)(a); Table 310.15(C)(1)). ` +
            `${aggregateAmpacity} A aggregate${parallelLabel} → ${adjustedAmpacity.toFixed(1)} A.`,
          detail:
            'The Conductors field is counted as current-carrying; a neutral that carries only the unbalanced ' +
            'current (NEC 310.15(E)) need not be counted, and equipment grounding conductors are recorded separately. ' + basis,
          reference: AMPACITY_REFERENCE,
          remediation:
            'No action required if the adjusted ampacity remains above the design current. Cables with three or ' +
            'fewer current-carrying conductors are not subject to this adjustment.',
        });
      }
    }
  }
  return findings;
}

// ---------------------------------------------------------------------------
// NEC 310.10(H)(1) — AWG sizes smaller than 1/0 AWG are too small for parallel
// conductor sets.  The metric threshold is 50 mm² (≈ 1/0 AWG).
// ---------------------------------------------------------------------------
/**
 * DRC-07 — NEC 310.10(H) parallel conductor requirements.
 * When a cable record specifies parallel_count > 1, validate:
 *   (a) Conductor size is at least 1/0 AWG (NEC 310.10(H)(1)).
 *   (b) A cable length is recorded so equal-length compliance can be verified.
 *
 * @param {object[]} cables  Cable schedule rows.
 * @param {import('./designRuleCoverage.mjs').CoverageRecorder} track
 * @returns {DrcFinding[]}
 */
function checkParallelConductors(cables, track) {
  /** @type {DrcFinding[]} */
  const findings = [];
  for (const cable of cables) {
    const name = cable.name ?? cable.tag;
    if (!name) continue;
    const parallelCount = cableRunCount(cable);
    if (parallelCount <= 1) continue;

    const size = conductorSizeLabel(firstDefinedText(cable, CONDUCTOR_SIZE_FIELDS));
    if (size) track.check('DRC-07', name);
    else track.miss('DRC-07', name, 'no usable conductor size');

    // (a) Minimum size check — AWG sizes below 1/0 AWG are not permitted
    if (size && conductorCircularMils(size) < conductorCircularMils('1/0 AWG')) {
      findings.push({
        ruleId: 'DRC-07',
        severity: DRC_SEVERITY.ERROR,
        location: name,
        message:
          `Cable "${name}" uses ${parallelCount} parallel sets of ${size}, ` +
          `but NEC 310.10(H)(1) requires each parallel conductor to be 1/0 AWG or larger.`,
        detail:
          `Conductor size "${size}" is below the NEC 310.10(H)(1) minimum of 1/0 AWG ` +
          `for parallel conductor sets.`,
        reference: 'NEC 310.10(H)(1)',
        remediation:
          `Upsize the conductor to at least 1/0 AWG, or redesign as a single larger conductor. ` +
          `Parallel sets are intended for large feeders where a single conductor of adequate ` +
          `ampacity is not available or practical.`,
      });
    }

    // (b) Length not recorded — cannot verify equal-length compliance
    if (!cableLengthFt(cable)) {
      findings.push({
        ruleId: 'DRC-07',
        severity: DRC_SEVERITY.WARNING,
        location: name,
        message:
          `Cable "${name}" has ${parallelCount} parallel sets but no length is recorded. ` +
          `NEC 310.10(H)(1) requires all parallel conductors in a set to be the same length.`,
        reference: 'NEC 310.10(H)(1)',
        remediation:
          `Enter the cable run length in the Cable Schedule. ` +
          `All ${parallelCount} parallel conductors must have the same length, conductor size, ` +
          `insulation type, and conductor material to ensure balanced current sharing.`,
      });
    }
  }
  return findings;
}

/**
 * DRC-04 — Grounding conductor check.
 * Power cables should have an equipment grounding conductor. If a power cable
 * record has no EGC defined, flag it. If the row also includes an OCPD rating,
 * screen the recorded copper or aluminum EGC size against NEC Table 250.122,
 * and against the 250.122(B) increase when the phase conductors are larger than
 * the circuit needs.
 *
 * @param {object[]} cables  Cable schedule rows.
 * @param {Set<string>|undefined} motorTags  Tags of the project's motors.
 * @param {import('./designRuleCoverage.mjs').CoverageRecorder} track
 * @returns {DrcFinding[]}
 */
function checkGrounding(cables, motorTags, track) {
  /** @type {DrcFinding[]} */
  const findings = [];
  for (const [index, cable] of cables.entries()) {
    const name = cable.name ?? cable.tag;
    if (!isPowerCable(cable)) continue;
    if (!name) {
      track.miss('DRC-04', `row ${index + 1}`, 'the cable has no tag');
      continue;
    }

    const egcRaw = firstDefinedText(cable, EGC_SIZE_FIELDS);
    const egcSize = conductorSizeLabel(egcRaw);
    if (egcRaw && !egcSize && !/^(?:yes|true|y|included|integral|sheath|armou?r|conduit|raceway|none|no|n\/?a|-)$/i.test(egcRaw)) {
      track.miss('DRC-04', name, 'the EGC size could not be read');
      findings.push({
        notEvaluated: true,
        ruleId: 'DRC-04',
        severity: DRC_SEVERITY.WARNING,
        location: name,
        message: `Power cable "${name}" EGC was not checked against NEC 250.122: ${awgSizeProblem(egcRaw)}.`,
        remediation: 'Enter the EGC as an AWG or kcmil size, for example "#6 AWG", in the Cable Schedule ground_size column.',
        reference: 'NEC 250.122',
      });
      continue;
    }
    const hasGround =
      Boolean(egcSize) ||
      String(cable.grounded ?? '').toLowerCase() === 'true' ||
      String(cable.includes_ground ?? '').toLowerCase() === 'true';

    if (!hasGround) {
      track.check('DRC-04', name);
      findings.push({
        ruleId: 'DRC-04',
        severity: DRC_SEVERITY.WARNING,
        location: name,
        message:
          `Power cable "${name}" has no grounding (EGC) conductor recorded. ` +
          `Verify NEC 250.122 compliance.`,
        remediation: `Add an equipment grounding conductor (EGC) sized per NEC Table 250.122 based on the OCPD rating for cable "${name}". Record the EGC size in the Cable Schedule ground_size column.`,
        reference: 'NEC 250.122',
      });
      continue;
    }

    const ocpdRating = cableOcpdRating(cable);
    const egcMaterial = cableEgcMaterial(cable);
    if (ocpdRating && egcMaterial !== 'copper' && egcMaterial !== 'aluminum') {
      track.miss('DRC-04', name, 'the EGC is not copper or aluminum');
      findings.push({
        notEvaluated: true,
        ruleId: 'DRC-04',
        severity: DRC_SEVERITY.WARNING,
        location: name,
        message:
          `Power cable "${name}" records a ${egcMaterial} EGC. ` +
          `NEC Table 250.122 lists copper and aluminum only, so its size was not checked.`,
        remediation:
          `Verify the EGC for cable "${name}" under NEC 250.118 and 250.122 ` +
          `and document the basis in the engineer note.`,
        reference: 'NEC 250.122',
      });
      continue;
    }

    const tableSize = requiredEgcSize(ocpdRating, egcMaterial === 'aluminum' ? 'aluminum' : 'copper');
    if (!egcSize || !ocpdRating) {
      track.miss('DRC-04', name, egcSize ? 'no breaker or fuse rating is entered' : 'no EGC size is entered');
      continue;
    }
    if (!tableSize) {
      track.miss('DRC-04', name, 'the breaker or fuse is above NEC Table 250.122');
      findings.push({
        notEvaluated: true,
        ruleId: 'DRC-04',
        severity: DRC_SEVERITY.WARNING,
        location: name,
        message: `Power cable "${name}" EGC was not checked: a ${ocpdRating} A OCPD is above NEC Table 250.122, which ends at 6000 A.`,
        remediation: 'Confirm the OCPD rating, or size the EGC for the available ground-fault current and note the basis.',
        reference: 'NEC 250.122',
      });
      continue;
    }
    track.check('DRC-04', name);
    // NEC 250.122(A): never required to be larger than the circuit conductors.
    const phaseSize = normalizeConductorSize(firstDefinedText(cable, CONDUCTOR_SIZE_FIELDS));
    const requiredSize = phaseSize && conductorCircularMils(phaseSize) < conductorCircularMils(tableSize)
      ? phaseSize
      : tableSize;

    if (conductorCircularMils(egcSize) < conductorCircularMils(requiredSize)) {
      findings.push({
        ruleId: 'DRC-04',
        severity: DRC_SEVERITY.ERROR,
        location: name,
        message:
          `Power cable "${name}" EGC ${egcSize} is smaller than the selected ` +
          `NEC 250.122 ${egcMaterial} EGC minimum of ${requiredSize} for a ${ocpdRating} A OCPD.`,
        detail:
          `Recorded EGC: ${egcSize}; OCPD rating: ${ocpdRating} A; ` +
          `selected ${egcMaterial} EGC minimum: ${requiredSize}.`,
        remediation:
          `Increase the recorded EGC to at least ${requiredSize} ${egcMaterial} for cable "${name}", ` +
          `or document the engineered basis for alternate conductor material, upsized phase ` +
          `conductors, parallel EGCs, or other NEC 250.122 conditions.`,
        reference: 'NEC 250.122',
      });
      continue;
    }

    if (egcMaterial === 'aluminum' && cableConductorMaterial(cable) === 'copper'
      && conductorCircularMils(egcSize) < conductorCircularMils(tableSize)) {
      // 250.122(A) compares sizes only, but aluminum of the same size carries less than the copper phases.
      findings.push({
        ruleId: 'DRC-04',
        severity: DRC_SEVERITY.WARNING,
        location: name,
        message:
          `Power cable "${name}" has an aluminum EGC of ${egcSize}, below the NEC Table 250.122 aluminum size of ${tableSize} ` +
          `for a ${ocpdRating} A OCPD. It is accepted only because it is as large as the ${phaseSize} copper phase conductors (250.122(A)).`,
        remediation: `Use ${tableSize} aluminum for the EGC of cable "${name}", or confirm that the smaller size is accepted.`,
        reference: 'NEC 250.122(A)',
      });
    }

    const minimumPhase = phaseSize ? minimumPhaseConductor(cable, ocpdRating, motorTags) : null;
    if (!phaseSize || !minimumPhase || conductorCircularMils(phaseSize) <= conductorCircularMils(minimumPhase)) continue;
    const increasedSize = proportionalEgcSize({ baseSize: requiredSize, fromSize: minimumPhase, toSize: phaseSize });
    if (!increasedSize || conductorCircularMils(egcSize) >= conductorCircularMils(increasedSize)) continue;
    findings.push({
      ruleId: 'DRC-04',
      severity: DRC_SEVERITY.WARNING,
      location: name,
      message:
        `Power cable "${name}" has ${phaseSize} phase conductors where ${minimumPhase} would carry the circuit, ` +
        `but its ${egcSize} EGC was not increased with them: NEC 250.122(B) calls for ${increasedSize}.`,
      detail:
        `Table 250.122 minimum ${requiredSize} for a ${ocpdRating} A OCPD × ${conductorCircularMils(phaseSize)} / ` +
        `${conductorCircularMils(minimumPhase)} circular mils.`,
      remediation:
        `Increase the EGC to ${increasedSize} ${egcMaterial} for cable "${name}". No increase is needed when the larger phase ` +
        `conductors are only for ambient temperature or conductor count (NEC 310.15(B), (C)); note that basis on the row.`,
      reference: 'NEC 250.122(B)',
    });
  }
  return findings;
}

/** Tags of the transformers in the Equipment List, for the conductors on their secondary side. @param {any[]} equipment */
function collectTransformerTags(equipment) {
  const isTransformer = item => /transformer|\bxfmr\b/i.test([item?.category, item?.subCategory, item?.type, item?.subtype].join(' '));
  return new Set((Array.isArray(equipment) ? equipment : []).filter(isTransformer)
    .flatMap(item => [item.tag, item.ref, item.id].map(value => String(value ?? '').trim().toLowerCase()).filter(Boolean)));
}

/**
 * The ampacity of a cable's conductors as installed, worked out as the Cable Schedule does: the Table 310.16 value
 * of the insulation, corrected for the ambient temperature (NEC 310.15(B)(1)) and the number of current-carrying
 * conductors in the cable or its conduit (310.15(C)(1)), and not above the terminal column (110.14(C)).
 * @param {any} cable
 * @param {string} conductorSize
 * @param {{ circuitAmps: number, countConductors: (cable: any) => { conductors: number, conduitId: string | null }, terminalTempRating?: number }} circuit
 *   `circuitAmps` chooses the terminal column where none is entered
 */
function installedAmpacity(cable, conductorSize, { circuitAmps, countConductors, terminalTempRating = cableTerminalTempRating(cable, circuitAmps) }) {
  /** @type {string[]} what was missing on the row and what was taken for it */
  const assumed = [];
  const material = /** @type {'copper' | 'aluminum'} */ (cableConductorMaterial(cable));
  const sets = cableRunCount(cable);
  const enteredRating = Number.parseFloat(cable.insulation_rating) || INSULATION_TEMP_LIMIT[String(cable.insulation_type ?? '').trim().toUpperCase()];
  if (!enteredRating) assumed.push(`no insulation is entered, so ${terminalTempRating} °C was taken`);
  const insulationRating = !enteredRating ? terminalTempRating : enteredRating >= 90 ? 90 : enteredRating >= 75 ? 75 : 60;
  const enteredAmbient = Number.parseFloat(cable.ambient_temp);
  if (!Number.isFinite(enteredAmbient)) assumed.push(`no ambient temperature is entered, so ${TABLE_AMBIENT_C} °C was taken`);
  const ambientC = Number.isFinite(enteredAmbient) ? enteredAmbient : TABLE_AMBIENT_C;
  const shared = countConductors(cable);
  const hasCount = Number.parseInt(cable.conductors, 10) > 0;
  // "4-#4 AWG" in the size field gives the count of a row that leaves Conductors blank.
  const inSize = hasCount ? 0 : parseConductorSize(firstDefinedText(cable, CONDUCTOR_SIZE_FIELDS)).conductors || 0;
  const conductors = Math.max(shared.conductors, inSize);
  if (!hasCount && !inSize) assumed.push(`no number of conductors is entered, so ${conductors} current-carrying were taken`);
  const installed = calculateInstalledAmpacity({
    conductor_size: conductorSize, conductor_material: material, parallel_count: sets,
    insulation_rating: insulationRating, terminal_temp_rating: terminalTempRating,
  }, { ambient: ambientC, conductors, motor: false });
  const terminalPerSet = tableAmpacity(conductorSize, material, Math.min(terminalTempRating, insulationRating));
  const total = installed ? Math.round(installed.total * 10) / 10 : null;
  const reasons = [
    ambientC > TABLE_AMBIENT_C ? `${ambientC} °C ambient` : '',
    conductors > 3 ? `${conductors} current-carrying conductors${shared.conduitId ? ` in conduit ${shared.conduitId}` : ''}` : '',
  ].filter(Boolean);
  const derated = total !== null && terminalPerSet !== null && total < terminalPerSet * sets - 0.05;
  return {
    total, sets, material, terminalTempRating, insulationRating, ambientC, assumed, derated,
    // The size is in the table, so only the ambient can be outside it.
    problem: terminalPerSet === null ? 'no ampacity for this conductor size' : total === null ? `no ampacity factor for ${ambientC} °C ambient` : '',
    basis: derated ? `after correction for ${reasons.join(' and ')} (${insulationRating} °C insulation)` : `at the ${terminalTempRating}C terminal column`,
  };
}

/**
 * A motor circuit's conductor against 125% of its load (NEC 430.22). The breaker says nothing about
 * it (NEC 240.4(G)), so without this a #14 on a 52 A motor would pass. With no load entered, only a
 * conductor that the breaker protects anyway is sure to be large enough.
 * @returns {{ findings: DrcFinding[], missed: string, assumed: string[] }}
 */
function motorConductorFindings(cable, name, conductorSize, load, ocpdRating, countConductors) {
  const required = load ? load * 1.25 : ocpdRating;
  const ampacity = installedAmpacity(cable, conductorSize, { circuitAmps: required, countConductors });
  const { total, sets, material, assumed } = ampacity;
  const smallLimit = load ? null : smallConductorMaxOcpd(conductorSize, material);
  const enough = total !== null && total >= required - 1e-9 && (smallLimit === null || ocpdRating <= smallLimit);
  if (enough) return { findings: [], missed: '', assumed };
  if (!load || total === null) {
    const missed = load ? ampacity.problem : 'no motor current is entered';
    return { missed, assumed, findings: [{
      notEvaluated: true,
      ruleId: 'DRC-09',
      severity: DRC_SEVERITY.WARNING,
      location: name,
      message: `Motor cable "${name}" was not checked: ${!load ? 'no load current is entered' : tableAmpacity(conductorSize, material, 75) === null ? `NEC Table 310.16 has no ${material} value for ${conductorSize}` : `there is ${ampacity.problem}`}.`,
      detail: 'A motor circuit conductor is sized on 125 % of the motor current, not on the breaker.',
      remediation: load ? 'Check the conductor size, material and ambient temperature.' : `Enter the motor current as Est Load (A) for cable "${name}".`,
      reference: 'NEC 430.22 / 240.4(G)',
    }] };
  }
  // Design B, C and D motors may use 75 °C terminals below 100 A (NEC 110.14(C)(1)(a)(4)), so only a
  // conductor that is too small at 75 °C as well is certainly wrong.
  const at75 = installedAmpacity(cable, conductorSize, { circuitAmps: required, countConductors, terminalTempRating: 75 }).total ?? 0;
  return { missed: '', assumed, findings: [{
    ruleId: 'DRC-09',
    severity: at75 < required - 1e-9 ? DRC_SEVERITY.ERROR : DRC_SEVERITY.WARNING,
    location: name,
    message:
      `Motor cable "${name}" ${sets > 1 ? `${sets} sets of ` : ''}${conductorSize} ${material} has ${total} A ampacity ` +
      `${ampacity.basis}, below 125 % of its ${load} A load (${Math.round(required * 10) / 10} A).`,
    remediation: ampacity.derated
      ? `Use a larger conductor for cable "${name}", or fewer conductors in its conduit.`
      : `Use a larger conductor for cable "${name}", or enter the terminal temperature rating if the terminals are marked for a higher one.`,
    reference: ampacity.derated ? 'NEC 430.22 / 310.15(B), (C)' : 'NEC 430.22 / 110.14(C)',
  }] };
}

/**
 * DRC-09 — Conductor overcurrent protection screening.
 * Screens the selected phase conductor size against small-conductor limits,
 * standard OCPD ratings, and the ampacity as installed (ambient temperature,
 * conductor count and terminal temperature). What a row leaves out is assumed
 * and named. This is intentionally conservative because Article 240 includes
 * next-size, motor, tap, and equipment-specific rules that still require review.
 *
 * @param {object[]} cables  Cable schedule rows.
 * @param {Set<string>|undefined} motorTags  Tags of the project's motors.
 * @param {Set<string>} transformerTags  Tags of the project's transformers.
 * @param {(cable: any) => { conductors: number, conduitId: string | null }} countConductors  Current-carrying conductors to adjust for.
 * @param {import('./designRuleCoverage.mjs').CoverageRecorder} track
 * @returns {DrcFinding[]}
 */
function checkOcpdProtection(cables, motorTags, transformerTags, countConductors, track) {
  /** @type {DrcFinding[]} */
  const findings = [];
  for (const [index, cable] of cables.entries()) {
    const name = cable.name ?? cable.tag;
    if (!isPowerCable(cable)) continue;
    if (!name) {
      track.miss('DRC-09', `row ${index + 1}`, 'the cable has no tag');
      continue;
    }

    const ocpdRating = cableOcpdRating(cable);
    if (!ocpdRating) {
      track.miss('DRC-09', name, 'no breaker or fuse rating is entered');
      continue;
    }

    const sizeText = firstDefinedText(cable, CONDUCTOR_SIZE_FIELDS);
    const conductorSize = normalizeConductorSize(sizeText);
    if (!conductorSize) {
      track.miss('DRC-09', name, 'no usable conductor size');
      const problem = sizeText ? awgSizeProblem(sizeText) || `NEC Table 310.16 has no row for ${conductorSizeLabel(sizeText)}` : 'no conductor size is entered';
      findings.push({
        notEvaluated: true,
        ruleId: 'DRC-09',
        severity: DRC_SEVERITY.WARNING,
        location: name,
        message: `Cable "${name}" was not checked against its ${ocpdRating} A OCPD: ${problem}.`,
        remediation: 'Enter the conductor size as AWG (for example "#4 AWG") or kcmil (for example "300 kcmil").',
        reference: 'NEC 240.4',
      });
      continue;
    }

    track.check('DRC-09', name);
    const standardOcpd = nextStandardOcpd(ocpdRating);
    if (standardOcpd !== ocpdRating) {
      findings.push({
        ruleId: 'DRC-09',
        severity: DRC_SEVERITY.WARNING,
        location: name,
        message:
          `Cable "${name}" uses ${ocpdRating} A OCPD, which is not listed in the selected NEC 240.6(A) standard rating table.`,
        detail: standardOcpd
          ? `Next higher selected standard rating is ${standardOcpd} A.`
          : 'The OCPD rating is above the selected standard rating range used by this checker.',
        remediation:
          `Verify the protective device for cable "${name}" is a listed standard ampere rating ` +
          `or document the engineered basis for the selected rating.`,
        reference: 'NEC 240.6(A)',
      });
    }

    // NEC 240.4(G): a motor circuit's breaker is sized by 430.52, not by the conductor.
    if (isMotorCircuitCable(cable, motorTags)) {
      const load = cableDesignCurrent(cable);
      const motor = motorConductorFindings(cable, name, conductorSize, load, ocpdRating, countConductors);
      if (motor.missed) track.miss('DRC-09', name, motor.missed);
      motor.assumed.forEach(assumption => track.assume('DRC-09', name, assumption));
      findings.push(...motor.findings);
      const limit = load ? nextStandardOcpd(load * 2.5) : null;
      if (limit !== null && ocpdRating > limit) {
        findings.push({
          ruleId: 'DRC-09',
          severity: DRC_SEVERITY.WARNING,
          location: name,
          message:
            `Motor cable "${name}" has a ${ocpdRating} A OCPD, above 250 % of its ${load} A load (${limit} A).`,
          detail: 'NEC Table 430.52 allows 250 % for an inverse-time breaker; other device types and the 430.52(C)(1) exceptions differ.',
          remediation: `Confirm the device type and the NEC 430.52(C)(1) basis for cable "${name}", or lower the OCPD.`,
          reference: 'NEC 430.52',
        });
      }
      continue;
    }

    // Parallel sets share the circuit, so the OCPD is compared with all of them (NEC 310.10(G)).
    const ampacity = installedAmpacity(cable, conductorSize, { circuitAmps: ocpdRating, countConductors });
    const { total, sets, material, terminalTempRating } = ampacity;
    const smallConductorMax = smallConductorMaxOcpd(conductorSize, material);
    ampacity.assumed.forEach(assumption => track.assume('DRC-09', name, assumption));

    if (smallConductorMax !== null && ocpdRating > smallConductorMax) {
      const hasAllowanceCue = hasCircuitSpecificOcpdAllowance(cable);
      findings.push({
        ruleId: 'DRC-09',
        severity: hasAllowanceCue ? DRC_SEVERITY.WARNING : DRC_SEVERITY.ERROR,
        location: name,
        message:
          `Cable "${name}" ${conductorSize} ${material} is protected at ${ocpdRating} A, ` +
          `above the selected NEC 240.4(D) small-conductor maximum of ${smallConductorMax} A.`,
        remediation:
          hasAllowanceCue
            ? `Document the applicable NEC Article 240/430/440/450 exception basis for cable "${name}", ` +
              `or lower the OCPD/upsize the phase conductor if no circuit-specific allowance applies.`
            : `Lower the OCPD to ${smallConductorMax} A or less, upsize the phase conductor, ` +
              `or document the applicable NEC exception if this is a motor, HVAC, tap, or other special circuit.`,
        reference: 'NEC 240.4(D)',
      });
      continue;
    }

    if (total === null) {
      track.miss('DRC-09', name, ampacity.problem);
      if (ampacity.problem.includes('ambient')) {
        findings.push({
          notEvaluated: true,
          ruleId: 'DRC-09',
          severity: DRC_SEVERITY.WARNING,
          location: name,
          message: `Cable "${name}" was not checked against its ${ocpdRating} A OCPD: there is ${ampacity.problem}.`,
          remediation: 'Check the ambient temperature and the insulation rating. The insulation is not rated for this ambient, or it is outside NEC Table 310.15(B)(1)(1).',
          reference: 'NEC 310.15(B)(1)',
        });
      }
      continue;
    }

    const conductors = `Cable "${name}" ${sets > 1 ? `${sets} sets of ` : ''}${conductorSize} ${material} has ${total} A ampacity ${ampacity.basis}`;
    const load = cableDesignCurrent(cable);
    // DRC-03 reports a load above the uncorrected ampacity, so this adds only what the corrections bring to light.
    if (ampacity.derated && load && load > total + 1e-9) {
      findings.push({
        ruleId: 'DRC-09',
        severity: DRC_SEVERITY.ERROR,
        location: name,
        message: `${conductors}, below its ${load} A load.`,
        remediation: `Use a larger conductor for cable "${name}", or fewer conductors in its conduit.`,
        reference: 'NEC 210.19(A) / 215.2(A)',
      });
      continue;
    }

    // NEC 240.4(B): up to 800 A, the next standard rating above the ampacity protects the conductor. 240.21(C) rules
    // that out for the secondary conductors of a transformer, as Auto-Size does.
    const transformerSecondary = transformerTags.has(String(cable.from_tag ?? '').trim().toLowerCase());
    if (ocpdRating > total && ocpdProtectsAmpacity(total, ocpdRating, !transformerSecondary)) {
      findings.push({
        ruleId: 'DRC-09',
        severity: DRC_SEVERITY.INFO,
        location: name,
        message: `${conductors}. Its ${ocpdRating} A OCPD is the next standard rating above that, which NEC 240.4(B) allows.`,
        remediation: `Confirm that cable "${name}" is not a branch circuit with more than one receptacle for cord-and-plug loads, or on the secondary side of a transformer. 240.4(B) does not apply there.`,
        reference: 'NEC 240.4(B)',
      });
    } else if (ocpdRating > total) {
      const allowed = ocpdRating > 800 || transformerSecondary ? null : nextStandardOcpd(total - 1e-6);
      findings.push({
        ruleId: 'DRC-09',
        severity: DRC_SEVERITY.WARNING,
        location: name,
        message: `${conductors}, below the ${ocpdRating} A OCPD rating.`,
        detail:
          `Terminal temperature basis: ${terminalTempRating}C; conductor material: ${material}.` +
          `${sets > 1 ? ` ${Math.round(total / sets * 10) / 10} A for each of ${sets} parallel sets.` : ''}` +
          `${transformerSecondary ? ' The next-size-up rule does not apply to transformer secondary conductors (NEC 240.21(C)).' : ''}` +
          `${allowed ? ` The largest device NEC 240.4(B) allows for it is ${allowed} A.` : ''}` +
          `${ocpdRating > 800 ? ' Above 800 A the next-size-up rule does not apply (NEC 240.4(C)).' : ''}`,
        remediation:
          `Verify any circuit-specific Article 240/430/440 allowance. ` +
          `If none applies, lower the OCPD or upsize the conductor for cable "${name}".`,
        reference: `${ampacity.derated ? 'NEC 310.15(B), (C)' : 'NEC 110.14(C)'} / ${transformerSecondary ? '240.21(C)' : '240.4(B)'}`,
      });
    }
  }
  return findings;
}

/**
 * DRC-05 — Unrouted cables.
 * Cables present in the cable schedule but with no entries in trayCableMap
 * and no field route logged.
 *
 * @param {object[]}              cables        Cable schedule rows.
 * @param {Map<string,object[]>}  trayCableMap  Tray → cables map.
 * @param {Set<string>}           [routedNames] Optional set of cable names known to be routed.
 * @returns {DrcFinding[]}
 */
/**
 * DRC-10 - Conduit fill screening.
 *
 * Screens assigned conduit/raceway cables against selected NEC Chapter 9
 * Table 1 fill limits using the internal area and cable OD data available in
 * the project. Missing conduit size/type or cable OD is reported as a warning.
 *
 * @param {object[]}               conduits         Raceway schedule conduit rows.
 * @param {Map<string, object[]>}  conduitCableMap  Conduit -> cables map.
 * @param {import('./designRuleCoverage.mjs').CoverageRecorder} track
 * @returns {DrcFinding[]}
 */
function checkConduitFill(conduits, conduitCableMap, track, someUnclear = false) {
  /** @type {DrcFinding[]} */
  const findings = [];
  const isEmpty = conduit => !(conduitCableMap.get(recordId(conduit)) ?? []).length;
  // As with trays, a spare conduit beside filled ones needs no check.
  if (!someUnclear && conduits.every(isEmpty)) {
    conduits.forEach(conduit => track.miss('DRC-10', recordId(conduit) || '(no ID)', 'no cable is assigned to it'));
  }

  for (const conduit of conduits) {
    const conduitId = recordId(conduit);
    if (!conduitId) continue;
    const assignedCables = conduitCableMap.get(conduitId) ?? [];
    if (assignedCables.length === 0) continue;

    const evaluation = evaluateConduitFill(conduit, assignedCables);
    const label = evaluation.conduitId || conduitId;
    const cableList = evaluation.assignedCableNames.length
      ? evaluation.assignedCableNames.join(', ')
      : `${assignedCables.length} assigned cable${assignedCables.length !== 1 ? 's' : ''}`;

    if (!evaluation.internalAreaIn2) {
      track.miss('DRC-10', label, 'no listed conduit type and trade size');
      findings.push({
        notEvaluated: true,
        ruleId: 'DRC-10',
        severity: DRC_SEVERITY.WARNING,
        location: label,
        message:
          `Conduit "${label}" has assigned cables but is missing a recognized conduit type and trade size for fill screening.`,
        detail:
          `Assigned cables: ${cableList}. Enter a supported conduit type and trade size in the Raceway Schedule.`,
        reference: 'NEC Chapter 9, Table 1 / Informative Annex C',
        remediation:
          'Set the conduit/raceway type and trade size, or document the external conduit-fill calculation basis before issuing raceway schedules.',
      });
      continue;
    }

    if (evaluation.missingAreaCables.length > 0) {
      track.miss('DRC-10', label, 'some cables have no outside diameter');
      findings.push({
        notEvaluated: true,
        ruleId: 'DRC-10',
        severity: DRC_SEVERITY.WARNING,
        location: label,
        message:
          `Conduit "${label}" has assigned cables missing outside diameter or area data, so fill cannot be fully verified.`,
        detail:
          `Missing OD/area: ${evaluation.missingAreaCables.join(', ')}. ` +
          `Known cable area: ${evaluation.cableAreaTotalIn2.toFixed(3)} in2.`,
        reference: 'NEC Chapter 9, Table 1 / Informative Annex C',
        remediation:
          'Enter cable OD/diameter or cable area for each assigned cable, then rerun the Design Rule Checker.',
      });
    }

    if (!evaluation.fillLimit || evaluation.fillPercent === null) continue;
    track.check('DRC-10', label);

    const fillFraction = evaluation.fillPercent / 100;
    if (fillFraction > evaluation.fillLimit) {
      findings.push({
        ruleId: 'DRC-10',
        severity: DRC_SEVERITY.ERROR,
        location: label,
        message:
          `Conduit "${label}" fill ${evaluation.fillPercent.toFixed(1)} % exceeds the selected ` +
          `${(evaluation.fillLimit * 100).toFixed(0)} % NEC Chapter 9 Table 1 limit for ` +
          `${evaluation.cableCount} cable${evaluation.cableCount !== 1 ? 's' : ''}.`,
        detail:
          `${evaluation.conduitType} ${evaluation.tradeSize}: ${evaluation.internalAreaIn2.toFixed(3)} in2 internal area; ` +
          `assigned cable area: ${evaluation.cableAreaTotalIn2.toFixed(3)} in2; cables: ${cableList}.`,
        reference: 'NEC Chapter 9, Table 1 / Informative Annex C',
        remediation:
          'Upsize the conduit, split the cable set across additional raceways, or verify a project-specific conduit-fill calculation basis.',
      });
    } else if (fillFraction > evaluation.fillLimit * 0.9) {
      findings.push({
        nearLimit: true,
        ruleId: 'DRC-10',
        severity: DRC_SEVERITY.WARNING,
        location: label,
        message:
          `Conduit "${label}" fill ${evaluation.fillPercent.toFixed(1)} % is within 10 % of the selected ` +
          `${(evaluation.fillLimit * 100).toFixed(0)} % NEC Chapter 9 Table 1 limit.`,
        detail:
          `${evaluation.conduitType} ${evaluation.tradeSize}: ${evaluation.internalAreaIn2.toFixed(3)} in2 internal area; ` +
          `assigned cable area: ${evaluation.cableAreaTotalIn2.toFixed(3)} in2; cables: ${cableList}.`,
        reference: 'NEC Chapter 9, Table 1 / Informative Annex C',
        remediation:
          'Review spare capacity before adding future cables, or reserve a larger/parallel conduit where growth is expected.',
      });
    }
  }

  return findings;
}

function checkUnroutedCables(cables, trayCableMap, routedNames, track) {
  /** @type {DrcFinding[]} */
  const findings = [];

  // Build set of all cable names present in the tray map
  const inTray = new Set(routedNames);
  for (const cabs of trayCableMap.values()) {
    cabs.forEach(c => { if (c.name ?? c.tag) inTray.add(c.name ?? c.tag); });
  }

  for (const cable of cables) {
    const name = cable.name ?? cable.tag;
    if (!name) continue;
    if (inTray.has(name)) track.check('DRC-05', name);
    else {
      track.miss('DRC-05', name, 'no route, so the tray and conduit checks leave it out');
      findings.push({
        ruleId: 'DRC-05',
        severity: DRC_SEVERITY.INFO,
        location: name,
        message: `Cable "${name}" has no assigned route. Run optimal routing or assign manually.`,
        reference: null,
        remediation: `Open the Optimal Route page and run automatic routing, or open the Cable Schedule and manually assign a tray to cable "${name}" in the Allowed Raceways column.`,
      });
    }
  }
  return findings;
}

/**
 * DRC-06 — Structured cabling EMI segregation.
 * Flags tray segments where Data or Fiber cables share space with Power cables.
 * Structured cabling (Category-rated copper and optical fiber) is susceptible to
 * induced noise from nearby power conductors.  TIA-568.0-D §4.5 requires
 * physical separation; NEC Article 800 governs communications cables near power.
 *
 * @param {Map<string, object[]>} trayCableMap  Map of tray_id → cable objects.
 * @param {import('./designRuleCoverage.mjs').CoverageRecorder} track
 * @returns {DrcFinding[]}
 */
function checkDataCableSegregation(trayCableMap, track) {
  /** @type {DrcFinding[]} */
  const findings = [];
  for (const [trayId, cables] of trayCableMap) {
    if (cables.length < 2) continue;
    track.check('DRC-06', trayId);
    const hasPower = cables.some(c => isPowerCable(c));
    const hasStructured = cables.some(c => {
      const t = normalizedCableType(c);
      return t === 'data' || t === 'fiber';
    });
    if (!hasPower || !hasStructured) continue;
    const structuredNames = cables
      .filter(c => {
        const t = normalizedCableType(c);
        return t === 'data' || t === 'fiber';
      })
      .map(c => c.name ?? c.tag)
      .filter(Boolean);
    findings.push({
      ruleId: 'DRC-06',
      severity: DRC_SEVERITY.WARNING,
      location: trayId,
      message:
        `EMI segregation: structured cabling [${structuredNames.join(', ')}] ` +
        `shares tray "${trayId}" with power cables.`,
      detail:
        'TIA-568.0-D §4.5 requires separation of Category-rated copper and optical fiber cables ' +
        'from power conductors to prevent induced noise and signal degradation.',
      reference: 'TIA-568.0-D §4.5 / NEC Article 800',
      remediation:
        'Route structured cabling (Data/Fiber) in a dedicated tray separate from power conductors. ' +
        'Maintain ≥ 6 inches of clearance from power trays carrying conductors above 50 V. ' +
        'Where proximity is unavoidable, install a grounded metallic barrier between power and data cables.',
    });
  }
  return findings;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Run all DRC rules and return a consolidated finding list.
 *
 * @param {object}   input
 * @param {object[]} input.trays        Raceway schedule rows (from dataStore.getTrays()).
 * @param {object[]} [input.conduits]   Conduit rows (from dataStore.getConduits()).
 * @param {object[]} [input.ductbanks]  Ductbank rows. Their conduits are checked like any other, each one once.
 * @param {object[]} input.cables       Cable schedule rows (from dataStore.getCables()).
 * @param {object}   input.trayCableMap Plain object { tray_id: cableObj[] } from routing state.
 * @param {object}   [input.conduitCableMap] Plain object { conduit_id: cableObj[] } from routing state.
 * @param {Set<string>} [input.routedCableNames]  Names of cables that have field routes.
 * @param {object[]} [input.equipment]  Load List and Equipment List rows. A cable that ends at a motor
 *   among them is a motor circuit when its own Load Type is blank, as in the Cable Schedule.
 * @param {object}   [options]
 * @param {number}   [options.fillLimit=0.40]   Tray fill fraction limit.
 * @param {boolean}  [options.skipGrounding]    Skip DRC-04 grounding checks.
 * @param {boolean}  [options.skipAmpacity]       Skip DRC-03 ampacity checks.
 * @param {boolean}  [options.skipParallelCheck] Skip DRC-07 parallel conductor checks.
 * @param {boolean}  [options.skipOcpdProtection] Skip DRC-09 conductor/OCPD checks.
 * @param {boolean}  [options.skipConduitFill] Skip DRC-10 conduit fill checks.
 *
 * @returns {{ findings: DrcFinding[], summary: DrcSummary, coverage: import('./designRuleCoverage.mjs').RuleCoverage[] }}
 *
 * @typedef {{
 *   ruleId:       string,
 *   severity:     'error'|'warning'|'info',
 *   location:     string,
 *   message:      string,
 *   detail?:      string,
 *   reference:    string|null,
 *   remediation?: string,
 *   notEvaluated?: boolean,
 *   nearLimit?:   boolean,
 *   items?:       string[],
 *   acceptedKey?:       string,
 *   acceptedSignature?: string,
 *   isAccepted?:        boolean,
 *   acceptedBy?:        string,
 *   acceptedAt?:        string,
 *   acceptanceNote?:    string,
 * }} DrcFinding
 *
 * @typedef {{
 *   errors:   number,
 *   warnings: number,
 *   info:     number,
 *   total:    number,
 *   passed:   boolean,
 *   status:   'passed'|'failed'|'incomplete'|'not-checked',
 *   notEvaluated: number,
 *   rules:    { passed: number, failed: number, review: number, notChecked: number, nothingToCheck: number },
 *   accepted?: number,
 * }} DrcSummary
 */
// ---------------------------------------------------------------------------
// DRC-08 — Hazardous area equipment compatibility (NEC 500 / IEC 60079)
// ---------------------------------------------------------------------------

/**
 * Check that equipment assigned to classified hazardous areas has a compatible
 * Ex protection type, equipment group, and T-rating.
 *
 * @param {object[]} equipment  — diagram components with hazAreaId / exProtection fields
 * @param {object[]} areas      — classified area descriptors
 * @param {object}   checkResult — output of checkAllEquipment() from hazAreaClassification.mjs
 * @returns {import('./designRuleChecker.mjs').DrcFinding[]}
 */
export function checkHazAreaCompatibility(equipment, areas, checkResult) {
  /** @type {DrcFinding[]} */
  const findings = [];
  if (!checkResult || !Array.isArray(checkResult.results)) return findings;

  for (const result of checkResult.results) {
    for (const failure of (result.failures || [])) {
      findings.push({
        ruleId:     'DRC-08',
        severity:   DRC_SEVERITY.ERROR,
        location:   result.label || result.equipId,
        message:    failure,
        reference:  'NEC Art. 500 / IEC 60079-0',
        remediation: 'Select equipment with a compatible Ex protection type, equipment group, and T-rating for the classified area.',
      });
    }
    for (const warning of (result.warnings || [])) {
      findings.push({
        ruleId:     'DRC-08',
        severity:   DRC_SEVERITY.WARNING,
        location:   result.label || result.equipId,
        message:    warning,
        reference:  'NEC Art. 500 / IEC 60079-0',
        remediation: 'Verify equipment certification and T-rating before installation.',
      });
    }
  }

  return findings;
}

function acceptanceSignatureForFinding(finding) {
  const normalized = [
    finding.ruleId,
    finding.location,
    finding.severity,
    finding.message,
    finding.detail ?? '',
    finding.reference ?? '',
    finding.remediation ?? '',
  ].map(value => String(value ?? '').trim()).join('|');
  return normalized;
}

/** What the Design Rule Checker shows for each summary status. */
export const DRC_STATUS_TEXT = Object.freeze({
  passed: 'PASSED', failed: 'FAILED', incomplete: 'NOT FULLY CHECKED', 'not-checked': 'NOT CHECKED',
});

const trayIdOf = tray => String(tray?.tray_id ?? tray?.id ?? tray?.tag ?? '').trim();

/**
 * Put each cable that has no route result into the trays the Cable Schedule assigns it to. A routed cable keeps
 * the trays the router used, unless the project no longer has any of them.
 * @param {Map<string, object[]>} trayMap changed in place
 * @param {Set<string>} conduitNames in lower case
 */
function addScheduleAssignments(trayMap, trays, conduitNames, cables, routedCableNames) {
  const nameOf = cable => String(cable?.name ?? cable?.tag ?? '').trim();
  const trayIds = new Map(trays.map(tray => [trayIdOf(tray).toLowerCase(), trayIdOf(tray)]));
  const placed = new Set([...(routedCableNames || [])].map(name => String(name).trim()));
  const isRaceway = id => trayIds.has(String(id).toLowerCase()) || conduitNames.has(String(id).toLowerCase());
  for (const [id, assigned] of trayMap) if (!isRaceway(id)) assigned.forEach(cable => placed.delete(nameOf(cable)));
  for (const [id, assigned] of trayMap) if (isRaceway(id)) assigned.forEach(cable => placed.add(nameOf(cable)));
  /** @type {Map<string, object[]>} */
  const added = new Map();
  cables.forEach(cable => {
    if (!cable || placed.has(nameOf(cable))) return;
    new Set(getCableAssignedRacewayIds(cable).map(id => trayIds.get(id.toLowerCase())).filter(Boolean)).forEach(id => {
      addToGroup(added, id, cable);
    });
  });
  for (const [id, assigned] of added) trayMap.set(id, [...(trayMap.get(id) ?? []), ...assigned]);
}

/** Whether a fill area was typed for the tray itself, without its cables. */
function hasEnteredFill(tray) {
  return (Array.isArray(tray.slotFills) && tray.slotFills.length > 1) || Number.parseFloat(tray.current_fill) > 0;
}

/** Ids of trays with neither cables nor an entered fill, so no tray rule could look at them. */
function traysWithoutCables(trays, trayMap) {
  return trays
    .filter(tray => !(trayMap.get(trayIdOf(tray)) ?? []).length && !hasEnteredFill(tray))
    .map(trayIdOf);
}

/** @returns {DrcFinding[]} */
function uncheckedTrayFinding(unchecked, total) {
  if (!unchecked.length) return [];
  const listed = unchecked.slice(0, 10).map(id => id || '(no ID)').join(', ');
  return [{
    notEvaluated: true,
    ruleId: 'DRC-01',
    severity: DRC_SEVERITY.INFO,
    items: unchecked.map(id => id || '(no ID)'),
    location: unchecked.length === 1 ? unchecked[0] || '(no ID)' : `${unchecked.length} trays`,
    message: `${unchecked.length} of ${total} trays were not checked because no cable is assigned to them: ${listed}${unchecked.length > 10 ? ', …' : ''}.`,
    reference: null,
    remediation: 'Assign cables to the trays in the Cable Schedule (Raceway(s) column) or run Optimal Route, then run the check again.',
  }];
}

export function runDRC(input, options = {}) {
  const {
    trays = [],
    conduits = [],
    ductbanks = [],
    cables = [],
    trayCableMap: rawMap = {},
    conduitCableMap: rawConduitMap = {},
    routedCableNames,
    equipment = [],
    currents = new Map(),
  } = input;
  const motorTags = collectMotorTags(equipment);

  // A copy, because the Cable Schedule's own assignments are added to it.
  const trayMap = new Map(rawMap instanceof Map ? rawMap : Object.entries(rawMap));
  const conduitUse = assignConduitCables({ conduits, ductbanks, cables, conduitCableMap: rawConduitMap });
  addScheduleAssignments(trayMap, trays, conduitUse.names, cables, routedCableNames);
  const conduitMap = conduitUse.cablesById;
  // The conductor count of DRC-09 goes by the same conduits as the fill of DRC-10.
  const conduitsByCable = new Map();
  conduitMap.forEach((held, id) => held.forEach(cable => {
    const name = cable.name ?? cable.tag;
    if (name) conduitsByCable.set(name, [...(conduitsByCable.get(name) ?? []), id]);
  }));
  const routedNames = routedCableNames instanceof Set
    ? new Set(routedCableNames)
    : new Set(routedCableNames ? [...routedCableNames] : []);
  for (const cabs of conduitMap.values()) {
    cabs.forEach(c => { if (c.name ?? c.tag) routedNames.add(c.name ?? c.tag); });
  }

  const uncheckedTrays = traysWithoutCables(trays, trayMap);
  const track = createRuleCoverage();
  // An empty tray beside filled ones needs no check; when all are empty nothing was checked.
  if (uncheckedTrays.length === trays.length) {
    uncheckedTrays.forEach(id => track.miss('DRC-01', id || '(no ID)', 'no cable is assigned to it'));
  }
  conduitUse.unclear.forEach((held, id) => track.miss('DRC-10', id, 'more than one conduit has this ID, so the cables must name the ductbank too'));
  ductbanksWithoutConduit(ductbanks, cables, conduitUse.names).forEach(name => track.miss('DRC-10', name, 'cables are in this ductbank, but no conduit of it is named'));
  // A rule that is switched off still says what it would have looked at, so it is not taken for a pass.
  const skipped = [];
  const unless = (skip, ruleId, found) => {
    if (!skip) return found;
    skipped.push(ruleId);
    return [];
  };
  const findings = [
    ...uncheckedTrayFinding(uncheckedTrays, trays.length),
    ...checkTrayFill(trays, trayMap, options, track),
    ...checkSegregation(trays, trayMap, track),
    ...unless(options.skipAmpacity, 'DRC-03', checkAmpacity(cables, trayMap, track, currents)),
    ...unless(options.skipGrounding, 'DRC-04', checkGrounding(cables, motorTags, track)),
    ...unless(options.skipOcpdProtection, 'DRC-09', checkOcpdProtection(cables, motorTags, collectTransformerTags(equipment), createConduitConductorCounter(cables, collectRacewayOptions({ conduits, ductbanks }), cable => conduitsByCable.get(cable.name ?? cable.tag) ?? []), track)),
    ...unless(options.skipConduitFill, 'DRC-10', checkConduitFill(conduitUse.conduits, conduitMap, track, conduitUse.unclear.size > 0)),
    ...checkUnroutedCables(cables, trayMap, routedNames, track),
    ...checkDataCableSegregation(trayMap, track),
    ...unless(options.skipParallelCheck, 'DRC-07', checkParallelConductors(cables, track)),
    ...(options.hazAreaCheckResult ? checkHazAreaCompatibility(
        options.hazAreaEquipment || [], options.hazAreas || [], options.hazAreaCheckResult
      ) : []),
  ];
  for (const result of options.hazAreaCheckResult?.results ?? []) track.check('DRC-08', result.label || result.equipId);

  // Mark each finding with its unique accept-risk key and any matching acceptance.
  const acceptedList = Array.isArray(options.acceptedFindings) ? options.acceptedFindings : [];
  for (const f of findings) {
    f.acceptedKey = `${f.ruleId}:${f.location}`;
    f.acceptedSignature = acceptanceSignatureForFinding(f);
    const acceptance = acceptedList.find(a =>
      a.key === f.acceptedKey && a.signature === f.acceptedSignature
    );
    if (acceptance) {
      f.isAccepted     = true;
      f.acceptanceNote = acceptance.note;
      f.acceptedBy     = acceptance.reviewedBy ?? '';
      f.acceptedAt     = acceptance.acceptedAt ?? '';
    } else {
      f.isAccepted = false;
    }
  }

  const accepted = findings.filter(f => f.isAccepted).length;
  const errors   = findings.filter(f => f.severity === DRC_SEVERITY.ERROR   && !f.isAccepted).length;
  const warnings = findings.filter(f => f.severity === DRC_SEVERITY.WARNING && !f.isAccepted).length;
  const info     = findings.filter(f => f.severity === DRC_SEVERITY.INFO    && !f.isAccepted).length;
  // A rule that had nothing to work with is not a pass. An empty tray beside filled ones is only information.
  const notEvaluated = findings.filter(f => f.notEvaluated && !f.isAccepted
    && (f.severity !== DRC_SEVERITY.INFO || f.ruleId !== 'DRC-01' || (cables.length && uncheckedTrays.length === trays.length))).length;
  const coverage = summarizeRuleCoverage(track, findings, { skipped });
  const { status, rules } = overallCoverage(coverage, notEvaluated);

  return {
    findings,
    coverage,
    summary: {
      errors,
      warnings,
      info,
      accepted,
      total: findings.length,
      notEvaluated,
      status,
      rules,
      passed: status === 'passed',
    },
  };
}

/** One line per rule: what was checked, what was not, and why. */
function coverageLines(coverage = []) {
  return coverage.map(rule => {
    const counts = [
      rule.checked || rule.compartments ? `${checkedCountText(rule)} checked` : '',
      rule.errors ? `${rule.errors} error${rule.errors === 1 ? '' : 's'}` : '',
      rule.notChecked ? `${rule.notChecked} not checked` : '',
    ].filter(Boolean).join(', ');
    return `  ${rule.ruleId}  ${rule.title}: ${DRC_RULE_STATUS_TEXT[rule.status]}${counts ? ` (${counts})` : ''}.${rule.note ? ` ${rule.note}` : ''}`;
  });
}

/**
 * Format DRC results as a plain-text report suitable for console output or PDF.
 * @param {{ findings: DrcFinding[], summary: DrcSummary, coverage?: import('./designRuleCoverage.mjs').RuleCoverage[] }} result
 * @returns {string}
 */
export function formatDrcReport(result) {
  const { findings, summary, coverage = [] } = result;
  const accepted = summary.accepted ?? 0;
  const lines = [
    '=== Design Rule Check Report ===',
    `Status: ${DRC_STATUS_TEXT[summary.status]}`,
    `Errors: ${summary.errors}  Warnings: ${summary.warnings}  Info: ${summary.info}` +
      (accepted > 0 ? `  Accepted Risk: ${accepted}` : ''),
    ...(summary.rules ? [`Rules passed: ${summary.rules.passed}  Rules failed: ${summary.rules.failed}  Not checked or partly checked: ${summary.rules.notChecked}`] : []),
    ...(coverage.length ? ['', '--- What was checked ---', ...coverageLines(coverage)] : []),
    '',
  ];

  const activeFindings  = findings.filter(f => !f.isAccepted);
  const acceptedFindings = findings.filter(f => f.isAccepted);

  if (activeFindings.length === 0 && acceptedFindings.length === 0) {
    lines.push({
      passed: 'No findings.',
      'not-checked': 'Nothing was checked. Add cables and raceways first.',
    }[summary.status] ?? 'No findings, but not everything was checked. See the list above.');
    return lines.join('\n');
  }

  for (const f of activeFindings) {
    const prefix = f.severity === 'error' ? '[ERROR]' : f.severity === 'warning' ? '[WARN] ' : '[INFO] ';
    lines.push(`${prefix} ${f.ruleId}  ${f.location}`);
    lines.push(`        ${f.message}`);
    if (f.detail)       lines.push(`        ${f.detail}`);
    if (f.reference)    lines.push(`        Ref: ${f.reference}`);
    if (f.remediation)  lines.push(`        HOW TO FIX: ${f.remediation}`);
    lines.push('');
  }

  if (acceptedFindings.length > 0) {
    lines.push('--- Accepted Risk Findings ---');
    lines.push('');
    for (const f of acceptedFindings) {
      lines.push(`[ACCEPTED RISK] ${f.ruleId}  ${f.location}`);
      lines.push(`        ${f.message}`);
      if (f.reference)     lines.push(`        Ref: ${f.reference}`);
      lines.push(`        ACCEPTANCE NOTE: ${f.acceptanceNote}`);
      if (f.acceptedBy)    lines.push(`        Reviewed by: ${f.acceptedBy}`);
      if (f.acceptedAt)    lines.push(`        Accepted at: ${f.acceptedAt}`);
      lines.push('');
    }
  }

  return lines.join('\n');
}
