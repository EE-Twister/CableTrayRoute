import { runVoltageStabilityStudy } from './analysis/voltageStability.mjs';
import { getCables, getOneLine, getStudies, getStudyAssessments, captureStudyRunContext } from './dataStore.mjs';
import { saveShownStudy } from './src/saveShownStudy.mjs';
import { initStudyApprovalPanel } from './src/components/studyApproval.js';
import { escapeHtml } from './src/htmlUtils.mjs';
import { showAlertModal } from './src/components/modal.js';
import { buildVoltageStabilityProjectInputs } from './analysis/advancedStudyProjectInputs.mjs';
import { createStudyRunMetadata } from './analysis/studyResultReadiness.mjs';
import { studyLifecycleMetadataRows } from './analysis/studyExportMetadata.mjs';
import { describeStudyAnswer } from './analysis/studyAnswers.mjs';
import './analysis/answers/power.mjs';
import { defaultValue, typedValue } from './analysis/valueRecord.mjs';
import { renderAnswer } from './src/components/answerStrip.mjs';
import { mountChart } from './src/components/chartKit.mjs';
import { clearFieldMessages, showFieldMessage } from './src/components/fieldMessage.js';
import { showValueSource } from './src/components/valueSourceTag.js';
import { mountNetworkPicture } from './src/network-studies/networkPicture.mjs';
import { readNumberField } from './src/network-studies/numberField.mjs';
import { enteredPicture, loadCurve, reactiveCurve, reactiveRange } from './src/network-studies/voltageStabilityView.mjs';

const KINDS = { slack: 'Source', PQ: 'Load or bus', PV: 'Generator that holds its voltage' };

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();

  initStudyApprovalPanel('voltageStability');

  const field = id => document.getElementById(id);
  const form = field('vs-form');
  const output = field('results');
  const exportBtn = field('export-csv-btn');
  const sourceLine = field('vs-input-source');
  const busRows = () => [...document.querySelectorAll('#bus-list tr')];
  const branchRows = () => [...document.querySelectorAll('#branch-list tr')];
  const Q_FIELDS = ['q-low-kvar', 'q-high-kvar', 'q-step-kvar'];
  let importedSourceFingerprint = null;
  let busCounter = 0;
  let rangeTyped = false;
  let shown = null;

  /** The tag of a bus. Older imports kept the internal id of the One-Line, so look that up. */
  let labels = null;
  const nameOf = id => {
    labels ??= new Map(readProject().inputs.buses.map(bus => [bus.id, bus.label]));
    return String(labels.get(id) || id);
  };

  // ---------------------------------------------------------------------------
  // Rows
  // ---------------------------------------------------------------------------
  function addBusRow(defaults = {}) {
    busCounter += 1;
    const type = KINDS[defaults.type] ? defaults.type : busCounter === 1 ? 'slack' : 'PQ';
    const name = defaults.id || `B${busCounter}`;
    const number = (kind, value, label, min = 0) => `<td><input type="number" class="bus-${kind}" value="${value ?? ''}" min="${min}" step="any" aria-label="${label}"></td>`;
    const row = document.createElement('tr');
    row.innerHTML = `<td><input type="text" class="bus-id" value="${escapeHtml(String(name))}" aria-label="Bus name"></td>
      <td><select class="bus-type" aria-label="Kind of bus">${Object.entries(KINDS).map(([key, text]) => `<option value="${key}"${key === type ? ' selected' : ''}>${text}</option>`).join('')}</select></td>
      ${number('kv', defaults.baseKV ?? 13.8, 'Voltage (kV)')}${number('pd', defaults.Pd ?? 0, 'Load (kW)')}${number('qd', defaults.Qd ?? 0, 'Reactive load (kvar)')}${number('pg', defaults.Pg ?? 0, 'Generation (kW)')}${number('qg', defaults.Qg ?? 0, 'Generated reactive power (kvar)', '')}
      <td><button type="button" class="btn btn-sm remove-row-btn" aria-label="Remove this bus">Remove</button></td>`;
    row.querySelector('.remove-row-btn').addEventListener('click', () => { row.remove(); changed(); });
    field('bus-list').appendChild(row);
  }

  function addBranchRow(defaults = {}) {
    const row = document.createElement('tr');
    row.innerHTML = `<td><input type="text" class="branch-from" list="vs-buses" autocomplete="off" value="${escapeHtml(defaults.from || '')}" aria-label="From bus"></td>
      <td><input type="text" class="branch-to" list="vs-buses" autocomplete="off" value="${escapeHtml(defaults.to || '')}" aria-label="To bus"></td>
      <td><input type="number" class="branch-r" value="${defaults.r ?? ''}" min="0" step="any" aria-label="Resistance (Ω)"></td>
      <td><input type="number" class="branch-x" value="${defaults.x ?? ''}" min="0" step="any" aria-label="Reactance (Ω)"></td>
      <td><button type="button" class="btn btn-sm remove-row-btn" aria-label="Remove this branch">Remove</button></td>`;
    row.querySelector('.remove-row-btn').addEventListener('click', () => { row.remove(); changed(); });
    field('branch-list').appendChild(row);
  }

  field('add-bus-btn').addEventListener('click', () => { addBusRow(); changed(); });
  field('add-branch-btn').addEventListener('click', () => { addBranchRow(); changed(); });

  const textIn = (row, name) => row.querySelector(`.${name}`).value.trim();
  const numberIn = (row, name) => { const text = textIn(row, name); return text === '' ? null : Number(text); };

  /** The network as it stands in the rows, with whatever is still wrong in it. */
  function readRows() {
    const buses = busRows().map(row => ({
      id: textIn(row, 'bus-id'), type: textIn(row, 'bus-type'), baseKV: numberIn(row, 'bus-kv'),
      Pd: numberIn(row, 'bus-pd') ?? 0, Qd: numberIn(row, 'bus-qd') ?? 0, Pg: numberIn(row, 'bus-pg') ?? 0, Qg: numberIn(row, 'bus-qg') ?? 0, Vm: 1.0, Va: 0, connections: [],
    }));
    const problems = [];
    const byName = new Map();
    buses.forEach((bus, index) => {
      const row = busRows()[index];
      if (!bus.id) problems.push([row.querySelector('.bus-id'), 'Enter a name.']);
      else if (byName.has(bus.id)) problems.push([row.querySelector('.bus-id'), 'Another bus has this name.']);
      else byName.set(bus.id, bus);
      if (!(bus.baseKV > 0)) problems.push([row.querySelector('.bus-kv'), 'Enter a voltage above 0 kV.']);
      ['Pd', 'Qd', 'Pg', 'Qg'].forEach(key => { if (!Number.isFinite(bus[key])) problems.push([row.querySelector(`.bus-${key.toLowerCase()}`), 'Enter a number.']); });
    });
    branchRows().forEach(row => {
      const [from, to, r, x] = [textIn(row, 'branch-from'), textIn(row, 'branch-to'), numberIn(row, 'branch-r'), numberIn(row, 'branch-x')];
      if (!byName.has(from)) problems.push([row.querySelector('.branch-from'), 'Enter the name of a bus above.']);
      if (!byName.has(to) || to === from) problems.push([row.querySelector('.branch-to'), 'Enter the name of another bus above.']);
      // An imported tie without impedance has 0 in both, and that is kept.
      if (r === null || !(r >= 0)) problems.push([row.querySelector('.branch-r'), 'Enter the resistance, 0 or more.']);
      if (x === null || !(x >= 0)) problems.push([row.querySelector('.branch-x'), 'Enter the reactance, 0 or more.']);
      byName.get(from)?.connections.push({ target: to, r: r ?? 0, x: x ?? 0 });
    });
    return { buses, problems };
  }

  /** After any change: the names to choose from, the reactive range that follows the load, and the picture. */
  function changed() {
    const { buses } = readRows();
    field('vs-buses').innerHTML = buses.filter(bus => bus.id).map(bus => `<option value="${escapeHtml(bus.id)}"></option>`).join('');
    const range = reactiveRange(buses.reduce((sum, bus) => sum + (Number(bus.Pd) || 0), 0));
    Q_FIELDS.forEach((id, index) => {
      if (!rangeTyped) field(id).value = [range.min, range.max, range.step][index];
      showValueSource(field(id), rangeTyped ? typedValue(field(id).value, 'kvar') : defaultValue(field(id).value, 'kvar', 'Set from the total load above.'),
        rangeTyped && index === 0 ? { label: 'Set the range from the load', run: () => { rangeTyped = false; changed(); } } : null);
    });
    mountNetworkPicture(field('vs-picture'), enteredPicture(buses.map(bus => ({ ...bus, connections: bus.connections.filter(branch => branch.target) }))));
  }
  form.addEventListener('input', event => {
    if (Q_FIELDS.includes(event.target.id)) rangeTyped = true;
    if (event.target.closest('#bus-list, #branch-list') || Q_FIELDS.includes(event.target.id)) changed();
  });

  // ---------------------------------------------------------------------------
  // The project, a saved run, or the example
  // ---------------------------------------------------------------------------
  const readProject = () => buildVoltageStabilityProjectInputs(getOneLine(), { cables: getCables(), baseMVA: Number(field('base-mva').value) || 100 });

  /** One-Line buses under their tags. Two with the same tag get a number. */
  function byTag({ buses, ...inputs }) {
    const names = new Map();
    buses.forEach(bus => {
      const used = [...names.values()];
      const label = bus.label || bus.id;
      let name = label;
      for (let index = 2; used.includes(name); index += 1) name = `${label} (${index})`;
      names.set(bus.id, name);
    });
    return { ...inputs, targetBusId: names.get(inputs.targetBusId), buses: buses.map(({ label, ...bus }) => ({ ...bus, id: names.get(bus.id), connections: bus.connections.map(branch => ({ ...branch, target: names.get(branch.target) || branch.target })) })) };
  }

  function useProject(project) {
    restoreForm({ ...byTag(project.inputs), qRangeFromLoad: true });
    importedSourceFingerprint = project.sourceFingerprint;
    sourceLine.className = project.warnings.length ? 'result-warn' : 'result-ok';
    sourceLine.textContent = `From the One-Line: ${project.counts.buses} buses and ${project.counts.branches} branches. You can change the numbers here without changing the drawing.${project.warnings.length ? ` ${project.warnings.join(' ')}` : ''}`;
  }

  field('import-oneline-btn').addEventListener('click', () => {
    const project = readProject();
    if (!project.ready) {
      const message = 'The project One-Line needs at least two buses, a branch, and a slack bus before it can seed this study.';
      sourceLine.className = 'result-fail';
      sourceLine.textContent = message;
      showAlertModal('Project Data Incomplete', message, { variant: 'danger' });
      return;
    }
    useProject(project);
  });

  function restoreForm(inputs) {
    const set = (id, value) => { field(id).value = value ?? ''; };
    set('base-mva', inputs.baseMVA ?? 100);
    set('system-label', inputs.systemLabel);
    set('lambda-max', inputs.lambdaMax ?? 3.0);
    set('lambda-step', inputs.lambdaStep ?? 0.05);
    set('min-voltage', inputs.minVoltagePu ?? 0.9);
    set('target-bus-id', inputs.targetBusId);
    rangeTyped = inputs.qRangeFromLoad !== true;
    if (rangeTyped) [inputs.qMinMvar ?? -50, inputs.qMaxMvar ?? 50, inputs.qStepMvar ?? 2].forEach((value, index) => set(Q_FIELDS[index], Number((value * 1000).toPrecision(10))));
    busCounter = 0;
    field('bus-list').innerHTML = '';
    field('branch-list').innerHTML = '';
    (inputs.buses || []).forEach(bus => addBusRow(bus));
    (inputs.buses || []).forEach(bus => (bus.connections || []).forEach(branch => addBranchRow({ from: bus.id, to: branch.target, r: branch.r, x: branch.x })));
    changed();
  }

  const saved = getStudies().voltageStability;
  if (saved?.inputs) {
    restoreForm(saved.inputs);
    show(saved, getStudyAssessments().voltageStability || null);
    importedSourceFingerprint = saved.runMetadata?.sourceFingerprint || null;
    sourceLine.textContent = saved.runMetadata?.source === 'project-one-line' ? 'These are the inputs of the saved run. They came from the One-Line.' : 'These are the inputs of the saved run.';
  } else {
    const project = readProject();
    if (project.ready) useProject(project);
    else {
      restoreForm({ qRangeFromLoad: true, buses: [
        { id: 'B1', type: 'slack', baseKV: 13.8, Pd: 0, Qd: 0, Pg: 0, connections: [{ target: 'B2', r: 0.3, x: 1.0 }] },
        { id: 'B2', type: 'PQ', baseKV: 13.8, Pd: 2000, Qd: 800, Pg: 0, connections: [{ target: 'B3', r: 0.4, x: 1.2 }] },
        { id: 'B3', type: 'PQ', baseKV: 13.8, Pd: 1500, Qd: 600, Pg: 0, connections: [] },
      ] });
      sourceLine.textContent = 'This is an example with three buses. Change it to yours.';
    }
  }

  // ---------------------------------------------------------------------------
  // The run
  // ---------------------------------------------------------------------------
  function readInputs() {
    clearFieldMessages(form);
    const { buses, problems } = readRows();
    problems.forEach(([control, text]) => showFieldMessage(control, text));
    if (!buses.some(bus => bus.type === 'slack')) {
      const first = document.querySelector('.bus-type');
      if (first) showFieldMessage(first, 'One bus has to be the source.'); else showFieldMessage(field('add-bus-btn'), 'Add at least one bus before running.');
      problems.push(1);
    }
    // Zero times three is still zero: without a load every voltage stays at 1.00 pu, which says nothing about the network.
    if (!problems.length && !buses.some(bus => bus.Pd > 0 || bus.Qd > 0)) {
      showFieldMessage(busRows().find(row => textIn(row, 'bus-type') !== 'slack')?.querySelector('.bus-pd') || document.querySelector('.bus-pd'), 'Enter the load of at least one bus. The study raises the loads step by step.');
      problems.push(1);
    }
    const target = field('target-bus-id').value.trim();
    if (target && !buses.some(bus => bus.id === target)) { showFieldMessage(field('target-bus-id'), 'Enter the name of a bus above, or leave it empty.'); problems.push(1); }
    const [low, high, step] = [readNumberField(field(Q_FIELDS[0]), { unit: 'kvar' }), readNumberField(field(Q_FIELDS[1]), { unit: 'kvar' }), readNumberField(field(Q_FIELDS[2]), { above: 0, unit: 'kvar' })];
    if (low !== null && high !== null && high <= low) { showFieldMessage(field(Q_FIELDS[1]), 'Enter a highest value above the lowest one.'); problems.push(1); }
    const inputs = {
      buses, baseMVA: readNumberField(field('base-mva'), { above: 0, unit: 'MVA' }),
      lambdaMax: readNumberField(field('lambda-max'), { above: 1, max: 10 }), lambdaStep: readNumberField(field('lambda-step'), { min: 0.01, max: 0.5 }),
      minVoltagePu: readNumberField(field('min-voltage'), { min: 0.5, max: 1, unit: 'pu' }),
      targetBusId: target || undefined, qMinMvar: low === null ? null : low / 1000, qMaxMvar: high === null ? null : high / 1000, qStepMvar: step === null ? null : step / 1000,
      qRangeFromLoad: !rangeTyped, systemLabel: field('system-label').value.trim(),
    };
    return problems.length || Object.values(inputs).includes(null) ? null : inputs;
  }

  const block = text => { shown = null; output.innerHTML = `<div class="result-card result-warn" role="status"><p>${escapeHtml(text)}</p></div>`; exportBtn.hidden = true; };

  form.addEventListener('submit', event => {
    event.preventDefault();
    const inputs = readInputs();
    if (!inputs) { block('Complete the marked fields.'); form.querySelector('[aria-invalid="true"]')?.focus(); return; }
    let result;
    try {
      result = runVoltageStabilityStudy(inputs);
    } catch (error) {
      block(`Study not run. ${error.message}`);
      return;
    }
    const today = result.pvCurve.points.some(point => point.converged && Math.abs(point.lambda - 1) < 1e-6);
    // A range that starts above 0 leaves out today's point, which is no reason to throw the rest away.
    const reactive = inputs.qMinMvar > 0 || inputs.qMaxMvar < 0 ? result.qvCurve.points.some(point => point.converged) : result.qvCurve.points.some(point => point.converged && Math.abs(point.qInjMvar) <= inputs.qStepMvar / 2);
    if (!today || !reactive) { block('The network has no solution at today’s load, so there is no curve to draw. Check the impedances and the loads. Nothing was saved.'); return; }
    result.runMetadata = createStudyRunMetadata('voltageStability', { ready: true, sourceFingerprint: importedSourceFingerprint, counts: { buses: inputs.buses.length } },
      { valid: true, convergedCount: 2, totalCount: 2 }, { source: importedSourceFingerprint ? 'project-one-line' : 'manual', persisted: true });
    show(result);
    saveShownStudy('voltageStability', result, captureStudyRunContext('voltageStability', { inputs, options: {} }));
  });

  function show(result, assessment = null) {
    shown = result;
    const load = loadCurve(result, nameOf);
    const reactive = reactiveCurve(result, nameOf);
    const today = result.pvCurve?.points?.find(point => Math.abs(point.lambda - 1) < 1e-6 && point.converged);
    output.innerHTML = `<h2>Results${result.summary?.systemLabel ? `: ${escapeHtml(result.summary.systemLabel)}` : ''}</h2><div id="vs-answer"></div>
      ${load ? '<div id="vs-load-curve"></div>' : ''}${reactive ? '<div id="vs-reactive-curve"></div><p class="field-hint">A steep curve means that this bus needs little reactive power to move its voltage. This sweep does not give a reactive margin.</p>' : ''}
      ${today ? `<h3>Voltages at today’s load</h3><div class="table-scroll"><table class="data-table"><thead><tr><th scope="col">Bus</th><th scope="col">Voltage (pu)</th><th scope="col">Angle (°)</th></tr></thead>
        <tbody>${today.buses.map(bus => `<tr><th scope="row">${escapeHtml(nameOf(bus.id))}</th><td>${bus.Vm.toFixed(4)}</td><td>${bus.Va.toFixed(3)}</td></tr>`).join('')}</tbody></table></div>` : ''}
      ${result.warnings?.length ? `<details class="study-more"><summary>Notes from the run</summary><ul>${result.warnings.map(text => `<li>${escapeHtml(text)}</li>`).join('')}</ul></details>` : ''}`;
    renderAnswer(field('vs-answer'), describeStudyAnswer('voltageStability', result, { assessment, nameOf }));
    if (load) mountChart(field('vs-load-curve'), load);
    if (reactive) mountChart(field('vs-reactive-curve'), reactive);
    exportBtn.hidden = Boolean(assessment) && assessment.eligible !== true;
  }

  exportBtn.addEventListener('click', () => { if (shown) exportCSV(shown); });

  function exportCSV(result) {
    const rows = [['Type', 'Lambda', 'Total Load MW', 'Bus ID', 'Vm (pu)', 'Va (deg)', 'Converged']];
    studyLifecycleMetadataRows(result, { assessment: getStudyAssessments().voltageStability }).forEach(([key, value]) => rows.push(['Lifecycle', key, value]));
    result.pvCurve.points.forEach(p => {
      p.buses.forEach(b => {
        rows.push(['PV', p.lambda, p.totalLoadMW.toFixed(4), b.id, b.Vm.toFixed(6), b.Va.toFixed(4), p.converged]);
      });
    });
    rows.push([]);
    rows.push(['Q-V Curve — Bus', result.summary.targetBusId]);
    rows.push(['Q Inj (MVAR)', 'Voltage (pu)', 'Converged']);
    result.qvCurve.points.forEach(p => {
      rows.push([p.qInjMvar.toFixed(2), p.voltage.toFixed(6), p.converged]);
    });
    const csv = rows.map(r => r.join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = 'voltage_stability.csv';
    a.click();
  }
});
