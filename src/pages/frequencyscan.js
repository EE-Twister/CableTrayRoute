import { runFrequencyScan } from '../../analysis/frequencyScan.mjs';
import { savedFrequencyScans } from '../../analysis/savedFrequencyScans.mjs';
import { getCables, getOneLine, getSiteData, getStudies, getStudyAssessments, getStudyProvenance, getStudySourceSnapshot, captureStudyRunContext, assertStudyRunContextCurrent, setStudies } from '../../dataStore.mjs';
import { siteValue } from '../../analysis/siteData.mjs';
import { saveShownStudy } from '../saveShownStudy.mjs';
import { dependencySnapshot } from '../../analysis/studyLifecycle.mjs';
import { initStudyApprovalPanel } from '../components/studyApproval.js';
import { escapeHtml } from '../htmlUtils.mjs';
import { showAlertModal } from '../components/modal.js';
import { buildFrequencyScanProjectInputs } from '../../analysis/frequencyScanProjectInputs.mjs';
import { createStudyRunMetadata, isStudyResultStale, staleResultWords } from '../../analysis/studyResultReadiness.mjs';
import { showFieldMessages, showInputError } from '../components/fieldMessage.js';
import { mountChart } from '../components/chartKit.mjs';
import { needNumber, reportProblems } from '../components/numberFields.js';
import { statusBadgeHtml } from '../components/resultViz.mjs';
import { mountSiteDataStrip } from '../components/siteDataStrip.js';
import { linkFieldsToProject } from '../components/valueSourceTag.js';
import { missingValue, projectValue, studyValue } from '../../analysis/valueRecord.mjs';
import { scanOrders } from '../../analysis/answers/harmonicsAnswer.mjs';
import { parseOrders } from '../../analysis/resonanceRisk.mjs';
import { resonanceModel } from '../quality/resonanceChart.mjs';
import { goToField, showStudyAnswer } from '../quality/studyAnswer.mjs';
import { siteFieldsFor } from '../siteFieldMap.mjs';

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();

  initStudyApprovalPanel('frequencyScan');

  const form = document.getElementById('freq-scan-form');
  const resultsDiv = document.getElementById('results');
  const sourceDiv = document.getElementById('frequency-input-source');
  let importedSourceFingerprint = null;
  let importedSourceStudyKey = null;
  let importedSourceSnapshot = null;
  let importedSourceDependencies = null;
  let importedExpectedContext = null;
  let importedContextUnavailable = false;

  function captureImportedSource(imported) {
    importedSourceFingerprint = imported.sourceFingerprint;
    importedSourceStudyKey = imported.sourceStudyKey;
    importedSourceSnapshot = getStudySourceSnapshot('frequencyScan');
    const studies = getStudies();
    const provenance = getStudyProvenance();
    importedSourceDependencies = importedSourceStudyKey && studies[importedSourceStudyKey]
      ? {
        [importedSourceStudyKey]: dependencySnapshot(studies[importedSourceStudyKey], provenance?.[importedSourceStudyKey]),
      }
      : {};
    importedContextUnavailable = false;
    importedExpectedContext = captureStudyRunContext('frequencyScan', {
      inputs: imported.inputs,
      options: {},
      projectSnapshot: importedSourceSnapshot,
      dependencies: importedSourceDependencies,
    });
  }

  const site = mountSiteDataStrip({ before: document.getElementById('site-strip-place'), fields: siteFieldsFor('frequencyscan.html') });

  /** Where voltage and fault level come from: the page's starting numbers, or what the import found. */
  function sourceFields(imported = null) {
    const starting = missingValue('', 'The starting number of this page. Type your own, or import the project.');
    if (!imported) return { 'system-kv': starting, 'sc-mva': starting, 'xr-ratio': starting };
    const study = { shortCircuit: 'Short Circuit', iec60909: 'IEC 60909' }[imported.sourceStudyKey];
    const { systemKv, scMva, xrRatio } = imported.inputs;
    const level = (value, unit) => (study ? studyValue(value, unit, study, 'At the first bus after the supply.') : projectValue(value, unit, 'One-Line'));
    return { 'system-kv': { record: projectValue(systemKv, 'kV', 'One-Line', 'Voltage of the first bus after the supply.'), unit: 'kV' }, 'sc-mva': { record: level(scMva, 'MVA'), unit: 'MVA' }, 'xr-ratio': level(xrRatio, '') };
  }

  // Dynamic row buttons
  document.getElementById('add-cap-bank-btn').addEventListener('click', () => addCapBankRow());
  document.getElementById('add-filter-btn').addEventListener('click', () => addFilterRow());
  document.getElementById('add-cable-btn').addEventListener('click', () => addCableRow());
  document.getElementById('import-frequency-project-btn').addEventListener('click', () => {
    const imported = buildFrequencyScanProjectInputs(getOneLine(), getStudies(), getCables(), { studyAssessments: getStudyAssessments(), siteFrequencyHz: siteValue(getSiteData(), 'frequencyHz') });
    if (!imported.ready) {
      sourceDiv.className = 'result-fail';
      sourceDiv.textContent = imported.warnings.join(' ');
      showAlertModal('Project Data Incomplete', imported.warnings.join(' '), { variant: 'danger' });
      return;
    }
    restoreForm(imported.inputs);
    link.update(sourceFields(imported), { force: true });
    site.refresh();
    captureImportedSource(imported);
    sourceDiv.className = imported.warnings.length ? 'result-warn' : 'result-ok';
    sourceDiv.textContent = `Imported project source data, ${imported.inputs.capacitorBanks.length} capacitor bank(s) and ${imported.inputs.filters.length} filter(s). The fault level at the bus already holds the cables ahead of it, so no cable is added. ${imported.warnings.join(' ')}`;
  });

  // Restore saved result
  const saved = savedFrequencyScans(getStudies()).frequencyScan;
  if (saved) {
    restoreForm(saved.inputs);
    if (saved.runMetadata?.source === 'project-data') {
      importedSourceFingerprint = saved.runMetadata.sourceFingerprint || 'saved-project-source';
      const provenance = getStudyProvenance()?.frequencyScan;
      importedSourceStudyKey = saved.runMetadata.sourceStudyKey
        || provenance?.dependencies?.[0]?.studyKey
        || 'shortCircuit';
      importedSourceDependencies = provenance?.dependencies || [];
      importedExpectedContext = provenance || null;
      importedContextUnavailable = !provenance;
    }
    site.restored();
    renderResults(saved, { restored: true });
    const currentFingerprint = buildFrequencyScanProjectInputs(getOneLine(), getStudies(), getCables(), { studyAssessments: getStudyAssessments(), siteFrequencyHz: siteValue(getSiteData(), 'frequencyHz') }).sourceFingerprint;
    const stale = isStudyResultStale(saved, currentFingerprint, getStudyAssessments().frequencyScan);
    sourceDiv.className = stale ? 'result-warn' : 'field-hint';
    sourceDiv.textContent = stale
      ? `${staleResultWords(getStudyAssessments().frequencyScan).text} Import from the project and run again.`
      : (saved.runMetadata?.source === 'project-data' ? 'Saved inputs were imported from project data.' : 'Saved manual inputs restored.');
  } else {
    // Default one cap bank row
    addCapBankRow(600, 'Cap Bank 1');
    if (savedFrequencyScans(getStudies()).harmonicScan) {
      sourceDiv.className = 'field-hint';
      sourceDiv.textContent = 'This project has a scan from the Harmonics page. It is kept there. Run a scan here to save one for this page.';
    }
  }

  const link = linkFieldsToProject({ fields: sourceFields(), keep: saved ? 'all' : [] });

  form.addEventListener('submit', e => {
    e.preventDefault();
    const inputs = readInputs();
    if (!inputs) return;
    try {
      if (importedContextUnavailable) {
        throw new Error('Saved project source has no run context. Import the project inputs again before rerunning frequency scan.');
      }
      if (importedExpectedContext) {
        // Compare the current project snapshot and dependencies with the
        // context captured at import. The original input/options
        // snapshots are deliberately used by the guard so manual tuning of
        // the imported scan remains allowed; the current project and recorded
        // dependency hashes are still checked independently.
        assertStudyRunContextCurrent(importedExpectedContext);
      }
      const runContext = captureStudyRunContext('frequencyScan', {
        inputs,
        options: {},
        dependencies: importedSourceFingerprint ? (importedSourceDependencies || {}) : [],
      });
      const result = runFrequencyScan(inputs);
      result.runMetadata = createStudyRunMetadata(
        'frequencyScan',
        { ready: true, sourceFingerprint: importedSourceFingerprint, counts: { points: result.points?.length || 0 } },
        { valid: (result.points?.length || 0) > 0, convergedCount: result.points?.length || 0, totalCount: result.points?.length || 0 },
        {
          source: importedSourceFingerprint ? 'project-data' : 'manual',
          sourceStudyKey: importedSourceStudyKey,
          persisted: true,
        }
      );
      const scans = savedFrequencyScans(getStudies());
      // Give an older project's Harmonics scan its own record before this page saves in its place.
      if (scans.sharedRecord) setStudies({ ...getStudies(), harmonicScan: scans.harmonicScan });
      renderResults(result);
      saveShownStudy('frequencyScan', result, runContext);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to run frequency scan.';
      const sourceChanged = /changed while the study was running|run context|project inputs changed|study dependencies changed|scenario changed/i.test(msg)
        && Boolean(importedSourceFingerprint);
      if (sourceChanged) {
        sourceDiv.className = 'result-warn';
        sourceDiv.textContent = 'Project source changed since import. Import project inputs again before rerunning.';
      }
      if (sourceChanged) showAlertModal('Project Source Changed', 'The project changed after its values were imported. Import them again, then run the scan.', { variant: 'danger' });
      else showInputError(err, { title: 'Study not run' });
    }
  });

  // -----------------------------------------------------------------------
  // Form reading
  // -----------------------------------------------------------------------
  function readInputs() {
    const problems = [];
    const systemKv = needNumber('system-kv', problems, 'Enter a voltage above 0 kV.', value => value > 0);
    const scMva = needNumber('sc-mva', problems, 'Enter a short-circuit strength above 0 MVA.', value => value > 0);
    const xrRatio = needNumber('xr-ratio', problems, 'Enter an X/R ratio above 0.', value => value > 0);
    const harmonicOrders = parseOrders(document.getElementById('present-orders').value);
    if (!harmonicOrders) problems.push(['present-orders', 'Enter whole orders from 2 to 50, with commas between them.']);
    const damping = document.getElementById('damping-kw').value.trim() ? needNumber('damping-kw', problems, 'Enter a load of 0 kW or more, or leave it blank.', value => value >= 0) : 0;
    const min = needNumber('h-min', problems, 'Enter an order from 1 to 49.', value => value >= 1 && value < 50);
    const max = needNumber('h-max', problems, 'Enter an order above the first one, up to 50.', value => value <= 50 && value > (min ?? 1));

    const wrong = [];
    const rowsOf = (id, read) => [...document.querySelectorAll(`#${id} .dynamic-row`)].map(row => read((selector, text, valid) => {
      const field = row.querySelector(selector);
      const value = field.value.trim() === '' ? NaN : Number(field.value);
      if (!Number.isFinite(value) || !valid(value)) wrong.push([field, text]);
      return value;
    }, row));
    const nameOf = (row, selector, fallback) => row.querySelector(selector).value.trim() || fallback;
    const above0 = value => value > 0;
    const from0 = value => value >= 0;
    const capacitorBanks = rowsOf('cap-banks-list', (read, row) => ({ kvar: read('.cap-kvar', 'Enter a size above 0 kVAR.', above0), label: nameOf(row, '.cap-label', 'Cap Bank') }));
    const filters = rowsOf('filters-list', (read, row) => ({
      reactorPct: read('.filter-reactor-pct', 'Enter a reactor above 0 and below 100%.', value => value > 0 && value < 100),
      kvar: read('.filter-kvar', 'Enter a size above 0 kVAR.', above0), label: nameOf(row, '.filter-label', 'Filter'),
    }));
    const cables = rowsOf('cables-list', (read, row) => ({
      rOhmPerKft: read('.cable-r', 'Enter R, 0 or more.', from0), xOhmPerKft: read('.cable-x', 'Enter X, 0 or more.', from0),
      lengthKft: Number((read('.cable-length', 'Enter a length above 0.', above0) / 1000).toPrecision(12)), label: nameOf(row, '.cable-label', 'Cable'),
    }));
    if (reportProblems(problems) || showFieldMessages(wrong)) return null;
    return {
      baseFreqHz: Number(document.getElementById('base-freq').value),
      systemKv, scMva, xrRatio,
      dampingLoadKw: damping,
      capacitorBanks, filters, cables, harmonicOrders,
      harmonicRange: { min, max },
    };
  }

  // -----------------------------------------------------------------------
  // Dynamic row builders
  // -----------------------------------------------------------------------
  function safeNumber(value, fallback = 0) {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  }

  /** @param {Array<{ name: string, value: any, label: string, min?: number, max?: number }>} cells the first is the name of the row */
  function addRow(listId, removeLabel, cells) {
    const row = document.createElement('tr');
    row.className = 'dynamic-row';
    row.innerHTML = `${cells.map(({ name, value, label, min, max }, index) => (index === 0
      ? `<td><input type="text" class="${name}" value="${escapeHtml(value)}" placeholder="Name" aria-label="${label}"></td>`
      : `<td><input type="number" class="${name}" min="${min}"${max ? ` max="${max}"` : ''} step="any" value="${value}" aria-label="${label}" required></td>`)).join('')}
      <td><button type="button" class="btn btn-icon remove-row-btn" aria-label="${removeLabel}">×</button></td>`;
    row.querySelector('.remove-row-btn').addEventListener('click', () => row.remove());
    document.getElementById(listId).appendChild(row);
  }

  function addCapBankRow(kvar = 600, label = '') {
    addRow('cap-banks-list', 'Remove this capacitor bank', [
      { name: 'cap-label', value: label, label: 'Cap bank label' }, { name: 'cap-kvar', value: safeNumber(kvar, 600), label: 'Capacitor bank kVAR', min: 0.001 },
    ]);
  }

  function addFilterRow(reactorPct = 5.67, kvar = 600, label = '') {
    addRow('filters-list', 'Remove this filter', [
      { name: 'filter-label', value: label, label: 'Filter label' }, { name: 'filter-reactor-pct', value: safeNumber(reactorPct, 5.67), label: 'Reactor %', min: 0.1, max: 99 },
      { name: 'filter-kvar', value: safeNumber(kvar, 600), label: 'Filter kVAR', min: 0.001 },
    ]);
  }

  /** The study keeps the length in thousands of feet. */
  function addCableRow(rOhmPerKft = 0.05, xOhmPerKft = 0.04, lengthKft = 0.5, label = '') {
    addRow('cables-list', 'Remove this cable', [
      { name: 'cable-label', value: label, label: 'Cable label' }, { name: 'cable-r', value: safeNumber(rOhmPerKft, 0.05), label: 'R (Ω/kft)', min: 0 },
      { name: 'cable-x', value: safeNumber(xOhmPerKft, 0.04), label: 'X (Ω/kft)', min: 0 }, { name: 'cable-length', value: Number((safeNumber(lengthKft, 0.5) * 1000).toPrecision(12)), label: 'Length (ft)', min: 0 },
    ]);
  }

  // -----------------------------------------------------------------------
  // Form restoration from saved result
  // -----------------------------------------------------------------------
  function restoreForm(inputs) {
    if (!inputs) return;
    const set = (id, v) => { const el = document.getElementById(id); if (el && v != null) el.value = v; };
    set('base-freq', inputs.baseFreqHz);
    set('system-kv', inputs.systemKv);
    set('sc-mva', inputs.scMva);
    set('xr-ratio', inputs.xrRatio);
    set('damping-kw', inputs.dampingLoadKw);
    if (Array.isArray(inputs.harmonicOrders)) set('present-orders', inputs.harmonicOrders.join(', '));
    if (inputs.harmonicRange) {
      set('h-min', inputs.harmonicRange.min);
      set('h-max', inputs.harmonicRange.max);
    }
    // Clear defaults and restore dynamic rows
    document.getElementById('cap-banks-list').innerHTML = '';
    (inputs.capacitorBanks || []).forEach(cb => addCapBankRow(cb.kvar, cb.label));
    document.getElementById('filters-list').innerHTML = '';
    (inputs.filters || []).forEach(f => addFilterRow(f.reactorPct, f.kvar, f.label));
    document.getElementById('cables-list').innerHTML = '';
    (inputs.cables || []).forEach(c => addCableRow(c.rOhmPerKft, c.xOhmPerKft, c.lengthKft, c.label));
  }

  // -----------------------------------------------------------------------
  // Results rendering
  // -----------------------------------------------------------------------
  /** @param {{ restored?: boolean }} [options] `restored` for the result that was saved earlier */
  function renderResults(result, { restored = false } = {}) {
    const points = Array.isArray(result?.points) ? result.points : [];
    const resonances = Array.isArray(result?.resonances) ? result.resonances : [];
    const warnings = Array.isArray(result?.warnings) ? result.warnings : [];
    const RISKS = { danger: ['fail', 'DANGER'], caution: ['warn', 'CAUTION'], low: ['pass', 'LOW'], info: ['na', 'INFO'] };
    const cell = (value, digits) => escapeHtml(digits === undefined ? String(safeNumber(value, 0)) : safeNumber(value, 0).toFixed(digits));

    resultsDiv.innerHTML = `
      <div id="scan-answer"></div>
      <div id="freq-scan-chart"></div>
      ${points.length ? `<section class="results-panel" aria-labelledby="results-heading">
        <h2 id="results-heading">Resonances</h2>
        ${resonances.length ? `<table class="data-table" aria-label="Resonance summary">
          <thead><tr><th scope="col">Harmonic order (h)</th><th scope="col">Frequency (Hz)</th><th scope="col">Impedance (Ω)</th><th scope="col">Type</th><th scope="col">Risk</th></tr></thead>
          <tbody>${resonances.map(item => `<tr>
            <td>${cell(item.h)}</td><td>${cell(item.freqHz)}</td><td>${cell(item.zMagOhm, 3)}</td>
            <td>${item.type === 'parallel' ? 'Parallel (peak): voltage is amplified' : 'Series (trough): current is drawn in'}</td>
            <td>${statusBadgeHtml(...(RISKS[item.risk] || ['na', 'NOT JUDGED']))}</td></tr>`).join('')}</tbody>
        </table>` : '<p class="field-hint">No resonances detected in the scanned range.</p>'}
        ${warnings.length ? `<ul class="drc-findings">${warnings.map(warning => `<li class="drc-finding drc-warn"><span class="drc-msg">${escapeHtml(warning)}</span></li>`).join('')}</ul>` : ''}
        <details>
          <summary>Show full scan table (${points.length} points)</summary>
          <table class="data-table compact-table" aria-label="Full frequency scan data">
            <thead><tr><th scope="col">h</th><th scope="col">Freq (Hz)</th><th scope="col">|Z| (Ω)</th><th scope="col">Phase (°)</th><th scope="col">R (Ω)</th><th scope="col">X (Ω)</th></tr></thead>
            <tbody>${points.map(point => `<tr>${['h', 'freqHz', 'zMagOhm', 'zPhaseDeg', 'zRealOhm', 'zImagOhm'].map(key => `<td>${cell(point[key])}</td>`).join('')}</tr>`).join('')}</tbody>
          </table>
        </details>
      </section>` : '<p class="field-hint">Not checked: this result has no scan points. Run the scan again.</p>'}`;
    showStudyAnswer(document.getElementById('scan-answer'), 'frequencyScan', result, { restored, onAction: () => goToField('present-orders') });
    if (points.length > 1) {
      mountChart(document.getElementById('freq-scan-chart'), resonanceModel({
        points: points.map(point => ({ order: Number(point.h), z: Number(point.zMagOhm) })), present: scanOrders(result.inputs?.harmonicOrders), unit: 'Ω',
        resonances: resonances.map(item => ({ order: Number(item.h), z: Number(item.zMagOhm), parallel: item.type === 'parallel', risk: item.risk })),
      }));
    }
  }
});
