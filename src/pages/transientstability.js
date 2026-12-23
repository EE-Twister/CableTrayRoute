import {
  simulateSwingEquation,
  findCriticalClearingTime,
  equalAreaCriterion,
  initialRotorAngle,
} from '../../analysis/transientStability.mjs';
import {
  getOneLine,
  getSiteData,
  getStudies,
  getStudyAssessments,
  getStudyProvenance,
  getStudySourceSnapshot,
  getStudyDependencySnapshots,
  captureStudyRunContext,
  assertStudyRunContextCurrent,
} from '../../dataStore.mjs';
import { saveShownStudy } from '../saveShownStudy.mjs';
import { buildTransientStabilityProjectInputs } from '../../analysis/transientStabilityProjectInputs.mjs';
import { createStudyRunMetadata } from '../../analysis/studyResultReadiness.mjs';
import { describeStudyAnswer } from '../../analysis/studyAnswers.mjs';
import '../../analysis/answers/power.mjs';
import { siteValue } from '../../analysis/siteData.mjs';
import { transferLimits } from '../../analysis/transferLimits.mjs';
import { defaultValue, projectValue, studyValue, typedValue } from '../../analysis/valueRecord.mjs';
import { renderAnswer } from '../components/answerStrip.mjs';
import { mountChart } from '../components/chartKit.mjs';
import { clearFieldMessages, showFieldMessage, showInputError } from '../components/fieldMessage.js';
import { createInputSketch } from '../components/inputSketch.mjs';
import { showAlertModal } from '../components/modal.js';
import { showValueSource } from '../components/valueSourceTag.js';
import { readNumberField } from '../network-studies/numberField.mjs';
import { drawPowerAngle, drawTransferPath } from '../network-studies/powerAngle.mjs';
import { angleChart, savedSwing } from '../network-studies/swingChart.mjs';

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();

  const field = id => document.getElementById(id);
  const form = field('ts-form');
  const resultsDiv = field('results');
  const sourceDiv = field('transient-input-source');
  let importedSourceFingerprint = null;
  let importedSourceStudyKey = null;
  let importedSourceDependencies = null;
  let importedExpectedContext = null;
  let importedContextUnavailable = false;

  /** Each input of the study: its field, unit, and what it may be. */
  const INPUTS = {
    H: ['inertia', 's', { above: 0, unit: 's' }], Pm: ['mech-power', 'pu', { above: 0, unit: 'pu' }],
    Pmax_pre: ['pmax-pre', 'pu', { above: 0, unit: 'pu' }], Pmax_fault: ['pmax-fault', 'pu', { min: 0, unit: 'pu' }], Pmax_post: ['pmax-post', 'pu', { above: 0, unit: 'pu' }],
    t_clear: ['t-clear', 's', { above: 0, unit: 's' }], t_end: ['t-end', 's', { min: 0.5, max: 10, unit: 's' }],
  };
  const REACTANCES = { xGenerator: 'x-generator', xTransformer: 'x-transformer', xLine1: 'x-line1', xLine2: 'x-line2', faultPlace: 'fault-place', ePrime: 'e-prime', gridVoltage: 'v-grid' };
  const LIMITS = { pre: 'pmax-pre', fault: 'pmax-fault', post: 'pmax-post' };
  const valueOf = id => { const text = String(field(id).value).trim(); return text === '' ? null : Number(text); };

  /** Marks where the value in a field is from, until somebody types in it. */
  const tag = (id, record) => showValueSource(field(id), record);
  Object.values(INPUTS).forEach(([id, unit]) => tag(id, defaultValue(field(id).value, unit, 'An example. Change it to yours.')));

  createInputSketch({
    host: field('ts-angle-sketch'), title: 'Power against rotor angle', maxWidth: 620, draw: drawPowerAngle,
    fields: {
      pre: { input: '#pmax-pre', label: 'Most power before the fault', unit: 'pu' }, fault: { input: '#pmax-fault', label: 'Most power during the fault', unit: 'pu' }, post: { input: '#pmax-post', label: 'Most power after it is cleared', unit: 'pu' },
      power: { input: '#mech-power', label: 'Turbine power', unit: 'pu' }, clear: { input: '#t-clear', label: 'Clearing time', unit: 's' }, inertia: { input: '#inertia', label: 'Inertia constant', unit: 's' },
      frequency: { input: '#frequency', label: 'Frequency', unit: 'Hz', read: element => Number(element?.value) || null, text: value => `${value} Hz` },
    },
  });
  createInputSketch({
    host: field('ts-path-sketch'), title: 'From the generator to the grid', maxWidth: 520, draw: drawTransferPath,
    fields: {
      xGenerator: { input: '#x-generator', label: 'Generator reactance', unit: 'pu' }, xTransformer: { input: '#x-transformer', label: 'Transformer reactance', unit: 'pu' }, xLine1: { input: '#x-line1', label: 'Line 1', unit: 'pu' },
      xLine2: { input: '#x-line2', label: 'Line 2', unit: 'pu', optional: true }, faultPlace: { input: '#fault-place', label: 'Place of the fault' }, ePrime: { input: '#e-prime', label: 'Voltage behind X′d', unit: 'pu' }, gridVoltage: { input: '#v-grid', label: 'Grid voltage', unit: 'pu' },
    },
  });

  function readReactances() {
    const values = Object.fromEntries(Object.entries(REACTANCES).map(([key, id]) => [key, valueOf(id)]));
    return { ...values, reclosed: field('after-fault').value === 'closed' };
  }

  /** The three limits follow the reactances as soon as there are enough of them. */
  function useReactances() {
    const values = readReactances();
    const note = field('ts-reactance-note');
    const { xGenerator, xTransformer, xLine1, xLine2, faultPlace, ePrime, gridVoltage } = values;
    if (![xGenerator, xLine1, ePrime, gridVoltage].every(value => value > 0) || !(xTransformer >= 0) || xTransformer === null || (xLine2 !== null && !(xLine2 > 0)) || !(faultPlace >= 0 && faultPlace <= 1)) {
      note.textContent = 'Fill in generator, transformer and line 1 to get the three limits.';
      return;
    }
    const limits = transferLimits(values);
    Object.entries(LIMITS).forEach(([key, id]) => {
      field(id).value = String(Number(limits[key].toFixed(4)));
      tag(id, projectValue(field(id).value, 'pu', 'the reactances below', '', ''));
      field(id).dispatchEvent(new Event('change', { bubbles: true }));
    });
    const { pre, fault, post } = limits.reactances;
    note.textContent = post === null ? 'With one line, the generator loses the grid when that line opens. Enter line 2, or choose that the line is back in service.'
      : `The reactance to the grid is ${pre.toFixed(3)} pu before the fault, ${fault === null ? 'without a path during it' : `${fault.toFixed(3)} pu during it`}, and ${post.toFixed(3)} pu after it.`;
  }
  form.addEventListener('input', event => {
    const { id, value } = event.target;
    if (Object.values(REACTANCES).includes(id)) useReactances();
    const input = Object.values(INPUTS).find(([own]) => own === id);
    if (input) tag(id, typedValue(value, input[1]));
  });
  field('after-fault').addEventListener('change', useReactances);
  form.addEventListener('submit', event => { event.preventDefault(); runSimulation(); });
  field('import-transient-project-btn').addEventListener('click', importProjectInputs);

  const saved = getStudies().transientStability;
  if (saved?.inputs && saved?.simulation) {
    restoreInputs(saved.inputs);
    showResult(saved, getStudyAssessments().transientStability || null);
    if (saved.runMetadata?.source === 'project-one-line') {
      importedSourceFingerprint = saved.runMetadata.sourceFingerprint || 'saved-project-source';
      const provenance = getStudyProvenance()?.transientStability;
      importedSourceDependencies = provenance?.dependencies || [];
      importedSourceStudyKey = importedSourceDependencies[0]?.studyKey || 'shortCircuit';
      importedExpectedContext = provenance || null;
      importedContextUnavailable = !provenance?.studyKey;
    }
    sourceDiv.textContent = saved.runMetadata?.source === 'project-one-line' ? 'These are the inputs of the saved run. The generator came from the One-Line.' : 'These are the inputs of the saved run.';
  } else {
    const drawn = buildTransientStabilityProjectInputs(getOneLine(), getStudies(), { studyAssessments: getStudyAssessments() });
    if (drawn.inputs) sourceDiv.textContent = `${drawn.inputs.generatorLabel} is on the One-Line. The numbers below are still an example.`;
  }

  function restoreInputs(inputs) {
    Object.entries(INPUTS).forEach(([key, [id, unit]]) => {
      if (inputs[key] === null || inputs[key] === undefined || !Number.isFinite(Number(inputs[key]))) return;
      field(id).value = inputs[key];
      tag(id, typedValue(inputs[key], unit));
    });
    if (Number(inputs.f)) field('frequency').value = String(inputs.f);
    if (!inputs.reactances) return;
    Object.entries(REACTANCES).forEach(([key, id]) => { field(id).value = inputs.reactances[key] ?? ''; });
    field('after-fault').value = inputs.reactances.reclosed ? 'closed' : 'open';
    field('ts-reactances').open = Number(inputs.reactances.xGenerator) > 0;
  }

  function importProjectInputs() {
    const imported = buildTransientStabilityProjectInputs(getOneLine(), getStudies(), { studyAssessments: getStudyAssessments(), siteFrequencyHz: siteValue(getSiteData(), 'frequencyHz') });
    if (!imported.inputs) {
      sourceDiv.className = 'result-fail';
      sourceDiv.textContent = imported.warnings.join(' ');
      showAlertModal('Project Data Incomplete', imported.warnings.join(' '), { variant: 'danger' });
      return;
    }
    // Only what the project has. A value that is missing there leaves the one on the page alone.
    Object.entries(INPUTS).forEach(([key, [id, unit]]) => {
      const value = key === 't_end' ? null : imported.inputs[key];
      if (value === null || value === undefined) return;
      field(id).value = value;
      tag(id, key === 't_clear' ? studyValue(value, unit, 'Arc Flash', `Clearing time at ${imported.inputs.generatorLabel}`) : projectValue(value, unit, 'One-Line', imported.inputs.generatorLabel));
      field(id).dispatchEvent(new Event('change', { bubbles: true }));
    });
    if (imported.frequencySource && [50, 60].includes(imported.inputs.f)) {
      field('frequency').value = String(imported.inputs.f);
      field('frequency').dispatchEvent(new Event('change', { bubbles: true }));
    }
    importedSourceFingerprint = imported.sourceFingerprint;
    const sourceStudies = ['shortCircuit', 'arcFlash'].filter(key => getStudies()[key]);
    importedSourceStudyKey = sourceStudies[0] || null;
    importedSourceDependencies = importedSourceStudyKey
      ? getStudyDependencySnapshots('transientStability', getStudies(), getStudyProvenance(), sourceStudies)
      : {};
    const importedSourceSnapshot = getStudySourceSnapshot('transientStability');
    importedExpectedContext = captureStudyRunContext('transientStability', {
      inputs: imported.inputs,
      options: imported.inputs,
      projectSnapshot: importedSourceSnapshot,
      dependencies: importedSourceDependencies,
    });
    importedContextUnavailable = false;
    sourceDiv.className = 'result-warn';
    sourceDiv.textContent = `From ${imported.inputs.generatorLabel} on the One-Line. ${imported.warnings.join(' ')}`;
  }

  /** The inputs, or null after each wrong one got its message. */
  function getInputs() {
    clearFieldMessages(form);
    const inputs = { ...Object.fromEntries(Object.entries(INPUTS).map(([key, [id, , limits]]) => [key, readNumberField(field(id), limits)])), f: Number(field('frequency').value) || 60 };
    const wrong = Object.values(inputs).includes(null);
    if (!wrong && inputs.Pm > inputs.Pmax_pre) { showFieldMessage(field('mech-power'), 'Enter a power that is not above the most that reaches the grid before the fault.', { focus: true }); return null; }
    if (wrong) { form.querySelector('[aria-invalid="true"]')?.focus(); return null; }
    return { ...inputs, reactances: readReactances() };
  }

  function runSimulation() {
    const inp = getInputs();
    if (!inp) return;

    let runContext;
    try {
      if (importedContextUnavailable) {
        throw new Error('Saved project source has no run context. Import the project inputs again before rerunning transient stability.');
      }
      if (importedExpectedContext) {
        // The restored form is only a starting point. Use the original
        // sidecar snapshots for source/dependency validation so operators can
        // complete transfer limits or tune other imported values before the
        // run; the current project and recorded dependency hashes are checked
        // independently by the lifecycle guard.
        assertStudyRunContextCurrent(importedExpectedContext);
      }
      runContext = captureStudyRunContext('transientStability', {
        inputs: inp,
        options: inp,
        dependencies: importedSourceFingerprint ? (importedSourceDependencies || {}) : [],
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to run transient stability.';
      const sourceChanged = Boolean(importedSourceFingerprint);
      sourceDiv.className = sourceChanged ? 'result-warn' : 'result-fail';
      sourceDiv.textContent = sourceChanged
        ? 'Project source changed or its run context is unavailable. Import project inputs again before rerunning.'
        : msg;
      showAlertModal(sourceChanged ? 'Project Source Changed' : 'Simulation Error', sourceDiv.textContent, { variant: 'danger' });
      return;
    }

    // EAC analytical estimate
    let eac;
    try {
      eac = equalAreaCriterion(inp);
    } catch (err) {
      eac = null;
    }

    // Numerical simulation
    let simResult;
    let delta0;
    try {
      delta0 = initialRotorAngle(inp.Pm, inp.Pmax_pre);
      simResult = simulateSwingEquation({ ...inp, delta0, t_fault: 0 });
    } catch (err) {
      showInputError(err, { title: 'Study not run' });
      return;
    }

    let cctResult;
    try {
      cctResult = findCriticalClearingTime({ ...inp, delta0, t_fault: 0 }, { tMax: Math.min(inp.t_end * 0.9, 2.0) });
    } catch (err) {
      cctResult = { cct_s: NaN, cct_cycles: NaN, converged: false };
    }

    const result = {
      inputs: inp,
      // Plain lists, because a typed array comes back from storage as an object that no chart can read.
      simulation: savedSwing(simResult),
      equalArea: eac,
      cct: cctResult,
      delta0,
      runMetadata: createStudyRunMetadata(
        'transientStability',
        { ready: true, sourceFingerprint: importedSourceFingerprint, counts: { machines: 1 } },
        { valid: true, convergedCount: 1, totalCount: 1 },
        { source: importedSourceFingerprint ? 'project-one-line' : 'manual', persisted: true }
      ),
    };
    showResult(result);
    saveShownStudy('transientStability', result, runContext);
  }

  /** @param {any} result a new one, or a saved one of any age */
  function showResult(result, assessment = null) {
    const { inputs, simulation, equalArea, cct, delta0 } = result;
    const time = value => (Number.isFinite(value) ? `${value.toFixed(4)} s (${(value * inputs.f).toFixed(1)} cycles)` : 'However long');
    const row = (name, value) => `<tr><th scope="row">${name}</th><td>${value}</td></tr>`;
    const chart = angleChart(result);
    resultsDiv.innerHTML = `<h2>Simulation Results</h2><div id="ts-answer"></div>${chart ? '<div id="ts-angle-chart"></div>' : ''}
      <details class="study-more"><summary>All numbers, and how they were worked out</summary>
      <div class="table-scroll"><table class="result-table"><tbody>
        ${row('Clearing time', time(inputs.t_clear))}${row('Largest rotor angle', `${simulation.deltaMax_deg.toFixed(2)}°`)}${simulation.t_unstable != null ? row('Out of step at', `${simulation.t_unstable.toFixed(4)} s`) : ''}
        ${equalArea?.feasible ? `${row('Rotor angle before the fault, δ₀', `${equalArea.delta0_deg.toFixed(2)}°`)}${row('Critical clearing angle, δcr', `${equalArea.deltaCr_deg.toFixed(2)}°`)}${row('Largest angle that turns back, δmax', `${equalArea.deltaMax_deg.toFixed(2)}°`)}${row('Critical clearing time by equal areas', time(equalArea.eac_cct_s ?? Infinity))}` : ''}
        ${cct ? row('Critical clearing time by simulation', cct.converged ? time(cct.cct_s) : cct.cct_s > 0 ? `Longer than ${cct.cct_s.toFixed(2)} s, where the search stopped` : 'No clearing time is short enough') : ''}
      </tbody></table></div>
      <p>${esc(equalArea?.note || '')}</p>
      <p>Swing equation: M = 2H/ωs = 2×${inputs.H}/(2π×${inputs.f}) = ${(2 * inputs.H / (2 * Math.PI * inputs.f)).toFixed(5)} s²/rad. Rotor angle before the fault: δ₀ = arcsin(${inputs.Pm}/${inputs.Pmax_pre}) = ${(delta0 * 180 / Math.PI).toFixed(2)}°. Fourth-order Runge-Kutta with steps of 1 ms.</p>
      <p>It counts as out of step when, after clearing, the swing energy ½Mω² − Pm·δ − Pmax·cos δ is above its value at the largest angle that turns back, 180° − arcsin(Pm/Pmax after the fault), or when the angle reaches 180°.</p></details>`;
    renderAnswer(field('ts-answer'), describeStudyAnswer('transientStability', result, { assessment }));
    if (chart) mountChart(field('ts-angle-chart'), chart);
  }

  function esc(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }
});
