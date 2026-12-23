import { analyzeGroundGrid, analyzeIrregularGrid } from '../workers/groundGridClient.js';
import { twoLayerEffectiveRho } from '../../analysis/groundGrid.mjs';
import {
  normalizePreviewGeometry,
  MOST_CONDUCTORS,
} from '../groundgridPreviewGeometry.js';
import {
  buildGroundGridRecommendations,
  getGroundGridSafetyMetrics,
} from '../groundgridSafetyPresentation.js';
import { initStudyBasisPanel } from '../components/studyBasis.js';
import { studyExportMetadata, unsavedRunAssessment } from '../../analysis/studyExportMetadata.mjs';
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
  hasNamedProjectContext,
  on as onDataStoreChange,
  STORAGE_KEYS,
} from '../../dataStore.mjs';
import {
  assessStudyResult,
  buildStudyProvenance,
} from '../../analysis/studyLifecycle.mjs';
import { escapeHtml } from '../htmlSafety.mjs';
import { getUnitSystem } from '../../units.js';
import { describeStudyAnswer } from '../../analysis/studyAnswers.mjs';
import '../../analysis/answers/equipment.mjs';
import { nothingChecked } from '../../analysis/answerModel.mjs';
import { missingValue } from '../../analysis/valueRecord.mjs';
import { renderAnswer } from '../components/answerStrip.mjs';
import { clearFieldMessage, clearFieldMessages, showFieldMessage, showInputError } from '../components/fieldMessage.js';
import { mountSiteDataStrip } from '../components/siteDataStrip.js';
import { toMarkup } from '../components/svgKit.mjs';
import { linkFieldsToProject } from '../components/valueSourceTag.js';
import { readProjectValues } from '../projectValues.js';
import { siteFieldsFor } from '../siteFieldMap.mjs';
import { shareHue, shownCheck, voltageScaleNode } from '../safety/groundVoltageScale.mjs';
import { chooseUnits, measure, measureHtml, onUnitsChange, unitLabel } from '../units/unitLayer.mjs';

/** Names that the calculation uses for the fields of the first tab. */
const GRID_FIELDS = { rho: 'soil-rho', gridLx: 'grid-lx', gridLy: 'grid-ly', nx: 'nx', ny: 'ny', h: 'burial-depth', d: 'conductor-diameter', Ig: 'grid-current', tf: 'fault-duration', rhoS: 'surface-rho', hs: 'surface-hs', rodLength: 'rod-length' };
/** Thrown after the message already stands beside its field. */
const FIELD_IS_NAMED = 'A message beside the field says what is wrong.';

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
  const answerHost = document.getElementById('ground-grid-answer');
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

  /** "12.5 ft", or "3.81 m" when the page shows metric. The fields always read in feet and inches. */
  function formatFeet(feet, digits = null) {
    const { value, label } = measure(feet, 'ft');
    return `${value.toFixed(digits ?? (value < 10 ? 2 : 1))} ${label}`;
  }

  function formatSurfaceDepth(inches) {
    const { value, label } = measure(inches, 'in', { other: 'm' });
    return `${value.toFixed(value < 10 ? 2 : 1)} ${label}`;
  }

  /** A table of names and values under a heading. */
  function detailTable(title, rows) {
    return `<h3>${title}</h3><table class="results-table" aria-label="${title}"><tbody>${rows.map(([name, value]) => `<tr><th scope="row">${name}</th><td>${value}</td></tr>`).join('')}</tbody></table>`;
  }

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const svgWidth = 520;
  const svgHeight = 360;
  let latestAnalysisResult = null;
  /** The last result, when it belongs to the grid of the first tab and not to the outline of the second. */
  const rectangularResult = () => (latestAnalysisResult?.isIrregular ? null : latestAnalysisResult);
  let latestRunContext = null;
  let latestRunProvenance = null;
  let runSequence = 0;

  const rectangularRunInputIds = [
    'soil-rho', 'grid-lx', 'grid-ly', 'nx', 'ny',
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
        units: 'imperial', // what the fields hold, whatever unit is on screen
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

  function formatRatio(ratio) {
    if (!Number.isFinite(ratio)) return '--';
    return `${(ratio * 100).toFixed(0)}%`;
  }

  function getPreviewParams() {
    const gridLxInput = getNum('grid-lx');
    const gridLyInput = getNum('grid-ly');
    const burialDepthInput = getNum('burial-depth');
    const hsRaw = getNum('surface-hs') || 0;
    const hsInput = hsRaw / 12; // in to ft, as the burial depth
    const conductorInput = getNum('conductor-diameter');
    const nxInput = getInt('nx');
    const nyInput = getInt('ny');
    const hasRods = document.getElementById('has-rods').checked;
    const rodSpacingXInput = getNum('rod-spacing-x');
    const rodSpacingYInput = getNum('rod-spacing-y');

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

    return { hasRods, ...normalized, hsDisplay: hsRaw };
  }

  function hasSurfaceLayerInput() {
    return (getNum('surface-rho') || 0) > 0 && (getNum('surface-hs') || 0) > 0;
  }

  function renderSafetyDashboard(result = null) {
    renderAnswer(answerHost, result ? describeStudyAnswer('groundGrid', result) : nothingChecked('Not checked yet. Enter the soil, the grid and the fault, then analyze.'), {
      onAction: () => {
        const coach = document.getElementById('ground-grid-coach-title');
        coach.scrollIntoView({ block: 'start' });
        coach.focus({ preventScroll: true });
      },
    });
    renderDesignCoach(result);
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
    hint.textContent = `Current layout: ${params.rodLayout.count} corner/perimeter rods (set interstitial spacing above 0 ${unitLabel('ft')} to add interior rods).`;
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

  const chosenCheck = () => document.getElementById('overlay-check')?.value || 'governing';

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
      const latestMetrics = getGroundGridSafetyMetrics(rectangularResult());
      const share = latestMetrics.hasAnalysis ? shownCheck(rectangularResult(), chosenCheck()).share : 0.55;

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
          // The pattern says where in the grid the voltage is high. Its peak is the voltage that was worked out.
          const intensity = Math.max(0, Math.min(1.2, Math.min(1, 0.18 + (0.62 * localGradient) + (0.22 * edgeBoost)) * share));
          const hue = latestMetrics.hasAnalysis ? shareHue(intensity) : Math.max(150, 210 - (intensity * 60));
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

    drawDimension(svgEl, startX, endY + 24, endX, endY + 24, `Lx = ${formatFeet(params.gridLx)}`);
    drawDimension(svgEl, startX - 24, endY, startX - 24, startY, `Ly = ${formatFeet(params.gridLy)}`, -10);
    drawDimension(svgEl, startX, startY - 18, Math.min(endX, startX + dx), startY - 18, `Sx = ${formatFeet(params.spacingX)}`);
    drawDimension(svgEl, endX + 18, startY, endX + 18, Math.min(endY, startY + dy), `Sy = ${formatFeet(params.spacingY)}`, -10);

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
      overlayText.textContent = rectangularResult() ? shownCheck(rectangularResult(), chosenCheck()).name : 'Pattern, not worked out yet';
      legend.appendChild(overlayText);
    }
    svgEl.appendChild(legend);
    if (showStepOverlay && rectangularResult()) {
      const scale = makeSvg('g');
      scale.innerHTML = toMarkup(voltageScaleNode(shownCheck(rectangularResult(), chosenCheck()), { x: svgWidth - 210, y: 14 }));
      svgEl.appendChild(scale);
    }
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
    const conductorBand = Math.max(4, Math.min(10, (params.conductorDiameter / 12) * depthScale * 6));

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
      drawDimension(svgEl, dimX, conductorY, dimX, rodBottom, `Rod = ${formatFeet(params.rodLength)}`, -10);
    }

    drawDimension(svgEl, left - 24, gradeY, left - 24, conductorY, `h = ${formatFeet(params.burialDepth)}`, -10);
    if (params.hs > 0) {
      drawDimension(svgEl, right + 20, gradeY, right + 20, surfaceBottom, `hs = ${formatSurfaceDepth(params.hsDisplay)}`, -10);
    }

    const gradeLabel = makeSvg('text', { x: left + 4, y: gradeY - 8, class: 'grid-legend-text' });
    gradeLabel.textContent = 'Grade line';
    svgEl.appendChild(gradeLabel);
    const conductorLabel = makeSvg('text', { x: left + 24, y: conductorY - 10, class: 'grid-legend-text' });
    conductorLabel.textContent = `Conductor depth @ ${formatFeet(params.burialDepth)}`;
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
    const summaryText = `Lx: ${formatFeet(params.gridLx, 1)} • Ly: ${formatFeet(params.gridLy, 1)} • `
      + `${params.nx} horizontal runs • ${params.ny} vertical runs • `
      + `Spacing: ${formatFeet(params.spacingX, 1)} (x), ${formatFeet(params.spacingY, 1)} (y)`
      + ` • h: ${formatFeet(params.burialDepth, 2)}`
      + (params.hs > 0 ? ` • hs: ${formatSurfaceDepth(params.hsDisplay)}` : '')
      + (params.hasRods ? ` • Ground rods: ${params.rodLayout.count} (${params.rodLayout.intermediateCount} intermediate)` : '')
      + (params.hasRods && params.rodLayout.axisSpacingX > 0 ? ` • Rod spacing x ≈ ${formatFeet(params.rodLayout.axisSpacingX, 1)}` : '')
      + (params.hasRods && params.rodLayout.axisSpacingY > 0 ? ` • Rod spacing y ≈ ${formatFeet(params.rodLayout.axisSpacingY, 1)}` : '');
    const showStepOverlay = document.getElementById('show-step-overlay')?.checked ?? false;
    const metrics = getGroundGridSafetyMetrics(rectangularResult());
    const overlaySafety = metrics.hasAnalysis
      ? ''
      : ' • The colors show only a pattern until the analysis runs';

    if (previewSummary) {
      previewSummary.textContent = hadInitError
        ? `Some page setup features failed to initialize. Preview is still active. ${summaryText}${showStepOverlay ? overlaySafety : ''}`
        : `${summaryText}${showStepOverlay ? overlaySafety : ''}`;
    } else if (hadInitError) {
      console.error('[groundgrid] #grid-preview-summary not found; preview fallback message unavailable.');
    }
    if (stepOverlayHint) {
      stepOverlayHint.textContent = metrics.hasAnalysis
        ? `The colors show the ${shownCheck(rectangularResult(), chosenCheck()).name.toLowerCase()}. Touch is at ${formatRatio(metrics.touchRatio)} of its limit and step at ${formatRatio(metrics.stepRatio)}. Where in the grid it is high is an estimate from the spacing.`
        : 'The colors show where the voltage tends to be high. Analyze the grid to see how high.';
    }
    updateRodLayoutHint();
  }

  async function calculate() {
    resultsDiv.innerHTML = '';
    clearFieldMessages(form);

    // The fields hold feet and inches; IEEE 80 works in metres.
    const rho = getNum('soil-rho');
    const gridLx = ftToM(getNum('grid-lx'));
    const gridLy = ftToM(getNum('grid-ly'));
    const h = ftToM(getNum('burial-depth'));
    const d = inToM(getNum('conductor-diameter'));
    const rhoS = getNum('surface-rho') || 0;
    const hs = inToM(getNum('surface-hs') || 0);

    const nx = getInt('nx');
    const ny = getInt('ny');
    const Ig = getNum('grid-current');
    const tf = getNum('fault-duration');
    const previewParams = getPreviewParams();
    const hasRods = document.getElementById('has-rods').checked;
    const rodCount = hasRods ? previewParams.rodLayout.count : 0;
    const rodLength = hasRods
      ? ftToM(getNum('rod-length'))
      : 0;
    const bw = parseInt(document.getElementById('body-weight').value, 10);
    const runContext = captureGroundRunContext('rectangular');
    const runToken = ++runSequence;

    let r;
    try {
      Object.entries({ nx, ny }).forEach(([name, count]) => { if (count > MOST_CONDUCTORS) throw new Error(`${name} must be ${MOST_CONDUCTORS} or less`); });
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
      showInputError(err, { title: 'Ground grid not analyzed', form, fields: GRID_FIELDS });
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

    const showLength = metres => measureHtml(metres, 'm', { digits: 1 });
    const verdict = safe => (safe ? '✓ PASS' : '✕ FAIL');
    const rods = r.totalRodLength > 0;
    const section = document.createElement('section');
    section.className = 'results-panel groundgrid-results-detail';
    section.setAttribute('aria-label', 'Ground grid analysis results');
    section.innerHTML = `
      <h2>Calculation detail</h2>
      <p class="field-hint">This page keeps no result. ${hasNamedProjectContext() ? 'Nothing here is saved to the project.' : ''} Print it or write it down before you leave.</p>
      ${r.surfaceLayerWarning ? `<p class="alert-warning" role="alert">${escapeHtml(r.surfaceLayerWarning)}</p>` : ''}
      <table class="results-table">
        <caption>Voltage check</caption>
        <thead><tr><th scope="col">Voltage</th><th scope="col">Worked out (V)</th><th scope="col">Limit (V)</th><th scope="col">Status</th></tr></thead>
        <tbody>
          <tr class="${r.touchSafe ? 'row-pass' : 'row-fail'}"><th scope="row">Touch Voltage, taken as the mesh voltage Em</th><td>${r.Em.toFixed(1)}</td><td>${r.Etouch.toFixed(1)}</td><td>${verdict(r.touchSafe)}</td></tr>
          <tr class="${r.stepSafe ? 'row-pass' : 'row-fail'}"><th scope="row">Step Voltage, Es</th><td>${r.Es.toFixed(1)}</td><td>${r.Estep.toFixed(1)}</td><td>${verdict(r.stepSafe)}</td></tr>
        </tbody>
      </table>
      ${detailTable('Electrical results', [['Grid resistance Rg', `${r.Rg.toFixed(4)} Ω`], ['Ground potential rise (GPR)', `${r.GPR.toFixed(1)} V`]])}
      ${detailTable('Grid parameters', [
        ['Grid Area (A)', measureHtml(r.A, 'm2', { digits: 1 })],
        ['Total Conductor Length (L)', showLength(r.conductorLength)],
        ...(rods ? [['Total Rod Length (ΣLr)', showLength(r.totalRodLength)], ['Effective Buried Length (L + ΣLr)', showLength(r.effectiveLength)], ['Rod Count', r.rodCount]] : []),
        ['Effective n', r.n.toFixed(2)],
        ...(Number.isFinite(r.Lm) && Number.isFinite(r.Ls) ? [['Mesh Length Lm', showLength(r.Lm)], ['Step Length Ls (0.75 L + 0.85 ΣLr)', showLength(r.Ls)]] : []),
        ['Mesh Spacing Km', r.Km.toFixed(3)], ['Step Factor Ks', r.Ks.toFixed(3)], ['Irregularity Ki', r.Ki.toFixed(3)],
        ...(r.Cs < 1 ? [['Surface Factor Cs', r.Cs.toFixed(3)]] : []),
      ])}
      ${r.gprExceedsTouch ? `<p class="alert-warning" role="alert">The ground rises to ${r.GPR.toFixed(0)} V, above the touch limit of ${r.Etouch.toFixed(0)} V. IEEE 80-2013 §17 asks for a check of what can carry that voltage off the site.</p>` : ''}`;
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

  function showActiveUnits() {
    document.querySelectorAll('[data-unit]').forEach(btn => {
      const active = btn.dataset.unit === getUnitSystem();
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
  }

  document.querySelectorAll('[data-unit]').forEach(btn => {
    btn.addEventListener('click', () => chooseUnits(btn.dataset.unit));
  });
  // The result belongs to the same grid in either unit, so it stays.
  onUnitsChange(() => {
    showActiveUnits();
    renderSafetyDashboard(rectangularResult());
    renderGridPreview();
  });

  // ---- values from the project ----
  /** Values that both grids need. They follow the first tab until somebody types over them on the second. */
  const SHARED_FIELDS = { 'soil-rho': ['irr-rho', 1], 'grid-current': ['irr-current', 1], 'fault-duration': ['irr-tf', 1], 'body-weight': ['irr-bw', 1], 'burial-depth': ['irr-depth', 0.3048], 'conductor-diameter': ['irr-diameter', 0.0254] };
  const typedOnSecondTab = new Set();
  Object.entries(SHARED_FIELDS).forEach(([from, [to, factor]]) => {
    const [source, target] = [document.getElementById(from), document.getElementById(to)];
    let copying = false;
    target.addEventListener('input', () => { if (!copying) typedOnSecondTab.add(to); });
    source.addEventListener('input', () => {
      if (typedOnSecondTab.has(to)) return;
      copying = true;
      target.value = source.value === '' ? '' : factor === 1 ? source.value : Number((Number(source.value) * factor).toPrecision(6));
      ['input', 'change'].forEach(type => target.dispatchEvent(new Event(type, { bubbles: true })));
      copying = false;
    });
  });

  mountSiteDataStrip({ before: document.getElementById('gg-site-place'), fields: siteFieldsFor('groundgrid.html') });
  // The strip fills the first tab without an event when the page opens.
  document.getElementById('irr-rho').value = document.getElementById('soil-rho').value;

  const faultPlace = document.getElementById('gg-fault-place');
  function faultFields() {
    if (!faultPlace.value) {
      const none = (unit, what, source, href) => missingValue(unit, `Choose where the fault is to take ${what} from the project, or type it.`, source, href);
      return { 'grid-current': none('A', 'the earth fault current', 'Short Circuit', 'shortCircuit.html'), 'fault-duration': none('s', 'the clearing time', 'Arc Flash', 'arcFlash.html') };
    }
    const at = readProjectValues().location(faultPlace.value);
    return {
      'grid-current': { record: at.earthFaultKA, toField: kA => Math.round(kA * 1000), unit: 'A', whenMissing: 'blank' },
      'fault-duration': { record: at.clearingTimeS, whenMissing: 'blank' },
    };
  }
  function offerPlaces() {
    const places = readProjectValues().locationOptions();
    const chosen = faultPlace.value;
    faultPlace.innerHTML = `<option value="">Type the values</option>${places.map(place => `<option value="${escapeHtml(place.value)}">${escapeHtml(place.label)}</option>`).join('')}`;
    faultPlace.value = places.some(place => place.value === chosen) ? chosen : '';
    document.getElementById('gg-fault-place-row').hidden = !places.length;
  }
  offerPlaces();
  const faultLink = linkFieldsToProject({ fields: faultFields() });
  const sayBasis = () => { document.getElementById('grid-current-basis').hidden = !faultPlace.value || faultLink.records()['grid-current'].state !== 'study'; };
  faultPlace.addEventListener('change', () => {
    faultLink.update(faultFields(), { force: true });
    sayBasis();
  });
  document.getElementById('grid-current').addEventListener('input', sayBasis);
  onDataStoreChange(STORAGE_KEYS.oneLine, offerPlaces);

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

  ['show-step-overlay', 'step-overlay-opacity', 'overlay-check'].forEach(id => {
    const input = document.getElementById(id);
    if (input) {
      input.addEventListener('input', renderGridPreview);
      input.addEventListener('change', renderGridPreview);
    }
  });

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
  /** True while the measurements are the example, or a fit was made from it: then it is nobody's site. */
  let soilIsExample = false;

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
        // One changed number makes it somebody's own list, but only a new fit takes the mark off the old one.
        soilIsExample = false;
        soilMessage('');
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
    const blank = tr => !tr.querySelector('.sm-a').value.trim() && !tr.querySelector('.sm-rho').value.trim();
    const filled = Array.from(tbody.querySelectorAll('tr')).map((tr, index) => (blank(tr) ? null : rows[index])).filter(Boolean);
    if (filled.some(row => !Number.isFinite(row.a) || row.a <= 0 || !Number.isFinite(row.rhoA) || row.rhoA <= 0)) {
      return false;
    }
    soilMeasurements = filled;
    return true;
  }

  const soilMessage = text => {
    const line = document.getElementById('soil-message');
    line.textContent = text;
    line.hidden = !text;
  };
  const BLANK_SOIL_ROWS = [{ a: '', rhoA: '' }, { a: '', rhoA: '' }, { a: '', rhoA: '' }];

  document.getElementById('soil-example-btn')?.addEventListener('click', () => {
    soilMeasurements = [{ a: 1, rhoA: 80 }, { a: 2, rhoA: 95 }, { a: 4, rhoA: 130 }, { a: 8, rhoA: 200 }, { a: 16, rhoA: 310 }];
    soilIsExample = true;
    soilMessage('These five measurements are an example, not your site.');
    handleFormStateChange();
    renderSoilTable();
  });

  document.getElementById('soil-add-row-btn')?.addEventListener('click', () => {
    soilMeasurements = [...document.querySelectorAll('#soil-measurements-body tr')].map(tr => ({ a: tr.querySelector('.sm-a').value, rhoA: tr.querySelector('.sm-rho').value }));
    soilMeasurements.push({ a: '', rhoA: '' });
    handleFormStateChange();
    renderSoilTable();
  });

  document.getElementById('soil-fit-btn')?.addEventListener('click', () => {
    if (!syncSoilMeasurementsFromTable()) {
      soilMessage('Give every measurement a spacing and a resistivity above 0.');
      return;
    }
    if (soilMeasurements.length < 3) {
      soilMessage(`Enter at least 3 measurements. There ${soilMeasurements.length === 1 ? 'is' : 'are'} ${soilMeasurements.length || 'none'} yet.`);
      return;
    }
    try {
      soilFitResult = { ...fitTwoLayerSoil(soilMeasurements), fromExample: soilIsExample };
      soilMessage(soilIsExample ? 'This soil is fitted to the example measurements, not to your site. Enter your own before you use it.' : '');
      handleFormStateChange();
      updateIrregularSoilChoice();
      renderSoilFitResults(soilFitResult);
      renderSoilFitCurve(soilFitResult);
      document.getElementById('soil-fit-results').hidden = false;
      document.getElementById('soil-use-in-analysis-btn').disabled = soilIsExample;
    } catch (err) {
      soilMessage(`The soil could not be fitted. ${err.message}`);
    }
  });

  document.getElementById('soil-use-in-analysis-btn')?.addEventListener('click', () => {
    if (!soilFitResult) return;
    const rhoInput = document.getElementById('soil-rho');
    if (rhoInput) {
      // Use the conservative effective resistivity for the entered grid size rather than ρ1 alone:
      // a more resistive lower layer raises the grid resistance and GPR.
      const lx = ftToM(getNum('grid-lx'));
      const ly = ftToM(getNum('grid-ly'));
      const area = lx > 0 && ly > 0 ? lx * ly : NaN;
      const effective = Number.isFinite(area) ? twoLayerEffectiveRho(soilFitResult, area) : soilFitResult.rho1;
      rhoInput.value = effective.toFixed(1);
      ['input', 'change'].forEach(type => rhoInput.dispatchEvent(new Event(type, { bubbles: true })));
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

  soilMeasurements = [...BLANK_SOIL_ROWS];
  renderSoilTable();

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
    const panel = document.getElementById('gg-panel-grid');
    clearFieldMessages(panel);
    clearFieldMessage(document.getElementById('polygon-add-vertex-btn'));
    if (!syncPolygonFromTable() || polygonVertices.length < 3) {
      showFieldMessage(document.getElementById('polygon-add-vertex-btn'), polygonVertices.length < 3 ? 'A grid needs at least 3 corners.' : 'Give every corner an X and a Y.', { focus: true });
      return;
    }
    try {
      const requiredNumber = (id, label) => {
        const control = document.getElementById(id);
        const value = Number(control.value);
        if (!String(control.value).trim() || !(value > 0)) {
          showFieldMessage(control, `Enter ${label} above 0.`, { focus: true });
          throw new Error(FIELD_IS_NAMED);
        }
        return value;
      };
      const params = {
        vertices: polygonVertices,
        spacingX: requiredNumber('irr-spacing-x', 'a mesh spacing X'),
        spacingY: requiredNumber('irr-spacing-y', 'a mesh spacing Y'),
        h: requiredNumber('irr-depth', 'a burial depth'),
        d: requiredNumber('irr-diameter', 'a conductor diameter'),
        rho: requiredNumber('irr-rho', 'a soil resistivity'),
        Ig: requiredNumber('irr-current', 'a grid current'),
        tf: requiredNumber('irr-tf', 'a fault duration'),
        bw: requiredNumber('irr-bw', 'a body weight'),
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
      if (err.message !== FIELD_IS_NAMED) showInputError(err, { title: 'Grid not checked', form: panel });
    }
  });

  /** Offer the fitted soil only once there is a fit; the entered value stays the default. */
  function updateIrregularSoilChoice() {
    const fittedOption = document.querySelector('#irr-soil-source option[value="fitted"]');
    if (!fittedOption) return;
    fittedOption.disabled = !soilFitResult || soilFitResult.fromExample;
    fittedOption.textContent = soilFitResult
      ? `Fitted two-layer soil (${soilFitResult.rho1.toFixed(0)} over ${soilFitResult.rho2.toFixed(0)} Ω·m${soilFitResult.fromExample ? ', from the example' : ''})`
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
    renderAnswer(document.getElementById('irr-answer'), describeStudyAnswer('groundGrid', r), { heading: 'h4', onAction: () => { switchGGTab('ieee80'); document.getElementById('ground-grid-coach-title').focus(); } });
    kpiRow.innerHTML = `<table class="results-table" aria-label="Irregular grid"><tbody>
      <tr><th scope="row">Area</th><td>${r.polygonArea.toFixed(1)} m²</td></tr>
      <tr><th scope="row">Buried length</th><td>${r.effectiveLength.toFixed(1)} m</td></tr>
      <tr><th scope="row">Grid resistance</th><td>${r.Rg.toFixed(4)} Ω</td></tr></tbody></table>`;
    document.getElementById('irr-results').hidden = false;
  }

  addDefaultPolygon();

  // ---------------------------------------------------------------------------
  // Hazard Map Tab
  // ---------------------------------------------------------------------------
  let hazardMapData = null;

  document.getElementById('hazard-generate-btn')?.addEventListener('click', () => {
    if (!latestAnalysisResult) {
      showFieldMessage(document.getElementById('hazard-generate-btn'), 'Analyze a grid on one of the first tabs before you draw the map.');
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
      const lx = ftToM(getNum('grid-lx'));
      const ly = ftToM(getNum('grid-ly'));
      const nx = getInt('nx'), ny = getInt('ny');
      const depth = ftToM(getNum('burial-depth'));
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
      showFieldMessage(document.getElementById('hazard-generate-btn'), `The map could not be drawn. ${err.message}`);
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
            ftToM(getNum('grid-lx')),
            ftToM(getNum('grid-ly')),
            getInt('nx'), getInt('ny'),
            ftToM(getNum('burial-depth')));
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
    const lines = [`Label,X (${unitLabel('m')}),Y (${unitLabel('m')}),Touch V,Step V,Touch Margin %,Step Margin %,Risk Class`];
    rows.forEach(tr => {
      const cells = Array.from(tr.querySelectorAll('td'));
      if (cells.length >= 8) {
        lines.push(cells.slice(0, 8).map(td => `"${td.textContent.trim().replace(/"/g, '""')}"`).join(','));
      }
    });
    lines.push('# Lifecycle,Value');
    const assessedRun = getGroundLifecycleAssessment();
    const assessment = unsavedRunAssessment(assessedRun);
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
