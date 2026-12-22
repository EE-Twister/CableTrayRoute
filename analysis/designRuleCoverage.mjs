// @ts-check
/**
 * What the Design Rule Checker looked at, rule by rule.
 *
 * A rule with no findings can mean three different things: everything it looked at is fine, there was nothing
 * of that kind in the project, or it could not look because data was missing. Only the first is a pass.
 */

/**
 * @typedef {{ item: string, reason: string }} MissedItem
 * @typedef {'failed'|'not-checked'|'incomplete'|'skipped'|'warning'|'accepted'|'passed'|'none'} RuleStatus
 * @typedef {{
 *   ruleId: string, title: string, reference: string, status: RuleStatus,
 *   checked: number, notChecked: number, errors: number, warnings: number, nearLimit: number,
 *   accepted: number, acceptedErrors: number, checkedItems: string[], missed: MissedItem[], note: string,
 * }} RuleCoverage
 * @typedef {{
 *   check: (ruleId: string, item: string) => void,
 *   miss: (ruleId: string, item: string, reason: string) => void,
 *   entries: Map<string, { checked: Set<string>, missed: Map<string, string> }>,
 * }} CoverageRecorder
 */

/** Every rule in the order it is shown, with what to say when the project has nothing of that kind. */
export const DRC_RULES = Object.freeze([
  { ruleId: 'DRC-01', title: 'Cable tray fill', reference: 'NEC 392.22', none: 'No cable trays in this project.' },
  { ruleId: 'DRC-10', title: 'Conduit fill', reference: 'NEC Chapter 9, Table 1', none: 'No conduits outside ductbanks. Conduits inside a ductbank are not checked here. Use Conduit Fill for them.' },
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

/** @returns {CoverageRecorder} */
export function createRuleCoverage() {
  /** @type {CoverageRecorder['entries']} */
  const entries = new Map();
  const entry = ruleId => {
    const found = entries.get(ruleId) ?? { checked: new Set(), missed: new Map() };
    entries.set(ruleId, found);
    return found;
  };
  return {
    entries,
    check: (ruleId, item) => { entry(ruleId).checked.add(item); },
    miss: (ruleId, item, reason) => { entry(ruleId).missed.set(item, reason); },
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
        .map(([item, reason]) => ({ item, reason }));
      const missedItems = new Set(missed.map(({ item }) => item));
      const checkedItems = [...(entry?.checked ?? [])].filter(item => !missedItems.has(item));
      const open = own.filter(finding => !finding.isAccepted);
      const counts = {
        checked: checkedItems.length,
        notChecked: missed.length,
        errors: open.filter(finding => finding.severity === 'error').length,
        warnings: open.filter(finding => finding.severity === 'warning' && !finding.notEvaluated && !finding.nearLimit).length,
        nearLimit: open.filter(finding => finding.nearLimit).length,
        accepted: accepted.length,
        acceptedErrors: accepted.filter(finding => finding.severity === 'error').length,
      };
      const status = ruleStatus({ ...counts, skipped: skipped.includes(rule.ruleId) });
      return {
        ruleId: rule.ruleId,
        title: rule.title,
        reference: rule.reference,
        status,
        ...counts,
        checkedItems,
        missed,
        note: coverageNote(rule, status, missed),
      };
    });
}

function coverageNote(rule, status, missed) {
  if (status === 'none') return rule.none;
  if (status === 'skipped') return 'This check was switched off for this run.';
  return missedText(missed);
}

/** Items that were not checked, grouped by reason: "No load current: C1, C2." */
export function missedText(missed, limit = 5) {
  const byReason = new Map();
  missed.forEach(({ item, reason }) => byReason.set(reason, [...(byReason.get(reason) ?? []), item]));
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
