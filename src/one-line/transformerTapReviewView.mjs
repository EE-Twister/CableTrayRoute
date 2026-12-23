// The Transformer Tap Review panel: one card per transformer with its
// recommendation and a table of what-if tap cases. The approve button only
// carries data attributes; oneline.js handles the click. The wording is in
// transformerTapReviewModel.mjs.

import { createTransformerTapReviewStaleNotice } from './transformerTapReviewGuard.mjs';
import {
  tapReviewCaseRow,
  tapReviewDetails,
  tapReviewIneligibleText,
  tapReviewRecommendation,
  tapReviewSummary
} from './transformerTapReviewModel.mjs';

export const TAP_REVIEW_PANEL = Object.freeze({
  title: 'Transformer tap review',
  intro: 'What-if load-flow cases are evaluated only at the configured LTC steps and range. The tap ratio is on the primary winding, so a ratio below 1 raises the secondary voltage. No transformer setting changes until you approve a recommendation.',
  empty: 'No transformer components were found in the active One-Line.',
  columns: Object.freeze(['Tap', 'Controlled bus', 'Δ vs current', 'System range', 'Result', 'Action'])
});

/**
 * @param {Document} doc
 * @param {string} tag
 * @param {string} text
 * @param {string} [className]
 */
function textElement(doc, tag, text, className) {
  const el = doc.createElement(tag);
  el.textContent = text;
  if (className) el.className = className;
  return el;
}

/**
 * @param {Document} doc
 * @param {HTMLElement} row
 * @param {string} text
 * @param {string} [className]
 */
function appendCell(doc, row, text, className) {
  const cell = textElement(doc, 'td', text, className);
  row.appendChild(cell);
  return cell;
}

/**
 * @param {Document} doc
 * @param {Record<string, any>} record
 * @param {Record<string, any>} candidate
 * @param {boolean} reviewCurrent
 */
function caseRow(doc, record, candidate, reviewCurrent) {
  const info = tapReviewCaseRow(record, candidate);
  const row = doc.createElement('tr');
  if (info.current) row.classList.add('is-current');
  if (info.recommended) row.classList.add('is-recommended');
  appendCell(doc, row, info.tap);
  appendCell(doc, row, info.controlledBus);
  appendCell(doc, row, info.delta);
  appendCell(doc, row, info.systemRange);
  appendCell(doc, row, info.result, info.resultClass);
  const actionCell = doc.createElement('td');
  if (info.action === 'apply') {
    const button = /** @type {HTMLButtonElement} */ (textElement(doc, 'button', info.applied ? 'Applied' : 'Approve & Apply', 'btn btn-sm primary-btn'));
    button.type = 'button';
    button.disabled = !reviewCurrent || info.applied;
    button.dataset.testid = 'tap-approve-apply';
    button.dataset.tapApply = '1';
    button.dataset.transformerId = record.transformerId;
    button.dataset.tapRatio = String(candidate.tapRatio);
    actionCell.appendChild(button);
  } else {
    actionCell.textContent = info.action;
  }
  row.appendChild(actionCell);
  return row;
}

/**
 * @param {Document} doc
 * @param {Record<string, any>} record
 * @param {boolean} reviewCurrent
 */
function transformerCard(doc, record, reviewCurrent) {
  const card = doc.createElement('article');
  card.className = `tap-review-card${record.eligible ? '' : ' tap-review-card-warning'}`;
  card.dataset.transformerId = record.transformerId || '';
  card.appendChild(textElement(doc, 'h4', record.label || record.transformerId || 'Transformer'));
  if (!record.eligible) {
    card.appendChild(textElement(doc, 'p', tapReviewIneligibleText(record), 'tap-review-warning'));
    return card;
  }
  card.appendChild(textElement(doc, 'p', tapReviewDetails(record), 'tap-review-meta'));
  const recommendation = tapReviewRecommendation(record);
  card.appendChild(textElement(doc, 'p', recommendation.text, recommendation.warning ? 'tap-review-warning' : 'tap-review-recommendation'));

  const table = textElement(doc, 'table', '', 'tap-review-table');
  const head = doc.createElement('thead');
  const headRow = doc.createElement('tr');
  TAP_REVIEW_PANEL.columns.forEach(label => appendCell(doc, headRow, label, 'tap-review-heading'));
  head.appendChild(headRow);
  const body = doc.createElement('tbody');
  (record.cases || []).forEach(/** @param {Record<string, any>} candidate */ candidate => {
    body.appendChild(caseRow(doc, record, candidate, reviewCurrent));
  });
  table.append(head, body);
  card.appendChild(table);
  return card;
}

/**
 * Draw the panel into container. A null review hides it. reviewCurrent says
 * whether the review still matches the One-Line and solver, which enables
 * the approve buttons.
 *
 * @param {{
 *   doc: Document,
 *   container: HTMLElement,
 *   review: Record<string, any> | null | undefined,
 *   reviewCurrent: boolean
 * }} args
 */
export function renderTransformerTapReviewPanel({ doc, container, review, reviewCurrent }) {
  container.innerHTML = '';
  if (!review) {
    container.classList.add('hidden');
    return;
  }
  container.classList.remove('hidden');
  container.append(textElement(doc, 'h3', TAP_REVIEW_PANEL.title), textElement(doc, 'p', TAP_REVIEW_PANEL.intro));
  if (!reviewCurrent) container.appendChild(createTransformerTapReviewStaleNotice(doc));
  container.appendChild(textElement(doc, 'p', tapReviewSummary(review), 'tap-review-meta'));
  if (!Array.isArray(review.transformers) || !review.transformers.length) {
    container.appendChild(textElement(doc, 'p', TAP_REVIEW_PANEL.empty, 'tap-review-empty'));
    return;
  }
  review.transformers.forEach(/** @param {Record<string, any>} record */ record => {
    container.appendChild(transformerCard(doc, record, reviewCurrent));
  });
}
