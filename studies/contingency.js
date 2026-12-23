import { runContingency } from '../analysis/contingency.mjs';
import { buildLoadFlowModel } from '../analysis/loadFlowModel.js';
import {
  createStudyRunMetadata,
  evaluateConvergenceCoverage,
  isStudyResultStale,
  staleResultWords,
  validatePowerFlowStudyModel
} from '../analysis/studyResultReadiness.mjs';
import { getCables, getOneLine, getStudies, getStudyProvenance, getStudyAssessments, captureStudyRunContext, saveStudyResult, getStudyAssessment } from '../dataStore.mjs';
import { studyLifecycleMetadataLines } from '../analysis/studyExportMetadata.mjs';
import { escapeHtml } from '../src/htmlSafety.mjs';
import { describeWhereSaved } from '../src/saveShownStudy.mjs';

/**
 * Run N-1 contingency analysis and store results.
 * @param {object} [opts]
 * @param {number} [opts.voltageMinPu=0.95]
 * @param {number} [opts.voltageMaxPu=1.05]
 * @param {number} [opts.overloadThresholdPct=100]
 * @param {number} [opts.baseMVA=100]
 * @returns {object} contingency results
 */
export function runContingencyStudy(opts = {}, inputModel = null, inputReadiness = null) {
  const model = inputModel || buildLoadFlowModel(getOneLine(), { cables: getCables() });
  const readiness = inputReadiness || validatePowerFlowStudyModel(model);
  if (!readiness.ready) {
    return {
      persisted: false,
      valid: false,
      errors: readiness.errors,
      baseCase: { converged: false },
      contingencies: [],
      summary: { totalBranches: 0, criticalContingencies: 0, totalViolations: 0, transientlyUnstable: 0 },
      runMetadata: createStudyRunMetadata(
        'contingency',
        readiness,
        evaluateConvergenceCoverage(0, 1, { minimumRatio: 1 })
      )
    };
  }

  const runContext = captureStudyRunContext('contingency', {
    inputs: opts,
    options: opts,
    assumptions: ['N-1 branch outage screening uses the validated base-case load-flow model.'],
    warnings: readiness.warnings,
  });
  const results = runContingency(model, opts);
  const baseCoverage = evaluateConvergenceCoverage(results.baseCase?.converged ? 1 : 0, 1, { minimumRatio: 1 });
  const valid = baseCoverage.valid && results.contingencies.length > 0;
  results.runMetadata = createStudyRunMetadata('contingency', readiness, baseCoverage, {
    source: 'One-Line Diagram',
    contingencyCount: results.contingencies.length,
    valid
  });
  results.persisted = valid;
  if (!valid) return results;
  saveStudyResult('contingency', results, runContext);
  return results;
}

// Browser hook: wire up the form and render results table
if (typeof document !== 'undefined') {
  const form = document.getElementById('contingency-form');
  const summaryEl = document.getElementById('contingency-summary');
  const tableBody = document.getElementById('contingency-tbody');
  const statusEl = document.getElementById('contingency-status');
  const readinessEl = document.getElementById('contingency-readiness');
  const exportBtn = document.getElementById('export-contingency-btn');
  let lastValidResult = null;

  const renderReadiness = (readiness, options = {}) => {
    const errors = readiness?.errors || [];
    const warnings = readiness?.warnings || [];
    const counts = readiness?.counts || {};
    const stale = options.stale === true;
    const cls = readiness?.ready && !stale ? 'result-ok' : 'result-warn';
    let html = `<div class="result-card ${cls}"><strong>${stale ? staleResultWords(getStudyAssessments().contingency).headline : readiness?.ready ? 'Base network ready' : 'Base network review required'}</strong>`;
    if (Number.isFinite(counts.buses)) html += `<p>${counts.buses} buses and ${counts.branches} removable branches detected.</p>`;
    if (stale) html += `<p>${escapeHtml(staleResultWords(getStudyAssessments().contingency).why)} Run the study again before you export it.</p>`;
    if (errors.length) html += `<ul>${errors.map(error => `<li>${escapeHtml(error)}</li>`).join('')}</ul>`;
    if (warnings.length) html += `<ul>${warnings.map(warning => `<li>${escapeHtml(warning)}</li>`).join('')}</ul>`;
    readinessEl.innerHTML = `${html}</div>`;
  };

  const initialModel = buildLoadFlowModel(getOneLine(), { cables: getCables() });
  const initialReadiness = validatePowerFlowStudyModel(initialModel);
  const saved = getStudies().contingency;
  const savedOptions = getStudyProvenance()?.contingency?.optionsSnapshot;
  if (savedOptions && typeof savedOptions === 'object') {
    const fields = {
      baseMVA: savedOptions.baseMVA,
      voltageMin: savedOptions.voltageMinPu,
      voltageMax: savedOptions.voltageMaxPu,
      overloadPct: savedOptions.overloadThresholdPct,
      generatorInertiaH: savedOptions.generatorInertiaH,
      faultClearingTime_s: savedOptions.faultClearingTime_s,
    };
    Object.entries(fields).forEach(([name, value]) => {
      const control = form?.elements?.namedItem(name);
      if (control && value != null) control.value = value;
    });
    const transientControl = form?.elements?.namedItem('checkTransientStability');
    if (transientControl && savedOptions.checkTransientStability != null) transientControl.checked = savedOptions.checkTransientStability === true;
  }
  const stale = isStudyResultStale(saved, initialReadiness.sourceFingerprint, getStudyAssessments().contingency)
    || (saved?.persisted && !getStudyAssessment('contingency').eligible);
  lastValidResult = saved?.persisted && !stale ? saved : null;
  exportBtn.disabled = !lastValidResult;
  renderReadiness(initialReadiness, { stale });

  if (form) {
    form.addEventListener('submit', ev => {
      ev.preventDefault();
      const readRequiredNumber = (name, label, limits = {}) => {
        const raw = String(form[name]?.value ?? '').trim();
        const value = Number(raw);
        if (!raw || !Number.isFinite(value)
            || (limits.min !== undefined && value < limits.min)
            || (limits.max !== undefined && value > limits.max)) {
          throw new Error(`${label} is required and must be a valid number${limits.min !== undefined ? ` ≥ ${limits.min}` : ''}${limits.max !== undefined ? ` ≤ ${limits.max}` : ''}.`);
        }
        return value;
      };
      let baseMVA;
      let voltageMin;
      let voltageMax;
      let overloadPct;
      let generatorInertiaH;
      let faultClearingTime_s;
      try {
        baseMVA = readRequiredNumber('baseMVA', 'Base MVA', { min: 0.1 });
        voltageMin = readRequiredNumber('voltageMin', 'Minimum voltage', { min: 0.5, max: 1.0 });
        voltageMax = readRequiredNumber('voltageMax', 'Maximum voltage', { min: 1.0, max: 1.5 });
        overloadPct = readRequiredNumber('overloadPct', 'Overload threshold', { min: 0 });
        generatorInertiaH = readRequiredNumber('generatorInertiaH', 'Generator inertia', { min: 1, max: 20 });
        faultClearingTime_s = readRequiredNumber('faultClearingTime_s', 'Fault clearing time', { min: 0.02, max: 1.0 });
      } catch (error) {
        if (statusEl) statusEl.textContent = `${error.message} No result was saved or enabled for export.`;
        if (summaryEl) summaryEl.innerHTML = '<div class="result-card result-warn"><strong>Input review required.</strong></div>';
        exportBtn.disabled = true;
        lastValidResult = null;
        return;
      }
      const checkTransientStability = !!form.checkTransientStability?.checked;

      if (statusEl) statusEl.textContent = 'Running…';
      if (summaryEl) summaryEl.textContent = '';
      if (tableBody) tableBody.innerHTML = '';

      let results;
      try {
        const model = buildLoadFlowModel(getOneLine(), { cables: getCables() });
        const readiness = validatePowerFlowStudyModel(model);
        renderReadiness(readiness);
        results = runContingencyStudy({
          baseMVA,
          voltageMinPu: voltageMin,
          voltageMaxPu: voltageMax,
          overloadThresholdPct: overloadPct,
          checkTransientStability,
          generatorInertiaH,
          faultClearingTime_s,
        }, model, readiness);
      } catch (err) {
        if (statusEl) statusEl.textContent = `Error: ${err.message}`;
        return;
      }

      if (!results.persisted) {
        if (statusEl) {
          const detail = results.errors?.join(' ')
            || (!results.baseCase?.converged
              ? 'The base load flow did not converge.'
              : 'No removable branch contingencies were found.');
          statusEl.textContent = `${detail} No result was saved or enabled for export.`;
        }
        if (summaryEl) summaryEl.innerHTML = '<div class="result-card result-fail"><strong>No valid contingency result.</strong></div>';
        exportBtn.disabled = true;
        lastValidResult = null;
        return;
      }

      lastValidResult = results;
      exportBtn.disabled = false;
      if (statusEl) statusEl.textContent = `Valid result. ${describeWhereSaved()}`;

      const { summary, contingencies } = results;
      if (summaryEl) {
        const tsCount = summary.transientlyUnstable ?? 0;
        summaryEl.innerHTML = `
          <strong>Total branches checked:</strong> ${summary.totalBranches} &nbsp;|&nbsp;
          <strong>Critical contingencies:</strong> ${summary.criticalContingencies} &nbsp;|&nbsp;
          <strong>New violations from outages:</strong> ${summary.totalViolations}${
            (results.baseCaseViolations || []).length
              ? ` &nbsp;|&nbsp; <strong class="contingency-fail">Already present in the base case: ${results.baseCaseViolations.length}</strong> (${(results.baseCaseViolations || []).slice(0, 3).map(v => `${v.type}: ${v.element}`).join('; ')}${results.baseCaseViolations.length > 3 ? '; …' : ''})`
              : ''}${
            checkTransientStability
              ? ` &nbsp;|&nbsp; <strong${tsCount > 0 ? ' class="contingency-fail"' : ''}>Transient instabilities: ${tsCount}</strong>`
              : ''}
        `;
      }

      if (tableBody) {
        if (!contingencies || contingencies.length === 0) {
          const tr = document.createElement('tr');
          const td = document.createElement('td');
          td.colSpan = 6;
          td.textContent = 'No branches found in the one-line diagram. Add buses and branches in the One-Line editor first.';
          tr.appendChild(td);
          tableBody.appendChild(tr);
        } else {
          for (const c of contingencies) {
            const tr = document.createElement('tr');
            if (c.critical) tr.classList.add('contingency-critical');

            const tdName = document.createElement('td');
            tdName.textContent = c.branchName;

            const tdType = document.createElement('td');
            tdType.textContent = c.branchType;

            const tdConverged = document.createElement('td');
            tdConverged.textContent = c.converged ? 'Yes' : 'No';
            if (!c.converged) tdConverged.classList.add('contingency-fail');

            const tdViolations = document.createElement('td');
            tdViolations.textContent = c.violations.length > 0
              ? c.violations.map(v => `${v.type}: ${v.element} (${v.value})`).join('; ')
              : c.deEnergizedBuses?.length
                ? `None; de-energizes ${c.deEnergizedBuses.join(', ')} (no load)`
                : 'None';
            if (c.violations.length > 0) tdViolations.classList.add('contingency-fail');

            const tdStatus = document.createElement('td');
            tdStatus.textContent = c.critical ? 'Critical' : 'OK';
            tdStatus.className = c.critical ? 'contingency-fail' : 'contingency-ok';

            const tdTs = document.createElement('td');
            const ts = c.transientStability;
            if (!ts || !ts.checked) {
              tdTs.textContent = 'N/A';
              tdTs.className = 'contingency-ts-na';
            } else if (ts.stable === false) {
              tdTs.textContent = `Unstable (δ_max ${ts.deltaMax_deg != null ? ts.deltaMax_deg.toFixed(1) : '?'}°)`;
              tdTs.className = 'contingency-ts-unstable';
            } else {
              tdTs.textContent = `Stable (δ_max ${ts.deltaMax_deg != null ? ts.deltaMax_deg.toFixed(1) : '?'}°)`;
              tdTs.className = 'contingency-ts-stable';
            }

            tr.appendChild(tdName);
            tr.appendChild(tdType);
            tr.appendChild(tdConverged);
            tr.appendChild(tdViolations);
            tr.appendChild(tdStatus);
            tr.appendChild(tdTs);
            tableBody.appendChild(tr);
          }
        }
      }
    });

    exportBtn.addEventListener('click', () => {
      if (!lastValidResult) return;
      const rows = ['branch,type,converged,critical,violations'];
      lastValidResult.contingencies.forEach(item => {
        const violations = item.violations.map(entry => `${entry.type}: ${entry.element} ${entry.value}`).join('; ');
        const values = [item.branchName, item.branchType, item.converged, item.critical, violations]
          .map(value => `"${String(value ?? '').replace(/"/g, '""')}"`);
        rows.push(values.join(','));
      });
      rows.push(...studyLifecycleMetadataLines(lastValidResult, { assessment: getStudyAssessments().contingency }));
      const anchor = document.createElement('a');
      anchor.href = URL.createObjectURL(new Blob([rows.join('\n')], { type: 'text/csv' }));
      anchor.download = 'contingency-results.csv';
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(anchor.href), 0);
    });
  }
}
