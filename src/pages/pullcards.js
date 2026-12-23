import {
  buildPullTable,
  cableQRPayload,
  createPullPlanArtifact,
  enrichPullCardsWithQR,
} from '../../analysis/pullCards.mjs';
import { parsePullRouteRows } from '../../analysis/pullCardRouteImport.mjs';
import { buildPullRouteVisualModel } from '../../analysis/pullCardVisualModel.mjs';
import { buildDeliverableReadinessDiagnostics, filterRouteResultsForProject, normalizeRouteResults } from '../../analysis/deliverableWorkflow.mjs';
import {
  getTrays,
  getCables,
  getConduits,
  getDuctbanks,
  getStudies,
  getReportSnapshots,
  getLifecyclePackages,
  getProjectInputFingerprint,
  getItem,
  setItem,
  upsertDeliverableArtifact,
  keys,
} from '../../dataStore.mjs';
import { getLatestRouteResults } from '../savedRoutes.js';
import { normalizeDeliverableArtifact } from '../../analysis/deliverableArtifacts.mjs';
import { renderIsometricSvg } from '../utils/isometricSvg.js';
import { showAlertModal } from '../components/modal.js';
import { assumptionsWithRoutingLimits, pullEndsHtml, pullToShowFirst, pullRowsHtml, pullVerdictHtml, renderPullAnswer, showTension, withEstimatedWeights } from '../pull-cards/projectPulls.js';
import { measureHtml } from '../units/unitLayer.mjs';
import { mountTypedPull } from '../pull-cards/typedPull.js';
import { routeResultTag } from '../../analysis/routeResults.mjs';

document.addEventListener('DOMContentLoaded', () => {
  const PULL_PLAN_KEY = 'pullPlanArtifact';
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();

  const importXlsxBtn = document.getElementById('importXlsxBtn');
  const xlsxFileInput = document.getElementById('xlsxFileInput');
  const loadFromProjectBtn = document.getElementById('loadFromProjectBtn');
  const summarySection = document.getElementById('summarySection');
  const tensionHost = document.getElementById('pull-tension-chart');
  const includeQr = document.getElementById('includeQRToggle');
  const pullVisualSection = document.getElementById('pullVisualSection');
  const pullIsoCanvas = document.getElementById('pull-iso-canvas');
  const pullIsoSummary = document.getElementById('pull-iso-summary');
  const pullIsoStatus = document.getElementById('pull-iso-status');
  const pullIsoInspector = document.getElementById('pull-iso-inspector');
  const pullTableSection = document.getElementById('pullTableSection');
  const pullTableBody = document.querySelector('#pullTable tbody');
  const pullCardDetail = document.getElementById('pullCardDetail');
  const pullCardTitle = document.getElementById('pullCardTitle');
  const pullCardContent = document.getElementById('pullCardContent');
  const backToTableBtn = document.getElementById('backToTableBtn');
  const exportPullTableBtn = document.getElementById('exportPullTableBtn');
  const exportPullCardsBtn = document.getElementById('exportPullCardsBtn');
  const savePullPlanBtn = document.getElementById('savePullPlanBtn');
  const pullPlanSaveStatus = document.getElementById('pullPlanSaveStatus');
  const pullHandoff = document.getElementById('pull-deliverable-handoff');

  let currentPulls = null;
  let selectedPullNumber = null;
  let currentRouteResults = [];
  let currentCableList = [];
  let currentRouteSource = 'Pull Cards';
  let currentLeftOut = [];
  let charts = [];

  // ---- Import from XLSX ----

  importXlsxBtn.addEventListener('click', () => xlsxFileInput.click());

  xlsxFileInput.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    if (!globalThis.XLSX) {
      showAlertModal('XLSX library not loaded. Please refresh and try again.');
      return;
    }
    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const wb = XLSX.read(evt.target.result, { type: 'binary' });
        const routeResults = parseRouteXLSX(wb);
        if (!routeResults.length) {
          showAlertModal('No route data found in the file. Make sure you are importing route_data.xlsx or route_data.csv from the Optimal Route page.');
          return;
        }
        const cableList = getCables();
        currentLeftOut = [];
        generatePullCards(routeResults, cableList, null, file.name);
      } catch (err) {
        showAlertModal(`Failed to parse file: ${err.message}`);
      }
    };
    reader.readAsBinaryString(file);
    xlsxFileInput.value = '';
  });

  // ---- Load from project route results ----

  loadFromProjectBtn.addEventListener('click', () => {
    const candidate = bestRouteResultCandidate();
    if (candidate) {
      loadCandidate(candidate);
      return;
    }
    showAlertModal('No route results found in the current session. Please run cable routing on the Optimal Route page first, or import a route_data.xlsx file.');
  });

  function loadCandidate(candidate) {
    currentLeftOut = candidate.leftOut || [];
    generatePullCards(candidate.routeResults, getCables(), null, candidate.label);
    renderPullDeliverableHandoff(candidate);
  }

  // ---- Parse route XLSX into result-like objects ----

  function parseRouteXLSX(wb) {
    const segSheet = wb.Sheets['Segments'] || wb.Sheets[wb.SheetNames?.[0]];
    if (!segSheet) return [];

    const rows = XLSX.utils.sheet_to_json(segSheet, { defval: '' });
    if (!rows.length) return [];

    const routeSummarySheet = wb.Sheets['Summary'];
    const routeSummaryRows = routeSummarySheet ? XLSX.utils.sheet_to_json(routeSummarySheet, { defval: '' }) : [];
    return parsePullRouteRows(rows, routeSummaryRows);
  }

  // ---- Generate pull cards from results ----

  function readSavedPullArtifact() {
    const saved = getItem(PULL_PLAN_KEY, null);
    return saved && [1, 2].includes(saved.schemaVersion) && saved.pulls && typeof saved.pulls === 'object'
      ? saved
      : null;
  }

  function savedAssumptionsByPull() {
    const saved = readSavedPullArtifact();
    if (!saved) return {};
    return Object.fromEntries(Object.entries(saved.pulls).map(([id, pull]) => [
      id,
      pull?.assumptions || {},
    ]));
  }

  function generatePullCards(routeResults, cableList, assumptionOverrides = null, source = currentRouteSource) {
    currentRouteResults = Array.isArray(routeResults) ? routeResults : [];
    currentCableList = Array.isArray(cableList) ? cableList : [];
    currentRouteSource = source || 'Pull Cards';
    const assumptionsByPull = assumptionOverrides || savedAssumptionsByPull();
    const { pulls } = buildPullTable(currentRouteResults, currentCableList, {
      baseURL: fieldViewBaseURL(),
      assumptionsByPull,
      conduits: getConduits(),
      ductbanks: getDuctbanks(),
    });
    currentPulls = pulls;
    selectedPullNumber = pulls.some(pull => pull.pull_number === selectedPullNumber) ? selectedPullNumber : pullToShowFirst(pulls);

    summarySection.hidden = false;
    renderPullAnswer({ answerHost: document.getElementById('pull-answer'), barsHost: document.getElementById('pull-bars'), pulls, leftOut: currentLeftOut, onAction: onAnswerAction });
    pullTableBody.innerHTML = pullRowsHtml(pulls, selectedPullNumber);

    pullTableSection.hidden = false;
    pullCardDetail.hidden = true;
    renderSelectedPullVisual();
    renderPullDeliverableHandoff();
    renderPullPlanSaveStatus();

    // Wire up view buttons
    pullTableBody.querySelectorAll('tr[data-pull]').forEach(row => {
      row.addEventListener('click', (event) => {
        if (event.target.closest('button')) return;
        selectPull(parseInt(row.dataset.pull, 10));
      });
      row.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        selectPull(parseInt(row.dataset.pull, 10));
      });
    });

    pullTableBody.querySelectorAll('.view-pull-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const num = parseInt(btn.dataset.pull, 10);
        selectPull(num);
        showPullCard(num);
      });
    });
  }

  /** The next steps the answer offers. None of them saves anything. */
  function onAnswerAction(action) {
    if (action === 'limits') {
      const open = currentPulls.find(pull => pull.max_tension_lbs !== null && (!pull.allowable_tension_lbs || !pull.allowable_sidewall_pressure));
      if (!open) return;
      showPullCard(open.pull_number);
      pullCardContent.querySelector(`[name="${open.allowable_tension_lbs ? 'allowableSidewallPressureLbfFt' : 'allowableTensionLbf'}"]`)?.focus();
    } else if (action === 'routing-limits') {
      generatePullCards(currentRouteResults, currentCableList, assumptionsWithRoutingLimits(currentPulls), currentRouteSource);
    } else if (action === 'weights') {
      const kept = Object.fromEntries(currentPulls.map(pull => [pull.pull_plan_id, pull.assumptions]));
      const before = currentPulls.filter(pull => pull.max_tension_lbs === null).length;
      generatePullCards(currentRouteResults, withEstimatedWeights(currentCableList), kept, currentRouteSource);
      if (currentPulls.filter(pull => pull.max_tension_lbs === null).length === before) showAlertModal('No weight could be estimated', 'The published weights are for 600 V cables with a conductor count and size. Enter the weight with the cable, or type the pull by hand.');
    }
  }

  function dropCharts() {
    charts.forEach(chart => chart.destroy?.());
    charts = [];
  }

  function saveCurrentPullPlan() {
    if (!currentPulls?.length) {
      showAlertModal('No pull data to save. Generate pull cards first.');
      return null;
    }
    const artifact = createPullPlanArtifact(currentPulls, { source: currentRouteSource });
    setItem(PULL_PLAN_KEY, artifact);
    upsertDeliverableArtifact(normalizeDeliverableArtifact({
      id: 'pull-plan-current',
      type: 'pull-plan',
      title: 'Current Cable Pull Plan',
      revision: 'current',
      status: 'draft',
      generatedAt: artifact.generatedAt,
      sourceFingerprint: getProjectInputFingerprint(),
      sourcePage: 'pullcards.html',
      includedSections: ['pullPlans'],
      summary: {
        pulls: Object.keys(artifact.pulls || {}).length,
        warnings: currentPulls.reduce((count, pull) => count + (pull.coverage_warnings?.length || 0), 0),
        failedLimits: currentPulls.filter(pull => pull.tension_status === 'fail' || pull.sidewall_status === 'fail').length,
      },
    }));
    renderPullPlanSaveStatus(artifact);
    return artifact;
  }

  function renderPullPlanSaveStatus(artifact = readSavedPullArtifact()) {
    if (!pullPlanSaveStatus) return;
    if (!artifact) {
      pullPlanSaveStatus.textContent = 'No project pull plan has been saved.';
      return;
    }
    const count = Object.keys(artifact.pulls || {}).length;
    const timestamp = new Date(artifact.generatedAt);
    const savedWhen = Number.isNaN(timestamp.getTime())
      ? 'time unavailable'
      : timestamp.toLocaleString();
    pullPlanSaveStatus.textContent = `Saved ${count} pull plan${count === 1 ? '' : 's'} to this project (${savedWhen}).`;
  }

  savePullPlanBtn?.addEventListener('click', () => {
    const artifact = saveCurrentPullPlan();
    if (artifact) {
      showAlertModal('Pull plan saved to the current project.');
    }
  });

  function addRouteCandidate(candidates, seen, key, label, payload, projectData) {
    const saved = normalizeRouteResults(payload);
    const routeResults = filterRouteResultsForProject(saved, projectData);
    if (!routeResults.length || seen.has(key)) return;
    seen.add(key);
    const updatedAt = payload?.updatedAt || payload?.generatedAt || payload?.createdAt || payload?.timestamp || '';
    candidates.push({
      key,
      label,
      routeResults,
      leftOut: saved.map(routeResultTag).filter(tag => tag && !routeResults.some(result => routeResultTag(result) === tag)),
      updatedAt,
      source: payload?.source || label,
    });
  }

  function readSessionRouteCandidates(candidates, seen, projectData) {
    try {
      for (const key of Object.keys(sessionStorage)) {
        const normalized = key.toLowerCase();
        if (!normalized.includes('routecache') && !normalized.includes('routeresult')) continue;
        let payload = null;
        try {
          payload = JSON.parse(sessionStorage.getItem(key));
        } catch {
          payload = null;
        }
        addRouteCandidate(candidates, seen, `session:${key}`, 'Current session route cache', payload, projectData);
      }
    } catch {
      // Session storage can be unavailable in hardened browser contexts.
    }
  }

  function readRouteResultCandidates() {
    const candidates = [];
    const seen = new Set();
    const projectData = {
      cables: getCables(),
      trays: getTrays(),
      conduits: getConduits(),
      ductbanks: getDuctbanks(),
    };
    addRouteCandidate(candidates, seen, 'latestRouteResults', 'Latest project route results', getLatestRouteResults(), projectData);

    for (const key of keys()) {
      const lower = String(key).toLowerCase();
      if (key === 'latestRouteResults') continue;
      if (!lower.includes('routecache') && !lower.includes('routeresult') && !lower.startsWith('route-')) continue;
      addRouteCandidate(candidates, seen, `project:${key}`, `Project route cache (${key})`, getItem(key, null), projectData);
    }

    readSessionRouteCandidates(candidates, seen, projectData);
    return candidates;
  }

  function routeCandidateTime(candidate) {
    const time = Date.parse(candidate?.updatedAt || '');
    return Number.isFinite(time) ? time : 0;
  }

  function bestRouteResultCandidate() {
    const candidates = readRouteResultCandidates();
    if (candidates.length) {
      return candidates.sort((a, b) => {
        const timeDelta = routeCandidateTime(b) - routeCandidateTime(a);
        if (timeDelta) return timeDelta;
        return b.routeResults.length - a.routeResults.length;
      })[0];
    }

    const derived = currentDeliverableDiagnostics([]).routeResults;
    if (!derived.length) return null;
    return {
      key: 'derived-cable-route-segments',
      label: 'Cable schedule route segments',
      routeResults: derived,
      updatedAt: '',
      source: 'cableSchedule',
    };
  }

  function currentDeliverableDiagnostics(routeResults = []) {
    return buildDeliverableReadinessDiagnostics({
      cables: getCables(),
      trays: getTrays(),
      conduits: getConduits(),
      ductbanks: getDuctbanks(),
      studies: getStudies(),
      routeResults,
      reportSnapshots: getReportSnapshots(),
      lifecyclePackages: getLifecyclePackages(),
    });
  }

  function renderPullDeliverableHandoff(candidate = bestRouteResultCandidate()) {
    if (!pullHandoff) return;
    const routeResults = candidate?.routeResults || [];
    const diagnostics = currentDeliverableDiagnostics(routeResults);
    const missing = diagnostics.missingRouteResultTags.length;
    const ready = routeResults.length > 0;
    pullHandoff.classList.toggle('is-warning', !ready || missing > 0);
    pullHandoff.classList.toggle('is-ready', ready && missing === 0);

    if (!ready) {
      pullHandoff.innerHTML = `
        <div>
          <strong>There are no routes yet.</strong>
          <p>Route the cables in Optimal Route or import its route file. To check a single pull, press “One typed pull” above.</p>
        </div>
        <div class="workflow-next-action__actions">
          <a class="btn primary-btn" href="optimalRoute.html">Open Optimal Route</a>
          <a class="btn secondary-btn" href="cableschedule.html">Cable Schedule</a>
        </div>`;
      return;
    }

    pullHandoff.innerHTML = `
      <div>
        <strong>Routes: ${routeResults.length} routed ${routeResults.length === 1 ? 'cable' : 'cables'}.</strong>
        <p>${esc(candidate?.label || 'Project route results')}. ${missing ? `${missing} ${missing === 1 ? 'cable of the Cable Schedule has' : 'cables of the Cable Schedule have'} no route yet, so ${missing === 1 ? 'it gets' : 'they get'} no pull card.` : 'Every cable that is ready to route has one.'}</p>
      </div>
      <div class="workflow-next-action__actions">
        ${missing ? '<a class="btn primary-btn" href="optimalRoute.html">Open Optimal Route</a>' : ''}
        <a class="btn secondary-btn" href="spoolsheets.html">Spool Sheets</a>
        <a class="btn secondary-btn" href="projectreport.html">Project Report</a>
      </div>`;
  }

  function selectPull(pullNumber) {
    if (!currentPulls) return;
    const number = Number(pullNumber);
    if (!currentPulls.some(pull => pull.pull_number === number)) return;
    selectedPullNumber = number;
    updatePullTableSelection();
    renderSelectedPullVisual();
  }

  function updatePullTableSelection() {
    pullTableBody.querySelectorAll('tr[data-pull]').forEach(row => {
      const selected = Number(row.dataset.pull) === selectedPullNumber;
      row.classList.toggle('pull-table-selected', selected);
      row.setAttribute('aria-selected', selected ? 'true' : 'false');
    });
  }

  function renderSelectedPullVisual() {
    if (!currentPulls || !currentPulls.length || selectedPullNumber === null) {
      pullVisualSection.hidden = true;
      return;
    }
    const pull = currentPulls.find(p => p.pull_number === selectedPullNumber);
    if (!pull) {
      pullVisualSection.hidden = true;
      return;
    }

    const model = buildPullRouteVisualModel(pull);
    pullVisualSection.hidden = false;
    pullIsoSummary.textContent = `Pull #${pull.pull_number}: ${pull.cable_count} cable${pull.cable_count === 1 ? '' : 's'}, ${pull.total_length_ft} ft, highest tension ${formatEngineeringValue(pull.max_tension_lbs)} lbf, ${pull.direction_label}`;
    pullIsoStatus.innerHTML = `
      <span class="status-badge ${model.hasCoordinates ? 'status-ok' : 'status-warning'}">${model.hasCoordinates ? 'Exact coordinates' : 'Coordinate data missing'}</span>
      ${pullVerdictHtml(pull)}`;
    dropCharts();
    charts.push(showTension(tensionHost, pull));
    pullIsoCanvas.innerHTML = renderPullVisualCanvas(model, 'pull-iso-svg-title', 'pull-iso-svg-desc');
    pullIsoInspector.innerHTML = renderPullInspector(model, pull);
  }

  function renderPullVisualCanvas(model, titleId, descId) {
    if (!model.segments.length) {
      return `<div class="iso-empty-state">
        <strong>Coordinate data missing</strong>
        <span>Re-export route_data.xlsx from Optimal Route, then import it here for an exact 3D path.</span>
      </div>`;
    }
    return renderIsometricSvg(model, {
      titleId,
      descId,
      title: model.title,
      desc: model.description
    });
  }

  function renderPullInspector(model, pull) {
    const summary = model.summary || {};
    const warnings = [...new Set([
      ...(model.warnings || []),
      ...(pull.coverage_warnings || []),
    ])].map(warning => `<li>${esc(warning)}</li>`).join('');
    return `
      <div class="iso-facts">
        <span><strong>${summary.exactSegments || 0}/${summary.segmentCount || 0}</strong> coordinate segments</span>
        <span><strong>${measureHtml(pull.max_sidewall_pressure ?? NaN, 'lbf/ft', { digits: 0 })}</strong> highest sidewall pressure</span>
      </div>
      ${warnings ? `<ul class="iso-warning-list">${warnings}</ul>` : ''}`;
  }

  // ---- Show individual pull card ----

  function showPullCard(pullNumber) {
    if (!currentPulls) return;
    const pull = currentPulls.find(p => p.pull_number === pullNumber);
    if (!pull) return;
    selectPull(pullNumber);

    pullCardTitle.textContent = `Pull Card #${pull.pull_number}`;
    const visualModel = buildPullRouteVisualModel(pull);
    const visualHtml = renderPullVisualCanvas(
      visualModel,
      `pull-card-iso-title-${pull.pull_number}`,
      `pull-card-iso-desc-${pull.pull_number}`
    );

    const cableRows = pull.cables.map(c => {
      const fieldViewUrl = c.field_view_url || cableQRPayload(c.tag, fieldViewBaseURL());
      return `<tr>
      <td>${esc(c.tag)}</td>
      <td>${esc(c.cable_type)}</td>
      <td>${c.conductors}</td>
      <td>${esc(c.conductor_size)}</td>
      <td>${formatEngineeringValue(c.diameter)}</td>
      <td>${formatEngineeringValue(c.weight)}${c.weight_source === 'estimate' ? ' (estimated)' : ''}</td>
      <td>${esc(c.allowed_cable_group || '—')}</td>
      <td><a href="${escAttr(fieldViewUrl)}" data-field-view="${escAttr(c.tag)}">Open</a></td>
    </tr>`;
    }).join('');

    const routeRows = pull.route_steps.map(s => `<tr>
      <td>${s.step}</td>
      <td>${esc(s.type)}</td>
      <td>${esc(s.id || '—')}</td>
      <td>${s.length}</td>
      <td>${esc(formatPoint(s.start))}</td>
      <td>${esc(formatPoint(s.end))}</td>
    </tr>`).join('');
    const coverageWarnings = (pull.coverage_warnings || [])
      .map(warning => `<li>${esc(warning)}</li>`)
      .join('');
    const assumptions = pull.assumptions || {};
    const forward = pull.direction_comparison?.forward;
    const reverse = pull.direction_comparison?.reverse;
    const jamRatio = pull.jam_check?.ratio === null || pull.jam_check?.ratio === undefined
      ? 'Not calculated'
      : pull.jam_check.ratio;
    const accessRecords = (pull.constructability_evidence || []).flatMap(evidence => (
      (evidence.pullPoints?.records || []).map(record => ({ ...record, cable: evidence.cable, signature: evidence.signature }))
    ));
    const accessRows = accessRecords.map(record => `<tr>
      <td>${esc(record.cable)}</td>
      <td>${esc(record.label)}</td>
      <td data-base-unit="ft">${formatEngineeringValue(record.distanceFt)} ft</td>
      <td data-base-unit="ft">${esc(formatPoint(record.point))}</td>
      <td>${esc(record.status)}</td>
      <td>${esc(record.source || 'Source missing')}</td>
      <td>${esc(record.notes || '')}</td>
      <td>${esc(record.signature || '')}</td>
    </tr>`).join('');

    pullCardContent.innerHTML = `
      <div class="pull-card-visual iso-detail-panel">
        <div>
          <h3>3D Route</h3>
          <p class="field-hint">${visualModel.hasCoordinates ? 'Exact start/end coordinates from route data.' : 'Route steps are present, but exact segment coordinates are missing.'}</p>
        </div>
        <div data-units-text="ft lbf">${visualHtml}</div>
        <aside class="iso-inspector" data-units-text="lbf/ft lbf">${renderPullInspector(visualModel, pull)}</aside>
      </div>
      <div class="pull-card-tension"></div>
      <section class="pull-engineering-panel" aria-labelledby="pull-engineering-title-${pull.pull_number}">
        <div class="pull-engineering-header">
          <div>
            <h3 id="pull-engineering-title-${pull.pull_number}">Limits and assumptions</h3>
            <p class="field-hint">For this pull only. The limits come from the cable maker. The tension limit is compared with the tension of all the cables together, and the sidewall pressure limit is that of one cable. Don’t use a higher limit that a maker prints for two or more cables. Applying them saves the pull plan in the project.</p>
          </div>
          ${pullVerdictHtml(pull)}
        </div>
        <form class="pull-assumption-form" data-pull-plan-id="${escAttr(pull.pull_plan_id)}">
          <label>Friction coefficient
            <input name="coeffFriction" type="number" min="0.01" max="2" step="any" required value="${engineeringInputValue(assumptions.coeffFriction)}">
          </label>
          <label>Allowable tension (lbf)
            <input name="allowableTensionLbf" type="number" data-base-unit="lbf" min="0" step="any" value="${engineeringInputValue(assumptions.allowableTensionLbf ?? pull.allowable_tension_lbs)}">
          </label>
          <label>Allowable sidewall pressure (lbf/ft)
            <input name="allowableSidewallPressureLbfFt" type="number" data-base-unit="lbf/ft" min="0" step="any" value="${engineeringInputValue(assumptions.allowableSidewallPressureLbfFt ?? pull.allowable_sidewall_pressure)}">
          </label>
          <label>Bend radius (ft)
            <input name="bendRadiusFt" type="number" data-base-unit="ft" min="0.01" step="any" required value="${engineeringInputValue(assumptions.bendRadiusFt)}">
          </label>
          <label>Angle of each bend (degrees)
            <input name="bendAngleDeg" type="number" min="1" max="360" step="any" required value="${engineeringInputValue(assumptions.bendAngleDeg)}">
          </label>
          <label>Conduit inside diameter (in)
            <input name="conduitInnerDiameterIn" type="number" data-base-unit="in" min="0" step="any" value="${engineeringInputValue(assumptions.conduitInnerDiameterIn)}">
          </label>
          <label>Incoming tension (lbf)
            <input name="incomingTensionLbf" type="number" data-base-unit="lbf" min="0" step="any" required value="${engineeringInputValue(assumptions.incomingTensionLbf)}">
          </label>
          <label>Pull direction
            <select name="pullDirection">
              <option value="auto"${assumptions.pullDirection === 'auto' ? ' selected' : ''}>From the better end</option>
              <option value="forward"${assumptions.pullDirection === 'forward' ? ' selected' : ''}>From the start of the route</option>
              <option value="reverse"${assumptions.pullDirection === 'reverse' ? ' selected' : ''}>From the end of the route</option>
            </select>
          </label>
          <button type="submit" class="btn primary-btn">Apply &amp; Save Pull Plan</button>
        </form>
        <div class="pull-engineering-results">
          <table class="result-table" aria-label="Pull direction comparison">
            <thead><tr><th scope="col">Direction</th><th scope="col" data-base-unit="lbf">Highest tension (lbf)</th><th scope="col" data-base-unit="lbf/ft">Highest sidewall pressure (lbf/ft)</th></tr></thead>
            <tbody>
              <tr><th scope="row">Forward</th><td>${formatEngineeringValue(forward?.max_tension_lbs)}</td><td>${formatEngineeringValue(forward?.max_sidewall_pressure)}</td></tr>
              <tr><th scope="row">Reverse</th><td>${formatEngineeringValue(reverse?.max_tension_lbs)}</td><td>${formatEngineeringValue(reverse?.max_sidewall_pressure)}</td></tr>
            </tbody>
          </table>
          <div class="pull-jam-result">
            <strong>Jam check</strong>
            <span>Ratio: ${esc(jamRatio)}</span>
            <p>${esc(pull.jam_check?.message || 'No jam screening result.')}</p>
          </div>
        </div>
        ${coverageWarnings ? `<div class="pull-coverage-warning" role="status"><strong>Inputs requiring review</strong><ul>${coverageWarnings}</ul></div>` : '<p class="pull-coverage-complete">Engineering input coverage is complete.</p>'}
      </section>
      ${accessRows ? `<section class="pull-engineering-panel" aria-label="Pull-point access evidence"><div class="pull-engineering-header"><div><h3>Pull-Point Access Evidence</h3><p class="field-hint">Read-only evidence carried from the calculated Optimal Route pull plan.</p></div></div><div class="table-scroll"><table class="result-table"><thead><tr><th>Cable</th><th>Point</th><th>Station</th><th>Coordinates</th><th>Status</th><th>Source</th><th>Note</th><th>Signature</th></tr></thead><tbody>${accessRows}</tbody></table></div></section>` : ''}
      <div class="pull-card-grid">
        <div class="pull-card-info">
          <table class="result-table" aria-label="Pull card summary" data-units-text="lbf/ft lb/ft lbf ft in">
            <tbody>
              <tr><th scope="row">Pull Number</th><td>${pull.pull_number}</td></tr>
              <tr><th scope="row">Cable Type</th><td>${esc(pull.cable_type)}</td></tr>
              <tr><th scope="row">Cable Count</th><td>${pull.cable_count}</td></tr>
              <tr><th scope="row">From</th><td>${pullEndsHtml(pull).from}</td></tr>
              <tr><th scope="row">To</th><td>${pullEndsHtml(pull).to}</td></tr>
              <tr><th scope="row">Pull Direction</th><td>${esc(pull.direction_label)}</td></tr>
              <tr><th scope="row">Total Length</th><td>${pull.total_length_ft} ft</td></tr>
              <tr><th scope="row">Combined Weight</th><td>${formatEngineeringValue(pull.total_weight_lb_ft)} lb/ft</td></tr>
              <tr><th scope="row">Weight Correction</th><td>${esc(pull.weight_correction?.note || '')}</td></tr>
              <tr><th scope="row">Sidewall Pressure Basis</th><td>${esc(pull.sidewall_share?.note || '')}</td></tr>
              <tr><th scope="row">Max Cable OD</th><td>${formatEngineeringValue(pull.max_diameter_in)} in</td></tr>
              <tr><th scope="row">Total Cross-Section</th><td>${formatEngineeringValue(pull.total_cross_section_area_sqin)} sq in</td></tr>
              <tr><th scope="row">Segment Count</th><td>${pull.segment_count}</td></tr>
              <tr><th scope="row">Tension at the puller</th><td>${formatEngineeringValue(pull.estimated_tension_lbs)} lbf</td></tr>
              <tr><th scope="row">Highest tension</th><td>${againstLimit(pull.max_tension_lbs, pull.allowable_tension_lbs, 'lbf')}</td></tr>
              <tr><th scope="row">Highest sidewall pressure</th><td>${againstLimit(pull.max_sidewall_pressure, pull.allowable_sidewall_pressure, 'lbf/ft')}</td></tr>
            </tbody>
          </table>
        </div>

        <div class="pull-card-cables">
          <h3>Cables in This Pull</h3>
          <table class="result-table" aria-label="Cables in pull">
            <thead>
              <tr>
                <th scope="col">Tag</th>
                <th scope="col">Type</th>
                <th scope="col">Conductors</th>
                <th scope="col">Size</th>
                <th scope="col" data-base-unit="in">OD (in)</th>
                <th scope="col" data-base-unit="lb/ft">Weight (lb/ft)</th>
                <th scope="col">Group</th>
                <th scope="col">Field View</th>
              </tr>
            </thead>
            <tbody>${cableRows}</tbody>
          </table>
        </div>

        <div class="pull-card-route">
          <h3>Route Detail</h3>
          <table class="result-table" aria-label="Pull route segments">
            <thead>
              <tr>
                <th scope="col">Step</th>
                <th scope="col">Type</th>
                <th scope="col">Raceway ID</th>
                <th scope="col" data-base-unit="ft">Length (ft)</th>
                <th scope="col" data-base-unit="ft">Start XYZ (ft)</th>
                <th scope="col" data-base-unit="ft">End XYZ (ft)</th>
              </tr>
            </thead>
            <tbody>${routeRows}</tbody>
          </table>
        </div>
      </div>`;

    pullCardContent.querySelector('.pull-assumption-form')?.addEventListener('submit', event => {
      event.preventDefault();
      // Through the fields, not FormData: their values are in the calculation's units whatever is on the screen.
      const fields = event.currentTarget.elements;
      const formData = { get: name => fields.namedItem(name)?.value ?? '' };
      const pullId = event.currentTarget.dataset.pullPlanId;
      const assumptionMap = Object.fromEntries((currentPulls || []).map(item => [
        item.pull_plan_id,
        { ...item.assumptions },
      ]));
      assumptionMap[pullId] = {
        coeffFriction: formData.get('coeffFriction'),
        allowableTensionLbf: formData.get('allowableTensionLbf'),
        allowableSidewallPressureLbfFt: formData.get('allowableSidewallPressureLbfFt'),
        bendRadiusFt: formData.get('bendRadiusFt'),
        bendAngleDeg: formData.get('bendAngleDeg'),
        conduitInnerDiameterIn: formData.get('conduitInnerDiameterIn'),
        incomingTensionLbf: formData.get('incomingTensionLbf'),
        pullDirection: formData.get('pullDirection'),
      };
      generatePullCards(currentRouteResults, currentCableList, assumptionMap, currentRouteSource);
      saveCurrentPullPlan();
      const updated = currentPulls.find(item => item.pull_plan_id === pullId);
      if (updated) showPullCard(updated.pull_number);
    });

    pullTableSection.hidden = true;
    pullVisualSection.hidden = true;
    pullCardDetail.hidden = false;
    dropCharts();
    charts.push(showTension(pullCardContent.querySelector('.pull-card-tension'), pull));
    if (includeQr.checked) addQrCodes(pull);
  }

  /** The codes open the field view of each cable. They are made on this device. */
  async function addQrCodes(pull) {
    const cards = [{ cables: pull.cables.map(cable => ({ ...cable })) }];
    await enrichPullCardsWithQR(cards, { baseURL: fieldViewBaseURL() });
    const links = [...pullCardContent.querySelectorAll('[data-field-view]')];
    const made = cards[0].cables.filter(cable => cable.qr_data_url);
    made.forEach(cable => links.filter(link => link.dataset.fieldView === cable.tag && !link.querySelector('img')).forEach(link => {
      link.innerHTML = `<img class="pull-qr" src="${escAttr(cable.qr_data_url)}" width="96" height="96" alt="QR code for the field view of ${escAttr(cable.tag)}">`;
    }));
    if (!made.length) showAlertModal('No QR codes', 'The QR codes could not be made. Reload the page and try again.');
  }

  const againstLimit = (value, limit, unit) => `${formatEngineeringValue(value)} ${unit}, ${limit ? `limit ${formatEngineeringValue(limit)} ${unit}` : 'no limit entered'}`;

  backToTableBtn.addEventListener('click', () => {
    pullCardDetail.hidden = true;
    pullTableSection.hidden = false;
    renderSelectedPullVisual();
  });

  // ---- XLSX Export ----

  exportPullTableBtn.addEventListener('click', () => {
    if (!currentPulls || !currentPulls.length) {
      showAlertModal('No pull data to export. Generate pull cards first.');
      return;
    }
    if (!globalThis.XLSX) {
      showAlertModal('XLSX library not loaded.');
      return;
    }

    const tableRows = currentPulls.map(p => ({
      'Pull #': p.pull_number,
      'Cable Type': p.cable_type,
      'Cable Count': p.cable_count,
      'Cable Tags': p.cable_tags.join(', '),
      'From': p.from,
      'To': p.to,
      'Total Length (ft)': p.total_length_ft,
      'Weight (lbs/ft)': p.total_weight_lb_ft,
      'Max OD (in)': p.max_diameter_in,
      'Cross Section (sq in)': p.total_cross_section_area_sqin,
      'Segments': p.segment_count,
      'Pull Direction': p.direction_label,
      'Forward Max Tension (lbs)': p.direction_comparison?.forward?.max_tension_lbs ?? '',
      'Reverse Max Tension (lbs)': p.direction_comparison?.reverse?.max_tension_lbs ?? '',
      'Est. Tension (lbs)': p.estimated_tension_lbs,
      'Max Tension (lbs)': p.max_tension_lbs,
      'Allowable Tension (lbs)': p.allowable_tension_lbs ?? '',
      'Tension Status': p.tension_status,
      'Max Sidewall (lbs/ft)': p.max_sidewall_pressure,
      'Allowable Sidewall (lbs/ft)': p.allowable_sidewall_pressure ?? '',
      'Sidewall Status': p.sidewall_status,
      'Jam Status': p.jam_check?.status || '',
      'Jam Ratio': p.jam_check?.ratio ?? '',
      'Input Warnings': (p.coverage_warnings || []).join('; '),
    }));

    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(tableRows);
    XLSX.utils.book_append_sheet(wb, ws, 'Pull Table');
    XLSX.writeFile(wb, 'pull_table.xlsx');
  });

  exportPullCardsBtn.addEventListener('click', () => {
    if (!currentPulls || !currentPulls.length) {
      showAlertModal('No pull data to export. Generate pull cards first.');
      return;
    }
    if (!globalThis.XLSX) {
      showAlertModal('XLSX library not loaded.');
      return;
    }

    const wb = XLSX.utils.book_new();

    // Summary sheet
    const summaryRows = currentPulls.map(p => ({
      'Pull #': p.pull_number,
      'Cable Type': p.cable_type,
      'Cable Count': p.cable_count,
      'Cable Tags': p.cable_tags.join(', '),
      'From': p.from,
      'To': p.to,
      'Total Length (ft)': p.total_length_ft,
      'Weight (lbs/ft)': p.total_weight_lb_ft,
      'Est. Tension (lbs)': p.estimated_tension_lbs,
      'Pull Direction': p.direction_label,
      'Engineering Status': engineeringStatusLabel(p),
      'Input Warnings': (p.coverage_warnings || []).join('; '),
    }));
    const wsSummary = XLSX.utils.json_to_sheet(summaryRows);
    XLSX.utils.book_append_sheet(wb, wsSummary, 'Pull Summary');

    // Cable detail sheet
    const cableRows = [];
    for (const p of currentPulls) {
      for (const c of p.cables) {
        cableRows.push({
          'Pull #': p.pull_number,
          'Cable Tag': c.tag,
          'Cable Type': c.cable_type,
          'Conductors': c.conductors,
          'Conductor Size': c.conductor_size,
          'OD (in)': c.diameter,
          'Weight (lbs/ft)': c.weight || '',
          'Cable Group': c.allowed_cable_group || '',
          'Field View URL': c.field_view_url || cableQRPayload(c.tag, fieldViewBaseURL()),
        });
      }
    }
    const wsCables = XLSX.utils.json_to_sheet(cableRows);
    XLSX.utils.book_append_sheet(wb, wsCables, 'Cable Detail');

    // Route detail sheet
    const routeRows = [];
    for (const p of currentPulls) {
      for (const s of p.route_steps) {
        routeRows.push({
          'Pull #': p.pull_number,
          'Step': s.step,
          'Type': s.type,
          'Raceway ID': s.id || '',
          'Length (ft)': s.length,
          'Start XYZ (ft)': formatPoint(s.start),
          'End XYZ (ft)': formatPoint(s.end),
        });
      }
    }
    const wsRoute = XLSX.utils.json_to_sheet(routeRows);
    XLSX.utils.book_append_sheet(wb, wsRoute, 'Route Detail');

    const engineeringRows = currentPulls.map(p => ({
      'Pull #': p.pull_number,
      'Pull Plan ID': p.pull_plan_id,
      'Friction Coefficient': p.assumptions.coeffFriction,
      'Allowable Tension (lbf)': p.allowable_tension_lbs ?? '',
      'Allowable Sidewall Pressure (lbf/ft)': p.allowable_sidewall_pressure ?? '',
      'Default Bend Radius (ft)': p.assumptions.bendRadiusFt,
      'Default Bend Angle (deg)': p.assumptions.bendAngleDeg,
      'Conduit Inside Diameter (in)': p.assumptions.conduitInnerDiameterIn ?? '',
      'Incoming Tension (lbf)': p.assumptions.incomingTensionLbf,
      'Direction Mode': p.assumptions.pullDirection,
      'Selected Direction': p.pull_direction,
      'Forward Max Tension (lbf)': p.direction_comparison?.forward?.max_tension_lbs ?? '',
      'Reverse Max Tension (lbf)': p.direction_comparison?.reverse?.max_tension_lbs ?? '',
      'Maximum Sidewall Pressure (lbf/ft)': p.max_sidewall_pressure ?? '',
      'Tension Status': p.tension_status,
      'Sidewall Status': p.sidewall_status,
      'Jam Status': p.jam_check?.status || '',
      'Jam Ratio': p.jam_check?.ratio ?? '',
      'Weight Correction Factor': p.weight_correction?.factor ?? '',
      'Weight Correction Basis': p.weight_correction?.note || '',
      'Warnings': (p.coverage_warnings || []).join('; '),
      'Sidewall Pressure Share': p.sidewall_share?.share ?? '',
      'Sidewall Pressure Basis': p.sidewall_share?.note || '',
    }));
    const wsEngineering = XLSX.utils.json_to_sheet(engineeringRows);
    XLSX.utils.book_append_sheet(wb, wsEngineering, 'Engineering Inputs');

    const accessEvidenceRows = currentPulls.flatMap(p => (p.constructability_evidence || []).flatMap(evidence => (
      (evidence.pullPoints?.records || []).map(record => ({
        'Pull #': p.pull_number,
        'Cable Tag': evidence.cable,
        'Point': record.label,
        'Type': record.type,
        'Station (ft)': record.distanceFt,
        'Coordinates (ft)': formatPoint(record.point),
        'Status': record.status,
        'Evidence Source': record.source || '',
        'Access Note': record.notes || '',
        'Constructability Signature': evidence.signature || '',
      }))
    )));
    if (accessEvidenceRows.length) {
      const wsAccess = XLSX.utils.json_to_sheet(accessEvidenceRows);
      XLSX.utils.book_append_sheet(wb, wsAccess, 'Access Evidence');
    }

    XLSX.writeFile(wb, 'pull_cards.xlsx');
  });

  function esc(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function escAttr(s) {
    return esc(s)
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fieldViewBaseURL() {
    try {
      const base = new URL('.', window.location.href);
      return base.href.replace(/\/$/, '');
    } catch {
      return 'https://cabletrayroute.com';
    }
  }

  function formatNumber(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return '0';
    return String(Math.round(number * 10) / 10);
  }

  function formatEngineeringValue(value) {
    if (value === null || value === undefined || value === '') return '—';
    const number = Number(value);
    if (!Number.isFinite(number)) return '—';
    return String(Math.round(number * 100) / 100);
  }

  function engineeringInputValue(value) {
    if (value === null || value === undefined || value === '') return '';
    const number = Number(value);
    return Number.isFinite(number) ? escAttr(number) : '';
  }

  function engineeringStatusLabel(pull) {
    if (pull?.tension_status === 'fail' || pull?.sidewall_status === 'fail') return 'Limit exceeded';
    if (!pull?.input_coverage_complete) return 'Input required';
    return 'Engineering inputs complete';
  }

  function formatPoint(point) {
    if (!Array.isArray(point) || point.length < 3) return 'Missing';
    const values = point.map(value => Number(value));
    if (!values.every(Number.isFinite)) return 'Missing';
    return values.map(value => formatNumber(value)).join(', ');
  }

  renderPullPlanSaveStatus();
  // The project's routes open at once. Working them out saves nothing.
  const onOpening = bestRouteResultCandidate();
  if (onOpening) loadCandidate(onOpening); else renderPullDeliverableHandoff(null);
  mountTypedPull({ host: document.getElementById('typed-pull'), startTyped: !onOpening });
});
