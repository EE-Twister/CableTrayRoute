// harmonics.html: the per-phase (unbalanced) harmonics panel. Moved out of an
// inline <script type="module"> so the page needs no inline script; bundled
// into dist/harmonics.js by src/harmonics.js.
import { getOneLine, getStudies, setStudies } from '../../dataStore.mjs';
import { runHarmonicsUnbalanced, unreadSpectrumParts } from '../../analysis/harmonics.js';
import { showFieldMessages } from '../components/fieldMessage.js';
import { escapeHtml } from '../htmlSafety.mjs';

const toggle = document.getElementById('unbalanced-mode-toggle');
const inputsDiv = document.getElementById('unbalanced-inputs');
const tbody = document.getElementById('unbalanced-input-tbody');
const runBtn = document.getElementById('run-unbalanced-btn');
const resultsDiv = document.getElementById('unbalanced-results');
const resultsTbody = document.getElementById('unbalanced-results-tbody');
const overloadBanner = document.getElementById('neutral-overload-banner');
const imbalanceBanner = document.getElementById('phase-imbalance-banner');

// Restore saved per-phase inputs from studies store
function savedInputs() {
  return getStudies()?.harmonicsPhaseInputs || {};
}

function saveInputs(data) {
  const studies = getStudies() || {};
  studies.harmonicsPhaseInputs = data;
  setStudies(studies);
}

// Build the per-component input table from one-line harmonic sources
function buildInputTable() {
  const { sheets } = getOneLine();
  const comps = (Array.isArray(sheets[0]?.components)
    ? sheets.flatMap(s => s.components)
    : sheets).filter(c => c && c.harmonicSource);

  if (!comps.length) return;

  const saved = savedInputs();
  tbody.innerHTML = '';
  comps.forEach(c => {
    const s = saved[c.id] || {};
    const safeId = escapeHtml(c.id);
    const safeA = escapeHtml(s.harmonicsA || '');
    const safeB = escapeHtml(s.harmonicsB || '');
    const safeC = escapeHtml(s.harmonicsC || '');
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><code>${safeId}</code></td>
      <td><input type="text" class="phase-input" data-id="${safeId}" data-phase="A"
           value="${safeA}" placeholder="e.g. 3:20,5:14"
           aria-label="Phase A spectrum for ${safeId}"></td>
      <td><input type="text" class="phase-input" data-id="${safeId}" data-phase="B"
           value="${safeB}" placeholder="e.g. 3:20,5:14"
           aria-label="Phase B spectrum for ${safeId}"></td>
      <td><input type="text" class="phase-input" data-id="${safeId}" data-phase="C"
           value="${safeC}" placeholder="e.g. 3:20,5:14"
           aria-label="Phase C spectrum for ${safeId}"></td>`;
    tbody.appendChild(tr);
  });
}

// Collect current input values into phaseData map
function collectPhaseData() {
  const data = {};
  document.querySelectorAll('.phase-input').forEach(inp => {
    const id = inp.dataset.id;
    const phase = inp.dataset.phase;
    if (!data[id]) data[id] = {};
    const v = inp.value.trim();
    if (v) data[id][`harmonics${phase}`] = v;
  });
  return data;
}

toggle.addEventListener('change', () => {
  inputsDiv.hidden = !toggle.checked;
  if (toggle.checked) buildInputTable();
});

runBtn.addEventListener('click', () => {
  // What can't be read would count as no harmonics, and that reads "OK".
  const wrong = [...document.querySelectorAll('.phase-input')].map(field => [field, unreadSpectrumParts(field.value)]).filter(([, parts]) => parts.length);
  if (showFieldMessages(wrong.map(([field, parts]) => [field, `This can't be read: ${parts.join(', ')}. Enter each order with its percent, such as 3:20, 5:14.`]))) return;
  const phaseData = collectPhaseData();
  saveInputs(phaseData);

  const results = runHarmonicsUnbalanced(phaseData);
  const entries = Object.entries(results);

  if (!entries.length) {
    resultsTbody.innerHTML = '<tr><td colspan="9" style="text-align:center">No harmonic source components found.</td></tr>';
    resultsDiv.hidden = false;
    return;
  }

  let anyOverload = false;
  let anyImbalance = false;
  resultsTbody.innerHTML = '';

  entries.forEach(([id, r]) => {
    if (r.neutral.overload_warning) anyOverload = true;
    if (r.phase_imbalance_flag) anyImbalance = true;

    const vthdValues = [r.phaseA.vthd, r.phaseB.vthd, r.phaseC.vthd].filter(Number.isFinite);
    const worstVthd = vthdValues.length ? Math.max(...vthdValues) : null;
    const vthdStyle = worstVthd !== null && worstVthd > r.limit ? 'color:var(--color-error);font-weight:600' : '';
    const neutralStyle = r.neutral.overload_warning ? 'color:var(--color-error);font-weight:600' : '';

    let statusParts = [];
    if (r.warning) statusParts.push('⚠ VTHD exceeds screening limit');
    if (worstVthd === null) statusParts.push(`⚠ Not checked: ${r.requiredInputs[0]}`);
    if (r.neutral.overload_warning) statusParts.push('⚠ Neutral overload');
    if (r.phase_imbalance_flag) statusParts.push('⚠ Phase imbalance');
    if (!statusParts.length) statusParts.push('✓ OK');

    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><code>${escapeHtml(id)}</code></td>
      <td>${r.phaseA.ithd}</td>
      <td>${r.phaseB.ithd}</td>
      <td>${r.phaseC.ithd}</td>
      <td style="${vthdStyle}">${worstVthd === null ? 'N/A' : worstVthd.toFixed(2)}</td>
      <td>${r.limit}</td>
      <td style="${neutralStyle}">${r.neutral.ithd_pct_of_phase}</td>
      <td>${r.neutral.dominant_order || '—'}</td>
      <td>${escapeHtml(statusParts.join('; '))}</td>`;
    resultsTbody.appendChild(tr);
  });

  overloadBanner.hidden = !anyOverload;
  imbalanceBanner.hidden = !anyImbalance;
  resultsDiv.hidden = false;
});
