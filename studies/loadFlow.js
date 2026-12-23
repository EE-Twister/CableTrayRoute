import { buildLoadFlowModel } from '../analysis/loadFlowModel.js';
import { runLoadFlow } from '../analysis/loadFlow.js';
import { renderLoadFlowResultsHtml } from '../analysis/loadFlowResultsRenderer.js';
import { busStatusLabel, isUnsolvedBus, isUsableLoadFlowResult } from '../analysis/loadFlowBusStatus.mjs';
import { getCables, getOneLine, getStudies, getStudyAssessments, getStudyProvenance, captureStudyRunContext, saveStudyResult } from '../dataStore.mjs';
import { downloadPDF } from '../reports/reporting.mjs';
import { studyLifecycleMetadataRows } from '../analysis/studyExportMetadata.mjs';
import { isStudyResultCurrent } from '../analysis/studyResultContext.mjs';
import { escapeHtml } from '../src/htmlSafety.mjs';
import { answerCoverage, studyCoverage } from '../analysis/studyCoverage.mjs';
import { describeStudyAnswer } from '../analysis/studyAnswers.mjs';
import '../analysis/answers/network.mjs';
import { renderAnswer } from '../src/components/answerStrip.mjs';
import { clearFieldMessages, showFieldMessage } from '../src/components/fieldMessage.js';
import { readValueProject } from '../src/projectValues.js';
import { branchLoadings, loadFlowPicture } from '../src/network-studies/loadFlowView.mjs';
import { mountNetworkPicture } from '../src/network-studies/networkPicture.mjs';
import { mountNetworkSource, TYPED_NOTE } from '../src/network-studies/networkSource.mjs';

export function buildModel() {
  return buildLoadFlowModel(getOneLine(), { cables: getCables() });
}

export function validateLoadFlowModel(model) {
  const buses = Array.isArray(model?.buses) ? model.buses : [];
  const branches = Array.isArray(model?.branches) ? model.branches : [];
  const errors = [];
  const warnings = [];

  if (buses.length < 2) errors.push('At least two connected buses are required.');
  if (!branches.length) errors.push('At least one branch is required.');

  const slackBuses = buses.filter(bus => `${bus?.busType || bus?.type || ''}`.toLowerCase() === 'slack');
  if (!slackBuses.length) errors.push('A source or slack bus is required.');
  if (slackBuses.length > 1) warnings.push('Multiple slack buses were found; confirm the intended source configuration.');

  buses.forEach(bus => {
    if (!(Number(bus?.baseKV) > 0)) {
      errors.push(`Bus ${bus?.displayLabel || bus?.label || bus?.id || 'unknown'} needs a valid base voltage.`);
    }
  });

  const connected = new Set();
  branches.forEach(branch => {
    if (branch?.from) connected.add(branch.from);
    if (branch?.to) connected.add(branch.to);
  });
  buses.filter(bus => bus?.id && !connected.has(bus.id) && !bus.deEnergized).forEach(bus => {
    errors.push(`Bus ${bus.displayLabel || bus.label || bus.id} is isolated.`);
  });
  // A bus behind an open device is a valid operating condition; the result lists it as de-energized.
  const dead = buses.filter(bus => bus?.deEnergized).map(bus => bus.displayLabel || bus.label || bus.id);
  if (dead.length) warnings.push(`No closed path from a source reaches ${dead.join(', ')}; the study will list ${dead.length === 1 ? 'it' : 'them'} as de-energized.`);

  const hasPositiveLoad = value => {
    if (Array.isArray(value)) return value.some(hasPositiveLoad);
    if (!value || typeof value !== 'object') return false;
    if (Number(value.kw ?? value.kW ?? value.P ?? 0) > 0) return true;
    return hasPositiveLoad(value.phases);
  };
  const hasLoad = buses.some(bus => hasPositiveLoad(bus?.load) || Number(bus?.Pd ?? 0) > 0);
  if (!hasLoad) warnings.push('No positive load was found; the study may only verify the unloaded network.');

  return {
    ready: errors.length === 0,
    errors,
    warnings,
    counts: {
      buses: buses.length,
      branches: branches.length,
      slackBuses: slackBuses.length
    }
  };
}

export { isUsableLoadFlowResult };

export function runLoadFlowStudy(opts = {}) {
  let model;
  let inputReadiness;
  try {
    model = buildModel();
    inputReadiness = validateLoadFlowModel(model);
  } catch (error) {
    return { blocked: true, converged: false, persisted: false, calculationStatus: 'unevaluated', validity: 'unevaluated', valid: false, errors: [error?.message || String(error)], warnings: [], buses: [], lines: [], inputReadiness: { ready: false, errors: [error?.message || String(error)], warnings: [], counts: {} } };
  }
  const requestedIterations = Number(opts.maxIterations);
  const effectiveOptions = {
    ...opts,
    // The ordinary study form does not expose an iteration field. Keep its
    // explicit solver tolerance and raise only the bounded radial iteration
    // budget needed by generated 30/50-load cases.
    maxIterations: Number.isFinite(requestedIterations) && requestedIterations > 0 ? Math.max(1, Math.floor(requestedIterations)) : 60,
  };
  const baseMVA = Number(effectiveOptions.baseMVA);
  if (!inputReadiness.ready || !Number.isFinite(baseMVA) || baseMVA <= 0) {
    const result = {
      blocked: true,
      converged: false,
      persisted: false,
      calculationStatus: 'unevaluated',
      validity: 'unevaluated',
      valid: false,
      errors: inputReadiness.errors,
      warnings: inputReadiness.warnings,
      buses: [],
      lines: [],
      inputReadiness: {
        ...inputReadiness,
        ready: false,
        errors: !Number.isFinite(baseMVA) || baseMVA <= 0
          ? [...inputReadiness.errors, 'Base MVA is required and must be greater than zero.']
          : inputReadiness.errors,
      },
    };
    return result;
  }
  const runContext = captureStudyRunContext('loadFlow', {
    inputs: effectiveOptions,
    options: effectiveOptions,
    assumptions: ['Balanced positive-sequence load-flow model when the balanced option is selected.'],
    warnings: inputReadiness.warnings,
  });
  const rawResult = runLoadFlow(model, effectiveOptions);
  const usable = isUsableLoadFlowResult(rawResult);
  const result = {
    ...rawResult,
    inputReadiness,
    persisted: usable
  };
  if (usable) {
    try {
      // The study store persists JSON. Canonicalize before hashing and saving
      // so properties whose value is undefined (and non-finite numbers) have
      // the same representation in provenance as they do after a reload.
      const storedResult = JSON.parse(JSON.stringify(result));
      saveStudyResult('loadFlow', storedResult, runContext);
    } catch (error) {
      result.persisted = false;
      result.persistenceWarning = `Study was calculated but not saved: ${error.message || error}`;
      result.warnings = [...(Array.isArray(result.warnings) ? result.warnings : []), result.persistenceWarning];
    }
  }
  return result;
}

export function exportLoadFlowResult(result) {
  if (!isUsableLoadFlowResult(result) || result.persisted !== true) return false;
  const assessment = getStudyAssessments().loadFlow;
  if (assessment && assessment.eligible !== true) return false;
  const headers = ['bus', 'Vm', 'Va', 'details'];
  const rows = result.buses.map(bus => ({
    bus: bus.displayLabel || bus.id,
    Vm: busStatusLabel(bus) || Number(bus.Vm.toFixed(4)),
    Va: isUnsolvedBus(bus) ? '' : Number(bus.Va.toFixed(2)),
    details: bus.unservedKW ? `${bus.unservedKW.toFixed(1)} kW not served` : ''
  }));
  (result.lines || []).forEach(line => rows.push({
    bus: `Branch: ${line.from || ''} -> ${line.to || ''}`,
    Vm: '',
    Va: '',
    details: Number.isFinite(line.fromCurrentA) && Number.isFinite(line.toCurrentA)
      ? `From ${line.fromCurrentA.toFixed(1)} A / To ${line.toCurrentA.toFixed(1)} A; Voltage drop ${Number.isFinite(line.dropPct) ? line.dropPct.toFixed(2) : '--'}%${Number.isFinite(line.dropKV) ? ` (${Math.abs(line.dropKV) < 0.001 ? `${(line.dropKV * 1000).toFixed(1)} V` : `${line.dropKV.toFixed(3)} kV`})` : ''}; rated-voltage terminal bases`
      : `Current ${Number.isFinite(line.amps) ? line.amps.toFixed(1) : '--'} A; Voltage drop ${Number.isFinite(line.dropPct) ? line.dropPct.toFixed(2) : '--'}%`
  }));
  studyLifecycleMetadataRows(result, { assessment: getStudyAssessments().loadFlow })
    .forEach(([key, value]) => rows.push({ bus: `Lifecycle: ${key}`, Vm: value, Va: '' }));
  downloadPDF('Load Flow Report', headers, rows, 'loadflow.pdf');
  return true;
}

/** Runs a network typed on the page. Nothing of it is saved, because the project's study belongs to the One-Line. */
export function runTypedLoadFlow(model, readiness, { baseMVA, balanced }) {
  return { ...runLoadFlow(model, { baseMVA, balanced, maxIterations: 60 }), inputReadiness: readiness, persisted: false };
}

if (typeof document !== 'undefined') {
  const form = document.getElementById('loadflow-form');
  const output = document.getElementById('loadflow-output');
  const readiness = document.getElementById('loadflow-readiness');
  const exportBtn = document.getElementById('export-loadflow-btn');
  let lastValidResult = null;

  const readProject = () => {
    try {
      const model = buildModel();
      return { model, readiness: validateLoadFlowModel(model) };
    } catch (error) {
      return { model: null, readiness: { ready: false, errors: [error?.message || String(error)], warnings: [], counts: {} } };
    }
  };

  /** What went wrong with this run, above the output. A result says it all itself. */
  const say = (text = '') => { if (readiness) readiness.innerHTML = text ? `<div class="result-card result-warn"><strong>Input review required</strong><p>${escapeHtml(text)}</p></div>` : ''; };

  // A blocked or failed run is never saved, so say that the earlier result is still there.
  const keptResultNote = () => (isUsableLoadFlowResult(getStudies()?.loadFlow) ? ' The last saved result was kept. Reload the page to see it.' : '');

  /** The answer, the network with its voltages, then every number. */
  function show(result, { typed = false, assessment = null } = {}) {
    const stale = Boolean(assessment) && !isStudyResultCurrent(assessment);
    const cables = typed ? [] : getCables();
    const usable = isUsableLoadFlowResult(result);
    output.innerHTML = `<div id="loadflow-answer"></div>${usable ? '<section class="study-picture"><h3>Where in the network</h3><div id="loadflow-picture"></div><p class="field-hint">Each bus shows its voltage, and the line that feeds it shows the current and the share of the rating. ✓ is within 3% of normal, ! is 3 to 5% off, ✕ is more than 5% off.</p></section>' : ''}
      ${renderLoadFlowResultsHtml(result, { stale, cables, typed })}`;
    if (!usable) return;
    const project = typed ? {} : readValueProject();
    const load = typed ? null : studyCoverage('loadFlow', project, result).find(row => row.what === 'load');
    const complete = !result.buses.some(isUnsolvedBus);
    const branches = branchLoadings(result, { cables, typed });
    const answer = describeStudyAnswer('loadFlow', result, { assessment, ...(load && complete ? { coverage: { ...answerCoverage(load), text: load.sentence } } : {}) });
    if (answer && typed) answer.notes.push(TYPED_NOTE);
    if (answer && branches.length && !branches.some(branch => branch.checked)) answer.notes.push('No branch has a rating on the One-Line, so loading isn’t part of this verdict. The bars below compare the currents with the NEC table instead.');
    renderAnswer(document.getElementById('loadflow-answer'), answer);
    mountNetworkPicture(document.getElementById('loadflow-picture'), loadFlowPicture(result, { components: project.components, branches, stale }));
  }

  if (form && output) {
    const savedOptions = getStudyProvenance()?.loadFlow?.optionsSnapshot;
    if (savedOptions && typeof savedOptions === 'object') {
      if (savedOptions.baseMVA != null && form.baseMVA) form.baseMVA.value = savedOptions.baseMVA;
      if (savedOptions.balanced != null && form.balanced) form.balanced.checked = savedOptions.balanced === true;
    }
    const readBase = () => {
      const raw = String(form.baseMVA?.value ?? '').trim();
      const baseMVA = Number(raw);
      return raw && Number.isFinite(baseMVA) && baseMVA > 0 ? baseMVA : null;
    };
    const block = text => {
      say(text);
      output.innerHTML = '';
      lastValidResult = null;
      if (exportBtn) exportBtn.disabled = true;
    };
    const showSaved = () => {
      const current = getStudies()?.loadFlow;
      if (readProject().readiness.ready === false || !isUsableLoadFlowResult(current)) return false;
      lastValidResult = current;
      show(current, { assessment: getStudyAssessments().loadFlow });
      if (exportBtn) exportBtn.disabled = false;
      return true;
    };
    /** @param {boolean} report writes problems beside the fields; while somebody types they are only counted */
    const runTyped = report => {
      const typed = source.read({ report });
      const baseMVA = readBase();
      if (!typed.model || baseMVA === null) {
        block(report ? 'Complete the marked fields.' : 'Complete the network to see its result.');
        return;
      }
      say();
      show(runTypedLoadFlow(typed.model, typed.readiness, { baseMVA, balanced: form.balanced.checked }), { typed: true });
      lastValidResult = null;
      if (exportBtn) exportBtn.disabled = true;
    };
    const source = mountNetworkSource({
      host: document.getElementById('network-source'), readProject, studyKey: 'loadFlow',
      onChange: ({ typed, switched }) => {
        clearFieldMessages(form);
        if (typed) { if (switched || output.childElementCount || readiness?.childElementCount) runTyped(false); return; }
        say();
        if (!showSaved()) block('');
      },
    });
    if (!source.isTyped()) showSaved();
    form.addEventListener('submit', event => {
      event.preventDefault();
      clearFieldMessages(form);
      const baseMVA = readBase();
      if (baseMVA === null) {
        block(`Enter a base MVA above 0.${keptResultNote()}`);
        showFieldMessage(form.baseMVA, 'Enter a base MVA above 0.', { focus: true });
        return;
      }
      if (source.isTyped()) { runTyped(true); return; }
      const { readiness: network } = source.refresh();
      if (!network.ready) { block(`Study not run. ${network.errors.join(' ')}${keptResultNote()}`); return; }
      let result;
      try {
        result = runLoadFlowStudy({ baseMVA, balanced: form.balanced.checked });
      } catch (error) {
        block(`Study not run. ${error?.message || error}`);
        return;
      }
      say();
      show(result);
      if (!isUsableLoadFlowResult(result) && keptResultNote()) say(keptResultNote().trim());
      lastValidResult = result.persisted === true && isUsableLoadFlowResult(result) ? result : null;
      if (exportBtn) exportBtn.disabled = !lastValidResult;
    });
    exportBtn?.addEventListener('click', () => exportLoadFlowResult(lastValidResult));
  }
}
