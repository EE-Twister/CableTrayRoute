import {
  runQuasiDynamicInParts,
  compactQuasiDynamic,
  hourText,
  parseProfileCsv,
  builtinDailyProfile,
  builtinAnnualProfile,
} from './analysis/quasiDynamic.mjs';
import { createStudyRunMetadata, evaluateConvergenceCoverage } from './analysis/studyResultReadiness.mjs';
import { getStudyAssessments } from './dataStore.mjs';
import { initStudyApprovalPanel } from './src/components/studyApproval.js';
import { initStudyBasisPanel } from './src/components/studyBasis.js';
import { escapeHtml } from './src/htmlUtils.mjs';
import { studyLifecycleMetadataRows } from './analysis/studyExportMetadata.mjs';
import { guardSpreadsheetText } from './utils/csv.mjs';
import { renderAnswer } from './src/components/answerStrip.mjs';
import { mountChart } from './src/components/chartKit.mjs';
import { clearFieldMessage, showFieldMessage } from './src/components/fieldMessage.js';
import { drawAtWidth, toMarkup } from './src/components/svgKit.mjs';
import { mountNetworkStudy, networkAnswer } from './src/network-studies/networkStudyForm.mjs';
import { readNumberField } from './src/network-studies/numberField.mjs';
import { profileChart, profileWords, seriesCharts, stepVoltages, voltageMap, voltageMapNode } from './src/network-studies/profileViews.mjs';

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();

  initStudyBasisPanel('quasiDynamic', {
    standard: 'IEEE Std 399-1997 §14 — Industrial and Commercial Power Systems Analysis',
    clause: 'Quasi-dynamic (time-series) load flow — uniform profile scaling over Newton-Raphson solver',
    formulas: [
      'Pd_t = Pd_base × loadScale_t  — bus real load at timestep t',
      'Pg_t = Pg_base × genScale_t  — bus generation at timestep t',
      'E_loss = Σ P_loss_t × Δt  — cumulative energy loss (kWh, Δt = 1 h per step)',
      'Load factor = P_avg / P_peak',
    ],
    assumptions: [
      'Each timestep solved independently (no ramp limits or inter-period dynamics)',
      'Uniform load scaling: all buses use the same loadScale multiplier',
      'Uniform gen scaling: all generators use the same genScale multiplier',
      'ANSI C84.1 Range A voltage limits: 0.95–1.05 pu',
    ],
    limitations: [
      'No economic dispatch or generator cost curves (see OPF study for that)',
      'No inertia or frequency response modelling',
      'Bus-by-bus load profiles require custom model input via the REST API',
    ],
    benchmarkId: 'quasi-dynamic-load-flow',
  });

  initStudyApprovalPanel('quasiDynamic');

  const form      = document.getElementById('qd-form');
  const output    = document.getElementById('results');
  const exportBtn = document.getElementById('export-csv-btn');
  const presetSel = document.getElementById('profile-preset');
  const fileInput = document.getElementById('profile-file');
  const textArea  = document.getElementById('profile-text');
  const baseField = document.getElementById('base-mva');
  const phaseSel  = document.getElementById('balanced-select');
  const chartHost = document.getElementById('profile-chart');
  const wordsLine = document.getElementById('profile-words');
  let picture = null;

  /** Rows that hold something but no numbers are left out by the reader, so say how many. */
  const unreadRows = (text, read) => text.split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#') && !/^hour/i.test(line)).length - read;

  function drawProfile() {
    const profiles = parseProfileCsv(textArea.value);
    const model = profileChart(profiles);
    const left = unreadRows(textArea.value, profiles.length);
    wordsLine.textContent = `${profileWords(profiles) || 'No row with numbers yet.'}${left > 0 ? ` ${left} ${left === 1 ? 'row has' : 'rows have'} no usable numbers and ${left === 1 ? 'is' : 'are'} left out.` : ''}`;
    if (!model) { picture?.destroy(); picture = null; return; }
    if (picture) picture.update(model); else picture = mountChart(chartHost, model, { table: false });
  }

  const fillProfile = profiles => { textArea.value = profileToText(profiles); clearFieldMessage(textArea); drawProfile(); };
  presetSel.addEventListener('change', () => {
    if (presetSel.value === 'daily') fillProfile(builtinDailyProfile());
    else if (presetSel.value === 'annual') fillProfile(builtinAnnualProfile());
  });
  textArea.addEventListener('input', () => { presetSel.value = 'none'; drawProfile(); });
  fileInput.addEventListener('change', () => {
    const file = fileInput.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = e => {
      textArea.value = e.target.result;
      presetSel.value = 'none';
      textArea.dispatchEvent(new Event('change', { bubbles: true }));
      drawProfile();
    };
    reader.readAsText(file);
  });
  textArea.value = profileToText(builtinDailyProfile());
  presetSel.value = 'daily';

  const readOptions = () => {
    const baseMVA = readNumberField(baseField, { above: 0, unit: 'MVA' });
    const profiles = parseProfileCsv(textArea.value);
    if (!profiles.length) showFieldMessage(textArea, 'Enter a profile: one row for each hour, with the hour and the share of the load.');
    return baseMVA === null || !profiles.length ? null : { baseMVA, balanced: phaseSel.value !== 'unbalanced', profiles };
  };

  /** @param {any} result a new one, or a saved one of any age */
  function show(result, how) {
    const charts = seriesCharts(result);
    const map = voltageMap(result);
    output.innerHTML = `<h2 id="results-heading">Results</h2><div id="qd-answer"></div>
      ${charts ? '<div id="qd-load-chart"></div><div id="qd-voltage-chart"></div>' : ''}
      ${map ? `<section class="study-picture"><h3>The worst voltage in each hour</h3><div id="qd-map"></div><p class="field-hint">${escapeHtml(map.words)}</p></section>` : ''}
      <h3>Voltage range of each bus</h3>${rangeTable(result.busEnvelope)}
      <details class="study-more"><summary>Every bus at the highest and at the lowest load</summary>${snapshot(result.peakStep, 'Highest load')}${snapshot(result.valleyStep, 'Lowest load')}</details>
      ${result.warnings?.length ? `<h3>Notes from the run</h3><ul>${result.warnings.map(text => `<li>${escapeHtml(text)}</li>`).join('')}</ul>` : ''}`;
    renderAnswer(document.getElementById('qd-answer'), networkAnswer('quasiDynamic', result, how));
    if (charts) {
      mountChart(document.getElementById('qd-load-chart'), charts.load);
      mountChart(document.getElementById('qd-voltage-chart'), charts.voltage);
    }
    if (map) { const host = document.getElementById('qd-map'); drawAtWidth(host, width => { host.innerHTML = toMarkup(voltageMapNode(map, { width })); }); }
  }

  const study = mountNetworkStudy({
    studyKey: 'quasiDynamic', form, host: document.getElementById('network-source'), output, exportButton: exportBtn, readOptions, show,
    recordOf: options => ({ inputs: options, options: {} }),
    problem: result => (result?.inputs && result.runMetadata?.valid !== false && result.busEnvelope?.length ? ''
      : result?.runMetadata?.convergence?.message || 'No hour has a solution, so there is nothing to show. Check the network and the profile.'),
    restore: restoreForm,
    async run({ model, readiness, options, work }) {
      const { profiles, ...rest } = options;
      const result = await runQuasiDynamicInParts(model, profiles, rest, work);
      if (!result) return null;
      result.inputs._formState = rest;
      const coverage = evaluateConvergenceCoverage(result.convergedCount, result.timestepCount, { minimumRatio: 1, minimumConverged: profiles.length });
      result.runMetadata = createStudyRunMetadata('quasiDynamic', readiness, coverage, { source: 'One-Line Diagram', profileRows: profiles.length });
      if (!coverage.valid) throw new Error(coverage.message);
      result.persisted = true;
      return compactQuasiDynamic(result);
    },
  });
  drawProfile();

  exportBtn.addEventListener('click', () => {
    const result = study.current()?.result;
    if (result) exportCsv(result);
  });

  function restoreForm(result) {
    // Results of an older version hold the profile a second time, in _formState.
    const saved = { ...result.inputs?.opts, ...result.inputs?._formState };
    const profiles = saved.profiles || result.inputs?.profiles;
    if (saved.baseMVA != null) baseField.value = saved.baseMVA;
    phaseSel.value = saved.balanced === false ? 'unbalanced' : 'balanced';
    if (!profiles?.length) return;
    textArea.value = profileToText(profiles);
    presetSel.value = textArea.value === profileToText(builtinDailyProfile()) ? 'daily' : textArea.value === profileToText(builtinAnnualProfile()) ? 'annual' : 'none';
  }

  function profileToText(profiles) {
    const header = '# hour, loadScale, genScale';
    const rows = profiles.map(p => `${p.hour}, ${p.loadScale.toFixed(4)}, ${p.genScale.toFixed(4)}`);
    return [header, ...rows].join('\n');
  }

  function rangeTable(buses) {
    const word = risk => ({ fail: ['fail', 'Out of range'], warn: ['warn', 'Near the limit'], pass: ['pass', 'Fine'] })[risk] || ['na', 'Not checked'];
    const cell = (value, risk) => `<td>${value.toFixed(4)} <span class="outage-word" data-status="${word(risk)[0]}">${word(risk)[1]}</span></td>`;
    return `<div class="table-scroll"><table class="data-table"><thead><tr><th scope="col">Bus</th><th scope="col">Lowest (pu)</th><th scope="col">Highest (pu)</th></tr></thead>
      <tbody>${[...buses].sort((a, b) => a.minVm - b.minVm).map(bus => `<tr><th scope="row">${escapeHtml(bus.label)}</th>${cell(bus.minVm, bus.minRisk)}${cell(bus.maxVm, bus.maxRisk)}</tr>`).join('')}</tbody></table></div>`;
  }

  function snapshot(step, title) {
    if (!step?.buses) return '';
    return `<h4>${title}, ${hourText(step.hour)}</h4><p class="field-hint">${(step.loadScale * 100).toFixed(1)}% of what is drawn: ${step.totalLoadKw.toFixed(1)} kW, with ${step.totalLossKw.toFixed(2)} kW lost.</p>
      <div class="table-scroll"><table class="data-table"><thead><tr><th scope="col">Bus</th><th scope="col">Voltage (pu)</th><th scope="col">Load (kW)</th><th scope="col">Generation (kW)</th></tr></thead>
      <tbody>${step.buses.map(bus => `<tr><th scope="row">${escapeHtml(bus.label)}</th><td>${bus.Vm.toFixed(4)}</td><td>${(bus.Pd ?? 0).toFixed(1)}</td><td>${(bus.Pg ?? 0).toFixed(1)}</td></tr>`).join('')}</tbody></table></div>`;
  }

  function encodeCsvCell(value) {
    return `"${guardSpreadsheetText(value).replaceAll('"', '""')}"`;
  }

  function exportCsv(result) {
    const rows = ['hour,loadScale,genScale,converged,totalLoadKw,totalLossKw,minVm_pu,maxVm_pu'];
    for (const t of result.timeSeries) {
      const volts = stepVoltages(t);
      rows.push(`${t.hour},${t.loadScale},${t.genScale},${t.converged},${(t.totalLoadKw ?? 0).toFixed(3)},${(t.totalLossKw ?? 0).toFixed(4)},${volts ? volts.min.toFixed(4) : ''},${volts ? volts.max.toFixed(4) : ''}`);
    }
    rows.push('');
    rows.push('Bus voltage envelope:');
    rows.push('busId,busLabel,maxVm_pu,minVm_pu,maxResult,minResult');
    for (const b of result.busEnvelope) {
      rows.push(`${encodeCsvCell(b.id)},${encodeCsvCell(b.label)},${b.maxVm.toFixed(4)},${b.minVm.toFixed(4)},${b.maxRisk},${b.minRisk}`);
    }
    rows.push('');
    studyLifecycleMetadataRows(result, { assessment: getStudyAssessments().quasiDynamic }).forEach(([key, value]) => rows.push(`${encodeCsvCell(key)},${encodeCsvCell(value)}`));
    const blob = new Blob([rows.join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'quasi-dynamic-results.csv';
    a.click();
    URL.revokeObjectURL(url);
  }
});
