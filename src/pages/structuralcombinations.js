/**
 * Load Combinations (structuralcombinations.html): every ASCE 7-22 combination for one tray or for every tray of the
 * project. It replaced Structural Load Combinations, Seismic + Wind and LRFD Load Combinations.
 */
import { showAlertModal } from '../components/modal.js';
import { recalculateOnInput } from '../components/resultFreshness.js';
import { mountSiteDataStrip, showSiteTag } from '../components/siteDataStrip.js';
import { answerBoxHtml } from '../components/structuralAnswerBox.mjs';
import { combinationChartSvg } from '../components/combinationChart.mjs';
import { calcStructuralCombinations, evaluateTrayCombinations } from '../../analysis/structuralLoadCombinations.mjs';
import { calcSeismicDesignCategory, maxBraceSpacing } from '../../analysis/seismicBracing.mjs';
import { calcVelocityPressure } from '../../analysis/windLoad.mjs';
import { missingWeightMessage } from '../../analysis/supportSpan.mjs';
import { projectTrayLoads, snowOnTray, trayCountSentence } from '../../analysis/projectTrayLoads.mjs';
import { structuralInputsFromProject } from '../../analysis/structuralProjectInputs.mjs';
import { describeStructuralCombinations } from '../../analysis/structuralAnswers.mjs';
import { strengthGroundSnow } from '../../analysis/siteData.mjs';
import { getCables, getSiteData, getStudies, getStudyAssessments, getTrays, hasNamedProjectContext } from '../../dataStore.mjs';
import { createStructuralSaver } from '../structuralSave.mjs';
import { siteFieldsFor } from '../siteFieldMap.mjs';
import { escapeHtml as esc } from '../htmlUtils.mjs';

/** The engine's parameters and the fields that hold them. Site values are filled by the strip. */
const FIELDS = {
  trayWeight_lbs_ft: 'tray-weight', cableWeight_lbs_ft: 'cable-weight', snow_lbs_ft: 'snow-load',
  windSpeed_mph: 'wind-speed', windExposure: 'wind-exposure', windK_zt: 'wind-kzt', fillLevel: 'fill-level',
  trayConstruction: 'tray-construction', coverCondition: 'cover-condition', windHeight_ft: 'wind-height',
  forceCoefficientOverride: 'force-coefficient-override', projectedAreaFactor: 'projected-area-factor',
  sds: 'sds', sd1: 'sd1', riskCategory: 'risk-category', ip: 'ip', seismicWeight_lbs_ft: 'seismic-weight', ap: 'ap-factor', rp: 'rp-factor',
  height_ft: 'height', buildingHeight_ft: 'building-height', trayWidth_in: 'tray-width', spanLength_ft: 'span-length',
  verticalCapacity_lbs_ft: 'vert-capacity', lateralCapacity_lbs_ft: 'lat-capacity',
};
const CHOICES = new Set(['windExposure', 'fillLevel', 'trayConstruction', 'coverCondition', 'riskCategory']);
const OPTIONAL = new Set(['windHeight_ft', 'forceCoefficientOverride', 'seismicWeight_lbs_ft', 'verticalCapacity_lbs_ft', 'lateralCapacity_lbs_ft']);
const FIELD_NAMES = {
  height_ft: 'Tray height', windHeight_ft: 'Height for the wind', buildingHeight_ft: 'Roof height', spanLength_ft: 'Span', trayWidth_in: 'Tray width',
  fillLevel: 'Fill level', trayConstruction: 'Construction', coverCondition: 'Cover', forceCoefficientOverride: 'Cf override',
  projectedAreaFactor: 'Area factor', trayWeight_lbs_ft: 'Tray weight', cableWeight_lbs_ft: 'Cable load',
};

/** What is wrong with the inputs, in words, or ''. @param {Record<string, any>} p @param {boolean} everyTray */
export function structuralInputProblem(p, everyTray = false) {
  const number = Number.isFinite;
  if (!everyTray && (!number(p.trayWeight_lbs_ft) || p.trayWeight_lbs_ft < 0)) return 'Enter the tray self-weight, 0 lbs/ft or more.';
  if (!everyTray && (!number(p.cableWeight_lbs_ft) || p.cableWeight_lbs_ft < 0)) return 'Enter the cable load, 0 lbs/ft or more.';
  if (!everyTray && p.trayWeight_lbs_ft + p.cableWeight_lbs_ft <= 0) return 'Enter a tray weight or a cable load. Together they must be more than 0 lbs/ft.';
  if (!number(p.snow_lbs_ft) || p.snow_lbs_ft < 0) return 'Enter the snow load on the tray, or 0 for none.';
  if (!number(p.windSpeed_mph) || p.windSpeed_mph < 0) return 'Enter a basic wind speed (mph), or 0 for an indoor or sheltered tray.';
  if (!number(p.windK_zt) || p.windK_zt < 1) return 'The topographic factor Kzt must be 1.0 or more.';
  if (!number(p.sds) || p.sds < 0) return 'Enter SDS, 0 g or more.';
  if (!number(p.sd1) || p.sd1 < 0) return 'Enter SD1, 0 g or more.';
  if (!number(p.height_ft) || p.height_ft < 0) return 'Enter the tray height, 0 ft or more.';
  if (!number(p.buildingHeight_ft) || p.buildingHeight_ft <= 0) return 'Enter the roof height. It must be more than 0 ft.';
  if (p.height_ft > p.buildingHeight_ft) return 'The tray height z cannot be above the roof height h.';
  if (!number(p.trayWidth_in) || p.trayWidth_in <= 0) return 'Enter the tray inside width. It must be more than 0 inches.';
  if (!number(p.spanLength_ft) || p.spanLength_ft <= 0) return 'Enter the support span. It must be more than 0 ft.';
  if (p.seismicWeight_lbs_ft !== undefined && !(p.seismicWeight_lbs_ft > 0)) return 'The weight the earthquake moves must be more than 0 lbs/ft, or blank.';
  if (p.windHeight_ft !== undefined && !(p.windHeight_ft >= 0)) return 'The height for the wind must be 0 ft or more, or blank.';
  if (!(p.ap > 0) || !(p.rp > 0)) return 'The factors ap and Rp must be more than 0.';
  if (!(p.projectedAreaFactor > 0)) return 'The projected area factor must be more than 0.';
  return '';
}

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();

  const byId = id => document.getElementById(id);
  const calcBtn = byId('calc-btn');
  const scheduleBtn = byId('schedule-btn');
  const resultsDiv = byId('results');
  const scheduleDiv = byId('schedule-results');
  const scheduleMode = byId('mode-schedule');
  const pullPanel = byId('project-pull');
  const saver = createStructuralSaver('structuralCombinations');
  const everyTray = () => scheduleMode.checked;

  const site = mountSiteDataStrip({
    before: byId('site-strip-place'),
    fields: siteFieldsFor('structuralcombinations.html'),
    extra: ['windSpeedBasis', 'groundSnowBasis'],
  });

  // ---------------------------------------------------------------- inputs

  function readInputs() {
    const inputs = Object.fromEntries(Object.entries(FIELDS).map(([key, id]) => {
      const raw = byId(id).value;
      if (CHOICES.has(key)) return [key, raw];
      if (raw === '' && OPTIONAL.has(key)) return [key, undefined];
      return [key, parseFloat(raw)];
    }));
    return { ...inputs, designMethod: byId('method-asd').checked ? 'ASD' : 'LRFD' };
  }

  function writeInputs(inputs) {
    Object.entries(FIELDS).forEach(([key, id]) => {
      if (inputs[key] !== undefined && inputs[key] !== null) byId(id).value = CHOICES.has(key) ? inputs[key] : key === 'ip' ? Number(inputs[key]).toFixed(1) : `${inputs[key]}`;
      else if (OPTIONAL.has(key)) byId(id).value = '';
    });
    byId('method-asd').checked = inputs.designMethod === 'ASD';
    byId('method-lrfd').checked = inputs.designMethod !== 'ASD';
  }

  // ---------------------------------------------------------------- values from the project

  /** Which saved study each filled field came from, until it is typed over. @type {Record<string, any>} */
  let taken = {};
  let chosenTray = '';

  const available = () => structuralInputsFromProject({
    studies: getStudies(), assessments: getStudyAssessments(), trays: getTrays(), cables: getCables(), trayId: chosenTray,
  });

  function take(values) {
    Object.entries(values).forEach(([key, record]) => {
      const element = byId(FIELDS[key]);
      const text = `${record.value}`;
      if (element.tagName === 'SELECT' && ![...element.options].some(option => option.value === text)) return;
      element.value = text;
      taken[key] = record;
      showSiteTag(element, record);
    });
  }

  function drawPull() {
    const inProject = hasNamedProjectContext();
    const trays = inProject ? projectTrayLoads(getTrays(), getCables()) : [];
    const values = inProject ? available() : {};
    const waiting = Object.entries(values).filter(([key, record]) => `${byId(FIELDS[key]).value}` !== `${record.value}` && Number(byId(FIELDS[key]).value) !== Number(record.value));
    pullPanel.hidden = !trays.length && !Object.keys(values).length;
    if (pullPanel.hidden) { pullPanel.replaceChildren(); return; }
    pullPanel.innerHTML = `
      ${trays.length && !everyTray() ? `<label for="tray-picker">Take the weight and width of a tray</label>
        <select id="tray-picker" data-study-lifecycle-ignore="true"><option value="">Type them myself</option>${trays.map(row =>
    `<option value="${esc(row.tray_id)}"${row.tray_id === chosenTray ? ' selected' : ''}>${esc(row.tray_id)}: ${(row.trayWeight_lbs_ft + row.cableWeight_lbs_ft).toFixed(1)} lbs/ft, ${row.load.cableCount} cable${row.load.cableCount === 1 ? '' : 's'}</option>`).join('')}</select>` : ''}
      ${waiting.length ? `<p class="project-input-panel__summary">Other pages have: ${waiting.map(([key, record]) => `${esc(FIELD_NAMES[key] || key)} ${esc(record.value)}${record.unit ? ` ${esc(record.unit)}` : ''} (${esc(record.source)})`).join(', ')}.</p>` : ''}`;
    const picker = pullPanel.querySelector('#tray-picker');
    picker?.addEventListener('change', () => {
      chosenTray = picker.value;
      if (chosenTray) {
        const { trayWeight_lbs_ft, cableWeight_lbs_ft, trayWidth_in } = available();
        take(Object.fromEntries(Object.entries({ trayWeight_lbs_ft, cableWeight_lbs_ft, trayWidth_in }).filter(([, record]) => record)));
        byId('cable-weight').dispatchEvent(new Event('input', { bubbles: true }));
      }
      drawPull();
    });
    if (waiting.length) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn secondary-btn';
      button.textContent = 'Use these values';
      button.addEventListener('click', () => {
        take(Object.fromEntries(waiting));
        byId('span-length').dispatchEvent(new Event('input', { bubbles: true }));
        drawPull();
      });
      pullPanel.append(button);
    }
  }

  /** Say where a field's value comes from once it is typed over. */
  function noteTyped(event) {
    const [key] = Object.entries(FIELDS).find(([, id]) => id === event.target.id) || [];
    if (!key || !taken[key] || `${event.target.value}` === `${taken[key].value}`) return;
    delete taken[key];
    showSiteTag(event.target, { state: 'typed', source: '', detail: '' });
  }
  document.addEventListener('input', noteTyped);

  // ---------------------------------------------------------------- live hints

  function updateHints() {
    const p = readInputs();
    const notes = [];
    if (p.windSpeed_mph === 0) notes.push(['wind-speed', 'qz-preview', 'No wind load: indoor or sheltered tray.']);
    else {
      try {
        const height = p.windHeight_ft ?? p.height_ft;
        const q = calcVelocityPressure({ V: p.windSpeed_mph, z_ft: height, exposure: p.windExposure, K_zt: p.windK_zt });
        notes.push(['wind-speed', 'qz-preview', `Wind pressure q_z = ${q.toFixed(2)} lbs/ft² at ${height} ft.`]);
      } catch { notes.push(['wind-speed', 'qz-preview', '']); }
    }
    if (Number.isFinite(p.sds) && Number.isFinite(p.sd1)) {
      const sdc = calcSeismicDesignCategory(p.sds, p.sd1, p.riskCategory);
      const spacing = maxBraceSpacing(sdc);
      notes.push(['sds', 'sdc-preview', spacing.required
        ? `Seismic Design Category ${sdc}: bracing required, lateral at most ${spacing.lateral} ft and longitudinal at most ${spacing.longitudinal} ft apart (NEMA VE 2).`
        : `Seismic Design Category ${sdc}: seismic bracing not required by ASCE 7.`]);
    }
    notes.forEach(([field, id, text]) => {
      let note = byId(id);
      if (!note) {
        note = document.createElement('p');
        note.id = id;
        note.className = 'field-hint sdc-preview';
        byId(field).closest('fieldset').appendChild(note);
      }
      note.textContent = text;
    });
    const ground = strengthGroundSnow(getSiteData());
    const suggested = snowOnTray(ground.value, p.trayWidth_in);
    const hint = byId('snow-suggestion');
    hint.hidden = !hasNamedProjectContext() || !suggested || suggested === p.snow_lbs_ft;
    if (hint.hidden) return;
    hint.textContent = `The site's ground snow load of ${ground.value} psf gives about ${suggested} lbs/ft on this tray (0.7 × ${ground.value} × width, with Ce and Ct 1.0, no drift). `;
    const use = document.createElement('button');
    use.type = 'button';
    use.className = 'btn secondary-btn';
    use.textContent = `Use ${suggested} lbs/ft`;
    use.addEventListener('click', () => {
      byId('snow-load').value = suggested;
      byId('snow-load').dispatchEvent(new Event('input', { bubbles: true }));
    });
    hint.append(use);
  }

  // ---------------------------------------------------------------- one tray

  /** Studies whose values are still in the fields, so that a rerun of one marks this result out of date. */
  const usedStudies = () => [...new Set(Object.values(taken).map(record => record.studyKey).filter(Boolean))];

  function calculate(fail = showAlertModal, { save = 'later' } = {}) {
    const inputs = readInputs();
    const problem = structuralInputProblem(inputs);
    if (problem) { fail('Check the inputs', problem); return; }
    let result;
    try {
      result = { mode: 'single', ...calcStructuralCombinations(inputs), inputs: { ...inputs, mode: 'single' } };
    } catch (error) {
      fail('Calculation error', error.message);
      return;
    }
    result.status = capacityStatus(result.capacityCheck);
    renderSingle(result);
    saver[save](result, result.inputs, { dependencies: usedStudies() });
  }

  function capacityStatus({ verticalAdequate, lateralAdequate }) {
    const known = [verticalAdequate, lateralAdequate].filter(value => value !== null);
    return known.length ? (known.every(Boolean) ? 'pass' : 'fail') : 'info';
  }

  function renderSingle(result) {
    const r = result;
    const inputs = r.inputs;
    const check = r.capacityCheck;
    const rows = r.loadCombinations.map(row => {
      const governs = [row.id === r.governingVertical.id && 'Governs down', row.id === r.governingLateral.id && r.governingLateral.demand_lbs_ft > 0 && 'Governs sideways', row.id === r.governingResultant.id && 'Largest resultant'].filter(Boolean).join(', ');
      const cell = value => (row.applicable ? value.toFixed(2) : 'N/A');
      return `<tr class="${row.applicable ? (governs ? 'lc-governing' : '') : 'lc-na'}">
        <td>${esc(row.id)}</td><td>${esc(row.formula)}</td><td>${esc(row.name)}</td>
        <td class="${row.id === r.governingVertical.id ? 'lc-governing-cell' : ''}">${cell(row.verticalDemand_lbs_ft)}</td>
        <td class="${row.id === r.governingLateral.id ? 'lc-governing-cell' : ''}">${cell(row.lateralDemand_lbs_ft)}</td>
        <td>${cell(row.resultantDemand_lbs_ft)}</td><td>${governs || (row.applicable ? '' : 'Does not apply')}</td></tr>`;
    }).join('');
    const span = inputs.spanLength_ft;
    const capacityRow = (name, governing, capacity, use, ok) => (use === null ? '' : `<tr class="${ok ? 'result-ok' : 'result-fail'}">
      <th scope="row">${name}</th><td>${governing.demand_lbs_ft.toFixed(2)}</td><td>${capacity}</td><td>${(use * 100).toFixed(1)}%</td>
      <td class="status-badge ${ok ? 'result-ok' : 'result-fail'}">${ok ? 'OK' : 'OVER CAPACITY'}</td></tr>`);
    resultsDiv.innerHTML = `
      ${answerBoxHtml(describeStructuralCombinations(r))}
      ${check.verticalUtilization === null && check.lateralUtilization === null ? '' : `
      <section class="card capacity-check-card" aria-label="Support capacity check">
        <h2>Support Capacity Check</h2>
        <div class="table-responsive"><table class="result-table" aria-label="Capacity utilization">
          <thead><tr><th scope="col">Direction</th><th scope="col">Governing Demand (lbs/ft)</th><th scope="col">Capacity (lbs/ft)</th><th scope="col">Utilization</th><th scope="col">Status</th></tr></thead>
          <tbody>${capacityRow('Vertical', r.governingVertical, inputs.verticalCapacity_lbs_ft, check.verticalUtilization, check.verticalAdequate)}
            ${capacityRow('Lateral', r.governingLateral, inputs.lateralCapacity_lbs_ft, check.lateralUtilization, check.lateralAdequate)}</tbody>
        </table></div>
      </section>`}
      <section class="card" aria-label="ASCE 7-22 load combinations">
        <h2>ASCE 7-22 ${esc(r.designMethod)} Load Combinations</h2>
        <div class="combo-scroll" tabindex="0" role="group" aria-label="Chart of the combinations">${combinationChartSvg(r.loadCombinations, {
          vertical: inputs.verticalCapacity_lbs_ft, lateral: inputs.lateralCapacity_lbs_ft,
          governing: { down: r.governingVertical.id, side: r.governingLateral.demand_lbs_ft > 0 ? r.governingLateral.id : '' },
        })}</div>
        <div class="table-responsive"><table class="result-table lc-table" aria-label="Load combination demands">
          <thead><tr><th scope="col">ID</th><th scope="col">Combination</th><th scope="col">What leads</th><th scope="col">Vertical Demand (lbs/ft)</th><th scope="col">Lateral Demand (lbs/ft)</th><th scope="col">Resultant (lbs/ft)</th><th scope="col">Governs</th></tr></thead>
          <tbody>${rows}</tbody>
        </table></div>
        <div class="governing-summary">
          <p><strong>Governing Vertical:</strong> ${esc(r.governingVertical.id)}, ${r.governingVertical.demand_lbs_ft.toFixed(2)} lbs/ft (${esc(r.governingVertical.label)})</p>
          <p><strong>Governing Lateral:</strong> ${esc(r.governingLateral.id)}, ${r.governingLateral.demand_lbs_ft.toFixed(2)} lbs/ft (${esc(r.governingLateral.label)})</p>
          <p><strong>Largest resultant:</strong> ${esc(r.governingResultant.id)}, ${r.governingResultant.demand_lbs_ft.toFixed(2)} lbs/ft</p>
          <p><strong>Least downward load:</strong> ${esc(r.lightest.id)}, ${r.lightest.demand_lbs_ft.toFixed(2)} lbs/ft. ${r.lightest.demand_lbs_ft < 0 ? 'It is uplift: tie the tray down.' : 'No combination lifts the tray.'}</p>
        </div>
      </section>
      <section class="card" aria-label="Load effects summary">
        <h2>Load Effects (per linear foot of tray)</h2>
        <div class="table-responsive"><table class="result-table" aria-label="Individual load effects"><tbody>
          <tr><th scope="row">Weight (D)</th><td>${r.deadLoad_lbs_ft.toFixed(2)} lbs/ft, tray and cables</td></tr>
          <tr><th scope="row">Snow (S)</th><td>${r.snow_lbs_ft.toFixed(2)} lbs/ft</td></tr>
          <tr><th scope="row">Wind (W)</th><td>${r.windLateral_lbs_ft.toFixed(2)} lbs/ft sideways, ${(r.windLateral_lbs_ft * span).toFixed(0)} lbs per span. q_z = ${r.windResult.q_z_psf.toFixed(2)} psf, C_f = ${r.windResult.Cf}</td></tr>
          <tr><th scope="row">Earthquake sideways (E<sub>h</sub>)</th><td>${r.seismicLateral_lbs_ft.toFixed(2)} lbs/ft. SDC ${esc(r.seismicResult.sdc)}${r.seismicResult.bracingRequired ? `, F_p/W_p = ${(r.seismicResult.fpFactor * 100).toFixed(2)}%` : ', bracing not required'}</td></tr>
          <tr><th scope="row">Earthquake vertical (E<sub>v</sub>)</th><td>±${r.seismicVertical_lbs_ft.toFixed(2)} lbs/ft</td></tr>
        </tbody></table></div>
      </section>
      <details class="card method-note">
        <summary>Calculation method</summary>
        <p class="alert warning"><strong>Edition notice:</strong> The sideways earthquake force uses the ASCE 7-16 equation. The revised ASCE 7-22 seismic equation is not implemented.</p>
        <p>D = tray + cables = ${inputs.trayWeight_lbs_ft} + ${inputs.cableWeight_lbs_ft} = ${r.deadLoad_lbs_ft.toFixed(2)} lbs/ft</p>
        ${r.windLateral_lbs_ft > 0 ? `<pre>q_z = 0.00256 × Kz × Kzt × V² = 0.00256 × ${r.windResult.Kz.toFixed(4)} × ${inputs.windK_zt} × ${inputs.windSpeed_mph}² = ${r.windResult.q_z_psf.toFixed(2)} lbs/ft²
W   = q_z × G × C_f × width × area factor = ${r.windResult.q_z_psf.toFixed(2)} × ${r.windResult.G} × ${r.windResult.Cf} × ${(inputs.trayWidth_in / 12).toFixed(2)} × ${r.windResult.projectedAreaFactor} = ${r.windLateral_lbs_ft.toFixed(1)} lbs/ft</pre>` : '<p>W = 0: no wind on this tray.</p>'}
        <pre>Eh = 0.4 × ap × SDS × Wp / (Rp / Ip) × (1 + 2z/h), at least 0.3 and at most 1.6 × SDS × Ip × Wp
   = ${r.seismicLateral_lbs_ft.toFixed(2)} lbs/ft with ap ${inputs.ap}, Rp ${inputs.rp}, Ip ${inputs.ip}, SDS ${inputs.sds}, z/h ${inputs.height_ft}/${inputs.buildingHeight_ft}, Wp ${r.seismicResult.wpPerFt} lbs/ft${r.seismicResult.bracingRequired ? '' : '. Zero, because this category needs no bracing'}
Ev = 0.2 × SDS × Wp = ±${r.seismicVertical_lbs_ft.toFixed(2)} lbs/ft</pre>
        <ul>${r.loadCombinations.filter(row => row.applicable).map(row => `<li>${esc(row.id)}: ${esc(row.formula)}. ${esc(row.standard)}.</li>`).join('')}</ul>
      </details>`;
  }

  // ---------------------------------------------------------------- every tray of the project

  function evaluateSchedule(fail = showAlertModal, { save = 'later' } = {}) {
    const trays = projectTrayLoads(getTrays(), getCables());
    if (!trays.length) { fail('No trays', 'There are no trays in the Raceway Schedule. Add trays there first.'); return; }
    const inputs = readInputs();
    const problem = structuralInputProblem(inputs, true);
    if (problem) { fail('Check the inputs', problem); return; }
    let evaluated;
    try {
      evaluated = evaluateTrayCombinations(trays.map(row => ({ ...row, trayWidth_in: row.trayWidth_in ?? undefined })), inputs);
    } catch (error) {
      fail('Calculation error', error.message);
      return;
    }
    const rows = evaluated.map(({ tray_id, result }, index) => {
      const { verticalUtilization: down, lateralUtilization: side } = result.capacityCheck;
      const sideGoverns = (side ?? -1) > (down ?? -1);
      const utilization = down === null && side === null ? null : Math.max(down ?? 0, side ?? 0);
      return {
        tray_id, weight_lbs_ft: result.deadLoad_lbs_ft, trayWidth_in: trays[index].trayWidth_in ?? inputs.trayWidth_in, sdc: result.seismicResult.sdc,
        windLateral_lbs_ft: result.windLateral_lbs_ft, seismicLateral_lbs_ft: result.seismicLateral_lbs_ft,
        vertical_lbs_ft: result.governingVertical.demand_lbs_ft, governingVertical: result.governingVertical.id,
        lateral_lbs_ft: result.governingLateral.demand_lbs_ft, governingLateral: result.governingLateral.id,
        resultant_lbs_ft: result.governingResultant.demand_lbs_ft, governingResultant: result.governingResultant.id, governingLabel: result.governingResultant.label,
        utilization, utilizationSide: sideGoverns ? 'sideways' : 'down', utilizationCombination: sideGoverns ? result.governingLateral.id : result.governingVertical.id,
        weightMissing: trays[index].load.missing.length > 0, cableCount: trays[index].load.cableCount,
        ...(utilization === null ? {} : { status: utilization > 1 ? 'fail' : 'pass' }),
      };
    });
    const result = { mode: 'schedule', designMethod: inputs.designMethod, inputs: { ...inputs, trayWeight_lbs_ft: undefined, cableWeight_lbs_ft: undefined, seismicWeight_lbs_ft: undefined, mode: 'schedule' }, trays: rows };
    renderSchedule(result, trays);
    saver[save](result, result.inputs, { dependencies: usedStudies() });
  }

  function renderSchedule(result, loads) {
    const limited = result.trays.some(row => row.utilization !== null);
    const rows = [...result.trays].sort((a, b) => (b.utilization ?? 0) - (a.utilization ?? 0) || b.resultant_lbs_ft - a.resultant_lbs_ft).map(row => {
      // Weights that are too low make every load too low.
      const over = row.weightMissing ? 'over ' : '';
      return `<tr>
        <td>${esc(row.tray_id)}</td><td>${row.trayWidth_in}</td><td>${row.cableCount}</td><td>${over}${row.weight_lbs_ft.toFixed(2)}</td>
        <td>${row.windLateral_lbs_ft.toFixed(2)}</td><td>${over}${row.seismicLateral_lbs_ft.toFixed(2)}</td>
        <td>${over}${row.vertical_lbs_ft.toFixed(2)} (${esc(row.governingVertical)})</td><td>${over}${row.lateral_lbs_ft.toFixed(2)} (${esc(row.governingLateral)})</td>
        <td>${over}${row.resultant_lbs_ft.toFixed(2)} (${esc(row.governingResultant)})</td>
        ${limited ? `<td class="status-badge ${row.weightMissing ? 'result-na' : row.utilization > 1 ? 'result-fail' : 'result-ok'}">${row.weightMissing ? `${over}${(row.utilization * 100).toFixed(1)}%, weight missing` : `${(row.utilization * 100).toFixed(1)}% ${row.utilization > 1 ? 'OVER CAPACITY' : 'OK'}`}</td>` : ''}</tr>`;
    }).join('');
    const missing = (loads || []).filter(row => row.load.missing.length).map(row => `<li>${esc(row.tray_id)}: ${esc(missingWeightMessage(row.load))}</li>`);
    const empty = loads ? trayCountSentence(loads) : '';
    scheduleDiv.innerHTML = `
      ${answerBoxHtml(describeStructuralCombinations(result))}
      <section class="card" aria-label="Every tray">
        <h2>Every tray, ${esc(result.designMethod)}</h2>
        <div class="table-responsive"><table class="result-table" aria-label="Schedule combined load results">
          <thead><tr><th scope="col">Tray ID</th><th scope="col">Width (in)</th><th scope="col">Cables</th><th scope="col">Weight (lbs/ft)</th><th scope="col">Wind W (lbs/ft)</th><th scope="col">Seismic E (lbs/ft)</th>
            <th scope="col">Vertical (lbs/ft)</th><th scope="col">Lateral (lbs/ft)</th><th scope="col">Resultant (lbs/ft)</th>${limited ? '<th scope="col">Capacity used</th>' : ''}</tr></thead>
          <tbody>${rows}</tbody>
        </table></div>
        ${empty ? `<p class="alert warning">${esc(empty)}</p>` : ''}
        ${missing.length ? `<h3>Cable weights to enter</h3><ul>${missing.join('')}</ul>` : ''}
        <p class="field-hint">The combination that governs is in brackets. The weight includes an estimated ladder tray (add solid bottoms and covers yourself).
          Cable weights are the entered ones, or published 600 V copper cable weights by conductor count and size. Height, roof, span and snow are the same for every tray.</p>
      </section>`;
  }

  // ---------------------------------------------------------------- wiring

  function updateMode() {
    const all = everyTray();
    byId('weights-fieldset').hidden = all;
    byId('seismic-weight').closest('.field-row').hidden = all;
    calcBtn.hidden = all;
    scheduleBtn.hidden = !all;
    drawPull();
  }
  [byId('mode-single'), scheduleMode].forEach(radio => radio.addEventListener('change', () => {
    resultsDiv.innerHTML = '';
    scheduleDiv.innerHTML = '';
    updateMode();
  }));

  const saved = getStudies().structuralCombinations;
  if (saved?.inputs) {
    writeInputs(saved.inputs);
    byId('mode-schedule').checked = saved.mode === 'schedule';
    byId('mode-single').checked = saved.mode !== 'schedule';
    site.restored();
    if (saved.mode === 'schedule') renderSchedule(saved, null);
    else renderSingle(saved);
  } else if (hasNamedProjectContext()) {
    take(available());
  }
  updateMode();
  updateHints();

  document.addEventListener('input', updateHints);
  calcBtn.addEventListener('click', () => calculate(showAlertModal, { save: 'now' }));
  scheduleBtn.addEventListener('click', () => evaluateSchedule(showAlertModal, { save: 'now' }));
  recalculateOnInput({ regions: ['results'], run: ['calc-btn'], recalculate: calculate });
  recalculateOnInput({ regions: ['schedule-results'], run: ['schedule-btn'], recalculate: evaluateSchedule });
});
