/**
 * Cross-Study Design Coach — Page orchestration (Gap #79)
 *
 * Loads project data, runs the coach engine, renders recommendations,
 * and persists accept/dismiss audit trail via dataStore.
 */
import './workflowStatus.js';
import '../site.js';

import { runDesignCoach, SEVERITY_ORDER } from '../analysis/designCoach.mjs';
import { getCoachAuditTrail, setCoachAuditTrail } from '../dataStore.mjs';
import { readCoachProject } from './coachProject.js';
import { createProtectiveDeviceCatalogLoader } from './protectiveDevices/catalogLoader.mjs';
import { loadReferencedProtectiveDevices } from './protectiveDevices/calculationCatalog.mjs';
import { studyName } from '../analysis/studyNames.mjs';
import { changeText, decidedOn, decisionState, describeCoach } from '../analysis/coachDecisions.mjs';
import { renderAnswer } from './components/answerStrip.mjs';
import { openModal } from './components/modal.js';
import { statusBadgeHtml } from './components/resultViz.mjs';
import { buildOneLineProbeUrl } from './crossProbe.js';

const SOURCE_PAGES = { trayFill: 'Tray Fill', designRuleChecker: 'Design Rule Checker' };

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();

  const runBtn            = document.getElementById('coach-run-btn');
  const severityFilter    = document.getElementById('coach-severity-filter');
  const clearDismissedBtn = document.getElementById('coach-clear-dismissed-btn');
  const openOnlyToggle    = document.getElementById('coach-open-only');
  const statusSummary     = document.getElementById('coach-status-summary');
  const resultsSection    = document.getElementById('coach-results');

  const notCheckedSection = document.getElementById('coach-not-checked');
  const deviceCatalog = createProtectiveDeviceCatalogLoader();

  let lastResult   = null;
  let runSequence  = 0;
  let auditTrail   = getCoachAuditTrail();

  runBtn.addEventListener('click', runAndRender);
  severityFilter.addEventListener('change', () => { if (lastResult) renderResults(lastResult); });
  openOnlyToggle.addEventListener('change', () => { if (lastResult) renderResults(lastResult); });
  clearDismissedBtn.addEventListener('click', async () => {
    const dismissed = auditTrail.filter(e => e.action === 'dismiss');
    if (!dismissed.length) return;
    const confirmed = await openModal({
      title: 'Clear Dismissed Items',
      primaryText: 'Clear',
      secondaryText: 'Cancel',
      render(body) {
        const p = document.createElement('p');
        p.textContent = `This will restore ${dismissed.length} dismissed recommendation(s). Continue?`;
        body.appendChild(p);
      },
      onSubmit() { return true; },
    });
    if (!confirmed) return;
    auditTrail = auditTrail.filter(e => e.action !== 'dismiss');
    setCoachAuditTrail(auditTrail);
    if (lastResult) renderResults(lastResult);
  });

  // Accept / Dismiss via event delegation
  resultsSection.addEventListener('click', async e => {
    const dismissBtn = e.target.closest('.coach-dismiss-btn');
    const acceptBtn  = e.target.closest('.coach-accept-btn');
    const revokeBtn  = e.target.closest('.coach-revoke-btn');

    if (dismissBtn) {
      const id = dismissBtn.dataset.id;
      auditTrail = [...auditTrail.filter(x => x.id !== id), {
        id,
        action: 'dismiss',
        ...decidedOn(lastResult?.recommendations.find(rec => rec.id === id)),
        note: '',
        reviewedBy: '',
        decidedAt: new Date().toISOString(),
      }];
      setCoachAuditTrail(auditTrail);
      if (lastResult) renderResults(lastResult);
    }

    if (acceptBtn && lastResult) {
      const id  = acceptBtn.dataset.id;
      const rec = lastResult.recommendations.find(r => r.id === id);
      if (!rec) return;

      let noteEl, reviewerEl;
      const result = await openModal({
        title: 'Accept Recommendation',
        primaryText: 'Accept',
        secondaryText: 'Cancel',
        render(body) {
          const p = document.createElement('p');
          p.textContent = 'Document the engineering basis for accepting this item:';
          body.appendChild(p);

          const msgP = document.createElement('p');
          msgP.style.fontWeight = '600';
          msgP.style.marginTop = '0.5rem';
          msgP.textContent = rec.title;
          body.appendChild(msgP);

          const noteLabel = document.createElement('label');
          noteLabel.textContent = 'Engineering note (required):';
          noteLabel.style.display = 'block';
          noteLabel.style.marginTop = '0.75rem';

          noteEl = document.createElement('textarea');
          noteEl.rows = 3;
          noteEl.style.width = '100%';
          noteEl.style.marginTop = '0.25rem';
          noteEl.setAttribute('required', '');
          noteLabel.appendChild(noteEl);
          body.appendChild(noteLabel);

          const reviewerLabel = document.createElement('label');
          reviewerLabel.textContent = 'Reviewed by (optional):';
          reviewerLabel.style.display = 'block';
          reviewerLabel.style.marginTop = '0.5rem';

          reviewerEl = document.createElement('input');
          reviewerEl.type = 'text';
          reviewerEl.style.width = '100%';
          reviewerEl.style.marginTop = '0.25rem';
          reviewerEl.placeholder = 'e.g. J. Smith, PE';
          reviewerLabel.appendChild(reviewerEl);
          body.appendChild(reviewerLabel);

          return noteEl;
        },
        onSubmit() {
          const note = noteEl ? noteEl.value.trim() : '';
          if (!note) { if (noteEl) noteEl.focus(); return false; }
          return { note, reviewedBy: reviewerEl ? reviewerEl.value.trim() : '' };
        },
      });

      if (!result) return;

      auditTrail = [...auditTrail.filter(x => x.id !== id), {
        id,
        action: 'accept',
        ...decidedOn(rec),
        note: result.note,
        reviewedBy: result.reviewedBy,
        decidedAt: new Date().toISOString(),
      }];
      setCoachAuditTrail(auditTrail);
      if (lastResult) renderResults(lastResult);
    }

    if (revokeBtn) {
      const id = revokeBtn.dataset.id;
      auditTrail = auditTrail.filter(x => x.id !== id);
      setCoachAuditTrail(auditTrail);
      if (lastResult) renderResults(lastResult);
    }
  });

  async function runAndRender() {
    const run = ++runSequence;
    let devices = [];
    let catalogFailed = false;
    try {
      devices = await loadReferencedProtectiveDevices(readCoachProject().components, { catalog: deviceCatalog });
    } catch (error) {
      console.warn('Design Coach: device ratings could not be loaded', error);
      catalogFailed = true;
    }
    if (run !== runSequence) return;
    lastResult = runDesignCoach(readCoachProject(devices));
    if (catalogFailed) {
      lastResult.notChecked.unshift({
        area: 'Device ratings', reason: 'The device library could not be loaded, so only ratings typed on the One-Line were used.', href: 'equipmentevaluation.html',
      });
      lastResult.summary.not_checked += 1;
    }
    renderKpi(lastResult.summary);
    renderStudies(lastResult.basedOn);
    renderResults(lastResult);
    renderNotChecked(lastResult.notChecked);
  }

  function renderNotChecked(gaps) {
    notCheckedSection.hidden = !gaps.length;
    notCheckedSection.innerHTML = gaps.length ? `
      <h2>Not checked (${gaps.length})</h2>
      <p>The recommendations above do not cover these.</p>
      <ul>${gaps.map(gap => `<li><a href="${escHtml(gap.href)}">${escHtml(gap.area)}</a>: ${escHtml(gap.reason)}</li>`).join('')}</ul>` : '';
  }

  function renderStudies(studyStates) {
    const badge = { current: ['pass', 'Current'], old: ['warn', 'Left out'], none: ['na', 'Not run'] };
    document.getElementById('coach-studies').innerHTML = studyStates.map(study => `<li class="study-box study-box--${study.state}">
      <a href="${escHtml(study.href)}">${escHtml(study.label)}</a>
      ${statusBadgeHtml(...badge[study.state])}
      ${study.state === 'old' ? `<small>${escHtml(study.reason)}</small>` : ''}
    </li>`).join('');
  }

  function renderKpi(summary) {
    document.getElementById('kpi-safety').textContent     = summary.safety;
    document.getElementById('kpi-compliance').textContent = summary.compliance;
    document.getElementById('kpi-efficiency').textContent = summary.efficiency;
    document.getElementById('kpi-missing').textContent    = summary.missing_data;
    document.getElementById('kpi-not-checked').textContent = summary.not_checked;
  }

  function renderResults({ recommendations, notChecked }) {
    const filterVal   = severityFilter.value;
    const auditMap    = new Map(auditTrail.map(e => [e.id, e]));
    const stateOf     = rec => decisionState(rec, auditMap.get(rec.id));
    renderAnswer(document.getElementById('coach-answer'), describeCoach(lastResult, auditTrail));

    const counts = recommendations.reduce((acc, rec) => {
      const action = stateOf(rec).state;
      if (action === 'accept') acc.accepted += 1;
      else if (action === 'dismiss') acc.dismissed += 1;
      else acc.open += 1;
      return acc;
    }, { open: 0, accepted: 0, dismissed: 0 });

    const filtered = recommendations.filter(rec => {
      if (filterVal !== 'all' && rec.severity !== filterVal) return false;
      if (openOnlyToggle.checked && stateOf(rec).state !== 'open') return false;
      return true;
    });

    statusSummary.textContent = `${counts.open} open, ${counts.accepted} accepted, ${counts.dismissed} dismissed recommendation${recommendations.length === 1 ? '' : 's'}. Showing ${filtered.length}.`;
    clearDismissedBtn.disabled = counts.dismissed === 0;

    resultsSection.innerHTML = '';

    if (!filtered.length) {
      const div = document.createElement('div');
      div.className = 'coach-empty';
      div.textContent = recommendations.length
        ? 'No recommendations match the current filter. Turn off Open items only to review accepted or dismissed recommendations.'
        : notChecked.length
          ? 'No problems found in what could be checked. See the list of what was not checked below.'
          : 'No recommendations found.';
      resultsSection.appendChild(div);
      return;
    }

    for (const rec of filtered) {
      const entry      = auditMap.get(rec.id);
      const { state, worse } = stateOf(rec);
      const isDismissed = state === 'dismiss';
      const isAccepted  = state === 'accept';

      const article = document.createElement('article');
      article.className = `coach-rec coach-rec--${rec.severity}${isDismissed ? ' coach-rec--dismissed' : ''}`;
      article.dataset.id = rec.id;

      const severityLabels = {
        safety: 'Safety', compliance: 'Compliance',
        efficiency: 'Efficiency', missing_data: 'Missing Data',
      };
      const oneLineHref = buildOneLineProbeUrl(
        { probe: rec.location, location: rec.location, tag: rec.location, ref: rec.location },
        { probeType: 'study' }
      );

      article.innerHTML = `
        <div class="coach-rec-header">
          <span class="result-badge result-badge--${rec.severity === 'missing_data' ? 'info' : rec.severity === 'efficiency' ? 'warn' : rec.severity}">${severityLabels[rec.severity] ?? rec.severity}</span>
          <span class="coach-rec-source">From <a href="${escHtml(rec.studyPage)}">${escHtml(SOURCE_PAGES[rec.sourceStudy] || studyName(rec.sourceStudy))}</a></span>
          <span class="coach-rec-location">${escHtml(rec.location)}</span>
        </div>
        <h3 class="coach-rec-title">${escHtml(rec.title)}</h3>
        ${worse ? `<p class="coach-rec-worse"><strong>${entry.action === 'dismiss' ? 'Dismissed' : 'Accepted'} on ${new Date(entry.decidedAt).toLocaleDateString()}, and worse since.</strong> ${escHtml(changeText(rec, entry))}${entry.note ? ` The note was: ${escHtml(entry.note)}` : ''}</p>` : ''}
        <p class="coach-rec-detail">${escHtml(rec.detail)}</p>
        ${rec.tradeoffs ? `<p class="coach-rec-tradeoffs">Trade-off: ${escHtml(rec.tradeoffs)}</p>` : ''}
        <div class="coach-rec-actions">
          <a class="cross-probe-link" href="${escHtml(oneLineHref)}">Show on One-Line</a>
          ${isAccepted
            ? `<span class="coach-accepted-note">Accepted${entry.reviewedBy ? ` by ${escHtml(entry.reviewedBy)}` : ''} on ${new Date(entry.decidedAt).toLocaleDateString()}: ${escHtml(entry.note)}</span>
               <button class="coach-revoke-btn btn" data-id="${escHtml(rec.id)}">Revoke</button>`
            : isDismissed
              ? `<span class="coach-accepted-note">Dismissed on ${new Date(entry.decidedAt).toLocaleDateString()}</span>
                 <button class="coach-revoke-btn btn" data-id="${escHtml(rec.id)}">Bring it back</button>`
              : `<button class="coach-accept-btn btn" data-id="${escHtml(rec.id)}">Accept</button>
                 <button class="coach-dismiss-btn btn" data-id="${escHtml(rec.id)}">Dismiss</button>`
          }
        </div>
      `;

      resultsSection.appendChild(article);
    }
  }

  // Run on load if project data exists
  runAndRender();
});

function escHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
