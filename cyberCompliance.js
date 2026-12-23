import './site.js';
import * as dataStore from './dataStore.mjs';
import { saveShownStudy } from './src/saveShownStudy.mjs';
import {
  deriveCyberAssets,
  normalizeCyberAsset,
  runCyberComplianceStudy
} from './analysis/cyberCompliance.mjs';
import { describeStudyAnswer } from './analysis/studyAnswers.mjs';
import './analysis/answers/equipment.mjs';
import { countOf } from './analysis/answerModel.mjs';
import { renderAnswer } from './src/components/answerStrip.mjs';
import { statusBadgeHtml } from './src/components/resultViz.mjs';
import { escapeHtml } from './src/htmlUtils.mjs';

const CRITICALITY = [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['bes', 'BES cyber asset']];
const CHECK_WORDS = { pass: ['pass', 'Recorded'], gap: ['fail', 'Missing'], review: ['warn', 'To decide'] };
const CLASSES = ['Protective relay', 'RTU', 'PLC', 'HMI', 'Meter', 'Network switch', 'Gateway', 'Engineering workstation'];
/** Shown in a box that nobody filled in. The study counts it as no class. */
const NO_CLASS = 'Unclassified';

const ASSET_KEY = 'cyberComplianceAssets';
const STUDY_KEY = 'cyberCompliance';
let study = null;

function input(value = '', type = 'text', key = '') {
  const element = document.createElement('input');
  element.type = type;
  element.value = type === 'checkbox' ? '' : value;
  element.checked = type === 'checkbox' ? Boolean(value) : false;
  element.dataset.key = key;
  return element;
}

/** Low, medium, high or BES. A word from elsewhere stays in the list, so it isn't changed without a word. */
function criticalityBox(asset, counted) {
  const box = document.createElement('select');
  box.dataset.key = 'cyberCriticality';
  const given = String(asset.cyberCriticality || asset.criticality || '').trim();
  const known = !given || CRITICALITY.some(([value]) => value === given.toLowerCase());
  box.innerHTML = `${known ? '' : `<option value="${escapeHtml(given)}">${escapeHtml(given)}</option>`}${CRITICALITY.map(([value, words]) => `<option value="${value}">${words}</option>`).join('')}`;
  box.value = known ? counted : given;
  return box;
}

/** What keeps a row from being checked, or from being checked as it was meant. */
function markRow(row) {
  const say = (key, words) => {
    const field = row.querySelector(`[data-key="${key}"]`);
    const cell = field.closest('td');
    let note = cell.querySelector('.cyber-note');
    if (!words) { note?.remove(); field.removeAttribute('aria-invalid'); return; }
    if (!note) { note = document.createElement('small'); note.className = 'cyber-note'; cell.append(note); }
    note.textContent = words;
    field.setAttribute('aria-invalid', 'true');
  };
  const [id, criticality] = [row.querySelector('[data-key="id"]').value.trim(), row.querySelector('[data-key="cyberCriticality"]').value];
  const twin = id && [...document.querySelectorAll('#cyber-assets tbody [data-key="id"]')].filter(field => field.value.trim().toLowerCase() === id.toLowerCase()).length > 1;
  say('id', !id ? 'Needs an ID. It is not checked or kept without one.' : twin ? 'Another row has this ID.' : '');
  say('cyberCriticality', CRITICALITY.some(([value]) => value === criticality) ? '' : 'Not one of the choices. It counts as medium.');
}
const markRows = () => document.querySelectorAll('#cyber-assets tbody tr').forEach(markRow);

function assetRow(asset = {}) {
  const row = document.createElement('tr');
  const normalized = normalizeCyberAsset(asset);
  const protocol = normalized.protocols.join(', ');
  const cells = [
    input(normalized.id, 'text', 'id'), input(normalized.cyberAssetClass === NO_CLASS ? '' : normalized.cyberAssetClass, 'text', 'cyberAssetClass'),
    criticalityBox(asset, normalized.cyberCriticality), input(normalized.zone, 'text', 'zone'),
    input(normalized.firmwareVersion, 'text', 'firmwareVersion'), input(protocol, 'text', 'protocols'),
    input(normalized.remoteAccess.enabled, 'checkbox', 'remoteEnabled'), input(normalized.remoteAccess.mfa, 'checkbox', 'remoteMfa'),
    input(normalized.remoteAccess.logging, 'checkbox', 'remoteLogging'), input(normalized.remoteAccess.approvedPath, 'checkbox', 'approvedPath'),
    input(normalized.passwordPolicy, 'checkbox', 'passwordPolicy'), input(normalized.patchCurrent, 'checkbox', 'patchCurrent'),
    input(normalized.cipEvidence, 'text', 'cipEvidence')
  ];
  cells[1].setAttribute('list', 'cyber-classes');
  cells[1].placeholder = NO_CLASS;
  const names = [...document.querySelectorAll('#cyber-assets thead th')].map(head => head.textContent.trim());
  cells.forEach((field, index) => field.setAttribute('aria-label', names[index]));
  cells.forEach(field => { const cell = document.createElement('td'); cell.appendChild(field); row.appendChild(cell); });
  const removeCell = document.createElement('td');
  const remove = document.createElement('button');
  remove.type = 'button'; remove.className = 'btn secondary-btn'; remove.textContent = 'Remove';
  remove.addEventListener('click', () => { row.remove(); persistAssets(); });
  remove.setAttribute('aria-label', `Remove ${normalized.id || 'this row'}`);
  removeCell.appendChild(remove); row.appendChild(removeCell);
  row.querySelectorAll('input,select').forEach(field => field.addEventListener('change', persistAssets));
  return row;
}

/** @param {boolean} [asTyped] keep a criticality that is not one of the choices, to store the row as it stands */
function readAssets(asTyped = false) {
  return Array.from(document.querySelectorAll('#cyber-assets tbody tr')).map(row => {
    const values = Object.fromEntries(Array.from(row.querySelectorAll('[data-key]')).map(field => [field.dataset.key, field.type === 'checkbox' ? field.checked : field.value]));
    const asset = normalizeCyberAsset({
      ...values,
      remoteAccess: { enabled: values.remoteEnabled, mfa: values.remoteMfa, logging: values.remoteLogging, approvedPath: values.approvedPath }
    });
    return asTyped ? { ...asset, cyberCriticality: values.cyberCriticality } : asset;
  }).filter(asset => asset.id);
}

function persistAssets() {
  dataStore.setItem(ASSET_KEY, readAssets(true));
  markRows();
}

function renderAssets(assets) {
  const body = document.querySelector('#cyber-assets tbody');
  body.replaceChildren(...assets.map(assetRow));
  markRows();
}

function goToMissing() {
  const target = document.getElementById('cyber-list-heading');
  target.scrollIntoView({ block: 'start' });
  target.focus({ preventScroll: true });
}

/** One row for each device and one column for each group of rules, so that a gap stands out. */
function gridHtml(result) {
  const rules = result.assessments[0]?.checks || [];
  return `<table class="cyber-grid"><caption>Evidence by device and rule</caption>
    <thead><tr><th scope="col">Device</th>${rules.map(check => `<th scope="col">${escapeHtml(check.standard)}<small>${escapeHtml(check.title)}</small></th>`).join('')}</tr></thead>
    <tbody>${result.assessments.map(({ asset, checks }) => `<tr><th scope="row">${escapeHtml(asset.id)}</th>${checks.map(check => `<td title="${escapeHtml(check.detail)}">${statusBadgeHtml(...(CHECK_WORDS[check.status] || ['na', check.status]))}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}

function renderResults(result) {
  const summary = document.getElementById('cyber-summary');
  const output = document.querySelector('#cyber-results tbody');
  const grid = document.getElementById('cyber-grid');
  output.replaceChildren();
  grid.replaceChildren();
  renderAnswer(document.getElementById('cyber-answer'), result ? describeStudyAnswer(STUDY_KEY, result) : null, { heading: 'h3', onAction: goToMissing });
  document.getElementById('cyber-output').hidden = !result;
  if (!result) { summary.textContent = 'Run the assessment to see which evidence is missing.'; return; }
  const without = document.querySelectorAll('#cyber-assets tbody tr').length - readAssets().length;
  summary.textContent = `${countOf(result.summary.assets, 'assets')} reviewed. ${without > 0 ? `${countOf(without, 'rows')} without an ID ${without === 1 ? 'was' : 'were'} left out.` : ''}`.trim();
  grid.innerHTML = gridHtml(result);
  // What is missing comes first, then what is still to decide.
  const order = { gap: 0, review: 1, pass: 2 };
  result.assessments.flatMap(assessment => assessment.checks.map(check => ({ check, id: assessment.asset.id }))).sort((a, b) => order[a.check.status] - order[b.check.status]).forEach(({ check, id }) => {
    const row = document.createElement('tr');
    [id, check.standard, check.title, '', check.detail].forEach((value, index) => {
      const cell = document.createElement('td');
      if (index === 3) cell.innerHTML = statusBadgeHtml(...(CHECK_WORDS[check.status] || ['na', check.status])); else cell.textContent = value;
      row.appendChild(cell);
    });
    output.appendChild(row);
  });
}

function assetListChanged(result) {
  const assessed = (result.assessments || []).map(assessment => normalizeCyberAsset(assessment.asset));
  return JSON.stringify(assessed) !== JSON.stringify(readAssets());
}

function exportCsv() {
  if (!study) {
    document.getElementById('cyber-summary').textContent = 'Nothing to export yet. Run the assessment first.';
    return;
  }
  const lines = [['asset', 'standard', 'control', 'status', 'detail']];
  study.assessments.forEach(assessment => assessment.checks.forEach(check => lines.push([assessment.asset.id, check.standard, check.title, check.status, check.detail])));
  const body = lines.map(line => line.map(value => `"${String(value).replaceAll('"', '""')}"`).join(',')).join('\n');
  const url = URL.createObjectURL(new Blob([body], { type: 'text/csv' }));
  const link = document.createElement('a'); link.href = url; link.download = 'cyber-compliance-matrix.csv'; link.click(); URL.revokeObjectURL(url);
}

document.addEventListener('DOMContentLoaded', () => {
  study = dataStore.getStudies()?.[STUDY_KEY] || null;
  const stored = dataStore.getItem(ASSET_KEY, []);
  // An assessment saved into a project from a page with none brings its own assets.
  renderAssets(Array.isArray(stored) && stored.length ? stored : (study?.assessments || []).map(assessment => assessment.asset));
  document.getElementById('cyber-classes').innerHTML = CLASSES.map(name => `<option value="${name}"></option>`).join('');
  document.getElementById('add-cyber-asset-btn').addEventListener('click', () => {
    const row = assetRow();
    document.querySelector('#cyber-assets tbody').appendChild(row);
    markRow(row);
    row.querySelector('input').focus();
  });
  document.getElementById('seed-cyber-assets-btn').addEventListener('click', () => {
    const listed = new Set(readAssets().map(asset => asset.id.toLowerCase()));
    const found = deriveCyberAssets({ equipment: dataStore.getEquipment(), panels: dataStore.getPanels(), oneLine: dataStore.getOneLine() });
    const added = found.filter(asset => ![asset.id, asset.recordId].some(id => id && listed.has(id.toLowerCase()))).map(assetRow);
    document.querySelector('#cyber-assets tbody').append(...added);
    const message = document.getElementById('cyber-seed-message');
    const known = found.length - added.length;
    message.textContent = !found.length ? 'The project has no equipment, panel or drawn relay, switch or meter yet.'
      : `${added.length ? `Added ${countOf(added.length, 'devices')}. Remove what is not on a network.` : 'Nothing new.'}${known ? ` ${known} ${known === 1 ? 'was' : 'were'} already in the list and stayed as you left ${known === 1 ? 'it' : 'them'}.` : ''}`;
    if (added.length) {
      const undo = document.createElement('button');
      undo.type = 'button'; undo.className = 'btn secondary-btn'; undo.textContent = 'Take them out again';
      undo.addEventListener('click', () => { added.forEach(row => row.remove()); message.textContent = 'Taken out again.'; persistAssets(); });
      message.append(' ', undo);
      persistAssets();
    }
  });
  document.getElementById('run-cyber-study-btn').addEventListener('click', () => {
    persistAssets();
    const inputs = readAssets();
    if (!inputs.length) {
      document.getElementById('cyber-summary').textContent = 'Nothing to assess yet. Add an asset with an ID, then run the assessment.';
      return;
    }
    const context = dataStore.captureStudyRunContext(STUDY_KEY, { inputs, options: {} });
    study = runCyberComplianceStudy(inputs);
    renderResults(study);
    saveShownStudy(STUDY_KEY, study, context);
  });
  document.getElementById('export-cyber-csv-btn').addEventListener('click', exportCsv);
  renderResults(study);
  if (study && assetListChanged(study)) {
    document.getElementById('cyber-summary').textContent += ' The asset list has changed since. Run the assessment again.';
  }
});
