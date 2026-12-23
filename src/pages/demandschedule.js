import { buildDemandSchedule, DEMAND_PROFILES } from '../../analysis/demandSchedule.mjs';
import {
  getLoads,
  getStudies,
  getStudyAssessment,
  hasNamedProjectContext,
  captureStudyRunContext,
  on as onDataStoreChange,
  STORAGE_KEYS,
} from '../../dataStore.mjs';
import { downloadCSV } from '../../reports/reporting.mjs';
import { studyExportMetadata, unsavedRunAssessment } from '../../analysis/studyExportMetadata.mjs';
import {
  assessStudyResult,
  buildStudyProvenance,
} from '../../analysis/studyLifecycle.mjs';
import { buildAnswer } from '../../analysis/answerModel.mjs';
import { describeDemandSchedule } from '../../analysis/answers/demandAnswer.mjs';
import { loadPower, PLANT_LOAD_MEASURES } from '../../analysis/loadPower.mjs';
import { loadByCategory, serviceSize } from '../../analysis/serviceSize.mjs';
import { clearFieldMessages, showFieldMessage } from '../components/fieldMessage.js';
import { saveShownStudy } from '../saveShownStudy.mjs';
import { mountStackedBars } from '../sizing/stackedBars.mjs';
import { showStudyAnswer } from '../sizing/studyAnswerView.mjs';
import { categoryOptions, mountTypedLoads } from '../sizing/typedLoads.mjs';

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();

  const runBtn     = document.getElementById('run-btn');
  const exportBtn  = document.getElementById('export-btn');
  const modeSelect = document.getElementById('mode-select');
  const profileSelect = document.getElementById('profile-select');
  const occupancySelect = document.getElementById('lighting-occupancy-select');
  const summaryEl  = document.getElementById('summary');
  const reviewEl   = document.getElementById('review-notes');
  const resultsEl  = document.getElementById('results');
  const breakdownEl = document.getElementById('source-breakdown');
  const answerEl   = document.getElementById('demand-answer');
  const sourceEl   = document.getElementById('load-source');
  const useTypedEl = document.getElementById('use-typed-loads');
  const typedHost  = document.getElementById('typed-loads');
  const voltageEl  = document.getElementById('service-voltage');
  const phasesEl   = document.getElementById('service-phases');
  const typedLoads = mountTypedLoads(document.getElementById('typed-loads-table'), clearEphemeralResult);
  /** Categories picked in the result table, by load. They are saved with the result. */
  let categories = {};

  const chartEl    = document.getElementById('demand-chart');
  const detailsEl  = document.getElementById('demand-details');
  let lastResult = null;
  let lastRunContext = null;
  let lastRunProvenance = null;

  runBtn.addEventListener('click', runStudy);
  exportBtn.addEventListener('click', exportCSV);

  const watchedProjectKeys = [
    STORAGE_KEYS.equipment,
    STORAGE_KEYS.loads,
    STORAGE_KEYS.panels,
    STORAGE_KEYS.cables,
    STORAGE_KEYS.trays,
    STORAGE_KEYS.conduits,
    STORAGE_KEYS.ductbanks,
    STORAGE_KEYS.oneLine,
    STORAGE_KEYS.projectMeta,
    STORAGE_KEYS.designBasis,
  ];

  function clearEphemeralResult() {
    lastResult = null;
    lastRunContext = null;
    lastRunProvenance = null;
    exportBtn.disabled = true;
    if (summaryEl) {
      summaryEl.hidden = true;
      summaryEl.innerHTML = '';
    }
    if (reviewEl) {
      reviewEl.hidden = true;
      reviewEl.innerHTML = '';
    }
    if (resultsEl) resultsEl.innerHTML = '';
    if (breakdownEl) breakdownEl.innerHTML = '';
    if (answerEl) answerEl.innerHTML = '<p data-no-result>Press Run Demand Schedule to see the demand and the main it needs.</p>';
    chartEl.innerHTML = '';
    detailsEl.hidden = true;
  }

  // ── Which loads ─────────────────────────────────────────────────────────

  const listedLoads = () => (getLoads ? getLoads() : []) || [];
  const usesTyped = () => !listedLoads().length || useTypedEl.checked;

  function showSource() {
    const count = listedLoads().length;
    const link = '<a href="loadlist.html">Load List</a>';
    sourceEl.innerHTML = count
      ? (useTypedEl.checked ? `Uses the loads typed below, not the ${count} in the ${link}.` : `Uses ${count === 1 ? 'the 1 load' : `all ${count} loads`} in the ${link}.`)
      : `The ${link} has no loads, so type them here.`;
    useTypedEl.closest('label').hidden = !count;
    typedHost.hidden = !usesTyped();
  }

  const keyOf = (load, index) => String(load.id || load.ref || load.tag || `row ${index + 1}`);
  function readLoads() {
    if (usesTyped()) return typedLoads.loads();
    return listedLoads().map((load, index) => (Object.hasOwn(categories, keyOf(load, index)) ? { ...load, necCategory: categories[keyOf(load, index)] } : load));
  }

  watchedProjectKeys.forEach(key => onDataStoreChange(key, () => { clearEphemeralResult(); if (key === STORAGE_KEYS.loads) showSource(); }));
  useTypedEl.addEventListener('change', () => { clearEphemeralResult(); showSource(); });
  [voltageEl, phasesEl].forEach(element => element?.addEventListener('change', clearEphemeralResult));
  onDataStoreChange('scenario', clearEphemeralResult);
  modeSelect?.addEventListener('change', clearEphemeralResult);
  profileSelect?.addEventListener('change', clearEphemeralResult);
  occupancySelect?.addEventListener('change', clearEphemeralResult);

  /** The page's options and load list as one run context, so a run and its export compare the same things. */
  function readOptions() {
    return {
      mode: modeSelect?.value || 'nec',
      profile: profileSelect?.value || 'commercial',
      lightingOccupancy: occupancySelect?.value || 'general',
      service: { voltageV: Number(voltageEl?.value) > 0 ? Number(voltageEl.value) : null, phases: Number(phasesEl?.value) === 1 ? 1 : 3 },
      ...(Object.keys(categories).length ? { categories: { ...categories } } : {}),
    };
  }

  function captureContext(loads, options) {
    return captureStudyRunContext('demandSchedule', {
      inputs: loads,
      options,
      inputSources: {
        loads: 'dataStore.loadList',
        standard: options.mode === 'iec' ? 'IEC screening diversity' : 'NEC 220',
      },
    });
  }

  function runStudy() {
    clearFieldMessages(document.getElementById('main-content') || document);
    const typed = usesTyped();
    const wrong = (typed && typedLoads.wrong())
      || (voltageEl?.value.trim() && !(Number(voltageEl.value) > 0) ? [voltageEl, 'The service voltage must be more than 0, or blank to leave the amps out.'] : null);
    if (wrong) {
      clearEphemeralResult();
      showFieldMessage(wrong[0], wrong[1], { focus: true });
      return;
    }
    const loads = readLoads();
    if (!loads.length) {
      clearEphemeralResult();
      showFieldMessage(typedLoads.firstField(), 'Enter at least one load in kVA.', { focus: true });
      return;
    }
    const options = readOptions();
    // The categories are options of this page. The loads themselves are those of the Load List.
    const runContext = captureContext(typed ? loads : listedLoads(), options);
    let result;
    try {
      result = { ...buildDemandSchedule(loads, options), service: options.service, options, ...(typed ? { typed: true } : {}) };
    } catch (err) {
      clearEphemeralResult();
      showFieldMessage(runBtn, `Nothing was calculated. ${err.message}`);
      return;
    }
    lastRunContext = runContext;
    lastRunProvenance = buildStudyProvenance('demandSchedule', result, {
      ...runContext,
      assumptions: result.reviewNotes || [],
    }, {
      validity: 'evaluated',
    });
    show(result, loads);
    if (!typed) saveShownStudy('demandSchedule', result, runContext);
  }

  /** @param {any} result @param {any[]} loads the rows it was worked out from @param {boolean} [saved] */
  function show(result, loads, saved = false) {
    lastResult = result;
    exportBtn.disabled = false;
    detailsEl.hidden = false;
    showStudyAnswer(answerEl, 'demandSchedule', result, { saved });
    renderChart(result);
    renderSummary(result);
    renderReviewNotes(result.reviewNotes || []);
    renderTable(result.rows, loads, result.mode);
    renderBreakdown(result.sourceBreakdown || []);
    document.getElementById('typed-note').hidden = !result.typed || !hasNamedProjectContext();
  }

  function renderChart(result) {
    const groups = loadByCategory(result);
    if (!groups.length) { chartEl.innerHTML = ''; return; }
    const service = serviceSize({ demandKva: result.summary.totalDemandKva, ...(result.service || {}), standard: result.mode });
    const mainKva = service?.mainA ? (service.mainA * service.voltageV * (service.phases === 3 ? Math.sqrt(3) : 1)) / 1000 : null;
    mountStackedBars(chartEl, {
      title: 'Where the demand comes from', unit: 'kVA', digits: 1, parts: groups.map(group => group.name),
      rows: [
        { label: PLANT_LOAD_MEASURES.running.name, values: groups.map(group => group.connected) },
        { label: PLANT_LOAD_MEASURES.demand.name, values: groups.map(group => group.demand) },
      ],
      limits: mainKva ? [{ value: mainKva, label: `${service.mainA} A main` }] : [],
      explain: (name, [running, demand]) => `${name}: ${running.toFixed(1)} kVA ${Math.abs(running - demand) < 0.05 ? 'counts in full' : `counts as ${demand.toFixed(1)} kVA`}`,
    });
  }

  function fmt(n) {
    return typeof n === 'number' ? n.toFixed(2) : '—';
  }

  function pct(n) {
    return typeof n === 'number' ? (n * 100).toFixed(1) + ' %' : '—';
  }

  function esc(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function renderSummary(result) {
    const { summary, mode } = result;
    const overallDf = summary.totalConnectedKw > 0
      ? (summary.totalDemandKw / summary.totalConnectedKw)
      : 1;
    const modeLabel = mode === 'iec' ? 'IEC, screening factor' : 'NEC 220';
    const profileLabel = mode === 'iec' ? 'Consumer Count' : result.profileLabel || DEMAND_PROFILES.commercial.label;
    summaryEl.hidden = false;
    summaryEl.innerHTML = `
      <div class="result-grid">
        <div class="result-card">
          <span class="result-label">Standard</span>
          <span class="result-value">${esc(modeLabel)}</span>
        </div>
        <div class="result-card">
          <span class="result-label">Demand Profile</span>
          <span class="result-value">${esc(profileLabel)}</span>
        </div>
        <div class="result-card">
          <span class="result-label">${PLANT_LOAD_MEASURES.running.name} (kW)</span>
          <span class="result-value">${fmt(summary.totalConnectedKw)}</span>
        </div>
        <div class="result-card">
          <span class="result-label">${PLANT_LOAD_MEASURES.running.name} (kVA)</span>
          <span class="result-value">${fmt(summary.totalConnectedKva)}</span>
        </div>
        <div class="result-card result-pass">
          <span class="result-label">${PLANT_LOAD_MEASURES.demand.name} (kW)</span>
          <span class="result-value">${fmt(summary.totalDemandKw)}</span>
        </div>
        <div class="result-card result-pass">
          <span class="result-label">${PLANT_LOAD_MEASURES.demand.name} (kVA)</span>
          <span class="result-value">${fmt(summary.totalDemandKva)}</span>
        </div>
        <div class="result-card">
          <span class="result-label">Overall Demand Factor</span>
          <span class="result-value">${pct(overallDf)}${overallDf > 1 ? ' <small>above 100% because the largest motor counts at 125%</small>' : ''}</span>
        </div>
      </div>
      <p class="field-hint">${esc(PLANT_LOAD_MEASURES.running.name)}: ${esc(PLANT_LOAD_MEASURES.running.meaning)}</p>`;
  }

  function renderReviewNotes(notes) {
    if (!reviewEl) return;
    if (!notes.length) {
      reviewEl.hidden = true;
      reviewEl.innerHTML = '';
      return;
    }
    const items = notes.map(note => `
      <li class="demand-review-note demand-review-note-${esc(note.severity || 'info')}">
        <strong>${esc(note.label || note.category)}</strong>
        <span>${esc(note.message)}</span>
        <small>${esc(note.reference || '')}${note.remediation ? ' - ' + esc(note.remediation) : ''}</small>
      </li>`).join('');
    reviewEl.hidden = false;
    reviewEl.innerHTML = `
      <h2 class="section-heading">Demand Profile Review</h2>
      <ul class="demand-review-list">${items}</ul>`;
  }

  /** What the row of a load says: 18.6 kW, 92% efficient, runs at 80%. */
  function enteredText(load) {
    const power = loadPower(load || {});
    if (!(power.outputKw > 0)) return '—';
    return [`${Number(power.outputKw.toFixed(2))} kW`, power.efficiency && power.efficiency < 1 ? `${Number((power.efficiency * 100).toFixed(1))}% efficient` : '', power.loadFactor !== 1 ? `runs at ${Number((power.loadFactor * 100).toFixed(1))}%` : ''].filter(Boolean).join(', ');
  }

  function renderTable(rows, loads, mode) {
    if (!rows.length) {
      resultsEl.innerHTML = '<p>No loads to display.</p>';
      return;
    }
    const rowsHtml = rows.map((r, index) => `
      <tr>
        <td>${esc(r.source)}</td>
        <td>${esc(r.tag)}</td>
        <td>${esc(r.description)}</td>
        <td>${esc(r.loadType)}</td>
        <td>${mode === 'nec' && !usesTyped() ? `<select class="load-category" data-load="${esc(keyOf(loads[index] || r, index)).replace(/"/g, '&quot;')}" aria-label="Category of ${esc(r.tag || `load ${index + 1}`).replace(/"/g, '&quot;')}">${categoryOptions(r.necCategory)}</select>` : esc(r.categoryLabel)}</td>
        <td>${esc(enteredText(loads[index]))}</td>
        <td class="num">${fmt(r.connectedKw)}</td>
        <td class="num">${fmt(r.connectedKva)}</td>
        <td class="num">${pct(r.demandFactor)}</td>
        <td class="num"><strong>${fmt(r.demandKw)}</strong></td>
        <td class="num"><strong>${fmt(r.demandKva)}</strong></td>
        <td class="note-cell">${esc(r.note)}</td>
      </tr>`).join('');

    resultsEl.innerHTML = `
      <table class="results-table" aria-label="Demand schedule results">
        <thead>
          <tr>
            <th scope="col">Source / Panel</th>
            <th scope="col">Tag</th>
            <th scope="col">Description</th>
            <th scope="col">Load Type</th>
            <th scope="col">NEC Category</th>
            <th scope="col">Load at full power</th>
            <th scope="col" class="num">Running (kW)</th>
            <th scope="col" class="num">Running (kVA)</th>
            <th scope="col" class="num">Demand Factor</th>
            <th scope="col" class="num">Demand (kW)</th>
            <th scope="col" class="num">Demand (kVA)</th>
            <th scope="col">Code Note</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>`;
  }

  function renderBreakdown(breakdown) {
    if (!breakdown.length) {
      breakdownEl.innerHTML = '';
      return;
    }
    const rowsHtml = breakdown.map(b => `
      <tr>
        <td>${esc(b.source)}</td>
        <td class="num">${fmt(b.connectedKw)}</td>
        <td class="num">${fmt(b.connectedKva)}</td>
        <td class="num"><strong>${fmt(b.demandKw)}</strong></td>
        <td class="num"><strong>${fmt(b.demandKva)}</strong></td>
      </tr>`).join('');

    breakdownEl.innerHTML = `
      <h2 class="section-heading">Service Entrance Summary by Panel</h2>
      <p class="field-hint">Each panel is calculated on its own loads, for sizing that panel and its feeder. The panel demands can add up to more than the service demand above, because the receptacle allowance, the lighting tiers and the largest motor are counted once for the whole service.</p>
      <table class="results-table" aria-label="Service entrance summary by panel">
        <thead>
          <tr>
            <th scope="col">Panel / Source</th>
            <th scope="col" class="num">Running (kW)</th>
            <th scope="col" class="num">Running (kVA)</th>
            <th scope="col" class="num">Demand (kW)</th>
            <th scope="col" class="num">Demand (kVA)</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>`;
  }

  function exportCSV() {
    if (!lastResult) return;
    const headers = [
      'Source/Panel', 'Tag', 'Description', 'Load Type', 'NEC Category',
      'Connected kW', 'Connected kVA', 'Demand Factor (%)',
      'Demand kW', 'Demand kVA', 'Code Note'
    ];
    const csvRows = lastResult.rows.map(r => ({
      'Source/Panel': r.source,
      Tag: r.tag,
      Description: r.description,
      'Load Type': r.loadType,
      'NEC Category': r.categoryLabel,
      'Connected kW': r.connectedKw,
      'Connected kVA': r.connectedKva,
      'Demand Factor (%)': (r.demandFactor * 100).toFixed(1),
      'Demand kW': r.demandKw,
      'Demand kVA': r.demandKva,
      'Code Note': r.note,
    }));
    const resultAtExport = lastResult;
    const contextAtExport = lastRunContext;
    const provenanceAtExport = lastRunProvenance;
    const currentLoads = usesTyped() ? readLoads() : listedLoads();
    const currentContext = captureContext(currentLoads, readOptions());
    const assessedRun = contextAtExport && provenanceAtExport
      ? assessStudyResult('demandSchedule', resultAtExport, provenanceAtExport, currentContext)
      : null;
    // A result that was read back carries the check of the project.
    const assessment = assessedRun ? unsavedRunAssessment(assessedRun) : getStudyAssessment('demandSchedule');
    const lifecycle = studyExportMetadata(resultAtExport, { assessment });
    csvRows.push({
      'Source/Panel': 'Lifecycle',
      Tag: 'resultStatus',
      Description: lifecycle.resultStatus,
      'Code Note': JSON.stringify(lifecycle),
    });
    downloadCSV(headers, csvRows, 'demand-schedule.csv');
  }

  resultsEl.addEventListener?.('change', event => {
    const picker = event.target.closest?.('.load-category');
    if (!picker) return;
    const key = picker.dataset.load;
    categories = { ...categories, [key]: picker.value };
    runStudy();
    [...resultsEl.querySelectorAll('.load-category')].find(item => item.dataset.load === key)?.focus();
  });

  showSource();
  clearEphemeralResult();
  const saved = getStudies()?.demandSchedule;
  if (saved?.rows?.length && saved.options) {
    const { mode, profile, lightingOccupancy, service } = saved.options;
    [[modeSelect, mode], [profileSelect, profile], [occupancySelect, lightingOccupancy], [voltageEl, service?.voltageV ?? ''], [phasesEl, service?.phases]]
      .forEach(([element, value]) => { if (element && value !== undefined) element.value = String(value); });
    categories = { ...(saved.options.categories || {}) };
    lastRunContext = captureContext(listedLoads(), readOptions());
    lastRunProvenance = null;
    show(saved, listedLoads(), true);
  }
});
