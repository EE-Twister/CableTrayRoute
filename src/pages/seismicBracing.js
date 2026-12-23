import { showAlertModal } from '../components/modal.js';
import { recalculateOnInput } from '../components/resultFreshness.js';
import { calcBraceForces, calcComponentForceFactor, calcSeismicDesignCategory, maxBraceSpacing } from '../../analysis/seismicBracing.mjs';
import { getTrays, getCables, getStudies } from '../../dataStore.mjs';
import { missingWeightMessage } from '../../analysis/supportSpan.mjs';
import { projectTrayLoads, trayCountSentence } from '../../analysis/projectTrayLoads.mjs';
import { describeSeismicBracing } from '../../analysis/structuralAnswers.mjs';
import { mountSiteDataStrip } from '../components/siteDataStrip.js';
import { answerBoxHtml } from '../components/structuralAnswerBox.mjs';
import { createStructuralSaver } from '../structuralSave.mjs';
import { siteFieldsFor } from '../siteFieldMap.mjs';
import { inUnits } from '../units/unitLayer.mjs';

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();

  const sdsInput           = document.getElementById('sds');
  const sd1Input           = document.getElementById('sd1');
  const riskCatSel         = document.getElementById('riskCategory');
  const ipSel              = document.getElementById('ip');
  const trayHeightInput    = document.getElementById('trayHeight');
  const buildingHeightInput= document.getElementById('buildingHeight');
  const wpPerFtInput       = document.getElementById('wpPerFt');
  const singleModeRadio    = document.getElementById('modeSingle');
  const scheduleModeRadio  = document.getElementById('modeSchedule');
  const calcBtn            = document.getElementById('calcBtn');
  const loadScheduleBtn    = document.getElementById('loadScheduleBtn');
  const resultsDiv         = document.getElementById('results');
  const scheduleSection    = document.getElementById('scheduleSection');
  const scheduleResultsDiv = document.getElementById('scheduleResults');

  const site = mountSiteDataStrip({
    before: document.getElementById('site-strip-place'),
    fields: siteFieldsFor('seismicBracing.html'),
    extra: ['siteClass'],
  });
  const saver = createStructuralSaver('seismicBracing');

  // Mode toggle. Each mode has its own button, and the typed weight is for a single tray only.
  function updateMode() {
    const isSingle = singleModeRadio.checked;
    scheduleSection.hidden = isSingle;
    calcBtn.hidden = !isSingle;
    wpPerFtInput.closest('.field-row').hidden = !isSingle;
    resultsDiv.innerHTML = '';
    scheduleResultsDiv.innerHTML = '';
  }
  singleModeRadio.addEventListener('change', updateMode);
  scheduleModeRadio.addEventListener('change', updateMode);
  updateMode();

  // Show live SDC preview as user edits site parameters
  function updateSdcPreview() {
    const sds = parseFloat(sdsInput.value);
    const sd1 = parseFloat(sd1Input.value);
    const rc  = riskCatSel.value;
    if (!Number.isFinite(sds) || !Number.isFinite(sd1)) return;
    const sdc = calcSeismicDesignCategory(sds, sd1, rc);
    const spacing = maxBraceSpacing(sdc);
    let preview = document.getElementById('sdc-preview');
    if (!preview) {
      preview = document.createElement('p');
      preview.id = 'sdc-preview';
      preview.className = 'field-hint sdc-preview';
      preview.dataset.unitsText = 'ft';
      riskCatSel.closest('fieldset').appendChild(preview);
    }
    if (spacing.required) {
      preview.textContent =
        `SDC ${sdc}: Seismic bracing review required — NEMA VE 2 screening guidance: ` +
        `lateral ≤ ${spacing.lateral} ft, longitudinal ≤ ${spacing.longitudinal} ft.`;
      preview.dataset.sdc = sdc;
    } else {
      preview.textContent = `SDC ${sdc}: Seismic bracing not required by ASCE 7.`;
      preview.dataset.sdc = sdc;
    }
  }
  [sdsInput, sd1Input, riskCatSel].forEach(el => el.addEventListener('input', updateSdcPreview));
  updateSdcPreview();

  // ---- Single-tray mode ----

  function calculate(fail = showAlertModal, { save = 'later' } = {}) {
    const sds = parseFloat(sdsInput.value);
    const sd1 = parseFloat(sd1Input.value);
    const rc  = riskCatSel.value;
    const ip  = parseFloat(ipSel.value);
    const z   = parseFloat(trayHeightInput.value);
    const h   = parseFloat(buildingHeightInput.value);
    const wp  = parseFloat(wpPerFtInput.value);

    if (!Number.isFinite(sds) || sds < 0) {
      fail('Enter a valid S\u1D05\u209B value (≥ 0 g).');
      return;
    }
    if (!Number.isFinite(sd1) || sd1 < 0) {
      fail('Enter a valid S\u1D05\u2081 value (≥ 0 g).');
      return;
    }
    if (!Number.isFinite(z) || z < 0) {
      fail(inUnits('Tray attachment height must be ≥ 0 ft.', 'ft'));
      return;
    }
    if (!Number.isFinite(h) || h <= 0) {
      fail('Building height must be a positive number.');
      return;
    }
    if (z > h) {
      fail('Tray attachment height z cannot exceed building height h.');
      return;
    }
    if (!Number.isFinite(wp) || wp <= 0) {
      fail(inUnits('Enter a positive tray + cable weight per length (lbs/ft).', 'lb/ft'));
      return;
    }

    let result;
    try {
      result = calcBraceForces({ sds, sd1, riskCategory: rc, wp, z, h, ip });
    } catch (err) {
      fail(`Calculation error: ${err.message}`);
      return;
    }

    const inputs = { mode: 'single', sds, sd1, riskCategory: rc, ip, z, h, wp };
    const saved = { mode: 'single', inputs, ...result };
    renderSingleResult(saved, inputs);
    saver[save](saved, inputs);
  }
  calcBtn.addEventListener('click', () => calculate(showAlertModal, { save: 'now' }));
  recalculateOnInput({ regions: ['results'], run: ['calcBtn'], recalculate: calculate });

  /** The equation, its limits and which of them governs. */
  function forceWorking(params) {
    const { sds, ip, z, h } = params;
    const { fpMin, fpMax, heightFactor } = calcComponentForceFactor({ sds, z, h, ip });
    const equation = (0.4 * sds) / (2.5 / ip) * (1 + (2 * z) / h);
    const governs = equation < fpMin ? 'The minimum governs.' : equation > fpMax ? 'The maximum governs.' : 'The equation governs.';
    return `Fp = (0.4 × ap × SDS × Wp) / (Rp / Ip) × (1 + 2z/h)
   = (0.4 × 1.0 × ${sds.toFixed(3)} × Wp) / (2.5 / ${ip}) × (1 + 2×${z}/${h}), height factor ${heightFactor}
   = ${(equation * 100).toFixed(3)}% × Wp
Minimum 0.3 × SDS × Ip × Wp = ${(fpMin * 100).toFixed(3)}% × Wp
Maximum 1.6 × SDS × Ip × Wp = ${(fpMax * 100).toFixed(3)}% × Wp
${governs}`;
  }

  function renderSingleResult(r, params) {
    // Bracing is work to do, not a check that failed.
    const sdcBadgeClass = r.bracingRequired ? 'result-na' : 'result-ok';
    const bracingLabel  = r.bracingRequired ? 'Required' : 'Not Required';

    const lateralRow = r.bracingRequired
      ? `<tr><th scope="row">Lateral Brace Force</th>
             <td><strong>${r.lateralForce.toFixed(2)} lbs/ft</strong></td></tr>
         <tr><th scope="row">Longitudinal Brace Force</th>
             <td>${r.longitudinalForce.toFixed(2)} lbs/ft</td></tr>
         <tr><th scope="row">Max Lateral Brace Spacing</th>
             <td>${r.maxLateralSpacing} ft</td></tr>
         <tr><th scope="row">Max Longitudinal Brace Spacing</th>
             <td>${r.maxLongSpacing} ft</td></tr>`
      : '';

    resultsDiv.innerHTML = `
      ${answerBoxHtml(describeSeismicBracing(r))}
      <div class="result-card ${sdcBadgeClass}" role="status" aria-live="polite">
        <h2>Result — SDC ${esc(r.sdc)}</h2>
        <table class="result-table" aria-label="Seismic bracing results">
          <tbody>
            <tr><th scope="row">Seismic Design Category</th>
                <td class="status-badge ${sdcBadgeClass}">${esc(r.sdc)}</td></tr>
            <tr><th scope="row">Seismic Bracing</th>
                <td class="status-badge ${sdcBadgeClass}">${bracingLabel}</td></tr>
            <tr><th scope="row">Fp / Wp (design force factor)</th>
                <td>${r.bracingRequired ? (r.fpFactor * 100).toFixed(3) + '% g' : 'N/A'}</td></tr>
            ${lateralRow}
            <tr><th scope="row">Vertical Force</th>
                <td>±${r.verticalForce.toFixed(2)} lbs/ft</td></tr>
            <tr><th scope="row">Component Weight (W<sub>p</sub>)</th>
                <td data-base-unit="lb/ft">${params.wp.toFixed(2)} lbs/ft</td></tr>
          </tbody>
        </table>
        <div class="result-recommendation">${esc(r.recommendation)}</div>
        ${r.bracingRequired ? `
        <details class="method-note" data-units-skip>
          <summary>How this was calculated</summary>
          <p data-units-only="metric">Worked in US units.</p>
          <p>Per the implemented ASCE 7-16 §13.3.1 method, the design seismic force is:</p>
          <pre>${esc(forceWorking(params))}</pre>
          <p>Lateral force = Fp × Wp = ${r.lateralForce.toFixed(2)} lbs/ft</p>
          <p>Longitudinal force = Fp × Wp = ${r.longitudinalForce.toFixed(2)} lbs/ft (ASCE 7 §13.3.1 applies the full Fp in each horizontal direction)</p>
          <p>These are forces per foot. Multiply by the length of tray each brace restrains to get the brace load:
            at the maximum spacing, ${(r.lateralForce * r.maxLateralSpacing).toFixed(0)} lbs lateral (${r.maxLateralSpacing} ft)
            and ${(r.longitudinalForce * r.maxLongSpacing).toFixed(0)} lbs longitudinal (${r.maxLongSpacing} ft).</p>
          <p>Vertical force = ±0.2 × SDS × Wp = ±${r.verticalForce.toFixed(2)} lbs/ft</p>
        </details>` : ''}
      </div>`;
  }

  // ---- Schedule mode ----

  function evaluateSchedule(fail = showAlertModal, { save = 'later' } = {}) {
    const trays = projectTrayLoads(getTrays(), getCables());

    if (!trays.length) {
      fail('No trays found in the Raceway Schedule. Please add trays first.');
      return;
    }

    const sds = parseFloat(sdsInput.value);
    const sd1 = parseFloat(sd1Input.value);
    const rc  = riskCatSel.value;
    const ip  = parseFloat(ipSel.value);
    const z   = parseFloat(trayHeightInput.value);
    const h   = parseFloat(buildingHeightInput.value);

    if (!Number.isFinite(sds) || !Number.isFinite(sd1) || !Number.isFinite(z) || !Number.isFinite(h) || h <= 0) {
      fail('Please fill in all site parameters before evaluating the schedule.');
      return;
    }
    if (z > h) {
      fail('Tray attachment height z cannot exceed building height h.');
      return;
    }

    const rows = trays.map(({ tray, load, trayWeight_lbs_ft, cableWeight_lbs_ft }) => {
      const wp = cableWeight_lbs_ft + trayWeight_lbs_ft;
      let result;
      try {
        result = calcBraceForces({ sds, sd1, riskCategory: rc, wp, z, h, ip });
      } catch {
        result = null;
      }
      return { tray, wp, load, result };
    });

    renderScheduleResults(rows);
    const done = rows.filter(row => row.result);
    if (!done.length) return;
    const inputs = { mode: 'schedule', sds, sd1, riskCategory: rc, ip, z, h };
    const { sdc, bracingRequired, maxLateralSpacing, maxLongSpacing } = done[0].result;
    const saved = {
      mode: 'schedule', inputs, sdc, bracingRequired, maxLateralSpacing, maxLongSpacing,
      trays: done.map(({ tray, wp, load, result }) => ({
        tray_id: `${tray.tray_id ?? tray.id ?? '?'}`, weight_lbs_ft: Number(wp.toFixed(2)), cableCount: load.cableCount, weightMissing: load.missing.length > 0,
        lateralForce: result.lateralForce, longitudinalForce: result.longitudinalForce, verticalForce: result.verticalForce,
      })),
    };
    scheduleResultsDiv.insertAdjacentHTML('afterbegin', answerBoxHtml(describeSeismicBracing(saved)));
    const empty = trayCountSentence(trays);
    if (empty) scheduleResultsDiv.insertAdjacentHTML('beforeend', `<p class="alert warning">${esc(empty)}</p>`);
    saver[save](saved, inputs);
  }
  loadScheduleBtn.addEventListener('click', () => evaluateSchedule(showAlertModal, { save: 'now' }));
  recalculateOnInput({ regions: ['scheduleResults'], run: ['loadScheduleBtn'], recalculate: evaluateSchedule });

  function renderScheduleResults(rows) {
    if (!rows.length) {
      scheduleResultsDiv.innerHTML = '<p>No trays to display.</p>';
      return;
    }

    const { sdc } = rows[0].result || {};
    const tableRows = rows.map(({ tray, wp, load, result }) => {
      if (!result) {
        return `<tr>
          <td>${esc(tray.tray_id)}</td>
          <td>${esc(tray.tray_type || '—')}</td>
          <td>—</td><td>—</td><td>—</td><td>—</td>
        </tr>`;
      }
      const rowClass = result.bracingRequired ? 'result-na' : 'result-ok';
      // Forces are proportional to weight, so a missing cable weight makes them too low.
      const incomplete = load.missing.length > 0;
      const force = value => (!result.bracingRequired ? '—' : `${incomplete ? 'over ' : ''}${value.toFixed(2)}`);
      return `<tr class="${rowClass}">
        <td>${esc(tray.tray_id)}</td>
        <td>${esc(tray.tray_type || '—')}</td>
        <td>${incomplete ? 'over ' : ''}${wp.toFixed(2)}</td>
        <td>${force(result.lateralForce)}</td>
        <td>${force(result.longitudinalForce)}</td>
        <td class="status-badge ${rowClass}">${result.bracingRequired ? 'Required' : 'Not Required'}${incomplete ? ', weight missing' : ''}</td>
      </tr>`;
    }).join('');

    const missingWeights = rows.filter(row => row.load.missing.length)
      .map(row => `<li>${esc(row.tray.tray_id)}: ${esc(missingWeightMessage(row.load))}</li>`);

    scheduleResultsDiv.innerHTML = `
      <h2>Tray Schedule Results — SDC ${esc(sdc ?? '?')}</h2>
      <table class="result-table schedule-result-table" aria-label="Tray seismic bracing results">
        <thead>
          <tr>
            <th scope="col">Tray ID</th>
            <th scope="col">Type</th>
            <th scope="col" data-base-unit="lb/ft">W<sub>p</sub> (lbs/ft)</th>
            <th scope="col" data-base-unit="lbf/ft">Lateral Force (lbs/ft)</th>
            <th scope="col" data-base-unit="lbf/ft">Long. Force (lbs/ft)</th>
            <th scope="col">Bracing</th>
          </tr>
        </thead>
        <tbody>${tableRows}</tbody>
      </table>
      <p class="method-note">Forces use the ASCE 7-16 §13.3.1 equation; this is not an ASCE 7-22 design. W<sub>p</sub> includes
      an estimated ladder tray self-weight (add solid bottoms and covers yourself). Cable weights are the entered weights,
      or published 600 V copper cable weights by conductor count and size.</p>
      ${missingWeights.length ? `<h3>Cable weights to enter</h3><ul>${missingWeights.join('')}</ul>` : ''}`;
  }

  // ---- The saved result ----
  const stored = getStudies().seismicBracing;
  if (stored?.inputs?.sds !== undefined) {
    const { sds, sd1, riskCategory, ip, z, h, wp } = stored.inputs;
    sdsInput.value = sds;
    sd1Input.value = sd1;
    riskCatSel.value = riskCategory;
    ipSel.value = Number(ip).toFixed(1);
    trayHeightInput.value = z;
    buildingHeightInput.value = h;
    if (wp !== undefined) wpPerFtInput.value = wp;
    site.restored();
    scheduleModeRadio.checked = stored.mode === 'schedule';
    singleModeRadio.checked = stored.mode !== 'schedule';
    updateMode();
    updateSdcPreview();
    if (stored.mode !== 'schedule') renderSingleResult(stored, stored.inputs);
    else scheduleResultsDiv.innerHTML = `${answerBoxHtml(describeSeismicBracing(stored))}<p class="field-hint">This is the saved answer. Press Evaluate Trays from Schedule for the full table.</p>`;
  }

  function esc(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }
});
