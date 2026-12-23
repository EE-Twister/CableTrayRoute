import { showModal } from '../components/modal.js';
import {
  pvArrayOutput,
  ibrPQCapability,
  ibrFaultContribution,
  bessDispatch,
  BESS_MODES,
} from '../../analysis/ibrModeling.mjs';
import { captureStudyRunContext, getStudies, getStudyProvenance } from '../../dataStore.mjs';
import { saveShownStudy } from '../saveShownStudy.mjs';
import { fingerprintStudyValue } from '../../analysis/studyLifecycle.mjs';
import { initStudyApprovalPanel } from '../components/studyApproval.js';

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();

  initStudyApprovalPanel('ibr');

  initTabs();
  initPVForm();
  initBESSForm();
  initFaultForm();
  initVoltVarForm();
  initExportButtons();

  // --- Restore saved state ---
  const saved = getStudies().ibr;
  if (saved) {
    if (saved.pvInputs) restorePVForm(saved.pvInputs);
    if (saved.pvResult) renderPVResults(saved.pvResult);
    if (saved.bessInputs) restoreBESSForm(saved.bessInputs);
    if (saved.bessResult) renderBESSResults(saved.bessResult);
    if (saved.faultInputs) restoreFaultForm(saved.faultInputs);
    if (saved.faultResult) renderFaultResults(saved.faultResult);
    if (saved.voltVarInputs) restoreVoltVarForm(saved.voltVarInputs);
    if (saved.voltVarResult) renderVoltVarResults(saved.voltVarResult);
    renderIbrTabLifecycle(saved);
    const lastTab = getStudyProvenance().ibr?.optionsSnapshot?.activeTab;
    [...document.querySelectorAll('.tab-btn')].find(button => button.dataset.tab === lastTab?.toLowerCase())?.click();
  }
});

// ---------------------------------------------------------------------------
// Tab management
// ---------------------------------------------------------------------------

function initTabs() {
  const btns = document.querySelectorAll('.tab-btn');
  const panels = document.querySelectorAll('[role="tabpanel"]');

  btns.forEach(btn => {
    btn.addEventListener('click', () => {
      btns.forEach(b => { b.classList.remove('active'); b.setAttribute('aria-selected', 'false'); });
      panels.forEach(p => { p.hidden = true; });
      btn.classList.add('active');
      btn.setAttribute('aria-selected', 'true');
      const tab = btn.dataset.tab;
      document.getElementById(`tab-${tab}`).hidden = false;
    });
  });
}

// ---------------------------------------------------------------------------
// PV Array Tab
// ---------------------------------------------------------------------------

const IBR_TAB_FIELDS = Object.freeze({
  pv: ['pvInputs', 'pvResult'],
  bess: ['bessInputs', 'bessResult'],
  fault: ['faultInputs', 'faultResult'],
  voltVar: ['voltVarInputs', 'voltVarResult'],
});

const IBR_TAB_PANELS = Object.freeze({
  pv: ['pv-results', 'pv-result-cards'],
  bess: ['bess-results', 'bess-result-cards'],
  fault: ['fault-results', 'fault-result-cards'],
  voltVar: ['voltvar-results', 'vv-result-cards'],
});

// The project's data is not among them: these tabs work on what is typed in them.
const IBR_CONTEXT_FIELDS = Object.freeze([
  'inputFingerprint',
  'optionsFingerprint',
  'settingsFingerprint',
  'dependencyFingerprint',
  'calculationRevision',
  'modelRevision',
  'scenario',
]);

function isIbrTabCurrent(saved, tab) {
  const state = saved?._tabLifecycle?.[tab];
  if (state?.calculationStatus !== 'evaluated' || !state.context) return false;
  const inputs = readIbrTabInputs(tab);
  if (!inputs) return false;
  const currentContext = captureStudyRunContext('ibr', {
    inputs,
    options: { activeTab: tab },
  });
  return IBR_CONTEXT_FIELDS.every(field => state.context[field] === currentContext[field]);
}

function renderIbrTabLifecycle(saved) {
  Object.entries(IBR_TAB_FIELDS).forEach(([tab, [, resultField]]) => {
    if (!saved?.[resultField]) return;
    const [panelId, cardsId] = IBR_TAB_PANELS[tab];
    const panel = document.getElementById(panelId);
    const cards = document.getElementById(cardsId);
    if (!panel || !cards) return;
    const state = saved._tabLifecycle?.[tab];
    let current = false;
    try {
      current = isIbrTabCurrent(saved, tab);
    } catch {
      current = false;
    }
    if (current) return;
    const reason = state?.requiredInputs?.[0]
      || `Run the ${tab} IBR tab to establish current results.`;
    cards.innerHTML = `
      <div class="result-card result-card--warn">
        <span class="result-label">Not evaluated</span>
        <span class="result-value">${escHtml(reason)}</span>
      </div>
    `;
    panel.classList.remove('hidden');
  });
}

function saveIbrTabResult(tab, inputs, result, runContext) {
  const [inputField, resultField] = IBR_TAB_FIELDS[tab] || [];
  if (!inputField || !resultField) throw new Error(`Unknown IBR tab: ${tab}`);
  const studies = getStudies();
  const previous = studies.ibr && typeof studies.ibr === 'object' ? studies.ibr : {};
  const current = {
    ...previous,
    [inputField]: inputs,
    [resultField]: result,
  };
  const tabStates = { ...(previous._tabLifecycle || {}) };
  Object.entries(IBR_TAB_FIELDS).forEach(([otherTab, [otherInputField, otherResultField]]) => {
    if (otherTab === tab || !previous[otherResultField]) return;
    const previousInputs = previous[otherInputField];
    const currentInputs = readIbrTabInputs(otherTab);
    const previousState = previous._tabLifecycle?.[otherTab];
    const currentContext = currentInputs
      ? captureStudyRunContext('ibr', { inputs: currentInputs, options: { activeTab: otherTab } })
      : null;
    const contextChanged = !previousState?.context || !currentContext
      || IBR_CONTEXT_FIELDS.some(field => previousState.context[field] !== currentContext[field]);
    const inputsChanged = !previousInputs || !currentInputs
      || fingerprintStudyValue(previousInputs) !== fingerprintStudyValue(currentInputs);
    tabStates[otherTab] = inputsChanged || contextChanged || previousState?.calculationStatus !== 'evaluated'
      ? {
        calculationStatus: 'unevaluated',
        requiredInputs: [
          contextChanged && !inputsChanged
            ? `Re-run the ${otherTab} IBR tab after its project or source inputs change.`
            : `Re-run the ${otherTab} IBR tab after changing its inputs.`,
        ],
        context: previousState?.context || null,
      }
      : { calculationStatus: 'evaluated', context: previousState.context };
  });
  tabStates[tab] = { calculationStatus: 'evaluated', context: runContext };
  current._tabLifecycle = tabStates;
  renderIbrTabLifecycle(current);
  saveShownStudy('ibr', current, runContext);
}

function readIbrTabInputs(tab) {
  if (tab === 'pv') return readPVInputs();
  if (tab === 'bess') return readBESSInputs();
  if (tab === 'fault') return readFaultInputs();
  if (tab === 'voltVar') return readVoltVarInputs();
  return null;
}

function initPVForm() {
  const form = document.getElementById('pv-form');
  form.addEventListener('submit', e => {
    e.preventDefault();
    const inputs = readPVInputs();
    if (!inputs) return;
    const runContext = captureStudyRunContext('ibr', {
      inputs,
      options: { activeTab: 'pv' },
    });
    let result;
    try {
      result = pvArrayOutput(inputs);
    } catch (err) {
      showModal('Calculation Error', `<p>${escHtml(err.message)}</p>`, 'error');
      return;
    }
    renderPVResults(result);
    saveIbrTabResult('pv', inputs, result, runContext);
  });

  document.getElementById('pv-reset-btn').addEventListener('click', () => {
    form.reset();
    document.getElementById('pv-results').classList.add('hidden');
  });
}

// 0.9675 back to the 96.75 that was typed. Rounded to 96.8, the saved result would read as run on other inputs.
const asPercent = fraction => Number((fraction * 100).toPrecision(12));

function readPVInputs() {
  return {
    irradiance_W_m2: parseFloat(document.getElementById('pv-irradiance').value),
    temp_C: parseFloat(document.getElementById('pv-temp').value),
    Pstc_kW: parseFloat(document.getElementById('pv-pstc').value),
    tempCoeff_pct: parseFloat(document.getElementById('pv-tempcoeff').value),
    inverterEff: parseFloat(document.getElementById('pv-inveff').value) / 100,
    sRated_kVA: parseFloat(document.getElementById('pv-srated').value),
  };
}

function restorePVForm(inputs) {
  setValue('pv-irradiance', inputs.irradiance_W_m2);
  setValue('pv-temp', inputs.temp_C);
  setValue('pv-pstc', inputs.Pstc_kW);
  setValue('pv-tempcoeff', inputs.tempCoeff_pct);
  setValue('pv-inveff', asPercent(inputs.inverterEff));
  setValue('pv-srated', inputs.sRated_kVA);
}

function renderPVResults(r) {
  const panel = document.getElementById('pv-results');
  const cards = document.getElementById('pv-result-cards');
  cards.innerHTML = `
    <div class="result-card">
      <span class="result-label">DC Output (P<sub>DC</sub>)</span>
      <span class="result-value">${fmt(r.pDC_kW, 2)} kW</span>
    </div>
    <div class="result-card">
      <span class="result-label">AC Output (P<sub>AC</sub>)</span>
      <span class="result-value">${fmt(r.pAC_kW, 2)} kW</span>
    </div>
    <div class="result-card">
      <span class="result-label">Reactive Power (Q)</span>
      <span class="result-value">${fmt(r.qAC_kvar, 2)} kvar</span>
    </div>
    <div class="result-card">
      <span class="result-label">Apparent Power (S)</span>
      <span class="result-value">${fmt(r.sAC_kVA, 2)} kVA</span>
    </div>
    <div class="result-card">
      <span class="result-label">Power Factor</span>
      <span class="result-value">${fmt(r.pf, 3)}</span>
    </div>
    <div class="result-card">
      <span class="result-label">Irradiance Factor</span>
      <span class="result-value">${fmt(r.irradFactor * 100, 1)} %</span>
    </div>
    <div class="result-card">
      <span class="result-label">Temperature Factor</span>
      <span class="result-value">${fmt(r.tempFactor * 100, 2)} %</span>
    </div>
    <div class="result-card ${r.curtailed ? 'result-card--warn' : ''}">
      <span class="result-label">Inverter Clipping</span>
      <span class="result-value">${r.curtailed ? 'YES — output curtailed to S_rated' : 'No clipping'}</span>
    </div>
  `;
  panel.classList.remove('hidden');
}

// ---------------------------------------------------------------------------
// BESS Tab
// ---------------------------------------------------------------------------

function initBESSForm() {
  const form = document.getElementById('bess-form');
  form.addEventListener('submit', e => {
    e.preventDefault();
    const inputs = readBESSInputs();
    if (!inputs) return;
    const runContext = captureStudyRunContext('ibr', {
      inputs,
      options: { activeTab: 'bess' },
    });
    let result;
    try {
      result = bessDispatch(inputs);
    } catch (err) {
      showModal('Calculation Error', `<p>${escHtml(err.message)}</p>`, 'error');
      return;
    }
    renderBESSResults(result);
    saveIbrTabResult('bess', inputs, result, runContext);
  });

  document.getElementById('bess-reset-btn').addEventListener('click', () => {
    form.reset();
    document.getElementById('bess-results').classList.add('hidden');
  });
}

function readBESSInputs() {
  return {
    sRated_kW: parseFloat(document.getElementById('bess-kw').value),
    sRated_kVA: parseFloat(document.getElementById('bess-kva').value),
    soc_pct: parseFloat(document.getElementById('bess-soc').value),
    mode: document.getElementById('bess-mode').value,
    roundTripEff: parseFloat(document.getElementById('bess-eff').value) / 100,
    vBus_pu: parseFloat(document.getElementById('bess-vbus').value),
  };
}

function restoreBESSForm(inputs) {
  setValue('bess-kw', inputs.sRated_kW);
  setValue('bess-kva', inputs.sRated_kVA);
  setValue('bess-soc', inputs.soc_pct);
  setSelect('bess-mode', inputs.mode);
  setValue('bess-eff', asPercent(inputs.roundTripEff));
  setValue('bess-vbus', inputs.vBus_pu);
}

function renderBESSResults(r) {
  const panel = document.getElementById('bess-results');
  const cards = document.getElementById('bess-result-cards');
  const pLabel = r.pAC_kW >= 0 ? 'AC Injection (+) to Grid' : 'AC Draw (−) from Grid';
  cards.innerHTML = `
    <div class="result-card">
      <span class="result-label">Mode</span>
      <span class="result-value">${escHtml(r.mode)}</span>
    </div>
    <div class="result-card ${r.socLimited ? 'result-card--warn' : ''}">
      <span class="result-label">SOC Limited</span>
      <span class="result-value">${r.socLimited ? 'YES — dispatch blocked by SOC limit' : 'No'}</span>
    </div>
    <div class="result-card">
      <span class="result-label">${pLabel}</span>
      <span class="result-value">${fmt(Math.abs(r.pAC_kW), 2)} kW</span>
    </div>
    <div class="result-card">
      <span class="result-label">Reactive Power (Q)</span>
      <span class="result-value">${fmt(r.qAC_kvar, 2)} kvar</span>
    </div>
  `;
  panel.classList.remove('hidden');
}

// ---------------------------------------------------------------------------
// Fault Contribution Tab
// ---------------------------------------------------------------------------

function initFaultForm() {
  const form = document.getElementById('fault-form');
  form.addEventListener('submit', e => {
    e.preventDefault();
    const inputs = readFaultInputs();
    if (!inputs) return;
    const runContext = captureStudyRunContext('ibr', {
      inputs,
      options: { activeTab: 'fault' },
    });
    let result;
    try {
      result = ibrFaultContribution(inputs);
    } catch (err) {
      showModal('Calculation Error', `<p>${escHtml(err.message)}</p>`, 'error');
      return;
    }
    renderFaultResults(result);
    saveIbrTabResult('fault', inputs, result, runContext);
  });

  document.getElementById('fault-reset-btn').addEventListener('click', () => {
    form.reset();
    document.getElementById('fault-results').classList.add('hidden');
  });
}

function readFaultInputs() {
  return {
    sRated_kVA: parseFloat(document.getElementById('fault-srated').value),
    vLL_kV: parseFloat(document.getElementById('fault-vll').value),
    vBus_pu: parseFloat(document.getElementById('fault-vbus').value),
    limitFactor: parseFloat(document.getElementById('fault-limit').value),
    rideThrough: document.getElementById('fault-ridethrough').checked,
  };
}

function restoreFaultForm(inputs) {
  setValue('fault-srated', inputs.sRated_kVA);
  setValue('fault-vll', inputs.vLL_kV);
  setValue('fault-vbus', inputs.vBus_pu);
  setValue('fault-limit', inputs.limitFactor);
  document.getElementById('fault-ridethrough').checked = inputs.rideThrough !== false;
}

function renderFaultResults(r) {
  const panel = document.getElementById('fault-results');
  const cards = document.getElementById('fault-result-cards');
  cards.innerHTML = `
    <div class="result-card">
      <span class="result-label">Rated Current (I<sub>rated</sub>)</span>
      <span class="result-value">${fmt(r.Irated_A, 1)} A</span>
    </div>
    <div class="result-card ${r.tripped ? 'result-card--warn' : 'result-card--ok'}">
      <span class="result-label">Inverter Status</span>
      <span class="result-value">${r.tripped ? 'TRIPPED — zero fault contribution' : 'Riding through'}</span>
    </div>
    <div class="result-card">
      <span class="result-label">Fault Current (I<sub>fault</sub>)</span>
      <span class="result-value">${fmt(r.Ifault_A, 1)} A</span>
    </div>
    <div class="result-card">
      <span class="result-label">Fault Current (pu)</span>
      <span class="result-value">${fmt(r.Ifault_pu, 3)} pu</span>
    </div>
  `;
  panel.classList.remove('hidden');
}

// ---------------------------------------------------------------------------
// Volt-VAR Tab
// ---------------------------------------------------------------------------

function initVoltVarForm() {
  const form = document.getElementById('voltvar-form');
  form.addEventListener('submit', e => {
    e.preventDefault();
    const inputs = readVoltVarInputs();
    if (!inputs) return;
    const runContext = captureStudyRunContext('ibr', {
      inputs,
      options: { activeTab: 'voltVar' },
    });
    let result;
    try {
      result = ibrPQCapability(inputs);
    } catch (err) {
      showModal('Calculation Error', `<p>${escHtml(err.message)}</p>`, 'error');
      return;
    }
    renderVoltVarResults(result);
    drawPQDiagram(inputs, result);
    saveIbrTabResult('voltVar', inputs, result, runContext);
  });

  document.getElementById('vv-reset-btn').addEventListener('click', () => {
    form.reset();
    document.getElementById('voltvar-results').classList.add('hidden');
  });
}

function readVoltVarInputs() {
  return {
    sRated_kVA: parseFloat(document.getElementById('vv-srated').value),
    pOutput_kW: parseFloat(document.getElementById('vv-pout').value),
    vBus_pu: parseFloat(document.getElementById('vv-vbus').value),
    voltVarEnabled: true,
    voltVarCategory: document.getElementById('vv-category').value,
  };
}

function restoreVoltVarForm(inputs) {
  setValue('vv-srated', inputs.sRated_kVA);
  setValue('vv-pout', inputs.pOutput_kW);
  setValue('vv-vbus', inputs.vBus_pu);
  setSelect('vv-category', inputs.voltVarCategory);
}

function renderVoltVarResults(r) {
  const panel = document.getElementById('voltvar-results');
  const cards = document.getElementById('vv-result-cards');
  const op = r.operatingPoint;
  cards.innerHTML = `
    <div class="result-card">
      <span class="result-label">Q<sub>max</sub> (capacitive)</span>
      <span class="result-value">${fmt(r.qMax_kvar, 2)} kvar</span>
    </div>
    <div class="result-card">
      <span class="result-label">Q<sub>min</sub> (inductive)</span>
      <span class="result-value">${fmt(r.qMin_kvar, 2)} kvar</span>
    </div>
    <div class="result-card">
      <span class="result-label">Volt-VAR Dispatch (Q<sub>droop</sub>)</span>
      <span class="result-value">${fmt(r.qDroop_kvar, 2)} kvar ${r.qDroop_kvar > 0 ? '(capacitive)' : r.qDroop_kvar < 0 ? '(inductive)' : '(deadband)'}</span>
    </div>
    <div class="result-card">
      <span class="result-label">Operating Apparent Power</span>
      <span class="result-value">${fmt(op.sApparent_kVA, 2)} kVA</span>
    </div>
    <div class="result-card">
      <span class="result-label">Operating Power Factor</span>
      <span class="result-value">${fmt(op.pf, 3)}</span>
    </div>
  `;
  panel.classList.remove('hidden');
}

function drawPQDiagram(inputs, result) {
  const canvas = document.getElementById('vv-chart');
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const S = inputs.sRated_kVA;
  const P = inputs.pOutput_kW;
  const Q_droop = result.qDroop_kvar;

  canvas.style.display = 'block';
  const W = canvas.width;
  const H = canvas.height;
  ctx.clearRect(0, 0, W, H);

  const margin = 50;
  const plotW = W - 2 * margin;
  const plotH = H - 2 * margin;
  const cx = margin + plotW / 2;
  const cy = margin + plotH / 2;
  const scale = Math.min(plotW, plotH) / 2 / S;

  const isDark = document.documentElement.getAttribute('data-theme') === 'dark'
    || window.matchMedia('(prefers-color-scheme: dark)').matches;
  const textColor = isDark ? '#e0e0e0' : '#333';
  const gridColor = isDark ? '#444' : '#ddd';
  const circleColor = isDark ? '#5588cc' : '#2266aa';
  const pointColor = '#ff6600';

  // Axes
  ctx.strokeStyle = gridColor;
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(margin, cy); ctx.lineTo(W - margin, cy); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(cx, margin); ctx.lineTo(cx, H - margin); ctx.stroke();

  // Labels
  ctx.fillStyle = textColor;
  ctx.font = '12px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(`P (kW) →`, W - margin, cy + 15);
  ctx.save();
  ctx.translate(margin - 15, cy);
  ctx.rotate(-Math.PI / 2);
  ctx.fillText(`← Q (kvar) →`, 0, 0);
  ctx.restore();

  // Capability circle
  ctx.beginPath();
  ctx.arc(cx, cy, S * scale, 0, 2 * Math.PI);
  ctx.strokeStyle = circleColor;
  ctx.lineWidth = 2;
  ctx.stroke();

  // Operating point
  const px = cx + P * scale;
  const py = cy - Q_droop * scale;
  ctx.beginPath();
  ctx.arc(px, py, 6, 0, 2 * Math.PI);
  ctx.fillStyle = pointColor;
  ctx.fill();
  ctx.fillStyle = textColor;
  ctx.fillText(`(${fmt(P, 0)}, ${fmt(Q_droop, 0)})`, px + 8, py - 8);
  ctx.font = 'bold 12px sans-serif';
  ctx.fillText(`S = ${S} kVA`, cx, margin - 5);
}

// ---------------------------------------------------------------------------
// Export buttons
// ---------------------------------------------------------------------------

function initExportButtons() {
  document.getElementById('export-csv-btn').addEventListener('click', exportCSV);
  document.getElementById('export-pdf-btn').addEventListener('click', exportPDF);
}

function exportCSV() {
  const studies = getStudies().ibr || {};
  const rows = [['Section', 'Parameter', 'Value', 'Unit']];

  if (studies.pvResult) {
    const r = studies.pvResult;
    rows.push(['PV Array', 'DC Output', fmt(r.pDC_kW, 2), 'kW']);
    rows.push(['PV Array', 'AC Output', fmt(r.pAC_kW, 2), 'kW']);
    rows.push(['PV Array', 'Reactive Power', fmt(r.qAC_kvar, 2), 'kvar']);
    rows.push(['PV Array', 'Apparent Power', fmt(r.sAC_kVA, 2), 'kVA']);
    rows.push(['PV Array', 'Power Factor', fmt(r.pf, 3), '']);
    rows.push(['PV Array', 'Clipping', r.curtailed ? 'Yes' : 'No', '']);
  }
  if (studies.bessResult) {
    const r = studies.bessResult;
    rows.push(['BESS', 'Mode', r.mode, '']);
    rows.push(['BESS', 'SOC Limited', r.socLimited ? 'Yes' : 'No', '']);
    rows.push(['BESS', 'AC Power', fmt(r.pAC_kW, 2), 'kW']);
    rows.push(['BESS', 'Reactive Power', fmt(r.qAC_kvar, 2), 'kvar']);
  }
  if (studies.faultResult) {
    const r = studies.faultResult;
    rows.push(['Fault', 'Rated Current', fmt(r.Irated_A, 1), 'A']);
    rows.push(['Fault', 'Fault Current', fmt(r.Ifault_A, 1), 'A']);
    rows.push(['Fault', 'Fault Current (pu)', fmt(r.Ifault_pu, 3), 'pu']);
    rows.push(['Fault', 'Tripped', r.tripped ? 'Yes' : 'No', '']);
  }
  if (studies.voltVarResult) {
    const r = studies.voltVarResult;
    rows.push(['Volt-VAR', 'Q_max', fmt(r.qMax_kvar, 2), 'kvar']);
    rows.push(['Volt-VAR', 'Q_min', fmt(r.qMin_kvar, 2), 'kvar']);
    rows.push(['Volt-VAR', 'Q_droop', fmt(r.qDroop_kvar, 2), 'kvar']);
    rows.push(['Volt-VAR', 'Power Factor', fmt(r.operatingPoint.pf, 3), '']);
  }

  const csv = rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
  downloadText(csv, 'ibr-study.csv', 'text/csv');
}

function exportPDF() {
  window.print();
}

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------

function fmt(v, dec = 2) {
  return Number.isFinite(v) ? v.toFixed(dec) : '—';
}

function escHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function setValue(id, val) {
  const el = document.getElementById(id);
  if (el && val !== undefined && val !== null) el.value = val;
}

function setSelect(id, val) {
  const el = document.getElementById(id);
  if (el && val !== undefined) el.value = val;
}

function downloadText(content, filename, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
