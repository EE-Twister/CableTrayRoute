import { runSagTension, CONDUCTOR_LIBRARY, NOT_FOR_STRINGING } from './analysis/sagTension.mjs';
import { describeStudyAnswer } from './analysis/studyAnswers.mjs';
import './analysis/answers/structural.mjs';
import { getStudies, getStudyAssessments, captureStudyRunContext } from './dataStore.mjs';
import { saveShownStudy } from './src/saveShownStudy.mjs';
import { initStudyApprovalPanel } from './src/components/studyApproval.js';
import { initStudyBasisPanel } from './src/components/studyBasis.js';
import { escapeHtml } from './src/htmlUtils.mjs';
import { studyLifecycleMetadataLines } from './analysis/studyExportMetadata.mjs';
import { clearFieldMessages, explainInputError, showFieldMessage, showInputError } from './src/components/fieldMessage.js';
import { renderAnswer } from './src/components/answerStrip.mjs';
import { mountChart } from './src/components/chartKit.mjs';
import { createInputSketch } from './src/components/inputSketch.mjs';
import { conductorOf, lineSketch, readSpans, sagChart, spansProblem } from './src/sag-tension/drawing.mjs';
import { followUnits } from './src/structural/sketchFields.mjs';
import { saveTextFile } from './src/structural/textOut.mjs';
import { inUnits, onUnitsChange } from './src/units/unitLayer.mjs';

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();

  initStudyBasisPanel('sagTension', {
    standard: 'IEEE Std 524 (overhead conductor installation); NESC (IEEE C2) §250 loading districts',
    clause: 'Parabolic/catenary sag-tension with ruling-span averaging and change-of-state thermal/elastic equation',
    formulas: [
      'Ruling span = √(Σ Sᵢ³ / Σ Sᵢ)',
      'Parabolic sag D = w·S² / (8·H)',
      'Catenary sag D = (H/w)·(cosh(w·S/2H) − 1)',
      'Change of state: H₂²[H₂ − H₁ + αEA(t₂−t₁) + EAw₁²S²/24H₁²] = EAw₂²S²/24',
    ],
    assumptions: [
      'Level spans; ruling span governs the tension shared across the section',
      'Final modulus, with 10 years of creep added for the clearance to ground (no separate initial or creep curve)',
      'NESC radial ice density 57 lb/ft³ and district load adders',
    ],
    limitations: [
      'Screening-level: no inclined spans, galloping, or aeolian-vibration limits',
      'Single conductor type per run; verify against the manufacturer sag-tension chart',
      'The table of the bare conductor is final sag, after the design load. It is not a stringing table: new conductor is strung to initial sag',
    ],
  });

  initStudyApprovalPanel('sagTension', 'study-approval-panel');

  const form         = document.getElementById('st-form');
  const conductorSel = document.getElementById('conductor');
  const resultsDiv   = document.getElementById('results');
  const errorsDiv    = document.getElementById('calc-errors');
  const exportBtn    = document.getElementById('export-csv-btn');

  // Populate conductor library
  conductorSel.innerHTML = CONDUCTOR_LIBRARY.map((c, i) =>
    `<option value="${i}">${escapeHtml(c.name)}</option>`).join('') + '<option value="custom">Other conductor, typed in</option>';
  const field = id => document.getElementById(id);
  const optionalNumber = id => (field(id).value.trim() === '' ? null : parseFloat(field(id).value));
  const CUSTOM = { weight: 'custom-weight', diameter: 'custom-diameter', area: 'custom-area', uts: 'custom-uts', e: 'custom-e', alpha: 'custom-alpha' };
  const chosenKind = () => (conductorSel.value === 'custom' ? field('custom-kind').value : '');
  const showCustom = () => { field('custom-conductor').hidden = conductorSel.value !== 'custom'; };
  conductorSel.addEventListener('change', showCustom);
  let shown = null;

  // Restore saved run
  const saved = getStudies().sagTension;
  if (saved && saved.inputs) {
    restoreForm(saved.inputs);
    renderResults(saved);
    exportBtn.hidden = false;
  }

  const sketch = followUnits(createInputSketch({ host: field('line-sketch'), ...lineSketch }));
  showCustom();
  sketch.refresh();

  form.addEventListener('submit', e => {
    e.preventDefault();
    clearFieldMessages(form);
    errorsDiv.hidden = true;
    const custom = Object.fromEntries(Object.entries(CUSTOM).map(([key, id]) => [key, optionalNumber(id)]));
    const blank = conductorSel.value === 'custom' && Object.entries(CUSTOM).find(([key]) => !(custom[key] > 0));
    if (blank) { showFieldMessage(field(blank[1]), 'Enter this value of the conductor. It must be more than 0.', { focus: true }); return; }
    const runBtn = document.getElementById('run-btn');
    runBtn.disabled = true;
    runBtn.textContent = 'Calculating…';

    let result;
    try {
      const spans = readSpans(field('spans').value);
      const [coldest, hottest, step, tensionPct] = ['temp-min', 'temp-max', 'temp-step', 'design-pct'].map(optionalNumber);
      const [height, clearance] = [optionalNumber('attachment-height'), optionalNumber('required-clearance')];
      const problem = [
        ['spans', spans.length === 0, 'Enter one or more spans, separated by commas.'],
        ['spans', true, spansProblem(field('spans').value)],
        ['attachment-height', height !== null && !(height > 0), 'The height of the attachments must be more than 0, or blank.'],
        ['required-clearance', clearance !== null && !(clearance > 0), 'The clearance needed must be more than 0, or blank.'],
        // Blank read as 50% here, and a negative step as 10 degrees.
        ['design-pct', !(tensionPct > 0 && tensionPct < 100), 'Enter the design tension, more than 0% and less than 100% of the rated strength.'],
        ['temp-min', coldest === null, 'Enter the lowest temperature of the table.'],
        ['temp-max', hottest === null || hottest < coldest, 'Enter the highest temperature of the table. It can’t be below the lowest one.'],
        ['temp-step', !(step > 0), 'Enter the step of the table. It must be more than 0.'],
      ].find(([, wrong, message]) => wrong && message);
      if (problem) throw Object.assign(new Error(inUnits(problem[2], 'ft')), { field: problem[0] });
      const config = {
        conductor: conductorOf({ index: conductorSel.value, custom: { ...custom, kind: chosenKind() } }),
        spans,
        district: field('district').value,
        designTensionPct: tensionPct,
        stringingTemps: { min: coldest, max: hottest, step },
        maxOperatingTempF: optionalNumber('temp-operating'),
        attachmentHeightFt: height,
        requiredClearanceFt: clearance,
        makerFinalSagFt: optionalNumber('maker-sag'),
      };
      result = runSagTension(config);
      result.inputs._formState = {
        conductorIndex: conductorSel.value,
        spans: document.getElementById('spans').value,
        district: config.district,
        designTensionPct: config.designTensionPct,
        stringingTemps: config.stringingTemps,
        maxOperatingTempF: config.maxOperatingTempF,
        attachmentHeightFt: config.attachmentHeightFt,
        requiredClearanceFt: config.requiredClearanceFt,
        makerFinalSagFt: config.makerFinalSagFt,
        customKind: chosenKind(),
        custom: conductorSel.value === 'custom' ? custom : null,
      };
    } catch (err) {
      // Beside its field where it is about one, else here and in a window.
      if (!showInputError(err, { title: 'Study not run', form, field: err.field || null })) {
        errorsDiv.hidden = false;
        errorsDiv.textContent = explainInputError(err).text;
      }
      runBtn.disabled = false;
      runBtn.textContent = 'Run Sag-Tension';
      return;
    }

    errorsDiv.hidden = true;
    errorsDiv.textContent = '';

    runBtn.disabled = false;
    runBtn.textContent = 'Run Sag-Tension';
    renderResults(result);
    exportBtn.hidden = false;
    saveShownStudy('sagTension', result, captureStudyRunContext('sagTension', { inputs: result.inputs || {}, options: {} }));
  });

  exportBtn.addEventListener('click', () => {
    const s = getStudies().sagTension;
    if (s) saveTextFile('sag-tension.csv', resultToCsv(s));
  });

  function restoreForm(inputs) {
    const fs = inputs && inputs._formState;
    if (!fs) return;
    const set = (id, v) => { const el = document.getElementById(id); if (el && v != null) el.value = v; };
    set('conductor', fs.conductorIndex);
    set('spans', fs.spans);
    set('district', fs.district);
    set('design-pct', fs.designTensionPct);
    if (fs.stringingTemps) {
      set('temp-min', fs.stringingTemps.min);
      set('temp-max', fs.stringingTemps.max);
      set('temp-step', fs.stringingTemps.step);
    }
    set('temp-operating', fs.maxOperatingTempF);
    set('attachment-height', fs.attachmentHeightFt);
    set('required-clearance', fs.requiredClearanceFt);
    set('maker-sag', fs.makerFinalSagFt);
    set('custom-kind', fs.customKind);
    if (fs.custom) Object.entries(CUSTOM).forEach(([key, id]) => set(id, fs.custom[key]));
  }

  // -------------------------------------------------------------------------
  // Rendering
  // -------------------------------------------------------------------------
  function renderResults(result) {
    shown = result;
    const {
      rulingSpan, district, loading, designTensionLb, designTensionPctUts,
      designSagFt, designSupportTensionLb, loadingCases, stringingTable, warnings,
    } = result;
    const f = (x, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : '—');

    const caseRows = loadingCases.map(c => `
      <tr>
        <td>${escapeHtml(c.label)}</td>
        <td>${f(c.tempF, 0)}</td>
        <td>${f(c.unitLoad, 3)}</td>
        <td>${f(c.tensionLb, 0)}</td>
        <td class="${c.tensionPctUts > 60 ? 'result-warn' : ''}">${f(c.tensionPctUts, 1)}%</td>
        <td>${f(c.sagFt, 2)}</td>
      </tr>`).join('');

    const stringRows = stringingTable.map(t => `
      <tr>
        <td>${f(t.tempF, 0)}</td>
        <td>${f(t.tensionLb, 0)}</td>
        <td>${f(t.supportTensionLb, 0)}</td>
        <td>${f(t.sagFt, 2)}</td>
      </tr>`).join('');

    const warningHtml = warnings.length
      ? `<h3>Look at these</h3><ul class="drc-findings" data-units-text="degF ft">${warnings.map(w =>
          `<li class="drc-finding drc-warn"><span class="drc-msg">${escapeHtml(w)}</span></li>`).join('')}</ul>`
      : '';

    const creep = (result.sagStates || []).every(state => Number.isFinite(state.longTermSagFt));
    const states = result.sagStates || [];
    const sagOf = state => (creep ? state.longTermSagFt : state.sagFt);
    const largest = states.find(state => sagOf(state) === Math.max(...states.map(sagOf)));
    const moreOpen = Boolean(resultsDiv.querySelector('.study-more')?.open);
    resultsDiv.innerHTML = `
      <div id="line-answer"></div>
      <div id="st-chart-container" data-units-skip></div>
      <section class="results-panel" aria-labelledby="results-heading">
        <h2 id="results-heading">Sag-Tension Results</h2>
        ${warningHtml}

        <div class="result-group">
          <h3>Sag and tension after the design load</h3>
          <p class="result-warn">${NOT_FOR_STRINGING}</p>
          <div class="table-scroll">
            <table class="data-table" aria-label="Sag and tension after the design load">
              <thead><tr><th data-base-unit="degF">Temp (°F)</th><th data-base-unit="lbf&gt;kN">Horiz. tension (lb)</th><th data-base-unit="lbf&gt;kN">Support tension (lb)</th><th data-base-unit="ft">Sag (ft)</th></tr></thead>
              <tbody>${stringRows}</tbody>
            </table>
          </div>
        </div>

        <details class="study-more"${moreOpen ? ' open' : ''}>
          <summary>Design condition, the longest span and the three NESC districts</summary>
        <div class="result-group">
          <h3>Design condition</h3>
          <table class="data-table" aria-label="Design condition"><tbody>
            <tr><th scope="row">Ruling span</th><td>${f(rulingSpan, 1)} ft</td></tr>
            <tr><th scope="row">Horizontal tension under the design load</th><td data-base-unit="lbf&gt;kN">${f(designTensionLb, 0)} lb</td></tr>
            <tr><th scope="row">Tension at the support</th><td data-base-unit="lbf&gt;kN">${f(designSupportTensionLb, 0)} lb</td></tr>
            <tr><th scope="row">Share of the rated strength</th><td>${f(designTensionPctUts, 1)}%, ${escapeHtml(district.label)} district</td></tr>
            <tr><th scope="row">Sag of the ruling span under the design load</th><td>${f(designSagFt, 2)} ft</td></tr>
            <tr><th scope="row">Load on the conductor</th><td data-base-unit="lbf/ft">${f(loading.wResultant, 3)} lb/ft</td></tr>
          </tbody></table>
        </div>

        ${result.sagStates ? `<div class="result-group">
          <h3>Sag of the longest span, ${f(result.longestSpanFt, 0)} ft</h3>
          <table class="data-table" aria-label="Sag of the longest span">
            <thead><tr><th scope="col">Condition</th><th scope="col" data-base-unit="ft">Sag after the design load (ft)</th>${creep ? '<th scope="col" data-base-unit="ft">Sag after years of creep (ft)</th>' : ''}${Number.isFinite(result.inputs.attachmentHeightFt) ? `<th scope="col" data-base-unit="ft">Above ground after ${creep ? 'years of creep' : 'the design load'} (ft)</th>` : ''}</tr></thead>
            <tbody>${result.sagStates.map(state => `<tr><td>${escapeHtml(state.label)}${state === largest ? ' <strong>(largest)</strong>' : ''}</td><td>${f(state.sagFt, 2)}</td>${creep ? `<td>${f(state.longTermSagFt, 2)}</td>` : ''}${Number.isFinite(result.inputs.attachmentHeightFt) ? `<td>${f(result.inputs.attachmentHeightFt - sagOf(state), 2)}</td>` : ''}</tr>`).join('')}</tbody>
          </table>
        </div>` : ''}

        <div class="result-group">
          <h3>NESC Loading Cases</h3>
          <div class="table-scroll">
            <table class="data-table" aria-label="NESC loading cases">
              <thead><tr><th>District</th><th data-base-unit="degF">Temp (°F)</th><th data-base-unit="lbf/ft">Unit load (lb/ft)</th><th data-base-unit="lbf&gt;kN">Tension (lb)</th><th>% UTS</th><th data-base-unit="ft">Sag (ft)</th></tr></thead>
              <tbody>${caseRows}</tbody>
            </table>
          </div>
        </div>
        </details>
      </section>`;
    drawPictures();
  }

  function drawPictures() {
    renderAnswer(field('line-answer'), describeStudyAnswer('sagTension', shown), { onAction: () => exportBtn.click() });
    if ((shown.stringingTable || []).length > 1) mountChart(field('st-chart-container'), sagChart(shown));
  }
  onUnitsChange(() => { if (shown && field('st-chart-container')) drawPictures(); });

  // -------------------------------------------------------------------------
  // CSV export
  // -------------------------------------------------------------------------
  function resultToCsv(r) {
    const lines = [];
    lines.push('# Overhead Conductor Sag-Tension');
    lines.push(`# Conductor,${r.inputs.conductor.name}`);
    lines.push(`# Ruling span (ft),${r.rulingSpan.toFixed(2)}`);
    lines.push(`# Design,${r.designTensionPctUts.toFixed(1)}% UTS @ ${r.district.label} (${r.designTensionLb.toFixed(0)} lb)`);
    if (r.maximumSag) lines.push(`# Largest sag (ft),${r.maximumSag.sagFt.toFixed(2)},${r.maximumSag.label.replace(/,/g, '')},span (ft) ${r.longestSpanFt}`);
    if (Number.isFinite(r.groundClearanceFt)) lines.push(`# Lowest point above ground (ft),${r.groundClearanceFt.toFixed(2)}`);
    if (Number.isFinite(r.longTerm?.sagFt)) lines.push(`# Largest sag ${r.longTerm.from === 'maker' ? 'entered from the maker or SAG10' : 'after 10 years of creep'} (ft),${r.longTerm.sagFt.toFixed(2)}`);
    if (Number.isFinite(r.longTerm?.clearanceFt)) lines.push(`# Lowest point above ground at that sag (ft),${r.longTerm.clearanceFt.toFixed(2)}`);
    lines.push(...studyLifecycleMetadataLines(r, { assessment: getStudyAssessments().sagTension }));
    lines.push('# --- NESC Loading Cases ---');
    lines.push('District,TempF,UnitLoad_lbft,Tension_lb,Pct_UTS,Sag_ft');
    r.loadingCases.forEach(c => lines.push(
      [c.label, c.tempF, c.unitLoad.toFixed(3), c.tensionLb.toFixed(0), c.tensionPctUts.toFixed(1), c.sagFt.toFixed(2)].join(',')));
    lines.push('# --- Sag and tension after the design load (bare conductor) ---');
    lines.push(`# ${NOT_FOR_STRINGING.replaceAll("\u2019", "'")}`);
    lines.push('TempF,HorizTension_lb,SupportTension_lb,Sag_ft');
    r.stringingTable.forEach(t => lines.push(
      [t.tempF, t.tensionLb.toFixed(0), t.supportTensionLb.toFixed(0), t.sagFt.toFixed(2)].join(',')));
    return lines.join('\n');
  }
});
