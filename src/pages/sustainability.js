import {
  buildSustainabilityReport,
  embodiedCO2e,
  GRID_EMISSION_FACTORS,
} from '../../analysis/sustainabilityFootprint.mjs';
import { getCables, getTrays, getEveryConduit, getStudies, getStudyAssessments, getStudyDependencySnapshots, getStudyProvenance, captureStudyRunContext } from '../../dataStore.mjs';
import { saveShownStudy } from '../saveShownStudy.mjs';
import { initStudyApprovalPanel } from '../components/studyApproval.js';
import { escapeHtml } from '../htmlUtils.mjs';
import { studyLifecycleMetadataRows } from '../../analysis/studyExportMetadata.mjs';
import { buildProjectBom } from '../../analysis/sustainabilityBom.mjs';
import { cableLengthFt, cableRunCount } from '../../analysis/cableScheduleFields.mjs';
import { aluminumDesign } from '../../analysis/sustainabilityAlternative.mjs';
import { lossesOfRatedCable } from '../../analysis/sustainabilityLosses.mjs';
import { footprintParts } from '../../analysis/answers/sustainabilityAnswer.mjs';
import { clearFieldMessages, showFieldMessage, showFieldMessages } from '../components/fieldMessage.js';
import { mountStackedBars } from '../sizing/stackedBars.mjs';
import { showStudyAnswer } from '../sizing/studyAnswerView.mjs';
import { canShowItems, mountTypedItems } from '../sizing/typedItems.mjs';
import { measureHtml } from '../units/unitLayer.mjs';

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();
  initStudyApprovalPanel('sustainabilityFootprint');

  const gridRegionEl   = document.getElementById('grid-region');
  const customFactorEl = document.getElementById('custom-grid-factor');
  const customLabelEl  = document.getElementById('custom-grid-label');
  const customSourceFieldsEl = document.getElementById('custom-grid-source-fields');
  const customSourceEl = document.getElementById('custom-grid-source');
  const customSourceDateEl = document.getElementById('custom-grid-source-date');
  const customSourceUrlEl = document.getElementById('custom-grid-source-url');
  const customGeographyEl = document.getElementById('custom-grid-geography');
  const projectLifeEl  = document.getElementById('project-life');
  const lossesSourceEl = document.getElementById('losses-source');
  const lossesKwEl     = document.getElementById('losses-kw');
  const altModeEl      = document.getElementById('alt-mode');
  const altHintEl      = document.getElementById('alt-hint');
  const lossesNoteEl   = document.getElementById('losses-note');
  const useTypedEl     = document.getElementById('use-typed-items');
  const typedHost      = document.getElementById('typed-items');
  const typedItems     = mountTypedItems(typedHost, { name: 'Your items' });
  const altItems       = mountTypedItems(document.getElementById('alt-items'), { name: 'Other design' });
  const altEditorEl    = document.getElementById('alt-bom-editor');
  const altJsonEl      = document.getElementById('alt-bom-json');
  const calculateBtn   = document.getElementById('calculate-btn');
  const exportBtn      = document.getElementById('export-btn');

  let lastResult = null;
  let lastBom    = [];

  populateGridRegions();

  // ── Conditional field visibility ───────────────────────────────────────────

  function updateCustomGridVisibility() {
    const isCustom = gridRegionEl.value === 'custom';
    customLabelEl.style.display = isCustom ? '' : 'none';
    customSourceFieldsEl.hidden = !isCustom;
  }

  gridRegionEl.addEventListener('change', updateCustomGridVisibility);
  updateCustomGridVisibility();

  function populateGridRegions() {
    const selected = gridRegionEl.value || 'us';
    gridRegionEl.innerHTML = '';
    const publishedGroup = document.createElement('optgroup');
    publishedGroup.label = 'EPA eGRID2023 Revision 2';
    const legacyGroup = document.createElement('optgroup');
    legacyGroup.label = 'Legacy international screening factors';

    Object.entries(GRID_EMISSION_FACTORS).forEach(([key, definition]) => {
      const option = document.createElement('option');
      option.value = key;
      option.textContent = key === 'custom'
        ? definition.label
        : `${definition.label} — ${definition.kgPerKwh.toFixed(3)} kg/kWh`;
      if (key === 'us' || /^[A-Z]{4}$/.test(key)) publishedGroup.appendChild(option);
      else legacyGroup.appendChild(option);
    });

    gridRegionEl.append(publishedGroup, legacyGroup);
    gridRegionEl.value = GRID_EMISSION_FACTORS[selected] ? selected : 'us';
  }

  lossesSourceEl.addEventListener('change', () => {
    const src = lossesSourceEl.value;
    lossesKwEl.disabled = src !== 'manual';
    if (src === 'none') lossesKwEl.value = '0';
    showLossesNote();
  });

  function showLossesNote() {
    lossesNoteEl.textContent = lossesSourceEl.value === 'study' ? studyLosses().text
      : lossesSourceEl.value === 'manual' ? 'The average over the whole year, day and night.' : '';
  }

  const ALT_HINTS = {
    none: 'Compare, for example, copper with aluminum.',
    aluminum: 'Each copper cable gets the smallest aluminum size that carries as much (NEC Table 310.16, 75 °C). Trays and conduits stay as they are, although larger cables may need more room.',
    typed: 'Type the items of the other design.',
    json: 'For a list made elsewhere. Quantities are in metres.',
  };
  function showAlternative() {
    const mode = altModeEl.value;
    altHintEl.textContent = ALT_HINTS[mode];
    altEditorEl.hidden = mode !== 'json';
    document.getElementById('alt-items').hidden = mode !== 'typed';
    document.getElementById('alt-losses-row').hidden = mode === 'none';
  }
  altModeEl.addEventListener('change', showAlternative);

  // ── What is counted ───────────────────────────────────────────────────────

  const usesTyped = () => !projectBom().length || useTypedEl.checked;
  const many = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
  function showSource() {
    const bom = projectBom();
    const count = type => bom.filter(item => item.type === type).length;
    document.getElementById('item-source').innerHTML = !bom.length
      ? 'The <a href="cableschedule.html">Cable Schedule</a> and <a href="racewayschedule.html">Raceway Schedule</a> have nothing to count, so type items here. Losses can be worked out without any item.'
      : useTypedEl.checked ? 'Uses the items typed here, not those of the schedules.'
        : `Uses ${many(count('cable'), 'cable')}, ${many(count('tray'), 'tray')} and ${many(count('conduit'), 'conduit')} from the schedules. Equipment is not counted, because no weight or carbon figure is entered for it.`;
    useTypedEl.closest('label').hidden = !bom.length;
    typedHost.hidden = !usesTyped();
  }
  useTypedEl.addEventListener('change', showSource);

  // ── Main calculation ───────────────────────────────────────────────────────

  calculateBtn.addEventListener('click', calculate);
  exportBtn.addEventListener('click', exportCsv);

  // Restore previously saved state
  const saved = getStudies().sustainabilityFootprint;
  if (saved && saved._inputs) {
    restoreInputs(saved._inputs);
    // The result as it was saved. The answer says when the schedules have changed since.
    const inputs = saved._result?.embodied ? null : readInputs();
    if (saved._result?.embodied) show({ ...saved, _bom: saved._bom || [] }, { saved: true });
    else if (inputs) show(work(inputs), { saved: true });
  }
  showSource();
  showAlternative();
  showLossesNote();

  /** @returns {any} the study as it is stored */
  function work(inputs) {
    const bom = currentBom();
    const options = buildOptions(inputs);
    const result = buildSustainabilityReport(bom, options);
    const other = options.alternative ? embodiedCO2e(options.alternative) : null;
    return { _inputs: inputs, _result: result, _bom: bom, ...(other ? { _other: { lines: other.lines.map(({ type, subtotalKg }) => ({ type, subtotalKg })) } } : {}) };
  }

  function show(stored, { saved: restored = false } = {}) {
    lastResult = stored._result;
    lastBom = stored._bom;
    renderResults(stored, restored);
    exportBtn.disabled = false;
  }

  function calculate() {
    clearFieldMessages(document.getElementById('sustainability-inputs'));
    const inputs = readInputs();
    if (!inputs) return;
    const context = captureStudyRunContext('sustainabilityFootprint', {
      inputs,
      options: buildOptions(inputs),
      // A new run of the study that gave the losses puts this footprint out of date.
      dependencies: inputs.lossesSource === 'study' && inputs.lossesKw > 0 ? getStudyDependencySnapshots('sustainabilityFootprint', getStudies(), getStudyProvenance(), ['iec60287']) : [],
    });
    const stored = work(inputs);
    show(stored);
    // A quick sum of typed items must not take the place of the footprint of the project's schedules.
    const own = usesTyped() && projectBom().length > 0;
    document.getElementById('typed-note').hidden = !own;
    if (!own) saveShownStudy('sustainabilityFootprint', stored, context);
  }

  // ── Input helpers ──────────────────────────────────────────────────────────

  /** @returns {any} null when an input is wrong; the message stands beside it */
  function readInputs() {
    const lossesSource = lossesSourceEl.value;
    let lossesKw = 0;
    let lossesNote = '';
    /** @type {Array<[Element, string]>} a blank must not be worked out with a number that nobody sees */
    const wrong = [];
    const custom = gridRegionEl.value === 'custom';
    const factor = customFactorEl.value.trim() ? Number(customFactorEl.value) : NaN;
    if (custom && !(factor >= 0)) wrong.push([customFactorEl, 'Enter the grid factor in kg CO₂e/kWh, 0 or more.']);
    const life = Number(projectLifeEl.value);
    if (!(Number.isInteger(life) && life >= 1)) wrong.push([projectLifeEl, 'Enter the project life in whole years, 1 or more.']);
    if (usesTyped()) wrong.push(...typedItems.problems());
    if (altModeEl.value === 'typed') wrong.push(...altItems.problems());
    const altLosses = document.getElementById('alt-losses-kw');
    if (altModeEl.value !== 'none' && altLosses.value.trim() && !(Number(altLosses.value) >= 0)) wrong.push([altLosses, 'Enter the losses in kW, 0 or more, or leave it empty.']);
    if (showFieldMessages(wrong)) return null;

    if (lossesSource === 'manual') {
      lossesKw = parseFloat(lossesKwEl.value);
      if (!(lossesKw >= 0)) { showFieldMessage(lossesKwEl, 'Enter the losses in kW, 0 or more.', { focus: true }); return null; }
    } else if (lossesSource === 'study') {
      const found = studyLosses();
      lossesKw = found.kw ?? 0;
      lossesNote = found.kw === null ? `Losses are not in it. ${found.text}` : `Losses: ${found.text}`;
    }

    const altMode = altModeEl.value;
    let altBom = null;
    if (altMode === 'json' && altJsonEl.value.trim()) {
      try { altBom = JSON.parse(altJsonEl.value.trim()); } catch { altBom = null; }
      if (!Array.isArray(altBom)) { showFieldMessage(altJsonEl, 'This is not a JSON list of items. Fix it, or pick another way to give the other design.', { focus: true }); return null; }
    } else if (altMode === 'typed') {
      altBom = altItems.items();
    }
    const altLossesRaw = document.getElementById('alt-losses-kw')?.value.trim();
    const altLossesKw = altLossesRaw ? parseFloat(altLossesRaw) : null;

    return {
      gridRegion:          gridRegionEl.value,
      customGridFactor:    Number.isFinite(factor) ? factor : null,
      customGridSource:    customSourceEl.value.trim(),
      customGridSourceDate: customSourceDateEl.value,
      customGridSourceUrl: customSourceUrlEl.value.trim(),
      customGridGeography: customGeographyEl.value.trim(),
      projectLifeYears:    life,
      lossesSource,
      lossesKw,
      ...(lossesNote ? { lossesNote } : {}),
      altMode,
      altBom,
      altLossesKw: Number.isFinite(altLossesKw) ? altLossesKw : null,
      equipmentLeftOut: !usesTyped(),
      ...(usesTyped() ? { typedItems: typedItems.rows() } : {}),
      ...(altMode === 'typed' ? { altRows: altItems.rows() } : {}),
    };
  }

  function restoreInputs(inp) {
    if (!inp) return;
    const set = (id, val) => { const el = document.getElementById(id); if (el && val != null) el.value = val; };
    set('grid-region',       inp.gridRegion);
    set('custom-grid-factor', inp.customGridFactor);
    set('custom-grid-source', inp.customGridSource);
    set('custom-grid-source-date', inp.customGridSourceDate);
    set('custom-grid-source-url', inp.customGridSourceUrl);
    set('custom-grid-geography', inp.customGridGeography);
    set('project-life',      inp.projectLifeYears);
    set('losses-source',     inp.lossesSource);
    set('losses-kw',         inp.lossesKw);

    updateCustomGridVisibility();
    lossesKwEl.disabled = inp.lossesSource !== 'manual';

    if (inp.altLossesKw != null) set('alt-losses-kw', inp.altLossesKw);
    // Results from before the list of ways only had a JSON list.
    const mode = inp.altMode || (inp.altBom ? 'json' : 'none');
    altModeEl.value = mode === 'typed' && !canShowItems(inp.altBom) ? 'json' : mode;
    if (altModeEl.value === 'typed') altItems.set(inp.altRows || inp.altBom || []);
    else if (inp.altBom) altJsonEl.value = JSON.stringify(inp.altBom, null, 2);
    if (inp.typedItems?.length) typedItems.set(inp.typedItems);
  }

  function buildOptions(inputs) {
    const opts = {
      gridRegion:       inputs.gridRegion,
      projectLifeYears: inputs.projectLifeYears,
    };
    if (inputs.gridRegion === 'custom' && inputs.customGridFactor != null) {
      opts.gridFactorKgPerKwh = inputs.customGridFactor;
      opts.gridFactorLabel = 'Custom / project-specific';
      opts.gridFactorSource = inputs.customGridSource;
      opts.gridFactorSourceDate = inputs.customGridSourceDate;
      opts.gridFactorSourceUrl = inputs.customGridSourceUrl;
      opts.gridFactorGeography = inputs.customGridGeography;
    }
    if (inputs.lossesKw > 0) {
      opts.lossesKw = inputs.lossesKw;
    }
    const alternative = inputs.altMode === 'aluminum' ? aluminumDesign(currentBom()).bom : inputs.altMode === 'none' ? null : inputs.altBom;
    if (Array.isArray(alternative) && alternative.length > 0) {
      opts.alternative = alternative;
      if (inputs.altLossesKw != null) opts.alternativeLossesKw = inputs.altLossesKw;
    }
    return opts;
  }

  // ── BOM assembly from project data ────────────────────────────────────────

  function projectBom() {
    return buildProjectBom({ cables: getCables(), trays: getTrays(), conduits: getEveryConduit() });
  }

  const currentBom = () => (usesTyped() ? typedItems.items() : projectBom());

  /** The losses of the cable that the saved IEC 60287 study rated. */
  function studyLosses() {
    const study = getStudies().iec60287;
    const id = String(study?.projectLink?.scopeValue || '').replace(/^circuit:/, '');
    const cable = id ? getCables().find(row => [row.id, row.tag, row.name].some(name => String(name ?? '') === id)) : null;
    const found = lossesOfRatedCable(study, cable ? {
      tag: cable.tag || cable.name || cable.id, lengthFt: cableLengthFt(cable), sets: cableRunCount(cable), phases: cable.phases ?? cable.operating_phases,
    } : {});
    const old = found.kw !== null && getStudyAssessments().iec60287?.freshness === 'stale';
    return old ? { ...found, text: `${found.text} That study is out of date. Run it again first.` } : found;
  }

  // ── Rendering ─────────────────────────────────────────────────────────────

  function renderResults(stored, restored) {
    const { _result: result, _bom: bom } = stored;
    renderSkippedPanel(result.embodied.skippedItems || []);

    const el = document.getElementById('results');
    el.hidden = false;

    const gridDef = GRID_EMISSION_FACTORS[result.gridRegion] || {};
    const provenance = result.gridFactorProvenance || gridDef;
    const coverage = result.factorCoverage || {};
    const sourceUrl = /^https?:\/\//i.test(String(provenance.url || '')) ? provenance.url : '';
    const sourceLabel = provenance.source || 'Source not documented';
    const fmtT    = kg => (kg / 1000).toFixed(3);
    const fmtKg   = kg => kg.toFixed(1);
    const safeProjectLifeYears = Number.isFinite(Number(result.projectLifeYears)) ? Number(result.projectLifeYears) : 25;
    const safeGridFactorKgPerKwh = Number.isFinite(Number(result.gridFactorKgPerKwh)) ? Number(result.gridFactorKgPerKwh) : 0;

    const opSection = result.operating
      ? `<section class="field-group" aria-label="Operating CO₂e" style="margin-bottom:1.5rem">
          <h3>Operating CO₂e (Scope 2)</h3>
          <table class="results-table" aria-label="Operating losses summary">
            <tbody>
              <tr><td>Annual conductor losses</td><td><strong>${Math.round(result.operating.annualKwh).toLocaleString()} kWh/yr</strong></td></tr>
              <tr><td>Grid emission factor</td><td>${safeGridFactorKgPerKwh} kg CO₂e/kWh (${escapeHtml(provenance.label || result.gridRegion)})</td></tr>
              <tr><td>Project life</td><td>${safeProjectLifeYears} years</td></tr>
              <tr><td>Lifetime energy consumption</td><td>${(result.operating.lifetimeKwh / 1000).toFixed(1)} MWh</td></tr>
              <tr><td>Operating CO₂e (Scope 2)</td><td><strong>${fmtKg(result.operating.lifetimeKgCO2e)} kg (${fmtT(result.operating.lifetimeKgCO2e)} t)</strong></td></tr>
            </tbody>
          </table>
        </section>`
      : '<p class="hint" style="margin-bottom:1rem">Losses are not included. Pick where they come from to add them.</p>';

    const altSection = result.alternativeComparison
      ? (() => {
          const ac = result.alternativeComparison;
          const sign = ac.deltaKg >= 0 ? '+' : '';
          const deltaClass = ac.deltaKg < 0 ? 'fill-ok' : ac.deltaKg > 0 ? 'fill-over' : '';
          return `<section class="field-group" aria-label="Alternative comparison" style="margin-bottom:1.5rem">
            <h3>This design and the other</h3>
            <table class="results-table" aria-label="Alternative comparison">
              <thead><tr><th>Metric</th><th>This design</th><th>Other design</th><th>Difference</th></tr></thead>
              <tbody>
                <tr>
                  <td>Total CO₂e</td>
                  <td>${fmtKg(result.totalKg)} kg</td>
                  <td>${fmtKg(ac.totalKg)} kg</td>
                  <td><span class="fill-badge ${deltaClass}">${sign}${fmtKg(ac.deltaKg)} kg</span></td>
                </tr>
                <tr>
                  <td>Embodied CO₂e</td>
                  <td>${fmtKg(result.embodied.totalKg)} kg</td>
                  <td>${fmtKg(ac.embodiedKg)} kg</td>
                  <td>${ac.embodiedKg - result.embodied.totalKg >= 0 ? '+' : ''}${fmtKg(ac.embodiedKg - result.embodied.totalKg)} kg</td>
                </tr>
                <tr>
                  <td>Operating CO₂e (Scope 2)</td>
                  <td>${fmtKg(result.operating ? result.operating.lifetimeKgCO2e : 0)} kg</td>
                  <td>${fmtKg(ac.operatingKg || 0)} kg${ac.lossesBasis === 'same-as-primary' && result.operating ? ' (same losses assumed)' : ''}</td>
                  <td>${(ac.operatingKg || 0) - (result.operating ? result.operating.lifetimeKgCO2e : 0) >= 0 ? '+' : ''}${fmtKg((ac.operatingKg || 0) - (result.operating ? result.operating.lifetimeKgCO2e : 0))} kg</td>
                </tr>
              </tbody>
            </table>
            ${ac.skippedItems && ac.skippedItems.length > 0
              ? `<p class="hint">${ac.skippedItems.length} items of the other design were not counted. Check their type, size and length.</p>`
              : ''}
          </section>`;
        })()
      : '';

    // Build category breakdown from embodied lines
    const byType = {};
    for (const line of result.embodied.lines) {
      const t = line.type || 'other';
      if (!byType[t]) byType[t] = { count: 0, subtotalKg: 0 };
      byType[t].count++;
      byType[t].subtotalKg += line.subtotalKg;
    }

    const categoryRows = Object.entries(byType).map(([type, agg]) => `
      <tr>
        <td style="text-transform:capitalize">${escapeHtml(type)}</td>
        <td>${agg.count}</td>
        <td>${fmtKg(agg.subtotalKg)} kg</td>
        <td>${fmtT(agg.subtotalKg)} t</td>
      </tr>`).join('');

    const lineRows = result.embodied.lines.map(l => `
      <tr>
        <td>${escapeHtml(l.id || '—')}</td>
        <td style="text-transform:capitalize">${escapeHtml(l.type)}</td>
        <td>${l.type === 'equipment' ? l.quantity : measureHtml(l.quantity / 0.3048, 'ft', { digits: 1 })}</td>
        <td>${l.co2eKgPerUnit.toFixed(4)}</td>
        <td>${escapeHtml(l.source)}</td>
        <td>${fmtKg(l.subtotalKg)} kg</td>
      </tr>`).join('');

    el.innerHTML = `
      <div id="footprint-answer"></div>
      <p class="hint" id="typed-note" hidden>These items were typed here, so the result is not saved to the project.</p>
      <div id="footprint-chart"></div>
      <details class="sizing-details" id="footprint-details">
      <summary>Every value behind this footprint</summary>
      <section class="field-group" aria-label="Data coverage and source basis" style="margin-bottom:1.5rem">
        <h3>Data Coverage &amp; Source Basis</h3>
        <table class="results-table" aria-label="Sustainability data coverage">
          <tbody>
            <tr><td>Grid source</td><td><strong>${escapeHtml(sourceLabel)}</strong>${sourceUrl ? ` — <a href="${escapeHtml(sourceUrl)}" target="_blank" rel="noopener">source record</a>` : ''}</td></tr>
            <tr><td>Grid method</td><td>${escapeHtml(provenance.methodology || 'Not documented')}${provenance.release ? `; ${escapeHtml(provenance.release)}` : ''}</td></tr>
            <tr><td>Applicable geography</td><td>${escapeHtml(provenance.geography || 'Not documented')}</td></tr>
            <tr><td>BOM inclusion</td><td>${coverage.includedLines || 0} of ${coverage.totalInputLines || bom.length} lines (${coverage.includedLinePercent || 0}%)</td></tr>
            <tr><td>Product-specific EPD overrides</td><td>${coverage.epdLines || 0} lines; ${coverage.epdCarbonPercent || 0}% of embodied CO₂e</td></tr>
            <tr><td>Undocumented factor overrides</td><td>${coverage.undocumentedOverrideLines || 0} lines; ${coverage.undocumentedOverrideCarbonPercent || 0}% of embodied CO₂e</td></tr>
            <tr><td>Screening library factors</td><td>${coverage.libraryLines || 0} lines; ${coverage.libraryCarbonPercent || 0}% of embodied CO₂e</td></tr>
            <tr><td>Coverage classification</td><td><strong>${escapeHtml(String(coverage.quality || 'no-data').replace(/-/g, ' '))}</strong></td></tr>
          </tbody>
        </table>
        ${provenance.quality === 'undocumented-user-supplied'
          ? '<p class="hint"><strong>Source gap:</strong> the custom grid factor has no publisher or document reference.</p>'
          : ''}
      </section>

      <!-- Category breakdown -->
      <section class="field-group" aria-label="Embodied CO₂e by category" style="margin-bottom:1.5rem">
        <h3>Embodied CO₂e by Category (Scope 3, A1–A3)</h3>
        <table class="results-table" aria-label="Category CO₂e breakdown">
          <thead><tr><th>Category</th><th>Items</th><th>CO₂e (kg)</th><th>CO₂e (t)</th></tr></thead>
          <tbody>
            ${categoryRows || '<tr><td colspan="4">Nothing is counted.</td></tr>'}
          </tbody>
          <tfoot>
            <tr>
              <td><strong>Total embodied</strong></td>
              <td><strong>${result.embodied.lines.length}</strong></td>
              <td><strong>${fmtKg(result.embodied.totalKg)} kg</strong></td>
              <td><strong>${fmtT(result.embodied.totalKg)} t</strong></td>
            </tr>
          </tfoot>
        </table>
      </section>

      ${opSection}
      ${altSection}

      <section class="field-group" aria-label="Items">
        <h3>Items (${result.embodied.lines.length})</h3>
        <table class="results-table" aria-label="BOM CO₂e line items">
          <thead><tr><th>ID</th><th>Type</th><th>Length or number</th><th>Factor (kg for a metre or for one)</th><th>Source</th><th>Subtotal (kg)</th></tr></thead>
          <tbody>${lineRows || '<tr><td colspan="6">No items.</td></tr>'}</tbody>
        </table>
      </section>
      </details>

      <p class="hint" style="font-size:.8em">
        <strong>Disclaimer:</strong> Cables count the metal of their conductors only. The other embodied factors are industry averages (IEC/EN 15804, A1–A3 cradle-to-gate).
        Built-in embodied factors are screening values; the coverage table distinguishes them from product-specific EPD overrides.
        This report is suitable for screening-level design only.
        Verify against manufacturer-specific EPDs and project grid factor before LEED, BREEAM, or formal sustainability submission.
      </p>`;

    showStudyAnswer(document.getElementById('footprint-answer'), 'sustainabilityFootprint', stored, { saved: restored });
    document.getElementById('footprint-details').hidden = !(result.totalKg > 0);
    const parts = footprintParts(stored).filter(part => part.kg > 0 || part.otherKg > 0);
    if (!parts.length) return;
    const compared = parts.some(part => part.otherKg !== null);
    const inTonnes = Math.max(result.totalKg, result.alternativeComparison?.totalKg || 0) >= 1000;
    const scale = kg => (inTonnes ? kg / 1000 : kg);
    mountStackedBars(document.getElementById('footprint-chart'), {
      title: 'Where the carbon is', unit: inTonnes ? 't CO₂e' : 'kg CO₂e', digits: inTonnes ? 1 : 0, parts: parts.map(part => part.name),
      rows: [
        { label: 'This design', values: parts.map(part => scale(part.kg)) },
        ...(compared ? [{ label: stored._inputs.altMode === 'aluminum' ? 'With aluminum cables' : 'Other design', values: parts.map(part => scale(part.otherKg || 0)) }] : []),
      ],
    });
  }

  function renderSkippedPanel(skipped) {
    const el = document.getElementById('skipped-panel');
    if (!skipped || skipped.length === 0) {
      el.hidden = true;
      return;
    }
    el.hidden = false;
    el.innerHTML = `<div class="warn-panel" role="alert">
      <strong>${skipped.length === 1 ? '1 item was' : `${skipped.length} items were`} not counted</strong>: no length, or a size, material or type that isn’t in the list.
      Enter the length and size in the schedule.
      <ul style="margin:.5rem 0 0 1.2rem">
        ${skipped.map(s => `<li>${s.id ? escapeHtml(s.id) + ': ' : ''}${escapeHtml(s.reason)}</li>`).join('')}
      </ul>
    </div>`;
  }

  // ── CSV export ─────────────────────────────────────────────────────────────

  function exportCsv() {
    if (!lastResult) return;

    const rows = [
      ['ID', 'Type', 'Quantity (m)', 'CO2e Factor (kg/m or kg/unit)', 'Factor Source', 'Subtotal CO2e (kg)', 'Subtotal CO2e (t)'],
    ];

    for (const line of lastResult.embodied.lines) {
      rows.push([
        line.id || '',
        line.type,
        line.quantity.toFixed(2),
        line.co2eKgPerUnit.toFixed(6),
        line.source,
        line.subtotalKg.toFixed(3),
        (line.subtotalKg / 1000).toFixed(6),
      ]);
    }

    rows.push([]);
    rows.push(['Summary', '', '', '', '', '', '']);
    rows.push(['Embodied CO₂e (kg)', lastResult.embodied.totalKg.toFixed(3)]);
    if (lastResult.operating) {
      rows.push(['Operating CO₂e (kg)', lastResult.operating.lifetimeKgCO2e.toFixed(3)]);
    }
    rows.push(['Total CO₂e (kg)', lastResult.totalKg.toFixed(3)]);
    rows.push(['Total CO₂e (t)', lastResult.totalTonnes.toFixed(6)]);
    rows.push(['Grid region', lastResult.gridRegion]);
    rows.push(['Grid factor (kg/kWh)', lastResult.gridFactorKgPerKwh]);
    rows.push(['Grid factor source', lastResult.gridFactorProvenance?.source || '']);
    rows.push(['Grid factor source date', lastResult.gridFactorProvenance?.sourceDate || lastResult.gridFactorProvenance?.release || '']);
    rows.push(['Grid factor source URL', lastResult.gridFactorProvenance?.url || '']);
    rows.push(['Grid factor geography', lastResult.gridFactorProvenance?.geography || '']);
    rows.push(['BOM lines included (%)', lastResult.factorCoverage?.includedLinePercent ?? '']);
    rows.push(['Product-specific EPD lines', lastResult.factorCoverage?.epdLines ?? '']);
    rows.push(['Product-specific EPD carbon coverage (%)', lastResult.factorCoverage?.epdCarbonPercent ?? '']);
    rows.push(['Undocumented override lines', lastResult.factorCoverage?.undocumentedOverrideLines ?? '']);
    rows.push(['Undocumented override carbon coverage (%)', lastResult.factorCoverage?.undocumentedOverrideCarbonPercent ?? '']);
    rows.push(['Screening library lines', lastResult.factorCoverage?.libraryLines ?? '']);
    rows.push(['Skipped BOM lines', lastResult.factorCoverage?.skippedLines ?? '']);
    rows.push(['Project life (years)', lastResult.projectLifeYears]);
    studyLifecycleMetadataRows(lastResult, { assessment: getStudyAssessments().sustainabilityFootprint }).forEach(([key, value]) => rows.push(['Lifecycle', key, value]));

    const csv = rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'sustainability-footprint.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(a.href);
  }
});
