import {
  runBessHazardStudy,
  EXPOSURE_TYPES,
  SPREAD_SCREEN_MIN,
  withCurrentScreening,
} from '../../analysis/bessHazard.mjs';
import { getStudies, getStudyAssessments, getEquipment, getSiteProjectMeta, captureStudyRunContext, hasNamedProjectContext } from '../../dataStore.mjs';
import { saveShownStudy } from '../saveShownStudy.mjs';
import { initStudyApprovalPanel } from '../components/studyApproval.js';
import { escapeHtml } from '../htmlUtils.mjs';
import { describeStudyAnswer } from '../../analysis/studyAnswers.mjs';
import '../../analysis/answers/equipment.mjs';
import { countOf, nothingChecked } from '../../analysis/answerModel.mjs';
import { separationStatus } from '../../analysis/answers/bessHazardAnswer.mjs';
import { renderAnswer } from '../components/answerStrip.mjs';
import { barChartHtml, statusBadgeHtml } from '../components/resultViz.mjs';
import { clearFieldMessages, showFieldMessages } from '../components/fieldMessage.js';
import { createInputSketch } from '../components/inputSketch.mjs';
import { mountSiteDataStrip } from '../components/siteDataStrip.js';
import { siteFieldsFor } from '../siteFieldMap.mjs';
import { drawBessDistances } from '../safety/bessDistanceSketch.mjs';
import { measured, sayMeasure } from '../safety/measureField.mjs';
import { inUnits, measureHtml, onUnitsChange } from '../units/unitLayer.mjs';
import { studyLifecycleMetadataRows } from '../../analysis/studyExportMetadata.mjs';
import {
  buildBessHazardProjectInputs,
  createStudyInputSnapshot,
  withStudyProvenance,
} from '../../analysis/projectIntegration.mjs';
import { missingValue } from '../../analysis/valueRecord.mjs';
import { showValueSource } from '../components/valueSourceTag.js';
import {
  applyLinkedValue,
  attachProjectSourceBadge,
  bindProjectField,
  renderProjectInputPanel,
} from '../components/projectInputBinding.js';

const SCREEN_WORDS = { pass: 'Above the screening value', warn: 'Close to the screening value', fail: 'Screening alert', na: 'Not checked' };
const screenBadge = status => statusBadgeHtml(status, SCREEN_WORDS[status]);

/** The study names its inputs in its own words. Each message goes under the field it is about. */
const FIELD_OF_ERROR = [
  [/Where the failure stopped/, 'spread-stop'], [/time to the whole rack/, 'rack-spread-min'], [/time to the whole module/, 'module-spread-min'], [/time to the next cell/, 'cell-spread-min'],
  [/capacity/i, 'rated-kwh'], [/chemistry/i, 'chemistry'], [/cells per module/i, 'cells-per-module'], [/modules per rack/i, 'modules-per-rack'],
  [/ambient/i, 'ambient-c'], [/room volume/i, 'volume-m3'], [/P_stat/, 'pstat-kpa'], [/P_red/, 'pred-kpa'], [/K_G/, 'kg-barms'], [/vent area/i, 'provided-vent-m2'],
];

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();
  initStudyApprovalPanel('bessHazard');

  const calculateBtn = document.getElementById('calculate-btn');
  const exportBtn    = document.getElementById('export-btn');
  const addExpBtn    = document.getElementById('add-exposure-btn');
  const projectOverrides = new Set();
  let projectInputModel = null;
  let exposureCount = 0;
  let lastResult = null;

  calculateBtn.addEventListener('click', calculate);
  exportBtn.addEventListener('click', exportCsv);
  addExpBtn.addEventListener('click', () => {
    addExposureRow().querySelector('.exp-label').focus();
    drawNearby();
  });

  function readProjectInputModel() {
    return buildBessHazardProjectInputs({
      equipment: getEquipment(), studies: getStudies(), studyAssessments: getStudyAssessments(), projectMeta: getSiteProjectMeta(),
    });
  }

  function applyProjectInputs(force = false) {
    projectInputModel = readProjectInputModel();
    // The highest ambient comes from the site data strip.
    const fields = {
      ratedKwh: 'rated-kwh', chemistry: 'chemistry', cellsPerModule: 'cells-per-module', modulesPerRack: 'modules-per-rack',
    };
    Object.entries(fields).forEach(([fieldName, id]) => {
      const element = document.getElementById(id);
      const binding = projectInputModel.bindings[fieldName];
      bindProjectField(element, binding, projectOverrides, fieldName);
      if (applyLinkedValue(element, projectInputModel.inputs[fieldName], projectOverrides, fieldName, binding, { force })) {
        attachProjectSourceBadge(element, binding.sourceLabel);
      }
    });
    // Battery Sizing may say only "lithium-ion". Nobody chose one, so none is shown.
    if (projectInputModel.chemistryUnclear && !projectOverrides.has('chemistry')) {
      const element = document.getElementById('chemistry');
      element.value = '';
      showValueSource(element, missingValue('', projectInputModel.chemistryUnclear, 'Battery Sizing', 'battery.html'));
    }
    sketch?.refresh();
  }

  /** Fields that a saved study brought back: linked where they still hold the project's value. */
  function tagRestoredInputs() {
    projectInputModel = readProjectInputModel();
    Object.entries({ ratedKwh: 'rated-kwh', chemistry: 'chemistry', cellsPerModule: 'cells-per-module', modulesPerRack: 'modules-per-rack' }).forEach(([name, id]) => {
      const element = document.getElementById(id);
      if (projectOverrides.has(name) || String(projectInputModel.inputs[name] ?? '') === element.value) {
        applyLinkedValue(element, projectInputModel.inputs[name], projectOverrides, name, projectInputModel.bindings[name]);
      }
    });
  }

  // The drawing of the distances. Its fields follow the rows of the exposure list.
  const nearby = () => Array.from(document.querySelectorAll('.exposure-row')).map(row => ({
    key: `distance${row.dataset.exposureId}`, name: row.querySelector('.exp-label').value.trim(), type: row.querySelector('.exp-type').value,
  }));
  const sketchFields = { kwh: { input: '#rated-kwh', label: 'Total rated capacity', unit: 'kWh' } };
  let sketch = null;

  function drawNearby() {
    Object.keys(sketchFields).filter(key => key !== 'kwh').forEach(key => { delete sketchFields[key]; });
    nearby().forEach(({ key, name }, index) => {
      const input = document.querySelectorAll('.exposure-row')[index].querySelector('.exp-dist');
      sketchFields[key] = measured(input, `Distance to ${name || `item ${index + 1}`}`, 'm', { min: 0 });
    });
    sketch?.destroy();
    sketch = createInputSketch({
      host: document.getElementById('bess-sketch'), title: 'The battery and what stands nearby', fields: sketchFields,
      draw: drawBessDistances({ things: nearby, measure: value => sayMeasure(value, 'm') }),
    });
  }

  projectInputModel = readProjectInputModel();
  if (hasNamedProjectContext()) renderProjectInputPanel({
    container: document.getElementById('bess-project-inputs'),
    title: 'BESS hazard inputs linked to this project',
    bindings: projectInputModel.bindings,
    missing: projectInputModel.missing,
    onRefresh: () => applyProjectInputs(true),
  });

  const site = mountSiteDataStrip({ before: document.getElementById('bess-project-inputs'), fields: siteFieldsFor('bessHazard.html') });

  // Restore previously saved state
  const saved = withCurrentScreening(getStudies().bessHazard);
  if (saved && saved._inputs) {
    (saved.projectLink?.overrides || []).forEach(field => projectOverrides.add(field));
    restoreInputs(saved._inputs);
    site.restored();
    tagRestoredInputs();
    renderResults(saved);
    exportBtn.disabled = false;
  } else {
    applyProjectInputs(false);
  }
  drawNearby();
  onUnitsChange(drawNearby);

  // -------------------------------------------------------------------
  // Exposure table management
  // -------------------------------------------------------------------

  function addExposureRow(defaults = {}) {
    const container = document.getElementById('exposures-container');
    const id = ++exposureCount;

    const row = document.createElement('div');
    row.className = 'field-row-inline exposure-row';
    row.dataset.exposureId = id;

    const typeOptions = EXPOSURE_TYPES.map(t =>
      `<option value="${t.value}"${defaults.type === t.value ? ' selected' : ''}>${escapeHtml(t.label)}</option>`
    ).join('');

    row.innerHTML = `
      <label>Label
        <input type="text" class="exp-label" value="${escapeHtml(defaults.label || '')}" placeholder="e.g. North wall building" aria-label="Exposure label">
      </label>
      <label>Type
        <select class="exp-type" aria-label="Exposure type">${typeOptions}</select>
      </label>
      <label>Distance (m)
        <input type="number" class="exp-dist" data-base-unit="m" value="${defaults.actualDistM ?? ''}" min="0" step="any" aria-label="Actual distance to exposure in metres">
      </label>
      <button type="button" class="btn exp-remove-btn" aria-label="Remove this exposure" title="Remove">✕</button>`;

    row.querySelector('.exp-remove-btn').addEventListener('click', () => {
      row.remove();
      drawNearby();
      container.dispatchEvent(new Event('change', { bubbles: true }));
    });
    row.querySelectorAll('.exp-label,.exp-type').forEach(field => field.addEventListener('change', drawNearby));
    container.appendChild(row);
    return row;
  }

  function readExposures() {
    return Array.from(document.querySelectorAll('.exposure-row')).map(row => ({
      label:       row.querySelector('.exp-label').value.trim(),
      type:        row.querySelector('.exp-type').value,
      // Blank is not entered. It isn't zero, which would be an alert about a building that touches the battery.
      actualDistM: row.querySelector('.exp-dist').value.trim() === '' ? null : Number(row.querySelector('.exp-dist').value),
    })).filter(e => e.actualDistM !== null || e.label);
  }

  // -------------------------------------------------------------------
  // Input reading / restoring
  // -------------------------------------------------------------------

  /** A blank field is null (not given), never zero. */
  function optionalNumber(id) {
    const raw = document.getElementById(id).value.trim();
    return raw === '' ? null : Number(raw);
  }

  function readInputs() {
    return {
      ratedKwh:           parseFloat(document.getElementById('rated-kwh').value),
      chemistry:          document.getElementById('chemistry').value,
      cellsPerModule:     optionalNumber('cells-per-module'),
      modulesPerRack:     optionalNumber('modules-per-rack'),
      spreadStop:         document.getElementById('spread-stop').value,
      cellSpreadMin:      optionalNumber('cell-spread-min'),
      moduleSpreadMin:    optionalNumber('module-spread-min'),
      rackSpreadMin:      optionalNumber('rack-spread-min'),
      ambientC:           parseFloat(document.getElementById('ambient-c').value),
      volumeM3:           parseFloat(document.getElementById('volume-m3').value),
      pstatKpa:           parseFloat(document.getElementById('pstat-kpa').value),
      predKpa:            optionalNumber('pred-kpa'),
      kgBarMs:            optionalNumber('kg-barms'),
      providedVentAreaM2: optionalNumber('provided-vent-m2'),
      exposures:          readExposures(),
    };
  }

  function restoreInputs(inputs) {
    if (!inputs) return;
    // A field that was left blank is saved as null and opens blank, not at the page's starting value.
    const set = (id, val) => { const el = document.getElementById(id); if (el && val !== undefined) el.value = val ?? ''; };
    set('rated-kwh',          inputs.ratedKwh);
    set('chemistry',          inputs.chemistry);
    set('cells-per-module',   inputs.cellsPerModule);
    set('modules-per-rack',   inputs.modulesPerRack);
    set('spread-stop',        inputs.spreadStop);
    set('cell-spread-min',    inputs.cellSpreadMin);
    set('module-spread-min',  inputs.moduleSpreadMin);
    set('rack-spread-min',    inputs.rackSpreadMin);
    set('ambient-c',          inputs.ambientC);
    set('volume-m3',          inputs.volumeM3);
    set('pstat-kpa',          inputs.pstatKpa);
    set('pred-kpa',           inputs.predKpa);
    set('kg-barms',           inputs.kgBarMs);
    set('provided-vent-m2',   inputs.providedVentAreaM2);
    // Restore exposure rows
    const container = document.getElementById('exposures-container');
    container.innerHTML = '';
    exposureCount = 0;
    if (Array.isArray(inputs.exposures)) {
      for (const exp of inputs.exposures) addExposureRow(exp);
    }
  }

  // -------------------------------------------------------------------
  // Calculate
  // -------------------------------------------------------------------

  function showErrors(errors) {
    showFieldMessages(errors.map(text => [document.getElementById(FIELD_OF_ERROR.find(([words]) => words.test(text))?.[1] || 'rated-kwh'), inUnits(text, 'degC kPa m3 m2')]));
  }

  function calculate() {
    applyProjectInputs(false);
    clearFieldMessages();
    const inputs = readInputs();
    const usesBatteryStudy = Object.entries(projectInputModel?.bindings || {}).some(([fieldName, binding]) => (
      !projectOverrides.has(fieldName) && (projectInputModel.inputs[fieldName] ?? null) !== null && binding?.sourcePath?.startsWith('studyResults.batterySizing')
    ));
    const runContext = captureStudyRunContext('bessHazard', {
      inputs,
      options: inputs,
      ...(usesBatteryStudy ? {} : { dependencies: [] }),
    });
    const result = runBessHazardStudy(inputs);
    if (!result.valid) {
      const results = document.getElementById('results');
      results.hidden = false;
      results.innerHTML = '<div id="bess-answer"></div>';
      renderAnswer(document.getElementById('bess-answer'), nothingChecked(`Not worked out. ${countOf(result.errors.length, 'inputs')} above ${result.errors.length === 1 ? 'needs' : 'need'} another look.`));
      exportBtn.disabled = true;
      showErrors(result.errors);
    }

    const snapshot = createStudyInputSnapshot('bessHazard', inputs, projectInputModel.bindings, projectOverrides);
    const toStore = withStudyProvenance({ ...result, _inputs: inputs }, snapshot);
    if (result.valid) {
      renderResults(toStore);
      exportBtn.disabled = false;
      exportBtn.removeAttribute('aria-disabled');
    }
    saveShownStudy('bessHazard', toStore, runContext);
  }

  // -------------------------------------------------------------------
  // Rendering
  // -------------------------------------------------------------------

  /** What the next steps of the answer do on this page. */
  function goTo(action) {
    if (action === 'nearby') { addExposureRow(); drawNearby(); }
    const field = { vent: '#pred-kpa', spread: '#spread-stop', fitted: '#provided-vent-m2', nearby: '.exposure-row:last-child .exp-label' }[action];
    const element = field && document.querySelector(field);
    element?.scrollIntoView({ block: 'center' });
    element?.focus({ preventScroll: true });
  }

  function renderResults(result) {
    if (!result.valid) return;
    lastResult = result;
    const el = document.getElementById('results');
    const { summary, separationChecks, propagation, ventArea, providedVentAreaM2 } = result;
    const ventCalculated = Number.isFinite(ventArea.ventAreaM2);
    const ventStatus = !ventCalculated || !Number.isFinite(providedVentAreaM2) ? 'na' : providedVentAreaM2 < ventArea.ventAreaM2 ? 'fail' : 'pass';
    const spreadStatus = propagation.moduleToRack_min >= SPREAD_SCREEN_MIN ? 'pass' : 'fail';
    const spreadBars = [
      { label: 'To the next cell', value: propagation.cellToCell_min },
      { label: 'Through the first module', value: propagation.cellToModule_min },
      { label: 'From the first module through the rack', value: propagation.moduleToRack_min, limit: SPREAD_SCREEN_MIN, status: spreadStatus, badgeLabel: SCREEN_WORDS[spreadStatus] },
    ].filter(row => Number.isFinite(row.value)).map(row => ({ ...row, valueLabel: `${row.value} min` }));
    const rackTested = Number.isFinite(propagation.moduleToRack_min);
    const metres = value => (Number.isFinite(value) ? measureHtml(value, 'm', { digits: 2 }) : 'Not entered');

    const sepRows = separationChecks.map(check => `
          <tr>
            <th scope="row">${escapeHtml(check.label)}</th>
            <td>${escapeHtml(EXPOSURE_TYPES.find(type => type.value === check.type)?.label || check.type)}</td>
            <td>${screenBadge(separationStatus(check))}</td>
            <td>${metres(check.actualDistM)}</td>
            <td>${metres(check.minDistM)}</td>
          </tr>`).join('') || '<tr><td colspan="5">Nothing nearby was entered, so no distance was checked.</td></tr>';

    el.hidden = false;
    el.innerHTML = `
      <div id="bess-answer"></div>

      <section class="field-group" aria-labelledby="bess-distances-title">
        <h2 id="bess-distances-title">Distances</h2>
        <p class="hint">These distances are generic review triggers, not NFPA 855 clearances. The adopted code, the listing, the UL 9540A report, the protection features and the authority decide what is required.</p>
        <table class="results-table" aria-label="Distances against their review distance">
          <thead><tr><th scope="col">What stands there</th><th scope="col">Type</th><th scope="col">Status</th><th scope="col">Distance</th><th scope="col">Review distance</th></tr></thead>
          <tbody>${sepRows}</tbody>
        </table>
      </section>

      <section class="field-group" aria-labelledby="bess-spread-title">
        <h2 id="bess-spread-title">How a cell failure spreads</h2>
        ${spreadBars.length ? barChartHtml(spreadBars, { unit: 'min', sort: 'none', ariaLabel: 'Tested minutes until the failure has spread' }) : ''}
        ${propagation.stoppedIn ? `<p>In the test the failure stayed in the first ${propagation.stoppedIn}.</p>` : rackTested ? '' : '<p><strong>Incomplete.</strong> Enter the time through the rack, or where the failure stopped, from the UL 9540A report of the maker. There is no built-in time.</p>'}
        <p class="hint">${rackTested ? `The upright line marks the ${SPREAD_SCREEN_MIN} min screening time. ` : ''}A test result holds only for the arrangement that was tested. Check that the cells, modules, racks and gaps of the project are the same.</p>
      </section>

      <section class="field-group" aria-labelledby="bess-vent-title">
        <h2 id="bess-vent-title">Vent area for the room</h2>
        <p class="hint">${ventCalculated ? 'From the Bartknecht K<sub>G</sub> correlation, preliminary only.' : 'Not calculated. The notes below list what is missing.'} The final NFPA 68 design needs gas data of the project and an engineer.</p>
        <table class="results-table" aria-label="Vent area">
          <tbody>
            <tr><th scope="row">Vent area needed (A<sub>v</sub>)</th><td><strong>${ventCalculated ? measureHtml(ventArea.ventAreaM2, 'm2', { digits: 3 }) : 'Not calculated'}</strong></td></tr>
            <tr><th scope="row">Vent area fitted</th><td><strong>${Number.isFinite(providedVentAreaM2) ? measureHtml(providedVentAreaM2, 'm2', { digits: 2 }) : 'Not entered'}</strong> ${screenBadge(ventStatus)}</td></tr>
            <tr><th scope="row">Deflagration index K<sub>G</sub></th><td>${ventArea.kG_barMs == null ? 'Not entered' : `${ventArea.kG_barMs} bar·m/s`}</td></tr>
            <tr><th scope="row">Reduced pressure P<sub>red</sub></th><td>${ventArea.pRed_bar == null ? 'Not entered' : measureHtml(ventArea.pRed_bar * 100, 'kPa', { digits: 1 })}</td></tr>
            <tr><th scope="row">Vent opening pressure P<sub>stat</sub></th><td>${measureHtml(ventArea.pStat_bar * 100, 'kPa', { digits: 1 })}</td></tr>
            <tr><th scope="row">Room volume</th><td>${measureHtml(result.volumeM3, 'm3', { digits: 0 })}</td></tr>
          </tbody>
        </table>
        <p class="hint">NFPA 68 also has rules for where vent panels go: reachable, unobstructed and straight to the outside. Check the panel's mass, movement and path with its maker.</p>
      </section>

      <details class="field-group" open>
        <summary>Notes for the engineer's review (${summary.issues.length})</summary>
        <ul data-units-text="m m2 m3 kPa degC">${summary.issues.map(issue => `<li>${escapeHtml(issue)}</li>`).join('')}</ul>
      </details>`;
    const answerHost = document.getElementById('bess-answer');
    answerHost.dataset.unitsText = 'm m2';
    renderAnswer(answerHost, describeStudyAnswer('bessHazard', result), { onAction: goTo });
  }

  // -------------------------------------------------------------------
  // CSV export
  // -------------------------------------------------------------------

  function exportCsv() {
    const saved = lastResult;
    if (!saved?.valid) return;

    const { separationChecks, propagation, ventArea, providedVentAreaM2, summary, ratedKwh, chemistryName } = saved;
    const rows = [
      ['Section', 'Parameter', 'Value', 'Unit', 'Status'],
      ['System', 'Chemistry', chemistryName, '', ''],
      ['System', 'Rated capacity', ratedKwh, 'kWh', ''],
      ['System', 'Cells per module', saved.cellsPerModule ?? 'Not entered', '', ''],
      ['System', 'Modules per rack', saved.modulesPerRack ?? 'Not entered', '', ''],
      ['System', 'Ambient temperature', saved.ambientC, '°C', ''],
      ['System', 'Room volume', saved.volumeM3, 'm³', ''],
      ['System', 'Screening status', summary.status.toUpperCase(), '', 'Engineering review required'],
    ];

    for (const c of separationChecks) {
      const meetsScreening = c.meetsScreeningDistance ?? c.actualDistM >= c.minDistM;
      rows.push(['Separation', c.label, c.actualDistM ?? 'Not entered', 'm', c.actualDistM == null ? 'NOT CHECKED' : meetsScreening ? 'REVIEW' : 'SCREENING ALERT']);
      rows.push(['Separation', `${c.label} — advisory screening reference`, c.minDistM, 'm', '']);
    }

    rows.push(
      ['Propagation', 'Failure stopped in the test', propagation.stoppedIn ? `In the first ${propagation.stoppedIn}` : 'Not entered', '', ''],
      ['Propagation', 'Cell-to-cell, from the test report', propagation.cellToCell_min ?? 'Not entered', 'min', ''],
      ['Propagation', 'Cell-to-module, from the test report', propagation.cellToModule_min ?? 'Not entered', 'min', ''],
      ['Propagation', 'Module-to-rack, from the test report', propagation.moduleToRack_min ?? 'Not entered', 'min',
        propagation.stoppedIn ? 'REVIEW' : propagation.moduleToRack_min == null ? 'INCOMPLETE' : propagation.moduleToRack_min >= SPREAD_SCREEN_MIN ? 'REVIEW' : 'SCREENING ALERT'],
      ['Vent', 'Screening vent area', ventArea.ventAreaM2 ?? 'Not calculated', 'm²', ''],
      ['Vent', 'Installed vent area', providedVentAreaM2 ?? 'Not entered', 'm²', ventArea.ventAreaM2 == null || providedVentAreaM2 == null ? 'NOT CALCULATED' : providedVentAreaM2 >= ventArea.ventAreaM2 ? 'REVIEW' : 'SCREENING ALERT'],
      ['Vent', 'K_G', ventArea.kG_barMs ?? 'Not entered', 'bar·m/s', ''],
      ['Vent', 'P_red', ventArea.pRed_bar ?? 'Not entered', 'bar', ''],
      ['Vent', 'P_stat', saved.pstatKpa, 'kPa', ''],
    );

    for (const issue of summary.issues) {
      rows.push(['Issues', issue, '', '', '']);
    }
    studyLifecycleMetadataRows(saved, { assessment: getStudyAssessments().bessHazard }).forEach(([key, value]) => rows.push(['Lifecycle', key, value, '', '']));

    const csv = rows.map(r =>
      r.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')
    ).join('\n');

    const blob = new Blob([csv], { type: 'text/csv' });
    const url  = URL.createObjectURL(blob);
    const a_el = Object.assign(document.createElement('a'), {
      href: url, download: 'bess-hazard-screening.csv',
    });
    a_el.click();
    URL.revokeObjectURL(url);
  }
});
