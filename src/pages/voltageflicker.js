import { classifyFlickerRisk, PLT_LIMIT, PST_LIMIT, runVoltageFlickerStudy } from '../../analysis/voltageFlicker.mjs';
import { START_POWER_FACTOR } from '../../analysis/motorStartStep.mjs';
import { mountChart } from '../components/chartKit.mjs';
import { needNumber, readNumber, reportProblems } from '../components/numberFields.js';
import { statusBadgeHtml } from '../components/resultViz.mjs';
import { flickerCurveModel } from '../quality/flickerCurve.mjs';
import { showStudyAnswer } from '../quality/studyAnswer.mjs';
import { getStudies, getStudyAssessments, getStudyDependencySnapshots, getStudyProvenance, getLoads, getEquipment, getCables, captureStudyRunContext, hasNamedProjectContext } from '../../dataStore.mjs';
import { saveShownStudy } from '../saveShownStudy.mjs';
import { initStudyApprovalPanel } from '../components/studyApproval.js';
import { initStudyBasisPanel } from '../components/studyBasis.js';
import { escapeHtml } from '../htmlUtils.mjs';
import {
  buildVoltageFlickerProjectInputs,
  createStudyInputSnapshot,
  withStudyProvenance,
} from '../../analysis/projectIntegration.mjs';
import {
  applyLinkedValue,
  attachProjectSourceBadge,
  bindProjectField,
  renderProjectInputPanel,
  showProjectValueNote,
} from '../components/projectInputBinding.js';
import { showFieldMessage, showFieldMessages, showInputError } from '../components/fieldMessage.js';

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();

  initStudyBasisPanel('voltageFlicker', {
    standard: 'IEC 61000-4-15 (Pst, Plt), IEC 61000-3-3 (limits)',
    clause: 'Analytical method for step changes: IEC 61000-3-3 clause 4.2.3, D-A-CH-CZ Technical Rules, Part A, clause 4.2.1.1',
    formulas: [
      'd = (ΔP·R + ΔQ·X) / V²: voltage change of a step at the PCC',
      'Pst = (Σ 2.4 · d^3.2 / 600 s)^(1/3.2), about 0.365 · d · r^0.31 for r changes a minute',
      'Never below the published Pst = 1 curve, which alone counts above one change a second',
      'Plt = (1/N × Σ Pst_i³)^(1/3): long-term flicker over N = 12 periods',
    ],
    assumptions: [
      'The source is its short-circuit strength and X/R ratio at the PCC',
      'Each voltage change is a sudden step (shape factor 1)',
      'The 230 V, 60 W lamp of the standard flickermeter',
    ],
    limitations: [
      'Not a flickermeter: measured or irregular voltage waveforms need one',
      'Ramps and slow changes flicker less than shown here',
      'Curves for 120 V lamps (IEEE 1453) are not included. They allow larger steps',
    ],
    benchmarkId: 'iec61000-4-15',
  });
  initStudyApprovalPanel('voltageFlicker');

  const form = document.getElementById('flicker-form');
  const resultsDiv = document.getElementById('results');
  const projectOverrides = new Set();
  let projectInputModel = null;

  function readProjectInputModel() {
    return buildVoltageFlickerProjectInputs({
      loads: getLoads(), equipment: getEquipment(), cables: getCables(), studies: getStudies(), studyAssessments: getStudyAssessments(),
    });
  }

  function bindLoadStepRow(row) {
    if (!projectInputModel) return;
    row.querySelectorAll('input,select').forEach(element => {
      bindProjectField(element, projectInputModel.bindings.loadSteps, projectOverrides, 'loadSteps');
    });
  }

  function applyProjectInputs(force = false) {
    projectInputModel = readProjectInputModel();
    const fields = {
      systemKva: 'system-kva', xrRatio: 'xr-ratio', nominalVoltageKv: 'nominal-kv',
    };
    Object.entries(fields).forEach(([fieldName, id]) => {
      const element = document.getElementById(id);
      const binding = projectInputModel.bindings[fieldName];
      bindProjectField(element, binding, projectOverrides, fieldName);
      if (applyLinkedValue(element, projectInputModel.inputs[fieldName], projectOverrides, fieldName, binding, { force })) {
        attachProjectSourceBadge(element, binding.sourceLabel);
      }
    });
    showProjectValueNote(document.getElementById('system-kva'), projectOverrides.has('systemKva') ? '' : projectInputModel.faultNote);
    if ((!projectOverrides.has('loadSteps') || force) && projectInputModel.inputs.loadSteps.length) {
      if (force) projectOverrides.delete('loadSteps');
      document.getElementById('load-steps-list').innerHTML = '';
      projectInputModel.inputs.loadSteps.forEach(step => addLoadStepRow(step.label, step.loadKw, step.repetitionsPerHour, step.type, step.powerFactor));
    }
    const note = document.getElementById('load-steps-note');
    note.textContent = projectOverrides.has('loadSteps') ? '' : projectInputModel.stepNote;
    note.hidden = !note.textContent;
  }

  projectInputModel = readProjectInputModel();
  // Used by itself the page has nothing to link to.
  if (hasNamedProjectContext()) renderProjectInputPanel({
    container: form,
    title: 'Flicker inputs linked to this project',
    bindings: projectInputModel.bindings,
    missing: projectInputModel.missing,
    onRefresh: () => applyProjectInputs(true),
  });

  document.getElementById('add-load-step-btn').addEventListener('click', () => addLoadStepRow());

  // Restore saved result or add a default row
  const saved = getStudies().voltageFlicker;
  if (saved) {
    (saved.projectLink?.overrides || []).forEach(field => projectOverrides.add(field));
    restoreForm(saved.inputs);
    renderResults(saved, { restored: true });
  } else if (!projectInputModel.inputs.loadSteps.length) {
    addLoadStepRow('', 1000, 10, 'Other');
  }
  // Linked now and not at the first run, which would put the project's value over one typed by then.
  applyProjectInputs(false);

  form.addEventListener('submit', e => {
    e.preventDefault();
    applyProjectInputs(false);
    const inputs = readInputs();
    if (!inputs) return;
    let result;
    try {
      const snapshot = createStudyInputSnapshot('voltageFlicker', inputs, projectInputModel.bindings, projectOverrides);
      result = withStudyProvenance(runVoltageFlickerStudy(inputs), snapshot);
    } catch (err) {
      showInputError(err, { title: 'Study not run' });
      return;
    }

    const sourceStudy = ['systemKva', 'xrRatio'].filter(fieldName => !projectOverrides.has(fieldName))
      .map(fieldName => projectInputModel?.bindings?.[fieldName]?.sourcePath || '')
      .find(path => path.startsWith('studyResults.'))?.split('.')[1];
    const runContext = captureStudyRunContext('voltageFlicker', {
      inputs: result.inputs || {},
      options: {},
      dependencies: sourceStudy ? getStudyDependencySnapshots('voltageFlicker', getStudies(), getStudyProvenance(), [sourceStudy]) : [],
    });

    renderResults(result);
    saveShownStudy('voltageFlicker', result, runContext);
  });

  // -----------------------------------------------------------------------
  // Form reading
  // -----------------------------------------------------------------------
  function readInputs() {
    const problems = [];
    const systemKva = needNumber('system-kva', problems, 'Enter a short-circuit strength above 0 kVA.', value => value > 0);
    const xrRatio = needNumber('xr-ratio', problems, 'Enter an X/R ratio above 0.', value => value > 0);
    const loadPowerFactor = needNumber('load-pf', problems, 'Enter a power factor above 0 and up to 1.', value => value > 0 && value <= 1);

    const nominal = document.getElementById('nominal-kv');
    if (nominal.value.trim() && !(Number(nominal.value) > 0)) problems.push(['nominal-kv', 'Enter a voltage above 0 kV, or leave it blank.']);

    const rows = [...document.querySelectorAll('#load-steps-list .dynamic-row')];
    // A row where nothing is typed is no step.
    const used = rows.filter(row => ['.load-label', '.load-kw'].some(selector => row.querySelector(selector).value.trim()));
    if (!used.length) {
      const first = rows[0]?.querySelector('.load-kw');
      if (first) showFieldMessage(first, 'Enter at least one load step.', { focus: true });
      else document.getElementById('add-load-step-btn').focus();
      return null;
    }
    const wrong = [];
    const loadSteps = used.map(row => {
      const [kw, rate, pf] = [row.querySelector('.load-kw'), row.querySelector('.load-rph'), row.querySelector('.load-step-pf')];
      if (!(Number(kw.value) > 0)) wrong.push([kw, 'Enter a step above 0 kW.']);
      if (!(Number(rate.value) > 0)) wrong.push([rate, 'Enter how often it happens, above 0.']);
      if (pf.value.trim() && !(Number(pf.value) > 0 && Number(pf.value) <= 1)) wrong.push([pf, 'Enter a power factor above 0 and up to 1, or leave it blank for the one above.']);
      return {
        label: row.querySelector('.load-label').value.trim() || 'Load Step',
        loadKw: Number(kw.value),
        ...(pf.value.trim() ? { powerFactor: Number(pf.value) } : {}),
        repetitionsPerHour: Number(rate.value),
        type: row.querySelector('.load-type-select')?.value || 'Other',
      };
    });

    const series = document.getElementById('pst-series');
    const parts = series.value.trim() ? series.value.trim().split(/[\s,;]+/).filter(Boolean).map(Number) : [];
    // A value that can't be read must not drop out of the average unseen.
    if (parts.some(value => !Number.isFinite(value) || value < 0)) wrong.push([series, 'Enter numbers of 0 or more, with commas between them.']);
    if (parts.length > 12) wrong.push([series, `Enter up to 12 values. There are ${parts.length}.`]);

    if (reportProblems(problems)) return null;
    if (showFieldMessages(wrong)) return null;
    return {
      studyLabel: '',
      nominalVoltageKv: readNumber('nominal-kv'),
      systemKva, xrRatio, loadPowerFactor, loadSteps,
      pstSeriesForPlt: parts.length ? parts : null,
    };
  }

  // -----------------------------------------------------------------------
  // Dynamic row builder
  // -----------------------------------------------------------------------
  function sanitizeNumberForInput(value, fallback) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }

  function addLoadStepRow(label = '', kw = 1000, rph = 10, type = 'Other', pf = null) {
    const container = document.getElementById('load-steps-list');
    const row = document.createElement('tr');
    const safeKw = sanitizeNumberForInput(kw, 1000);
    const safeRph = sanitizeNumberForInput(rph, 10);
    row.className = 'dynamic-row';
    row.innerHTML = `
      <td><input type="text" class="load-label" value="${escapeHtml(label)}" placeholder="Such as Pump 1" aria-label="Name of the load step"></td>
      <td><input type="number" class="load-kw" min="0.001" step="any" value="${safeKw}" aria-label="Step load (kW)" required></td>
      <td><input type="number" class="load-step-pf" min="0.05" max="1" step="any" value="${pf > 0 ? sanitizeNumberForInput(pf, '') : ''}" placeholder="As above" aria-label="Power factor of the step"></td>
      <td><input type="number" class="load-rph" min="0.001" step="any" value="${safeRph}" aria-label="Voltage changes per hour" required></td>
      <td><select class="load-type-select" aria-label="Load type">
        ${['Arc Furnace', 'Motor Start', 'Welder', 'Wind Turbine', 'Other'].map(name => `<option${type === name ? ' selected' : ''}>${name}</option>`).join('')}
      </select></td>
      <td><button type="button" class="btn btn-icon remove-row-btn" aria-label="Remove this load step">×</button></td>`;
    row.querySelector('.remove-row-btn').addEventListener('click', () => row.remove());
    // The power factor above is that of a running load.
    row.querySelector('.load-type-select').addEventListener('change', event => {
      const own = row.querySelector('.load-step-pf');
      if (event.target.value === 'Motor Start' && !own.value) own.value = START_POWER_FACTOR;
    });
    container.appendChild(row);
    bindLoadStepRow(row);
  }

  // -----------------------------------------------------------------------
  // Form restoration from saved result
  // -----------------------------------------------------------------------
  function restoreForm(inputs) {
    if (!inputs) return;
    const set = (id, v) => { const el = document.getElementById(id); if (el && v != null) el.value = v; };
    set('system-kva', inputs.systemKva);
    set('xr-ratio', inputs.xrRatio);
    set('load-pf', inputs.loadPowerFactor);
    // A blank stays blank. The page's 0.48 would look like something they entered.
    if ('nominalVoltageKv' in inputs) document.getElementById('nominal-kv').value = inputs.nominalVoltageKv ?? '';
    if (Array.isArray(inputs.pstSeriesForPlt) && inputs.pstSeriesForPlt.length > 0) {
      set('pst-series', inputs.pstSeriesForPlt.join(', '));
    }
    document.getElementById('load-steps-list').innerHTML = '';
    // A step without a name is run as "Load Step"; the field was empty.
    (inputs.loadSteps || []).forEach(s => addLoadStepRow(s.label === 'Load Step' ? '' : s.label, s.loadKw, s.repetitionsPerHour, s.type || 'Other', s.powerFactor));
  }

  // -----------------------------------------------------------------------
  // Results rendering
  // -----------------------------------------------------------------------
  /** @param {{ restored?: boolean }} [options] `restored` for the result that was saved earlier */
  function renderResults(result, { restored = false } = {}) {
    const { loadStepResults: steps, worstPst, plt, pltSource, warnings } = result;
    const badge = risk => statusBadgeHtml({ fail: 'fail', marginal: 'warn' }[risk] || 'pass', { fail: 'FAIL', marginal: 'MARGINAL' }[risk] || 'PASS');
    const all = result.combinedPst ?? worstPst;
    const rows = [...steps].sort((a, b) => b.pst - a.pst).map(step => `
      <tr>
        <th scope="row">${escapeHtml(step.label)}</th>
        <td>${step.loadKw.toLocaleString()}</td>
        <td>${step.powerFactor ?? result.inputs?.loadPowerFactor ?? ''}</td>
        <td>${step.repetitionsPerHour}</td>
        <td>${step.deltaVPercent.toFixed(3)}</td>
        <td><strong>${step.pst.toFixed(3)}</strong></td>
        <td>${step.pstLimitPct}%</td>
        <td>${badge(step.pstRisk)}</td>
      </tr>`).join('');
    resultsDiv.innerHTML = `
      <div id="flicker-answer"></div>
      <div id="flicker-chart"></div>
      <section class="results-panel" aria-labelledby="results-heading">
        <h2 id="results-heading">Each load step, worst first</h2>
        <table class="data-table" aria-label="Flicker results by load step">
          <thead><tr>
            <th scope="col">Load step</th><th scope="col">ΔP (kW)</th><th scope="col">Power factor</th><th scope="col">Changes an hour</th><th scope="col">Voltage change (%)</th>
            <th scope="col">Pst</th><th scope="col">Share of the limit</th><th scope="col">Result</th>
          </tr></thead>
          <tbody>${rows}</tbody>
          <tfoot>
            <tr><th scope="row" colspan="5">All steps together, Pst (limit ${PST_LIMIT})</th><td><strong>${all.toFixed(3)}</strong></td><td>${((all / PST_LIMIT) * 100).toFixed(1)}%</td><td>${badge(classifyFlickerRisk(all))}</td></tr>
            <tr><th scope="row" colspan="5">Plt over two hours, ${pltSource === 'measured' ? 'from the measured series' : 'estimated'} (limit ${PLT_LIMIT})</th><td><strong>${plt.toFixed(3)}</strong></td><td>${((plt / PLT_LIMIT) * 100).toFixed(1)}%</td><td>${badge(result.pltRisk)}</td></tr>
          </tfoot>
        </table>
        ${warnings.length ? `<h3>Notes</h3><ul class="drc-findings">${warnings.map(warning => `<li class="drc-finding drc-warn"><span class="drc-msg">${escapeHtml(warning)}</span></li>`).join('')}</ul>` : ''}
      </section>`;
    showStudyAnswer(document.getElementById('flicker-answer'), 'voltageFlicker', result, {
      restored, onAction: () => document.querySelector('#load-steps-list .load-kw')?.focus(),
    });
    mountChart(document.getElementById('flicker-chart'), flickerCurveModel(steps));
  }
});
