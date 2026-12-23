/**
 * Study-level Engineer Review / PE Approval Panel
 *
 * Renders a persistent "Engineer Review" card on electrical study pages so a
 * Professional Engineer can stamp study results as Pending / Approved / Flagged
 * with their name, date, and an engineering rationale note.
 *
 * Usage:
 *   import { initStudyApprovalPanel } from './src/components/studyApproval.js';
 *   initStudyApprovalPanel('arcFlash');          // uses default container id
 *   initStudyApprovalPanel('loadFlow', 'my-id'); // custom container id
 */

import {
  getStudyApprovals,
  getStudyProvenance,
  setStudyApproval,
  clearStudyApproval,
  hasNamedProjectContext,
  on,
  STORAGE_KEYS,
} from '../../dataStore.mjs';
import { reviewProblem } from '../../analysis/studyReview.mjs';

const TODAY = new Date().toISOString().split('T')[0];

const STATUS_LABELS = {
  pending:  'Pending Review',
  flagged:  'Flagged — Needs Attention',
};

const STATUS_BADGE_CLASS = {
  pending:  'approval-badge--pending',
  flagged:  'approval-badge--flagged',
};

/**
 * Escape a string for safe insertion into HTML text content.
 * @param {string} s
 * @returns {string}
 */
function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Render the approval badge HTML for a given approval record.
 * Can be used by PDF/export code to embed a stamp in reports.
 *
 * @param {{status:string, reviewedBy:string, approvedAt:string, note:string}|null} approval
 * @returns {string} HTML string
 */
export function getApprovalBadgeHTML(approval) {
  const normalizedStatus = approval?.status === 'flagged' ? 'flagged' : 'pending';
  if (!approval || normalizedStatus === 'pending') {
    return '<span class="approval-badge approval-badge--pending">● Pending Review</span>';
  }
  const cls  = esc(STATUS_BADGE_CLASS[normalizedStatus] ?? 'approval-badge--pending');
  const lbl  = esc(STATUS_LABELS[normalizedStatus]      ?? approval.status);
  const by   = approval.reviewedBy ? ` — ${esc(approval.reviewedBy)}` : '';
  const date = approval.approvedAt ? `, ${esc(approval.approvedAt)}` : '';
  return `<span class="approval-badge ${cls}">● ${lbl}${by}${date}</span>`;
}

/**
 * Initialise the engineer review panel inside a container element.
 *
 * @param {string} studyKey   Storage key for this study (e.g. 'arcFlash').
 * @param {string} [containerId='study-review-panel']  ID of the host element.
 */
export function initStudyApprovalPanel(studyKey, containerId = 'study-review-panel', options = {}) {
  if (typeof document === 'undefined') return;

  const container = document.getElementById(containerId);
  if (!container) return;
  // A review belongs to a project. A one-off calculation has nothing to keep it with.
  const card = container.parentElement;
  const alone = card?.matches?.('section.card') && [...card.children].every(child => child === container || /^H\d$/i.test(child.tagName));
  const place = alone ? card : container;
  place.hidden = !hasNamedProjectContext();
  const checklistItems = Array.isArray(options.checklistItems) ? options.checklistItems : [];

  // ── Build the panel DOM ───────────────────────────────────────────────────

  const headingId = `${containerId}-heading`;
  const statusId  = `${containerId}-status`;
  const byId      = `${containerId}-reviewed-by`;
  const dateId    = `${containerId}-date`;
  const noteId    = `${containerId}-note`;
  const badgeId   = `${containerId}-badge`;
  const checklistHtml = checklistItems.map((item) => {
    const key = esc(item.key);
    const label = esc(item.label || item.key);
    const description = esc(item.description || '');
    return `
      <fieldset class="study-review-panel__checklist-item">
        <legend>${label}</legend>
        ${description ? `<p class="field-hint">${description}</p>` : ''}
        <div class="auth-field">
          <label for="${containerId}-check-${key}-who">Completed by</label>
          <input id="${containerId}-check-${key}-who" data-check-key="${key}" data-check-field="completedBy" type="text" placeholder="Name or initials">
        </div>
        <div class="auth-field">
          <label for="${containerId}-check-${key}-when">Completed on</label>
          <input id="${containerId}-check-${key}-when" data-check-key="${key}" data-check-field="completedAt" type="date">
        </div>
        <div class="auth-field">
          <label for="${containerId}-check-${key}-evidence">Evidence reference</label>
          <input id="${containerId}-check-${key}-evidence" data-check-key="${key}" data-check-field="evidence" type="text" placeholder="Report, photo, ticket, or file ID">
        </div>
      </fieldset>`;
  }).join('');

  container.innerHTML = `
    <details class="study-review-panel">
      <summary>
        <h2 id="${headingId}" class="study-review-panel__heading">Engineer Review</h2>
        <span class="study-review-panel__current" aria-live="polite">
          <span id="${badgeId}" class="approval-badge approval-badge--pending">● Pending Review</span>
          <span id="${badgeId}-problem" class="field-hint" hidden></span>
        </span>
      </summary>

      <form class="study-review-panel__form" novalidate aria-labelledby="${headingId}">
        <div class="auth-field">
          <label for="${statusId}">Status</label>
          <select id="${statusId}" name="status" aria-describedby="${statusId}-hint">
            <option value="pending">Pending Review</option>
                        <option value="flagged">Flagged — Needs Attention</option>
          </select>
          <span id="${statusId}-hint" class="field-hint">
            Approval stamping requires authenticated server-side review. This panel stores local coordination notes only.
          </span>
        </div>

        <div class="auth-field">
          <label for="${byId}">Reviewed by</label>
          <input id="${byId}" name="reviewedBy" type="text"
                 placeholder="Name, title, or initials"
                 autocomplete="name"
                 aria-describedby="${byId}-hint">
          <span id="${byId}-hint" class="field-hint">Reviewer name or initials (informational only).</span>
        </div>

        <div class="auth-field">
          <label for="${dateId}">Date</label>
          <input id="${dateId}" name="approvedAt" type="date"
                 value="${TODAY}"
                 aria-describedby="${dateId}-hint">
          <span id="${dateId}-hint" class="field-hint">Review date (informational only).</span>
        </div>

        <div class="auth-field">
          <label for="${noteId}">Engineering Notes</label>
          <textarea id="${noteId}" name="note" rows="3"
                    placeholder="Rationale, assumptions, or follow-up actions…"
                    aria-describedby="${noteId}-hint"></textarea>
          <span id="${noteId}-hint" class="field-hint">
            Document any assumptions, acceptance criteria, or actions required.
          </span>
        </div>

        ${checklistItems.length ? `
        <section class="study-review-panel__checklist" aria-label="Commissioning completion checklist">
          <h3>Commissioning Completion Checklist</h3>
          ${checklistHtml}
        </section>` : ''}

        <div class="study-review-panel__actions">
          <button type="submit" class="primary-btn">Save Review</button>
          <button type="button" id="${containerId}-clear-btn" class="btn">Clear</button>
        </div>
      </form>
    </details>`;

  // ── Element references ────────────────────────────────────────────────────

  const form       = container.querySelector('form');
  const statusSel  = container.querySelector(`#${statusId}`);
  const byInput    = container.querySelector(`#${byId}`);
  const dateInput  = container.querySelector(`#${dateId}`);
  const noteTA     = container.querySelector(`#${noteId}`);
  const badgeEl    = container.querySelector(`#${badgeId}`);
  const problemEl  = container.querySelector(`#${badgeId}-problem`);
  const clearBtn   = container.querySelector(`#${containerId}-clear-btn`);
  const checklistInputs = Array.from(container.querySelectorAll('[data-check-key][data-check-field]'));

  // ── Helpers ───────────────────────────────────────────────────────────────

  function renderBadge(approval) {
    badgeEl.innerHTML = getApprovalBadgeHTML(approval);
    const problem = reviewProblem(approval, getStudyProvenance()?.[studyKey]);
    problemEl.textContent = problem;
    problemEl.hidden = !problem;
  }
  // A new run is not what the person looked at.
  on(STORAGE_KEYS.studies, () => { if (container.isConnected !== false) renderBadge(getStudyApprovals()[studyKey] ?? null); });

  function populateForm(approval) {
    if (!approval) {
      statusSel.value  = 'pending';
      byInput.value    = '';
      dateInput.value  = TODAY;
      noteTA.value     = '';
      checklistInputs.forEach((inputEl) => {
        inputEl.value = '';
      });
      renderBadge(null);
      return;
    }
    // An older record can hold a status that is no longer offered. An empty list would say nothing.
    statusSel.value = approval.status === 'flagged' ? 'flagged' : 'pending';
    byInput.value   = approval.reviewedBy ?? '';
    dateInput.value = approval.approvedAt ?? TODAY;
    noteTA.value    = approval.note       ?? '';
    const checklist = approval.checklist && typeof approval.checklist === 'object' ? approval.checklist : {};
    checklistInputs.forEach((inputEl) => {
      const checkKey = inputEl.dataset.checkKey;
      const checkField = inputEl.dataset.checkField;
      const value = checklist?.[checkKey]?.[checkField] ?? '';
      inputEl.value = value;
    });
    renderBadge(approval);
  }

  // ── Load persisted data ───────────────────────────────────────────────────

  const existing = getStudyApprovals()[studyKey] ?? null;
  populateForm(existing);
  // Open where somebody wrote something, closed where there is nothing to read yet.
  container.querySelector('details').open = Boolean(existing?.reviewedBy || existing?.note);

  // ── Event handlers ────────────────────────────────────────────────────────

  form.addEventListener('submit', ev => {
    ev.preventDefault();
    const checklist = checklistItems.reduce((acc, item) => {
      const key = item.key;
      const completedBy = (container.querySelector(`[data-check-key="${key}"][data-check-field="completedBy"]`)?.value || '').trim();
      const completedAt = (container.querySelector(`[data-check-key="${key}"][data-check-field="completedAt"]`)?.value || '').trim();
      const evidence = (container.querySelector(`[data-check-key="${key}"][data-check-field="evidence"]`)?.value || '').trim();
      acc[key] = { completedBy, completedAt, evidence };
      return acc;
    }, {});
    const approval = {
      status:     statusSel.value  || 'pending',
      reviewedBy: byInput.value.trim(),
      approvedAt: dateInput.value  || TODAY,
      note:       noteTA.value.trim(),
      checklist,
    };
    setStudyApproval(studyKey, approval);
    renderBadge(getStudyApprovals()[studyKey]);
    if (typeof options.onSave === 'function') {
      options.onSave(approval);
    }
  });

  clearBtn.addEventListener('click', () => {
    clearStudyApproval(studyKey);
    populateForm(null);
    if (typeof options.onClear === 'function') {
      options.onClear();
    }
  });
}
