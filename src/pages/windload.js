import { recalculateOnInput } from '../components/resultFreshness.js';
import {
  calcWindForce,
  calcVelocityPressure,
  calcKz,
  checkNemaCapacity,
  normalizeCoverCondition,
  normalizeFillLevel,
  normalizeTrayConstruction,
  NEMA_LOAD_CLASSES,
  OLD_WIND_NOTE,
  SCHEDULE_SIDE_NOTE,
  SIDE_FROM,
  SIDE_HEIGHT_NOTE,
} from '../../analysis/windLoad.mjs';
import { getTrays, getCables, getStudies } from '../../dataStore.mjs';
import { missingWeightMessage } from '../../analysis/supportSpan.mjs';
import { projectTrayLoads, trayCountSentence, traySideForWind } from '../../analysis/projectTrayLoads.mjs';
import { mountSiteDataStrip } from '../components/siteDataStrip.js';
import { createInputSketch } from '../components/inputSketch.mjs';
import { createStructuralSaver } from '../structuralSave.mjs';
import { siteFieldsFor } from '../siteFieldMap.mjs';
import { inUnits } from '../units/unitLayer.mjs';
import { missingValue, projectValue } from '../../analysis/valueRecord.mjs';
import { scheduleHeightFt } from '../../analysis/trayElevation.mjs';
import { numbersHtml, redraw, studyAnswerHtml, trayBarsHtml } from '../structural/answerHtml.mjs';
import { failBeside, firstProblem } from '../structural/pageMessages.mjs';
import { otherPageInputs } from '../structural/otherPageInputs.mjs';
import { followUnits } from '../structural/sketchFields.mjs';
import { windSketch } from '../structural/structuralSketches.mjs';
import { mountTrayPicker } from '../structural/trayPicker.mjs';

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();

  const calcBtn         = document.getElementById('calc-btn');
  const scheduleBtn     = document.getElementById('schedule-btn');
  const scheduleSection = document.getElementById('schedule-section');
  const singleModeRadio = document.getElementById('mode-single');
  const scheduleModeRadio = document.getElementById('mode-schedule');
  const resultsDiv      = document.getElementById('results');
  const scheduleResultsDiv = document.getElementById('schedule-results');

  // Populate NEMA class options
  const nemaSel = document.getElementById('nema-class');
  Object.keys(NEMA_LOAD_CLASSES).forEach(cls => {
    const opt = document.createElement('option');
    opt.value = cls;
    opt.textContent = cls;
    if (cls === '12B') opt.selected = true;
    nemaSel.appendChild(opt);
  });

  const site = mountSiteDataStrip({
    before: document.getElementById('site-strip-place'),
    fields: siteFieldsFor('windload.html'),
    extra: ['windSpeedBasis'],
  });
  const saver = createStructuralSaver('windLoad');
  let picker = null;

  // Mode toggle. Each mode has its own button.
  function updateMode() {
    const isSingle = singleModeRadio.checked;
    scheduleSection.hidden = isSingle;
    calcBtn.hidden = !isSingle;
    resultsDiv.innerHTML = '';
    if (scheduleResultsDiv) scheduleResultsDiv.innerHTML = '';
  }
  singleModeRadio.addEventListener('change', updateMode);
  scheduleModeRadio.addEventListener('change', updateMode);
  updateMode();

  /** The topographic factor. Blank is flat ground, 1.0. */
  const readKzt = () => readOptionalNumber('k-zt') ?? 1.0;

  // Live q_z preview
  function updateQzPreview() {
    const V   = parseFloat(document.getElementById('wind-speed').value);
    const z   = parseFloat(document.getElementById('tray-height').value);
    const exp = document.getElementById('exposure').value;
    const K_zt = readKzt();
    if (!Number.isFinite(V) || !Number.isFinite(z) || !(K_zt >= 1)) return;
    try {
      const q = calcVelocityPressure({ V, z_ft: z, exposure: exp, K_zt });
      const Kz = calcKz(z, exp);
      let preview = document.getElementById('qz-preview');
      if (!preview) {
        preview = document.createElement('p');
        preview.id = 'qz-preview';
        preview.className = 'field-hint';
        preview.dataset.unitsText = 'mph ft psf';
        document.getElementById('exposure').closest('fieldset').appendChild(preview);
      }
      preview.textContent =
        `K_z = ${Kz.toFixed(4)}, velocity pressure q_z = ${q.toFixed(2)} lb/ft² ` +
        `(V = ${V} mph, z = ${z} ft, Exposure ${exp}${K_zt === 1 ? '' : `, K_zt = ${K_zt}`})`;
    } catch { /* ignore preview errors */ }
  }

  ['wind-speed', 'tray-height', 'exposure', 'k-zt'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('input', updateQzPreview);
  });
  updateQzPreview();

  function readOptionalNumber(id) {
    const el = document.getElementById(id);
    const raw = el ? String(el.value || '').trim() : '';
    if (!raw) return undefined;
    return parseFloat(raw);
  }

  function getAerodynamicInputs() {
    return {
      trayConstruction: document.getElementById('tray-construction')?.value || 'ladder',
      fillLevel: document.getElementById('fill-level')?.value || 'partial',
      coverCondition: document.getElementById('cover-condition')?.value || 'none',
      forceCoefficientOverride: readOptionalNumber('force-coefficient-override'),
      projectedAreaFactor: readOptionalNumber('projected-area-factor') ?? 1.0,
    };
  }

  function scheduleAerodynamicInputs(tray, defaults) {
    const rawConstruction = tray.tray_type ?? tray.trayType ?? tray.type;
    const rawCover = tray.cover_condition ?? tray.coverCondition ?? tray.cover_type ?? tray.coverType ?? tray.cover;
    const rawFill = tray.wind_fill_level ?? tray.fill_level ?? tray.fillLevel ?? tray.current_fill;
    const trayConstruction = normalizeTrayConstruction(
      rawConstruction,
      defaults.trayConstruction,
    );
    const coverCondition = rawCover === undefined || rawCover === null || rawCover === ''
      ? defaults.coverCondition
      : normalizeCoverCondition(rawCover, defaults.coverCondition);
    const fillLevel = rawFill === undefined || rawFill === null || rawFill === ''
      ? defaults.fillLevel
      : normalizeFillLevel(rawFill, defaults.fillLevel);

    return {
      ...defaults,
      trayConstruction,
      coverCondition,
      fillLevel,
    };
  }

  function formatCf(value) {
    return Number.isFinite(value) ? value.toFixed(2).replace(/\.?0+$/, '') : '—';
  }

  const windProblems = ({ V, z_ft }) => [
    ['wind-speed', !(V > 0), 'Enter the basic wind speed for your site. The ASCE 7 Hazard Tool gives it for an address.'],
    ['tray-height', !(z_ft >= 0), inUnits('Enter the height of the tray, 0 ft or more.', 'ft')],
    ['k-zt', !(readKzt() >= 1), 'The topographic factor Kzt must be 1.0 or more. Blank is taken as 1.0.'],
    ['force-coefficient-override', readOptionalNumber('force-coefficient-override') <= 0, 'The force coefficient must be more than 0, or blank to use the one for this tray.'],
    ['projected-area-factor', readOptionalNumber('projected-area-factor') <= 0, 'The projected area factor must be more than 0. Blank is taken as 1.0.'],
  ];
  const sideProblem = side => ['side-height', !(side > 0), inUnits('Enter the height of the tray’s side. It must be more than 0 in.', 'in')];
  const spanProblem = span => ['span-length', !(span > 0), inUnits('Enter the distance between supports. It must be more than 0 ft.', 'ft')];

  // ---- Single tray mode ----
  function calculate(fail = failBeside, { save = 'later' } = {}) {
    const V           = parseFloat(document.getElementById('wind-speed').value);
    const z_ft        = parseFloat(document.getElementById('tray-height').value);
    const exposure    = document.getElementById('exposure').value;
    const K_zt        = readKzt();
    const trayWidth   = parseFloat(document.getElementById('tray-width').value);
    const sideHeight  = parseFloat(document.getElementById('side-height').value);
    const spanLength  = parseFloat(document.getElementById('span-length').value);
    const aerodynamicInputs = getAerodynamicInputs();
    const cableWeight = parseFloat(document.getElementById('cable-weight').value) || 0;
    const nemaClass   = document.getElementById('nema-class').value;

    if (firstProblem(fail, [...windProblems({ V, z_ft }), ['tray-width', !(trayWidth > 0), inUnits('Enter the tray width. It must be more than 0 in.', 'in')], sideProblem(sideHeight), spanProblem(spanLength),
      ['cable-weight', cableWeight < 0, 'The cable load must be 0 or more, or blank.']])) return;

    let result;
    try {
      result = calcWindForce({
        V,
        z_ft,
        exposure,
        K_zt,
        sideHeight_in: sideHeight,
        spanLength_ft: spanLength,
        ...aerodynamicInputs,
      });
    } catch (err) {
      fail('Wind load not calculated', err.message);
      return;
    }

    const capacity = checkNemaCapacity({
      cableWeight_lbs_ft: cableWeight,
      windForce_per_ft: result.windForce_per_ft,
      nemaClass,
      spanLength_ft: spanLength,
    });

    const inputs = { mode: 'single', V, z_ft, exposure, K_zt, trayWidth_in: trayWidth, sideHeight_in: sideHeight, spanLength_ft: spanLength, ...aerodynamicInputs, cableWeight_lbs_ft: cableWeight, nemaClass, trayId: picker?.trayId() || '' };
    const saved = { mode: 'single', inputs, ...result, capacity };
    renderSingleResult(saved);
    saver[save](saved, inputs, { dependencies: usedStudies() });
  }
  calcBtn.addEventListener('click', () => calculate(failBeside, { save: 'now' }));
  recalculateOnInput({ regions: ['results'], run: ['calc-btn'], recalculate: calculate });

  function renderSingleResult(r) {
    const cap = r.capacity;
    const params = { ...r.inputs, trayWidth: r.inputs.trayWidth_in, spanLength: r.inputs.spanLength_ft, cableWeight: r.inputs.cableWeight_lbs_ft };
    // Without a cable load there is nothing to hold against the rating, and no limit is known for the wind itself.
    const checked = params.cableWeight > 0;
    const overload = checked && (cap.overCapacity || cap.beyondRatedSpan);

    redraw(resultsDiv, `
      ${studyAnswerHtml('windLoad', r)}
      ${numbersHtml(`<table class="result-table" aria-label="Wind load results">
          <tbody>
            <tr><th scope="row">Basic Wind Speed</th><td>${esc(params.V)} mph</td></tr>
            <tr><th scope="row">Exposure Category</th><td>${esc(params.exposure)}</td></tr>
            <tr><th scope="row">Installation Height</th><td>${esc(params.z_ft)} ft</td></tr>
            <tr><th scope="row">K<sub>z</sub> (velocity pressure exp. coeff.)</th><td>${r.Kz.toFixed(4)}</td></tr>
            <tr><th scope="row">Velocity Pressure q<sub>z</sub></th><td><strong>${r.q_z_psf.toFixed(2)} lb/ft²</strong></td></tr>
            <tr><th scope="row">Gust Factor G</th><td>${r.G.toFixed(2)}</td></tr>
            <tr><th scope="row">Tray Construction</th><td>${esc(r.trayConstructionLabel)}</td></tr>
            <tr><th scope="row">Fill Condition</th><td>${esc(r.fillLevelLabel)}</td></tr>
            <tr><th scope="row">Cover Condition</th><td>${esc(r.coverConditionLabel)}</td></tr>
            <tr><th scope="row">Force Coefficient C<sub>f</sub></th><td>${formatCf(r.Cf)}</td></tr>
            <tr><th scope="row">C<sub>f</sub> Basis</th><td>${esc(r.forceCoefficientSource)}</td></tr>
            ${r.K_d ? `<tr><th scope="row">Directionality Factor K<sub>d</sub></th><td>${r.K_d.toFixed(2)}</td></tr>` : ''}
            <tr><th scope="row">Effective Wind Pressure</th><td>${r.windPressure_psf.toFixed(2)} lb/ft²${r.minimumGoverns ? ', the least that ASCE 7 allows' : ''}</td></tr>
            <tr><th scope="row">Side Height</th><td>${r.sideHeight_in ? `${esc(r.sideHeight_in)} in` : 'Not in this result'}</td></tr>
            <tr><th scope="row">Base Projected Area</th><td>${r.baseProjectedArea_ft2.toFixed(2)} ft²</td></tr>
            <tr><th scope="row">Projected Area Factor</th><td>${r.projectedAreaFactor.toFixed(2)}</td></tr>
            <tr><th scope="row">Effective Projected Area</th><td>${r.projectedArea_ft2.toFixed(2)} ft²</td></tr>
            <tr><th scope="row">Total Wind Force (per span)</th><td><strong>${r.windForce_lbs.toFixed(1)} lb</strong></td></tr>
            <tr><th scope="row">Wind Force per Length</th><td><strong>${r.windForce_per_ft.toFixed(1)} lb/ft</strong></td></tr>
            ${cap.verticalCapacity_lbs_ft != null ? `
            <tr><th scope="row">NEMA ${esc(params.nemaClass)} Capacity (at ${esc(String(params.spanLength))} ft span)</th>
                <td data-base-unit="lb/ft">${cap.verticalCapacity_lbs_ft.toFixed(1)} lb/ft</td></tr>
            <tr><th scope="row">Vertical Load (cable weight)</th>
                <td data-base-unit="lb/ft" class="status-badge ${!checked ? 'result-na' : overload ? 'result-fail' : 'result-ok'}">${checked
    ? `${cap.verticalLoad_lbs_ft.toFixed(1)} lb/ft (${((cap.verticalUtilization || 0) * 100).toFixed(1)}% utilized)`
    : 'Not entered, not checked'}</td></tr>` : ''}
          </tbody>
        </table>
        <p class="field-hint">${r.sideHeight_in ? SIDE_HEIGHT_NOTE : OLD_WIND_NOTE}</p>
        <p>${checked ? esc(cap.note) : 'Enter the cable load to check it against the NEMA load class.'}</p>`)}
        <details class="method-note" data-units-skip>
          <summary>How this was calculated</summary>
          <p>Per ASCE 7-22 Eq. 26.10-1:<span data-units-only="metric"> (worked in US units, as this equation is written)</span></p>
          <pre>q_z = 0.00256 × K_z × K_zt × K_e × V²
    = 0.00256 × ${r.Kz.toFixed(4)} × ${params.K_zt} × 1.0 × ${params.V}²
    = ${r.q_z_psf.toFixed(2)} lb/ft²</pre>
          <p>Design wind force (ASCE 7-22 §29.4):</p>
          <pre>${r.sideHeight_in ? `p = q_z × K_d × G × C_f = ${r.q_z_psf.toFixed(2)} × ${r.K_d.toFixed(2)} × ${r.G.toFixed(2)} × ${formatCf(r.Cf)} = ${r.calculatedPressure_psf.toFixed(2)} lb/ft²${r.minimumGoverns ? `
    less than the minimum of 16 lb/ft² (ASCE 7 §29.7), so p = ${r.windPressure_psf.toFixed(2)} lb/ft²` : ''}
A_f = side height × span × area factor = ${(r.sideHeight_in / 12).toFixed(3)} × ${params.spanLength} × ${r.projectedAreaFactor} = ${r.projectedArea_ft2.toFixed(2)} ft²
F = p × A_f` : `F = q_z × G × C_f × width × span
  = ${r.q_z_psf.toFixed(2)} × ${r.G.toFixed(2)} × ${formatCf(r.Cf)} × ${r.projectedArea_ft2.toFixed(2)}`}
  = ${r.windForce_lbs.toFixed(1)} lbs</pre>
          <p>Force per foot = ${r.windForce_lbs.toFixed(1)} / ${params.spanLength} = ${r.windForce_per_ft.toFixed(1)} lb/ft</p>
        </details>`);
  }

  // ---- Schedule mode ----
  if (scheduleBtn) {
    const evaluateSchedule = (fail = failBeside, { save = 'later' } = {}) => {
      const trays = projectTrayLoads(getTrays(), getCables());

      if (!trays.length) {
        fail('No trays', 'There are no trays in the Raceway Schedule. Add trays there first.');
        return;
      }

      const V        = parseFloat(document.getElementById('wind-speed').value);
      const z_ft     = parseFloat(document.getElementById('tray-height').value);
      const exposure = document.getElementById('exposure').value;
      const K_zt     = readKzt();
      const aerodynamicDefaults = getAerodynamicInputs();
      const nemaClass = document.getElementById('nema-class').value;
      const spanLength = parseFloat(document.getElementById('span-length').value);
      const defaultSide = parseFloat(document.getElementById('side-height').value);

      if (firstProblem(fail, [...windProblems({ V, z_ft }), sideProblem(defaultSide), spanProblem(spanLength)])) return;

      const useElevations = document.getElementById('use-elevations').checked;
      const defaultWidth = parseFloat(document.getElementById('tray-width').value) || 12;
      const rows = trays.map(row => {
        const { tray, load, trayWidth_in } = row;
        const trayWidth = trayWidth_in ?? defaultWidth;
        const { height: sideHeight, from: sideHeightFrom } = traySideForWind(row, defaultSide);
        const elevation = useElevations ? scheduleHeightFt(tray) : null;
        const height = elevation !== null && elevation >= 0 ? elevation : z_ft;
        const aerodynamicInputs = scheduleAerodynamicInputs(tray, aerodynamicDefaults);
        let result = null;
        try {
          result = calcWindForce({
            V,
            z_ft: height,
            exposure,
            K_zt,
            sideHeight_in: sideHeight,
            spanLength_ft: spanLength,
            ...aerodynamicInputs,
          });
        } catch { /* skip trays with invalid data */ }
        const cableWeight = load.loadPerFt;
        const capacity = result ? checkNemaCapacity({
          cableWeight_lbs_ft: cableWeight,
          windForce_per_ft: result.windForce_per_ft,
          nemaClass,
          spanLength_ft: spanLength,
        }) : null;
        return { tray, trayWidth, sideHeight, sideHeightFrom, height, heightFrom: height === elevation ? 'Raceway Schedule' : 'typed above', result, capacity, cableWeight, load, aerodynamicInputs };
      });

      renderScheduleResults(rows, { V, z_ft, exposure, spanLength, nemaClass }, trays);
      const done = rows.filter(row => row.result);
      const inputs = { mode: 'schedule', V, z_ft, exposure, K_zt, sideHeight_in: defaultSide, spanLength_ft: spanLength, ...aerodynamicDefaults, nemaClass, useElevations };
      const saved = {
        mode: 'schedule', inputs, trayCount: rows.length,
        trays: done.map(({ tray, trayWidth, sideHeight, sideHeightFrom, height, result, capacity, cableWeight, load }) => ({
          tray_id: `${tray.tray_id ?? tray.id ?? '?'}`, trayWidth_in: trayWidth, sideHeight_in: sideHeight, sideHeightFrom, z_ft: height, windForce_per_ft: result.windForce_per_ft, windForce_lbs: result.windForce_lbs, q_z_psf: result.q_z_psf, Cf: result.Cf,
          cableWeight_lbs_ft: cableWeight, cableCount: load.cableCount, weightMissing: load.missing.length > 0, capacityStatus: capacityStatus(capacity, load),
        })),
      };
      scheduleResultsDiv.insertAdjacentHTML('afterbegin', `${studyAnswerHtml('windLoad', saved)}${windBars(saved)}`);
      saver[save](saved, inputs, { dependencies: usedStudies() });
    };
    scheduleBtn.addEventListener('click', () => evaluateSchedule(failBeside, { save: 'now' }));
    recalculateOnInput({ regions: ['schedule-results'], run: ['schedule-btn'], recalculate: evaluateSchedule });
  }

  /** The wind on every tray, so that the worst runs are seen at a glance. */
  const windBars = saved => trayBarsHtml('Wind on every tray', saved.trays.map(row => ({
    label: row.tray_id, value: row.windForce_per_ft, status: 'info', noBadge: true, valueLabel: `${row.windForce_per_ft.toFixed(1)} lb/ft`,
    note: `${(row.windForce_per_ft * saved.inputs.spanLength_ft).toFixed(0)} lb on each support`,
  })), { ariaLabel: 'Wind load of each tray, highest first' });

  function renderScheduleResults(rows, params, loads) {
    const tableRows = rows.map(({ tray, trayWidth, sideHeight, sideHeightFrom, height, heightFrom, result, capacity, cableWeight, load }) => {
      if (!result) {
        return `<tr>
          <td>${esc(tray.tray_id)}</td>
          <td>${esc(String(trayWidth))}</td>
          <td colspan="11">—</td>
        </tr>`;
      }
      const status = capacityStatus(capacity, load);
      const rowClass = status === 'OK' ? 'result-ok' : ['—', 'No cables'].includes(status) ? 'result-na' : 'result-fail';
      return `<tr class="${rowClass}">
        <td>${esc(tray.tray_id)}</td>
        <td>${esc(String(trayWidth))}</td>
        <td title="${esc(sideHeightFrom)}">${esc(String(sideHeight))}</td>
        <td title="${esc(heightFrom)}">${height}</td>
        <td>${esc(result.trayConstructionLabel)}</td>
        <td>${esc(result.coverConditionLabel)}</td>
        <td>${esc(result.fillLevelLabel)}</td>
        <td>${formatCf(result.Cf)}</td>
        <td>${result.q_z_psf.toFixed(2)}</td>
        <td>${result.windForce_per_ft.toFixed(1)}</td>
        <td>${load.missing.length ? 'over ' : ''}${cableWeight.toFixed(1)}</td>
        <td>${capacity ? capacity.verticalCapacity_lbs_ft.toFixed(1) : '—'}</td>
        <td class="status-badge ${rowClass}" title="${esc(result.forceCoefficientSource)}">${status}</td>
      </tr>`;
    }).join('');

    const sideFrom = from => rows.filter(row => row.sideHeightFrom === from).map(row => row.tray.tray_id);
    const [noDepth, rising] = [sideFrom(SIDE_FROM.typed), sideFrom(SIDE_FROM.rising)];
    const missingWeights = rows.filter(row => row.load.missing.length)
      .map(row => `<li>${esc(row.tray.tray_id)}: ${esc(missingWeightMessage(row.load))}</li>`);

    scheduleResultsDiv.innerHTML = `
      <h2>Tray Wind Load Results — V=${esc(String(params.V))} mph, Exp. ${esc(params.exposure)}</h2>
      <table class="result-table schedule-result-table" aria-label="Tray wind load results">
        <thead>
          <tr>
            <th scope="col">Tray ID</th>
            <th scope="col" data-base-unit="in">Width (in)</th>
            <th scope="col" data-base-unit="in">Side height (in)</th>
            <th scope="col" data-base-unit="ft">Height (ft)</th>
            <th scope="col">Construction</th>
            <th scope="col">Cover</th>
            <th scope="col">Fill</th>
            <th scope="col">C<sub>f</sub></th>
            <th scope="col" data-base-unit="psf">q<sub>z</sub> (lb/ft²)</th>
            <th scope="col" data-base-unit="lbf/ft">Wind Force (lb/ft)</th>
            <th scope="col" data-base-unit="lb/ft">Cable Load (lb/ft)</th>
            <th scope="col" data-base-unit="lb/ft">NEMA ${esc(params.nemaClass)} Cap. (lb/ft)</th>
            <th scope="col">Status</th>
          </tr>
        </thead>
        <tbody>${tableRows}</tbody>
      </table>
      <p class="method-note">Wind force per ASCE 7-22 §29.4 and §29.7, span = ${esc(String(params.spanLength))} ft. ${SCHEDULE_SIDE_NOTE}
      Construction is inferred from Raceway Schedule tray type; cover is read from Raceway Schedule when present and otherwise uses the page default.
      Vertical cable load is the entered cable weights, or published 600 V copper cable weights by conductor count and size, for the cables assigned to each tray; verify with cable data sheets.</p>
      ${noDepth.length ? `<p class="alert warning">The Raceway Schedule has no depth for ${esc(noDepth.join(', '))}. The side height typed above was used there.</p>` : ''}
      ${rising.length ? `<p class="method-note">On trays that rise the wind meets the width: ${esc(rising.join(', '))}.</p>` : ''}
      ${trayCountSentence(loads) ? `<p class="alert warning">${esc(trayCountSentence(loads))}</p>` : ''}
      ${missingWeights.length ? `<h3>Cable weights to enter</h3><ul>${missingWeights.join('')}</ul>` : ''}`;
  }

  // A cable without a weight, or a span the class isn't rated for, is not an OK.
  function capacityStatus(capacity, load) {
    if (!capacity) return '—';
    if (!load.cableCount && !load.missing.length) return 'No cables';
    if (capacity.overCapacity) return 'Over';
    if (load.missing.length) return 'Weight missing';
    if (capacity.beyondRatedSpan) return 'Beyond rated span';
    return 'OK';
  }

  // ---- The saved result ----
  const RESTORED = {
    V: 'wind-speed', z_ft: 'tray-height', exposure: 'exposure', K_zt: 'k-zt', trayWidth_in: 'tray-width', sideHeight_in: 'side-height', spanLength_ft: 'span-length',
    trayConstruction: 'tray-construction', fillLevel: 'fill-level', coverCondition: 'cover-condition',
    forceCoefficientOverride: 'force-coefficient-override', projectedAreaFactor: 'projected-area-factor',
    cableWeight_lbs_ft: 'cable-weight', nemaClass: 'nema-class',
  };
  const stored = getStudies().windLoad;
  if (stored?.inputs?.V !== undefined) {
    Object.entries(RESTORED).forEach(([key, id]) => {
      const value = stored.inputs[key];
      if (value !== undefined && value !== null) document.getElementById(id).value = value;
    });
    site.restored();
    scheduleModeRadio.checked = stored.mode === 'schedule';
    singleModeRadio.checked = stored.mode !== 'schedule';
    updateMode();
    updateQzPreview();
    document.getElementById('use-elevations').checked = stored.inputs.useElevations === true;
    if (stored.mode !== 'schedule') renderSingleResult(stored);
    else scheduleResultsDiv.innerHTML = `${studyAnswerHtml('windLoad', stored)}${windBars(stored)}<p class="field-hint">This is the saved answer. Press Evaluate Trays from Schedule for the full table.</p>`;
  }

  // ---- What the project knows, and the drawing ----
  const other = otherPageInputs('windLoad');
  const sketch = followUnits(createInputSketch({ host: document.getElementById('wind-sketch'), ...windSketch }));
  picker = mountTrayPicker({
    host: document.getElementById('tray-pick'),
    saved: stored?.inputs,
    onFill: () => { updateQzPreview(); sketch.refresh(); if (resultsDiv.childElementCount) calculate(() => {}); },
    fieldsFor: tray => ({
      'tray-width': tray.widthIn,
      'side-height': tray.sideHeightIn,
      'cable-weight': tray.cableLoadLbPerFt,
      'tray-height': tray.found ? tray.heightFt : other.height_ft || missingValue('ft', 'Pick a tray, or type the height.', 'Raceway Schedule'),
      'span-length': other.spanLength_ft || missingValue('ft', 'No span is saved on Support Span or Load Combinations.', 'Support Span'),
      ...(tray.found ? trayMake(tray.row) : {}),
    }),
  });
  updateQzPreview();
  sketch.refresh();

  /** Construction and cover of a scheduled tray, where the schedule says. */
  function trayMake(row) {
    const type = row.tray_type ?? row.trayType ?? row.type;
    const cover = row.cover_condition ?? row.coverCondition ?? row.cover_type ?? row.coverType ?? row.cover;
    return {
      'tray-construction': projectValue(type ? normalizeTrayConstruction(type) : '', '', 'Raceway Schedule', type ? '' : 'No tray type is entered.'),
      'cover-condition': projectValue(cover ? normalizeCoverCondition(cover) : '', '', 'Raceway Schedule', cover ? '' : 'No cover is entered.'),
    };
  }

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
