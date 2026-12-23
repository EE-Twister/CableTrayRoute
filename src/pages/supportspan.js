import { showAlertModal } from '../components/modal.js';
import { recalculateOnInput } from '../components/resultFreshness.js';
import { calcMaxSpan, cableUnitWeight, evaluateTrays, iceOnTray, missingWeightMessage, NEMA_LOAD_CLASSES, CABLE_WEIGHT_LB_FT } from '../../analysis/supportSpan.mjs';
import { cablesAssignedToTray } from '../../analysis/trayFill.mjs';
import { getSiteData, getTrays, getCables, getStudies, on, STORAGE_KEYS } from '../../dataStore.mjs';
import { describeSupportSpan } from '../../analysis/structuralAnswers.mjs';
import { snowOnTray } from '../../analysis/projectTrayLoads.mjs';
import { siteValue, strengthGroundSnow } from '../../analysis/siteData.mjs';
import { mountSiteDataStrip } from '../components/siteDataStrip.js';
import { answerBoxHtml } from '../components/structuralAnswerBox.mjs';
import { createStructuralSaver } from '../structuralSave.mjs';
import { siteFieldsFor } from '../siteFieldMap.mjs';

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();

  const loadClassSel = document.getElementById('loadClass');
  const cableWeightInput = document.getElementById('cableWeightPerFt');
  const manualModeRadio = document.getElementById('modeManual');
  const scheduleModeRadio = document.getElementById('modeSchedule');
  const manualSection = document.getElementById('manualSection');
  const scheduleSection = document.getElementById('scheduleSection');
  const calcBtn = document.getElementById('calcBtn');
  const loadScheduleBtn = document.getElementById('loadScheduleBtn');
  const cableEntryBody = document.querySelector('#cableEntryTable tbody');
  const addCableRowBtn = document.getElementById('addCableRowBtn');
  const resultsDiv = document.getElementById('results');
  const scheduleResultsDiv = document.getElementById('scheduleResults');

  // Populate load-class selector
  Object.keys(NEMA_LOAD_CLASSES).forEach(cls => {
    const opt = document.createElement('option');
    opt.value = cls;
    opt.textContent = `Class ${cls} — ${NEMA_LOAD_CLASSES[cls].ratedLoad} lbs/ft`;
    loadClassSel.appendChild(opt);
  });
  loadClassSel.value = '16A'; // sensible default

  // Build cable size datalist from weight table
  const sizeSet = new Set();
  Object.keys(CABLE_WEIGHT_LB_FT).forEach(k => {
    const parts = k.split('-');
    if (parts.length >= 2) sizeSet.add(parts.slice(1).join('-'));
  });
  const sizeDatalist = document.getElementById('cableSizeList');
  sizeSet.forEach(s => {
    const opt = document.createElement('option');
    opt.value = s;
    sizeDatalist.appendChild(opt);
  });

  const plannedInput = document.getElementById('planned-span');
  const otherLoadInput = document.getElementById('other-load');
  const saver = createStructuralSaver('supportSpan');
  mountSiteDataStrip({
    before: document.getElementById('site-strip-place'),
    fields: siteFieldsFor('supportspan.html'),
    extra: ['groundSnowBasis'],
  });

  /** What the site's snow and ice come to on a common tray, for the box they are typed in. */
  function showWeatherLoads() {
    const record = getSiteData();
    const snow = strengthGroundSnow(record).value;
    const ice = siteValue(record, 'iceThicknessIn');
    const lines = [
      snow ? `ground snow of ${snow} psf is about ${snowOnTray(snow, 24)} lbs/ft (0.7 × ${snow} × width, no drift)` : '',
      ice ? `${ice} in of ice is ${iceOnTray(ice, 24)} lbs/ft` : '',
    ].filter(Boolean);
    const hint = document.getElementById('weather-load-hint');
    hint.hidden = !lines.length;
    hint.textContent = lines.length ? `On a 24 in tray, ${lines.join(', and ')}.` : '';
  }
  showWeatherLoads();
  on(STORAGE_KEYS.siteData, showWeatherLoads);

  /** The two boxes both modes use, or null after saying what is wrong with them. */
  function readCommon(fail) {
    const other = otherLoadInput.value === '' ? 0 : parseFloat(otherLoadInput.value);
    const planned = plannedInput.value === '' ? null : parseFloat(plannedInput.value);
    if (!Number.isFinite(other) || other < 0) { fail('Enter the other load on the tray, 0 lbs/ft or more.'); return null; }
    if (planned !== null && !(planned > 0)) { fail('The planned span must be more than 0 ft, or blank.'); return null; }
    return { other, planned };
  }

  // Mode toggle
  function updateMode() {
    const isManual = manualModeRadio.checked;
    manualSection.hidden = !isManual;
    scheduleSection.hidden = isManual;
    resultsDiv.innerHTML = '';
    scheduleResultsDiv.innerHTML = '';
  }
  manualModeRadio.addEventListener('change', updateMode);
  scheduleModeRadio.addEventListener('change', updateMode);
  updateMode();

  // ---- Manual mode ----

  function makeWeightRow(conductors, size, qty) {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><input type="number" class="row-conductors" min="1" max="61" value="${esc(conductors ?? 3)}" aria-label="Conductors"></td>
      <td><input type="text" class="row-size" list="cableSizeList" value="${esc(size ?? '#4 AWG')}" aria-label="Conductor size"></td>
      <td><input type="number" class="row-qty" min="1" value="${esc(qty ?? 1)}" aria-label="Quantity"></td>
      <td class="row-weight-cell">—</td>
      <td><button type="button" class="remove-row-btn" aria-label="Remove row">✕</button></td>`;
    tr.querySelector('.remove-row-btn').addEventListener('click', () => {
      tr.remove();
      updateRowWeights();
    });
    ['.row-conductors', '.row-size', '.row-qty'].forEach(sel => {
      tr.querySelector(sel).addEventListener('input', updateRowWeights);
    });
    cableEntryBody.appendChild(tr);
    updateRowWeights();
    return tr;
  }

  function updateRowWeights() {
    let totalWeight = 0;
    let unknownRows = 0;
    cableEntryBody.querySelectorAll('tr').forEach(tr => {
      const conductors = tr.querySelector('.row-conductors').value.trim();
      const size = tr.querySelector('.row-size').value.trim();
      const qty = parseFloat(tr.querySelector('.row-qty').value) || 1;
      const unit = cableUnitWeight({ conductors, size });
      const rowWeight = (unit.weightLbFt ?? 0) * qty;
      const cell = tr.querySelector('.row-weight-cell');
      cell.textContent = unit.weightLbFt === null
        ? '— (unknown)'
        : `${rowWeight.toFixed(3)} lbs/ft${unit.basis === 'estimate' ? ' (estimate)' : ''}`;
      if (unit.weightLbFt === null) unknownRows += 1;
      totalWeight += rowWeight;
    });
    // A partial sum would pass as the tray's load, so leave the total to the user.
    cableWeightInput.value = totalWeight > 0 && !unknownRows ? totalWeight.toFixed(4) : '';
  }

  const readCableRows = () => [...cableEntryBody.querySelectorAll('tr')].map(tr => ({
    conductors: tr.querySelector('.row-conductors').value, size: tr.querySelector('.row-size').value, qty: tr.querySelector('.row-qty').value,
  }));

  addCableRowBtn.addEventListener('click', () => makeWeightRow(3, '#4 AWG', 1));

  // Seed one row on load
  makeWeightRow(3, '#4 AWG', 1);

  function calculate(fail = showAlertModal, { save = 'later' } = {}) {
    const loadClass = loadClassSel.value;
    const rawWeight = parseFloat(cableWeightInput.value);

    if (!loadClass) {
      fail('Please select a NEMA load class.');
      return;
    }
    if (!Number.isFinite(rawWeight) || rawWeight <= 0) {
      fail('Enter a positive cable weight per foot, or add cable rows to compute it. The total stays blank while a row has an unknown weight.');
      return;
    }

    const common = readCommon(fail);
    if (!common) return;
    let result;
    try {
      result = calcMaxSpan(rawWeight + common.other, loadClass);
    } catch (err) {
      fail(`Calculation error: ${err.message}`);
      return;
    }

    const inputs = { mode: 'single', loadClass, cableWeight_lbs_ft: rawWeight, otherLoad_lbs_ft: common.other, plannedSpan_ft: common.planned, cableRows: readCableRows() };
    const saved = { mode: 'single', inputs, ...result, load_lbs_ft: rawWeight + common.other, status: spanStatus(result, common.planned) };
    renderManualResult({ ...saved, status: result.status }, saved.load_lbs_ft, loadClass);
    saver[save](saved, inputs);
  }
  const spanStatus = (result, planned) => (result.status !== 'OK' && planned === null || planned !== null && planned > result.maxSpan ? 'fail' : 'pass');
  calcBtn.addEventListener('click', () => calculate(showAlertModal, { save: 'now' }));
  recalculateOnInput({ regions: ['results'], run: ['calcBtn'], recalculate: calculate });

  function renderManualResult(result, actualLoad, loadClass) {
    const statusClass = result.status === 'OK' ? 'result-ok' : 'result-fail';
    const utilPct = (result.utilizationRatio * 100).toFixed(1);

    resultsDiv.innerHTML = `
      ${answerBoxHtml(describeSupportSpan(result))}
      <div class="result-card ${statusClass}" role="status" aria-live="polite">
        <h2>Result — Class ${loadClass}</h2>
        <table class="result-table" aria-label="Span calculation results">
          <tbody>
            <tr><th scope="row">Status</th>
                <td class="status-badge ${statusClass}">${result.status}</td></tr>
            <tr><th scope="row">Max Support Span</th>
                <td><strong>${result.maxSpan} ft</strong> <span data-units-only="imperial">(${(result.maxSpan * 0.3048).toFixed(2)} m)</span></td></tr>
            <tr><th scope="row">Actual Cable Load</th>
                <td>${(actualLoad - (result.inputs.otherLoad_lbs_ft || 0)).toFixed(3)} lbs/ft</td></tr>
            ${result.inputs.otherLoad_lbs_ft ? `<tr><th scope="row">Snow, ice or other load</th>
                <td>${result.inputs.otherLoad_lbs_ft} lbs/ft</td></tr>` : ''}
            <tr><th scope="row">Rated Load (Class ${loadClass})</th>
                <td>${result.ratedLoad} lbs/ft at ${result.ratedSpan} ft span</td></tr>
            <tr><th scope="row">Load Utilization</th>
                <td>${utilPct}%</td></tr>
          </tbody>
        </table>
        <div class="result-recommendation">${result.recommendation}</div>
        <details class="method-note" data-units-skip>
          <summary>How this was calculated</summary>
          <p data-units-only="metric">Worked in US units, as the class is defined.</p>
          <p>A NEMA VE 1 class is the working load on one support span: the load
          that breaks the tray on that span, divided by 1.5. It doesn't cover a
          longer span, so the span is never more than the rated one. Above the
          rated load, the span is reduced to keep the same bending moment
          (wL²/8):</p>
          <pre>max_span = L_rated × min(1, √(w_rated / w_actual))
         = ${result.ratedSpan} × min(1, √(${result.ratedLoad} / ${actualLoad.toFixed(4)}))
         = ${result.maxSpan} ft</pre>
          <p>The rated load is cable load only, so the tray's own weight is not
          added here. Add it when you size the supports.</p>
        </details>
      </div>`;
  }

  // ---- Schedule mode ----

  function evaluateSchedule(fail = showAlertModal, { save = 'later' } = {}) {
    const trays = getTrays();
    const cables = getCables();

    if (!trays.length) {
      fail('No trays found in the Raceway Schedule. Please add trays first.');
      return;
    }

    const loadClass = loadClassSel.value;
    const common = readCommon(fail);
    if (!common) return;

    const evaluated = evaluateTrays(
      trays.map(tray => ({ ...tray, cables: cablesAssignedToTray(tray, cables) })),
      loadClass,
      { otherLoad_lbs_ft: common.other },
    );
    const rows = trays.map((tray, index) => ({ tray, ...evaluated[index] }));

    renderScheduleResults(rows, loadClass);
    const inputs = { mode: 'schedule', loadClass, otherLoad_lbs_ft: common.other, plannedSpan_ft: common.planned };
    const reasonOf = ({ result, cableCount, load }) => (result.status === 'INVALID' ? 'Its cable data is invalid.' : result.status === 'INCOMPLETE' ? 'A cable weight is missing.' : !cableCount && !load.missing.length ? 'It has no cables in the Cable Schedule.' : '');
    const saved = {
      mode: 'schedule', inputs,
      trays: rows.map(row => {
        const reason = reasonOf(row);
        return {
          tray_id: `${row.tray.tray_id ?? row.tray.id ?? '?'}`, load_lbs_ft: Number(row.loadPerFt.toFixed(3)), cableCount: row.cableCount, reason,
          maxSpan: reason ? null : row.result.maxSpan, utilizationRatio: reason ? null : row.result.utilizationRatio,
          ...(reason ? {} : { status: spanStatus(row.result, common.planned) }),
        };
      }),
    };
    scheduleResultsDiv.insertAdjacentHTML('afterbegin', answerBoxHtml(describeSupportSpan(saved)));
    saver[save](saved, inputs);
  }
  loadScheduleBtn.addEventListener('click', () => evaluateSchedule(showAlertModal, { save: 'now' }));
  recalculateOnInput({ regions: ['scheduleResults'], run: ['loadScheduleBtn'], recalculate: evaluateSchedule });

  function renderScheduleResults(rows, loadClass) {
    if (!rows.length) {
      scheduleResultsDiv.innerHTML = '<p>No trays to display.</p>';
      return;
    }

    const tableRows = rows.map(({ tray, loadPerFt: actualLoad, cableCount, load, result }) => {
      if (!cableCount && !load.missing.length) {
        return `<tr>
          <td>${esc(tray.tray_id)}</td>
          <td>${esc(tray.tray_type || '—')}</td>
          <td>${esc(String(tray.inside_width ?? '—'))}</td>
          <td>0.000</td>
          <td>—</td>
          <td>—</td>
          <td class="status-badge result-na">No cables</td>
        </tr>`;
      }
      if (result.status === 'INVALID' || result.status === 'INCOMPLETE') {
        const known = load.missing.length && actualLoad > 0 ? `over ${actualLoad.toFixed(3)}` : '—';
        return `<tr class="result-fail">
          <td>${esc(tray.tray_id)}</td>
          <td>${esc(tray.tray_type || '—')}</td>
          <td>${esc(String(tray.inside_width ?? '—'))}</td>
          <td>${known}</td>
          <td>—</td>
          <td>—</td>
          <td class="status-badge result-fail">${result.status === 'INVALID' ? 'INVALID DATA' : 'WEIGHT MISSING'}</td>
        </tr>`;
      }
      const statusClass = result.status === 'OK' ? 'result-ok' : 'result-fail';
      const utilPct = (result.utilizationRatio * 100).toFixed(1);
      return `<tr class="${statusClass}">
        <td>${esc(tray.tray_id)}</td>
        <td>${esc(tray.tray_type || '—')}</td>
        <td>${esc(String(tray.inside_width ?? '—'))}</td>
        <td>${actualLoad.toFixed(3)}</td>
        <td><strong>${result.maxSpan}</strong></td>
        <td>${utilPct}%</td>
        <td class="status-badge ${statusClass}">${result.status}</td>
      </tr>`;
    }).join('');

    scheduleResultsDiv.innerHTML = `
      <h2>Tray Schedule Results — Class ${loadClass}</h2>
      <table class="result-table schedule-result-table" aria-label="Tray schedule span results">
        <thead>
          <tr>
            <th scope="col">Tray ID</th>
            <th scope="col">Type</th>
            <th scope="col" data-base-unit="in">Width (in)</th>
            <th scope="col" data-base-unit="lb/ft">Cable Load (lbs/ft)</th>
            <th scope="col" data-base-unit="ft">Max Span (ft)</th>
            <th scope="col">Utilization</th>
            <th scope="col">Status</th>
          </tr>
        </thead>
        <tbody>${tableRows}</tbody>
      </table>
      ${scheduleWeightNotes(rows)}
      <p class="method-note">Spans are limited to the NEMA VE 1 rated span and reduced above the rated load.
      Cable weights are the entered weights, or published 600 V copper cable weights by conductor count and size.
      The tray's own weight is not part of the rated load; add it when you size the supports.</p>`;
  }

  function scheduleWeightNotes(rows) {
    const missing = rows.filter(row => row.load.missing.length)
      .map(row => `<li>${esc(row.tray.tray_id)}: ${esc(row.load.missing[0].invalid ? row.result.recommendation : missingWeightMessage(row.load))}</li>`);
    const estimated = rows.filter(row => row.load.estimated.length)
      .map(row => `<li>${esc(row.tray.tray_id)}: ${esc(row.load.estimated.map(entry => `${entry.cable} (${entry.note})`).join(', '))}</li>`);
    return `${missing.length ? `<h3>Cable weights to enter</h3><ul>${missing.join('')}</ul>` : ''}
      ${estimated.length ? `<h3>Estimated cable weights</h3><ul>${estimated.join('')}</ul>` : ''}`;
  }

  // ---- The saved result ----
  const stored = getStudies().supportSpan;
  if (stored?.inputs?.loadClass) {
    const { loadClass, cableWeight_lbs_ft: weight, otherLoad_lbs_ft: other, plannedSpan_ft: planned } = stored.inputs;
    loadClassSel.value = loadClass;
    otherLoadInput.value = other ?? 0;
    plannedInput.value = planned ?? '';
    scheduleModeRadio.checked = stored.mode === 'schedule';
    manualModeRadio.checked = stored.mode !== 'schedule';
    updateMode();
    if (stored.mode === 'schedule') {
      scheduleResultsDiv.innerHTML = `${answerBoxHtml(describeSupportSpan(stored))}<p class="field-hint">This is the saved answer. Press Evaluate Trays from Schedule for the full table.</p>`;
    } else {
      cableEntryBody.innerHTML = '';
      (Array.isArray(stored.inputs.cableRows) ? stored.inputs.cableRows : []).forEach(row => makeWeightRow(row.conductors, row.size, row.qty));
      // A total typed over the cable list wins, as it did when it was saved.
      cableWeightInput.value = weight;
      renderManualResult({ ...stored, status: stored.utilizationRatio > 1 ? 'OVERLOADED' : 'OK' }, stored.load_lbs_ft, loadClass);
    }
  }

  function esc(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
});
