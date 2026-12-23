import {
  calcAmpacity,
  defaultInsulThickMm,
  MAX_TEMP_C,
} from '../../analysis/iec60287.mjs';
import {
  captureStudyRunContext, getStudies, getStudyAssessments, getCables, getEquipment, getLoads, getTrays, getConduits, getDuctbanks, getItem,
  getDesignBasis, getOneLine, getSiteData, getSiteProjectMeta, hasNamedProjectContext, on, STORAGE_KEYS,
} from '../../dataStore.mjs';
import { saveShownStudy } from '../saveShownStudy.mjs';
import { studiesOfBindings } from '../quality/usedStudies.mjs';
import { initStudyApprovalPanel } from '../components/studyApproval.js';
import { initStudyBasisPanel } from '../components/studyBasis.js';
import {
  buildCableThermalProjectInputs,
  buildProjectScopeOptions,
  createStudyInputSnapshot,
  resolveProjectScope,
  withStudyProvenance,
} from '../../analysis/projectIntegration.mjs';
import {
  applyLinkedValue,
  bindProjectField,
  releaseProjectFields,
  renderProjectScopeSelector,
  showProjectValueNote,
} from '../components/projectInputBinding.js';
import { IEC60287_FIELDS, savedIec60287Inputs } from '../iec60287SavedInputs.mjs';
import { escapeHtml as escHtml } from '../htmlUtils.mjs';
import { clearFieldMessages, showInputError } from '../components/fieldMessage.js';
import { readSiteValue } from '../../analysis/siteDataFields.mjs';
import { DEFAULT_SYSTEM_FREQUENCY_HZ } from '../../analysis/systemFrequency.mjs';
import { createInputSketch } from '../components/inputSketch.mjs';
import { mountSiteDataStrip } from '../components/siteDataStrip.js';
import { linkFieldsToProject } from '../components/valueSourceTag.js';
import { iec60287Sketch } from '../sizing/iec60287Sketch.mjs';
import { showStudyAnswer } from '../sizing/studyAnswerView.mjs';

const GROUPING_METHOD_LABELS = {
  'image-method': 'Mutual heating from the cable positions (image method)',
  'shared-conduit': 'Cables sharing one conduit and its soil path',
  'iec-60364-table': 'Tables of IEC 60364-5-52 for cables in air',
  table: 'An older factor table for cables in air',
};

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();

  const form = document.getElementById('iec60287-form');
  const resultsDiv = document.getElementById('results');
  const installMethodSel = document.getElementById('install-method');
  const burialFields = document.getElementById('burial-fields');
  const conduitFields = document.getElementById('conduit-fields');
  const useDefaultThickBtn = document.getElementById('use-default-thick-btn');
  const voltageClassSel = document.getElementById('voltage-class');
  const sizeMm2Sel = document.getElementById('size-mm2');
  const insulThickInput = document.getElementById('insul-thick-mm');
  const projectOverrides = new Set();
  const projectData = () => ({
    cables: getCables(), equipment: getEquipment(), loads: getLoads(), trays: getTrays(), conduits: getConduits(), ductbanks: getDuctbanks(),
    designBasis: getDesignBasis(), projectMeta: getSiteProjectMeta(), siteData: getSiteData(), components: getOneLine().sheets?.flatMap(sheet => sheet.components || []) || [], studies: getStudies(), studyAssessments: getStudyAssessments(), sampleStudyInputs: getItem('sampleStudyInputs', {}),
  });
  const scopeOptions = buildProjectScopeOptions(projectData(), ['circuit']);
  const saved = getStudies().iec60287;
  const requestedScope = new URLSearchParams(location.search).get('scope') || '';
  const scopeAskedFor = scopeOptions.some(option => option.value === requestedScope) ? requestedScope : '';
  // A link to one cable must not open with the inputs that were saved for another.
  const savedIsResult = Number.isFinite(Number(saved?.I_rated)) && (!scopeAskedFor || saved?.projectLink?.scopeValue === scopeAskedFor);
  let selectedScopeValue = scopeAskedFor
    ? scopeAskedFor
    // With no project open nobody has picked a cable yet, so none of the typed ones is taken as the choice.
    : savedIsResult ? saved?.projectLink?.scopeValue || '' : hasNamedProjectContext() ? scopeOptions[0]?.value || '' : '';
  let siteLink = null;
  const linkedFields = {
    sizeMm2: 'size-mm2', material: 'material', insulation: 'insulation', nCores: 'n-cores',
    voltageClass: 'voltage-class', installMethod: 'install-method', burialDepthMm: 'burial-depth-mm',
    soilResistivity: 'soil-resistivity', conduitOD_mm: 'conduit-od-mm', ambientTempC: 'ambient-temp-c',
    frequencyHz: 'frequency-hz', U0_kV: 'u0-kv', nCables: 'n-cables', groupArrangement: 'group-arrangement', loadCurrentA: 'load-current-a',
  };
  let projectInputModel = null;
  const sketch = createInputSketch({ host: document.getElementById('iec60287-sketch'), ...iec60287Sketch });

  initStudyBasisPanel('iec60287', {
    standard: 'IEC 60287-1-1:2023',
    clause: '§2.1 — Continuous current rating, 100% load factor',
    formulas: [
      'I = √(ΔT_max / (R_ac (T1 + n(T2 + T3 + T4)))) — rated current',
      'R_ac = R_dc (1 + ys + yp) — AC resistance with skin/proximity correction',
      'T4 = ρ_soil / (2π) × ln(4L/d_e) — soil thermal resistance (Kennelly formula)',
    ],
    assumptions: [
      '100% load factor (continuous steady-state; no cyclic loading)',
      'Uniform soil temperature and resistivity along the cable route',
      'Trefoil or flat cable formation (no transposition effects modeled)',
    ],
    limitations: [
      'Cyclic/daily load profiles not yet supported (IEC 60287-2-2 method)',
      'Soil drying-out (critical isotherm) not implemented',
      'Cable crossings and mutual heating from adjacent routes require manual input',
    ],
    benchmarkId: 'iec60287-cable-rating',
  });
  initStudyApprovalPanel('iec60287');

  /** Say where the size and the group count come from. A project cable without a size leaves the field blank. */
  function showProjectNotes() {
    const sizeMissing = projectInputModel.inputs.sizeMm2 === null && !projectOverrides.has('sizeMm2');
    if (sizeMissing) sizeMm2Sel.value = '';
    showProjectValueNote(sizeMm2Sel, sizeMissing ? projectInputModel.sizeNote : '');
    showProjectValueNote(document.getElementById('n-cables'), projectOverrides.has('nCables') ? '' : projectInputModel.groupNote);
  }

  function applyProjectScope(scopeValue = selectedScopeValue, { force = false } = {}) {
    selectedScopeValue = scopeValue;
    if (!scopeValue) {
      releaseProjectFields(linkedFields, projectOverrides);
      projectInputModel = null;
      [sizeMm2Sel, document.getElementById('n-cables')].forEach(field => showProjectValueNote(field, ''));
      useSiteValues({ fresh: true });
      tryUpdateDefaultThickness();
      updateInstallFields();
      markResultOutdated();
      sketch.refresh();
      return;
    }
    projectInputModel = buildCableThermalProjectInputs(resolveProjectScope(scopeValue, projectData()), {
      ...projectData(), chosenInstallMethod: projectOverrides.has('installMethod') && !force ? installMethodSel.value : '',
    });
    Object.entries(linkedFields).forEach(([fieldName, id]) => {
      const element = document.getElementById(id);
      if (fieldName === 'sizeMm2') ensureSizeOption(projectInputModel.inputs.sizeMm2);
      const binding = projectInputModel.bindings[fieldName];
      bindProjectField(element, binding, projectOverrides, fieldName);
      applyLinkedValue(element, projectInputModel.inputs[fieldName], projectOverrides, fieldName, binding, { force });
    });
    showProjectNotes();
    tryUpdateDefaultThickness();
    updateInstallFields();
    markResultOutdated();
    sketch.refresh();
  }

  if (scopeOptions.length) renderProjectScopeSelector({
    container: form,
    title: 'Which cable is this for?',
    typed: true,
    options: scopeOptions,
    selectedValue: selectedScopeValue,
    onSelect: applyProjectScope,
  });

  // --- Restore previous results ---
  if (savedIsResult) {
    (saved.projectLink?.overrides || []).forEach(field => projectOverrides.add(field));
    restoreForm(saved);
    renderResults(saved, { saved: true });
    projectInputModel = buildCableThermalProjectInputs(resolveProjectScope(selectedScopeValue, projectData()), projectData());
    updateRestoredProjectValues();
  } else if (selectedScopeValue) {
    applyProjectScope(selectedScopeValue, { force: true });
  }
  if (!selectedScopeValue) useSiteValues();
  if (hasNamedProjectContext()) {
    // Which of these applies depends on the installation, so the strip only lists and edits them.
    mountSiteDataStrip({ before: form, fields: { ambientMaxC: '', soilTempC: '', soilThermalKmW: '', frequencyHz: '' } });
    on(STORAGE_KEYS.siteData, () => { if (selectedScopeValue) applyProjectScope(); });
  }

  /** With no cable to pick, every value is typed. The surroundings still come from the site data, or the usual start of each installation. */
  function useSiteValues({ fresh = false } = {}) {
    if (!scopeOptions.length) showNoScope();
    const fields = () => {
      const record = getSiteData();
      const isBuried = ['direct-burial', 'conduit'].includes(installMethodSel.value);
      return {
        'ambient-temp-c': isBuried ? readSiteValue(record, 'soilTempC', { fallback: 20 }) : readSiteValue(record, 'ambientMaxC', { fallback: 30 }),
        'soil-resistivity': readSiteValue(record, 'soilThermalKmW', { fallback: 1 }),
        'frequency-hz': readSiteValue(record, 'frequencyHz', { fallback: String(DEFAULT_SYSTEM_FREQUENCY_HZ), components: projectData().components }),
      };
    };
    if (siteLink) { siteLink.update(fields(), { force: fresh }); return; }
    siteLink = linkFieldsToProject({ fields: fields(), keep: savedIsResult && !fresh ? 'all' : [], onFill: () => sketch.refresh() });
    installMethodSel.addEventListener('change', () => { if (!selectedScopeValue) { siteLink.update(fields()); sketch.refresh(); } });
    on(STORAGE_KEYS.siteData, () => { if (!selectedScopeValue) siteLink.update(fields()); });
  }

  function showNoScope() {
    const line = document.createElement('p');
    line.className = 'field-hint';
    line.id = 'iec60287-no-scope';
    line.textContent = hasNamedProjectContext()
      ? 'Type the values below. Cables from the Cable Schedule can be picked here once there are some.'
      : 'Type the values below, or open a project to pick a cable from its Cable Schedule.';
    form.prepend(line);
  }

  // A result saved before cables in one raceway were counted, or for a cable without a size, keeps its rating
  // on the page. The form takes today's project values, so the next run uses them. The same goes for a current
  // from Load Flow, which may have been run again since.
  function updateRestoredProjectValues() {
    if (!saved.projectLink?.scopeValue || saved.projectLink.scopeValue !== selectedScopeValue) return;
    const { nCables, sizeMm2, loadCurrentA } = projectInputModel.inputs;
    const countField = document.getElementById('n-cables');
    const countChanged = !projectOverrides.has('nCables') && Number(countField.value) !== nCables;
    if (countChanged) countField.value = String(nCables);
    const currentField = document.getElementById('load-current-a');
    const currentChanged = projectInputModel.bindings.loadCurrentA.sourceLabel === 'Load Flow' && !projectOverrides.has('loadCurrentA')
      && Number(currentField.value) !== loadCurrentA;
    if (currentChanged) applyLinkedValue(currentField, loadCurrentA, projectOverrides, 'loadCurrentA', projectInputModel.bindings.loadCurrentA);
    showProjectNotes();
    if (countChanged || currentChanged || (sizeMm2 === null && !projectOverrides.has('sizeMm2'))) markResultOutdated();
  }

  // --- Show/hide burial / conduit fields based on installation method ---
  installMethodSel.addEventListener('change', () => {
    updateInstallFields();
    // Air and soil don't have the same temperature. Somebody's own value stays.
    if (selectedScopeValue) applyProjectScope();
  });
  updateInstallFields();
  sketch.refresh();

  // The size list holds the IEC preferred sizes. A project cable such as 4/0 AWG
  // (107 mm²) is not one of them, so add its actual area as an option instead of
  // silently rounding it up to a larger, higher-rated size.
  function ensureSizeOption(size) {
    const value = Number(size);
    if (!Number.isFinite(value) || value <= 0) return;
    const exists = [...sizeMm2Sel.options].some(option => Number(option.value) === value);
    if (exists) return;
    const option = document.createElement('option');
    option.value = String(value);
    option.textContent = `${value} mm² (project cable)`;
    sizeMm2Sel.insertBefore(option, sizeMm2Sel.firstChild);
  }

  function updateInstallFields() {
    const method = installMethodSel.value;
    burialFields.classList.toggle('hidden', method === 'tray' || method === 'air');
    conduitFields.classList.toggle('hidden', method !== 'conduit');
  }

  // --- Default insulation thickness lookup ---
  useDefaultThickBtn.addEventListener('click', () => {
    const size = parseFloat(sizeMm2Sel.value);
    const vc = voltageClassSel.value;
    try {
      const t = defaultInsulThickMm(size, vc);
      insulThickInput.value = t;
      markResultOutdated();
    } catch (err) {
      showInputError(err.message || 'No standard thickness is listed for this size and voltage.', { field: 'insul-thick-mm' });
    }
  });

  // Auto-update thickness when size or voltage class changes
  sizeMm2Sel.addEventListener('change', tryUpdateDefaultThickness);
  voltageClassSel.addEventListener('change', tryUpdateDefaultThickness);

  function tryUpdateDefaultThickness() {
    try {
      const t = defaultInsulThickMm(parseFloat(sizeMm2Sel.value), voltageClassSel.value);
      insulThickInput.value = t;
    } catch (_) { /* ignore — user may have an out-of-range combination */ }
  }

  // --- Form submission ---
  form.addEventListener('submit', e => {
    e.preventDefault();
    clearFieldMessages(form);
    const inputs = readFormInputs();
    if (!inputs) return;
    const runContext = captureStudyRunContext('iec60287', {
      inputs,
      options: { scopeValue: selectedScopeValue },
      // The current of a feeder comes from Load Flow, so a new run of it puts this result out of date.
      dependencies: studiesOfBindings(projectInputModel?.bindings, projectOverrides),
    });

    let result;
    try {
      result = calcAmpacity({ ...inputs, voltageClass: voltageClassSel.value });
      const snapshot = createStudyInputSnapshot('iec60287', inputs, projectInputModel?.bindings || {}, projectOverrides);
      snapshot.scopeValue = selectedScopeValue;
      result = withStudyProvenance({ ...result, loadCurrentA: inputs.loadCurrentA, inputs: { ...inputs, voltageClass: voltageClassSel.value } }, snapshot);
    } catch (err) {
      showInputError(err, { title: 'Study not run', form, ...(/^Burial depth/i.test(err.message) ? { field: 'burial-depth-mm' } : {}) });
      return;
    }

    renderResults(result);
    saveShownStudy('iec60287', result, runContext);
  });

  // --------------------------------------------------------------------------

  function readFormInputs() {
    const get = id => document.getElementById(id);
    const getFloat = id => {
      const value = get(id).value.trim();
      return value === '' ? NaN : Number(value);
    };
    const getOptionalFloat = (id, fallback) => {
      const value = get(id).value.trim();
      return value === '' ? fallback : Number(value);
    };

    const sizeMm2 = Number(get('size-mm2').value);
    const material = get('material').value;
    const insulation = get('insulation').value;
    const insulThickMm = getFloat('insul-thick-mm');
    const outerSheathMm = getFloat('outer-sheath-mm');
    const nCores = Number(get('n-cores').value);
    const armoured = get('armoured').checked;
    const installMethod = get('install-method').value;
    const burialDepthMm = installMethod === 'tray' || installMethod === 'air'
      ? getOptionalFloat('burial-depth-mm', 800)
      : getFloat('burial-depth-mm');
    const soilResistivity = installMethod === 'tray' || installMethod === 'air'
      ? getOptionalFloat('soil-resistivity', 1.0)
      : getFloat('soil-resistivity');
    const conduitOD_mm = installMethod === 'conduit'
      ? getFloat('conduit-od-mm')
      : getOptionalFloat('conduit-od-mm', 0);
    const ambientTempC = getFloat('ambient-temp-c');
    const frequencyHz = Number(get('frequency-hz').value);
    const U0_kV = getOptionalFloat('u0-kv', 0);
    const nCables = getFloat('n-cables');
    const groupArrangement = get('group-arrangement').value;

    if (!Number.isFinite(insulThickMm) || insulThickMm <= 0) {
      showInputError('Insulation wall thickness must be greater than 0 mm. Use the Use Default Thickness button to populate a standard value.');
      return null;
    }
    if (!Number.isFinite(sizeMm2) || sizeMm2 <= 0) {
      showInputError(projectInputModel?.sizeNote && !projectOverrides.has('sizeMm2') ? projectInputModel.sizeNote : 'Choose a conductor size. The cable is not rated without one.', { field: 'size-mm2' });
      return null;
    }
    if (!Number.isFinite(outerSheathMm) || outerSheathMm < 0) {
      showInputError('Outer sheath thickness must be finite and non-negative.');
      return null;
    }
    if (!Number.isInteger(nCores) || nCores < 1 || nCores > 3) {
      showInputError('Current-carrying cores must be an integer from 1 to 3.', { field: 'n-cores' });
      return null;
    }
    if (!Number.isFinite(frequencyHz) || frequencyHz <= 0) {
      showInputError('System frequency must be a finite positive value.');
      return null;
    }
    if (!Number.isFinite(U0_kV) || U0_kV < 0) {
      showInputError('Phase-to-earth voltage U₀ must be finite and non-negative.');
      return null;
    }
    if (!Number.isFinite(nCables) || !Number.isInteger(nCables) || nCables < 1 || nCables > 200) {
      showInputError('Number of grouped cables must be a whole number from 1 to 200.');
      return null;
    }
    if (!Number.isFinite(burialDepthMm) || burialDepthMm <= 0 || !Number.isFinite(soilResistivity) || soilResistivity <= 0) {
      const depthWrong = !(burialDepthMm > 0);
      showInputError(depthWrong ? 'Enter a burial depth above 0 mm.' : 'Enter a soil thermal resistivity above 0 K·m/W.', { field: depthWrong ? 'burial-depth-mm' : 'soil-resistivity' });
      return null;
    }
    if (!Number.isFinite(conduitOD_mm) || conduitOD_mm < 0) {
      showInputError('Conduit outer diameter must be finite and non-negative.');
      return null;
    }
    if (!Number.isFinite(ambientTempC)) {
      showInputError('Ambient temperature (°C) is required.');
      return null;
    }
    const loadCurrentA = getOptionalFloat('load-current-a', null);
    if (loadCurrentA !== null && !(loadCurrentA > 0)) {
      showInputError('Enter a load current above 0 A, or leave it blank.', { field: 'load-current-a' });
      return null;
    }
    const thetaMax = MAX_TEMP_C[insulation] ?? 90;
    if (ambientTempC >= thetaMax) {
      showInputError(`Ambient temperature (${ambientTempC} °C) must be less than the maximum conductor temperature (${thetaMax} °C for ${insulation}).`);
      return null;
    }

    return {
      sizeMm2, material, insulation, insulThickMm,
      outerSheathMm: Number.isFinite(outerSheathMm) ? outerSheathMm : 3,
      nCores, armoured, installMethod,
      burialDepthMm, soilResistivity, conduitOD_mm,
      ambientTempC, frequencyHz, U0_kV, nCables, groupArrangement, loadCurrentA,
      // Project cables (AWG/kcmil) fall between the tabulated IEC sizes.
      interpolateResistance: true,
    };
  }

  function restoreForm(result) {
    const { inputs } = savedIec60287Inputs(result);
    ensureSizeOption(inputs.sizeMm2);
    Object.entries(inputs).forEach(([name, value]) => {
      const el = document.getElementById(IEC60287_FIELDS[name]);
      if (el?.type === 'checkbox') el.checked = Boolean(value);
      else if (el) el.value = value;
    });
    updateInstallFields();
  }

  // The shown result belongs to the inputs it was calculated from, so say so once they differ.
  function markResultOutdated() {
    const note = document.getElementById('iec60287-outdated');
    if (note) {
      note.hidden = false;
      document.getElementById('iec60287-result-body')?.classList.add('is-outdated');
    }
  }
  form.addEventListener('input', markResultOutdated);
  form.addEventListener('change', markResultOutdated);

  function renderResults(r, options = {}) {
    resultsDiv.innerHTML = '';

    const installLabels = {
      'direct-burial': 'Direct burial',
      'conduit': 'In conduit (buried)',
      'tray': 'Cable tray (air)',
      'air': 'Free air',
    };

    // Results saved before buried groups were rated by position used the table
    // for air, which rates them 12 to 29 % too high.
    const savedWithOldFactor = r.nCables > 1 && !r.groupingMethod
      && (r.installMethod === 'direct-burial' || r.installMethod === 'conduit');
    const savedInAirBefore = r.groupingMethod === 'table' && ['tray', 'air'].includes(r.installMethod);
    const { missing } = savedIec60287Inputs(r);
    const warnings = [
      ...(missing.length
        ? [`This result was saved without these inputs, so the form shows its defaults for them: ${missing.join(', ')}. Check them and calculate again before using it.`]
        : []),
      ...(savedWithOldFactor
        ? ['This saved result used an older grouping factor that rates buried groups too high. Calculate again before using it.']
        : []),
      ...(savedInAirBefore
        ? ['This saved result used an older cooling value and older group factors for cables in air. Calculate again before using it.']
        : []),
      ...(r.warnings || []),
    ];
    const warningsHtml = warnings.length
      ? `<ul class="drc-findings">
           ${warnings.map(w =>
             `<li class="drc-finding drc-warn"><span class="drc-msg">${escHtml(w)}</span></li>`
           ).join('')}
         </ul>`
      : '';

    const groupingHtml = r.nCables > 1
      ? `<div class="result-row">
           <span class="result-label">Number of cables in group</span>
           <span class="result-value">${r.nCables} (${r.groupArrangement})</span>
         </div>
         <div class="result-row">
           <span class="result-label">Grouping derating factor</span>
           <span class="result-value">${r.f_group}</span>
         </div>
         ${GROUPING_METHOD_LABELS[r.groupingMethod] ? `<div class="result-row">
           <span class="result-label">Grouping method</span>
           <span class="result-value">${GROUPING_METHOD_LABELS[r.groupingMethod]}</span>
         </div>` : ''}
         <div class="result-row">
           <span class="result-label">Ungrouped rating (single cable)</span>
           <span class="result-value">${r.I_base} A</span>
         </div>`
      : '';

    const dielectricHtml = r.W_d > 0
      ? `<div class="result-row">
           <span class="result-label">Dielectric losses W_d</span>
           <span class="result-value">${(r.W_d * 1000).toFixed(4)} mW/m</span>
         </div>`
      : '';

    const tr = r.thermalResistances;
    const cores = Number(r.nCores) || 3;
    const materialAlpha20 = r.material === 'Al' ? 0.00403 : 0.00393;
    const dcResistance20 = Number.isFinite(Number(r.R_dc20))
      ? Number(r.R_dc20)
      : Number(r.R_dcTheta) / (1 + materialAlpha20 * (Number(r.thetaMax) - 20));

    resultsDiv.innerHTML = `
      <section class="results-panel" aria-labelledby="results-heading">
        <h2 id="results-heading" class="sr-only">Cable rating</h2>
        <p id="iec60287-outdated" class="result-warn" role="status" hidden>The inputs changed after this result. Calculate again to update it.</p>
        <div id="iec60287-result-body">
        <div id="iec60287-answer"></div>
        ${warningsHtml}

        <details class="sizing-details">
        <summary>The working: resistances, temperatures and grouping</summary>
        <div class="result-group">
          <h3>Current Rating</h3>
          <div class="result-row result-row--primary">
            <span class="result-label"><strong>Rated current I</strong></span>
            <span class="result-value result-value--large"><strong>${r.I_rated} A</strong></span>
          </div>
          ${groupingHtml}
          <p class="field-hint">
            ${r.sizeMm2} mm² ${r.material} — ${r.insulation} (${r.thetaMax} °C max) —
            ${escHtml(installLabels[r.installMethod] || r.installMethod)} —
            ${r.ambientTempC} °C ambient — ${r.frequencyHz} Hz
          </p>
          <p class="field-hint">
            Temperature budget: Δθ = ${r.thetaMax} − ${r.ambientTempC} = <strong>${r.deltaTheta} K</strong>
            &nbsp;|&nbsp; Conductor at rated current: <strong>${r.thetaConductorActual} °C</strong>
          </p>
        </div>

        <div class="result-group">
          <h3>Conductor Properties</h3>
          <div class="result-row">
            <span class="result-label">DC resistance at 20 °C  R₂₀</span>
            <span class="result-value">${(dcResistance20 * 1000).toFixed(4)} mΩ/m</span>
          </div>
          <div class="result-row">
            <span class="result-label">DC resistance at ${r.thetaMax} °C  R_dc_θ</span>
            <span class="result-value">${(r.R_dcTheta * 1000).toFixed(4)} mΩ/m</span>
          </div>
          <div class="result-row">
            <span class="result-label">AC resistance (with y_s + y_p)  R_ac</span>
            <span class="result-value">${(r.R_ac * 1000).toFixed(4)} mΩ/m</span>
          </div>
          <div class="result-row">
            <span class="result-label">Skin effect coefficient y_s</span>
            <span class="result-value">${r.ys}</span>
          </div>
          <div class="result-row">
            <span class="result-label">Proximity effect coefficient y_p</span>
            <span class="result-value">${r.yp}</span>
          </div>
          <div class="result-row">
            <span class="result-label">Cable outer diameter D_e</span>
            <span class="result-value">${r.D_e_mm} mm</span>
          </div>
          ${dielectricHtml}
        </div>

        <div class="result-group">
          <h3>Thermal Circuit</h3>
          <table class="data-table" aria-label="Thermal resistance breakdown">
            <thead>
              <tr>
                <th>Component</th>
                <th>Symbol</th>
                <th>Value (K·m/W)</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Insulation (per core)</td>
                <td><em>T</em>₁</td>
                <td>${tr.T1}</td>
              </tr>
              <tr>
                <td>Bedding / filler</td>
                <td><em>T</em>₂</td>
                <td>${tr.T2}</td>
              </tr>
              <tr>
                <td>Outer sheath</td>
                <td><em>T</em>₃</td>
                <td>${tr.T3}</td>
              </tr>
              <tr>
                <td>External (${escHtml(installLabels[r.installMethod] || r.installMethod)})</td>
                <td><em>T</em>₄</td>
                <td>${tr.T4}</td>
              </tr>
            </tbody>
            <tfoot>
              <tr>
                <td colspan="2"><strong>Total (T₁ + n·(T₂+T₃+T₄), n = ${cores})</strong></td>
                <td><strong>${(tr.T1 + cores * (tr.T2 + tr.T3 + tr.T4)).toFixed(4)}</strong></td>
              </tr>
            </tfoot>
          </table>
          <div class="result-row">
            <span class="result-label">Sheath loss factor λ₁</span>
            <span class="result-value">${r.lossFactors.lambda1}</span>
          </div>
          <div class="result-row">
            <span class="result-label">Armour loss factor λ₂</span>
            <span class="result-value">${r.lossFactors.lambda2}</span>
          </div>
        </div>

        </details>
        </div>
      </section>`;
    showStudyAnswer(document.getElementById('iec60287-answer'), 'iec60287', r, options);
  }
});
