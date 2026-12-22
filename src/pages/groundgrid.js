import { showAlertModal } from '../components/modal.js';
import { analyzeGroundGrid, analyzeIrregularGrid } from '../workers/groundGridClient.js';
import { twoLayerEffectiveRho } from '../../analysis/groundGrid.mjs';
import {
  convertGroundGridField,
  GROUND_GRID_LENGTH_FIELDS,
  normalizePreviewGeometry,
} from '../groundgridPreviewGeometry.js';
import {
  buildGroundGridRecommendations,
  getGroundGridSafetyMetrics,
} from '../groundgridSafetyPresentation.js';
import { initStudyBasisPanel } from '../components/studyBasis.js';
import { studyExportMetadata } from '../../analysis/studyExportMetadata.mjs';
import {
  wennerApparentResistivity,
  fitTwoLayerSoil,
  classifyRiskPoint,
  buildPolygonGeometry,
  buildHazardMap,
  buildRectangularGeometry,
  evaluateRiskPoints,
} from '../../analysis/groundSoilModel.mjs';
import {
  captureStudyRunContext,
  on as onDataStoreChange,
  STORAGE_KEYS,
} from '../../dataStore.mjs';
import {
  assessStudyResult,
  buildStudyProvenance,
} from '../../analysis/studyLifecycle.mjs';
import { escapeHtml } from '../htmlSafety.mjs';

document.addEventListener('DOMContentLoaded', () => {
  initStudyBasisPanel('groundGrid', {
    standard: 'IEEE 80-2013 / IEEE 81-2012',
    clause: '§16 — Mesh and step voltage; §12.4 — Two-layer soil equivalent',
    formulas: [
      'Em = ρ Ig Km Ki / Lm — mesh voltage (V)',
      'Es = ρ Ig Ks Ki / Ls — step voltage (V)',
      'Rg = ρ/L + ρ/√(20A) × (1 + 1/(1+h√(20/A))) — grid resistance (Sverak)',
      'ρa(a) = ρ1 × [1 + 4Σ Kⁿ × (1/√(1+(2nh/a)²) − 1/√(4+(2nh/a)²))] — Sunde image method',
    ],
    assumptions: [
      'IEEE 80 rectangular screening applied to equivalent polygon area and perimeter for irregular grids',
      'Two-layer soil fitted by Nelder-Mead optimisation on Sunde image-method apparent resistivity (8 terms)',
      'Hazard map from simplified analytical superposition — not FEM/BEM numerical method',
      'Touch/step voltage limits: IEEE 80 Table 7 (Kh = 1.0)',
    ],
    limitations: [
      'Full numerical accuracy requires SES CDEGS, XGSLab, or equivalent FEM/BEM solver',
      'Polygon grids use the IEEE 80 shape terms nc and nd in n; markedly irregular shapes still need a numerical solver',
      'Two-layer soil: effective resistivity = larger of rho1 and the Wenner apparent resistivity at a = sqrt(grid area)',
      'Transferred voltage from LV neutrals and fences not automated',
    ],
    benchmarkId: 'ieee80-ground-grid',
  });
  const resultsDiv = document.getElementById('results');
  const form = document.getElementById('ground-grid-form');
  const previewTopSvg = document.getElementById('ground-grid-preview-top');
  const previewElevationSvg = document.getElementById('ground-grid-preview-elevation');
  const previewSummary = document.getElementById('grid-preview-summary');
  const stepOverlayHint = document.getElementById('step-overlay-hint');
  const statusBanner = document.getElementById('ground-grid-status');
  const kpiGrid = document.getElementById('ground-grid-kpis');
  const designCoach = document.getElementById('ground-grid-design-coach');

  let hadInitError = false;

  function safeInit(name, fn) {
    try {
      fn();
    } catch (err) {
      hadInitError = true;
      console.error(`[groundgrid] ${name} initialization failed`, err);
    }
  }

  safeInit('initSettings', () => initSettings());
  safeInit('initDarkMode', () => initDarkMode());
  safeInit('initCompactMode', () => initCompactMode());
  safeInit('initHelpModal', () => initHelpModal('help-btn', 'help-modal', 'close-help-btn'));
  safeInit('initNavToggle', () => initNavToggle());

  function getNum(id) { return parseFloat(document.getElementById(id).value); }
  function getInt(id) { return parseInt(document.getElementById(id).value, 10); }

  function ftToM(ft) { return ft * 0.3048; }
  function inToM(in_) { return in_ * 0.0254; }

  function getUnits() {
    const sel = document.getElementById('unit-select');
    return sel ? sel.value : 'imperial';
  }

  function updateUnitLabels(imperial) {
    document.querySelectorAll('.unit-label-ft').forEach(el => { el.hidden = !imperial; });
    document.querySelectorAll('.unit-label-m').forEach(el => { el.hidden = imperial; });
  }

  function renderResult(label, value, unit, safe) {
    const row = document.createElement('div');
    row.className = 'result-row' + (safe === true ? ' result-safe' : safe === false ? ' result-fail' : '');
    row.innerHTML = `<span class="result-label">${label}</span><span class="result-value">${value} ${unit}</span>`;
    return row;
  }

  function renderBadge(label, passed) {
    const b = document.createElement('div');
    b.className = 'result-badge ' + (passed ? 'result-badge--pass' : 'result-badge--fail');
    b.setAttribute('role', 'status');
    b.textContent = passed ? `✓ ${label} — PASS` : `✗ ${label} — FAIL`;
    return b;
  }

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const svgWidth = 520;
  const svgHeight = 360;
  let latestAnalysisResult = null;
  let latestRunContext = null;
  let latestRunProvenance = null;
  let runSequence = 0;

  const rectangularRunInputIds = [
    'unit-select', 'soil-rho', 'grid-lx', 'grid-ly', 'nx', 'ny',
    'burial-depth', 'conductor-diameter', 'has-rods', 'rod-length', 'rod-spacing-x',
    'rod-spacing-y', 'grid-current', 'fault-duration', 'body-weight',
    'surface-rho', 'surface-hs',
  ];
  const irregularRunInputIds = [
    'irr-spacing-x', 'irr-spacing-y', 'irr-depth', 'irr-diameter',
    'irr-rho', 'irr-soil-source', 'irr-current', 'irr-tf', 'irr-bw',
  ];

  function readRunInput(id) {
    const control = document.getElementById(id);
    if (!control) return null;
    if (control.type === 'checkbox') return control.checked;
    return control.value;
  }

  function getGroundRunInputs(mode) {
    const ids = mode === 'irregular' ? irregularRunInputIds : rectangularRunInputIds;
    return {
      mode,
      fields: Object.fromEntries(ids.map(id => [id, readRunInput(id)])),
      polygonVertices: mode === 'irregular'
        ? polygonVertices.map(vertex => ({ x: vertex.x, y: vertex.y }))
        : null,
      soilFit: mode === 'irregular' && soilFitResult
        ? { rho1: soilFitResult.rho1, rho2: soilFitResult.rho2, h: soilFitResult.h }
        : null,
    };
  }

  function captureGroundRunContext(mode) {
    return captureStudyRunContext('groundGrid', {
      inputs: getGroundRunInputs(mode),
      options: {
        analysisMode: mode,
        units: getUnits(),
      },
      inputSources: {
        page: 'groundgrid.html',
        governingStandard: 'IEEE 80-2013 / IEEE 81-2012',
        geometry: mode === 'irregular' ? 'polygon vertices and mesh inputs' : 'rectangular grid inputs',
      },
      assumptions: [
        'IEEE 80 rectangular screening applied to equivalent polygon area and perimeter for irregular grids',
        'Hazard map uses simplified analytical superposition and is not a FEM/BEM solution',
      ],
      limitations: [
        'Full numerical accuracy requires SES CDEGS, XGSLab, or equivalent FEM/BEM solver',
        'Transferred voltage from LV neutrals and fences is not automated',
      ],
    });
  }

  function getGroundLifecycleAssessment() {
    const resultAtExport = latestAnalysisResult;
    const contextAtExport = latestRunContext;
    const provenanceAtExport = latestRunProvenance;
    if (!resultAtExport || !contextAtExport || !provenanceAtExport) return null;
    const mode = contextAtExport.inputsSnapshot?.mode || 'rectangular';
    const currentContext = captureGroundRunContext(mode);
    return assessStudyResult('groundGrid', resultAtExport, provenanceAtExport, currentContext);
  }

  function makeSvg(name, attrs = {}) {
    const node = document.createElementNS(SVG_NS, name);
    Object.entries(attrs).forEach(([key, value]) => node.setAttribute(key, String(value)));
    return node;
  }

  function formatDim(value, unit) {
    return `${value.toFixed(value < 10 ? 2 : 1)} ${unit}`;
  }

  function formatVolts(value) {
    if (!Number.isFinite(value)) return '--';
    return `${value.toFixed(value >= 1000 ? 0 : 1)} V`;
  }

  function formatOhms(value) {
    if (!Number.isFinite(value)) return '--';
    return `${value.toFixed(4)} ohm`;
  }

  function formatRatio(ratio) {
    if (!Number.isFinite(ratio)) return '--';
    return `${(ratio * 100).toFixed(0)}%`;
  }

  function formatMargin(marginPct) {
    if (!Number.isFinite(marginPct)) return 'No analysis';
    return marginPct >= 0
      ? `${marginPct.toFixed(0)}% below limit`
      : `${Math.abs(marginPct).toFixed(0)}% over limit`;
  }

  function getStatusLabel(status) {
    return {
      pending: 'Awaiting Analysis',
      pass: 'Within Limits',
      review: 'Engineering Review',
      fail: 'Action Required',
    }[status] || 'Review';
  }

  function getStatusDetail(status) {
    return {
      pending: 'Run analysis to calculate IEEE 80 safety margins.',
      pass: 'Touch and step voltage are within tolerable limits for the current assumptions.',
      review: 'One or more checks are close to limit or GPR requires transferred-voltage review.',
      fail: 'Touch or step voltage exceeds the IEEE 80 tolerable limit.',
    }[status] || 'Review the entered assumptions and calculated limits.';
  }

  function getKpiClass(status) {
    return `groundgrid-kpi-card groundgrid-kpi-card--${status}`;
  }

  function getPreviewParams() {
    const imperial = getUnits() === 'imperial';
    const unit = imperial ? 'ft' : 'm';
    const gridLxInput = getNum('grid-lx');
    const gridLyInput = getNum('grid-ly');
    const burialDepthInput = getNum('burial-depth');
    const hsRaw = getNum('surface-hs') || 0;
    const hsInput = imperial ? hsRaw / 12 : hsRaw; // convert in→ft so hs is same unit as burialDepth
    const conductorInput = getNum('conductor-diameter');
    const nxInput = getInt('nx');
    const nyInput = getInt('ny');
    const hasRods = document.getElementById('has-rods').checked;
    const rodSpacingXInput = getNum('rod-spacing-x');
    const rodSpacingYInput = getNum('rod-spacing-y');
    const diameterUnit = imperial ? 'in' : 'mm';

    const normalized = normalizePreviewGeometry({
      gridLxInput,
      gridLyInput,
      burialDepthInput,
      hsInput,
      conductorInput,
      nxInput,
      nyInput,
      hasRods,
      rodLengthInput: getNum('rod-length'),
      rodSpacingXInput,
      rodSpacingYInput,
    });

    return { unit, diameterUnit, hasRods, ...normalized, hsDisplay: hsRaw, hsDisplayUnit: imperial ? 'in' : 'm' };
  }

  function hasSurfaceLayerInput() {
    return (getNum('surface-rho') || 0) > 0 && (getNum('surface-hs') || 0) > 0;
  }

  function renderSafetyDashboard(result = null) {
    const metrics = getGroundGridSafetyMetrics(result);
    if (statusBanner) {
      statusBanner.className = `groundgrid-hero-status groundgrid-hero-status--${metrics.designStatus}`;
      statusBanner.innerHTML = `
        <span class="groundgrid-status-dot groundgrid-status-dot--${metrics.designStatus}" aria-hidden="true"></span>
        <div>
          <strong>${escapeHtml(getStatusLabel(metrics.designStatus))}</strong>
          <span>${escapeHtml(getStatusDetail(metrics.designStatus))}</span>
        </div>
      `;
    }

    if (kpiGrid) {
      const lengthDisplay = getUnits() === 'imperial'
        ? formatDim(result?.effectiveLength / 0.3048 || 0, 'ft')
        : formatDim(result?.effectiveLength || 0, 'm');
      kpiGrid.innerHTML = metrics.hasAnalysis ? `
        <article class="${getKpiClass(metrics.touchStatus)}">
          <span>Touch Voltage</span>
          <strong>${escapeHtml(formatVolts(result.Em))}</strong>
          <small>${escapeHtml(formatRatio(metrics.touchRatio))} of ${escapeHtml(formatVolts(result.Etouch))} limit - ${escapeHtml(formatMargin(metrics.touchMarginPct))}</small>
        </article>
        <article class="${getKpiClass(metrics.stepStatus)}">
          <span>Step Voltage</span>
          <strong>${escapeHtml(formatVolts(result.Es))}</strong>
          <small>${escapeHtml(formatRatio(metrics.stepRatio))} of ${escapeHtml(formatVolts(result.Estep))} limit - ${escapeHtml(formatMargin(metrics.stepMarginPct))}</small>
        </article>
        <article class="${getKpiClass(metrics.gprStatus)}">
          <span>GPR</span>
          <strong>${escapeHtml(formatVolts(result.GPR))}</strong>
          <small>${escapeHtml(formatRatio(metrics.gprRatio))} of touch limit - transferred voltage ${metrics.gprStatus === 'fail' ? 'review required' : 'screen OK'}</small>
        </article>
        <article class="groundgrid-kpi-card groundgrid-kpi-card--info">
          <span>Grid Resistance</span>
          <strong>${escapeHtml(formatOhms(result.Rg))}</strong>
          <small>${escapeHtml(lengthDisplay)} effective buried length</small>
        </article>
      ` : `
        <article class="groundgrid-kpi-card groundgrid-kpi-card--pending">
          <span>Touch Voltage</span>
          <strong>--</strong>
          <small>Run analysis for Em / Etouch</small>
        </article>
        <article class="groundgrid-kpi-card groundgrid-kpi-card--pending">
          <span>Step Voltage</span>
          <strong>--</strong>
          <small>Run analysis for Es / Estep</small>
        </article>
        <article class="groundgrid-kpi-card groundgrid-kpi-card--pending">
          <span>GPR</span>
          <strong>--</strong>
          <small>Transferred-voltage review appears here</small>
        </article>
        <article class="groundgrid-kpi-card groundgrid-kpi-card--pending">
          <span>Grid Resistance</span>
          <strong>--</strong>
          <small>Calculated from grid area and buried length</small>
        </article>
      `;
    }

    renderDesignCoach(result, metrics);
  }

  function renderDesignCoach(result = null, metrics = getGroundGridSafetyMetrics(result)) {
    if (!designCoach) return;
    const recommendations = buildGroundGridRecommendations({
      result,
      metrics,
      hasRods: document.getElementById('has-rods')?.checked ?? false,
      hasSurfaceLayer: hasSurfaceLayerInput(),
    });
    designCoach.innerHTML = recommendations.map((item, index) => `
      <article class="groundgrid-coach-item groundgrid-coach-item--${escapeHtml(item.tone)}">
        <span class="groundgrid-coach-rank">${index + 1}</span>
        <div>
          <strong>${escapeHtml(item.title)}</strong>
          <p>${escapeHtml(item.detail)}</p>
        </div>
      </article>
    `).join('');
  }

  function setRodSpacingVisibility() {
    const hasRods = document.getElementById('has-rods')?.checked;
    ['rod-length-row', 'rod-spacing-x-row', 'rod-spacing-y-row'].forEach(id => {
      const row = document.getElementById(id);
      if (row) {
        row.classList.toggle('rod-spacing-field-disabled', !hasRods);
        row.setAttribute('aria-disabled', hasRods ? 'false' : 'true');
      }
    });
    ['rod-length', 'rod-spacing-x', 'rod-spacing-y'].forEach(id => {
      const input = document.getElementById(id);
      if (input) {
        input.disabled = !hasRods;
      }
    });
    updateRodLayoutHint();
  }

  function updateRodLayoutHint() {
    const hint = document.getElementById('rod-layout-hint');
    if (!hint) {
      return;
    }
    const params = getPreviewParams();
    if (!params.hasRods) {
      hint.textContent = 'Enable “Include perimeter / corner ground rods” to enter the rod length and spacing.';
      return;
    }
    if (params.rodLayout.intermediateCount > 0) {
      hint.textContent = `Current layout: ${params.rodLayout.count} rods total (${params.rodLayout.intermediateCount} interstitial)`;
      return;
    }
    hint.textContent = `Current layout: ${params.rodLayout.count} corner/perimeter rods (set interstitial spacing above 0 ${params.unit} to add interior rods).`;
  }

  function clearAndPrimeSvg(svgEl, titleText) {
    svgEl.innerHTML = '';
    svgEl.setAttribute('viewBox', `0 0 ${svgWidth} ${svgHeight}`);
    svgEl.setAttribute('width', String(svgWidth));
    svgEl.setAttribute('height', String(svgHeight));
    const title = makeSvg('title');
    title.textContent = titleText;
    svgEl.appendChild(title);
  }

  function drawDimension(svgEl, x1, y1, x2, y2, label, textOffset = -8) {
    const g = makeSvg('g', { class: 'grid-dimension' });
    g.appendChild(makeSvg('line', { x1, y1, x2, y2, class: 'grid-dimension-line' }));
    g.appendChild(makeSvg('line', { x1, y1, x2: x1 + (x1 <= x2 ? 7 : -7), y2: y1 - 4, class: 'grid-dimension-arrow' }));
    g.appendChild(makeSvg('line', { x1, y1, x2: x1 + (x1 <= x2 ? 7 : -7), y2: y1 + 4, class: 'grid-dimension-arrow' }));
    g.appendChild(makeSvg('line', { x1: x2, y1: y2, x2: x2 + (x2 >= x1 ? -7 : 7), y2: y2 - 4, class: 'grid-dimension-arrow' }));
    g.appendChild(makeSvg('line', { x1: x2, y1: y2, x2: x2 + (x2 >= x1 ? -7 : 7), y2: y2 + 4, class: 'grid-dimension-arrow' }));
    const text = makeSvg('text', { x: (x1 + x2) / 2, y: (y1 + y2) / 2 + textOffset, class: 'grid-dimension-text' });
    text.textContent = label;
    g.appendChild(text);
    svgEl.appendChild(g);
  }

  function drawStepPotentialScale(svgEl, showStepOverlay) {
    if (!showStepOverlay) return;

    const scaleWidth = 194;
    const scaleHeight = 116;
    const scaleX = svgWidth - scaleWidth - 16;
    const scaleY = 14;
    const barX = scaleX + 16;
    const barY = scaleY + 42;
    const barWidth = scaleWidth - 32;
    const barHeight = 12;
    const metrics = getGroundGridSafetyMetrics(latestAnalysisResult);
    const rawRatio = metrics.hasAnalysis
      ? latestAnalysisResult.Es / Math.max(latestAnalysisResult.Estep, 1)
      : 0.55;
    const maxScaleVoltage = metrics.hasAnalysis
      ? Math.max(latestAnalysisResult.Estep, latestAnalysisResult.Es) * 1.1
      : Math.max(1, Number(getNum('grid-current')) * 0.18);
    const minScaleVoltage = 0;
    const midScaleVoltage = maxScaleVoltage / 2;
    const gradientId = 'grid-step-potential-scale-gradient';
    const defs = makeSvg('defs');
    const gradient = makeSvg('linearGradient', {
      id: gradientId,
      x1: '0%',
      y1: '0%',
      x2: '100%',
      y2: '0%',
    });
    [
      ['0%', '#38b87c'],
      ['48%', '#f8c14a'],
      ['76%', '#f2853f'],
      ['100%', '#d93d4e'],
    ].forEach(([offset, color]) => {
      gradient.appendChild(makeSvg('stop', { offset, 'stop-color': color }));
    });
    defs.appendChild(gradient);
    svgEl.appendChild(defs);

    const g = makeSvg('g', { class: 'grid-step-scale' });
    g.appendChild(makeSvg('rect', {
      x: scaleX,
      y: scaleY,
      width: scaleWidth,
      height: scaleHeight,
      rx: 8,
      class: 'grid-step-scale-box',
    }));

    const title = makeSvg('text', { x: scaleX + 16, y: scaleY + 24, class: 'grid-step-scale-title' });
    title.textContent = 'Step-potential scale';
    g.appendChild(title);
    g.appendChild(makeSvg('rect', {
      x: barX,
      y: barY,
      width: barWidth,
      height: barHeight,
      rx: 6,
      fill: `url(#${gradientId})`,
      class: 'grid-step-scale-bar',
    }));

    const lowLabel = makeSvg('text', { x: barX, y: barY + 30, class: 'grid-step-scale-label' });
    const midLabel = makeSvg('text', { x: barX + (barWidth / 2), y: barY + 30, class: 'grid-step-scale-label grid-step-scale-label--middle' });
    const highLabel = makeSvg('text', { x: barX + barWidth, y: barY + 30, class: 'grid-step-scale-label grid-step-scale-label--end' });
    lowLabel.textContent = `${minScaleVoltage.toFixed(0)} V`;
    midLabel.textContent = `${midScaleVoltage.toFixed(0)} V`;
    highLabel.textContent = `${maxScaleVoltage.toFixed(0)} V`;

    if (metrics.hasAnalysis) {
      const markerRatio = Math.max(0, Math.min(1, latestAnalysisResult.Es / Math.max(maxScaleVoltage, 1)));
      const markerX = barX + (barWidth * markerRatio);
      g.appendChild(makeSvg('line', {
        x1: markerX,
        y1: barY - 5,
        x2: markerX,
        y2: barY + barHeight + 5,
        class: 'grid-step-scale-marker',
      }));
      const calcLabel = makeSvg('text', { x: scaleX + 16, y: scaleY + 86, class: 'grid-step-scale-limit' });
      calcLabel.textContent = `Calculated Es: ${latestAnalysisResult.Es.toFixed(0)} V`;
      g.appendChild(calcLabel);
      const limitLabel = makeSvg('text', { x: scaleX + 16, y: scaleY + 104, class: 'grid-step-scale-limit grid-step-scale-limit--muted' });
      limitLabel.textContent = `IEEE limit: ${latestAnalysisResult.Estep.toFixed(0)} V`;
      g.appendChild(limitLabel);
    } else {
      const estimatedMarkerRatio = Math.max(0, Math.min(1, rawRatio));
      const markerX = barX + (barWidth * estimatedMarkerRatio);
      g.appendChild(makeSvg('line', {
        x1: markerX,
        y1: barY - 5,
        x2: markerX,
        y2: barY + barHeight + 5,
        class: 'grid-step-scale-marker grid-step-scale-marker--estimated',
      }));
      const pendingLabel = makeSvg('text', { x: scaleX + 16, y: scaleY + 86, class: 'grid-step-scale-limit' });
      pendingLabel.textContent = 'Estimated pre-analysis range';
      g.appendChild(pendingLabel);
      const basisLabel = makeSvg('text', { x: scaleX + 16, y: scaleY + 104, class: 'grid-step-scale-limit grid-step-scale-limit--muted' });
      basisLabel.textContent = 'Max based on grid current';
      g.appendChild(basisLabel);
    }

    g.appendChild(lowLabel);
    g.appendChild(midLabel);
    g.appendChild(highLabel);
    svgEl.appendChild(g);
  }

  function renderTopView(params, svgEl) {
    if (!svgEl) {
      return;
    }
    clearAndPrimeSvg(svgEl, 'Ground grid top view with conductor matrix and spacing dimensions');
    const showStepOverlay = document.getElementById('show-step-overlay')?.checked ?? false;
    const topReserved = showStepOverlay ? 132 : 62;
    const leftReserved = 76;
    const rightReserved = 44;
    const bottomReserved = 46;
    const drawableWidth = svgWidth - leftReserved - rightReserved;
    const drawableHeight = svgHeight - topReserved - bottomReserved;
    const scale = Math.min(drawableWidth / params.gridLx, drawableHeight / params.gridLy);
    const drawWidth = params.gridLx * scale;
    const drawHeight = params.gridLy * scale;
    const startX = leftReserved + ((drawableWidth - drawWidth) / 2);
    const startY = topReserved + ((drawableHeight - drawHeight) / 2);
    const endX = startX + drawWidth;
    const endY = startY + drawHeight;
    const dx = params.ny > 1 ? drawWidth / (params.ny - 1) : 0;
    const dy = params.nx > 1 ? drawHeight / (params.nx - 1) : 0;
    const overlayOpacityInput = parseFloat(document.getElementById('step-overlay-opacity')?.value);
    const overlayOpacity = Number.isFinite(overlayOpacityInput) ? overlayOpacityInput : 0.6;

    svgEl.appendChild(makeSvg('rect', { x: startX, y: startY, width: drawWidth, height: drawHeight, class: 'grid-outline' }));

    if (showStepOverlay) {
      const CELLS_PER_MESH = 8;
      const MIN_RES = 24;
      const MAX_RES = 600;
      const cols = Math.max(MIN_RES, Math.min(MAX_RES, (params.ny - 1) * CELLS_PER_MESH));
      const rows = Math.max(MIN_RES, Math.min(MAX_RES, (params.nx - 1) * CELLS_PER_MESH));
      const latestMetrics = getGroundGridSafetyMetrics(latestAnalysisResult);
      const safetyRatio = latestMetrics.hasAnalysis
        ? Math.max(latestMetrics.touchRatio, latestMetrics.stepRatio, 0)
        : 0.55;
      const severityScale = Math.max(0.25, Math.min(1.25, safetyRatio));

      const canvas = document.createElement('canvas');
      canvas.width = cols;
      canvas.height = rows;
      const ctx = canvas.getContext('2d');

      const verticalXPositions = dx > 0
        ? Array.from({ length: params.ny }, (_, i) => startX + (i * dx))
        : null;
      const horizontalYPositions = dy > 0
        ? Array.from({ length: params.nx }, (_, i) => startY + (i * dy))
        : null;
      const halfDx = dx / 2 || 1;
      const halfDy = dy / 2 || 1;

      for (let row = 0; row < rows; row += 1) {
        const py = startY + ((row + 0.5) * drawHeight / rows);
        let nearestHorizontalDistance = 0;
        if (horizontalYPositions) {
          nearestHorizontalDistance = Infinity;
          for (let i = 0; i < horizontalYPositions.length; i += 1) {
            const d = Math.abs(py - horizontalYPositions[i]);
            if (d < nearestHorizontalDistance) nearestHorizontalDistance = d;
          }
        }
        const distY = dy > 0 ? Math.min(1, nearestHorizontalDistance / halfDy) : 0;
        const nyCenter = Math.abs(((py - startY) / drawHeight) - 0.5) * 2;

        for (let col = 0; col < cols; col += 1) {
          const px = startX + ((col + 0.5) * drawWidth / cols);
          let nearestVerticalDistance = 0;
          if (verticalXPositions) {
            nearestVerticalDistance = Infinity;
            for (let i = 0; i < verticalXPositions.length; i += 1) {
              const d = Math.abs(px - verticalXPositions[i]);
              if (d < nearestVerticalDistance) nearestVerticalDistance = d;
            }
          }
          const distX = dx > 0 ? Math.min(1, nearestVerticalDistance / halfDx) : 0;
          const localGradient = (distX + distY) / 2;
          const nxCenter = Math.abs(((px - startX) / drawWidth) - 0.5) * 2;
          const edgeBoost = Math.max(nxCenter, nyCenter);
          const intensity = Math.max(0, Math.min(1, (0.18 + (0.62 * localGradient) + (0.22 * edgeBoost)) * severityScale));
          const hue = latestMetrics.hasAnalysis
            ? Math.max(0, 130 - (intensity * 130))
            : Math.max(35, 210 - (intensity * 85));
          const alpha = (0.08 + (intensity * 0.38)) * overlayOpacity;
          ctx.fillStyle = `hsla(${hue}, 86%, 48%, ${alpha.toFixed(3)})`;
          ctx.fillRect(col, row, 1, 1);
        }
      }

      svgEl.appendChild(makeSvg('image', {
        x: startX,
        y: startY,
        width: drawWidth,
        height: drawHeight,
        href: canvas.toDataURL(),
        class: 'grid-step-overlay',
        preserveAspectRatio: 'none',
      }));
    }

    for (let i = 0; i < params.ny; i += 1) {
      const x = startX + (i * dx);
      svgEl.appendChild(makeSvg('line', { x1: x, y1: startY, x2: x, y2: endY, class: 'grid-conductor' }));
    }
    for (let i = 0; i < params.nx; i += 1) {
      const y = startY + (i * dy);
      svgEl.appendChild(makeSvg('line', { x1: startX, y1: y, x2: endX, y2: y, class: 'grid-conductor' }));
    }
    if (params.hasRods) {
      params.rodLayout.points.forEach(point => {
        const x = startX + (point.xIndex * dx);
        const y = startY + (point.yIndex * dy);
        svgEl.appendChild(makeSvg('circle', { cx: x, cy: y, r: 5, class: 'grid-rod' }));
      });
    }

    drawDimension(svgEl, startX, endY + 24, endX, endY + 24, `Lx = ${formatDim(params.gridLx, params.unit)}`);
    drawDimension(svgEl, startX - 24, endY, startX - 24, startY, `Ly = ${formatDim(params.gridLy, params.unit)}`, -10);
    drawDimension(svgEl, startX, startY - 18, Math.min(endX, startX + dx), startY - 18, `Sx = ${formatDim(params.spacingX, params.unit)}`);
    drawDimension(svgEl, endX + 18, startY, endX + 18, Math.min(endY, startY + dy), `Sy = ${formatDim(params.spacingY, params.unit)}`, -10);

    const legend = makeSvg('g', { class: 'grid-legend' });
    legend.appendChild(makeSvg('rect', { x: 16, y: 14, width: 190, height: 66, rx: 6, class: 'grid-legend-box' }));
    legend.appendChild(makeSvg('line', { x1: 28, y1: 34, x2: 58, y2: 34, class: 'grid-conductor' }));
    const conductorText = makeSvg('text', { x: 65, y: 38, class: 'grid-legend-text' });
    conductorText.textContent = 'Grid conductor';
    legend.appendChild(conductorText);
    legend.appendChild(makeSvg('circle', { cx: 43, cy: 56, r: 5, class: 'grid-rod' }));
    const rodText = makeSvg('text', { x: 65, y: 60, class: 'grid-legend-text' });
    if (!params.hasRods) {
      rodText.textContent = 'Corner rod (disabled)';
    } else if (params.rodLayout.intermediateCount > 0) {
      rodText.textContent = `Rods @ intersections (${params.rodLayout.count} total)`;
    } else {
      rodText.textContent = 'Perimeter/corner rods';
    }
    legend.appendChild(rodText);
    if (showStepOverlay) {
      legend.appendChild(makeSvg('rect', { x: 28, y: 68, width: 30, height: 10, class: 'grid-step-overlay-legend' }));
      const overlayText = makeSvg('text', { x: 65, y: 76, class: 'grid-legend-text' });
      overlayText.textContent = 'Step-potential estimate';
      legend.appendChild(overlayText);
    }
    svgEl.appendChild(legend);
    drawStepPotentialScale(svgEl, showStepOverlay);
  }

  function renderElevationView(params, svgEl) {
    if (!svgEl) {
      return;
    }
    clearAndPrimeSvg(svgEl, 'Ground grid elevation with burial depth, layer thickness, and rod depth');
    const left = 70;
    const right = svgWidth - 60;
    const gradeY = 102;
    const maxDepth = Math.max(params.burialDepth + params.hs + params.rodLength, params.burialDepth + 0.3);
    const depthScale = (svgHeight - 96 - gradeY) / maxDepth;
    const surfaceBottom = gradeY + (params.hs * depthScale);
    const conductorY = gradeY + (params.burialDepth * depthScale);
    const conductorBand = Math.max(4, Math.min(10, (params.conductorDiameter / (params.unit === 'ft' ? 12 : 1000)) * depthScale * 6));

    svgEl.appendChild(makeSvg('line', { x1: left, y1: gradeY, x2: right, y2: gradeY, class: 'grid-grade-line' }));
    if (params.hs > 0) {
      svgEl.appendChild(makeSvg('rect', { x: left, y: gradeY, width: right - left, height: surfaceBottom - gradeY, class: 'grid-layer-surface' }));
    }
    svgEl.appendChild(makeSvg('rect', { x: left, y: surfaceBottom, width: right - left, height: svgHeight - 54 - surfaceBottom, class: 'grid-layer-soil' }));
    svgEl.appendChild(makeSvg('rect', { x: left + 18, y: conductorY - (conductorBand / 2), width: right - left - 36, height: conductorBand, class: 'grid-conductor-band' }));
    svgEl.appendChild(makeSvg('rect', { x: left + 18, y: conductorY - 16, width: right - left - 36, height: 32, class: 'grid-trench-band' }));

    if (params.hasRods) {
      const rodCount = params.rodLayout.intermediateCount > 0 ? 3 : 1;
      const firstRodX = right - 112;
      const rodGap = 32;
      const rodBottom = Math.min(svgHeight - 54, gradeY + ((params.burialDepth + params.rodLength) * depthScale));
      for (let rodIndex = 0; rodIndex < rodCount; rodIndex += 1) {
        const rodX = firstRodX + (rodIndex * rodGap);
        svgEl.appendChild(makeSvg('line', { x1: rodX, y1: conductorY, x2: rodX, y2: rodBottom, class: 'grid-rod' }));
      }
      const dimX = firstRodX + ((rodCount - 1) * rodGap) + 16;
      drawDimension(svgEl, dimX, conductorY, dimX, rodBottom, `Rod = ${formatDim(params.rodLength, params.unit)}`, -10);
    }

    drawDimension(svgEl, left - 24, gradeY, left - 24, conductorY, `h = ${formatDim(params.burialDepth, params.unit)}`, -10);
    if (params.hs > 0) {
      drawDimension(svgEl, right + 20, gradeY, right + 20, surfaceBottom, `hs = ${formatDim(params.hsDisplay, params.hsDisplayUnit)}`, -10);
    }

    const gradeLabel = makeSvg('text', { x: left + 4, y: gradeY - 8, class: 'grid-legend-text' });
    gradeLabel.textContent = 'Grade line';
    svgEl.appendChild(gradeLabel);
    const conductorLabel = makeSvg('text', { x: left + 24, y: conductorY - 10, class: 'grid-legend-text' });
    conductorLabel.textContent = `Conductor depth @ ${formatDim(params.burialDepth, params.unit)}`;
    svgEl.appendChild(conductorLabel);

    const legend = makeSvg('g', { class: 'grid-legend' });
    legend.appendChild(makeSvg('rect', { x: 16, y: 14, width: 214, height: 84, rx: 6, class: 'grid-legend-box' }));
    legend.appendChild(makeSvg('line', { x1: 28, y1: 32, x2: 56, y2: 32, class: 'grid-grade-line' }));
    const t1 = makeSvg('text', { x: 64, y: 36, class: 'grid-legend-text' });
    t1.textContent = 'Grade';
    legend.appendChild(t1);
    legend.appendChild(makeSvg('rect', { x: 28, y: 44, width: 28, height: 10, class: 'grid-layer-surface' }));
    const t2 = makeSvg('text', { x: 64, y: 53, class: 'grid-legend-text' });
    t2.textContent = params.hs > 0 ? 'Surface layer (hs)' : 'No surface layer';
    legend.appendChild(t2);
    legend.appendChild(makeSvg('rect', { x: 28, y: 63, width: 28, height: 8, class: 'grid-conductor-band' }));
    const t3 = makeSvg('text', { x: 64, y: 70, class: 'grid-legend-text' });
    t3.textContent = 'Cable / trench zone';
    legend.appendChild(t3);
    svgEl.appendChild(legend);
  }

  function renderGridPreview() {
    const params = getPreviewParams();
    renderTopView(params, previewTopSvg);
    renderElevationView(params, previewElevationSvg);
    const summaryText = `Lx: ${params.gridLx.toFixed(1)} ${params.unit} • Ly: ${params.gridLy.toFixed(1)} ${params.unit} • `
      + `${params.nx} horizontal runs • ${params.ny} vertical runs • `
      + `Spacing: ${params.spacingX.toFixed(1)} ${params.unit} (x), ${params.spacingY.toFixed(1)} ${params.unit} (y)`
      + ` • h: ${params.burialDepth.toFixed(2)} ${params.unit}`
      + (params.hs > 0 ? ` • hs: ${params.hsDisplay.toFixed(2)} ${params.hsDisplayUnit}` : '')
      + (params.hasRods ? ` • Ground rods: ${params.rodLayout.count} (${params.rodLayout.intermediateCount} intermediate)` : '')
      + (params.hasRods && params.rodLayout.axisSpacingX > 0 ? ` • Rod spacing x ≈ ${params.rodLayout.axisSpacingX.toFixed(1)} ${params.unit}` : '')
      + (params.hasRods && params.rodLayout.axisSpacingY > 0 ? ` • Rod spacing y ≈ ${params.rodLayout.axisSpacingY.toFixed(1)} ${params.unit}` : '');
    const showStepOverlay = document.getElementById('show-step-overlay')?.checked ?? false;
    const metrics = getGroundGridSafetyMetrics(latestAnalysisResult);
    const overlaySafety = metrics.hasAnalysis
      ? ` - overlay ratio max(Em/Etouch, Es/Estep) = ${Math.max(metrics.touchRatio, metrics.stepRatio).toFixed(2)}`
      : ' - overlay uses geometry estimate until analysis runs';

    if (previewSummary) {
      previewSummary.textContent = hadInitError
        ? `Some page setup features failed to initialize. Preview is still active. ${summaryText}${showStepOverlay ? overlaySafety : ''}`
        : `${summaryText}${showStepOverlay ? overlaySafety : ''}`;
    } else if (hadInitError) {
      console.error('[groundgrid] #grid-preview-summary not found; preview fallback message unavailable.');
    }
    if (stepOverlayHint) {
      stepOverlayHint.textContent = metrics.hasAnalysis
        ? `Overlay scales with worst safety ratio: touch ${formatRatio(metrics.touchRatio)}, step ${formatRatio(metrics.stepRatio)}.`
        : 'Overlay is estimated from conductor spacing. Run Analyze Ground Grid to scale by IEEE 80 results.';
    }
    updateRodLayoutHint();
  }

  async function calculate() {
    resultsDiv.innerHTML = '';

    const imperial = getUnits() === 'imperial';

    let rho, gridLx, gridLy, h, d, rhoS, hs;

    rho = getNum('soil-rho');
    if (imperial) {
      // Convert from US customary
      gridLx = ftToM(getNum('grid-lx'));
      gridLy = ftToM(getNum('grid-ly'));
      h = ftToM(getNum('burial-depth'));
      d = inToM(getNum('conductor-diameter'));
      rhoS = getNum('surface-rho') || 0;
      hs = inToM(getNum('surface-hs') || 0);
    } else {
      gridLx = getNum('grid-lx');
      gridLy = getNum('grid-ly');
      h = getNum('burial-depth');
      d = getNum('conductor-diameter') / 1000; // mm → m
      rhoS = getNum('surface-rho') || 0;
      hs = getNum('surface-hs') || 0;
    }

    const nx = getInt('nx');
    const ny = getInt('ny');
    const Ig = getNum('grid-current');
    const tf = getNum('fault-duration');
    const previewParams = getPreviewParams();
    const hasRods = document.getElementById('has-rods').checked;
    const rodCount = hasRods ? previewParams.rodLayout.count : 0;
    const rodLength = hasRods
      ? (imperial ? ftToM(getNum('rod-length')) : getNum('rod-length'))
      : 0;
    const bw = parseInt(document.getElementById('body-weight').value, 10);
    const runContext = captureGroundRunContext('rectangular');
    const runToken = ++runSequence;

    let r;
    try {
      r = await analyzeGroundGrid({
        rho,
        gridLx,
        gridLy,
        nx,
        ny,
        h,
        d,
        Ig,
        tf,
        hasRods,
        rodCount,
        rodLength,
        rhoS,
        hs,
        bw,
      });
    } catch (err) {
      resultsDiv.innerHTML = `<p class="alert-error" role="alert">Error: ${escapeHtml(err.message)}</p>`;
      return;
    }
    if (runToken !== runSequence) return;
    latestAnalysisResult = r;
    latestRunContext = runContext;
    latestRunProvenance = buildStudyProvenance('groundGrid', r, runContext, {
      validity: 'evaluated',
    });
    renderSafetyDashboard(r);
    renderGridPreview();
    document.dispatchEvent(new CustomEvent('ctr:study-ephemeral-complete', {
      detail: { href: 'groundgrid.html' },
    }));

    const section = document.createElement('section');
    section.className = 'results-panel groundgrid-results-detail';
    section.setAttribute('aria-label', 'Ground grid analysis results');

    const h2 = document.createElement('h2');
    h2.textContent = 'Calculation Detail';
    section.appendChild(h2);

    const metrics = getGroundGridSafetyMetrics(r);
    const status = document.createElement('p');
    status.className = `groundgrid-results-summary groundgrid-results-summary--${metrics.designStatus}`;
    status.textContent = `${getStatusLabel(metrics.designStatus)}: ${getStatusDetail(metrics.designStatus)}`;
    section.appendChild(status);

    if (r.surfaceLayerWarning) {
      const surfaceWarning = document.createElement('p');
      surfaceWarning.className = 'alert-warning';
      surfaceWarning.setAttribute('role', 'alert');
      surfaceWarning.textContent = r.surfaceLayerWarning;
      section.appendChild(surfaceWarning);
    }

    // Safety badges
    section.appendChild(renderBadge('Touch Voltage', r.touchSafe));
    section.appendChild(renderBadge('Step Voltage', r.stepSafe));

    // Grid parameters
    const gridPara = document.createElement('h3');
    gridPara.textContent = 'Grid Parameters';
    section.appendChild(gridPara);

    const areaDisplay = imperial
      ? `${(r.A / 0.0929).toFixed(1)} ft²`
      : `${r.A.toFixed(1)} m²`;
    const lDisplay = imperial
      ? `${(r.conductorLength / 0.3048).toFixed(1)} ft`
      : `${r.conductorLength.toFixed(1)} m`;

    section.appendChild(renderResult('Grid Area (A)', areaDisplay, '', null));
    section.appendChild(renderResult('Total Conductor Length (L)', lDisplay, '', null));
    if (r.totalRodLength > 0) {
      const rodLengthDisplay = imperial
        ? `${(r.totalRodLength / 0.3048).toFixed(1)} ft`
        : `${r.totalRodLength.toFixed(1)} m`;
      const effectiveLengthDisplay = imperial
        ? `${(r.effectiveLength / 0.3048).toFixed(1)} ft`
        : `${r.effectiveLength.toFixed(1)} m`;
      section.appendChild(renderResult('Total Rod Length (ΣLr)', rodLengthDisplay, '', null));
      section.appendChild(renderResult('Effective Buried Length (L + ΣLr)', effectiveLengthDisplay, '', null));
      section.appendChild(renderResult('Rod Count', String(r.rodCount), '', null));
    }
    section.appendChild(renderResult('Effective n', r.n.toFixed(2), '', null));
    if (Number.isFinite(r.Lm) && Number.isFinite(r.Ls)) {
      const fmtLen = (v) => (imperial ? `${(v / 0.3048).toFixed(1)} ft` : `${v.toFixed(1)} m`);
      section.appendChild(renderResult('Mesh Length Lm', fmtLen(r.Lm), '', null));
      section.appendChild(renderResult('Step Length Ls (0.75 L + 0.85 ΣLr)', fmtLen(r.Ls), '', null));
    }
    section.appendChild(renderResult('Mesh Spacing Km', r.Km.toFixed(3), '', null));
    section.appendChild(renderResult('Step Factor Ks', r.Ks.toFixed(3), '', null));
    section.appendChild(renderResult('Irregularity Ki', r.Ki.toFixed(3), '', null));
    if (r.Cs < 1) {
      section.appendChild(renderResult('Surface Factor Cs', r.Cs.toFixed(3), '', null));
    }

    // Electrical results
    const elec = document.createElement('h3');
    elec.textContent = 'Electrical Results';
    section.appendChild(elec);

    section.appendChild(renderResult('Grid Resistance Rg', r.Rg.toFixed(4), 'Ω', null));
    section.appendChild(renderResult('Ground Potential Rise (GPR)', r.GPR.toFixed(1), 'V', null));

    // Voltage comparison table
    const tbl = document.createElement('table');
    tbl.className = 'results-table';
    tbl.innerHTML = `
      <caption>Voltage Safety Check</caption>
      <thead>
        <tr>
          <th scope="col">Quantity</th>
          <th scope="col">Actual (V)</th>
          <th scope="col">Tolerable (V)</th>
          <th scope="col">Status</th>
        </tr>
      </thead>
      <tbody>
        <tr class="${r.touchSafe ? 'row-pass' : 'row-fail'}">
          <td>Mesh Voltage Em</td>
          <td>${r.Em.toFixed(1)}</td>
          <td>${r.Etouch.toFixed(1)}</td>
          <td>${r.touchSafe ? 'PASS' : 'FAIL'}</td>
        </tr>
        <tr class="${r.stepSafe ? 'row-pass' : 'row-fail'}">
          <td>Step Voltage Es</td>
          <td>${r.Es.toFixed(1)}</td>
          <td>${r.Estep.toFixed(1)}</td>
          <td>${r.stepSafe ? 'PASS' : 'FAIL'}</td>
        </tr>
      </tbody>
    `;
    section.appendChild(tbl);

    const notes = document.createElement('div');
    notes.className = 'groundgrid-result-notes';
    notes.innerHTML = `
      <p><strong>Mesh voltage</strong> is used as the touch-voltage proxy for grounded equipment inside the grid.</p>
      <p><strong>Step voltage</strong> compares surface voltage gradient against the selected body-weight tolerable limit.</p>
      <p><strong>GPR</strong> is grid current times resistance and should be reviewed for transferred-voltage exposure when elevated.</p>
    `;
    section.appendChild(notes);

    if (r.gprExceedsTouch) {
      const warn = document.createElement('p');
      warn.className = 'alert-warning';
      warn.setAttribute('role', 'alert');
      warn.textContent = `Warning: GPR (${r.GPR.toFixed(0)} V) exceeds tolerable touch voltage (${r.Etouch.toFixed(0)} V). Transferred voltage must be considered per IEEE 80-2013 §17.`;
      section.appendChild(warn);
    }

    resultsDiv.appendChild(section);
  }

  function handleFormStateChange() {
    runSequence += 1;
    latestAnalysisResult = null;
    latestRunContext = null;
    latestRunProvenance = null;
    hazardMapData = null;
    if (resultsDiv) {
      resultsDiv.innerHTML = '';
    }
    const riskBody = document.getElementById('risk-points-body');
    if (riskBody) {
      riskBody.innerHTML = '<tr><td colspan="9" class="table-empty-state">Run an analysis before reviewing risk points.</td></tr>';
    }
    const hazardExports = document.getElementById('hazard-export-btns');
    if (hazardExports) hazardExports.hidden = true;
    const hazardSvg = document.getElementById('hazard-map-svg');
    if (hazardSvg) hazardSvg.innerHTML = '';
    const hazardLegend = document.getElementById('hazard-legend');
    if (hazardLegend) hazardLegend.hidden = true;
    const irregularResults = document.getElementById('irr-results');
    if (irregularResults) irregularResults.hidden = true;
    renderSafetyDashboard(null);
    setRodSpacingVisibility();
    renderGridPreview();
  }

  if (form) {
    form.addEventListener('submit', e => {
      e.preventDefault();
      calculate().catch(err => {
        console.error('[groundgrid] calculate failed', err);
        if (resultsDiv) {
          resultsDiv.innerHTML = `<p class="alert-error" role="alert">Error: ${escapeHtml(err.message || err)}</p>`;
        }
      });
    });

    form.addEventListener('input', handleFormStateChange);
    form.addEventListener('change', handleFormStateChange);
  } else {
    console.error('[groundgrid] #ground-grid-form not found; form event wiring skipped.');
  }

  const hasRodsCheckbox = document.getElementById('has-rods');
  if (hasRodsCheckbox) {
    hasRodsCheckbox.addEventListener('change', handleFormStateChange);
  }

  // Unit system the numbers in the length fields are in.
  let fieldUnits = 'imperial';

  function convertLengthFields(toUnits, { onlyDefaults = false } = {}) {
    if (toUnits === fieldUnits) return;
    Object.keys(GROUND_GRID_LENGTH_FIELDS).forEach(id => {
      const input = document.getElementById(id);
      if (!input || (onlyDefaults && input.value !== input.defaultValue)) return;
      input.value = convertGroundGridField(id, input.value, toUnits);
    });
    fieldUnits = toUnits;
  }

  function showActiveUnits() {
    const imperial = getUnits() === 'imperial';
    updateUnitLabels(imperial);
    document.querySelectorAll('[data-unit]').forEach(btn => {
      btn.classList.toggle('is-active', btn.dataset.unit === (imperial ? 'imperial' : 'metric'));
    });
  }

  function onUnitChange() {
    convertLengthFields(getUnits());
    showActiveUnits();
    handleFormStateChange();
  }

  document.querySelectorAll('[data-unit]').forEach(btn => {
    btn.addEventListener('click', () => {
      const unitSel = document.getElementById('unit-select');
      if (unitSel) unitSel.value = btn.dataset.unit;
      onUnitChange();
    });
  });

  const unitSelect = document.getElementById('unit-select');
  if (unitSelect) {
    unitSelect.addEventListener('change', onUnitChange);
  }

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
  watchedProjectKeys.forEach(key => onDataStoreChange(key, handleFormStateChange));
  onDataStoreChange('scenario', handleFormStateChange);

  ['show-step-overlay', 'step-overlay-opacity'].forEach(id => {
    const input = document.getElementById(id);
    if (input) {
      input.addEventListener('input', renderGridPreview);
      input.addEventListener('change', renderGridPreview);
    }
  });

  // The example values in the page are imperial; a project set to metric needs
  // them converted, but not values the browser put back after a reload.
  convertLengthFields(getUnits(), { onlyDefaults: true });
  showActiveUnits();
  renderSafetyDashboard(null);
  renderGridPreview();
  setRodSpacingVisibility();

  // ---------------------------------------------------------------------------
  // Gap #74 — Tab navigation
  // ---------------------------------------------------------------------------
  const ggTabs = document.querySelectorAll('.gg-tab');
  const ggPanels = document.querySelectorAll('[id^="gg-panel-"]');

  function switchGGTab(targetId) {
    ggTabs.forEach(t => {
      const active = t.dataset.ggTab === targetId;
      t.setAttribute('aria-selected', active ? 'true' : 'false');
      t.classList.toggle('active', active);
    });
    ggPanels.forEach(p => { p.hidden = p.id !== `gg-panel-${targetId}`; });
  }

  ggTabs.forEach(tab => tab.addEventListener('click', () => switchGGTab(tab.dataset.ggTab)));

  // ---------------------------------------------------------------------------
  // Soil Model Tab
  // ---------------------------------------------------------------------------
  let soilMeasurements = [];
  let soilFitResult = null;
  let soilRowId = 0;

  function renderSoilTable() {
    const tbody = document.getElementById('soil-measurements-body');
    if (!tbody) return;
    tbody.innerHTML = soilMeasurements.map((m, i) => `
      <tr data-row="${i}">
        <td>${i + 1}</td>
        <td><input type="number" class="sm-a" step="0.5" min="0.1" value="${m.a}" aria-label="Electrode spacing row ${i+1}"></td>
        <td><input type="number" class="sm-rho" step="1" min="1" value="${m.rhoA}" aria-label="Apparent resistivity row ${i+1}"></td>
        <td><button type="button" class="sm-del btn btn--small" aria-label="Delete row ${i+1}">×</button></td>
      </tr>`).join('');

    tbody.querySelectorAll('.sm-del').forEach(btn => {
      btn.addEventListener('click', () => {
        const row = parseInt(btn.closest('tr').dataset.row, 10);
        soilMeasurements.splice(row, 1);
        handleFormStateChange();
        renderSoilTable();
      });
    });
    tbody.querySelectorAll('.sm-a, .sm-rho').forEach(input => {
      ['input', 'change'].forEach(eventName => input.addEventListener(eventName, () => {
        syncSoilMeasurementsFromTable();
        handleFormStateChange();
      }));
    });
  }

  function syncSoilMeasurementsFromTable() {
    const tbody = document.getElementById('soil-measurements-body');
    if (!tbody) return false;
    const rows = Array.from(tbody.querySelectorAll('tr')).map(tr => ({
      a: Number(String(tr.querySelector('.sm-a')?.value ?? '').trim()),
      rhoA: Number(String(tr.querySelector('.sm-rho')?.value ?? '').trim()),
    }));
    if (rows.some(row => !Number.isFinite(row.a) || row.a <= 0 || !Number.isFinite(row.rhoA) || row.rhoA <= 0)) {
      soilMeasurements = rows;
      return false;
    }
    soilMeasurements = rows;
    return true;
  }

  function addDefaultSoilRows() {
    if (soilMeasurements.length === 0) {
      soilMeasurements = [
        { a: 1, rhoA: 80 }, { a: 2, rhoA: 95 }, { a: 4, rhoA: 130 },
        { a: 8, rhoA: 200 }, { a: 16, rhoA: 310 },
      ];
    }
    renderSoilTable();
  }

  document.getElementById('soil-add-row-btn')?.addEventListener('click', () => {
    soilMeasurements.push({ a: 2, rhoA: 100 });
    handleFormStateChange();
    renderSoilTable();
  });

  document.getElementById('soil-fit-btn')?.addEventListener('click', () => {
    if (!syncSoilMeasurementsFromTable()) {
      showAlertModal('Soil Fit', 'Every measurement needs positive finite electrode spacing and apparent resistivity.');
      return;
    }
    if (soilMeasurements.length < 3) {
      showAlertModal('Soil Fit', 'At least 3 measurements are required.');
      return;
    }
    try {
      soilFitResult = fitTwoLayerSoil(soilMeasurements);
      handleFormStateChange();
      updateIrregularSoilChoice();
      renderSoilFitResults(soilFitResult);
      renderSoilFitCurve(soilFitResult);
      document.getElementById('soil-fit-results').hidden = false;
    } catch (err) {
      showAlertModal('Soil Fit Error', err.message);
    }
  });

  document.getElementById('soil-use-in-analysis-btn')?.addEventListener('click', () => {
    if (!soilFitResult) return;
    const rhoInput = document.getElementById('soil-rho');
    if (rhoInput) {
      // Use the conservative effective resistivity for the entered grid size rather than ρ1 alone:
      // a more resistive lower layer raises the grid resistance and GPR.
      const imperial = getUnits() === 'imperial';
      const lx = imperial ? ftToM(getNum('grid-lx')) : getNum('grid-lx');
      const ly = imperial ? ftToM(getNum('grid-ly')) : getNum('grid-ly');
      const area = lx > 0 && ly > 0 ? lx * ly : NaN;
      const effective = Number.isFinite(area) ? twoLayerEffectiveRho(soilFitResult, area) : soilFitResult.rho1;
      rhoInput.value = effective.toFixed(1);
      handleFormStateChange();
      switchGGTab('ieee80');
    }
  });

  function renderSoilFitResults(fit) {
    document.getElementById('soil-rho1-val').textContent = fit.rho1.toFixed(1);
    document.getElementById('soil-rho2-val').textContent = fit.rho2.toFixed(1);
    document.getElementById('soil-h-val').textContent = fit.h.toFixed(2);
    document.getElementById('soil-fit-error-val').textContent = fit.fitError.toFixed(1);
    const interp = document.getElementById('soil-fit-interp');
    if (interp) {
      const K = (fit.rho2 - fit.rho1) / (fit.rho2 + fit.rho1);
      const dir = fit.rho2 > fit.rho1 ? 'increases' : 'decreases';
      interp.textContent = `Resistivity ${dir} from top layer (ρ₁ = ${fit.rho1.toFixed(0)} Ω·m) to bottom (ρ₂ = ${fit.rho2.toFixed(0)} Ω·m) at depth h = ${fit.h.toFixed(1)} m. Reflection coefficient K = ${K.toFixed(3)}.`;
    }
  }

  function renderSoilFitCurve(fit) {
    const svgEl = document.getElementById('soil-fit-chart');
    if (!svgEl) return;
    const W = 400, H = 220, pad = { top: 20, right: 20, bottom: 40, left: 60 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;

    const aMin = Math.min(...soilMeasurements.map(m => m.a));
    const aMax = Math.max(...soilMeasurements.map(m => m.a));
    const rhoMin = Math.min(...soilMeasurements.map(m => m.rhoA)) * 0.8;
    const rhoMax = Math.max(...soilMeasurements.map(m => m.rhoA)) * 1.2;

    function xScale(a) { return pad.left + (Math.log(a / aMin) / Math.log(aMax / aMin)) * plotW; }
    function yScale(r) { return pad.top + plotH - ((r - rhoMin) / (rhoMax - rhoMin)) * plotH; }

    // Fitted curve points (50 steps in log space)
    const curvePoints = [];
    for (let i = 0; i <= 50; i++) {
      const a = aMin * Math.pow(aMax / aMin, i / 50);
      const rho = wennerApparentResistivity(fit.rho1, fit.rho2, fit.h, a);
      curvePoints.push(`${xScale(a).toFixed(1)},${yScale(rho).toFixed(1)}`);
    }

    const measuredCircles = soilMeasurements.map(m =>
      `<circle cx="${xScale(m.a).toFixed(1)}" cy="${yScale(m.rhoA).toFixed(1)}" r="5" fill="var(--color-accent)" stroke="var(--color-bg)" stroke-width="1.5" aria-label="${m.a}m: ${m.rhoA} Ω·m"/>`
    ).join('');

    svgEl.innerHTML = `
      <line x1="${pad.left}" y1="${pad.top}" x2="${pad.left}" y2="${pad.top + plotH}" stroke="var(--color-muted)" stroke-width="1"/>
      <line x1="${pad.left}" y1="${pad.top + plotH}" x2="${pad.left + plotW}" y2="${pad.top + plotH}" stroke="var(--color-muted)" stroke-width="1"/>
      <polyline points="${curvePoints.join(' ')}" fill="none" stroke="var(--color-accent)" stroke-width="2"/>
      ${measuredCircles}
      <text x="${pad.left - 8}" y="${pad.top}" text-anchor="end" font-size="11" fill="var(--color-text)">${rhoMax.toFixed(0)}</text>
      <text x="${pad.left - 8}" y="${pad.top + plotH}" text-anchor="end" font-size="11" fill="var(--color-text)">${rhoMin.toFixed(0)}</text>
      <text x="${pad.left + plotW / 2}" y="${H - 5}" text-anchor="middle" font-size="11" fill="var(--color-text)">Electrode spacing a (m)</text>
      <text x="12" y="${pad.top + plotH / 2}" text-anchor="middle" font-size="11" fill="var(--color-text)" transform="rotate(-90,12,${pad.top + plotH / 2})">ρa (Ω·m)</text>
    `;
  }

  addDefaultSoilRows();

  // ---------------------------------------------------------------------------
  // Irregular Grid Tab
  // ---------------------------------------------------------------------------
  let polygonVertices = [];
  let irregularGridResult = null;

  function renderPolygonTable() {
    const tbody = document.getElementById('polygon-vertices-body');
    if (!tbody) return;
    tbody.innerHTML = polygonVertices.map((v, i) => `
      <tr data-vrow="${i}">
        <td>${i + 1}</td>
        <td><input type="number" class="pv-x" step="1" value="${v.x}" aria-label="X vertex ${i+1}"></td>
        <td><input type="number" class="pv-y" step="1" value="${v.y}" aria-label="Y vertex ${i+1}"></td>
        <td><button type="button" class="pv-del btn btn--small" aria-label="Delete vertex ${i+1}">×</button></td>
      </tr>`).join('');

    tbody.querySelectorAll('.pv-del').forEach(btn => {
      btn.addEventListener('click', () => {
        const row = parseInt(btn.closest('tr').dataset.vrow, 10);
        polygonVertices.splice(row, 1);
        handleFormStateChange();
        renderPolygonTable();
        updatePolygonPreview();
      });
    });
    tbody.querySelectorAll('.pv-x, .pv-y').forEach(input => {
      ['input', 'change'].forEach(eventName => input.addEventListener(eventName, () => {
        syncPolygonFromTable();
        handleFormStateChange();
        updatePolygonPreview();
      }));
    });
  }

  function syncPolygonFromTable() {
    const tbody = document.getElementById('polygon-vertices-body');
    if (!tbody) return false;
    const readCoordinate = element => {
      const raw = String(element?.value ?? '').trim();
      return raw === '' ? NaN : Number(raw);
    };
    const rows = Array.from(tbody.querySelectorAll('tr')).map(tr => ({
      x: readCoordinate(tr.querySelector('.pv-x')),
      y: readCoordinate(tr.querySelector('.pv-y')),
    }));
    polygonVertices = rows;
    return rows.every(vertex => Number.isFinite(vertex.x) && Number.isFinite(vertex.y));
  }

  function addDefaultPolygon() {
    if (polygonVertices.length === 0) {
      polygonVertices = [{ x: 0, y: 0 }, { x: 30, y: 0 }, { x: 30, y: 25 }, { x: 0, y: 25 }];
      renderPolygonTable();
      updatePolygonPreview();
    }
  }

  function updatePolygonPreview() {
    const svgEl = document.getElementById('polygon-grid-preview');
    if (!svgEl || polygonVertices.length < 3) return;

    const spacing = {
      x: parseFloat(document.getElementById('irr-spacing-x')?.value) || 3,
      y: parseFloat(document.getElementById('irr-spacing-y')?.value) || 3,
    };
    const depth = parseFloat(document.getElementById('irr-depth')?.value) || 0.5;

    let geom;
    try {
      geom = buildPolygonGeometry(polygonVertices, spacing, depth);
    } catch { return; }

    const { bounds } = geom;
    const pad = 20;
    const W = 400, H = 400;
    const scaleX = (W - 2 * pad) / (bounds.maxX - bounds.minX || 1);
    const scaleY = (H - 2 * pad) / (bounds.maxY - bounds.minY || 1);
    const scale = Math.min(scaleX, scaleY);
    const toSvgX = x => pad + (x - bounds.minX) * scale;
    const toSvgY = y => H - pad - (y - bounds.minY) * scale;

    const conductorLines = geom.conductors.map(c =>
      `<line x1="${toSvgX(c.x1).toFixed(1)}" y1="${toSvgY(c.y1).toFixed(1)}" x2="${toSvgX(c.x2).toFixed(1)}" y2="${toSvgY(c.y2).toFixed(1)}" stroke="var(--color-accent)" stroke-width="1.5" opacity="0.7"/>`
    ).join('');

    const perimPoints = polygonVertices.map(v => `${toSvgX(v.x).toFixed(1)},${toSvgY(v.y).toFixed(1)}`).join(' ');
    const vertexCircles = polygonVertices.map((v, i) =>
      `<circle cx="${toSvgX(v.x).toFixed(1)}" cy="${toSvgY(v.y).toFixed(1)}" r="4" fill="var(--color-accent)" aria-label="Vertex ${i+1} (${v.x}, ${v.y})"/>`
    ).join('');

    svgEl.innerHTML = `
      <rect width="${W}" height="${H}" fill="var(--color-surface)" rx="4"/>
      ${conductorLines}
      <polygon points="${perimPoints}" fill="none" stroke="var(--color-text)" stroke-width="2"/>
      ${vertexCircles}
    `;

    const summary = document.getElementById('irr-geometry-summary');
    if (summary) {
      summary.textContent = `Area: ${geom.area.toFixed(1)} m² | Perimeter: ${geom.perimeter.toFixed(1)} m | Conductors: ${geom.conductors.length} segments | Total length: ${geom.totalConductorLength.toFixed(1)} m`;
    }
  }

  document.getElementById('polygon-add-vertex-btn')?.addEventListener('click', () => {
    const last = polygonVertices[polygonVertices.length - 1] || { x: 0, y: 0 };
    polygonVertices.push({ x: last.x + 5, y: last.y });
    handleFormStateChange();
    renderPolygonTable();
    updatePolygonPreview();
  });

  ['irr-spacing-x', 'irr-spacing-y', 'irr-depth'].forEach(id => {
    ['input', 'change'].forEach(eventName => document.getElementById(id)?.addEventListener(eventName, () => {
      handleFormStateChange();
      updatePolygonPreview();
    }));
  });

  irregularRunInputIds.filter(id => !['irr-spacing-x', 'irr-spacing-y', 'irr-depth'].includes(id))
    .forEach(id => ['input', 'change'].forEach(eventName => document.getElementById(id)
      ?.addEventListener(eventName, handleFormStateChange)));

  document.getElementById('irregular-analyze-btn')?.addEventListener('click', async () => {
    if (!syncPolygonFromTable()) {
      showAlertModal('Irregular Grid', 'Every polygon vertex needs finite X and Y coordinates.');
      return;
    }
    if (polygonVertices.length < 3) {
      showAlertModal('Irregular Grid', 'At least 3 polygon vertices required.');
      return;
    }
    try {
      const requiredNumber = (id, label, minimum = 0) => {
        const raw = String(document.getElementById(id)?.value ?? '').trim();
        const value = Number(raw);
        if (!raw || !Number.isFinite(value) || value <= minimum) throw new Error(`${label} is required and must be greater than ${minimum}.`);
        return value;
      };
      if (polygonVertices.some(vertex => !Number.isFinite(vertex.x) || !Number.isFinite(vertex.y))) {
        throw new Error('Every irregular-grid polygon vertex must have finite X and Y coordinates.');
      }
      const params = {
        vertices: polygonVertices,
        spacingX: requiredNumber('irr-spacing-x', 'Mesh spacing X'),
        spacingY: requiredNumber('irr-spacing-y', 'Mesh spacing Y'),
        h: requiredNumber('irr-depth', 'Burial depth'),
        d: requiredNumber('irr-diameter', 'Conductor diameter'),
        rho: requiredNumber('irr-rho', 'Soil resistivity'),
        Ig: requiredNumber('irr-current', 'Maximum grid current'),
        tf: requiredNumber('irr-tf', 'Fault duration'),
        bw: requiredNumber('irr-bw', 'Body weight'),
      };
      handleFormStateChange();
      const runContext = captureGroundRunContext('irregular');
      const runToken = ++runSequence;
      const useFit = document.getElementById('irr-soil-source')?.value === 'fitted' && soilFitResult;
      irregularGridResult = await analyzeIrregularGrid(params, useFit ? soilFitResult : null);
      if (runToken !== runSequence) return;
      latestAnalysisResult = irregularGridResult;
      latestRunContext = runContext;
      latestRunProvenance = buildStudyProvenance('groundGrid', irregularGridResult, runContext, {
        validity: 'evaluated',
      });
      renderIrrResults(irregularGridResult, params.rho);
      document.dispatchEvent(new CustomEvent('ctr:study-ephemeral-complete', {
        detail: { href: 'groundgrid.html' },
      }));
    } catch (err) {
      showAlertModal('Irregular Grid Error', err.message);
    }
  });

  /** Offer the fitted soil only once there is a fit; the entered value stays the default. */
  function updateIrregularSoilChoice() {
    const fittedOption = document.querySelector('#irr-soil-source option[value="fitted"]');
    if (!fittedOption) return;
    fittedOption.disabled = !soilFitResult;
    fittedOption.textContent = soilFitResult
      ? `Fitted two-layer soil (${soilFitResult.rho1.toFixed(0)} over ${soilFitResult.rho2.toFixed(0)} Ω·m)`
      : 'Fitted two-layer soil (run the fit on the Soil Model tab first)';
  }

  function renderIrrResults(r, enteredRho) {
    const kpiRow = document.getElementById('irr-kpi-row');
    if (!kpiRow) return;
    const soilNote = document.getElementById('irr-soil-used');
    if (soilNote) {
      const fitted = soilFitResult ? twoLayerEffectiveRho(soilFitResult, r.polygonArea) : null;
      let text = `Soil resistivity used: ${r.effectiveRho.toFixed(0)} Ω·m, `
        + (r.usedTwoLayer ? `from the fitted soil model (entered: ${enteredRho.toFixed(0)} Ω·m).` : 'as entered.');
      if (!r.usedTwoLayer && fitted > enteredRho) {
        text += ` The fitted soil model gives ${fitted.toFixed(0)} Ω·m for this grid, which would raise every voltage. Check which one applies.`;
      } else if (r.usedTwoLayer && enteredRho > r.effectiveRho) {
        text += ' The entered value is higher and would raise every voltage. Check which one applies.';
      }
      soilNote.textContent = text;
    }
    const touchPct = (r.Em / r.Etouch * 100).toFixed(0);
    const stepPct = (r.Es / r.Estep * 100).toFixed(0);
    kpiRow.innerHTML = `
      <article class="groundgrid-kpi-card groundgrid-kpi-card--${r.touchSafe ? 'pass' : 'fail'}">
        <span>Touch Voltage</span><strong>${r.Em.toFixed(1)} V</strong>
        <small>Limit ${r.Etouch.toFixed(1)} V (${touchPct}% utilisation)</small>
      </article>
      <article class="groundgrid-kpi-card groundgrid-kpi-card--${r.stepSafe ? 'pass' : 'fail'}">
        <span>Step Voltage</span><strong>${r.Es.toFixed(1)} V</strong>
        <small>Limit ${r.Estep.toFixed(1)} V (${stepPct}% utilisation)</small>
      </article>
      <article class="groundgrid-kpi-card">
        <span>GPR</span><strong>${r.GPR.toFixed(1)} V</strong>
        <small>Rg = ${r.Rg.toFixed(4)} Ω</small>
      </article>
      <article class="groundgrid-kpi-card">
        <span>Area</span><strong>${r.polygonArea.toFixed(1)} m²</strong>
        <small>L = ${r.effectiveLength.toFixed(1)} m total</small>
      </article>`;
    document.getElementById('irr-results').hidden = false;
  }

  addDefaultPolygon();

  // ---------------------------------------------------------------------------
  // Hazard Map Tab
  // ---------------------------------------------------------------------------
  let hazardMapData = null;

  document.getElementById('hazard-generate-btn')?.addEventListener('click', () => {
    if (!latestAnalysisResult) {
      showAlertModal('Hazard Map', 'Run IEEE 80 Screening or Irregular Grid analysis first.');
      return;
    }
    const resolution = parseInt(document.getElementById('hazard-resolution')?.value, 10) || 40;
    const r = latestAnalysisResult;

    let geom;
    if (r.isIrregular && polygonVertices.length >= 3) {
      const spacingX = parseFloat(document.getElementById('irr-spacing-x')?.value) || 3;
      const spacingY = parseFloat(document.getElementById('irr-spacing-y')?.value) || 3;
      const depth = parseFloat(document.getElementById('irr-depth')?.value) || 0.5;
      geom = buildPolygonGeometry(polygonVertices, { x: spacingX, y: spacingY }, depth);
    } else {
      const imperial = getUnits() === 'imperial';
      const lx = imperial ? ftToM(getNum('grid-lx')) : getNum('grid-lx');
      const ly = imperial ? ftToM(getNum('grid-ly')) : getNum('grid-ly');
      const nx = getInt('nx'), ny = getInt('ny');
      const depth = imperial ? ftToM(getNum('burial-depth')) : getNum('burial-depth');
      geom = buildRectangularGeometry(lx, ly, nx, ny, depth);
    }

    const cellSize = Math.max(geom.bounds.maxX - geom.bounds.minX,
                              geom.bounds.maxY - geom.bounds.minY) / resolution;

    try {
      hazardMapData = buildHazardMap(
        geom,
        r.effectiveRho,
        r.Ig,
        r.Rg,
        r.Etouch,
        r.Estep,
        cellSize
      );
      renderHazardMapSVG(hazardMapData, geom.bounds, document.getElementById('hazard-voltage-type')?.value || 'risk');
      document.getElementById('hazard-legend').hidden = false;
      document.getElementById('hazard-export-btns').hidden = false;
      updateRiskPointsFromHazardMap(hazardMapData);
    } catch (err) {
      showAlertModal('Hazard Map Error', err.message);
    }
  });

  document.getElementById('hazard-voltage-type')?.addEventListener('change', () => {
    if (hazardMapData && latestAnalysisResult) {
      const geom = latestAnalysisResult.isIrregular && polygonVertices.length >= 3
        ? buildPolygonGeometry(polygonVertices, {
            x: parseFloat(document.getElementById('irr-spacing-x')?.value) || 3,
            y: parseFloat(document.getElementById('irr-spacing-y')?.value) || 3,
          }, parseFloat(document.getElementById('irr-depth')?.value) || 0.5)
        : buildRectangularGeometry(
            getNum('grid-lx') * (getUnits() === 'imperial' ? 0.3048 : 1),
            getNum('grid-ly') * (getUnits() === 'imperial' ? 0.3048 : 1),
            getInt('nx'), getInt('ny'),
            getNum('burial-depth') * (getUnits() === 'imperial' ? 0.3048 : 1));
      renderHazardMapSVG(hazardMapData, geom.bounds, document.getElementById('hazard-voltage-type').value);
    }
  });

  function riskColor(riskClass) {
    return { safe: '#2d8a4e', 'touch-risk': '#e6a817', 'step-risk': '#e07010', 'both-risk': '#c0392b' }[riskClass] || '#888';
  }

  function renderHazardMapSVG(cells, bounds, mode) {
    const svgEl = document.getElementById('hazard-map-svg');
    if (!svgEl || !cells.length) return;
    const W = 520, H = 400, pad = 20;
    const plotW = W - 2 * pad, plotH = H - 2 * pad;
    const dx = bounds.maxX - bounds.minX || 1;
    const dy = bounds.maxY - bounds.minY || 1;
    const toSvgX = x => pad + ((x - bounds.minX) / dx) * plotW;
    const toSvgY = y => H - pad - ((y - bounds.minY) / dy) * plotH;

    const xs = [...new Set(cells.map(c => c.x))].sort((a, b) => a - b);
    const ys = [...new Set(cells.map(c => c.y))].sort((a, b) => a - b);
    const cellW = xs.length > 1 ? (toSvgX(xs[1]) - toSvgX(xs[0])) : plotW;
    const cellH = ys.length > 1 ? Math.abs(toSvgY(ys[1]) - toSvgY(ys[0])) : plotH;

    let maxVal = 1;
    if (mode !== 'risk') {
      maxVal = Math.max(...cells.map(c => mode === 'touch' ? c.touchV : c.stepV), 1);
    }

    function cellColor(c) {
      if (mode === 'risk') return riskColor(c.riskClass);
      const val = mode === 'touch' ? c.touchV : c.stepV;
      const frac = Math.min(val / maxVal, 1);
      const r = Math.round(frac * 200);
      const g = Math.round((1 - frac) * 150);
      return `rgb(${r},${g},50)`;
    }

    const rects = cells.map(c => {
      const sx = toSvgX(c.x) - cellW / 2;
      const sy = toSvgY(c.y) - cellH / 2;
      return `<rect x="${sx.toFixed(1)}" y="${sy.toFixed(1)}" width="${Math.abs(cellW).toFixed(1)}" height="${Math.abs(cellH).toFixed(1)}" fill="${cellColor(c)}" opacity="0.85"/>`;
    }).join('');

    svgEl.innerHTML = `
      <rect width="${W}" height="${H}" fill="var(--color-surface)"/>
      ${rects}
      <rect x="${pad}" y="${pad}" width="${plotW}" height="${plotH}" fill="none" stroke="var(--color-muted)" stroke-width="1"/>
    `;
  }

  document.getElementById('hazard-export-svg-btn')?.addEventListener('click', () => {
    const svgEl = document.getElementById('hazard-map-svg');
    if (!svgEl) return;
    const serialized = new XMLSerializer().serializeToString(svgEl);
    const blob = new Blob(['<?xml version="1.0" encoding="UTF-8"?>\n' + serialized], { type: 'image/svg+xml' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'ground-grid-hazard-map.svg';
    a.click();
    URL.revokeObjectURL(a.href);
  });

  document.getElementById('hazard-export-png-btn')?.addEventListener('click', () => {
    const svgEl = document.getElementById('hazard-map-svg');
    if (!svgEl) return;
    const serialized = new XMLSerializer().serializeToString(svgEl);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = 520; canvas.height = 400;
      canvas.getContext('2d').drawImage(img, 0, 0);
      const a = document.createElement('a');
      a.href = canvas.toDataURL('image/png');
      a.download = 'ground-grid-hazard-map.png';
      a.click();
    };
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(serialized);
  });

  // ---------------------------------------------------------------------------
  // Risk Points Tab
  // ---------------------------------------------------------------------------
  let userRiskPoints = [];

  function updateRiskPointsFromHazardMap(cells) {
    if (!cells || !cells.length || !latestAnalysisResult) return;
    const r = latestAnalysisResult;
    const autoPoints = evaluateRiskPoints(
      [{ id: 'auto-touch', label: 'Max Touch Area', x: cells.reduce((a, c) => c.touchV > a.touchV ? c : a).x, y: cells.reduce((a, c) => c.touchV > a.touchV ? c : a).y },
       { id: 'auto-step',  label: 'Max Step Area',  x: cells.reduce((a, c) => c.stepV  > a.stepV  ? c : a).x, y: cells.reduce((a, c) => c.stepV  > a.stepV  ? c : a).y }],
      cells, r.Etouch, r.Estep
    );
    renderRiskTable([...autoPoints, ...userRiskPoints], r);
  }

  function renderRiskTable(points, r) {
    const tbody = document.getElementById('risk-points-body');
    if (!tbody) return;
    if (!points.length) {
      tbody.innerHTML = '<tr><td colspan="9" class="table-empty-state">No risk points defined. Generate Hazard Map or add inspection points.</td></tr>';
      return;
    }
    const rowClass = rc => ({ safe: 'result-safe', 'touch-risk': 'result-review', 'step-risk': 'result-review', 'both-risk': 'result-fail' }[rc] || '');
    tbody.innerHTML = points.map((p, i) => `
      <tr class="${rowClass(p.riskClass)}">
        <td>${escapeHtml(p.label)}</td>
        <td>${p.x.toFixed(1)}</td>
        <td>${p.y.toFixed(1)}</td>
        <td>${p.touchV?.toFixed(1) ?? '--'} V</td>
        <td>${p.stepV?.toFixed(1) ?? '--'} V</td>
        <td>${p.touchMarginPct?.toFixed(0) ?? '--'}%</td>
        <td>${p.stepMarginPct?.toFixed(0) ?? '--'}%</td>
        <td>${p.riskClass || '--'}</td>
        <td>${p.id?.startsWith('auto-') ? '' : `<button type="button" class="rp-del btn btn--small" data-rpi="${i}" aria-label="Delete ${escapeHtml(p.label)}">×</button>`}</td>
      </tr>`).join('');

    tbody.querySelectorAll('.rp-del').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = parseInt(btn.dataset.rpi, 10);
        userRiskPoints = userRiskPoints.filter((_, j) => j !== idx - 2); // offset by 2 auto rows
        if (hazardMapData) updateRiskPointsFromHazardMap(hazardMapData);
      });
    });
  }

  document.getElementById('add-risk-point-btn')?.addEventListener('click', () => {
    document.getElementById('add-risk-point-form').hidden = false;
  });

  document.getElementById('rp-cancel-btn')?.addEventListener('click', () => {
    document.getElementById('add-risk-point-form').hidden = true;
  });

  document.getElementById('rp-add-confirm-btn')?.addEventListener('click', () => {
    const label = document.getElementById('rp-label')?.value?.trim();
    const x = parseFloat(document.getElementById('rp-x')?.value);
    const y = parseFloat(document.getElementById('rp-y')?.value);
    if (!label || !Number.isFinite(x) || !Number.isFinite(y)) return;
    userRiskPoints.push({ id: `user-${Date.now()}`, label, x, y });
    document.getElementById('add-risk-point-form').hidden = true;
    if (hazardMapData && latestAnalysisResult) {
      updateRiskPointsFromHazardMap(hazardMapData);
    } else if (latestAnalysisResult) {
      renderRiskTable(userRiskPoints, latestAnalysisResult);
    }
  });

  document.getElementById('export-risk-csv-btn')?.addEventListener('click', () => {
    const tbody = document.getElementById('risk-points-body');
    if (!tbody) return;
    const rows = Array.from(tbody.querySelectorAll('tr:not(.table-empty-state tr)'));
    const lines = ['Label,X (m),Y (m),Touch V,Step V,Touch Margin %,Step Margin %,Risk Class'];
    rows.forEach(tr => {
      const cells = Array.from(tr.querySelectorAll('td'));
      if (cells.length >= 8) {
        lines.push(cells.slice(0, 8).map(td => `"${td.textContent.trim().replace(/"/g, '""')}"`).join(','));
      }
    });
    lines.push('# Lifecycle,Value');
    const assessedRun = getGroundLifecycleAssessment();
    const assessment = assessedRun ? {
      ...assessedRun,
      label: assessedRun.eligible
        ? 'Current in-memory run'
        : `In-memory run withheld (${assessedRun.reasons.join(', ') || 'freshness not verified'})`,
    } : {
      validity: { state: 'unevaluated' },
      freshness: 'unknown',
      eligible: false,
      label: 'In-memory run withheld (missing run context)',
      reasons: ['missing_run_context'],
    };
    lines.push(...Object.entries(studyExportMetadata(latestAnalysisResult || {}, { assessment }))
      .map(([key, value]) => `${key},"${String(value ?? '').replace(/"/g, '""')}"`));
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'ground-grid-risk-points.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  });
});
