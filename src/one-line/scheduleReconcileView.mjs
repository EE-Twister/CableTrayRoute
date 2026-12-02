// The "Review Shared Project Data" dialog: it shows what reconciling the
// diagram with the shared schedules would create, update or leave in
// conflict, and applies the safe changes on confirm. The wording and rows
// are in scheduleReconcileModel.mjs; oneline.js supplies the preview and
// stores the result.

import {
  reconcileAffectedRows,
  reconcileAppliedMessage,
  reconcileConflictSummary,
  reconcileCountRows,
  reconcileHasChanges,
  reconcileIntro,
  reconcileSummaryCards
} from './scheduleReconcileModel.mjs';

export const RECONCILE_DIALOG = Object.freeze({
  title: 'Review Shared Project Data',
  description: 'One-Line saves update shared project records automatically. Use this review to inspect unresolved identity or legacy-data differences.',
  applyText: 'Apply Safe Changes',
  closeText: 'Close',
  cancelText: 'Cancel'
});

/**
 * @param {Document} doc
 * @param {string} tag
 * @param {string} text
 */
function textElement(doc, tag, text) {
  const el = doc.createElement(tag);
  el.textContent = text;
  return el;
}

/**
 * @param {Document} doc
 * @param {string[]} headings
 * @param {string[][]} rows
 * @param {string} className
 * @param {string} label
 */
function dataTable(doc, headings, rows, className, label) {
  const table = doc.createElement('table');
  table.className = className;
  table.setAttribute('aria-label', label);
  const thead = doc.createElement('thead');
  const headRow = doc.createElement('tr');
  headings.forEach(heading => headRow.appendChild(textElement(doc, 'th', heading)));
  thead.appendChild(headRow);
  const tbody = doc.createElement('tbody');
  rows.forEach(values => {
    const row = doc.createElement('tr');
    values.forEach(value => row.appendChild(textElement(doc, 'td', String(value))));
    tbody.appendChild(row);
  });
  table.append(thead, tbody);
  return table;
}

/**
 * Append the summary cards, the per-schedule table and, when there are
 * affected records, a collapsible list of them.
 *
 * @param {Document} doc
 * @param {HTMLElement} container
 * @param {Record<string, any>} preview
 */
export function appendReconcileTable(doc, container, preview) {
  const cards = doc.createElement('div');
  cards.className = 'reconcile-summary-grid';
  reconcileSummaryCards(preview).forEach(([label, value]) => {
    const card = doc.createElement('article');
    card.append(textElement(doc, 'span', label), textElement(doc, 'strong', String(value)));
    cards.appendChild(card);
  });
  container.appendChild(cards);
  container.appendChild(dataTable(doc, ['Schedule', 'New', 'Safe updates', 'Decision fields', 'Unchanged'], reconcileCountRows(preview), 'data-table', 'Schedule reconcile preview'));

  const affected = reconcileAffectedRows(preview);
  if (!affected.length) return;
  const details = doc.createElement('details');
  details.appendChild(textElement(doc, 'summary', `${affected.length} affected record(s)`));
  details.appendChild(dataTable(doc, ['Schedule', 'Action', 'Record', 'Fields'], affected, 'data-table reconcile-affected-table', 'Affected schedule records'));
  container.appendChild(details);
}

/**
 * Append the conflict summary, if any.
 *
 * @param {Document} doc
 * @param {HTMLElement} container
 * @param {Record<string, any>} preview
 */
export function appendConflictSummary(doc, container, preview) {
  const summary = reconcileConflictSummary(preview);
  if (!summary) return;
  const details = doc.createElement('details');
  details.appendChild(textElement(doc, 'summary', summary.heading));
  const list = doc.createElement('ul');
  summary.lines.forEach(line => list.appendChild(textElement(doc, 'li', line)));
  details.appendChild(list);
  container.appendChild(details);
}

/**
 * @param {{
 *   doc: Document,
 *   openModal: (options: Record<string, any>) => Promise<unknown>,
 *   preview: Record<string, any>,
 *   applyPreview: (preview: Record<string, any>) => void,
 *   showToast: (message: string) => void
 * }} deps
 */
export function openScheduleReconcileDialog({ doc, openModal, preview, applyPreview, showToast }) {
  const hasChanges = reconcileHasChanges(preview);
  return openModal({
    title: RECONCILE_DIALOG.title,
    description: RECONCILE_DIALOG.description,
    primaryText: hasChanges ? RECONCILE_DIALOG.applyText : RECONCILE_DIALOG.closeText,
    secondaryText: hasChanges ? RECONCILE_DIALOG.cancelText : null,
    defaultWidth: 'wide',
    onSubmit() {
      if (!hasChanges) return true;
      applyPreview(preview);
      showToast(reconcileAppliedMessage(preview));
      return true;
    },
    /** @param {HTMLElement} container */
    render(container) {
      container.appendChild(textElement(doc, 'p', reconcileIntro(preview)));
      appendReconcileTable(doc, container, preview);
      appendConflictSummary(doc, container, preview);
      return null;
    }
  });
}
