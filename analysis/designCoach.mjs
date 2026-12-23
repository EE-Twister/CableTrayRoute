/**
 * Cross-Study Design Coach (Gap #79)
 *
 * Pure computation module — no DOM, no direct storage access.
 * Aggregates violations from all study domains and returns ranked,
 * actionable recommendations with deterministic ids.
 *
 * Caller is responsible for supplying aggregated project data.
 */

import { NEC_AMPACITY_TABLE } from './autoSize.mjs';
import { conductorSizeLabel } from '../utils/conductorSize.mjs';
import { designLimits, voltageDropLimits } from './designLimits.mjs';
import { runVoltageDropStudy, NEC_LIMITS } from './voltageDropStudy.mjs';
import { DRC_SEVERITY, trayFillPercent, traySlotFillPercent } from './designRuleChecker.mjs';
import { runProjectDesignRules } from './projectDesignRules.mjs';
import { evaluateProjectTrayFill } from './trayFill.mjs';
import { evaluateEquipment, EVAL_STATUS, uncheckedBuses } from './equipmentEvaluation.mjs';
import { extractThermalEnvRecs } from './cableThermalEnvironment.mjs';
import { describeStudyChanges } from './studyChanges.mjs';

/**
 * @typedef {{
 *   id: string,
 *   level?: number, a larger one is worse, so that a decision on it can be looked at again
 *   sourceStudy: string,
 *   severity: 'safety'|'compliance'|'efficiency'|'missing_data',
 *   title: string,
 *   detail: string,
 *   location: string,
 *   studyPage: string,
 *   safe_to_apply: boolean,
 *   suggestedValue?: string,
 *   tradeoffs?: string,
 * }} Recommendation
 */

export const SEVERITY_ORDER = ['safety', 'compliance', 'efficiency', 'missing_data'];

const SEVERITY_RANK = { safety: 0, compliance: 1, efficiency: 2, missing_data: 3 };

// ---------------------------------------------------------------------------
// Conductor upsize helper
// ---------------------------------------------------------------------------

/**
 * Return the next larger conductor size from the NEC ampacity table.
 * @param {string} currentSize - e.g. '1/0 AWG'
 * @returns {string|null}
 */
export function nextLargerConductor(currentSize) {
  const wanted = conductorSizeLabel(currentSize);
  const idx = wanted ? NEC_AMPACITY_TABLE.findIndex(r => r.size === wanted) : -1;
  if (idx < 0 || idx >= NEC_AMPACITY_TABLE.length - 1) return null;
  return NEC_AMPACITY_TABLE[idx + 1].size;
}

// ---------------------------------------------------------------------------
// Rule extractors
// ---------------------------------------------------------------------------

/** Whose limit a drop is held against. */
const limitName = r => (r.limit === NEC_LIMITS[r.circuitType] ? `the NEC ${r.circuitType} recommendation` : `the project's ${r.circuitType} limit`);

/**
 * Voltage-drop recommendations from cable schedule.
 * Calls runVoltageDropStudy internally — caller passes raw cables array.
 * @param {object[]} cables
 * @param {object[]} [results] results of runVoltageDropStudy, when the caller has them
 * @returns {Recommendation[]}
 */
export function extractVoltageDropRecs(cables, results = Array.isArray(cables) && cables.length ? runVoltageDropStudy(cables).results : []) {
  const recs = [];

  for (const r of results) {
    if (r.status !== 'fail' && r.combinedStatus === 'fail') {
      const tag = r.tag || r.id || 'unknown';
      recs.push({
        id: `vd-path:${tag}`,
        level: r.combinedDropPct,
        sourceStudy: 'voltageDropStudy',
        severity: 'compliance',
        title: `Reduce the voltage drop on the path to cable ${tag} (${r.combinedDropPct.toFixed(1)}%)`,
        detail: `Feeder and branch together drop ${r.combinedDropPct.toFixed(1)}%, above the NEC recommendation of ${r.combinedLimitPct}%. Path: ${r.pathTags.join(', ')}.`,
        location: tag,
        studyPage: 'voltagedropstudy.html',
        safe_to_apply: false,
      });
    }
    if (r.status === 'fail') {
      const next = nextLargerConductor(r.conductorSize);
      const tag = r.tag || r.cable_id || 'unknown';
      recs.push({
        id: `vd:${tag}`,
        level: r.dropPct,
        sourceStudy: 'voltageDropStudy',
        severity: 'compliance',
        title: `Increase cable ${tag} conductor${next ? ` to ${next}` : ''}`,
        detail: `Voltage drop ${r.dropPct.toFixed(1)}% exceeds ${limitName(r)} of ${r.limit}%. ` +
          (next
            ? `Upsizing from ${r.conductorSize} to ${next} will reduce resistance and drop.`
            : `Consider shortening the route or splitting the load.`),
        location: tag,
        studyPage: 'voltagedropstudy.html',
        safe_to_apply: !!next,
        suggestedValue: next || undefined,
        tradeoffs: next ? 'Larger conductor increases material cost and tray fill.' : undefined,
      });
    } else if (r.status === 'warn') {
      const tag = r.tag || r.cable_id || 'unknown';
      recs.push({
        id: `vd-warn:${tag}`,
        level: r.dropPct,
        sourceStudy: 'voltageDropStudy',
        severity: 'efficiency',
        title: `Cable ${tag} approaching voltage drop recommendation (${r.dropPct.toFixed(1)}%)`,
        detail: `Voltage drop ${r.dropPct.toFixed(1)}% is within 20% of ${limitName(r)} of ${r.limit}%. ` +
          `Monitor during final load calculations.`,
        location: tag,
        studyPage: 'voltagedropstudy.html',
        safe_to_apply: false,
      });
    }
  }

  return recs;
}

/**
 * Arc flash recommendations from stored arc flash results.
 * @param {object} arcFlashResults - value from getStudies().arcFlash
 * @returns {Recommendation[]}
 */
export function extractArcFlashRecs(arcFlashResults) {
  if (!arcFlashResults) return [];
  // The engine stores results under the bus id, with the tag in equipmentTag.
  const entries = Array.isArray(arcFlashResults) ? arcFlashResults.map(entry => ['', entry]) : Object.entries(arcFlashResults);
  const recs = [];

  for (const [key, entry] of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const id = entry.busId || entry.id || entry.bus || key || 'unknown';
    const busId = entry.equipmentTag || id;
    const ie = Number(entry.incidentEnergy);

    if (Number.isFinite(ie) && ie > 40) {
      recs.push({
        id: `af:${id}`,
        level: ie,
        sourceStudy: 'arcFlash',
        severity: 'safety',
        title: `Reduce arc flash exposure at ${busId} (${ie.toFixed(1)} cal/cm²)`,
        detail: `Incident energy ${ie.toFixed(1)} cal/cm² is a severe exposure that warrants engineering mitigation and a documented energized-work risk assessment. ` +
          `Options include an upstream current-limiting fuse, reduced protective-device clearing time, remote operation, or other hierarchy-of-risk-control measures.`,
        location: busId,
        studyPage: 'arcFlash.html',
        safe_to_apply: false,
        tradeoffs: 'Reducing clearing time may affect selectivity with downstream devices.',
      });
    }

    if (Array.isArray(entry.requiredInputs) && entry.requiredInputs.length) {
      entry.requiredInputs.forEach(msg => {
        const msgKey = msg.replace(/\W+/g, '-').slice(0, 30);
        recs.push({
          id: `af-data:${id}:${msgKey}`,
          sourceStudy: 'arcFlash',
          severity: 'missing_data',
          title: `Arc flash at ${busId} needs additional input`,
          detail: msg,
          location: busId,
          studyPage: 'arcFlash.html',
          safe_to_apply: false,
        });
      });
    }
  }

  return recs;
}

/**
 * Short-circuit recommendations — forwards bus-level warnings from runShortCircuit results.
 * @param {object} scResults - keyed by bus/component id: { [id]: { warnings?, ... } }
 * @returns {Recommendation[]}
 */
export function extractShortCircuitRecs(scResults) {
  if (!scResults || typeof scResults !== 'object') return [];
  const recs = [];

  for (const [busId, entry] of Object.entries(scResults)) {
    if (Array.isArray(entry.warnings) && entry.warnings.length) {
      entry.warnings.forEach((w, idx) => {
        recs.push({
          id: `sc:${busId}:${idx}`,
          sourceStudy: 'shortCircuit',
          severity: 'compliance',
          title: `Short-circuit warning at ${busId}`,
          detail: w,
          location: busId,
          studyPage: 'shortCircuit.html',
          safe_to_apply: false,
        });
      });
    }
  }

  return recs;
}

/**
 * Tray fill recommendations.
 * @param {object[]} trays
 * @returns {Recommendation[]}
 */
export function extractTrayFillRecs(trays, cables = [], fillLimitPct = 40) {
  if (!Array.isArray(trays) || !trays.length) return [];
  const recs = [];

  // Trays with assigned cables are judged with the same NEC 392.22(A) evaluation as the
  // Tray Fill study; a tray with no assignments falls back to its stored aggregate fill.
  for (const { tray, assigned, result } of evaluateProjectTrayFill(trays, cables)) {
    const id = tray.tray_id || tray.id || 'unknown';
    let pct = null;
    let detail = '';
    if (assigned.length && result.evaluable === true) {
      if (result.status !== 'fail') continue;
      pct = result.utilizationPercent;
      detail = `Tray ${id} uses ${pct.toFixed(1)}% of its NEC ${result.clause} allowance. ` +
        `Reroute cables to adjacent trays or increase tray width.`;
    } else {
      // As the Design Rule Checker does: with a typed area for each compartment, the fullest one counts.
      const slots = Array.isArray(tray.slotFills) && tray.slotFills.length > 1
        ? tray.slotFills.map((area, index) => traySlotFillPercent(tray, index, area)).filter(value => value !== null) : [];
      const legacy = slots.length ? Math.max(...slots) : trayFillPercent(tray);
      if (legacy === null || legacy <= fillLimitPct) continue;
      pct = legacy;
      detail = `Tray ${id} is ${legacy.toFixed(1)}% full by the area typed for it, over the ${fillLimitPct}% fill limit of the design basis. ` +
        `Reroute cables to adjacent trays or increase tray width.`;
    }
    recs.push({
      id: `fill:${id}`,
      level: pct,
      sourceStudy: 'trayFill',
      severity: 'compliance',
      title: `Reduce fill on tray ${id} (${pct.toFixed(0)}%)`,
      detail,
      location: id,
      studyPage: 'cabletrayfill.html',
      safe_to_apply: false,
      tradeoffs: 'Rerouting cables may increase cable lengths and material cost.',
    });
  }

  return recs;
}

/**
 * Harmonics screening recommendations. These results do not establish IEEE
 * 519 compliance because the source-level model does not aggregate at the PCC
 * or calculate current TDD against maximum demand current.
 * @param {object} harmonicsResults - value from getStudies().harmonics; keyed by bus id
 * @returns {Recommendation[]}
 */
export function extractHarmonicsRecs(harmonicsResults) {
  if (!harmonicsResults || typeof harmonicsResults !== 'object') return [];
  const recs = [];

  for (const [busId, entry] of Object.entries(harmonicsResults)) {
    const vthd = Number(entry?.vthd);
    const limit = Number(entry?.limit ?? 5);
    const warn = entry?.warning ?? (Number.isFinite(vthd) && vthd > limit);
    if (warn && Number.isFinite(vthd)) {
      recs.push({
        id: `harm:${busId}`,
        level: vthd,
        sourceStudy: 'harmonics',
        severity: 'missing_data',
        title: `Complete PCC harmonic study for ${busId} (${vthd.toFixed(1)}% screened VTHD)`,
        detail: `The source-level screen is above its ${limit}% reference threshold, but it does not establish IEEE 519 compliance. ` +
          'Aggregate harmonic sources at the PCC, enter utility short-circuit data and maximum demand current, and evaluate current TDD before selecting mitigation.',
        location: busId,
        studyPage: 'harmonics.html',
        safe_to_apply: false,
        tradeoffs: 'Filter selection before a PCC study can add reactive power or create resonance.',
      });
    }
  }

  return recs;
}

/**
 * Ground grid safety recommendations.
 * @param {object} groundGridResult - value from getStudies().groundGrid
 * @returns {Recommendation[]}
 */
export function extractGroundGridRecs(groundGridResult) {
  if (!groundGridResult || typeof groundGridResult !== 'object') return [];
  const recs = [];

  if (groundGridResult.touchSafe === false) {
    recs.push({
      id: 'gg:touch',
      level: groundGridResult.Em / groundGridResult.Etouch,
      sourceStudy: 'groundGrid',
      severity: 'safety',
      title: 'Ground grid touch voltage exceeds tolerable limit',
      detail: `Mesh voltage Em (${groundGridResult.Em?.toFixed(1) ?? '?'} V) exceeds tolerable touch voltage ` +
        `Etouch (${groundGridResult.Etouch?.toFixed(1) ?? '?'} V) per IEEE 80. ` +
        `Add ground rods, reduce grid spacing, or install surface gravel layer.`,
      location: 'Ground Grid',
      studyPage: 'groundgrid.html',
      safe_to_apply: false,
      tradeoffs: 'Additional rods and conductors increase installation cost.',
    });
  }

  if (groundGridResult.stepSafe === false) {
    recs.push({
      id: 'gg:step',
      level: groundGridResult.Es / groundGridResult.Estep,
      sourceStudy: 'groundGrid',
      severity: 'safety',
      title: 'Ground grid step voltage exceeds tolerable limit',
      detail: `Step voltage Es (${groundGridResult.Es?.toFixed(1) ?? '?'} V) exceeds tolerable step voltage ` +
        `Estep (${groundGridResult.Estep?.toFixed(1) ?? '?'} V) per IEEE 80. ` +
        `Increase crushed-stone surface layer or extend grid beyond equipment boundary.`,
      location: 'Ground Grid',
      studyPage: 'groundgrid.html',
      safe_to_apply: false,
    });
  }

  if (groundGridResult.gprExceedsTouch) {
    recs.push({
      id: 'gg:gpr',
      level: groundGridResult.GPR,
      sourceStudy: 'groundGrid',
      severity: 'compliance',
      title: 'Ground Potential Rise (GPR) exceeds tolerable touch voltage',
      detail: `GPR (${groundGridResult.GPR?.toFixed(0) ?? '?'} V) exceeds Etouch. ` +
        `Remote earth hazard exists. Consider isolating telecommunications cables or installing gradient control conductors.`,
      location: 'Ground Grid',
      studyPage: 'groundgrid.html',
      safe_to_apply: false,
    });
  }

  return recs;
}

/**
 * Load flow recommendations — buses with voltage outside [0.95, 1.05] pu.
 * Handles both balanced (res.buses) and unbalanced (res.phases.A.buses) results.
 * @param {object} loadFlowResult - value from getStudies().loadFlow
 * @returns {Recommendation[]}
 */
export function extractLoadFlowRecs(loadFlowResult) {
  if (!loadFlowResult) return [];
  const recs = [];

  const checkBuses = buses => {
    if (!Array.isArray(buses)) return;
    for (const bus of buses) {
      const Vm = Number(bus.Vm);
      if (!Number.isFinite(Vm)) continue;
      if (Vm < 0.95 || Vm > 1.05) {
        const busLabel = bus.label || bus.name || bus.id || 'unknown';
        const direction = Vm < 0.95 ? 'low' : 'high';
        recs.push({
          id: `lf:${bus.id ?? busLabel}`,
          level: Math.abs(Vm - 1),
          sourceStudy: 'loadFlow',
          severity: 'compliance',
          title: `Bus ${busLabel} voltage ${direction} (${Vm.toFixed(3)} pu)`,
          detail: `Bus ${busLabel} voltage ${Vm.toFixed(3)} pu is outside the ANSI C84.1 Range A band [0.95, 1.05] pu. ` +
            (Vm < 0.95
              ? `Adjust transformer tap, add shunt capacitors, or resize the feeder.`
              : `Reduce generation, lower transformer tap, or add shunt reactors.`),
          location: busLabel,
          studyPage: 'loadFlow.html',
          safe_to_apply: false,
        });
      }
    }
  };

  if (Array.isArray(loadFlowResult.buses)) {
    checkBuses(loadFlowResult.buses);
  } else if (loadFlowResult.phases) {
    for (const phase of Object.values(loadFlowResult.phases)) {
      checkBuses(phase?.buses);
    }
  }

  if (Array.isArray(loadFlowResult.warnings) && loadFlowResult.warnings.length) {
    loadFlowResult.warnings.forEach((w, idx) => {
      recs.push({
        id: `lf-warn:${idx}`,
        sourceStudy: 'loadFlow',
        severity: 'missing_data',
        title: 'Load flow convergence issue',
        detail: typeof w === 'string' ? w : (w.message || JSON.stringify(w)),
        location: 'Load Flow',
        studyPage: 'loadFlow.html',
        safe_to_apply: false,
      });
    });
  }

  return recs;
}

// ---------------------------------------------------------------------------
// Deduplication and sorting
// ---------------------------------------------------------------------------

/**
 * Remove duplicate recommendation ids, keeping the highest-severity copy.
 * @param {Recommendation[]} recs
 * @returns {Recommendation[]}
 */
export function suppressDuplicates(recs) {
  const map = new Map();
  for (const r of recs) {
    const existing = map.get(r.id);
    if (!existing || (SEVERITY_RANK[r.severity] ?? 4) < (SEVERITY_RANK[existing.severity] ?? 4)) {
      map.set(r.id, r);
    }
  }
  return [...map.values()];
}

function sortRecommendations(recs) {
  return [...recs].sort((a, b) =>
    (SEVERITY_RANK[a.severity] ?? 4) - (SEVERITY_RANK[b.severity] ?? 4)
  );
}

// ---------------------------------------------------------------------------
// Equipment evaluation recommendations
// ---------------------------------------------------------------------------

/**
 * Generate design-coach recommendations from equipment duty evaluation results.
 * @param {object[]} components  - one-line components (flat)
 * @param {object[]} cables      - cable schedule
 * @param {object}   studies     - from getStudies()
 * @param {object[]} [catalog]   - protectiveDevices catalog
 * @returns {Recommendation[]}
 */
export function extractEquipmentEvalRecs(components, cables, studies, catalog = []) {
  if (!Array.isArray(components) || components.length === 0) return [];
  return equipmentEvalRecs(safeEvaluations(components, cables, studies, catalog) ?? []);
}

/** Null when the evaluation itself failed, so that is not read as "nothing to check". */
function safeEvaluations(components, cables, studies, catalog) {
  try {
    return evaluateEquipment(components, cables, studies, catalog);
  } catch (_) {
    return null;
  }
}

function equipmentEvalRecs(evals) {
  const recs = [];
  for (const entry of evals) {
    for (const [checkName, result] of Object.entries(entry.checks)) {
      if (!result) continue;
      if (result.status === EVAL_STATUS.FAIL) {
        recs.push({
          id: `equip:${entry.id}:${checkName}`,
          level: dutyShare(checkName, result),
          sourceStudy: 'equipmentEvaluation',
          severity: 'compliance',
          title: `${checkLabel(checkName)} failure — ${entry.label}`,
          detail: buildFailDetail(checkName, result, entry),
          location: entry.id,
          studyPage: 'equipmentevaluation.html',
          safe_to_apply: false,
        });
      }
    }
  }
  return recs;
}

/** Duty over rating, so that a worse result reads as a larger number. */
function dutyShare(checkName, result) {
  const rating = { aic: result.ratingKA, withstand: result.adjustedRatingKA, sccr: result.sccrKA }[checkName];
  return checkName === 'thermal' ? result.minMm2 / result.actualMm2 : result.faultKA / rating;
}

function checkLabel(name) {
  const MAP = { aic: 'AIC', withstand: 'Withstand', peak: 'Peak (close and latch)', momentary: 'Momentary', sccr: 'SCCR', thermal: 'Cable I²t' };
  return MAP[name] ?? name;
}

function buildFailDetail(checkName, result, entry) {
  if (checkName === 'aic')
    return `${entry.label}: fault ${result.faultKA} kA exceeds device interrupting rating ${result.ratingKA} kA. Replace with a higher-rated device.`;
  if (checkName === 'withstand')
    return `${entry.label}: fault ${result.faultKA} kA exceeds adjusted withstand ${result.adjustedRatingKA} kA at clearing time ${result.clearingTimeS} s. Upgrade device or reduce clearing time.`;
  if (checkName === 'peak')
    return `${entry.label}: fault peak ${result.faultKA} kA exceeds peak (close and latch) rating ${result.ratingKA} kA. Replace with a higher-rated device or reduce the fault current.`;
  if (checkName === 'momentary')
    return `${entry.label}: fault ${result.faultKA} kA rms asymmetrical exceeds momentary rating ${result.ratingKA} kA. Replace with a higher-rated device or reduce the fault current.`;
  if (checkName === 'sccr')
    return `${entry.label}: fault ${result.faultKA} kA exceeds equipment SCCR ${result.sccrKA} kA. Upgrade the assembly rating.`;
  if (checkName === 'thermal')
    return `${entry.label}: conductor ${result.actualMm2} mm² is below minimum ${result.minMm2} mm² for I²t duty at ${result.faultKA} kA × ${result.clearingTimeS} s.`;
  return `${entry.label}: ${checkName} failure.`;
}

// ---------------------------------------------------------------------------
// Design rule errors, and what the coach could not look at
// ---------------------------------------------------------------------------

/** Open errors of the Design Rule Checker. A tray already listed for its fill is not listed twice. */
export function extractDesignRuleRecs(findings = [], trayFillRecs = []) {
  const listedTrays = new Set(trayFillRecs.map(rec => rec.location));
  return findings
    .filter(finding => finding.severity === DRC_SEVERITY.ERROR && !finding.isAccepted)
    .filter(finding => !(finding.ruleId === 'DRC-01' && listedTrays.has(finding.location.replace(/ \(.*\)$/, ''))))
    .map(finding => ({
      id: `drc:${finding.acceptedKey}`,
      sourceStudy: 'designRuleChecker',
      severity: 'compliance',
      title: `Design rule error ${finding.ruleId} at ${finding.location}`,
      detail: [finding.message, finding.remediation].filter(Boolean).join(' '),
      location: finding.location.split(' @ ')[0],
      studyPage: 'designrulechecker.html',
      safe_to_apply: false,
    }));
}

const COACH_STUDIES = [
  ['arcFlash', 'Arc Flash', 'arcFlash.html'],
  ['shortCircuit', 'Short Circuit', 'shortCircuit.html'],
  ['loadFlow', 'Load Flow', 'loadFlow.html'],
  ['harmonics', 'Harmonics', 'harmonics.html'],
  ['groundGrid', 'Ground Grid', 'groundgrid.html'],
  ['cableThermalEnvironment', 'Cable Thermal Environment', 'cablethermalenv.html'],
];

const withCount = (count, noun) => `${count} ${noun}${count === 1 ? '' : 's'}`;
const firstFew = (labels, limit = 5) => `${labels.slice(0, limit).join(', ')}${labels.length > limit ? ` and ${labels.length - limit} more` : ''}`;

function studyGapReason(studies, assessments, key) {
  if (studies[key] == null) return 'No saved result.';
  return `${describeStudyChanges(assessments[key] || { present: true }).text} Run the study again.`;
}

/** @returns {{ area: string, reason: string, href: string }[]} what the recommendations below do not cover */
function coachGaps({ studies, studyAssessments, usableStudies, cables, components, voltageDrops, evaluations, designRules }) {
  const gaps = COACH_STUDIES
    .filter(([key]) => usableStudies[key] == null)
    .map(([key, area, href]) => ({ area, reason: studyGapReason(studies, studyAssessments, key), href }));

  const noDrop = voltageDrops.filter(result => !result.evaluated);
  if (!cables.length) gaps.push({ area: 'Voltage Drop', reason: 'No cables in the Cable Schedule.', href: 'cableschedule.html' });
  else if (noDrop.length) {
    gaps.push({
      area: 'Voltage Drop',
      reason: `${withCount(noDrop.length, 'cable')} of ${cables.length} not checked, because the current, voltage, length or size is missing: ${firstFew(noDrop.map(result => result.tag || '(no tag)'))}.`,
      href: 'voltagedropstudy.html',
    });
  }

  const incomplete = (evaluations ?? []).filter(entry => entry.status === EVAL_STATUS.INCOMPLETE);
  if (!evaluations) gaps.push({ area: 'Equipment ratings', reason: 'The equipment evaluation could not run on this data.', href: 'equipmentevaluation.html' });
  else if (!evaluations.length) gaps.push({ area: 'Equipment ratings', reason: 'No equipment to check on the One-Line.', href: 'oneline.html' });
  else if (incomplete.length) {
    gaps.push({
      area: 'Equipment ratings',
      reason: `${withCount(incomplete.length, 'item')} of ${evaluations.length} not fully checked, because a rating, a fault current or a clearing time is missing: ${firstFew(incomplete.map(entry => entry.label))}.`,
      href: 'equipmentevaluation.html',
    });
  }

  const buses = uncheckedBuses(components);
  if (buses.length) {
    gaps.push({
      area: 'Buses',
      reason: `${withCount(buses.length, 'item')} drawn as a plain bus, which has no rating check: ${firstFew(buses)}. Draw a main board as a Switchboard, Panel or MCC with its rating.`,
      href: 'equipmentevaluation.html',
    });
  }

  if (designRules.summary.status === 'not-checked' && !designRules.summary.rules.notChecked) {
    gaps.push({ area: 'Design rules', reason: 'No cables or raceways to check.', href: 'designrulechecker.html' });
  }
  designRules.coverage
    .filter(rule => rule.notChecked > 0)
    .forEach(rule => gaps.push({ area: `Design rule: ${rule.title}`, reason: rule.note, href: 'designrulechecker.html' }));
  return gaps;
}

// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------

/**
 * Run the cross-study design coach over the current project data.
 *
 * @param {{
 *   cables?: object[],
 *   trays?: object[],
 *   components?: object[],
 *   studies?: {
 *     arcFlash?: object,
 *     shortCircuit?: object,
 *     harmonics?: object,
 *     groundGrid?: object,
 *     loadFlow?: object,
 *   },
 *   deviceCatalog?: object[],
 *   studyAssessments?: object,
 *   loads?: object[], equipment?: object[], conduits?: object[], ductbanks?: object[], routeResults?: any,
 *   acceptedFindings?: object[], designBasis?: any,
 * }} projectData
 * @returns {{ recommendations: Recommendation[], summary: object, notChecked: { area: string, reason: string, href: string }[], basedOn: { key: string, label: string, href: string, state: 'current' | 'old' | 'none', text: string, reason: string }[] }}
 */
export function runDesignCoach(projectData = {}) {
  const {
    cables = [], trays = [], conduits = [], ductbanks = [], components = [], studies = {}, studyAssessments = {}, deviceCatalog = [], loads = [],
    acceptedFindings = [], designBasis = null,
  } = projectData;
  const usableStudies = { ...studies };
  Object.entries(studyAssessments || {}).forEach(([studyKey, assessment]) => {
    const validity = assessment?.validity?.state || assessment?.validity;
    if (assessment && (assessment.eligible !== true || ['unevaluated', 'unknown', 'partial'].includes(validity))) {
      delete usableStudies[studyKey];
    }
  });

  const voltageDrops = cables.length
    ? runVoltageDropStudy(cables, { loads, loadFlow: usableStudies.loadFlow ?? null, limits: voltageDropLimits(designBasis), raceways: { trays, conduits, ductbanks } }).results
    : [];
  const evaluations = safeEvaluations(components, cables, usableStudies, deviceCatalog);
  const designRules = runProjectDesignRules(projectData, { acceptedFindings });
  const trayFillRecs = extractTrayFillRecs(trays, cables, Number(designLimits(designBasis).fillLimitPct.value));

  const all = [
    ...extractVoltageDropRecs(cables, voltageDrops),
    ...extractDesignRuleRecs(designRules.findings, trayFillRecs),
    ...extractArcFlashRecs(usableStudies.arcFlash),
    ...extractShortCircuitRecs(usableStudies.shortCircuit),
    ...trayFillRecs,
    ...extractHarmonicsRecs(usableStudies.harmonics),
    ...extractGroundGridRecs(usableStudies.groundGrid),
    ...extractLoadFlowRecs(usableStudies.loadFlow),
    ...equipmentEvalRecs(evaluations ?? []),
    ...extractThermalEnvRecs(usableStudies.cableThermalEnvironment),
  ];

  const unique = suppressDuplicates(all);
  const recommendations = sortRecommendations(unique);

  const notChecked = coachGaps({ studies, studyAssessments: studyAssessments || {}, usableStudies, cables, components, voltageDrops, evaluations, designRules });

  const summary = {
    total: recommendations.length,
    safety: recommendations.filter(r => r.severity === 'safety').length,
    compliance: recommendations.filter(r => r.severity === 'compliance').length,
    efficiency: recommendations.filter(r => r.severity === 'efficiency').length,
    missing_data: recommendations.filter(r => r.severity === 'missing_data').length,
    not_checked: notChecked.length,
  };

  const basedOn = COACH_STUDIES.map(([key, label, href]) => ({
    key, label, href,
    state: usableStudies[key] != null ? 'current' : studies[key] == null ? 'none' : 'old',
    text: usableStudies[key] != null ? 'Current' : studies[key] == null ? 'Not run' : 'Left out',
    reason: usableStudies[key] != null ? '' : studyGapReason(studies, studyAssessments || {}, key),
  }));

  return { recommendations, summary, notChecked, basedOn };
}
