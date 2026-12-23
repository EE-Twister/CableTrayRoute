import { recalculateOnInput } from '../components/resultFreshness.js';
import { ANCHOR_NOTE, ANCHOR_OVERSTRENGTH, ASCE_7_22, BRACED_NOTE, calcBraceForces, calcComponentForceFactor, calcSeismicDesignCategory, editionOf, maxBraceSpacing, sdcName, sdcNote } from '../../analysis/seismicBracing.mjs';
import { getTrays, getCables, getStudies } from '../../dataStore.mjs';
import { missingWeightMessage } from '../../analysis/supportSpan.mjs';
import { projectTrayLoads, trayCountSentence } from '../../analysis/projectTrayLoads.mjs';
import { mountSiteDataStrip } from '../components/siteDataStrip.js';
import { createInputSketch } from '../components/inputSketch.mjs';
import { missingValue } from '../../analysis/valueRecord.mjs';
import { scheduleHeightFt } from '../../analysis/trayElevation.mjs';
import { numbersHtml, redraw, studyAnswerHtml, trayBarsHtml } from '../structural/answerHtml.mjs';
import { failBeside, firstProblem } from '../structural/pageMessages.mjs';
import { otherPageInputs } from '../structural/otherPageInputs.mjs';
import { followUnits } from '../structural/sketchFields.mjs';
import { seismicSketch } from '../structural/structuralSketches.mjs';
import { mountTrayPicker } from '../structural/trayPicker.mjs';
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
  const editionSel         = document.getElementById('edition');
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
  const useElevations = document.getElementById('use-elevations');
  let picker = null;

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
    if (!Number.isFinite(sds) || !Number.isFinite(sd1)) { document.getElementById('sdc-preview')?.remove(); return; }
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
        `Seismic Design Category ${sdcName(sdc)}: bracing required, lateral every ${spacing.lateral} ft at most and longitudinal every ` +
        `${spacing.longitudinal} ft at most (NEMA VE 2 guidance). ${sdcNote(sdc)}`.trim();
      preview.dataset.sdc = sdc;
    } else {
      preview.textContent = `Seismic Design Category ${sdcName(sdc)}: ASCE 7 requires no seismic bracing.`;
      preview.dataset.sdc = sdc;
    }
  }
  [sdsInput, sd1Input, riskCatSel].forEach(el => el.addEventListener('input', updateSdcPreview));
  updateSdcPreview();

  const siteProblems = ({ sds, sd1, z, h }) => [
    ['sds', !(sds >= 0), 'Enter SDS for your site, 0 g or more. A hazard tool gives it for an address and a site class.'],
    ['sd1', !(sd1 >= 0), 'Enter SD1 for your site, 0 g or more. The same hazard tool gives it.'],
    ['trayHeight', !(z >= 0), inUnits('Enter the height of the tray, 0 ft or more.', 'ft')],
    ['buildingHeight', !(h > 0), inUnits('Enter the height of the roof. It must be more than 0 ft.', 'ft')],
    ['trayHeight', z > h, 'The tray can’t be higher than the roof.'],
  ];

  // ---- Single-tray mode ----

  function calculate(fail = failBeside, { save = 'later' } = {}) {
    const sds = parseFloat(sdsInput.value);
    const sd1 = parseFloat(sd1Input.value);
    const rc  = riskCatSel.value;
    const ip  = parseFloat(ipSel.value);
    const z   = parseFloat(trayHeightInput.value);
    const h   = parseFloat(buildingHeightInput.value);
    const wp  = parseFloat(wpPerFtInput.value);

    if (firstProblem(fail, [
      ...siteProblems({ sds, sd1, z, h }),
      ['wpPerFt', !(wp > 0), inUnits('Enter the weight of tray and cables. It must be more than 0 lb/ft.', 'lb/ft')],
    ])) return;

    let result;
    try {
      result = calcBraceForces({ sds, sd1, riskCategory: rc, wp, z, h, ip, edition: editionSel.value });
    } catch (err) {
      fail('Brace forces not calculated', err.message);
      return;
    }

    const inputs = { mode: 'single', edition: editionSel.value, sds, sd1, riskCategory: rc, ip, z, h, wp, trayId: picker?.trayId() || '' };
    const saved = { mode: 'single', inputs, ...result };
    renderSingleResult(saved, inputs);
    saver[save](saved, inputs, { dependencies: usedStudies() });
  }
  calcBtn.addEventListener('click', () => calculate(failBeside, { save: 'now' }));
  recalculateOnInput({ regions: ['results'], run: ['calcBtn'], recalculate: calculate });

  /** The equation, its limits and which of them governs. A result saved without its factors had 1.0 and 2.5. */
  function forceWorking(params, result) {
    const { sds, ip, z, h } = params;
    const { ap = 1, rp = 2.5, car, rpo } = result;
    const newer = editionOf(result) === ASCE_7_22;
    const { fpMin, fpMax, heightFactor, rmu, equation } = calcComponentForceFactor({ sds, z, h, ip, ap, rp, car, rpo, edition: result.edition });
    const governs = equation < fpMin ? 'The minimum governs.' : equation > fpMax ? 'The maximum governs.' : 'The equation governs.';
    const steps = newer ? `Fp = 0.4 × SDS × Ip × Wp × (Hf / Rμ) × (CAR / Rpo)
   = 0.4 × ${sds.toFixed(3)} × ${ip} × Wp × (${heightFactor} / ${rmu}) × (${car} / ${rpo}), with Hf = 1 + 2.5 × ${z}/${h}` : `Fp = (0.4 × ap × SDS × Wp) / (Rp / Ip) × (1 + 2z/h)
   = (0.4 × ${ap} × ${sds.toFixed(3)} × Wp) / (${rp} / ${ip}) × (1 + 2×${z}/${h}), height factor ${heightFactor}`;
    return `${steps}
   = ${(equation * 100).toFixed(3)}% × Wp
Minimum 0.3 × SDS × Ip × Wp = ${(fpMin * 100).toFixed(3)}% × Wp
Maximum 1.6 × SDS × Ip × Wp = ${(fpMax * 100).toFixed(3)}% × Wp
${governs}`;
  }

  function renderSingleResult(r, params) {
    const bracingLabel  = r.bracingRequired ? 'Required' : 'Not required';

    const lateralRow = r.bracingRequired
      ? `<tr><th scope="row">Lateral Brace Force</th>
             <td><strong>${r.lateralForce.toFixed(2)} lbs/ft</strong></td></tr>
         <tr><th scope="row">Longitudinal Brace Force</th>
             <td>${r.longitudinalForce.toFixed(2)} lbs/ft</td></tr>
         ${Number.isFinite(r.anchorForce) ? `<tr><th scope="row">Force for an Anchor in Concrete or Masonry (${ANCHOR_OVERSTRENGTH} times)</th>
             <td><strong>${r.anchorForce.toFixed(2)} lbs/ft</strong>, lateral or longitudinal</td></tr>` : ''}
         <tr><th scope="row">Max Lateral Brace Spacing</th>
             <td>${r.maxLateralSpacing} ft</td></tr>
         <tr><th scope="row">Max Longitudinal Brace Spacing</th>
             <td>${r.maxLongSpacing} ft</td></tr>`
      : '';

    redraw(resultsDiv, `
      ${studyAnswerHtml('seismicBracing', r)}
      ${numbersHtml(`<table class="result-table" aria-label="Seismic bracing results">
          <tbody>
            <tr><th scope="row">Seismic Design Category</th>
                <td>${esc(sdcName(r.sdc))}</td></tr>
            <tr><th scope="row">Seismic Bracing</th>
                <td>${bracingLabel}</td></tr>
            <tr><th scope="row">Fp / Wp (design force factor)</th>
                <td>${r.bracingRequired ? `${(r.fpFactor * 100).toFixed(1)}% of the weight` : 'N/A'}</td></tr>
            ${lateralRow}
            <tr><th scope="row">Vertical Force</th>
                <td>±${r.verticalForce.toFixed(2)} lbs/ft</td></tr>
            <tr><th scope="row">Component Weight (W<sub>p</sub>)</th>
                <td data-base-unit="lb/ft">${params.wp.toFixed(2)} lbs/ft</td></tr>
          </tbody>
        </table>`)}
        ${r.bracingRequired ? `
        <details class="method-note" data-units-skip>
          <summary>How this was calculated</summary>
          <p data-units-only="metric">Worked in US units.</p>
          <p>By ${esc(editionOf(r))} §13.3.1, the design seismic force is:</p>
          <pre>${esc(forceWorking(params, r))}</pre>
          ${editionOf(r) === ASCE_7_22 ? `<p>The period and the structural system of the building are taken as not known, which gives the most force. ${BRACED_NOTE}</p>` : ''}
          <p>Lateral force = Fp × Wp = ${r.lateralForce.toFixed(2)} lbs/ft</p>
          <p>Longitudinal force = Fp × Wp = ${r.longitudinalForce.toFixed(2)} lbs/ft (ASCE 7 §13.3.1 applies the full Fp in each horizontal direction)</p>
          <p>These are forces per foot. Multiply by the length of tray each brace restrains to get the brace load:
            at the maximum spacing, ${(r.lateralForce * r.maxLateralSpacing).toFixed(0)} lbs lateral (${r.maxLateralSpacing} ft)
            and ${(r.longitudinalForce * r.maxLongSpacing).toFixed(0)} lbs longitudinal (${r.maxLongSpacing} ft).</p>
          ${Number.isFinite(r.anchorForce) ? `<p>An anchor in concrete or masonry takes the force times the overstrength factor Ω<sub>0</sub> = ${ANCHOR_OVERSTRENGTH} (ASCE 7 §13.4.2):
            ${(r.anchorForce * r.maxLateralSpacing).toFixed(0)} lbs lateral and ${(r.anchorForce * r.maxLongSpacing).toFixed(0)} lbs longitudinal at the maximum spacing. ${ANCHOR_NOTE}
            The brace itself doesn't need the factor.</p>` : ''}
          <p>Vertical force = ±0.2 × SDS × Wp = ±${r.verticalForce.toFixed(2)} lbs/ft</p>
        </details>` : ''}`);
  }

  // ---- Schedule mode ----

  function evaluateSchedule(fail = failBeside, { save = 'later' } = {}) {
    const trays = projectTrayLoads(getTrays(), getCables());

    if (!trays.length) {
      fail('No trays', 'There are no trays in the Raceway Schedule. Add trays there first.');
      return;
    }

    const sds = parseFloat(sdsInput.value);
    const sd1 = parseFloat(sd1Input.value);
    const rc  = riskCatSel.value;
    const ip  = parseFloat(ipSel.value);
    const z   = parseFloat(trayHeightInput.value);
    const h   = parseFloat(buildingHeightInput.value);

    if (firstProblem(fail, siteProblems({ sds, sd1, z, h }))) return;

    const rows = trays.map(({ tray, load, trayWeight_lbs_ft, cableWeight_lbs_ft }) => {
      const wp = cableWeight_lbs_ft + trayWeight_lbs_ft;
      const elevation = useElevations.checked ? scheduleHeightFt(tray) : null;
      const height = elevation !== null && elevation >= 0 ? elevation : z;
      let result;
      try {
        // A tray above the roof height that was typed is braced as one on the roof, where the force is highest.
        result = calcBraceForces({ sds, sd1, riskCategory: rc, wp, z: Math.min(height, h), h, ip, edition: editionSel.value });
      } catch {
        result = null;
      }
      return { tray, wp, load, height, aboveRoof: height > h, result };
    });

    renderScheduleResults(rows);
    const done = rows.filter(row => row.result);
    if (!done.length) return;
    const inputs = { mode: 'schedule', edition: editionSel.value, sds, sd1, riskCategory: rc, ip, z, h, useElevations: useElevations.checked };
    const { sdc, edition, ap, rp, car, rpo, bracingRequired, maxLateralSpacing, maxLongSpacing } = done[0].result;
    const saved = {
      mode: 'schedule', inputs, sdc, edition, ap, rp, car, rpo, bracingRequired, maxLateralSpacing, maxLongSpacing,
      trays: done.map(({ tray, wp, load, height, result }) => ({
        tray_id: `${tray.tray_id ?? tray.id ?? '?'}`, weight_lbs_ft: Number(wp.toFixed(2)), z_ft: height, cableCount: load.cableCount, weightMissing: load.missing.length > 0,
        lateralForce: result.lateralForce, longitudinalForce: result.longitudinalForce, anchorForce: result.anchorForce, verticalForce: result.verticalForce,
      })),
    };
    scheduleResultsDiv.insertAdjacentHTML('afterbegin', `${studyAnswerHtml('seismicBracing', saved)}${braceBars(saved)}`);
    const empty = trayCountSentence(trays);
    if (empty) scheduleResultsDiv.insertAdjacentHTML('beforeend', `<p class="alert warning">${esc(empty)}</p>`);
    saver[save](saved, inputs, { dependencies: usedStudies() });
  }
  loadScheduleBtn.addEventListener('click', () => evaluateSchedule(failBeside, { save: 'now' }));
  recalculateOnInput({ regions: ['scheduleResults'], run: ['loadScheduleBtn'], recalculate: evaluateSchedule });

  /** What each lateral brace must hold on every tray. */
  const braceBars = saved => (!saved.bracingRequired ? '' : trayBarsHtml('Load on each lateral brace', saved.trays.map(row => {
    const pounds = row.lateralForce * saved.maxLateralSpacing;
    return { label: row.tray_id, value: pounds, status: row.weightMissing ? 'na' : 'info', noBadge: !row.weightMissing, badgeLabel: 'Weight missing', valueLabel: `${row.weightMissing ? 'over ' : ''}${pounds.toFixed(0)} lb` };
  }), { ariaLabel: 'Load on each lateral brace, highest first' }));

  function renderScheduleResults(rows) {
    if (!rows.length) {
      scheduleResultsDiv.innerHTML = '<p>No trays to display.</p>';
      return;
    }

    const { sdc } = rows[0].result || {};
    const tableRows = rows.map(({ tray, wp, load, height, aboveRoof, result }) => {
      if (!result) {
        return `<tr>
          <td>${esc(tray.tray_id)}</td>
          <td>${esc(tray.tray_type || '—')}</td>
          <td>—</td><td>—</td><td>—</td><td>—</td><td>—</td><td>—</td>
        </tr>`;
      }
      const rowClass = result.bracingRequired ? 'result-na' : 'result-ok';
      // Forces are proportional to weight, so a missing cable weight makes them too low.
      const incomplete = load.missing.length > 0;
      const force = value => (!result.bracingRequired ? '—' : `${incomplete ? 'over ' : ''}${value.toFixed(2)}`);
      return `<tr class="${rowClass}">
        <td>${esc(tray.tray_id)}</td>
        <td>${esc(tray.tray_type || '—')}</td>
        <td>${height}${aboveRoof ? ' (above the roof typed here)' : ''}</td>
        <td>${incomplete ? 'over ' : ''}${wp.toFixed(2)}</td>
        <td>${force(result.lateralForce)}</td>
        <td>${force(result.longitudinalForce)}</td>
        <td>${force(result.anchorForce)}</td>
        <td class="status-badge ${rowClass}">${result.bracingRequired ? 'Required' : 'Not Required'}${incomplete ? ', weight missing' : ''}</td>
      </tr>`;
    }).join('');

    const missingWeights = rows.filter(row => row.load.missing.length)
      .map(row => `<li>${esc(row.tray.tray_id)}: ${esc(missingWeightMessage(row.load))}</li>`);

    scheduleResultsDiv.innerHTML = `
      <h2>Every tray, Seismic Design Category ${esc(sdcName(sdc))}</h2>
      <table class="result-table schedule-result-table" aria-label="Tray seismic bracing results">
        <thead>
          <tr>
            <th scope="col">Tray ID</th>
            <th scope="col">Type</th>
            <th scope="col" data-base-unit="ft">Height (ft)</th>
            <th scope="col" data-base-unit="lb/ft">W<sub>p</sub> (lbs/ft)</th>
            <th scope="col" data-base-unit="lbf/ft">Lateral Force (lbs/ft)</th>
            <th scope="col" data-base-unit="lbf/ft">Long. Force (lbs/ft)</th>
            <th scope="col" data-base-unit="lbf/ft">Anchor in Concrete or Masonry (lbs/ft)</th>
            <th scope="col">Bracing</th>
          </tr>
        </thead>
        <tbody>${tableRows}</tbody>
      </table>
      <p class="method-note">Forces use the ${esc(editionSel.value)} §13.3.1 equation. An anchor in concrete or masonry takes ${ANCHOR_OVERSTRENGTH} times the force of its brace. W<sub>p</sub> includes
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
    editionSel.value = editionOf(stored);
    ipSel.value = Number(ip).toFixed(1);
    trayHeightInput.value = z;
    buildingHeightInput.value = h;
    if (wp !== undefined) wpPerFtInput.value = wp;
    site.restored();
    scheduleModeRadio.checked = stored.mode === 'schedule';
    singleModeRadio.checked = stored.mode !== 'schedule';
    updateMode();
    updateSdcPreview();
    useElevations.checked = stored.inputs.useElevations === true;
    if (stored.mode !== 'schedule') renderSingleResult(stored, stored.inputs);
    else scheduleResultsDiv.innerHTML = `${studyAnswerHtml('seismicBracing', stored)}${braceBars(stored)}<p class="field-hint">This is the saved answer. Press Evaluate Trays from Schedule for the full table.</p>`;
  }

  // ---- What the project knows, and the drawing ----
  const other = otherPageInputs('seismicBracing');
  const sketch = followUnits(createInputSketch({ host: document.getElementById('seismic-sketch'), ...seismicSketch }));
  picker = mountTrayPicker({
    host: document.getElementById('tray-pick'),
    saved: stored?.inputs,
    onFill: () => { sketch.refresh(); if (resultsDiv.childElementCount) calculate(() => {}); },
    fieldsFor: tray => ({
      wpPerFt: tray.weightLbPerFt,
      trayHeight: tray.found ? tray.heightFt : other.height_ft || missingValue('ft', 'Pick a tray, or type the height.', 'Raceway Schedule'),
      buildingHeight: other.buildingHeight_ft || missingValue('ft', 'The project has no roof height yet.', 'Load Combinations'),
    }),
  });
  sketch.refresh();

  /** Studies whose values still stand in the fields, so that a new run of one marks this result out of date. */
  function usedStudies() {
    return [...new Set(Object.values(picker.link.records()).filter(record => record.state === 'study').map(record => record.studyKey).filter(Boolean))];
  }

  function esc(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }
});
