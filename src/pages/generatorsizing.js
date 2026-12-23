import { runGeneratorSizingAnalysis } from '../../analysis/generatorSizing.mjs';
import { getStudies, getStudyAssessments, getLoads, getEquipment, getSiteProjectMeta, captureStudyRunContext, hasNamedProjectContext } from '../../dataStore.mjs';
import { saveShownStudy } from '../saveShownStudy.mjs';
import { initStudyApprovalPanel } from '../components/studyApproval.js';
import {
  buildGeneratorProjectInputs,
  createStudyInputSnapshot,
  getStudyStaleness,
  projectLoadRows,
  withStudyProvenance,
} from '../../analysis/projectIntegration.mjs';
import {
  applyLinkedValue,
  bindProjectField,
  renderProjectInputPanel,
  staleFieldSentences,
} from '../components/projectInputBinding.js';
import { clearFieldMessages, showFieldMessages, showInputError } from '../components/fieldMessage.js';
import { mountChart } from '../components/chartKit.mjs';
import { needNumber, readNumber, reportProblems } from '../components/numberFields.js';
import { mountLoadPicker } from '../components/projectLoadPicker.js';
import { reportFieldChanges } from '../components/studyLifecycle.js';
import { mountSiteDataStrip } from '../components/siteDataStrip.js';
import { siteFieldsFor } from '../siteFieldMap.mjs';
import { generatorSizeChart } from '../sizing/generatorChart.mjs';
import { followSiteStrip, siteStartingValues } from '../sizing/siteBindings.mjs';
import { showStudyAnswer } from '../sizing/studyAnswerView.mjs';
import { measureHtml } from '../units/unitLayer.mjs';

const SITE_INPUTS = { altitudeFt: 'elevationFt', ambientC: 'ambientMaxC' };

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();

  const form = document.getElementById('gen-sizing-form');
  const resultsDiv = document.getElementById('results');
  const loadTableBody = document.getElementById('load-table-body');
  const addLoadBtn = document.getElementById('add-load-btn');
  const projectOverrides = new Set();
  let projectInputModel = null;

  initStudyApprovalPanel('generatorSizing');

  const site = mountSiteDataStrip({ before: document.getElementById('site-strip-place'), fields: siteFieldsFor('generatorsizing.html') });
  const saved = getStudies().generatorSizing;
  const picker = mountLoadPicker({
    host: document.getElementById('generator-loads'), name: 'generator', what: 'this generator',
    loads: projectLoadRows(getLoads()), chosen: saved?.servedLoads?.ids || null,
    onChange: () => {
      projectOverrides.delete('loads');
      applyProjectInputs();
      if (!projectInputModel.inputs.loads.length) { loadTableBody.innerHTML = ''; addLoadRow(); }
    },
  });

  function readProjectInputModel() {
    picker.update(projectLoadRows(getLoads()));
    return buildGeneratorProjectInputs({
      servedLoadIds: picker.chosen(),
      loads: getLoads(),
      equipment: getEquipment(),
      studies: getStudies(),
      studyAssessments: getStudyAssessments(),
      projectMeta: getSiteProjectMeta(),
    });
  }

  function bindLoadRow(row) {
    row.querySelectorAll('input').forEach(input => {
      bindProjectField(input, projectInputModel.bindings.loads, projectOverrides, 'loads');
    });
  }

  /** A power typed over the project's is another motor. The Load List can give 74.9 hp for a 75 hp one, so within 2% it is the same. */
  function anotherMotorTyped() {
    const linkedHp = projectInputModel.inputs.motorHp;
    const typedHp = Number(document.getElementById('motor-hp').value) || 0;
    return projectOverrides.has('motorHp') && Math.abs(typedHp - linkedHp) > 0.02 * linkedHp;
  }

  function applyProjectInputs(force = false) {
    projectInputModel = readProjectInputModel();
    const fieldIds = {
      projectLabel: 'project-label',
      motorHp: 'motor-hp',
      motorPf: 'motor-pf',
      motorEff: 'motor-eff',
      motorStartPf: 'motor-start-pf',
      motorLoadKw: 'motor-load-kw',
    };
    // The Load List kW of the motor counts only while the table is the Load List's and the motor is that one.
    const linked = { ...projectInputModel.inputs, ...((projectOverrides.has('loads') || anotherMotorTyped()) && !force ? { motorLoadKw: null } : {}) };
    if (force) site.refresh();
    followSiteStrip(site, SITE_INPUTS, projectInputModel.bindings, projectOverrides);
    Object.entries(fieldIds).forEach(([fieldName, id]) => {
      const element = document.getElementById(id);
      const binding = projectInputModel.bindings[fieldName];
      bindProjectField(element, binding, projectOverrides, fieldName);
      applyLinkedValue(element, linked[fieldName], projectOverrides, fieldName, binding, { force });
    });
    if ((!projectOverrides.has('loads') || force) && projectInputModel.inputs.loads.length) {
      if (force) projectOverrides.delete('loads');
      loadTableBody.innerHTML = '';
      projectInputModel.inputs.loads.forEach(load => addLoadRow(load.label, load.kw, load.demandFactor));
    }
  }

  projectInputModel = readProjectInputModel();
  if (hasNamedProjectContext()) renderProjectInputPanel({
    container: form,
    title: 'Generator inputs linked to this project',
    bindings: projectInputModel.bindings,
    missing: projectInputModel.missing,
    onRefresh: () => applyProjectInputs(true),
  });

  // --- Restore previous results ---
  if (saved) {
    (saved.projectLink?.overrides || []).forEach(field => projectOverrides.add(field));
    restoreForm(saved);
    site.restored();
    applyProjectInputs(false);
    renderResults(saved, { saved: true });
    const currentInputs = readFormInputs();
    if (currentInputs) {
      const currentSnapshot = createStudyInputSnapshot('generatorSizing', currentInputs, projectInputModel.bindings, projectOverrides);
      reportFieldChanges('generatorSizing', staleFieldSentences(getStudyStaleness(saved, currentSnapshot)));
    }
  } else {
    applyProjectInputs(false);
  }

  // --- Add / remove load rows ---
  addLoadBtn.addEventListener('click', () => {
    addLoadRow();
  });

  loadTableBody.addEventListener('click', e => {
    if (e.target.closest('.remove-load-btn')) {
      const row = e.target.closest('tr');
      if (loadTableBody.querySelectorAll('tr').length > 1) {
        row.remove();
        // Without this the next run would bring the row back from the Load List.
        if (projectInputModel.inputs.loads.length) projectOverrides.add('loads');
        form.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }
  });

  // Keep a single blank row only when the project has no usable load records.
  if (loadTableBody.querySelectorAll('tr').length === 0) {
    addLoadRow();
  }

  // --- Form submission ---
  form.addEventListener('submit', e => {
    e.preventDefault();
    clearFieldMessages(form);
    applyProjectInputs(false);
    const inputs = readFormInputs();
    if (!inputs) return;

    let result;
    try {
      result = runGeneratorSizingAnalysis(inputs);
      result.motorHp = inputs.motorHp;
      result.motorPf = inputs.motorPf;
      result.motorEff = inputs.motorEff;
      result.servedLoads = servedLoads();
      result.startingValues = siteStartingValues(site, Object.values(SITE_INPUTS));
      const snapshot = createStudyInputSnapshot('generatorSizing', inputs, projectInputModel.bindings, projectOverrides);
      result = withStudyProvenance(result, snapshot);
    } catch (err) {
      showInputError(err, { title: 'Study not run', form });
      return;
    }

    const usesMotorStart = ['motorHp', 'motorPf', 'motorEff', 'motorStartPf']
      .some(fieldName => projectInputModel?.bindings?.[fieldName]?.sourcePath?.startsWith('studyResults.motorStart'));
    const runContext = captureStudyRunContext('generatorSizing', {
      inputs,
      options: inputs,
      ...(usesMotorStart ? {} : { dependencies: [] }),
    });
    renderResults(result);
    saveShownStudy('generatorSizing', result, runContext);
  });

  // --------------------------------------------------------------------------

  /** Which loads the table holds, when it comes from the Load List. */
  function servedLoads() {
    const total = projectLoadRows(getLoads()).length;
    if (projectOverrides.has('loads') || !total) return undefined;
    const ids = picker.chosen();
    return { ids, count: ids ? ids.length : total, total };
  }

  function addLoadRow(label = '', kw = '', demandFactor = '1') {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><input type="text" class="load-label" value="${escHtml(String(label))}"
          placeholder="Load description" aria-label="Load label"></td>
      <td><input type="number" class="load-kw" min="0" step="any"
          value="${escHtml(String(kw))}" required aria-label="Load kW"></td>
      <td><input type="number" class="load-df" min="0" max="1" step="any"
          value="${escHtml(String(demandFactor))}" aria-label="Demand factor"></td>
      <td><button type="button" class="remove-load-btn btn-icon"
          aria-label="Remove row" title="Remove row">×</button></td>`;
    loadTableBody.appendChild(tr);
    bindLoadRow(tr);
  }

  function readFormInputs() {
    const get = id => document.getElementById(id);

    // Collect load rows
    const loads = [];
    const open = [];
    const loadRows = [...loadTableBody.querySelectorAll('tr')];
    loadRows.forEach(row => {
      const label = row.querySelector('.load-label').value.trim();
      const [kwField, factorField] = [row.querySelector('.load-kw'), row.querySelector('.load-df')];
      const kw = kwField.value.trim() ? Number(kwField.value) : NaN;
      // A load without its kW must not drop out of the size unseen. A row that nobody touched holds no load.
      const touched = label || kwField.value.trim() || factorField.value !== factorField.getAttribute('value');
      if (!(kw >= 0) && touched) open.push([kwField, 'Enter the kW of this load, or remove the row.']);
      const demandFactor = factorField.value.trim() ? Number(factorField.value) : NaN;
      if (kw > 0 && !(demandFactor >= 0 && demandFactor <= 1)) open.push([factorField, 'Enter a demand factor from 0 to 1.']);
      // A named load of 0 kW adds nothing, but stays in the table.
      if (kw > 0 || (label && kw === 0)) loads.push({ label, kw, demandFactor: demandFactor >= 0 && demandFactor <= 1 ? demandFactor : 1 });
    });

    if (showFieldMessages(open)) return null;
    if (!loads.some(load => load.kw > 0)) {
      showInputError('At least one load with kW > 0 must be entered.');
      return null;
    }

    /** @type {Array<[string, string]>} a blank must not be worked out with a number that nobody sees */
    const problems = [];
    const altitudeFt = needNumber('altitude-ft', problems, 'Enter the altitude of the site, 0 ft or more. Below sea level counts as 0.', value => value >= 0);
    const ambientC = needNumber('ambient-c', problems, 'Enter the ambient temperature in °C.');
    const motorHp = readNumber('motor-hp') ?? 0;
    if (motorHp < 0 || (get('motor-hp').value.trim() && readNumber('motor-hp') === null)) problems.push(['motor-hp', 'Enter the size of the motor, or 0 for no motor start.']);
    /** What only a motor start or a tank needs is asked for only then. */
    const only = (needed, id, usual, text, valid) => (needed ? needNumber(id, problems, text, valid) : readNumber(id) ?? usual);
    const starts = motorHp > 0;
    const share = value => value > 0 && value <= 1;
    const motorPf = only(starts, 'motor-pf', 0.85, 'Enter a power factor above 0 and up to 1.', share);
    const motorEff = only(starts, 'motor-eff', 0.92, 'Enter an efficiency above 0 and up to 1.', share);
    const motorStartPf = only(starts, 'motor-start-pf', 0.3, 'Enter a starting power factor above 0 and up to 1.', share);
    const lrcMultiplier = only(starts, 'lrc-multiplier', 6, 'Enter the starting current as 1 or more times the running current.', value => value >= 1);
    const xdPrimePct = only(starts, 'xd-prime', 25, 'Enter the generator transient reactance X\'d (%), between 0 and 100. The motor-start voltage dip depends on it.', value => value > 0 && value < 100);
    const voltageDipLimitPct = only(starts, 'voltage-dip-limit', 35, 'Enter a voltage dip above 0 and below 100%.', value => value > 0 && value < 100);
    const fuelCapGal = readNumber('fuel-cap-gal') ?? 0;
    if (fuelCapGal < 0) problems.push(['fuel-cap-gal', 'Enter the size of the tank, or 0 for no tank.']);
    const sfcLbPerHpHr = only(fuelCapGal > 0, 'sfc', 0.38, 'Enter the fuel consumption, above 0 lb/hp-hr.', value => value > 0);
    if (reportProblems(problems)) return null;

    const aspiration = get('aspiration').value;
    const entered = readNumber;
    const nfpa110Type = get('nfpa110-type').value;
    const projectLabel = get('project-label').value.trim();

    return {
      projectLabel,
      loads,
      altitudeFt,
      ambientC,
      aspiration,
      freeAltitudeFt: entered('free-altitude-ft'),
      altitudeLossPct: entered('altitude-loss'),
      nfpa110Type,
      motorHp,
      motorPf,
      motorEff,
      motorStartPf,
      motorLoadKw: entered('motor-load-kw'),
      lrcMultiplier,
      xdPrimePct,
      voltageDipLimitPct,
      fuelCapGal,
      sfcLbPerHpHr,
    };
  }

  function restoreForm(r) {
    const set = (id, val) => {
      const el = document.getElementById(id);
      if (el && val != null) el.value = val;
    };
    set('project-label', r.projectLabel);
    // Values that came from the site data follow it. Only what was typed on this page comes from the saved result.
    const typedHere = field => {
      const source = String(r.projectLink?.bindings?.[field]?.sourcePath || '');
      return projectOverrides.has(field) || !source || source.startsWith('manual.');
    };
    if (typedHere('altitudeFt')) set('altitude-ft', r.altitudeFt);
    if (typedHere('ambientC')) set('ambient-c', r.ambientC);
    set('aspiration', r.aspiration);
    set('free-altitude-ft', r.freeAltitudeFt);
    set('altitude-loss', r.altitudeLossPct);
    set('nfpa110-type', r.nfpa110Type);
    set('motor-hp', r.motorHp);
    set('motor-pf', r.motorPf);
    set('motor-eff', r.motorEff);
    set('motor-start-pf', r.motorStartPf);
    // The kW from the Load List comes from it again. The motor may be gone from there by now.
    if (projectOverrides.has('motorLoadKw') || !r.projectLink) set('motor-load-kw', r.motorLoadKw);
    set('xd-prime', r.xdPrimePct);
    set('lrc-multiplier', r.lrcMultiplier);
    set('voltage-dip-limit', r.voltageDip?.limit);
    set('fuel-cap-gal', r.fuelCapGal || '');
    set('sfc', r.sfcLbPerHpHr);

    // Restore load rows
    if (r.loads && r.loads.length > 0) {
      loadTableBody.innerHTML = '';
      r.loads.forEach(l => addLoadRow(l.label, l.kw, l.demandFactor));
    }
  }

  function renderResults(r, options = {}) {
    drawResults(r);
    showStudyAnswer(document.getElementById('generator-answer'), 'generatorSizing', r, options);
    const chart = generatorSizeChart(r);
    if (chart) mountChart(document.getElementById('generator-chart'), chart);
  }

  function drawResults(r) {
    resultsDiv.innerHTML = '';

    const safe = value => escHtml(String(value ?? '—'));
    const num = value => value !== null && value !== '' && Number.isFinite(Number(value))
      ? String(Number(value))
      : '—';

    const dipHtml = r.voltageDip
      ? `<div class="result-badge ${r.voltageDip.acceptable ? 'result-badge--pass' : 'result-badge--fail'}" role="status">
           ${r.voltageDip.acceptable ? '✓' : '✗'} Motor start voltage dip: ${safe(num(r.voltageDip.dipPct))}%
           (limit ${safe(num(r.voltageDip.limit))}%)
         </div>`
      : '';

    const fuelHtml = r.fuelRuntime
      ? `<div class="result-row">
           <span class="result-label">Fuel consumption rate</span>
           <span class="result-value">${measureHtml(r.fuelRuntime.fuelRateGalPerHr, 'gal', { digits: 1 })} an hour</span>
         </div>
         <div class="result-row">
           <span class="result-label">Estimated runtime (${measureHtml(r.fuelCapGal, 'gal', { digits: 0 })} tank)</span>
           <span class="result-value">${safe(num(r.fuelRuntime.runtimeHours))} hours</span>
         </div>`
      : `<p class="field-hint">Enter fuel tank capacity to calculate runtime.</p>`;

    const warningsHtml = r.warnings.length
      ? `<ul class="drc-findings">
           ${r.warnings.map(w =>
             `<li class="drc-finding drc-warn"><span class="drc-msg">${escHtml(w)}</span></li>`
           ).join('')}
         </ul>`
      : '';

    const requiredInputsHtml = Array.isArray(r.requiredInputs) && r.requiredInputs.length
      ? `<div class="alert warning"><strong>Required before final selection:</strong><ul>${r.requiredInputs
          .map(item => `<li>${escHtml(item)}</li>`).join('')}</ul></div>`
      : '';

    const loadRowsHtml = r.loads.map(l =>
      `<tr>
         <td>${escHtml(l.label || '—')}</td>
         <td>${safe(num(l.kw))} kW</td>
         <td>${safe(num(l.demandFactor))}</td>
         <td>${safe(num(l.contributionKw))} kW</td>
       </tr>`
    ).join('');

    const typeInfo = r.nfpa110Info;
    const typeBadge = typeInfo
      ? `<span class="tag tag--primary">${safe(typeInfo.label)}</span> — ${escHtml(typeInfo.description)} ` +
        `(transfer ≤ ${safe(num(typeInfo.responseTimeSec))} s)`
      : '';

    const sizeOptionsHtml = r.standardSizeOptions.map(s =>
      `<span class="tag${s === r.selectedSizeKw ? ' tag--primary' : ''}">${safe(num(s))} kW</span>`
    ).join(' ');

    resultsDiv.innerHTML = `
      <section class="results-panel" aria-labelledby="results-heading">
        <h2 id="results-heading" class="sr-only">Generator size</h2>
        <div id="generator-answer" data-units-text="ft"></div>
        ${warningsHtml}
        <div id="generator-chart"></div>
        <details class="sizing-details">
        <summary>The working, step by step</summary>
        ${r.projectLabel ? `<p class="field-hint">Project / Location: <strong>${escHtml(r.projectLabel)}</strong></p>` : ''}
        ${typeBadge ? `<p class="field-hint">${typeBadge}</p>` : ''}

        <div class="result-group">
          <h3>Loads</h3>
          <table class="data-table" aria-label="Continuous load details">
            <thead>
              <tr><th>Load</th><th>Installed kW</th><th>Demand Factor</th><th>Contribution</th></tr>
            </thead>
            <tbody>${loadRowsHtml}</tbody>
            <tfoot>
              <tr><td colspan="3"><strong>Total continuous load</strong></td>
                  <td><strong>${safe(num(r.continuousKw))} kW</strong></td></tr>
            </tfoot>
          </table>
        </div>

        <div class="result-group">
          <h3>What altitude and heat take away</h3>
          <div class="result-row">
            <span class="result-label">Altitude factor (${measureHtml(r.altitudeFt, 'ft', { digits: 0 })}, ${safe(r.aspiration)})</span>
            <span class="result-value">${(r.altitudeFactor * 100).toFixed(1)}%</span>
          </div>
          <p class="field-hint" data-units-text="ft">${escHtml(r.altitudeNote.replace(/Excess altitude: \S+ kft\. /, ''))}</p>
          <div class="result-row">
            <span class="result-label">Temperature factor (${safe(num(r.ambientC))} °C ambient)</span>
            <span class="result-value">${(r.tempFactor * 100).toFixed(1)}%</span>
          </div>
          <p class="field-hint">${escHtml(r.tempNote)}</p>
          <div class="result-row result-row--total">
            <span class="result-label">Required standard-condition nameplate for continuous load</span>
            <span class="result-value">${safe(num(r.siteDeratedKw))} kW</span>
          </div>
        </div>

        ${r.stepLoad ? `
        <div class="result-group">
          <h3>Starting the largest motor</h3>
          <div class="result-row">
            <span class="result-label">Motor starting demand</span>
            <span class="result-value">${safe(num(r.stepLoad.startingKva))} kVA / ${safe(num(r.stepLoad.startingKw))} kW</span>
          </div>
          <div class="result-row">
            <span class="result-label">Site-adjusted nameplate needed to hold the voltage-dip limit</span>
            <span class="result-value">${safe(num(r.stepRequiredKw))} kW</span>
          </div>
          ${r.engineStart ? `<div class="result-row">
            <span class="result-label">Engine power during the start: ${safe(num(r.engineStart.otherLoadKw))} kW running and ${safe(num(r.engineStart.startingKw))} kW for the start</span>
            <span class="result-value">${safe(num(r.engineStart.peakKw))} kW</span>
          </div>
          <div class="result-row">
            <span class="result-label">Site-adjusted nameplate needed for the engine</span>
            <span class="result-value">${safe(num(r.engineStart.requiredKw))} kW</span>
          </div>` : ''}
          <div class="result-row">
            <span class="result-label">For comparison: nameplate to carry 100% of the starting kVA</span>
            <span class="result-value">${safe(num(r.stepLoad.recommendedGenKw))} kW</span>
          </div>
          ${dipHtml}
        </div>` : ''}

        <div class="result-group">
          <h3>Standard sizes</h3>
          <div class="result-row result-row--total">
            <span class="result-label">Minimum required</span>
            <span class="result-value">${safe(num(r.requiredKw))} kW</span>
          </div>
          <div class="result-row result-row--total">
            <span class="result-label">Selected standard size</span>
            <span class="result-value">${r.selectedSizeKw === null ? 'Above built-in range' : `${safe(num(r.selectedSizeKw))} kW`}</span>
          </div>
          <p class="field-hint">Nearby standard sizes: ${sizeOptionsHtml}</p>
        </div>

        <div class="result-group">
          <h3>Fuel</h3>
          ${fuelHtml}
        </div>

        </details>
        ${requiredInputsHtml}

        <p class="field-hint result-timestamp">Analysis run: ${safe(new Date(r.timestamp).toLocaleString())}</p>
      </section>`;
  }

  function escHtml(str) {
    return String(str).replace(/[&<>"']/g, c =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])
    );
  }
});
