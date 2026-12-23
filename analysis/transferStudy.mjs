// @ts-check
// Transfer-sequence study: the short-circuit duty at every step of a switching sequence.
//
// A transfer (a tie closing, a main opening, a generator breaker closing) is a sequence of switch
// operations, and the fault duty changes with every one of them. Closed-transition steps put two sources
// in parallel for a moment, which is usually the highest duty of the whole sequence; open-transition steps
// can leave a bus with no source at all, and a bus with no closed path to a source has no fault current.
//
// Each step is the previous step's switch states plus its own operations, applied to a copy of the drawing
// where the shared open-switch rule (analysis/switchState.mjs) reads them. The short-circuit study is run
// on each step, so everything it models (network solution, motors, converters, zero sequence) is in the
// result. The study does not model the dynamics of the transfer, only the configuration after each step.

import { runShortCircuit } from './shortCircuit.mjs';
import { governingFault } from './governingFault.mjs';
import { isSwitchOpen } from './switchState.mjs';
import { joinSheetLinks } from './sheetLinkJoin.mjs';
import { ENCLOSURE_INTERRUPTING_FIELDS, enteredValues } from './equipmentRatings.mjs';

/**
 * @typedef {{ id: string, state: 'open' | 'closed' }} SwitchOperation
 * @typedef {{ label?: string, operations: SwitchOperation[] }} TransferStep
 * @typedef {{
 *   energized: boolean, tag: string, kA: number | null, kind: string | null, ratingKA: number | null,
 *   overDuty: boolean | null
 * }} BusDuty
 * @typedef {{ sources: string[], components: string[] }} EnergizedRegion
 * @typedef {{
 *   index: number, label: string, operations: SwitchOperation[], states: Record<string, 'open' | 'closed'>,
 *   regions: EnergizedRegion[], paralleled: boolean, deEnergized: string[], buses: Record<string, BusDuty>
 * }} StepResult
 * @typedef {{ kA: number, stepIndex: number, stepLabel: string, ratingKA: number | null, overDuty: boolean | null, marginKA: number | null, incomplete?: boolean }} WorstCase
 *   `incomplete`: at some step the bus was energized but the study could give it no current, so the worst case is not known
 * @typedef {{ code: string, message: string, stepIndex?: number, id?: string }} TransferIssue
 * @typedef {{ steps: StepResult[], worstCase: Record<string, WorstCase>, issues: TransferIssue[] }} TransferStudyResult
 */

const SWITCH_TYPES = new Set(['breaker', 'fuse', 'recloser', 'switch', 'contactor', 'disconnect']);
const SOURCE_TYPES = new Set(['utility_source', 'generator', 'pv_inverter', 'ups', 'solar', 'pv', 'bess', 'bess_inverter', 'ibr']);
/** The fields Equipment Evaluation reads for a bus or switchboard. */
const RATING_FIELDS = Object.freeze([...ENCLOSURE_INTERRUPTING_FIELDS, 'short_circuit_rating_ka']);

/** @param {any} comp */
const isSource = comp => SOURCE_TYPES.has(`${comp?.type || ''}`.toLowerCase()) || SOURCE_TYPES.has(`${comp?.subtype || ''}`.toLowerCase());
/** @param {any} comp */
const isBusLike = comp => comp?.subtype === 'Bus' || comp?.type === 'bus' || comp?.type === 'switchboard' || comp?.type === 'switchgear';
/** @param {any} comp */
const tagOf = comp => String(comp?.tag || comp?.ref || comp?.label || comp?.id);

/**
 * The interrupting rating of a bus. Where several fields hold one, the lowest counts, as in Equipment Evaluation.
 *
 * @param {any} comp
 * @returns {number | null}
 */
const ratingOf = comp => enteredValues(comp, RATING_FIELDS)[0] ?? null;

/**
 * A copy of the drawing with the given switch states written where the shared rule reads them.
 *
 * @param {any[]} components
 * @param {Record<string, 'open' | 'closed'>} states
 * @param {string} operatingState
 */
function applyStates(components, states, operatingState) {
  const copy = structuredClone(components);
  for (const comp of copy) {
    const state = states[comp?.id];
    if (!state) continue;
    comp.props = { ...(comp.props || {}), state };
    const override = comp.operatingStates?.[operatingState];
    if (override && typeof override === 'object') override.state = state;
    comp.state = state;
  }
  return copy;
}

/**
 * Regions that are energized: the connected parts of the drawing, with the open devices removed, that
 * contain at least one source.
 *
 * @param {any[]} drawn
 * @param {string} operatingState
 * @returns {EnergizedRegion[]}
 */
function energizedRegions(drawn, operatingState) {
  // Off-page link pairs are joined so a bus on another sheet is in its source's region.
  const components = joinSheetLinks(drawn).components;
  const byId = new Map(components.map(comp => [comp.id, comp]));
  /** @type {Map<string, Set<string>>} */
  const graph = new Map();
  const link = (/** @type {string} */ a, /** @type {string} */ b) => {
    if (!graph.has(a)) graph.set(a, new Set());
    /** @type {Set<string>} */ (graph.get(a)).add(b);
  };
  const open = (/** @type {any} */ comp) => SWITCH_TYPES.has(`${comp?.type || ''}`.toLowerCase()) && isSwitchOpen(comp, operatingState);
  for (const comp of components) {
    if (!comp?.id || open(comp)) continue;
    graph.set(comp.id, graph.get(comp.id) || new Set());
    for (const connection of comp.connections || []) {
      const target = byId.get(connection?.target);
      if (!target || target === comp || open(target)) continue;
      link(comp.id, target.id);
      link(target.id, comp.id);
    }
  }
  /** @type {EnergizedRegion[]} */
  const regions = [];
  const seen = new Set();
  for (const comp of components) {
    if (!comp?.id || seen.has(comp.id) || !graph.has(comp.id) || open(comp)) continue;
    const members = [];
    const queue = [comp.id];
    seen.add(comp.id);
    while (queue.length) {
      const id = /** @type {string} */ (queue.shift());
      members.push(id);
      for (const next of graph.get(id) || []) {
        if (seen.has(next)) continue;
        seen.add(next);
        queue.push(next);
      }
    }
    const sources = members.filter(id => isSource(byId.get(id)));
    if (sources.length) regions.push({ sources, components: members });
  }
  return regions;
}

/**
 * @param {{
 *   components: any[], steps: TransferStep[], cables?: any[], options?: Record<string, any>,
 *   initialStates?: Record<string, 'open' | 'closed'>
 * }} input
 * @returns {TransferStudyResult}
 */
export function runTransferStudy({ components, steps, cables = [], options = {}, initialStates = {} }) {
  /** @type {TransferIssue[]} */
  const issues = [];
  const operatingState = options.operatingState || 'normal';
  const byId = new Map(components.map(comp => [comp?.id, comp]));
  /** @type {Record<string, 'open' | 'closed'>} */
  const states = {};
  for (const comp of components) {
    if (comp?.id && SWITCH_TYPES.has(`${comp.type || ''}`.toLowerCase())) states[comp.id] = isSwitchOpen(comp, operatingState) ? 'open' : 'closed';
  }
  for (const [id, state] of Object.entries(initialStates)) states[id] = state;

  const sequence = [{ label: 'Initial state', operations: /** @type {SwitchOperation[]} */ ([]) }, ...steps];
  /** @type {StepResult[]} */
  const results = [];
  /** @type {Record<string, WorstCase>} */
  const worstCase = {};

  /** @type {Set<string>} */
  const unevaluated = new Set();

  sequence.forEach((step, index) => {
    const label = step.label || (index === 0 ? 'Initial state' : `Step ${index}`);
    for (const operation of step.operations || []) {
      const target = byId.get(operation?.id);
      if (!target) {
        issues.push({ code: 'UNKNOWN_DEVICE', message: `Step ${index}: no component "${operation?.id}" on the drawing.`, stepIndex: index, id: operation?.id });
        continue;
      }
      if (!SWITCH_TYPES.has(`${target.type || ''}`.toLowerCase())) {
        issues.push({ code: 'NOT_A_SWITCHING_DEVICE', message: `Step ${index}: ${tagOf(target)} is not a switching device, so it was not operated.`, stepIndex: index, id: operation.id });
        continue;
      }
      if (operation.state !== 'open' && operation.state !== 'closed') {
        issues.push({ code: 'INVALID_STATE', message: `Step ${index}: ${tagOf(target)} must be set to "open" or "closed".`, stepIndex: index, id: operation.id });
        continue;
      }
      states[operation.id] = operation.state;
    }
    const configured = applyStates(components, states, operatingState);
    const regions = energizedRegions(configured, operatingState);
    const live = new Set(regions.flatMap(region => region.components));
    const study = runShortCircuit(configured, { ...options, cables: options.cables ?? cables });
    /** @type {Record<string, BusDuty>} */
    const buses = {};
    /** @type {string[]} */
    const deEnergized = [];
    for (const comp of configured) {
      if (!comp?.id || !isBusLike(comp)) continue;
      const rating = ratingOf(comp);
      if (!live.has(comp.id)) {
        // No closed path to a source: no fault current, whatever a radial walk would say.
        deEnergized.push(comp.id);
        buses[comp.id] = { energized: false, tag: tagOf(comp), kA: null, kind: null, ratingKA: rating, overDuty: null };
        continue;
      }
      const governing = governingFault(study[comp.id]);
      const kA = governing ? governing.kA : null;
      buses[comp.id] = { energized: true, tag: tagOf(comp), kA, kind: governing ? governing.kind : null, ratingKA: rating, overDuty: kA !== null && rating !== null ? kA > rating : null };
      if (kA === null) {
        unevaluated.add(comp.id);
        const reason = (study[comp.id]?.requiredInputs || [])[0];
        issues.push({ code: 'NOT_EVALUATED', message: `${label}: no fault current for ${tagOf(comp)}.${reason ? ` ${reason}` : ''}`, stepIndex: index, id: comp.id });
      }
      if (kA !== null && (!worstCase[comp.id] || kA > worstCase[comp.id].kA)) {
        worstCase[comp.id] = { kA, stepIndex: index, stepLabel: label, ratingKA: rating, overDuty: rating !== null ? kA > rating : null, marginKA: rating !== null ? rating - kA : null };
      }
    }
    results.push({
      index,
      label,
      operations: (step.operations || []).map(operation => ({ id: operation.id, state: operation.state })),
      states: { ...states },
      regions,
      paralleled: regions.some(region => region.sources.length > 1),
      deEnergized,
      buses
    });
  });
  // A step with no result may be the worst one, so the others can show a bus over its rating but not within it.
  unevaluated.forEach(id => {
    const worst = worstCase[id];
    if (worst) worstCase[id] = { ...worst, incomplete: true, overDuty: worst.overDuty === true ? true : null };
  });
  return { steps: results, worstCase, issues };
}
