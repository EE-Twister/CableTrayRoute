import {
  runBusDuctStudy,
  STANDARD_BUSWAY_RATINGS,
  BUSWAY_LIBRARY,
} from './analysis/busDuctSizing.mjs';
import { getStudies, getStudyAssessments, getLoads, getEquipment, getCables, getSiteProjectMeta, getDesignBasis, hasNamedProjectContext, captureStudyRunContext } from './dataStore.mjs';
import { voltageDropLimits } from './analysis/designLimits.mjs';
import { missingValue } from './analysis/valueRecord.mjs';
import { clearFieldMessages, showFieldMessages } from './src/components/fieldMessage.js';
import { createInputSketch } from './src/components/inputSketch.mjs';
import { mountSiteDataStrip } from './src/components/siteDataStrip.js';
import { linkFieldsToProject } from './src/components/valueSourceTag.js';
import { siteFieldsFor } from './src/siteFieldMap.mjs';
import { studiesOfBindings } from './src/quality/usedStudies.mjs';
import { busDuctSketch } from './src/sizing/busDuctSketch.mjs';
import { followSiteStrip, siteStartingValues } from './src/sizing/siteBindings.mjs';
import { showStudyAnswer } from './src/sizing/studyAnswerView.mjs';
import { measureHtml, onUnitsChange } from './src/units/unitLayer.mjs';
import { saveShownStudy } from './src/saveShownStudy.mjs';
import { initStudyApprovalPanel } from './src/components/studyApproval.js';
import { escapeHtml } from './src/htmlUtils.mjs';
import { statusBadgeHtml } from './src/components/resultViz.mjs';
import { studyLifecycleMetadataRows } from './analysis/studyExportMetadata.mjs';
import {
  buildBusDuctProjectInputs,
  buildProjectScopeOptions,
  createStudyInputSnapshot,
  resolveProjectScope,
  withStudyProvenance,
} from './analysis/projectIntegration.mjs';
import {
  applyLinkedValue,
  bindProjectField,
  releaseProjectFields,
  renderProjectScopeSelector,
  showProjectValueNote,
} from './src/components/projectInputBinding.js';

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();
  initStudyApprovalPanel('busDuctSizing');

  const calculateBtn = document.getElementById('calculate-btn');
  const exportBtn    = document.getElementById('export-btn');
  const projectOverrides = new Set();
  const site = mountSiteDataStrip({ before: document.getElementById('site-strip-place'), fields: siteFieldsFor('busdust.html') });
  const sketch = createInputSketch({ host: document.getElementById('busduct-sketch'), ...busDuctSketch });
  onUnitsChange(() => sketch.refresh());
  const projectData = () => ({
    equipment: getEquipment(), loads: getLoads(), cables: getCables(), studies: getStudies(), studyAssessments: getStudyAssessments(),
  });
  const scopeOptions = buildProjectScopeOptions(projectData(), ['load', 'circuit']);
  // With no project open nobody has picked a load yet, so none of the typed ones is taken as the choice.
  const savedLink = getStudies().busDuctSizing?.projectLink;
  let selectedScopeValue = savedLink ? savedLink.scopeValue || '' : hasNamedProjectContext() ? scopeOptions[0]?.value || '' : '';
  const linkedFields = {
    label: 'run-label', phases: 'phases', systemVoltageV: 'system-voltage',
    currentA: 'current-a', lengthFt: 'length-ft', powerFactor: 'power-factor', faultCurrentKA: 'fault-ka',
  };
  let projectInputModel = null;

  calculateBtn.addEventListener('click', calculate);
  exportBtn.addEventListener('click', exportCsv);

  function applyProjectScope(scopeValue = selectedScopeValue, { force = false, fresh = force } = {}) {
    selectedScopeValue = scopeValue;
    if (!scopeValue) {
      projectInputModel = { bindings: releaseProjectFields(linkedFields, projectOverrides) };
      followSiteStrip(site, { ambientC: 'ambientMaxC' }, projectInputModel.bindings, projectOverrides);
      showProjectValueNote(document.getElementById('fault-ka'), '');
      sketch.refresh();
      return;
    }
    const scope = resolveProjectScope(scopeValue, projectData());
    projectInputModel = buildBusDuctProjectInputs(scope, getSiteProjectMeta());
    followSiteStrip(site, { ambientC: 'ambientMaxC' }, projectInputModel.bindings, projectOverrides);
    Object.entries(linkedFields).forEach(([fieldName, id]) => {
      const element = document.getElementById(id);
      const binding = projectInputModel.bindings[fieldName];
      bindProjectField(element, binding, projectOverrides, fieldName);
      // The starting number of the page is no value of the load that was picked: what that load lacks is left blank.
      if (fresh && fieldName !== 'powerFactor' && fieldName !== 'faultCurrentKA') element.dataset.projectLinkedValueAssigned = 'true';
      applyLinkedValue(element, projectInputModel.inputs[fieldName], projectOverrides, fieldName, binding, { force });
    });
    const faultField = document.getElementById('fault-ka');
    showProjectValueNote(faultField, projectOverrides.has('faultCurrentKA') ? '' : projectInputModel.faultNote);
    sketch.refresh();
  }

  const inputSection = calculateBtn.closest('section') || calculateBtn.parentElement;
  if (scopeOptions.length) renderProjectScopeSelector({
    container: inputSection,
    title: 'Which load or cable is this busway for?',
    typed: true,
    options: scopeOptions,
    selectedValue: selectedScopeValue,
    onSelect: applyProjectScope,
  });

  // Restore previously saved state
  const saved = getStudies().busDuctSizing;
  if (saved && saved._inputs) {
    (saved.projectLink?.overrides || []).forEach(field => projectOverrides.add(field));
    restoreInputs(saved._inputs, saved.projectLink);
    const restoredResult = runBusDuctStudy(saved._inputs);
    projectInputModel = buildBusDuctProjectInputs(resolveProjectScope(selectedScopeValue, projectData()), getSiteProjectMeta());
    // Without a load or cable to link to, the saved values are what was typed. Linking put zeros over them.
    if (selectedScopeValue) applyProjectScope(selectedScopeValue);
    renderResults({ ...saved, ...restoredResult, _inputs: saved._inputs }, { saved: true });
    exportBtn.disabled = !restoredResult.valid;
  } else if (selectedScopeValue) {
    applyProjectScope(selectedScopeValue, { fresh: true });
  }
  if (!scopeOptions.length) showNoScope();

  // Product values that no schedule holds: the page starts with an example, and the tag says so.
  linkFieldsToProject({
    fields: {
      'spacing-in': missingValue('in', 'An example. Take it from the data sheet of the busway.'),
      'span-ft': missingValue('ft', 'An example. Take it from the support drawing.'),
    },
    keep: saved?._inputs ? 'all' : [],
  });
  sketch.refresh();

  function showNoScope() {
    const line = document.createElement('p');
    line.className = 'field-hint';
    line.id = 'busduct-no-scope';
    line.textContent = hasNamedProjectContext()
      ? 'Type the values below. Loads from the Load List and cables from the Cable Schedule can be picked here once there are some.'
      : 'Type the values below, or open a project to pick a load or a cable.';
    inputSection.prepend(line);
  }

  // -------------------------------------------------------------------
  // Calculate
  // -------------------------------------------------------------------

  function calculate() {
    if (selectedScopeValue) applyProjectScope(selectedScopeValue);
    else if (!projectInputModel) projectInputModel = { bindings: {} };
    clearFieldMessages(inputSection);
    if (showFieldMessages(wrongFields())) return;
    const inputs = readInputs();
    inputs.voltageDropLimitPct = voltageDropLimits(getDesignBasis()).feeder;
    const runContext = captureStudyRunContext('busDuctSizing', {
      inputs,
      options: inputs,
      // The fault current of Short Circuit or IEC 60909, and the current that Load Flow gives a feeder.
      dependencies: studiesOfBindings(projectInputModel?.bindings, projectOverrides),
    });
    const result = runBusDuctStudy(inputs);

    const snapshot = createStudyInputSnapshot('busDuctSizing', inputs, projectInputModel?.bindings || {}, projectOverrides);
    snapshot.scopeValue = selectedScopeValue;
    const toStore = withStudyProvenance({ ...result, startingValues: siteStartingValues(site, ['ambientMaxC']), _inputs: inputs }, snapshot);
    renderResults(toStore);
    exportBtn.disabled = !result.valid;
    saveShownStudy('busDuctSizing', toStore, runContext);
  }

  // -------------------------------------------------------------------
  // Input reading
  // -------------------------------------------------------------------

  /** Fields that the study would fill with a usual value, or leave out, without a word. The study itself names the others. */
  function wrongFields() {
    const needed = (id, valid, text) => { const field = document.getElementById(id); return field.value.trim() && valid(Number(field.value)) ? [] : [[field, text]]; };
    const optional = (id, text) => (document.getElementById(id).value.trim() ? needed(id, value => value > 0, text) : []);
    return [
      ...needed('power-factor', value => value > 0 && value <= 1, 'Enter a power factor above 0 and up to 1.'),
      ...needed('ambient-c', Number.isFinite, 'Enter the ambient temperature in °C.'),
      ...needed('stacked-runs', value => Number.isInteger(value) && value >= 1, 'Enter how many runs lie together, 1 or more.'),
      ...optional('fault-ka', 'Enter a fault current above 0 kA, or leave it blank.'),
      ...optional('spacing-in', 'Enter a spacing above 0, or leave it blank.'),
      ...optional('span-ft', 'Enter a distance above 0, or leave it blank.'),
    ];
  }

  function readInputs() {
    return {
      label:              document.getElementById('run-label').value.trim() || 'Bus Duct Run',
      material:           document.getElementById('material').value,
      phases:             parseInt(document.getElementById('phases').value, 10),
      systemVoltageV:     parseFloat(document.getElementById('system-voltage').value),
      currentA:           parseFloat(document.getElementById('current-a').value),
      lengthFt:           parseFloat(document.getElementById('length-ft').value),
      powerFactor:        parseFloat(document.getElementById('power-factor').value),
      orientation:        document.getElementById('orientation').value,
      ambientC:           parseFloat(document.getElementById('ambient-c').value),
      stackedRuns:        parseInt(document.getElementById('stacked-runs').value, 10),
      faultCurrentKA:     parseFloat(document.getElementById('fault-ka').value),
      conductorSpacingIn: parseFloat(document.getElementById('spacing-in').value),
      supportSpanFt:      parseFloat(document.getElementById('span-ft').value),
    };
  }

  function restoreInputs(inputs, savedLink = null) {
    if (!inputs) return;
    const set = (id, val) => { const el = document.getElementById(id); if (el && val != null) el.value = val; };
    set('run-label',     inputs.label);
    set('material',      inputs.material);
    set('phases',        inputs.phases);
    set('system-voltage', inputs.systemVoltageV);
    set('current-a',     inputs.currentA);
    set('length-ft',     inputs.lengthFt);
    set('orientation',   inputs.orientation);
    // Before the page had this field, every result was worked out at 0.85.
    set('power-factor',  inputs.powerFactor ?? 0.85);
    if (!String(savedLink?.bindings?.ambientC?.sourcePath || '').startsWith('siteData.') || projectOverrides.has('ambientC')) set('ambient-c', inputs.ambientC);
    site.restored();
    set('stacked-runs',  inputs.stackedRuns);
    set('fault-ka',      inputs.faultCurrentKA);
    set('spacing-in',    inputs.conductorSpacingIn);
    set('span-ft',       inputs.supportSpanFt);
    // A blank saved with the study stays blank. The page's starting value would look like something they entered.
    if ('conductorSpacingIn' in inputs && !(inputs.conductorSpacingIn > 0)) document.getElementById('spacing-in').value = '';
    if ('supportSpanFt' in inputs && !(inputs.supportSpanFt > 0)) document.getElementById('span-ft').value = '';
    // Older versions saved 0 where the project had no fault current.
    if ('faultCurrentKA' in inputs && !(inputs.faultCurrentKA > 0)) document.getElementById('fault-ka').value = '';
    Object.entries(linkedFields).forEach(([fieldName, id]) => {
      const sourcePath = savedLink?.bindings?.[fieldName]?.sourcePath;
      if (sourcePath && !String(sourcePath).startsWith('manual.') && !projectOverrides.has(fieldName)) {
        const element = document.getElementById(id);
        if (element) element.dataset.projectLinkedValueAssigned = 'true';
      }
    });
  }

  // -------------------------------------------------------------------
  // Rendering
  // -------------------------------------------------------------------

  function renderResults(result, options = {}) {
    result = normalizeBuswaySelection(result);
    renderWarnings(result);

    const el = document.getElementById('results');
    if (!result.valid) {
      el.hidden = false;
      el.innerHTML = `<div class="error-msg" role="alert"><strong>Input errors:</strong><ul>${
        result.errors.map(e => `<li>${escapeHtml(e)}</li>`).join('')
      }</ul></div>`;
      return;
    }

    const a  = result.ampacity;
    const sb = result.selectedBusway;
    const vd = result.voltageDrop;
    const fs = result.faultStress;

    const utilClass = a.utilizationPct > 100 ? 'fill-over' : a.utilizationPct > 80 ? 'fill-warn' : 'fill-ok';
    const vdClass   = vd.passNec ? 'fill-ok' : 'fill-over';
    const known = (value, unit) => (value === null || value === undefined ? 'Not entered' : measureHtml(value, unit));
    const spanBadge = fs.spanPass === null
      ? `${statusBadgeHtml('na', 'Not checked')} ${escapeHtml(fs.spanUnchecked || '')}`
      : `<span class="fill-badge ${fs.spanPass ? 'fill-ok' : 'fill-over'}">${fs.spanPass ? '✓ Pass' : '✗ Exceeds max span'}</span>`;
    const adequacyClass = sb.adequate ? 'fill-ok' : 'fill-over';
    const adequacyLabel = sb.adequate
      ? '✓ Adequate after derating'
      : `✗ ${sb.adequacyStatus === 'catalog-exceeded' ? 'No adequate catalog rating' : 'Derated ampacity insufficient'}`;

    el.hidden = false;
    el.innerHTML = `
      <h2>${escapeHtml(result.label)}</h2>
      <div id="busduct-answer" data-units-text="ft"></div>
      <details class="sizing-details">
      <summary>The working: ampacity, voltage drop and fault stress</summary>

      <!-- Ampacity card -->
      <section class="field-group" aria-label="Ampacity results" style="margin-bottom:1.5rem">
        <h3>Preliminary Ampacity Screen</h3>
        <table class="results-table" aria-label="Ampacity summary">
          <tbody>
            <tr>
              <td>Selected busway</td>
              <td><strong>${sb.rating} A ${escapeHtml(sb.material)} busway</strong></td>
              <td><span class="fill-badge ${adequacyClass}">${adequacyLabel}</span><br><span class="fill-badge ${utilClass}">Utilization ${a.utilizationPct}%</span></td>
            </tr>
            <tr><td>Load current</td><td>${a.requestedCurrentA} A</td><td></td></tr>
            <tr><td>Base (rated) ampacity</td><td>${a.baseAmpacity} A</td><td></td></tr>
            <tr><td>Derated ampacity</td><td><strong>${a.deratedAmpacity} A</strong></td><td></td></tr>
            <tr><td>Orientation factor</td><td>${a.orientationFactor.toFixed(2)}</td><td></td></tr>
            <tr><td>Ambient temperature factor</td><td>${a.ambientFactor.toFixed(4)}</td><td></td></tr>
            <tr><td>Stacking factor</td><td>${a.stackingFactor.toFixed(2)}</td><td></td></tr>
            <tr><td>Combined derating factor</td><td><strong>${a.combinedFactor.toFixed(4)}</strong></td><td></td></tr>
            <tr><td>Resistance (selected)</td><td>${measureHtml(sb.rMohmPerFt, 'ohm/kft', { digits: 4 })}</td><td></td></tr>
            <tr><td>Reactance (selected)</td><td>${measureHtml(sb.xMohmPerFt, 'ohm/kft', { digits: 4 })}</td><td></td></tr>
            <tr><td>Weight (indicative, without a neutral)</td><td>${measureHtml(sb.weightLbPerFt, 'lb/ft')}</td><td></td></tr>
          </tbody>
        </table>
        <p class="field-hint">A full neutral and a ground bar can make the duct up to 45% heavier, and a double neutral more. Take the weight for the hangers from the data sheet.</p>
      </section>

      <!-- Voltage drop card -->
      <section class="field-group" aria-label="Voltage drop results" style="margin-bottom:1.5rem">
        <h3>Voltage drop</h3>
        <table class="results-table" aria-label="Voltage drop summary">
          <tbody>
            <tr>
              <td>Voltage drop (%)</td>
              <td><strong>${vd.vdPercent}%</strong></td>
              <td><span class="fill-badge ${vdClass}">${vd.passNec ? `✓ Within ${vd.necThresholdPct}%` : `✗ Above ${vd.necThresholdPct}%`}</span></td>
            </tr>
            <tr><td>Voltage drop (V, L–L)</td><td>${vd.vdLineToLineV} V</td><td></td></tr>
            <tr><td>Voltage drop (V, L–N)</td><td>${vd.vdLineToNeutralV} V</td><td></td></tr>
            <tr><td>Load power factor</td><td>${result.powerFactor ?? 0.85}</td><td></td></tr>
            <tr><td>Total run resistance</td><td>${vd.rOhmTotal} Ω</td><td></td></tr>
            <tr><td>Total run reactance</td><td>${vd.xOhmTotal} Ω</td><td></td></tr>
          </tbody>
        </table>
      </section>

      <!-- Fault stress card -->
      <section class="field-group" aria-label="Fault stress results" style="margin-bottom:1.5rem">
        <h3>Preliminary Bare-Conductor Fault Stress</h3>
        <table class="results-table" aria-label="Fault stress summary">
          <tbody>
            <tr>
              <td>Support span check</td>
              <td>${fs.spanPass === null ? '—' : `${measureHtml(fs.installedSpanFt, 'ft')} installed, at most ${measureHtml(fs.maxSupportSpanFt, 'ft')}`}</td>
              <td>${spanBadge}</td>
            </tr>
            <tr>
              <td>Short-circuit rating</td>
              <td>${fs.faultCurrentKA === null ? 'Not entered' : `${fs.faultCurrentKA} kA available`}</td>
              <td>${statusBadgeHtml('na', 'Not checked')} Compare it with the short-circuit rating on the manufacturer's data sheet.</td>
            </tr>
            <tr><td>Fault current</td><td>${fs.faultCurrentKA === null ? 'Not entered' : `${fs.faultCurrentKA} kA (sym. RMS)`}</td><td></td></tr>
            <tr><td>Conductor spacing</td><td>${known(fs.conductorSpacingIn, 'in')}</td><td></td></tr>
            <tr><td>Force per foot</td><td>${fs.forcePerFt === null ? '—' : measureHtml(fs.forcePerFt, 'lbf/ft', { digits: 1 })}</td><td></td></tr>
            <tr><td>Allowable stress</td><td>${measureHtml(fs.allowableStressPsi, 'psi', { digits: 0 })} (${escapeHtml(sb.material)})</td><td></td></tr>
            <tr><td>Section modulus Z</td><td>${measureHtml(fs.sectionModulusIn3, 'in3')}</td><td></td></tr>
            <tr><td>Max support span (IEEE 605)</td><td>${fs.maxSupportSpanFt === null ? '—' : measureHtml(fs.maxSupportSpanFt, 'ft')}</td><td></td></tr>
          </tbody>
        </table>
        <p class="hint" style="font-size:.8em">Factory-assembled busway enclosures typically withstand higher structural loads than bare conductors alone. Verify the selected product's short-time withstand and support span ratings with the manufacturer.</p>
      </section>
      </details>`;
    showStudyAnswer(document.getElementById('busduct-answer'), 'busDuctSizing', result, options);
  }

  function renderWarnings(result) {
    const el = document.getElementById('warnings-panel');
    // The answer above already says when the span or the voltage drop is over its limit or was not checked.
    const warnings = (result.warnings || []).filter(text => !/^(Support span|The support span was not checked|Voltage drop)/.test(text));
    if (warnings.length === 0) {
      el.hidden = true;
      return;
    }
    el.hidden = false;
    el.innerHTML = `
      <div class="warning-panel">
        <strong>Please note</strong>
        <ul data-units-text="ft">${warnings.map(w => `<li>${escapeHtml(w)}</li>`).join('')}</ul>
      </div>`;
  }

  // -------------------------------------------------------------------
  // CSV export
  // -------------------------------------------------------------------

  function exportCsv() {
    const saved = normalizeBuswaySelection(getStudies().busDuctSizing);
    if (!saved || !saved.valid) return;

    const a  = saved.ampacity;
    const sb = saved.selectedBusway;
    const vd = saved.voltageDrop;
    const fs = saved.faultStress;

    const rows = [
      ['Section', 'Parameter', 'Value', 'Unit', 'Status'],
      // Ampacity
      ['Ampacity', 'Run label',             saved.label,                 '',      ''],
      ['Ampacity', 'Conductor material',    sb.material,                 '',      ''],
      ['Ampacity', 'Selected busway rating', sb.rating,                  'A',     ''],
      ['Ampacity', 'Selection adequacy',     sb.adequacyStatus || (sb.adequate ? 'adequate' : 'inadequate'), '', sb.adequate ? 'Pass' : 'FAIL'],
      ['Ampacity', 'Catalog adequacy',       sb.catalogAdequate == null ? '' : (sb.catalogAdequate ? 'Within catalog' : 'Catalog exceeded'), '', ''],
      ['Ampacity', 'Derating adequacy',      sb.deratingAdequate == null ? '' : (sb.deratingAdequate ? 'Meets derated load' : 'Below derated load'), '', ''],
      ['Ampacity', 'Load current',          a.requestedCurrentA,         'A',     ''],
      ['Ampacity', 'Base ampacity',         a.baseAmpacity,              'A',     ''],
      ['Ampacity', 'Orientation factor',    a.orientationFactor,         '',      ''],
      ['Ampacity', 'Ambient temp factor',   a.ambientFactor,             '',      ''],
      ['Ampacity', 'Stacking factor',       a.stackingFactor,            '',      ''],
      ['Ampacity', 'Combined factor',       a.combinedFactor,            '',      ''],
      ['Ampacity', 'Derated ampacity',      a.deratedAmpacity,           'A',     ''],
      ['Ampacity', 'Utilization',           a.utilizationPct,            '%',     a.utilizationPct <= 100 ? 'Pass' : 'FAIL'],
      ['Ampacity', 'Resistance (selected)', sb.rMohmPerFt,               'mΩ/ft', ''],
      ['Ampacity', 'Reactance (selected)',  sb.xMohmPerFt,               'mΩ/ft', ''],
      // Voltage drop
      ['Voltage Drop', 'VD line-to-line',   vd.vdLineToLineV,   'V',   ''],
      ['Voltage Drop', 'VD percent',        vd.vdPercent,       '%',   vd.passNec ? 'Within recommendation' : 'Above recommendation'],
      ['Voltage Drop', 'Voltage drop limit', vd.necThresholdPct, '%',   ''],
      ['Voltage Drop', 'Load power factor', saved.powerFactor ?? 0.85, '', ''],
      ['Voltage Drop', 'Run resistance',    vd.rOhmTotal,       'Ω',   ''],
      ['Voltage Drop', 'Run reactance',     vd.xOhmTotal,       'Ω',   ''],
      // Fault stress
      ['Fault Stress', 'Fault current',        fs.faultCurrentKA,     'kA',   ''],
      ['Fault Stress', 'Conductor spacing',    fs.conductorSpacingIn, 'in',   ''],
      ['Fault Stress', 'Force per foot',       fs.forcePerFt,         'lbf/ft', ''],
      ['Fault Stress', 'Allowable stress',     fs.allowableStressPsi, 'psi',  ''],
      ['Fault Stress', 'Section modulus Z',    fs.sectionModulusIn3,  'in³',  ''],
      ['Fault Stress', 'Max support span',     fs.maxSupportSpanFt,   'ft',   ''],
      ['Fault Stress', 'Installed span',       fs.installedSpanFt,    'ft',   fs.spanPass === null ? `Not checked. ${fs.spanUnchecked || ''}`.trim() : fs.spanPass ? 'Pass' : 'FAIL'],
      ['Fault Stress', 'Short-circuit rating', '',                    'kA',   "Not checked. Compare the fault current with the manufacturer's short-circuit rating."],
    ];

    if (saved.warnings && saved.warnings.length) {
      rows.push(['Warnings', '', '', '', '']);
      for (const w of saved.warnings) {
        rows.push(['Warnings', w, '', '', '']);
      }
    }
    studyLifecycleMetadataRows(saved, { assessment: getStudyAssessments().busDuctSizing }).forEach(([key, value]) => rows.push(['Lifecycle', key, value, '', '']));

    const csv = rows.map(r =>
      r.map(v => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')
    ).join('\n');

    const blob = new Blob([csv], { type: 'text/csv' });
    const url  = URL.createObjectURL(blob);
    const a_el = Object.assign(document.createElement('a'), {
      href: url, download: 'bus-duct-sizing.csv',
    });
    a_el.click();
    URL.revokeObjectURL(url);
  }

  function normalizeBuswaySelection(result) {
    if (!result?.selectedBusway || !result?.ampacity) return result;
    const selected = result.selectedBusway;
    const ampacity = result.ampacity;
    const requested = Number(ampacity.requestedCurrentA);
    const derated = Number(ampacity.deratedAmpacity);
    const maxRating = STANDARD_BUSWAY_RATINGS[STANDARD_BUSWAY_RATINGS.length - 1];
    const catalogAdequate = Number(selected.rating) <= maxRating && requested <= maxRating;
    const deratingAdequate = Number.isFinite(derated) && Number.isFinite(requested) && derated >= requested;
    const adequate = catalogAdequate && deratingAdequate;
    const adequacyStatus = adequate ? 'adequate' : !catalogAdequate ? 'catalog-exceeded' : 'derated-insufficient';
    return {
      ...result,
      selectedBusway: { ...selected, adequate, catalogAdequate, deratingAdequate, adequacyStatus },
    };
  }
});
