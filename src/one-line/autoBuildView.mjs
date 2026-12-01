// The One-Line Auto-Build dialog body: what the build would add, from
// autoBuildSummaryRows in autoBuildModel.mjs.

import { autoBuildSummaryRows } from './autoBuildModel.mjs';

export const AUTO_BUILD_DIALOG = Object.freeze({
  title: 'Auto-Build One-Line',
  description: 'Create missing source, equipment, load, and provisional cable links from current project schedules.',
  primaryText: 'Build One-Line',
  secondaryText: 'Cancel',
  note: 'Generated items are marked as assumptions and can be approved, edited, or re-linked after placement.'
});

/**
 * Fill the dialog body with the plan's counts and the assumptions note.
 *
 * @param {HTMLElement} body
 * @param {import('./autoBuildModel.mjs').AutoBuildPlan} plan
 */
export function renderAutoBuildSummary(body, plan) {
  const doc = body.ownerDocument;
  const summary = doc.createElement('div');
  summary.className = 'auto-build-summary';
  autoBuildSummaryRows(plan).forEach(([label, value]) => {
    const row = doc.createElement('div');
    row.className = 'auto-build-summary-row';
    const name = doc.createElement('span');
    name.textContent = label;
    const count = doc.createElement('strong');
    count.textContent = value;
    row.append(name, count);
    summary.appendChild(row);
  });
  const note = doc.createElement('p');
  note.className = 'modal-note';
  note.textContent = AUTO_BUILD_DIALOG.note;
  body.append(summary, note);
}
