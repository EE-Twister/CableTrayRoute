import {
  runOptimalPowerFlow,
  parseFleetCsv,
  fleetToCsv,
  DEFAULT_FLEET,
} from './analysis/optimalPowerFlow.mjs';
import { getOneLine, getStudies, getStudyAssessments, captureStudyRunContext } from './dataStore.mjs';
import { saveShownStudy } from './src/saveShownStudy.mjs';
import { initStudyApprovalPanel } from './src/components/studyApproval.js';
import { initStudyBasisPanel } from './src/components/studyBasis.js';
import { escapeHtml } from './src/htmlUtils.mjs';
import { showAlertModal } from './src/components/modal.js';
import { buildOpfProjectInputs } from './analysis/advancedStudyProjectInputs.mjs';
import { createStudyRunMetadata, isStudyResultStale, staleResultWords } from './analysis/studyResultReadiness.mjs';
import { studyLifecycleMetadataLines } from './analysis/studyExportMetadata.mjs';
import { describeStudyAnswer } from './analysis/studyAnswers.mjs';
import './analysis/answers/power.mjs';
import { mwDigits } from './analysis/answers/dispatchAnswer.mjs';
import { projectValue } from './analysis/valueRecord.mjs';
import { renderAnswer } from './src/components/answerStrip.mjs';
import { clearFieldMessages, showFieldMessage } from './src/components/fieldMessage.js';
import { drawAtWidth, toMarkup } from './src/components/svgKit.mjs';
import { removeValueSource, showValueSource } from './src/components/valueSourceTag.js';
import { drawFleet } from './src/network-studies/dispatchView.mjs';
import { readNumberField } from './src/network-studies/numberField.mjs';

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();

  initStudyBasisPanel('optimalPowerFlow', {
    standard: 'Wood, Wollenberg & Sheblé §3 — Economic Dispatch of Thermal Units; IEEE Std 399-1997 §3',
    clause: 'Equal-incremental-cost (lambda) dispatch with generator min/max limits',
    formulas: [
      'C_i(P) = a_i + b_i·P + c_i·P²  — unit fuel cost ($/h)',
      'IC_i(P) = b_i + 2·c_i·P  — incremental (marginal) cost ($/MWh)',
      'At optimum: IC_i = λ for every unit between its limits',
      'P_i(λ) = (λ − b_i) / (2·c_i), clamped to [Pmin_i, Pmax_i]',
      'Σ P_i = demand + losses',
    ],
    assumptions: [
      'Convex quadratic cost curves (c ≥ 0) per unit',
      'Single-period, deterministic dispatch (no ramp limits or unit commitment)',
      'Losses modelled as a flat percentage of demand (screening level)',
    ],
    limitations: [
      'No transmission line limits, security (N-1), or DC/AC network constraints',
      'No reactive-power / voltage optimisation — real-power dispatch only',
      'For a full AC-OPF couple this with the Load Flow and Contingency studies',
    ],
  });

  initStudyApprovalPanel('optimalPowerFlow');

  const field = id => document.getElementById(id);
  const form = field('opf-form');
  const fleetBody = field('fleet-rows');
  const demandInput = field('demand-mw');
  const lossInput = field('loss-pct');
  const resultsDiv = field('results');
  const exportBtn = field('export-csv-btn');
  const sourceDiv = field('opf-input-source');
  const COSTS = ['a', 'b', 'c'];
  let importedSourceFingerprint = null;
  let isExample = false;
  let shown = null;
  const saved = getStudies().optimalPowerFlow;

  // -------------------------------------------------------------------------
  // Fleet table editing
  // -------------------------------------------------------------------------
  function unitRowHtml(unit = {}) {
    const number = (name, value, label, more = 'min="0"') => `<td><input type="number" class="u-${name}" value="${value ?? ''}" step="any" ${more} aria-label="${label}"></td>`;
    return `<tr class="fleet-row">
      <td><input type="text" class="u-name" value="${escapeHtml(String(unit.name ?? ''))}" aria-label="Name of the generator"></td>
      ${number('pmin', unit.pmin, 'Smallest output (MW)')}${number('pmax', unit.pmax, 'Largest output (MW)')}
      ${number('a', unit.a ?? 0, 'Cost while it runs, a ($/h)', '')}${number('b', unit.b, 'Cost of each MWh, b ($/MWh)', '')}${number('c', unit.c ?? (unit.b === null ? '' : 0), 'Rise with output, c ($/MWh²)')}
      <td><button type="button" class="btn btn-sm remove-row-btn remove-unit" aria-label="Remove this generator">Remove</button></td>
    </tr>`;
  }

  const fleetRows = () => [...fleetBody.querySelectorAll('.fleet-row')];
  const boxOf = (row, name) => row.querySelector(`.u-${name}`);
  const numberIn = box => (box.value.trim() === '' ? null : Number(box.value));
  const isBlank = row => ['pmin', 'pmax', 'b'].every(name => boxOf(row, name).value.trim() === '');

  function setFleet(units) {
    fleetBody.innerHTML = units.map(unitRowHtml).join('');
    drawPicture();
  }

  /** The rows as they stand, right or wrong. An empty row counts for nothing. */
  const readFleet = () => fleetRows().map((row, index) => ({ row, index })).filter(({ row }) => !isBlank(row)).map(({ row, index }) => {
    const name = boxOf(row, 'name').value.trim() || `Generator ${index + 1}`;
    return { id: name, name, pmin: numberIn(boxOf(row, 'pmin')) ?? 0, pmax: numberIn(boxOf(row, 'pmax')), a: numberIn(boxOf(row, 'a')) ?? 0, b: numberIn(boxOf(row, 'b')), c: numberIn(boxOf(row, 'c')) ?? 0 };
  });

  /** The demand against the generators, before anything is run. */
  let picture = null;
  function drawPicture() {
    if (picture) { picture.redraw(); return; }
    const host = field('fleet-picture');
    picture = drawAtWidth(host, width => {
      const demand = numberIn(demandInput);
      host.innerHTML = toMarkup(drawFleet({ units: readFleet(), required: demand === null ? null : demand * (1 + (numberIn(lossInput) ?? 0) / 100), example: isExample }, { width }));
    }, { max: 640, usual: 520 });
  }

  /** What came from the One-Line stops being that once it is typed over. */
  form.addEventListener('input', event => {
    if (event.target.dataset?.valueState) removeValueSource(event.target);
    if (event.target.closest('#fleet-rows') || event.target === demandInput) isExample = false;
    drawPicture();
  });

  fleetBody.addEventListener('click', event => {
    if (!event.target.closest('.remove-unit')) return;
    event.target.closest('.fleet-row').remove();
    drawPicture();
  });

  field('add-unit-btn').addEventListener('click', () => {
    fleetBody.insertAdjacentHTML('beforeend', unitRowHtml());
    drawPicture();
    boxOf(fleetRows().at(-1), 'name').focus();
  });

  function useExample() {
    setFleet(DEFAULT_FLEET);
    demandInput.value = 850;
    removeValueSource(demandInput);
    lossInput.value = 0;
    importedSourceFingerprint = null;
    isExample = true;
    sourceDiv.className = 'field-hint';
    sourceDiv.textContent = 'This is an example from a textbook, with three large generators. Change it to yours.';
    drawPicture();
  }
  field('load-default-btn').addEventListener('click', useExample);

  /** The generators and load of the drawing. A cost that was typed for a generator before is kept, because the One-Line has none. */
  function useProject(imported) {
    const known = new Map([...(saved?.inputs?.units || []), ...(isExample ? [] : readFleet())].filter(unit => Number.isFinite(unit.b)).map(unit => [unit.name, unit]));
    let kept = 0;
    const units = imported.units.map(unit => {
      const before = known.get(unit.name);
      if (unit.b !== null || !before) return unit;
      kept += 1;
      return { ...unit, ...Object.fromEntries(COSTS.map(key => [key, before[key]])) };
    });
    setFleet(units);
    fleetRows().forEach((row, index) => {
      if (units[index].pmax > 0) showValueSource(boxOf(row, 'pmax'), projectValue(units[index].pmax, 'MW', 'One-Line', units[index].name));
    });
    demandInput.value = imported.demandMW > 0 ? Number(imported.demandMW.toPrecision(10)) : '';
    if (imported.demandMW > 0) showValueSource(demandInput, projectValue(imported.demandMW, 'MW', 'One-Line', 'All loads that are fed'));
    else removeValueSource(demandInput);
    importedSourceFingerprint = imported.sourceFingerprint;
    isExample = false;
    const open = units.filter(unit => !Number.isFinite(unit.b));
    const warnings = open.length < imported.missingCostCurves.length ? imported.warnings.filter(text => !/fuel cost/.test(text)) : imported.warnings;
    sourceDiv.className = warnings.length || open.length ? 'result-warn' : 'result-ok';
    sourceDiv.textContent = `${units.length === 1 ? 'One generator' : `${units.length} generators`} and ${imported.demandMW.toFixed(mwDigits(imported.demandMW))} MW of load from the One-Line. A utility isn’t counted.${kept ? ` The cost you entered before was kept for ${kept === units.length ? 'each of them' : kept}.` : ''}${warnings.length ? ` ${warnings.join(' ')}` : ''}`;
    drawPicture();
  }

  field('import-project-fleet-btn').addEventListener('click', () => {
    const imported = buildOpfProjectInputs(getOneLine());
    if (imported.units.length === 0) {
      const message = 'No generator components were found on the project One-Line.';
      sourceDiv.className = 'result-fail';
      sourceDiv.textContent = message;
      showAlertModal('Project Data Incomplete', message, { variant: 'danger' });
      return;
    }
    useProject(imported);
    exportBtn.hidden = true;
  });

  field('fuel-cost-btn').addEventListener('click', () => {
    clearFieldMessages(field('fuel-cost'));
    const heatRate = readNumberField(field('heat-rate'), { above: 0, unit: 'Btu/kWh' });
    const price = readNumberField(field('fuel-price'), { above: 0 });
    if (heatRate === null || price === null) return;
    // Btu/kWh x 1,000 kWh/MWh x $/1,000,000 Btu.
    const cost = Number((heatRate * price / 1000).toPrecision(6));
    const open = fleetRows().filter(row => !isBlank(row) && boxOf(row, 'b').value.trim() === '');
    if (!open.length) { showFieldMessage(field('heat-rate'), `This gives ${cost} $/MWh. Every generator already has a cost, so none was changed.`); return; }
    open.forEach(row => {
      boxOf(row, 'b').value = cost;
      if (boxOf(row, 'c').value.trim() === '') boxOf(row, 'c').value = 0;
    });
    drawPicture();
  });

  field('fleet-file').addEventListener('change', () => {
    const importInput = field('fleet-file');
    const file = importInput.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = ev => {
      try {
        const units = parseFleetCsv(String(ev.target.result));
        if (units.length === 0) throw new Error('No valid generator rows found in the file.');
        setFleet(units);
        isExample = false;
      } catch (err) {
        showAlertModal('Import Error', err.message, { variant: 'danger' });
      }
      importInput.value = '';
    };
    reader.readAsText(file);
  });

  field('export-fleet-btn').addEventListener('click', () => {
    download('generator-fleet.csv', fleetToCsv(readFleet()), 'text/csv');
  });

  // -------------------------------------------------------------------------
  // A saved run, the One-Line, or the example
  // -------------------------------------------------------------------------
  if (saved && saved.inputs && Array.isArray(saved.inputs.units)) {
    setFleet(saved.inputs.units);
    demandInput.value = saved.inputs.demandMW;
    lossInput.value = saved.inputs.lossPercent ?? 0;
    drawPicture();
    const currentFingerprint = buildOpfProjectInputs(getOneLine()).sourceFingerprint;
    const assessment = getStudyAssessments().optimalPowerFlow || null;
    const stale = saved.runMetadata?.sourceFingerprint
      ? isStudyResultStale(saved, currentFingerprint, assessment)
      : false;
    show(saved, assessment);
    exportBtn.hidden = saved.runMetadata?.valid !== true || stale;
    sourceDiv.className = stale ? 'result-warn' : 'field-hint';
    sourceDiv.textContent = stale
      ? `${staleResultWords(assessment).text} Import from the project and run again.`
      : (saved.runMetadata?.source === 'project-one-line' ? 'These are the inputs of the saved run. They came from the One-Line.' : 'These are the inputs of the saved run.');
  } else {
    const imported = buildOpfProjectInputs(getOneLine());
    if (imported.units.length) useProject(imported); else useExample();
  }

  // -------------------------------------------------------------------------
  // Run
  // -------------------------------------------------------------------------

  /** The inputs, or null after each wrong one got its message. */
  function readInputs() {
    clearFieldMessages(form);
    let wrong = false;
    const say = (box, text) => { showFieldMessage(box, text); wrong = true; };
    const rows = fleetRows().filter(row => !isBlank(row));
    if (!rows.length) say(field('add-unit-btn'), 'Add at least one generator.');
    rows.forEach(row => {
      const [pmin, pmax, a, b, c] = ['pmin', 'pmax', 'a', 'b', 'c'].map(name => numberIn(boxOf(row, name)));
      if (!(pmax > 0)) say(boxOf(row, 'pmax'), 'Enter an output above 0 MW.');
      if (!((pmin ?? 0) >= 0)) say(boxOf(row, 'pmin'), 'Enter 0 MW or more.');
      else if (pmax > 0 && pmin > pmax) say(boxOf(row, 'pmin'), 'Enter an output that is not above the largest one.');
      if (b === null || !Number.isFinite(b)) say(boxOf(row, 'b'), 'Enter the cost of each MWh.');
      if (!((c ?? 0) >= 0)) say(boxOf(row, 'c'), 'Enter 0 or more.');
      if (!Number.isFinite(a ?? 0)) say(boxOf(row, 'a'), 'Enter a number.');
    });
    const demand = readNumberField(demandInput, { min: 0, unit: 'MW' });
    const lossPercent = lossInput.value.trim() === '' ? 0 : readNumberField(lossInput, { min: 0, max: 99, unit: '%' });
    return wrong || demand === null || lossPercent === null ? null : { units: readFleet(), demand, lossPercent };
  }

  form.addEventListener('submit', e => {
    e.preventDefault();
    const inputs = readInputs();
    if (!inputs) {
      block('Complete the marked fields.');
      form.querySelector('[aria-invalid="true"]')?.focus();
      return;
    }
    let result;
    try {
      result = runOptimalPowerFlow(inputs.units, inputs.demand, { lossPercent: inputs.lossPercent });
    } catch (err) {
      block(`Study not run. ${err.message}`);
      return;
    }
    result.runMetadata = createStudyRunMetadata(
      'optimalPowerFlow',
      { ready: result.feasible === true, sourceFingerprint: importedSourceFingerprint, counts: { units: inputs.units.length } },
      { valid: result.feasible === true, convergedCount: result.feasible ? 1 : 0, totalCount: 1 },
      { source: importedSourceFingerprint ? 'project-one-line' : 'manual', persisted: result.feasible === true }
    );
    show(result);
    exportBtn.hidden = !result.feasible;
    if (result.feasible) {
      saveShownStudy('optimalPowerFlow', result, captureStudyRunContext('optimalPowerFlow', { inputs: result.inputs || {}, options: {} }));
    }
  });

  exportBtn.addEventListener('click', () => {
    if (shown) download('economic-dispatch.csv', resultToCsv(shown), 'text/csv');
  });

  // -------------------------------------------------------------------------
  // The result
  // -------------------------------------------------------------------------
  function block(text) {
    shown = null;
    exportBtn.hidden = true;
    resultsDiv.innerHTML = `<div class="result-card result-warn" role="status"><p>${escapeHtml(text)}</p></div>`;
  }

  function show(result, assessment = null) {
    shown = result;
    const digits = mwDigits(result.dispatch.reduce((sum, unit) => sum + unit.pmax, 0));
    const money = value => (value === null || value === undefined ? '—' : `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
    const state = unit => (unit.pmin >= unit.pmax ? 'Fixed output' : unit.atLimit === 'max' ? 'At its maximum' : unit.atLimit === 'min' ? 'At its minimum' : 'Between its limits');
    resultsDiv.innerHTML = `<h2>Results</h2><div id="opf-answer"></div>
      ${result.feasible ? '' : '<p class="field-hint">This run was not saved, because the generators can’t meet the demand.</p>'}
      <h3>Output of each generator</h3><div id="opf-chart-container"></div>
      <div class="table-scroll"><table class="data-table" aria-label="Economic dispatch by unit">
        <thead><tr><th scope="col">Generator</th><th scope="col">Output (MW)</th><th scope="col">Share of its maximum</th><th scope="col">Its next MWh costs</th><th scope="col">Cost in an hour</th><th scope="col">State</th></tr></thead>
        <tbody>${result.dispatch.map(unit => `<tr><th scope="row">${escapeHtml(unit.name)}</th><td>${unit.output.toFixed(digits)}</td><td>${unit.loadingPct.toFixed(1)}%</td><td>${money(unit.incrementalCost)}</td><td>${money(unit.cost)}</td><td>${state(unit)}</td></tr>`).join('')}</tbody>
      </table></div>
      <p class="field-hint">All together ${money(result.totalCostPerHr)} an hour, ${money(result.avgSystemCost)} for each MWh on average. An equal share of each range would cost ${money(result.naiveCostPerHr)}.</p>`;
    renderAnswer(field('opf-answer'), describeStudyAnswer('optimalPowerFlow', result, { assessment }));
    const host = field('opf-chart-container');
    drawAtWidth(host, width => { host.innerHTML = toMarkup(drawFleet({ units: result.dispatch, required: result.requiredGenMW }, { width })); }, { max: 760 });
  }

  // -------------------------------------------------------------------------
  // CSV export of results
  // -------------------------------------------------------------------------
  function resultToCsv(r) {
    const lines = [];
    lines.push('# Economic Dispatch Results');
    lines.push(`# System lambda ($/MWh),${r.systemLambda.toFixed(4)}`);
    lines.push(`# Demand (MW),${r.demandMW}`);
    lines.push(`# Losses (MW),${r.lossesMW.toFixed(2)}`);
    lines.push(`# Total cost ($/h),${r.totalCostPerHr.toFixed(2)}`);
    lines.push(`# Savings vs naive ($/h),${r.savingsPerHr.toFixed(2)}`);
    lines.push(...studyLifecycleMetadataLines(r, { assessment: getStudyAssessments().optimalPowerFlow }));
    lines.push('Unit,Pmin_MW,Pmax_MW,Output_MW,Loading_pct,IncrCost_$/MWh,Cost_$/h,Status');
    r.dispatch.forEach(d => {
      lines.push([
        d.name, d.pmin, d.pmax, d.output.toFixed(2), d.loadingPct.toFixed(1),
        d.incrementalCost.toFixed(4), d.cost.toFixed(2), d.atLimit || 'marginal',
      ].join(','));
    });
    return lines.join('\n');
  }

  function download(filename, text, mime) {
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }
});
