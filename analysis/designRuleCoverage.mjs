// @ts-check
/**
 * What the Design Rule Checker looked at, rule by rule.
 *
 * A rule with no findings can mean three different things: everything it looked at is fine, there was nothing
 * of that kind in the project, or it could not look because data was missing. Only the first is a pass.
 */
import { addToGroup } from '../utils/addToGroup.mjs';

/**
 * @typedef {{ item: string, reason: string }} MissedItem
 * @typedef {'failed'|'not-checked'|'incomplete'|'skipped'|'warning'|'accepted'|'passed'|'none'} RuleStatus
 * @typedef {{
 *   ruleId: string, title: string, reference: string, status: RuleStatus,
 *   checked: number, notChecked: number, errors: number, warnings: number, nearLimit: number,
 *   accepted: number, acceptedErrors: number, compartments: number, checkedItems: string[], missed: MissedItem[], assumed: MissedItem[], note: string,
 * }} RuleCoverage
 * @typedef {{
 *   check: (ruleId: string, item: string, of?: string) => void,
 *   miss: (ruleId: string, item: string, reason: string, of?: string) => void,
 *   assume: (ruleId: string, item: string, assumption: string) => void,
 *   entries: Map<string, { checked: Map<string, string>, missed: Map<string, { reason: string, of: string }>, assumed: Map<string, Set<string>> }>,
 * }} CoverageRecorder
 */

/** Every rule in the order it is shown, with what to say when the project has nothing of that kind. */
export const DRC_RULES = Object.freeze([
  { ruleId: 'DRC-01', title: 'Cable tray fill', reference: 'NEC 392.22', none: 'No cable trays in this project.' },
  { ruleId: 'DRC-10', title: 'Conduit fill', reference: 'NEC Chapter 9, Table 1', none: 'No conduits in this project.' },
  { ruleId: 'DRC-03', title: 'Ampacity of power cables in trays', reference: 'NEC 392.80; Table 310.16', none: 'No power cables in this project.' },
  { ruleId: 'DRC-09', title: 'Overcurrent protection of conductors', reference: 'NEC 240.4; 430.22', none: 'No power cables in this project.' },
  { ruleId: 'DRC-04', title: 'Equipment grounding conductors', reference: 'NEC 250.122', none: 'No power cables in this project.' },
  { ruleId: 'DRC-07', title: 'Parallel conductors', reference: 'NEC 310.10', none: 'No parallel conductors in this project.' },
  { ruleId: 'DRC-02', title: 'Separation of cable groups in trays', reference: 'NEC 392.6', none: 'No tray holds two or more cables.' },
  { ruleId: 'DRC-06', title: 'Data cables beside power cables', reference: 'TIA-568.0-D', none: 'No tray holds two or more cables.' },
  { ruleId: 'DRC-05', title: 'Cables with a route', reference: '', none: 'No cables in this project.' },
  { ruleId: 'DRC-08', title: 'Equipment in hazardous areas', reference: 'NEC Article 500; IEC 60079', none: '' },
]);

/** Text for a rule's status. "Not checked" is never counted as passed. */
export const DRC_RULE_STATUS_TEXT = Object.freeze({
  failed: 'Failed',
  'not-checked': 'Not checked',
  incomplete: 'Partly checked',
  skipped: 'Not checked (switched off)',
  warning: 'Warnings to review',
  accepted: 'Accepted risk',
  passed: 'Passed',
  none: 'Nothing to check',
});

/**
 * `of` names the thing to count when a rule looks at parts of it, such as the tray of a compartment.
 * `assume` names a value that was missing on a checked item and what was taken for it.
 * @returns {CoverageRecorder}
 */
export function createRuleCoverage() {
  /** @type {CoverageRecorder['entries']} */
  const entries = new Map();
  const entry = ruleId => {
    const found = entries.get(ruleId) ?? { checked: new Map(), missed: new Map(), assumed: new Map() };
    entries.set(ruleId, found);
    return found;
  };
  return {
    entries,
    check: (ruleId, item, of = item) => { entry(ruleId).checked.set(item, of); },
    miss: (ruleId, item, reason, of = item) => { entry(ruleId).missed.set(item, { reason, of }); },
    assume: (ruleId, item, assumption) => {
      const { assumed } = entry(ruleId);
      assumed.set(item, (assumed.get(item) ?? new Set()).add(assumption));
    },
  };
}

/** @returns {RuleStatus} */
function ruleStatus({ errors, checked, notChecked, warnings, accepted, skipped }) {
  if (skipped) return checked + notChecked > 0 ? 'skipped' : 'none';
  if (errors) return 'failed';
  if (!checked && notChecked) return 'not-checked';
  if (!checked) return accepted ? 'accepted' : 'none';
  if (notChecked) return 'incomplete';
  if (warnings) return 'warning';
  return accepted ? 'accepted' : 'passed';
}

/**
 * @param {CoverageRecorder} recorder
 * @param {import('./designRuleChecker.mjs').DrcFinding[]} findings with isAccepted already set
 * @param {{ skipped?: string[] }} [options] ids of the rules that were switched off
 * @returns {RuleCoverage[]}
 */
export function summarizeRuleCoverage(recorder, findings, { skipped = [] } = {}) {
  return DRC_RULES
    // Hazardous areas are checked only when their results are handed over.
    .filter(rule => rule.ruleId !== 'DRC-08' || recorder.entries.has(rule.ruleId))
    .map(rule => {
      const entry = recorder.entries.get(rule.ruleId);
      const own = findings.filter(finding => finding.ruleId === rule.ruleId);
      const accepted = own.filter(finding => finding.isAccepted);
      // A reviewer who accepted "not checked" for an item has dealt with it.
      const acceptedItems = new Set(accepted.filter(finding => finding.notEvaluated).flatMap(finding => [finding.location, ...(finding.items ?? [])]));
      const missed = [...(entry?.missed ?? [])]
        .filter(([item]) => !acceptedItems.has(item))
        .map(([item, { reason, of }]) => ({ item, reason, of }));
      const missedItems = new Set(missed.map(({ item }) => item));
      const missedWhole = new Set(missed.map(({ of }) => of));
      const checkedParts = [...(entry?.checked ?? [])].filter(([item]) => !missedItems.has(item));
      const checkedItems = checkedParts.map(([item]) => item);
      const assumed = [...(entry?.assumed ?? [])].filter(([item]) => !missedItems.has(item))
        .flatMap(([item, reasons]) => [...reasons].map(reason => ({ item, reason })));
      const checkedWhole = new Set(checkedParts.map(([, of]) => of).filter(of => !missedWhole.has(of)));
      const open = own.filter(finding => !finding.isAccepted);
      const counts = {
        checked: checkedWhole.size,
        notChecked: missedWhole.size,
        errors: open.filter(finding => finding.severity === 'error').length,
        warnings: open.filter(finding => finding.severity === 'warning' && !finding.notEvaluated && !finding.nearLimit).length,
        nearLimit: open.filter(finding => finding.nearLimit).length,
        accepted: accepted.length,
        acceptedErrors: accepted.filter(finding => finding.severity === 'error').length,
      };
      const status = ruleStatus({ ...counts, checked: checkedItems.length, skipped: skipped.includes(rule.ruleId) });
      return {
        ruleId: rule.ruleId,
        title: rule.title,
        reference: rule.reference,
        status,
        ...counts,
        // A tray with compartments is one tray, however many of its compartments were looked at.
        compartments: rule.ruleId === 'DRC-01' && checkedItems.length > checkedWhole.size ? checkedItems.length : 0,
        checkedItems,
        missed: missed.map(({ item, reason }) => ({ item, reason })),
        assumed,
        note: coverageNote(rule, status, missed, assumed),
      };
    });
}

function coverageNote(rule, status, missed, assumed) {
  if (status === 'none') return rule.none;
  if (status === 'skipped') return 'This check was switched off for this run.';
  return [missedText(missed), missedText(assumed)].filter(Boolean).join(' ');
}

/** How many were checked, with the compartments when trays have them: "3 (5 compartments)". @param {RuleCoverage} rule */
export const checkedCountText = rule => `${rule.checked}${rule.compartments ? ` (${rule.compartments} compartment${rule.compartments === 1 ? '' : 's'})` : ''}`;

/** Items that were not checked, grouped by reason: "No load current: C1, C2." */
export function missedText(missed, limit = 5) {
  const byReason = new Map();
  missed.forEach(({ item, reason }) => addToGroup(byReason, reason, item));
  return [...byReason].map(([reason, items]) => {
    const more = items.length > limit ? ` and ${items.length - limit} more` : '';
    return `${reason[0].toUpperCase()}${reason.slice(1)}: ${items.slice(0, limit).join(', ')}${more}.`;
  }).join(' ');
}

/**
 * The status of the whole run and the number of rules in each state.
 * @param {RuleCoverage[]} coverage
 * @param {number} notEvaluated findings that say something could not be checked
 * @returns {{ status: 'passed'|'failed'|'incomplete'|'not-checked', rules: { passed: number, failed: number, review: number, notChecked: number, nothingToCheck: number } }}
 */
export function overallCoverage(coverage, notEvaluated = 0) {
  const count = (...statuses) => coverage.filter(rule => statuses.includes(rule.status)).length;
  const rules = {
    passed: count('passed'),
    failed: count('failed'),
    review: count('warning', 'accepted'),
    notChecked: count('not-checked', 'incomplete', 'skipped'),
    nothingToCheck: count('none'),
  };
  // Whether a cable has a route says nothing about the design rules.
  const design = coverage.filter(rule => rule.ruleId !== 'DRC-05');
  if (rules.failed) return { status: 'failed', rules };
  if (!design.some(rule => rule.status !== 'skipped' && (rule.checked || rule.accepted))) return { status: 'not-checked', rules };
  return { status: rules.notChecked || notEvaluated ? 'incomplete' : 'passed', rules };
}
