/**
 * Design Rule Checker (DRC) — Page logic
 *
 * Runs NEC/IEEE design validation rules against the project's cable and
 * raceway data and displays findings grouped by severity.
 */
import { stackedBarHtml } from '../components/resultViz.mjs';
import { ruleCoverageTableHtml, ruleOutcomeBarHtml } from '../components/ruleCoverageView.mjs';
import { showAlertModal } from '../components/modal.js';
import { runDRC, formatDrcReport, DRC_SEVERITY, DRC_STATUS_TEXT } from '../../analysis/designRuleChecker.mjs';
import { getTrays, getConduits, getDesignBasis, getDuctbanks, getCables, getLoads, getEquipment, getItem, getDrcAcceptedFindings, setDrcAcceptedFindings, getStudies, getStudyAssessment, setCables } from '../../dataStore.mjs';
import { openModal } from '../components/modal.js';
import { linkFieldsToProject } from '../components/valueSourceTag.js';
import { designLimits } from '../../analysis/designLimits.mjs';
import { buildOneLineProbeUrl } from '../crossProbe.js';
import { normalizeRouteResultState } from '../../analysis/routeResults.mjs';
import { escapeHtml } from '../htmlSafety.mjs';
import { showInputError } from '../components/fieldMessage.js';
import { savedLoadFlow } from '../../analysis/savedStudyValues.mjs';
import { renderAnswer } from '../components/answerStrip.mjs';
import { currentsOnFile, describeRules, fixLinksHtml, racewayFillHtml, readKnownRows } from '../design-rule-checker/insights.js';

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();

  const runBtn            = document.getElementById('drc-run-btn');
  const exportBtn         = document.getElementById('drc-export-btn');
  const clearAcceptedBtn  = document.getElementById('drc-clear-accepted-btn');
  const fillLimitIn       = document.getElementById('drc-fill-limit');
  const skipGndChk    = document.getElementById('drc-skip-grounding');
  const skipAmpChk    = document.getElementById('drc-skip-ampacity');
  const skipConduitChk = document.getElementById('drc-skip-conduit-fill');
  const resultsDiv    = document.getElementById('drc-results');
  const summaryDiv    = document.getElementById('drc-summary');

  linkFieldsToProject({ fields: { 'drc-fill-limit': designLimits(getDesignBasis()).fillLimitPct } });

  let lastResult       = null;
  let acceptedFindings = getDrcAcceptedFindings();

  runBtn.addEventListener('click', runAndRender);
  exportBtn.addEventListener('click', exportReport);
  clearAcceptedBtn.addEventListener('click', async () => {
    if (!acceptedFindings.length) return;
    const confirmed = await openModal({
      title: 'Clear All Accepted Risks',
      primaryText: 'Clear',
      secondaryText: 'Cancel',
      render(body) {
        const p = document.createElement('p');
        p.textContent = `This will remove all ${acceptedFindings.length} accepted risk record(s). Are you sure?`;
        body.appendChild(p);
      },
      onSubmit() { return true; },
    });
    if (!confirmed) return;
    acceptedFindings = [];
    setDrcAcceptedFindings(acceptedFindings);
    if (lastResult) runAndRender();
  });

  // Event delegation: "Accept Risk" and "Revoke" buttons inside findings
  resultsDiv.addEventListener('click', async e => {
    const acceptBtn = e.target.closest('.drc-accept-btn');
    const revokeBtn = e.target.closest('.drc-revoke-btn');

    if (acceptBtn && lastResult) {
      const key     = acceptBtn.dataset.key;
      const finding = lastResult.findings.find(f => f.acceptedKey === key);
      if (!finding) return;

      // Open modal to collect engineering note and reviewer name
      let noteEl, reviewerEl;
      const result = await openModal({
        title: 'Accept Risk',
        primaryText: 'Accept',
        secondaryText: 'Cancel',
        render(body) {
          const p = document.createElement('p');
          p.textContent = 'Document the engineering basis for accepting this violation:';
          body.appendChild(p);

          const msgP = document.createElement('p');
          msgP.className = 'drc-accept-modal-msg';
          msgP.textContent = finding.message;
          body.appendChild(msgP);

          const noteLabel = document.createElement('label');
          noteLabel.textContent = 'Engineering note (required):';
          noteLabel.style.display = 'block';
          noteLabel.style.marginTop = '0.75rem';

          noteEl = document.createElement('textarea');
          noteEl.rows = 3;
          noteEl.style.width = '100%';
          noteEl.style.marginTop = '0.25rem';
          noteEl.id = 'drc-accept-note';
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
          reviewerEl.id = 'drc-accept-reviewer';
          reviewerEl.placeholder = 'e.g. J. Smith, PE';
          reviewerLabel.appendChild(reviewerEl);
          body.appendChild(reviewerLabel);

          return noteEl; // initial focus
        },
        onSubmit() {
          const note = noteEl ? noteEl.value.trim() : '';
          if (!note) {
            if (noteEl) noteEl.focus();
            return false; // prevent close — note is required
          }
          return {
            note,
            reviewedBy: reviewerEl ? reviewerEl.value.trim() : '',
          };
        },
      });

      if (!result) return; // cancelled

      const acceptance = {
        key,
        signature: finding.acceptedSignature,
        ruleId:     finding.ruleId,
        location:   finding.location,
        note:       result.note,
        reviewedBy: result.reviewedBy,
        acceptedAt: new Date().toISOString(),
      };

      acceptedFindings = [...acceptedFindings.filter(a => a.key !== key), acceptance];
      setDrcAcceptedFindings(acceptedFindings);
      runAndRender();
    }

    if (revokeBtn && lastResult) {
      const key = revokeBtn.dataset.key;
      acceptedFindings = acceptedFindings.filter(a => a.key !== key);
      setDrcAcceptedFindings(acceptedFindings);
      runAndRender();
    }
  });

  function runAndRender() {
    const trays    = getTrays()    || [];
    const conduits = getConduits() || [];
    const cables   = getCables()   || [];

    // Use the route state published by the router instead of scanning arbitrary storage keys.
    let trayCableMap = {};
    let routedCableNames = new Set();
    try {
      const routeState = normalizeRouteResultState(getItem('latestRouteResults', null), { cables });
      trayCableMap = routeState.trayCableMap;
      routedCableNames = new Set(routeState.routedCableNames);
    } catch (e) {
      console.warn('DRC: could not read route cache', e);
    }

    const fillLimit = parseFloat(fillLimitIn.value) / 100;
    if (!Number.isFinite(fillLimit) || fillLimit <= 0 || fillLimit > 1) {
      showInputError('Fill limit must be between 1 and 100 %.');
      return;
    }

    let result;
    try {
      result = runDRC(
        { trays, conduits, ductbanks: getDuctbanks(), cables, trayCableMap, routedCableNames, equipment: [...getLoads(), ...getEquipment()] },
        {
          fillLimit,
          skipGrounding:   skipGndChk.checked,
          skipAmpacity:    skipAmpChk.checked,
          skipConduitFill: skipConduitChk?.checked || false,
          acceptedFindings,
        }
      );
    } catch (err) {
      showAlertModal('DRC Error', err.message);
      console.error('DRC run failed', err);
      return;
    }

    lastResult = result;
    readKnownRows({ cables, trays, conduits, ductbanks: getDuctbanks() });
    renderAnswer(document.getElementById('drc-answer'), describeRules(result));
    document.getElementById('drc-raceway-fill').innerHTML = racewayFillHtml({ trays, conduits, ductbanks: getDuctbanks(), cables, routeSource: getItem('latestRouteResults', null) });
    renderCurrents(result.coverage, cables);
    renderSummary(result);
    renderFindings(result);
    exportBtn.disabled = false;
    clearAcceptedBtn.disabled = acceptedFindings.length === 0;
  }

  /** A check that stays open over a number the project already holds is one click away from being made. */
  function renderCurrents(coverage, cables) {
    const host = document.getElementById('drc-currents');
    const found = currentsOnFile(coverage, cables, getLoads(), savedLoadFlow(getStudies(), { loadFlow: getStudyAssessment('loadFlow') }).result);
    host.hidden = !found.length;
    if (!found.length) { host.innerHTML = ''; return; }
    host.innerHTML = `<p><strong>${found.length === 1 ? 'One cable has' : `${found.length} cables have`} no load current, but the project holds it.</strong> Put it in the Est Load column of the Cable Schedule to check ${found.length === 1 ? 'its' : 'their'} ampacity.</p>
      <ul>${found.slice(0, 8).map(({ tag, amps, source }) => `<li>${escapeHtml(tag)}: ${amps} A, from the ${escapeHtml(source)}</li>`).join('')}${found.length > 8 ? `<li>And ${found.length - 8} more</li>` : ''}</ul>
      <button type="button" class="btn">Fill in ${found.length === 1 ? 'this current' : `these ${found.length} currents`}</button>`;
    host.querySelector('button').addEventListener('click', () => {
      const amps = new Map(found.map(item => [item.tag, item.amps]));
      setCables(getCables().map(cable => {
        const value = amps.get(String(cable.tag ?? cable.name));
        return value === undefined || String(cable.est_load ?? '').trim() ? cable : { ...cable, est_load: String(value) };
      }));
      runAndRender();
    });
  }

  function renderSummary({ summary, coverage }) {
    const accepted   = summary.accepted ?? 0;
    const statusClass = { passed: 'result-ok', failed: 'result-fail', incomplete: 'result-na', 'not-checked': 'result-na' }[summary.status];
    const statusText  = DRC_STATUS_TEXT[summary.status];
    const acceptedText = accepted > 0
      ? `, ${accepted} accepted risk${accepted !== 1 ? 's' : ''}`
      : '';
    const explanation = {
      'not-checked': coverage.some(rule => rule.notChecked)
        ? 'No design rule could be checked, because data is missing or the checks are switched off. The table shows what each rule needs.'
        : 'There is nothing to check yet. Add cables in the <a href="cableschedule.html">Cable Schedule</a> and trays or conduits in the <a href="racewayschedule.html">Raceway Schedule</a>.',
      passed: coverage.some(rule => rule.acceptedErrors) ? 'No open errors. The accepted errors listed below still break the rule they name.' : '',
      incomplete: 'No errors were found in what could be checked, but some items were not checked. The table shows what each rule needs.',
    }[summary.status];
    summaryDiv.innerHTML = `
      <div class="drc-status ${statusClass}">
        <strong>${statusText}</strong>
        &mdash; ${summary.errors} error${summary.errors !== 1 ? 's' : ''},
                ${summary.warnings} warning${summary.warnings !== 1 ? 's' : ''},
                ${summary.info} info${acceptedText}
        ${explanation ? `<p>${explanation}</p>` : ''}
      </div>
      ${stackedBarHtml([
        { label: 'Errors', count: summary.errors, status: 'fail' },
        { label: 'Warnings', count: summary.warnings, status: 'warn' },
        { label: 'Info', count: summary.info, status: 'info' },
      ], { ariaLabel: 'Findings by severity' })}
      ${ruleOutcomeBarHtml(summary.rules)}
      ${ruleCoverageTableHtml(coverage)}`;
  }

  function renderFindings({ findings, summary }) {
    if (findings.length === 0) {
      resultsDiv.innerHTML = `<p class="drc-no-findings">${{
        passed: 'No findings.',
        'not-checked': 'No findings, because nothing was checked.',
      }[summary.status] ?? 'No findings in what could be checked.'}</p>`;
      return;
    }

    // Sort: accepted last, then by severity within each group
    const severityOrder = { error: 0, warning: 1, info: 2 };
    const sorted = [...findings].sort((a, b) => {
      if (a.isAccepted !== b.isAccepted) return a.isAccepted ? 1 : -1;
      return (severityOrder[a.severity] ?? 9) - (severityOrder[b.severity] ?? 9);
    });

    const rows = sorted.map(f => {
      const oneLineHref = buildOneLineProbeUrl(
        { probe: f.location, location: f.location, tag: f.location, ref: f.location },
        { probeType: 'validation' }
      );
      const oneLineLink = `<a class="cross-probe-link" href="${escapeHtml(oneLineHref)}" aria-label="Show ${escapeHtml(f.location)} on the one-line">Show on One-Line</a>`;
      if (f.isAccepted) {
        // Render accepted finding with amber badge and note
        const ref = f.reference
          ? `<span class="drc-ref">${escapeHtml(f.reference)}</span>`
          : '';
        return `
          <div class="drc-finding drc-finding--accepted">
            <div class="drc-finding-header">
              <span class="drc-badge badge-accepted">ACCEPTED RISK</span>
              <span class="drc-rule-id">${escapeHtml(f.ruleId)}</span>
              <span class="drc-location">${escapeHtml(f.location)}</span>
              ${ref}
            </div>
            <p class="drc-message">${escapeHtml(f.message)}</p>
            <div class="drc-accepted-block">
              <p class="drc-acceptance-note">${escapeHtml(f.acceptanceNote)}</p>
              ${f.acceptedBy ? `<p class="drc-accepted-by">Reviewed by: ${escapeHtml(f.acceptedBy)}</p>` : ''}
              ${oneLineLink}
              <button class="drc-revoke-btn" data-key="${escapeHtml(f.acceptedKey)}"
                      type="button" aria-label="Revoke acceptance for ${escapeHtml(f.ruleId)} at ${escapeHtml(f.location)}">
                Revoke
              </button>
            </div>
          </div>`;
      }

      const badgeClass = f.severity === DRC_SEVERITY.ERROR   ? 'badge-error'
                       : f.severity === DRC_SEVERITY.WARNING ? 'badge-warn'
                       : 'badge-info';
      const badge = `<span class="drc-badge ${badgeClass}">${f.severity.toUpperCase()}</span>`
        + (f.notEvaluated ? ' <span class="drc-badge badge-na">NOT CHECKED</span>' : '');
      const ref   = f.reference
        ? `<span class="drc-ref">${escapeHtml(f.reference)}</span>`
        : '';
      const detail = f.detail
        ? `<p class="drc-detail">${escapeHtml(f.detail)}</p>`
        : '';
      const remediation = f.remediation
        ? `<p class="drc-remediation"><strong>How to fix:</strong> ${escapeHtml(f.remediation)}</p>`
        : '';
      return `
        <div class="drc-finding drc-finding--${f.severity}">
          <div class="drc-finding-header">
            ${badge}
            <span class="drc-rule-id">${escapeHtml(f.ruleId)}</span>
            <span class="drc-location">${escapeHtml(f.location)}</span>
            ${ref}
          </div>
          <p class="drc-message">${escapeHtml(f.message)}</p>
          ${detail}
          ${remediation}
          ${fixLinksHtml(f)}
          ${oneLineLink}
          <button class="drc-accept-btn" data-key="${escapeHtml(f.acceptedKey)}"
                  type="button" aria-label="Accept risk for ${escapeHtml(f.ruleId)} at ${escapeHtml(f.location)}">
            Accept Risk
          </button>
        </div>`;
    }).join('');

    resultsDiv.innerHTML = rows;
  }

  function exportReport() {
    if (!lastResult) return;
    const text = formatDrcReport(lastResult);
    const blob = new Blob([text], { type: 'text/plain' });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement('a');
    a.href     = url;
    a.download = 'drc-report.txt';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  runAndRender();
});
