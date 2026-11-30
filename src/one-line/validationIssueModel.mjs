// @ts-check
// The One-Line validation issues as data: which issues belong to a component,
// the tooltip and badge each flagged component shows, the quick fix offered
// for an issue, and the counts and messages the panels print. Nothing here
// touches the DOM; validationIssueView.mjs draws the results.

/**
 * @typedef {{ id?: string, label?: string, voltage?: unknown, rating?: unknown }} ValidationComponent
 * @typedef {{
 *   component?: any,
 *   source?: any,
 *   target?: any,
 *   componentId?: string,
 *   sourceId?: string,
 *   targetId?: string,
 *   message?: string,
 *   code?: string,
 *   connectionIndex?: number
 * }} ValidationIssue
 * @typedef {{ top: number, right: number }} BadgeBounds
 */

/** How many issues the right rail lists before pointing at the full list. */
export const RIGHT_RAIL_ISSUE_LIMIT = 12;

/**
 * @param {unknown} ref
 * @param {ValidationComponent} comp
 */
function refersTo(ref, comp) {
  if (!ref) return false;
  if (ref === comp) return true;
  if (comp.id == null || comp.id === '') return false;
  if (typeof ref === 'string') return ref === comp.id;
  return typeof ref === 'object' && /** @type {{ id?: unknown }} */ (ref).id === comp.id;
}

/**
 * Issues that name a component as their component, source or target: by
 * object, by `{ id }`, by id string (how the validation passes file them), or
 * by one of the `*Id` fields.
 *
 * @param {readonly (ValidationIssue | null | undefined)[]} issues
 * @param {ValidationComponent | null | undefined} comp
 * @returns {ValidationIssue[]}
 */
export function issuesForComponent(issues, comp) {
  if (!comp) return [];
  const hasId = comp.id != null && comp.id !== '';
  /** @type {ValidationIssue[]} */
  const matches = [];
  issues.forEach(issue => {
    if (!issue) return;
    if (refersTo(issue.component, comp)
      || refersTo(issue.target, comp)
      || refersTo(issue.source, comp)
      || (hasId && (issue.targetId === comp.id
        || issue.sourceId === comp.id
        || issue.componentId === comp.id))) {
      matches.push(issue);
    }
  });
  return matches;
}

/**
 * Issue messages grouped by the component id they are filed under, in the
 * order the components first appear.
 *
 * @param {readonly ValidationIssue[]} issues
 * @returns {Map<string, string[]>}
 */
export function groupIssueMessagesByComponent(issues) {
  /** @type {Map<string, string[]>} */
  const grouped = new Map();
  issues.forEach(issue => {
    const key = String(issue.component);
    const messages = grouped.get(key);
    if (messages) messages.push(String(issue.message));
    else grouped.set(key, [String(issue.message)]);
  });
  return grouped;
}

/**
 * The plain tooltip a component carries before any issue is added: label,
 * voltage and rating, one per line.
 *
 * @param {ValidationComponent} comp
 * @param {{
 *   resolveComponentVoltageVolts: (comp: ValidationComponent) => number | null | undefined,
 *   formatVoltage: (volts: number) => string
 * }} deps
 * @returns {string}
 */
export function componentTooltip(comp, { resolveComponentVoltageVolts, formatVoltage }) {
  /** @type {string[]} */
  const lines = [];
  if (comp.label) lines.push(`Label: ${comp.label}`);
  const volts = resolveComponentVoltageVolts(comp);
  if (typeof volts === 'number' && Number.isFinite(volts) && volts > 0) {
    lines.push(`Voltage: ${formatVoltage(volts)}`);
  } else if (comp.voltage) {
    lines.push(`Voltage: ${comp.voltage}`);
  }
  if (comp.rating) lines.push(`Rating: ${comp.rating}`);
  return lines.join('\n');
}

/**
 * The tooltip once a component's issue messages are appended to it.
 *
 * @param {string | null | undefined} existing
 * @param {readonly string[]} messages
 */
export function tooltipWithIssues(existing, messages) {
  const issueText = messages.join('\n');
  return existing ? `${existing}\n${issueText}` : issueText;
}

/**
 * Where the issue badge sits (the component's top-right corner) and what it
 * says: "!" for one issue, otherwise the count, capped at 9.
 *
 * @param {readonly string[]} messages
 * @param {BadgeBounds} bounds
 */
export function issueBadge(messages, bounds) {
  const x = bounds.right - 7;
  const y = bounds.top + 7;
  return {
    x,
    y,
    radius: 6,
    textY: y + 2.5,
    text: messages.length > 1 ? String(Math.min(messages.length, 9)) : '!',
    title: messages.join('\n'),
    count: messages.length
  };
}

/** @type {Readonly<Record<string, string>>} */
const QUICK_FIX_LABELS = Object.freeze({
  'voltage-mismatch': 'Assign upstream voltage',
  'provisional-cable': 'Create cable row',
  'missing-schedule-link': 'Link schedule row',
  unconnected: 'Mark assumption'
});

/**
 * The quick-fix button label for an issue, or '' when it has none.
 *
 * @param {ValidationIssue | null | undefined} issue
 */
export function quickFixLabel(issue) {
  if (!issue || !issue.code) return '';
  return Object.prototype.hasOwnProperty.call(QUICK_FIX_LABELS, issue.code) ? QUICK_FIX_LABELS[issue.code] : '';
}

/** @param {number} count */
export function issueCountLabel(count) {
  return count ? `${count} issue${count === 1 ? '' : 's'}` : 'No validation issues';
}

/** @param {number} count */
export function validationToastMessage(count) {
  return count ? `Validation found ${count} issue${count === 1 ? '' : 's'}` : 'Diagram valid';
}

/** @param {number} count */
export function remainingIssuesMessage(count) {
  return `${count - RIGHT_RAIL_ISSUE_LIMIT} more issue(s). Use Validate for the full Fix-it list.`;
}
