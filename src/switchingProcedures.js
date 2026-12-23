import { getOneLine, getSwitchingProcedures, setSwitchingProcedures } from '../dataStore.mjs';
import { exportSwitchingProcedureCsv, extractSwitchingDevices, normalizeSwitchingProcedure, normalizeSwitchingStep, SWITCHING_STEP_TYPES, validateSwitchingProcedure } from '../analysis/switchingProcedures.mjs';
import { checkAgainstDrawing, describeSwitching, switchingStates } from '../analysis/switchingStates.mjs';
import { buildAnswer } from '../analysis/answerModel.mjs';
import { renderAnswer } from './components/answerStrip.mjs';
import { drawAtWidth, toMarkup } from './components/svgKit.mjs';
import { narrowestChart, switchingChartNode } from './components/switchingChart.mjs';
import { mountPersistentNavigation } from './components/navigation.js';
import '../site.js';

const typeLabels = {
  [SWITCHING_STEP_TYPES.operate]: 'Operate device',
  [SWITCHING_STEP_TYPES.verify]: 'Verify absence of voltage',
  [SWITCHING_STEP_TYPES.ground]: 'Apply protective grounds',
  [SWITCHING_STEP_TYPES.removeGround]: 'Remove protective grounds',
  [SWITCHING_STEP_TYPES.hold]: 'Independent hold point',
};

let procedures = getSwitchingProcedures().map(normalizeSwitchingProcedure);
let activeId = procedures[0]?.id || '';
let pendingStepDevice = { id: '', label: '' };
/** Where the step form writes: at the end, before a step, or over a step. */
let target = { mode: 'end', stepId: '' };
let chart = null;
let states = null;

function text(value) { return String(value ?? '').trim(); }

function now() { return new Date().toISOString(); }

function makeId() {
  return `sw-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function save() {
  setSwitchingProcedures(procedures);
}

function activeProcedure() {
  return procedures.find(procedure => procedure.id === activeId) || null;
}

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function deviceOptions(selectedId = '') {
  const devices = extractSwitchingDevices(getOneLine());
  const options = ['<option value="">Select One-Line device</option>', ...devices.map(device => `<option value="${esc(device.id)}" ${device.id === selectedId ? 'selected' : ''}>${esc(`${device.label} (${device.sheet})`)}</option>` )];
  return options.join('');
}

function render() {
  const procedure = activeProcedure();
  const select = document.getElementById('procedure-select');
  const editor = document.getElementById('procedure-editor');
  const empty = document.getElementById('procedure-empty');
  select.replaceChildren(...procedures.map(item => {
    const option = document.createElement('option');
    option.value = item.id;
    option.textContent = item.title || 'Untitled procedure';
    option.selected = item.id === activeId;
    return option;
  }));
  empty.hidden = Boolean(procedure);
  editor.hidden = !procedure;
  if (!procedure) return;

  document.getElementById('procedure-title').value = procedure.title;
  document.getElementById('procedure-status').value = procedure.status;
  document.getElementById('procedure-prepared-by').value = procedure.preparedBy;
  document.getElementById('procedure-reviewed-by').value = procedure.reviewedBy;
  document.getElementById('procedure-notes').value = procedure.notes;
  states = switchingStates(procedure, getOneLine());
  const validation = checkAgainstDrawing(validateSwitchingProcedure(procedure), states);
  renderAnswer(document.getElementById('procedure-answer'), buildAnswer(describeSwitching(states, validation)));
  document.getElementById('procedure-states').hidden = !states.devices.length;
  chart?.redraw();
  const summary = document.getElementById('procedure-validation');
  summary.className = validation.ready ? 'procedure-validation ready' : 'procedure-validation blocked';
  summary.textContent = validation.ready ? 'Planning checks passed. Site authorization and an independent review are still required before field use.' : `${validation.issues.filter(issue => issue.severity === 'error').length} planning check(s) require attention.`;
  const issueList = document.getElementById('procedure-issues');
  issueList.replaceChildren(...validation.issues.map(issue => {
    const item = document.createElement('li');
    item.className = issue.severity;
    item.textContent = issue.message;
    return item;
  }));
  const body = document.getElementById('procedure-steps-body');
  body.replaceChildren(...procedure.steps.map((step, index) => {
    const row = document.createElement('tr');
    if (step.id === target.stepId) row.className = 'step-row--target';
    const move = (by, name, disabled) => `<button type="button" class="btn btn-sm" data-move-step="${esc(step.id)}" data-by="${by}" aria-label="Move step ${index + 1} ${name}"${disabled ? ' disabled' : ''}>${by < 0 ? '↑' : '↓'}</button>`;
    row.innerHTML = `<td>${index + 1}</td><td>${esc(typeLabels[step.type] || step.type)}</td><td>${esc(step.deviceLabel || step.deviceId || '–')}</td><td>${esc(step.type === SWITCHING_STEP_TYPES.operate ? (step.action === 'close' ? 'Close' : 'Open') : '–')}</td><td>${esc(step.instruction)}</td><td><label><input type="checkbox" data-complete-step="${esc(step.id)}" ${step.completed ? 'checked' : ''}> Logged</label>${step.completedAt ? `<small>${esc(new Date(step.completedAt).toLocaleString())}</small>` : ''}</td><td class="step-actions" data-no-print>${move(-1, 'up', index === 0)}${move(1, 'down', index === procedure.steps.length - 1)}<button type="button" class="btn btn-sm" data-edit-step="${esc(step.id)}">Edit</button><button type="button" class="btn btn-sm" data-insert-step="${esc(step.id)}">Insert before</button><button type="button" class="btn btn-sm" data-remove-step="${esc(step.id)}">Remove</button></td>`;
    return row;
  }));
  const device = document.getElementById('step-device');
  device.innerHTML = deviceOptions(pendingStepDevice.id);
  showTarget(procedure);
}

/** The heading and button of the step form say where the step goes. */
function showTarget(procedure) {
  const place = procedure.steps.findIndex(step => step.id === target.stepId) + 1;
  if (target.mode !== 'end' && !place) target = { mode: 'end', stepId: '' };
  document.getElementById('step-form-title').textContent = target.mode === 'edit' ? `Edit step ${place}` : target.mode === 'before' ? `New step before step ${place}` : 'New step at the end';
  document.getElementById('add-step').textContent = target.mode === 'edit' ? 'Save Step' : 'Add Step';
  document.getElementById('cancel-step').hidden = target.mode === 'end';
}

function setStepForm(step = {}) {
  const inDrawing = extractSwitchingDevices(getOneLine()).some(device => device.id === step.deviceId);
  pendingStepDevice = inDrawing ? { id: step.deviceId, label: step.deviceLabel || '' } : { id: '', label: '' };
  document.getElementById('step-type').value = step.type || SWITCHING_STEP_TYPES.operate;
  document.getElementById('step-device').value = inDrawing ? step.deviceId : '';
  document.getElementById('step-device-typed').value = inDrawing ? '' : step.deviceLabel || step.deviceId || '';
  document.getElementById('step-action').value = step.action || 'open';
  document.getElementById('step-instruction').value = step.instruction || '';
}

function aimAt(mode, stepId) {
  target = { mode, stepId };
  const step = activeProcedure()?.steps.find(item => item.id === stepId);
  setStepForm(mode === 'edit' ? step : {});
  render();
  document.getElementById('step-type').focus();
}

function updateProcedure(fields) {
  const procedure = activeProcedure();
  if (!procedure) return;
  Object.assign(procedure, fields, { updatedAt: now() });
  procedures = procedures.map(item => item.id === procedure.id ? normalizeSwitchingProcedure(procedure) : item);
  save();
  render();
}

function addStep() {
  const procedure = activeProcedure();
  if (!procedure) return;
  const type = document.getElementById('step-type').value;
  const deviceSelect = document.getElementById('step-device');
  const selectedDevice = deviceSelect.selectedOptions[0];
  const typed = text(document.getElementById('step-device-typed').value);
  // A tag typed by hand that is in the drawing is that device.
  const drawn = typed ? extractSwitchingDevices(getOneLine()).find(device => device.label.toLowerCase() === typed.toLowerCase()) : null;
  const deviceId = typed ? drawn?.id || '' : pendingStepDevice.id || text(deviceSelect.value);
  const deviceLabel = typed ? drawn?.label || typed : pendingStepDevice.label || (deviceId ? text(selectedDevice?.textContent).replace(/\s+\([^)]*\)$/, '') : '');
  const action = document.getElementById('step-action').value;
  const instruction = text(document.getElementById('step-instruction').value);
  const place = procedure.steps.findIndex(step => step.id === target.stepId);
  const editing = target.mode === 'edit' && place >= 0;
  const step = { ...(editing ? procedure.steps[place] : { id: makeId() }), type, deviceId, deviceLabel, action, instruction };
  // The app's own sentence is written again for the new choices; one's own words stay.
  if (editing && instruction === normalizeSwitchingStep({ ...procedure.steps[place], instruction: '' }).instruction) step.instruction = '';
  const steps = [...procedure.steps];
  if (editing) steps[place] = step;
  else steps.splice(target.mode === 'before' && place >= 0 ? place : steps.length, 0, step);
  target = { mode: 'end', stepId: '' };
  setStepForm();
  updateProcedure({ steps });
}

function moveStep(id, by) {
  const steps = [...activeProcedure().steps];
  const from = steps.findIndex(step => step.id === id);
  const to = from + by;
  if (from < 0 || to < 0 || to >= steps.length) return;
  steps.splice(to, 0, ...steps.splice(from, 1));
  updateProcedure({ steps });
}

function downloadCsv() {
  const procedure = activeProcedure();
  if (!procedure) return;
  const url = URL.createObjectURL(new Blob([exportSwitchingProcedureCsv(procedure)], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${(procedure.title || 'switching-procedure').replace(/[^a-z0-9._-]+/gi, '-').replace(/^-+|-+$/g, '') || 'switching-procedure'}.csv`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function init() {
  mountPersistentNavigation();
  document.getElementById('new-procedure').addEventListener('click', () => {
    const procedure = normalizeSwitchingProcedure({ id: makeId(), title: 'New switching procedure', createdAt: now(), updatedAt: now(), steps: [] });
    procedures.push(procedure);
    activeId = procedure.id;
    save();
    render();
  });
  document.getElementById('procedure-select').addEventListener('change', event => { activeId = event.target.value; target = { mode: 'end', stepId: '' }; render(); });
  document.getElementById('procedure-editor').addEventListener('input', event => {
    const target = event.target;
    if (!target.matches('[data-procedure-field]')) return;
    const procedure = activeProcedure();
    if (!procedure) return;
    procedure[target.dataset.procedureField] = target.value;
    procedure.updatedAt = now();
    save();
  });
  document.getElementById('procedure-editor').addEventListener('change', event => {
    const target = event.target;
    if (target.id === 'step-device') {
      if (target.value) document.getElementById('step-device-typed').value = '';
      pendingStepDevice = {
        id: text(target.value),
        label: text(target.selectedOptions[0]?.textContent).replace(/\s+\([^)]*\)$/, '')
      };
      return;
    }
    if (target.matches('[data-procedure-field]')) updateProcedure({ [target.dataset.procedureField]: target.value });
    if (target.matches('[data-complete-step]')) {
      const procedure = activeProcedure();
      const step = procedure?.steps.find(item => item.id === target.dataset.completeStep);
      if (step) updateProcedure({ steps: procedure.steps.map(item => item.id === step.id ? { ...item, completed: target.checked, completedAt: target.checked ? now() : '' } : item) });
    }
  });
  document.getElementById('procedure-editor').addEventListener('click', event => {
    const button = event.target.closest('button');
    if (button?.dataset.moveStep) { moveStep(button.dataset.moveStep, Number(button.dataset.by)); return; }
    if (button?.dataset.editStep) { aimAt('edit', button.dataset.editStep); return; }
    if (button?.dataset.insertStep) { aimAt('before', button.dataset.insertStep); return; }
    const removeId = button?.dataset.removeStep;
    if (removeId) {
      const procedure = activeProcedure();
      updateProcedure({ steps: procedure.steps.filter(step => step.id !== removeId) });
    }
  });
  document.getElementById('add-step').addEventListener('click', addStep);
  document.getElementById('cancel-step').addEventListener('click', () => { target = { mode: 'end', stepId: '' }; setStepForm(); render(); });
  document.getElementById('print-procedure').addEventListener('click', () => window.print());
  const picture = document.getElementById('procedure-states-picture');
  chart = drawAtWidth(picture, width => { picture.innerHTML = states?.devices.length ? toMarkup(switchingChartNode(states, { width: Math.max(width, narrowestChart(states)) })) : ''; });
  document.getElementById('export-procedure').addEventListener('click', downloadCsv);
  render();
}

init();
