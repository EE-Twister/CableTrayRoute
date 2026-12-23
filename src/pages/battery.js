import { MAKER_DATA_NEEDED, SHORTEST_SCREEN_HOURS, energyScreenCovers, runBatterySizingAnalysis, runtimeCurve } from '../../analysis/batterySizing.mjs';
import { buildBatteryRackLayoutModel } from '../../analysis/batteryRackLayout.mjs';
import { getStudies, getStudyAssessments, getLoads, getDesignBasis, getSiteProjectMeta, captureStudyRunContext, hasNamedProjectContext } from '../../dataStore.mjs';
import { saveShownStudy } from '../saveShownStudy.mjs';
import { initStudyApprovalPanel } from '../components/studyApproval.js';
import {
  buildBatteryProjectInputs,
  createStudyInputSnapshot,
  getStudyStaleness,
  projectLoadRows,
  withStudyProvenance,
} from '../../analysis/projectIntegration.mjs';
import {
  applyLinkedValue,
  bindProjectField,
  renderProjectInputPanel,
  showProjectValueNote,
  staleFieldSentences,
} from '../components/projectInputBinding.js';
import { clearFieldMessages, showFieldMessage, showFieldMessages, showInputError } from '../components/fieldMessage.js';
import { mountChart } from '../components/chartKit.mjs';
import { mountLoadPicker } from '../components/projectLoadPicker.js';
import { reportFieldChanges } from '../components/studyLifecycle.js';
import { startingPeakWords } from '../../analysis/startingPeak.mjs';
import { batteryBuildUp, batteryRuntimeChart, dutySectionChart } from '../sizing/batteryCharts.mjs';
import { showStudyAnswer } from '../sizing/studyAnswerView.mjs';
import { escapeHtml } from '../htmlSafety.mjs';
import { formatMeasure, onUnitsChange } from '../units/unitLayer.mjs';

const CELL_VOLTAGE_DEFAULTS = {
  'lead-acid-agm': 2,
  'lead-acid-flooded': 2,
  'lithium-ion': 3.2,
  'nickel-cadmium': 1.2,
};

/** Racks may stand against a wall, so these two can be 0. */
const WALL_FIELDS = ['rack-rear-clearance-ft', 'rack-side-clearance-ft'];

/** The rack fields without a usable number, with what to enter. @returns {Array<[Element, string]>} */
function wrongRackFields(form) {
  return [...form.querySelectorAll('input[type="number"][id^="rack-"]')].flatMap(field => {
    const value = field.value.trim() ? Number(field.value) : NaN;
    if (WALL_FIELDS.includes(field.id)) return value >= 0 ? [] : [[field, 'Enter a distance, 0 or more.']];
    return value > 0 ? [] : [[field, 'Enter a number above 0.']];
  });
}

const STRING_COLORS = [
  '#2563eb',
  '#0f766e',
  '#b45309',
  '#7c3aed',
  '#dc2626',
  '#0891b2',
  '#4d7c0f',
  '#be185d',
];

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();

  const form = document.getElementById('battery-form');
  const resultsDiv = document.getElementById('results');
  const racksDiv = document.getElementById('battery-racks');
  const chemistrySelect = document.getElementById('chemistry');
  const cellVoltageInput = document.getElementById('rack-cell-voltage-v');
  const sizingMethodSelect = document.getElementById('sizing-method');
  const manufacturerInputs = document.getElementById('manufacturer-duty-cycle-inputs');
  const projectOverrides = new Set();
  let projectInputModel = null;
  let cellVoltageEdited = false;
  let shown = null;
  onUnitsChange(() => { if (shown) renderResults(...shown); });

  initStudyApprovalPanel('batterySizing');

  function syncSizingMethodVisibility() {
    const enabled = sizingMethodSelect?.value === 'manufacturer-duty-cycle';
    if (manufacturerInputs) {
      manufacturerInputs.hidden = !enabled;
      manufacturerInputs.open = enabled;
    }
    // That method sizes the strings with the bus voltage and the cell capacity entered there.
    if (enabled) document.getElementById('rack-layout-inputs').open = true;
  }

  sizingMethodSelect?.addEventListener('change', syncSizingMethodVisibility);
  syncSizingMethodVisibility();

  if (cellVoltageInput && chemistrySelect) {
    cellVoltageInput.addEventListener('input', () => {
      cellVoltageEdited = true;
    });
    chemistrySelect.addEventListener('change', () => {
      if (!cellVoltageEdited) {
        cellVoltageInput.value = CELL_VOLTAGE_DEFAULTS[chemistrySelect.value] || 2;
      }
    });
  }

  const savedStudy = getStudies().batterySizing;
  const picker = mountLoadPicker({
    host: document.getElementById('battery-loads'), name: 'battery', what: 'this UPS',
    loads: projectLoadRows(getLoads()), chosen: savedStudy?.servedLoads?.ids || null,
    onChange: () => {
      ['averageLoadKw', 'peakLoadKw', 'peakStartingKva'].forEach(field => projectOverrides.delete(field));
      applyProjectInputs();
    },
  });

  function readProjectInputModel() {
    picker.update(projectLoadRows(getLoads()));
    return buildBatteryProjectInputs({
      servedLoadIds: picker.chosen(),
      loads: getLoads(),
      studies: getStudies(),
      studyAssessments: getStudyAssessments(),
      designBasis: getDesignBasis(),
      projectMeta: getSiteProjectMeta(),
    });
  }

  function applyProjectInputs(force = false) {
    projectInputModel = readProjectInputModel();
    const fieldIds = {
      systemLabel: 'system-label',
      averageLoadKw: 'avg-load-kw',
      peakLoadKw: 'peak-load-kw',
      peakStartingKva: 'peak-starting-kva',
      runtimeHours: 'runtime-hours',
      ambientTempC: 'ambient-temp-c',
      upsPowerFactor: 'ups-pf',
    };
    Object.entries(fieldIds).forEach(([fieldName, id]) => {
      const element = document.getElementById(id);
      const binding = projectInputModel.bindings[fieldName];
      bindProjectField(element, binding, projectOverrides, fieldName);
      applyLinkedValue(element, projectInputModel.inputs[fieldName], projectOverrides, fieldName, binding, { force });
    });
    showProjectValueNote(document.getElementById('peak-load-kw'), startingPeakWords(projectOverrides.has('peakLoadKw') ? null : projectInputModel.startingPeak));
  }

  projectInputModel = readProjectInputModel();
  if (hasNamedProjectContext()) renderProjectInputPanel({
    container: form,
    title: 'Battery inputs linked to this project',
    bindings: projectInputModel.bindings,
    missing: projectInputModel.missing,
    onRefresh: () => applyProjectInputs(true),
  });

  // --- Restore previous results from project store ---
  const saved = savedStudy;
  if (saved) {
    if (sizingMethodSelect && saved.sizingMethod) {
      sizingMethodSelect.value = saved.sizingMethod;
      syncSizingMethodVisibility();
    }
    restoreManufacturerDutyCycleInputs(saved);
    (saved.projectLink?.overrides || []).forEach(field => projectOverrides.add(field));
    // Older results took the outdoor temperature of the site data. The number stays, as one that this page keeps.
    if (/^siteData\./.test(saved.projectLink?.bindings?.ambientTempC?.sourcePath || '')) projectOverrides.add('ambientTempC');
    const savedFieldIds = {
      systemLabel: 'system-label', averageLoadKw: 'avg-load-kw', peakLoadKw: 'peak-load-kw', peakStartingKva: 'peak-starting-kva',
      runtimeHours: 'runtime-hours', ambientTempC: 'ambient-temp-c', upsPowerFactor: 'ups-pf',
    };
    Object.entries(savedFieldIds).forEach(([fieldName, id]) => {
      if (!projectOverrides.has(fieldName) || saved[fieldName] == null) return;
      const element = document.getElementById(id);
      element.value = saved[fieldName];
      bindProjectField(element, projectInputModel.bindings[fieldName], projectOverrides, fieldName);
    });
    Object.entries(savedFieldIds).forEach(([fieldName, id]) => {
      const sourcePath = saved.projectLink?.bindings?.[fieldName]?.sourcePath;
      if (!sourcePath || String(sourcePath).startsWith('manual.') || projectOverrides.has(fieldName)) return;
      const element = document.getElementById(id);
      if (element) element.dataset.projectLinkedValueAssigned = 'true';
    });
    applyProjectInputs(false);
    restoreManualBatteryInputs(saved);
    renderResults(saved, { saved: true });
    const currentInputs = readFormInputs();
    if (currentInputs) {
      const currentSnapshot = createStudyInputSnapshot('batterySizing', currentInputs, projectInputModel.bindings, projectOverrides);
      reportFieldChanges('batterySizing', staleFieldSentences(getStudyStaleness(saved, currentSnapshot)));
    }
  } else {
    applyProjectInputs(false);
  }

  // --- Form submission ---
  form.addEventListener('submit', e => {
    e.preventDefault();
    clearFieldMessages(form);
    applyProjectInputs(false);
    const inputs = readFormInputs();
    if (!inputs) return;

    let result;
    let runContext;
    try {
      const usesMotorStart = ['peakLoadKw', 'peakStartingKva'].some(field => !projectOverrides.has(field)
        && projectInputModel?.bindings?.[field]?.sourcePath?.startsWith('studyResults.motorStart'));
      runContext = captureStudyRunContext('batterySizing', {
        inputs,
        options: inputs,
        ...(usesMotorStart ? {} : { dependencies: [] }),
      });
      result = runBatterySizingAnalysis(inputs);
      // No bank, no racks to count. What was entered for them stays.
      const rackLayout = result.selectedBankKwh ? buildBatteryRackLayoutModel(result, inputs.rackLayoutInputs) : { inputs: inputs.rackLayoutInputs };
      result.sizingMethod = inputs.sizingMethod;
      result.servedLoads = servedLoads();
      if (usesMotorStart) result.startingPeak = projectInputModel.startingPeak;
      result.startingValues = document.getElementById('ambient-temp-c').dataset.valueState === 'default' ? [`Battery room ${inputs.ambientTempC} °C`] : [];
      result.rackLayoutInputs = rackLayout.inputs;
      result.rackLayoutSummary = rackLayout.summary;
      const snapshot = createStudyInputSnapshot('batterySizing', inputs, projectInputModel.bindings, projectOverrides);
      result = withStudyProvenance(result, snapshot);
    } catch (err) {
      showInputError(err, { title: 'Study not run', form });
      return;
    }

    renderResults(result);
    saveShownStudy('batterySizing', result, runContext);
  });

  // --------------------------------------------------------------------------

  /** Which loads the numbers are for, when they come from the Load List. */
  function servedLoads() {
    const rows = projectLoadRows(getLoads());
    if (projectOverrides.has('averageLoadKw') || !rows.length) return undefined;
    const ids = picker.chosen();
    return { ids, count: ids ? ids.length : rows.length, total: rows.length };
  }

  function readFormInputs() {
    const get = id => document.getElementById(id);
    const getFloat = id => parseFloat(get(id).value);

    const averageLoadKw   = getFloat('avg-load-kw');
    const peakLoadKw      = getFloat('peak-load-kw');
    const peakStartingKva = getFloat('peak-starting-kva') || null;
    const runtimeHours    = getFloat('runtime-hours');
    const chemistry       = get('chemistry').value;
    const ambientTempC    = getFloat('ambient-temp-c');
    const designMarginPct = getFloat('design-margin-pct');
    const upsPowerFactor  = getFloat('ups-pf');
    const systemLabel     = get('system-label').value.trim();
    const rackLayoutInputs = readRackLayoutInputs(get, getFloat);
    const sizingMethod = sizingMethodSelect?.value || 'energy-screen';

    if (!Number.isFinite(averageLoadKw) || averageLoadKw <= 0) {
      showInputError('Average load Pavg (kW) must be greater than zero.', { field: 'avg-load-kw' });
      return null;
    }
    if (!Number.isFinite(peakLoadKw) || peakLoadKw <= 0) {
      showInputError('Peak load Ppeak (kW) must be greater than zero.', { field: 'peak-load-kw' });
      return null;
    }
    if (!Number.isFinite(runtimeHours) || runtimeHours <= 0) {
      showInputError('Required runtime must be greater than zero.');
      return null;
    }
    if (!Number.isFinite(designMarginPct) || designMarginPct < 0) {
      showInputError('Design margin must be ≥ 0%.');
      return null;
    }
    if (!Number.isFinite(upsPowerFactor) || upsPowerFactor <= 0 || upsPowerFactor > 1) {
      showInputError('UPS power factor must be between 0 and 1.0.');
      return null;
    }

    // The answer names what the racks hold, so a blank here must not be drawn with a number that nobody typed.
    if (showFieldMessages(wrongRackFields(form))) return null;

    let manufacturerInputs = {};
    if (sizingMethod === 'manufacturer-duty-cycle') {
      try {
        manufacturerInputs = {
          dutyCyclePeriods: parseDelimitedRows(
            get('duty-cycle-periods').value,
            ['durationMinutes', 'currentA'],
            'Duty cycle'
          ),
          manufacturerDischargeTable: parseDelimitedRows(
            get('manufacturer-discharge-table').value,
            ['durationMinutes', 'ampsPerReferenceCapacity'],
            'Manufacturer discharge table'
          ),
          dischargeTableSource: get('discharge-table-source').value.trim(),
          referenceCapacityAh: getFloat('reference-capacity-ah'),
          endVoltageVPerCell: getFloat('end-voltage-v-per-cell'),
          temperatureCapacityFactor: getFloat('temperature-capacity-factor'),
          endOfLifeCapacityPct: getFloat('end-of-life-capacity-pct'),
        };
      } catch (error) {
        showFieldMessage(get(/^Duty/.test(error.message) ? 'duty-cycle-periods' : 'manufacturer-discharge-table'), error.message, { focus: true });
        return null;
      }
    }

    return {
      systemLabel,
      averageLoadKw,
      peakLoadKw,
      peakStartingKva,
      runtimeHours,
      chemistry,
      ambientTempC,
      designMarginPct,
      upsPowerFactor,
      sizingMethod,
      rackLayoutInputs,
      ...manufacturerInputs,
    };
  }

  function parseDelimitedRows(value, fields, label) {
    const lines = String(value || '')
      .split(/\r?\n/)
      .map(line => line.trim())
      .filter(line => line && !line.startsWith('#'));
    if (lines.length && /[a-z]/i.test(lines[0])) lines.shift();
    if (!lines.length) throw new Error(`${label} must contain at least one numeric row.`);
    return lines.map((line, index) => {
      const values = line.split(/[\s,;\t]+/).filter(Boolean).map(Number);
      if (values.length !== fields.length || values.some(item => !Number.isFinite(item))) {
        throw new Error(`${label} row ${index + 1} must contain ${fields.length} numeric values.`);
      }
      return Object.fromEntries(fields.map((field, fieldIndex) => [field, values[fieldIndex]]));
    });
  }

  function restoreManufacturerDutyCycleInputs(savedResult) {
    const duty = savedResult?.dutyCycleSizing;
    if (!duty) return;
    const setValue = (id, value) => {
      const element = document.getElementById(id);
      if (element && value != null) element.value = value;
    };
    setValue('duty-cycle-periods', (duty.periods || [])
      .map(period => `${period.durationMinutes},${period.currentA}`).join('\n'));
    setValue('manufacturer-discharge-table', (duty.manufacturerDischargeTable || [])
      .map(row => `${row.durationMinutes},${row.ampsPerReferenceCapacity}`).join('\n'));
    setValue('discharge-table-source', savedResult.dischargeTableSource);
    setValue('reference-capacity-ah', duty.referenceCapacityAh);
    setValue('end-voltage-v-per-cell', savedResult.endVoltageVPerCell);
    setValue('temperature-capacity-factor', duty.temperatureCapacityFactor);
    setValue('end-of-life-capacity-pct', duty.endOfLifeCapacityPct);
  }

  function restoreManualBatteryInputs(savedResult) {
    const setValue = (id, value) => {
      const element = document.getElementById(id);
      if (element && value != null) element.value = value;
    };
    const savedWasManual = fieldName => {
      if (projectOverrides.has(fieldName)) return true;
      const sourcePath = savedResult?.projectLink?.bindings?.[fieldName]?.sourcePath;
      return !sourcePath || String(sourcePath).startsWith('manual.');
    };
    setValue('chemistry', savedResult.chemistry);
    if (savedWasManual('ambientTempC')) setValue('ambient-temp-c', savedResult.ambientTempC);
    if (savedWasManual('designMarginPct')) setValue('design-margin-pct', savedResult.designMarginPct);
    if (savedWasManual('runtimeHours')) setValue('runtime-hours', savedResult.runtimeHours);
    const rack = savedResult.rackLayoutInputs || {};
    Object.entries({
      nominalCellVoltageV: 'rack-cell-voltage-v',
      dcBusVoltageV: 'rack-dc-bus-voltage-v',
      cellCapacityAh: 'rack-cell-capacity-ah',
      cellsPerModule: 'rack-cells-per-module',
      modulesPerRack: 'rack-modules-per-rack',
      rackWidthFt: 'rack-width-ft',
      rackDepthFt: 'rack-depth-ft',
      rackHeightFt: 'rack-height-ft',
      racksPerRow: 'rack-racks-per-row',
      frontAisleFt: 'rack-front-aisle-ft',
      rearClearanceFt: 'rack-rear-clearance-ft',
      sideClearanceFt: 'rack-side-clearance-ft',
      rowSpacingFt: 'rack-row-spacing-ft',
    }).forEach(([field, id]) => setValue(id, rack[field]));
    setValue('rack-terminal-side', rack.terminalSide);
    const stringProtection = document.getElementById('rack-string-protection');
    if (stringProtection && rack.includeStringProtection != null) stringProtection.checked = rack.includeStringProtection;
    // The usual voltage of the saved chemistry follows a new chemistry. Another one was typed.
    cellVoltageEdited = rack.nominalCellVoltageV != null && Number(rack.nominalCellVoltageV) !== CELL_VOLTAGE_DEFAULTS[savedResult.chemistry];
  }

  function readRackLayoutInputs(get, getFloat) {
    return {
      dcBusVoltageV: getFloat('rack-dc-bus-voltage-v'),
      nominalCellVoltageV: getFloat('rack-cell-voltage-v'),
      cellCapacityAh: getFloat('rack-cell-capacity-ah'),
      cellsPerModule: getFloat('rack-cells-per-module'),
      modulesPerRack: getFloat('rack-modules-per-rack'),
      rackWidthFt: getFloat('rack-width-ft'),
      rackDepthFt: getFloat('rack-depth-ft'),
      rackHeightFt: getFloat('rack-height-ft'),
      racksPerRow: getFloat('rack-racks-per-row'),
      frontAisleFt: getFloat('rack-front-aisle-ft'),
      rearClearanceFt: getFloat('rack-rear-clearance-ft'),
      sideClearanceFt: getFloat('rack-side-clearance-ft'),
      rowSpacingFt: getFloat('rack-row-spacing-ft'),
      terminalSide: get('rack-terminal-side').value,
      includeStringProtection: get('rack-string-protection').checked,
    };
  }


  function renderResults(r, options = {}) {
    shown = [r, options];
    r = normalizeUpsResult(r);
    drawResults(r);
    showStudyAnswer(document.getElementById('battery-answer'), 'batterySizing', r, { ...options, onAction: openMakerData });
    if (!energyScreenCovers(r)) return;
    const duty = r.sizingMethod === 'manufacturer-duty-cycle';
    (duty ? [['battery-sections', dutySectionChart(r)]] : [['battery-buildup', batteryBuildUp(r)], ['battery-runtime', batteryRuntimeChart(r)]]).forEach(([id, model]) => {
      const host = document.getElementById(id);
      if (host && model) mountChart(host, model);
    });
  }

  function openMakerData() {
    sizingMethodSelect.value = 'manufacturer-duty-cycle';
    sizingMethodSelect.dispatchEvent(new Event('change', { bubbles: true }));
    document.getElementById('duty-cycle-periods').focus();
  }

  /** Under an hour the page has the UPS and what to enter for the battery. */
  function drawUnsizedBattery(r) {
    racksDiv.innerHTML = '';
    const warnings = (Array.isArray(r.warnings) ? r.warnings : []).filter(warning => !String(warning).includes(MAKER_DATA_NEEDED));
    resultsDiv.innerHTML = `
      <section class="results-panel" aria-labelledby="results-heading">
        <h2 id="results-heading" class="sr-only">Battery and UPS size</h2>
        <div id="battery-answer"></div>
        <div class="alert-warn" role="note"><strong>Battery size: Incomplete.</strong>
          The energy screen covers a discharge of ${SHORTEST_SCREEN_HOURS} hour or more. ${escHtml(MAKER_DATA_NEEDED)}</div>
        ${warnings.length ? `<ul class="drc-findings">${warnings.map(warning => `<li class="drc-finding drc-warn"><span class="drc-msg">${escHtml(String(warning))}</span></li>`).join('')}</ul>` : ''}
        <div class="result-group">
          <h3>UPS Sizing</h3>
          <div class="result-row"><span class="result-label">Required UPS kVA</span><span class="result-value">${Number(r.kvaRequired).toFixed(1)} kVA</span></div>
          <div class="result-row"><span class="result-label">Screening standard UPS size</span><span class="result-value"><strong>${formatUpsSelection(r)}</strong></span></div>
        </div>
        <p class="field-hint result-timestamp">Analysis run: ${new Date(r.timestamp).toLocaleString()}</p>
      </section>`;
  }

  function drawResults(r) {
    resultsDiv.innerHTML = '';
    if (!energyScreenCovers(r)) { drawUnsizedBattery(r); return; }

    let rackLayoutModel = null;
    let rackLayoutError = '';
    try {
      rackLayoutModel = buildBatteryRackLayoutModel(r, r.rackLayoutInputs || {});
    } catch (err) {
      rackLayoutError = err.message;
    }

    // The rack drawings take the whole width of the page, under the inputs and the answer.
    racksDiv.innerHTML = rackLayoutModel ? renderRackLayoutSection(rackLayoutModel)
      : `<div class="alert-warn" role="note"><strong>Rack layout unavailable.</strong> ${escHtml(rackLayoutError)}</div>`;

    const warnings = Array.isArray(r.warnings) ? r.warnings : [];
    const warningsHtml = warnings.length
      ? `<ul class="drc-findings">${warnings.map(w =>
          `<li class="drc-finding drc-warn"><span class="drc-msg">${escHtml(String(w))}</span></li>`
        ).join('')}</ul>`
      : '';

    if (r.sizingMethod === 'manufacturer-duty-cycle' && r.dutyCycleSizing) {
      renderManufacturerDutyCycleResults(r, rackLayoutModel, rackLayoutError, warningsHtml);
      return;
    }

    // Runtime curve table rows
    // Worked out again so a study saved before temperature and aging were counted reads the same.
    let runtimePoints = [];
    try {
      runtimePoints = runtimeCurve(r.selectedBankKwh, r.averageLoadKw, r.chemistry, r.ambientTempC);
    } catch {
      // A saved result without these inputs has no curve to show.
    }
    const runtimeRows = runtimePoints.map(pt => {
      const loadFraction = Number(pt?.loadFraction);
      const loadKw = Number(pt?.loadKw);
      const runtimeHours = pt?.runtimeHours;
      if (!Number.isFinite(loadFraction) || !Number.isFinite(loadKw)) return '';
      const highlight = loadFraction === 1.00 ? ' style="font-weight:600"' : '';
      return `<tr${highlight}>
        <td>${Math.round(loadFraction * 100)}%</td>
        <td>${loadKw.toFixed(1)} kW</td>
        <td>${Number.isFinite(runtimeHours) ? `${runtimeHours.toFixed(2)} h` : `Under ${SHORTEST_SCREEN_HOURS} h, needs maker data`}</td>
      </tr>`;
    }).join('');

    // Bank options tags
    const selectedBankKwh = Number(r.selectedBankKwh);
    const bankOptions = Array.isArray(r.bankOptions) ? r.bankOptions : [];
    const bankOptionsHtml = bankOptions.map(s => {
      const bankKwh = Number(s);
      if (!Number.isFinite(bankKwh)) return '';
      return `<span class="tag${bankKwh === selectedBankKwh ? ' tag--primary' : ''}">${bankKwh} kWh</span>`;
    }).join(' ');

    // K_temp status colour
    const tempClass = r.kTempFactor < 0.85
      ? 'result-badge--fail'
      : r.kTempFactor < 0.95
        ? 'result-badge--warn'
        : 'result-badge--pass';

    resultsDiv.innerHTML = `
      <section class="results-panel" aria-labelledby="results-heading">
        <h2 id="results-heading" class="sr-only">Battery and UPS size</h2>
        <div id="battery-answer"></div>
        ${warningsHtml}
        <div class="sizing-charts"><div id="battery-buildup"></div><div id="battery-runtime"></div></div>

        <details class="sizing-details">
        <summary>The working, step by step</summary>
        ${r.systemLabel ? `<p>System: <strong>${escHtml(r.systemLabel)}</strong></p>` : ''}
        <p>Chemistry: <strong>${escHtml(r.chemistryLabel)}</strong>
          &nbsp;|&nbsp; Share of the charge used (DoD): ${Math.round(r.dod * 100)}%
          &nbsp;|&nbsp; Efficiency &eta;: ${Math.round(r.eta * 100)}%
          &nbsp;|&nbsp; Aging factor: ${r.agingFactor}&times;</p>

        <!-- Energy chain -->
        <div class="result-group">
          <h3>Energy needed</h3>
          <div class="result-row">
            <span class="result-label">Net energy required</span>
            <span class="result-value">${r.kwhNet.toFixed(1)} kWh</span>
          </div>
          <p class="field-hint result-formula">
            kWh<sub>net</sub> = ${r.averageLoadKw} kW &times; ${r.runtimeHours} h = ${r.kwhNet.toFixed(1)} kWh
          </p>

          <div class="result-row">
            <span class="result-label">Design capacity (&div; &eta; &times; DoD)</span>
            <span class="result-value">${r.kwhDesign.toFixed(1)} kWh</span>
          </div>
          <p class="field-hint result-formula">
            ${r.kwhNet.toFixed(1)} / (${r.eta} &times; ${r.dod}) = ${r.kwhDesign.toFixed(1)} kWh
          </p>

          <div class="result-row">
            <span class="result-label">Temperature correction
              (K<sub>temp</sub>&nbsp;=&nbsp;${r.kTempFactor})</span>
            <span class="result-value">${r.kwhTempCorrected.toFixed(1)} kWh</span>
          </div>
          <div class="result-badge ${tempClass}" role="status">
            ${r.ambientTempC} &deg;C ambient &rarr; K<sub>temp</sub> = ${r.kTempFactor}
            ${r.kTempFactor < 1.0
              ? ` (the battery gives ${Math.round((1 - r.kTempFactor) * 100)}% less, so ${Math.round((1 / r.kTempFactor - 1) * 100)}% more is needed)`
              : ' (no de-rating at 25 &deg;C)'}
          </div>

          <div class="result-row">
            <span class="result-label">With aging factor (&times;&nbsp;${r.agingFactor})</span>
            <span class="result-value">${r.kwhWithAging.toFixed(1)} kWh</span>
          </div>

          <div class="result-row">
            <span class="result-label">Final with design margin
              (&times;&nbsp;${(1 + r.designMarginPct / 100).toFixed(2)})</span>
            <span class="result-value"><strong>${r.kwhFinal.toFixed(1)} kWh</strong></span>
          </div>
        </div>

        <!-- Bank selection -->
        <div class="result-group">
          <h3>Standard bank sizes</h3>
          <div class="result-row">
            <span class="result-label">Screening bank size</span>
            <span class="result-value"><strong>${r.selectedBankKwh} kWh</strong></span>
          </div>
          ${r.nextLargerKwh
            ? `<div class="result-row">
                <span class="result-label">Next larger standard size</span>
                <span class="result-value">${r.nextLargerKwh} kWh</span>
               </div>`
            : ''}
          <p class="field-hint">Nearby standard sizes: ${bankOptionsHtml}</p>
          ${r.exceedsStandard
            ? `<div class="alert-warn" role="note">
                <strong>Requirement exceeds largest standard size.</strong>
                Multiple parallel battery strings will be required.
               </div>`
            : ''}
        </div>

        <!-- Runtime curve -->
        <div class="result-group">
          <h3>Runtime at other loads (${r.selectedBankKwh} kWh bank, end of life, ${r.ambientTempC} &deg;C)</h3>
          <table class="results-table" aria-label="Runtime at various load levels">
            <thead>
              <tr>
                <th scope="col">Load</th>
                <th scope="col">Power (kW)</th>
                <th scope="col">Runtime (h)</th>
              </tr>
            </thead>
            <tbody>
              ${runtimeRows}
            </tbody>
          </table>
          <p class="field-hint">
            Usable energy = ${r.selectedBankKwh} kWh &times; ${r.dod} DoD &times; ${r.eta} &eta;
            &times; ${r.kTempFactor} K<sub>temp</sub> &divide; ${r.agingFactor} aging
            = ${(r.selectedBankKwh * r.dod * r.eta * r.kTempFactor / r.agingFactor).toFixed(1)} kWh.
            A new bank runs longer.
          </p>
        </div>

        <!-- UPS sizing -->
        <div class="result-group">
          <h3>UPS Sizing</h3>
          <div class="result-row">
            <span class="result-label">Required UPS kVA</span>
            <span class="result-value">${r.kvaRequired.toFixed(1)} kVA</span>
          </div>
          ${r.startingPeak ? `<p class="field-hint">Peak load: ${escapeHtml(startingPeakWords(r.startingPeak))}</p>` : ''}
          <p class="field-hint result-formula">
            ${r.peakStartingKva > r.peakLoadKw / r.upsPowerFactor
    ? `The motor start of ${r.kvaRequired.toFixed(1)} kVA sets it. ${r.peakLoadKw} kW / ${r.upsPowerFactor} PF is less.`
    : `kVA = ${r.peakLoadKw} kW / ${r.upsPowerFactor} PF = ${r.kvaRequired.toFixed(1)} kVA`}
          </p>
          <div class="result-row">
            <span class="result-label">Screening standard UPS size</span>
            <span class="result-value"><strong>${formatUpsSelection(r)}</strong></span>
          </div>
        </div>
        </details>


        <p class="field-hint result-timestamp">Analysis run: ${new Date(r.timestamp).toLocaleString()}</p>
      </section>`;
  }

  function renderManufacturerDutyCycleResults(r, rackLayoutModel, rackLayoutError, warningsHtml) {
    const duty = r.dutyCycleSizing;
    const sectionRows = (duty.sections || []).map(section => {
      const controlling = section.section === duty.controllingSection;
      return `<tr${controlling ? ' style="font-weight:700"' : ''}>
        <td>${section.section}${controlling ? ' (controlling)' : ''}</td>
        <td>${Number(section.endMinutes).toFixed(1)} min</td>
        <td>${Number(section.loadCurrentA).toFixed(1)} A</td>
        <td>${Number(section.rawRequiredCapacityAh).toFixed(1)} Ah</td>
        <td>${Number(section.correctedRequiredCapacityAh).toFixed(1)} Ah</td>
      </tr>`;
    }).join('');
    const controlling = (duty.sections || []).find(section => section.section === duty.controllingSection);
    const contributionRows = (controlling?.contributions || []).map(item => `
      <tr>
        <td>${item.loadStep}</td>
        <td>${Number(item.deltaCurrentA).toFixed(1)} A</td>
        <td>${Number(item.remainingDurationMinutes).toFixed(1)} min</td>
        <td>${Number(item.ratedCurrentA).toFixed(1)} A</td>
        <td>${Number(item.referenceUnitContribution).toFixed(4)}</td>
      </tr>`).join('');

    resultsDiv.innerHTML = `
      <section class="results-panel" aria-labelledby="results-heading">
        <h2 id="results-heading" class="sr-only">Battery and UPS size from the duty cycle</h2>
        <div id="battery-answer"></div>
        ${warningsHtml}
        <div id="battery-sections"></div>
        ${r.systemLabel ? `<p class="field-hint">System: <strong>${escHtml(r.systemLabel)}</strong></p>` : ''}
        <p class="field-hint">
          Basis: <strong>${escHtml(r.standardBasis)}</strong><br>
          Source: <strong>${escHtml(r.dischargeTableSource)}</strong><br>
          End voltage: ${Number(r.endVoltageVPerCell).toFixed(2)} V/cell
          &nbsp;|&nbsp; Reference capacity: ${Number(duty.referenceCapacityAh).toFixed(1)} Ah
        </p>

        <div class="result-group">
          <h3>Duty-Cycle Section Sizing</h3>
          <table class="results-table" aria-label="Battery capacity required by duty-cycle section">
            <thead>
              <tr>
                <th scope="col">Section</th>
                <th scope="col">End time</th>
                <th scope="col">Load</th>
                <th scope="col">Raw capacity</th>
                <th scope="col">Corrected capacity</th>
              </tr>
            </thead>
            <tbody>${sectionRows}</tbody>
          </table>
          <p class="field-hint">
            Correction multiplier = 1 / ${Number(duty.temperatureCapacityFactor).toFixed(3)} temperature factor
            &times; 100 / ${Number(duty.endOfLifeCapacityPct).toFixed(1)}% end-of-life capacity
            &times; ${(1 + Number(duty.designMarginPct) / 100).toFixed(3)} design margin
            = <strong>${Number(duty.correctionMultiplier).toFixed(4)}&times;</strong>.
          </p>
        </div>

        <details class="result-group">
          <summary><strong>Controlling section contribution math</strong></summary>
          <table class="results-table" aria-label="Controlling duty-cycle section contributions">
            <thead>
              <tr>
                <th scope="col">Load step</th>
                <th scope="col">Current change</th>
                <th scope="col">Remaining duration</th>
                <th scope="col">Manufacturer current</th>
                <th scope="col">Reference units</th>
              </tr>
            </thead>
            <tbody>${contributionRows}</tbody>
          </table>
        </details>

        <div class="result-group">
          <h3>Cell / String Selection</h3>
          <div class="result-row">
            <span class="result-label">Minimum corrected capacity</span>
            <span class="result-value"><strong>${Number(duty.requiredCapacityAh).toFixed(1)} Ah</strong></span>
          </div>
          <div class="result-row">
            <span class="result-label">Candidate cell/string capacity</span>
            <span class="result-value">${Number(duty.candidateCellCapacityAh).toFixed(1)} Ah</span>
          </div>
          <div class="result-row">
            <span class="result-label">Required parallel strings</span>
            <span class="result-value"><strong>${duty.requiredParallelStrings}</strong></span>
          </div>
          <div class="result-row">
            <span class="result-label">Installed nominal capacity</span>
            <span class="result-value">${Number(duty.installedCapacityAh).toFixed(1)} Ah / ${Number(duty.installedNominalEnergyKwh).toFixed(1)} kWh</span>
          </div>
        </div>

        <div class="result-group">
          <h3>UPS Sizing</h3>
          <div class="result-row">
            <span class="result-label">Required UPS kVA</span>
            <span class="result-value">${Number(r.kvaRequired).toFixed(1)} kVA</span>
          </div>
          <div class="result-row">
            <span class="result-label">Screening standard UPS size</span>
            <span class="result-value"><strong>${formatUpsSelection(r)}</strong></span>
          </div>
        </div>


        <p class="field-hint result-timestamp">Analysis run: ${new Date(r.timestamp).toLocaleString()}</p>
      </section>`;
  }

  function formatUpsSelection(result) {
    if (result.standardKva == null || result.upsAdequate === false) {
      const maximum = result.upsCatalogMaximum || 1000;
      return `Unavailable (catalog max ${maximum} kVA)`;
    }
    return `${result.standardKva} kVA`;
  }

  function normalizeUpsResult(result) {
    const maximum = Number(result.upsCatalogMaximum || 1000);
    const required = Number(result.kvaRequired);
    const legacyCappedSelection = Number.isFinite(required) && required > maximum;
    if (!legacyCappedSelection) return result;
    const warnings = Array.isArray(result.warnings) ? [...result.warnings] : [];
    if (!warnings.some(w => /no adequate catalog selection/i.test(String(w)))) {
      warnings.push(`Required UPS capacity (${required} kVA) exceeds the largest standard UPS size (${maximum} kVA). No adequate catalog selection is available; obtain an engineered or manufacturer-specific selection.`);
    }
    return {
      ...result,
      standardKva: null,
      upsAdequate: false,
      upsExceedsCatalog: true,
      upsCatalogMaximum: maximum,
      warnings,
    };
  }

  function renderRackLayoutSection(model) {
    const s = model.summary;
    const warningHtml = model.warnings.length
      ? `<ul class="drc-findings battery-layout-warnings">${model.warnings.map(w =>
          `<li class="drc-finding drc-warn"><span class="drc-msg">${escHtml(w)}</span></li>`
        ).join('')}</ul>`
      : '';

    return `
      <div class="result-group battery-rack-layout" aria-label="Battery rack layout and connections">
        <h3>Rack Layout &amp; Connections</h3>
        <div class="battery-rack-summary-grid">
          ${rackFact('Cells / string', s.cellsPerString)}
          ${rackFact('String energy', `${s.stringKwh.toFixed(1)} kWh`)}
          ${rackFact('Parallel strings', s.requiredParallelStrings)}
          ${rackFact('Modules / string', s.modulesPerString)}
          ${rackFact('Battery racks', s.rackCount)}
          ${rackFact('Installed nominal', `${s.installedKwh.toFixed(1)} kWh`)}
        </div>
        <p class="field-hint">
          Layout generated from ${s.dcBusVoltageV} VDC bus, ${s.nominalCellVoltageV} V nominal cells,
          ${s.cellCapacityAh} Ah cells, ${s.modulesPerRack} module slots per rack, and
          ${s.includeStringProtection ? 'string fuse/disconnect callouts enabled' : 'string protection callouts disabled'}.
        </p>
        <div class="battery-rack-view-grid">
          <figure class="battery-rack-view">
            <figcaption>Top View</figcaption>
            ${renderRackTopViewSvg(model)}
          </figure>
          <figure class="battery-rack-view">
            <figcaption>Elevation View</figcaption>
            ${renderRackElevationSvg(model)}
          </figure>
        </div>
        ${renderRackConnectionTable(model)}
        ${warningHtml}
        <p class="field-hint">
          Coordination view only. Confirm rack footprints, seismic anchorage, ventilation clearance,
          disconnect locations, cable ratings, and final cell/module arrangement against manufacturer shop drawings.
        </p>
      </div>`;
  }

  function rackFact(label, value) {
    return `<div><span>${escHtml(label)}</span><strong>${escHtml(value)}</strong></div>`;
  }

  function renderRackTopViewSvg(model) {
    const { topView, racks, strings, inputs } = model;
    const width = 860;
    const scale = Math.max(
      10,
      Math.min(44, (width - 90) / topView.widthFt, (520 - 80) / topView.depthFt)
    );
    const height = Math.max(300, Math.ceil(80 + topView.depthFt * scale));
    const px = value => 40 + value * scale;
    const py = value => 40 + value * scale;
    const terminalAtFront = topView.terminalSide.startsWith('front');

    const rackRects = racks.map(rack => `
      <g class="battery-rack-plan-rack">
        <title>${escHtml(rack.id)}: ${rack.usedModuleSlots}/${inputs.modulesPerRack} module slots used</title>
        <rect x="${px(rack.xFt).toFixed(1)}" y="${py(rack.yFt).toFixed(1)}"
              width="${(rack.widthFt * scale).toFixed(1)}" height="${(rack.depthFt * scale).toFixed(1)}"></rect>
        <text x="${px(rack.xFt + rack.widthFt / 2).toFixed(1)}"
              y="${py(rack.yFt + rack.depthFt / 2).toFixed(1)}"
              text-anchor="middle" dominant-baseline="middle">${escHtml(rack.id)}</text>
        <text x="${px(rack.xFt + rack.widthFt / 2).toFixed(1)}"
              y="${py(rack.yFt + rack.depthFt / 2).toFixed(1) + 15}"
              text-anchor="middle" class="battery-rack-small-label">${rack.usedModuleSlots}/${inputs.modulesPerRack}</text>
      </g>`).join('');

    const stringRoutes = strings.map((string) => {
      const rack = racks.find(item => item.id === string.startRackId) || racks[0];
      if (!rack) return '';
      const startX = rack.xFt + rack.widthFt / 2;
      const startY = terminalAtFront ? rack.yFt : rack.yFt + rack.depthFt;
      const busY = topView.positiveBus.yFt;
      const color = colorForString(string.index);
      const points = [
        `${px(startX).toFixed(1)},${py(startY).toFixed(1)}`,
        `${px(startX).toFixed(1)},${py(busY).toFixed(1)}`,
        `${px(topView.dcBus.xFt).toFixed(1)},${py(busY).toFixed(1)}`,
      ].join(' ');
      return `
        <polyline class="battery-string-route" points="${points}" style="stroke:${color}">
          <title>${escHtml(string.id)} parallel tie to DC bus</title>
        </polyline>`;
    }).join('');

    return `
      <svg id="battery-rack-top-svg" class="battery-rack-svg" viewBox="0 0 ${width} ${height}"
           role="img" aria-labelledby="battery-rack-top-title battery-rack-top-desc">
        <title id="battery-rack-top-title">Battery rack top view</title>
        <desc id="battery-rack-top-desc">Plan view showing rack footprints, aisles, polarity bus, and DC bus connection.</desc>
        <rect x="${px(0).toFixed(1)}" y="${py(0).toFixed(1)}"
              width="${(topView.widthFt * scale).toFixed(1)}" height="${(topView.depthFt * scale).toFixed(1)}"
              class="battery-layout-room"></rect>
        <rect x="${px(0).toFixed(1)}" y="${py(0).toFixed(1)}"
              width="${(topView.widthFt * scale).toFixed(1)}" height="${(inputs.frontAisleFt * scale).toFixed(1)}"
              class="battery-layout-aisle"></rect>
        <text x="${px(topView.widthFt / 2).toFixed(1)}" y="${py(Math.max(0.35, inputs.frontAisleFt / 2)).toFixed(1)}"
              text-anchor="middle" class="battery-rack-small-label">Front aisle ${escHtml(formatMeasure(inputs.frontAisleFt, 'ft'))}</text>
        ${rackRects}
        <line class="battery-bus-line battery-bus-line--positive"
              x1="${px(topView.positiveBus.x1Ft).toFixed(1)}" y1="${py(topView.positiveBus.yFt).toFixed(1)}"
              x2="${px(topView.positiveBus.x2Ft).toFixed(1)}" y2="${py(topView.positiveBus.yFt).toFixed(1)}"></line>
        <line class="battery-bus-line battery-bus-line--negative"
              x1="${px(topView.negativeBus.x1Ft).toFixed(1)}" y1="${py(topView.negativeBus.yFt).toFixed(1)}"
              x2="${px(topView.negativeBus.x2Ft).toFixed(1)}" y2="${py(topView.negativeBus.yFt).toFixed(1)}"></line>
        ${stringRoutes}
        <rect class="battery-dc-bus-box"
              x="${(px(topView.dcBus.xFt) - 34).toFixed(1)}" y="${(py(topView.dcBus.yFt) - 18).toFixed(1)}"
              width="68" height="36" rx="4"></rect>
        <text x="${px(topView.dcBus.xFt).toFixed(1)}" y="${(py(topView.dcBus.yFt) + 4).toFixed(1)}"
              text-anchor="middle" class="battery-dc-bus-label">DC BUS</text>
        <text x="${px(topView.positiveBus.x2Ft).toFixed(1)}" y="${(py(topView.positiveBus.yFt) - 8).toFixed(1)}"
              text-anchor="end" class="battery-polarity-label">+</text>
        <text x="${px(topView.negativeBus.x2Ft).toFixed(1)}" y="${(py(topView.negativeBus.yFt) + 16).toFixed(1)}"
              text-anchor="end" class="battery-polarity-label">-</text>
      </svg>`;
  }

  function renderRackElevationSvg(model) {
    const racks = model.racks;
    const { moduleColumns, moduleRows } = model.elevationView;
    const columns = Math.min(4, Math.max(1, racks.length));
    const rows = Math.ceil(racks.length / columns);
    const width = 900;
    const rackGap = 18;
    const rackWidth = Math.min(132, (width - 80 - rackGap * (columns - 1)) / columns);
    const rackHeight = 235;
    const rowGap = 68;
    const height = 70 + rows * (rackHeight + rowGap);
    const rackDraws = new Map();

    const rackGroups = racks.map((rack, index) => {
      const col = index % columns;
      const row = Math.floor(index / columns);
      const x = 40 + col * (rackWidth + rackGap);
      const y = 38 + row * (rackHeight + rowGap);
      rackDraws.set(rack.id, { x, y, width: rackWidth, height: rackHeight });
      const moduleBySlot = new Map(rack.modules.map(module => [module.slot, module]));
      const modules = Array.from({ length: model.inputs.modulesPerRack }, (_, slotIndex) => {
        const slot = slotIndex + 1;
        const module = moduleBySlot.get(slot);
        const box = moduleSlotBox(slot, x, y, rackWidth, rackHeight, moduleColumns, moduleRows);
        const fill = module ? colorForString(module.stringId) : 'transparent';
        return `
          <rect class="battery-module-slot ${module ? 'is-used' : 'is-empty'}"
                x="${box.x.toFixed(1)}" y="${box.y.toFixed(1)}"
                width="${box.width.toFixed(1)}" height="${box.height.toFixed(1)}"
                style="fill:${fill}">
            <title>${module ? `${module.stringId} module ${module.moduleIndex}, cells ${module.cellStart}-${module.cellEnd}` : `Empty slot ${slot}`}</title>
          </rect>`;
      }).join('');
      return `
        <g class="battery-rack-elevation-rack">
          <rect class="battery-rack-elevation-frame" x="${x.toFixed(1)}" y="${y.toFixed(1)}"
                width="${rackWidth.toFixed(1)}" height="${rackHeight.toFixed(1)}"></rect>
          <text x="${(x + rackWidth / 2).toFixed(1)}" y="${(y + 18).toFixed(1)}"
                text-anchor="middle" class="battery-rack-title">${escHtml(rack.id)}</text>
          ${modules}
          <text x="${(x + rackWidth / 2).toFixed(1)}" y="${(y + rackHeight + 18).toFixed(1)}"
                text-anchor="middle" class="battery-rack-small-label">${rack.usedModuleSlots}/${model.inputs.modulesPerRack} modules</text>
        </g>`;
    }).join('');

    const stringJumpers = model.strings.map((string) => string.rackRanges.map((range) => {
      const rackDraw = rackDraws.get(range.rackId);
      if (!rackDraw) return '';
      const first = moduleSlotBox(range.slotStart, rackDraw.x, rackDraw.y, rackDraw.width, rackDraw.height, moduleColumns, moduleRows);
      const last = moduleSlotBox(range.slotEnd, rackDraw.x, rackDraw.y, rackDraw.width, rackDraw.height, moduleColumns, moduleRows);
      const x = rackDraw.x + rackDraw.width - 6 - ((string.index - 1) % 4) * 4;
      const y1 = Math.min(first.y, last.y) + first.height / 2;
      const y2 = Math.max(first.y, last.y) + last.height / 2;
      const color = colorForString(string.index);
      return `
        <g class="battery-string-jumper">
          <line x1="${x.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x.toFixed(1)}" y2="${y2.toFixed(1)}" style="stroke:${color}"></line>
          <text x="${(x - 5).toFixed(1)}" y="${Math.max(rackDraw.y + 36, y1 - 4).toFixed(1)}"
                text-anchor="end">${escHtml(string.id)}</text>
        </g>`;
    }).join('')).join('');

    return `
      <svg id="battery-rack-elevation-svg" class="battery-rack-svg" viewBox="0 0 ${width} ${height}"
           role="img" aria-labelledby="battery-rack-elevation-title battery-rack-elevation-desc">
        <title id="battery-rack-elevation-title">Battery rack elevation view</title>
        <desc id="battery-rack-elevation-desc">Front elevation showing rack module slots, string groupings, and series jumper callouts.</desc>
        ${rackGroups}
        ${stringJumpers}
      </svg>`;
  }

  function moduleSlotBox(slot, rackX, rackY, rackWidth, rackHeight, moduleColumns, moduleRows) {
    const gap = 3;
    const padX = 9;
    const topPad = 30;
    const bottomPad = 12;
    const gridWidth = rackWidth - padX * 2;
    const gridHeight = rackHeight - topPad - bottomPad;
    const moduleWidth = (gridWidth - gap * (moduleColumns - 1)) / moduleColumns;
    const moduleHeight = (gridHeight - gap * (moduleRows - 1)) / moduleRows;
    const index = slot - 1;
    const col = index % moduleColumns;
    const row = Math.floor(index / moduleColumns);
    return {
      x: rackX + padX + col * (moduleWidth + gap),
      y: rackY + topPad + row * (moduleHeight + gap),
      width: moduleWidth,
      height: moduleHeight,
    };
  }

  function renderRackConnectionTable(model) {
    const rows = model.connections.map(connection => `
      <tr>
        <td>${escHtml(connection.type)}</td>
        <td>${escHtml(connection.stringId)}</td>
        <td>${escHtml(connection.polarity)}</td>
        <td>${escHtml(connection.from)}</td>
        <td>${escHtml(connection.to)}</td>
        <td>${escHtml(connection.protection)}</td>
        <td>${escHtml(connection.notes)}</td>
      </tr>`).join('');
    return `
      <div class="table-scroll-x">
        <table class="results-table battery-connection-table" aria-label="Battery rack connection schedule">
          <thead>
            <tr>
              <th scope="col">Connection</th>
              <th scope="col">String</th>
              <th scope="col">Polarity</th>
              <th scope="col">From</th>
              <th scope="col">To</th>
              <th scope="col">Protection</th>
              <th scope="col">Rack / module range</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>`;
  }

  function colorForString(value) {
    const index = typeof value === 'number'
      ? value - 1
      : Math.max(0, parseInt(String(value).replace(/\D/g, ''), 10) - 1);
    return STRING_COLORS[index % STRING_COLORS.length];
  }

  function escHtml(str) {
    return String(str ?? '').replace(/[&<>"']/g, c => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
    ));
  }
});
