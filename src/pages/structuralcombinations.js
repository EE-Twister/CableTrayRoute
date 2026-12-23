/**
 * Load Combinations (structuralcombinations.html): every ASCE 7-22 combination for one tray or for every tray of the
 * project. It replaced Structural Load Combinations, Seismic + Wind and LRFD Load Combinations.
 */
import { recalculateOnInput } from '../components/resultFreshness.js';
import { mountSiteDataStrip } from '../components/siteDataStrip.js';
import { showValueSource } from '../components/valueSourceTag.js';
import { mountChart } from '../components/chartKit.mjs';
import { createInputSketch } from '../components/inputSketch.mjs';
import { calcStructuralCombinations, evaluateTrayCombinations } from '../../analysis/structuralLoadCombinations.mjs';
import { ANCHOR_NOTE, ANCHOR_OVERSTRENGTH, ASCE_7_16, ASCE_7_22, calcComponentForceFactor, calcSeismicDesignCategory, carNote, editionOf, maxBraceSpacing, sdcName, sdcNote } from '../../analysis/seismicBracing.mjs';
import { OLD_WIND_NOTE, SCHEDULE_SIDE_NOTE, SIDE_HEIGHT_NOTE, calcVelocityPressure, windOnWidth } from '../../analysis/windLoad.mjs';
import { anchorsNotChecked } from '../../analysis/structuralAnswers.mjs';
import { missingWeightMessage } from '../../analysis/supportSpan.mjs';
import { projectTrayLoads, snowOnTray, trayCountSentence, traySideForWind } from '../../analysis/projectTrayLoads.mjs';
import { structuralInputsFromProject } from '../../analysis/structuralProjectInputs.mjs';
import { typedValue, missingValue, defaultValue } from '../../analysis/valueRecord.mjs';
import { strengthGroundSnow } from '../../analysis/siteData.mjs';
import { getCables, getSiteData, getStudies, getStudyAssessments, getTrays, hasNamedProjectContext } from '../../dataStore.mjs';
import { createStructuralSaver } from '../structuralSave.mjs';
import { siteFieldsFor } from '../siteFieldMap.mjs';
import { escapeHtml as esc } from '../htmlUtils.mjs';
import { inUnits, onUnitsChange, formatMeasure } from '../units/unitLayer.mjs';
import { redraw, studyAnswerHtml, trayBarsHtml } from '../structural/answerHtml.mjs';
import { combinationCharts } from '../structural/combinationCharts.mjs';
import { failBeside, firstProblem } from '../structural/pageMessages.mjs';
import { followUnits } from '../structural/sketchFields.mjs';
import { combinationsSketch } from '../structural/structuralSketches.mjs';

/** The engine's parameters and the fields that hold them. Site values are filled by the strip. */
const FIELDS = {
  trayWeight_lbs_ft: 'tray-weight', cableWeight_lbs_ft: 'cable-weight', snow_lbs_ft: 'snow-load',
  windSpeed_mph: 'wind-speed', windExposure: 'wind-exposure', windK_zt: 'wind-kzt', fillLevel: 'fill-level',
  trayConstruction: 'tray-construction', coverCondition: 'cover-condition', windHeight_ft: 'wind-height',
  forceCoefficientOverride: 'force-coefficient-override', projectedAreaFactor: 'projected-area-factor',
  sds: 'sds', sd1: 'sd1', riskCategory: 'risk-category', ip: 'ip', seismicWeight_lbs_ft: 'seismic-weight', ap: 'ap-factor', rp: 'rp-factor',
  seismicEdition: 'seismic-edition', car: 'car-factor', rpo: 'rpo-factor',
  height_ft: 'height', buildingHeight_ft: 'building-height', trayWidth_in: 'tray-width', sideHeight_in: 'side-height', spanLength_ft: 'span-length',
  verticalCapacity_lbs_ft: 'vert-capacity', lateralCapacity_lbs_ft: 'lat-capacity',
};
/** Fields that open with a number of the page's own. */
const WITH_DEFAULT = new Set(['trayWeight_lbs_ft', 'cableWeight_lbs_ft', 'height_ft', 'buildingHeight_ft', 'trayWidth_in', 'sideHeight_in', 'spanLength_ft', 'ap', 'rp', 'car', 'rpo']);
const CHOICES = new Set(['windExposure', 'fillLevel', 'trayConstruction', 'coverCondition', 'riskCategory', 'seismicEdition']);
const OPTIONAL = new Set(['windHeight_ft', 'forceCoefficientOverride', 'seismicWeight_lbs_ft', 'verticalCapacity_lbs_ft', 'lateralCapacity_lbs_ft']);
const FIELD_NAMES = {
  height_ft: 'Tray height', windHeight_ft: 'Height for the wind', buildingHeight_ft: 'Roof height', spanLength_ft: 'Span', trayWidth_in: 'Tray width', sideHeight_in: 'Side height',
  fillLevel: 'Fill level', trayConstruction: 'Construction', coverCondition: 'Cover', forceCoefficientOverride: 'Cf override',
  projectedAreaFactor: 'Area factor', trayWeight_lbs_ft: 'Tray weight', cableWeight_lbs_ft: 'Cable load', seismicEdition: 'Earthquake edition',
};

/**
 * What can be wrong with the inputs: [field id, is it wrong, message], in the order of the page.
 * @param {Record<string, any>} p @param {boolean} everyTray each tray then has its own weight
 */
export function structuralInputChecks(p, everyTray = false) {
  const none = value => !(value >= 0);
  const notPositive = value => !(value > 0);
  return [
    ['tray-weight', !everyTray && none(p.trayWeight_lbs_ft), 'Enter the tray self-weight, 0 or more.'],
    ['cable-weight', !everyTray && none(p.cableWeight_lbs_ft), 'Enter the cable load, 0 or more.'],
    ['cable-weight', !everyTray && p.trayWeight_lbs_ft + p.cableWeight_lbs_ft <= 0, 'Enter a tray weight or a cable load. Together they must be more than 0.'],
    ['snow-load', none(p.snow_lbs_ft), 'Enter the snow load on the tray, or 0 for none.'],
    ['wind-speed', none(p.windSpeed_mph), 'Enter the basic wind speed for your site, or 0 for an indoor or sheltered tray.'],
    ['wind-kzt', !(p.windK_zt >= 1), 'The topographic factor Kzt must be 1.0 or more.'],
    ['wind-height', p.windHeight_ft !== undefined && none(p.windHeight_ft), 'The height for the wind must be 0 or more, or blank.'],
    ['force-coefficient-override', p.forceCoefficientOverride !== undefined && notPositive(p.forceCoefficientOverride), 'The force coefficient must be more than 0, or blank.'],
    ['projected-area-factor', notPositive(p.projectedAreaFactor), 'The projected area factor must be more than 0.'],
    ['sds', none(p.sds), 'Enter SDS for your site, or 0 to leave the earthquake out.'],
    ['sd1', none(p.sd1), 'Enter SD1 for your site, or 0 to leave the earthquake out.'],
    ['seismic-weight', p.seismicWeight_lbs_ft !== undefined && notPositive(p.seismicWeight_lbs_ft), 'The weight the earthquake moves must be more than 0, or blank.'],
    ...(p.seismicEdition === ASCE_7_22 ? [
      ['car-factor', !(p.car >= 1), 'The factor CAR must be 1.0 or more.'],
      ['rpo-factor', notPositive(p.rpo), 'The factor Rpo must be more than 0.'],
    ] : [
      ['ap-factor', notPositive(p.ap), 'The factor ap must be more than 0.'],
      ['rp-factor', notPositive(p.rp), 'The factor Rp must be more than 0.'],
    ]),
    ['height', none(p.height_ft), 'Enter the tray height, 0 or more.'],
    ['building-height', notPositive(p.buildingHeight_ft), 'Enter the roof height. It must be more than 0.'],
    ['height', p.height_ft > p.buildingHeight_ft, 'The tray can’t be higher than the roof.'],
    ['tray-width', notPositive(p.trayWidth_in), 'Enter the tray inside width. It must be more than 0.'],
    ['side-height', notPositive(p.sideHeight_in), 'Enter the height of the tray’s side. It must be more than 0.'],
    ['span-length', notPositive(p.spanLength_ft), 'Enter the support span. It must be more than 0.'],
    // Left out in silence, a wrong capacity would read as one that nobody entered.
    ['vert-capacity', p.verticalCapacity_lbs_ft !== undefined && notPositive(p.verticalCapacity_lbs_ft), 'The vertical capacity must be more than 0, or blank.'],
    ['lat-capacity', p.lateralCapacity_lbs_ft !== undefined && notPositive(p.lateralCapacity_lbs_ft), 'The lateral capacity must be more than 0, or blank.'],
  ];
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
  const siteIds = new Set(Object.values(siteFieldsFor('structuralcombinations.html')).map(spec => (typeof spec === 'string' ? spec : spec.id)));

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
      showValueSource(element, record);
    });
  }

  /** A number the page starts with says so, until somebody types another one. @param {string} key */
  function tagDefault(key) {
    const element = byId(FIELDS[key]);
    const starts = element.defaultValue ?? element.getAttribute('value') ?? '';
    const same = element.value !== '' && Number(element.value) === Number(starts);
    showValueSource(element, element.value === '' ? missingValue() : same ? defaultValue(element.value, '', 'The starting value of this page. Nobody entered it.') : typedValue(element.value, ''));
  }

  /** A tray without a depth must not keep the side height of the tray before it. */
  function startSideHeight() {
    const element = byId(FIELDS.sideHeight_in);
    element.value = element.defaultValue ?? element.getAttribute('value');
    delete taken.sideHeight_in;
    tagDefault('sideHeight_in');
  }

  function drawPull() {
    const inProject = hasNamedProjectContext();
    const trays = inProject ? projectTrayLoads(getTrays(), getCables()) : [];
    const values = inProject ? available() : {};
    const waiting = Object.entries(values).filter(([key, record]) => `${byId(FIELDS[key]).value}` !== `${record.value}` && Number(byId(FIELDS[key]).value) !== Number(record.value));
    pullPanel.hidden = !trays.length && !Object.keys(values).length;
    if (pullPanel.hidden) { pullPanel.replaceChildren(); return; }
    pullPanel.innerHTML = `
      ${trays.length && !everyTray() ? `<label for="tray-picker">Take the weight and size of a tray</label>
        <select id="tray-picker" data-study-lifecycle-ignore="true"><option value="">Type them myself</option>${trays.map(row =>
    `<option value="${esc(row.tray_id)}"${row.tray_id === chosenTray ? ' selected' : ''}>${esc(row.tray_id)}: ${(row.trayWeight_lbs_ft + row.cableWeight_lbs_ft).toFixed(1)} lb/ft, ${row.load.cableCount} cable${row.load.cableCount === 1 ? '' : 's'}</option>`).join('')}</select>` : ''}
      ${waiting.length ? `<p class="project-input-panel__summary">Other pages have: ${waiting.map(([key, record]) => `${esc(FIELD_NAMES[key] || key)} ${esc(record.value)}${record.unit ? ` ${esc(record.unit)}` : ''} (${esc(record.source)})`).join(', ')}.</p>` : ''}`;
    const picker = pullPanel.querySelector('#tray-picker');
    picker?.addEventListener('change', () => {
      chosenTray = picker.value;
      if (chosenTray) {
        const { trayWeight_lbs_ft, cableWeight_lbs_ft, trayWidth_in, sideHeight_in } = available();
        take(Object.fromEntries(Object.entries({ trayWeight_lbs_ft, cableWeight_lbs_ft, trayWidth_in, sideHeight_in }).filter(([, record]) => record)));
        if (!sideHeight_in) startSideHeight();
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
    if (!key || siteIds.has(event.target.id)) return;
    if (!taken[key]) {
      if (WITH_DEFAULT.has(key)) tagDefault(key);
      return;
    }
    if (`${event.target.value}` === `${taken[key].value}`) return;
    delete taken[key];
    showValueSource(event.target, typedValue(event.target.value, ''));
  }
  document.addEventListener('input', noteTyped);

  // ---------------------------------------------------------------- live hints

  function updateHints() {
    const p = readInputs();
    document.querySelectorAll('[data-seismic-edition]').forEach(row => { row.hidden = row.dataset.seismicEdition !== p.seismicEdition; });
    const notes = [];
    if (p.windSpeed_mph === 0) notes.push(['wind-speed', 'qz-preview', 'No wind load: indoor or sheltered tray.']);
    else {
      try {
        const height = p.windHeight_ft ?? p.height_ft;
        const q = calcVelocityPressure({ V: p.windSpeed_mph, z_ft: height, exposure: p.windExposure, K_zt: p.windK_zt });
        notes.push(['wind-speed', 'qz-preview', Number.isFinite(q) ? `Wind pressure q_z = ${q.toFixed(2)} lb/ft² at ${height} ft.` : '']);
      } catch { notes.push(['wind-speed', 'qz-preview', '']); }
    }
    if (Number.isFinite(p.sds) && Number.isFinite(p.sd1)) {
      const sdc = calcSeismicDesignCategory(p.sds, p.sd1, p.riskCategory);
      const spacing = maxBraceSpacing(sdc);
      notes.push(['sds', 'sdc-preview', spacing.required
        ? `Seismic Design Category ${sdcName(sdc)}: bracing required, lateral at most ${spacing.lateral} ft and longitudinal at most ${spacing.longitudinal} ft apart (NEMA VE 2). ${sdcNote(sdc)}`.trim()
        : `Seismic Design Category ${sdcName(sdc)}: seismic bracing not required by ASCE 7.`]);
    }
    notes.forEach(([field, id, text]) => {
      let note = byId(id);
      if (!note) {
        note = document.createElement('p');
        note.id = id;
        note.className = 'field-hint sdc-preview';
        byId(field).closest('fieldset').appendChild(note);
      }
      note.textContent = inUnits(text, 'psf ft');
    });
    const ground = strengthGroundSnow(getSiteData());
    const suggested = snowOnTray(ground.value, p.trayWidth_in);
    const hint = byId('snow-suggestion');
    hint.hidden = !hasNamedProjectContext() || !suggested || suggested === p.snow_lbs_ft;
    if (hint.hidden) return;
    hint.textContent = `The site's ground snow load of ${formatMeasure(ground.value, 'psf')} gives about ${formatMeasure(suggested, 'lbf/ft', { digits: 1 })} on this tray (0.7 × ground snow × width, with Ce and Ct 1.0, no drift). `;
    const use = document.createElement('button');
    use.type = 'button';
    use.className = 'btn secondary-btn';
    use.textContent = `Use ${formatMeasure(suggested, 'lbf/ft', { digits: 1 })}`;
    use.addEventListener('click', () => {
      byId('snow-load').value = suggested;
      byId('snow-load').dispatchEvent(new Event('input', { bubbles: true }));
    });
    hint.append(use);
  }

  // ---------------------------------------------------------------- one tray

  /** The result on screen, to draw its charts again in other units. */
  let shown = null;

  /** Studies whose values are still in the fields, so that a rerun of one marks this result out of date. */
  const usedStudies = () => [...new Set(Object.values(taken).map(record => record.studyKey).filter(Boolean))];

  function calculate(fail = failBeside, { save = 'later' } = {}) {
    const inputs = readInputs();
    if (firstProblem(fail, structuralInputChecks(inputs))) return;
    let result;
    try {
      result = { mode: 'single', ...calcStructuralCombinations(inputs), inputs: { ...inputs, mode: 'single' } };
    } catch (error) {
      fail('Loads not calculated', error.message);
      return;
    }
    result.status = capacityStatus(result.capacityCheck);
    renderSingle(result);
    saver[save](result, result.inputs, { dependencies: usedStudies() });
  }

  function capacityStatus({ verticalAdequate, lateralAdequate, anchorAdequate }) {
    const known = [verticalAdequate, lateralAdequate].filter(value => value !== null);
    return known.length ? (known.every(Boolean) ? (anchorAdequate === false ? 'incomplete' : 'pass') : 'fail') : 'info';
  }

  function renderSingle(result) {
    const r = result;
    const inputs = r.inputs;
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
    redraw(resultsDiv, `
      ${studyAnswerHtml('structuralCombinations', r)}
      <section class="card" aria-label="ASCE 7-22 load combinations">
        <h2>ASCE 7-22 ${esc(r.designMethod)} Load Combinations</h2>
        <div class="combo-charts" data-units-skip><div id="combo-down"></div><div id="combo-side"></div></div>
        <div class="table-responsive"><table class="result-table lc-table" aria-label="Load combination demands">
          <thead><tr><th scope="col">ID</th><th scope="col">Combination</th><th scope="col">What leads</th><th scope="col" data-base-unit="lbf/ft">Vertical Demand (lb/ft)</th><th scope="col" data-base-unit="lbf/ft">Lateral Demand (lb/ft)</th><th scope="col" data-base-unit="lbf/ft">Resultant (lb/ft)</th><th scope="col">Governs</th></tr></thead>
          <tbody>${rows}</tbody>
        </table></div>
        <div class="governing-summary">
          <p><strong>Least downward load:</strong> ${esc(r.lightest.id)}, ${r.lightest.demand_lbs_ft.toFixed(2)} lb/ft. ${r.lightest.demand_lbs_ft < 0 ? 'It is uplift: tie the tray down.' : 'No combination lifts the tray.'}</p>
          ${r.anchorSeismic_lbs_ft > 0 ? `<p><strong>Sideways on an anchor in concrete or masonry:</strong> ${esc(r.governingAnchor.id)}, ${r.governingAnchor.demand_lbs_ft.toFixed(2)} lb/ft. The earthquake counts ${ANCHOR_OVERSTRENGTH} times for it. ${ANCHOR_NOTE}</p>` : ''}
        </div>
      </section>
      <section class="card" aria-label="Load effects summary">
        <h2>Load Effects (per linear foot of tray)</h2>
        <div class="table-responsive"><table class="result-table" aria-label="Individual load effects"><tbody>
          <tr><th scope="row">Weight (D)</th><td>${r.deadLoad_lbs_ft.toFixed(2)} lb/ft, tray and cables</td></tr>
          <tr><th scope="row">Snow (S)</th><td>${r.snow_lbs_ft.toFixed(2)} lb/ft</td></tr>
          <tr><th scope="row">Wind (W)</th><td>${r.windLateral_lbs_ft.toFixed(2)} lb/ft sideways, ${(r.windLateral_lbs_ft * span).toFixed(0)} lb per span. q_z = ${r.windResult.q_z_psf.toFixed(2)} psf, C_f = ${r.windResult.Cf}${r.windLateral_lbs_ft > 0 ? `. ${r.windResult.sideHeight_in ? `Side height ${esc(r.windResult.sideHeight_in)} in. ${SIDE_HEIGHT_NOTE}` : OLD_WIND_NOTE}` : ''}</td></tr>
          <tr><th scope="row">Earthquake sideways (E<sub>h</sub>)</th><td>${r.seismicLateral_lbs_ft.toFixed(2)} lb/ft. Seismic Design Category ${esc(sdcName(r.seismicResult.sdc))}${r.seismicResult.bracingRequired ? `, F_p/W_p = ${(r.seismicResult.fpFactor * 100).toFixed(2)}%` : ', bracing not required'}</td></tr>
          ${r.anchorSeismic_lbs_ft > 0 ? `<tr><th scope="row">Earthquake sideways for an anchor in concrete or masonry (${ANCHOR_OVERSTRENGTH} × E<sub>h</sub>)</th><td>${r.anchorSeismic_lbs_ft.toFixed(2)} lb/ft</td></tr>` : ''}
          <tr><th scope="row">Earthquake vertical (E<sub>v</sub>)</th><td>±${r.seismicVertical_lbs_ft.toFixed(2)} lb/ft</td></tr>
        </tbody></table></div>
      </section>
      <details class="card method-note" data-units-skip>
        <summary>Calculation method</summary>
        <p data-units-only="metric">Worked in US units, as these equations are written.</p>
        <p>D = tray + cables = ${inputs.trayWeight_lbs_ft.toFixed(2)} + ${inputs.cableWeight_lbs_ft.toFixed(2)} = ${r.deadLoad_lbs_ft.toFixed(2)} lb/ft</p>
        ${r.windLateral_lbs_ft > 0 ? `<pre>q_z = 0.00256 × Kz × Kzt × V² = 0.00256 × ${r.windResult.Kz.toFixed(4)} × ${inputs.windK_zt} × ${inputs.windSpeed_mph}² = ${r.windResult.q_z_psf.toFixed(2)} lb/ft²
${r.windResult.sideHeight_in ? `p   = q_z × Kd × G × C_f = ${r.windResult.q_z_psf.toFixed(2)} × ${r.windResult.K_d} × ${r.windResult.G} × ${r.windResult.Cf} = ${r.windResult.calculatedPressure_psf.toFixed(2)} lb/ft²${r.windResult.minimumGoverns ? `, less than the minimum of 16 lb/ft² (ASCE 7 §29.7), so ${r.windResult.windPressure_psf.toFixed(2)}` : ''}
W   = p × side height × area factor = ${r.windResult.windPressure_psf.toFixed(2)} × ${(r.windResult.sideHeight_in / 12).toFixed(3)} × ${r.windResult.projectedAreaFactor}` : 'W   = q_z × G × C_f × width × area factor'} = ${r.windLateral_lbs_ft.toFixed(1)} lb/ft</pre>` : '<p>W = 0: no wind on this tray.</p>'}
        <p>The sideways earthquake force is from ${editionOf(r.seismicResult)} §13.3.1.${editionOf(r.seismicResult) === ASCE_7_22 ? ` ${carNote(inputs.car)}` : ''}</p>
        <pre>${seismicWorking(r)}, Ip ${inputs.ip}, SDS ${inputs.sds}, z/h ${inputs.height_ft}/${inputs.buildingHeight_ft}, Wp ${r.seismicResult.wpPerFt.toFixed(2)} lb/ft${r.seismicResult.bracingRequired ? '' : '. Zero, because this category needs no bracing'}
Ev = 0.2 × SDS × Wp = ±${r.seismicVertical_lbs_ft.toFixed(2)} lb/ft</pre>
        <ul>${r.loadCombinations.filter(row => row.applicable).map(row => `<li>${esc(row.id)}: ${esc(row.formula)}. ${esc(row.standard)}.</li>`).join('')}</ul>
      </details>`);
    drawCharts(r);
  }

  /** The equation of the edition, and its factors. */
  function seismicWorking({ seismicResult, seismicLateral_lbs_ft: force, inputs }) {
    const limits = 'at least 0.3 and at most 1.6 × SDS × Ip × Wp';
    if (editionOf(seismicResult) === ASCE_7_16) return `Eh = 0.4 × ap × SDS × Wp / (Rp / Ip) × (1 + 2z/h), ${limits}\n   = ${force.toFixed(2)} lb/ft with ap ${inputs.ap}, Rp ${inputs.rp}`;
    const { heightFactor, rmu } = calcComponentForceFactor({ sds: inputs.sds, z: inputs.height_ft, h: inputs.buildingHeight_ft, edition: ASCE_7_22 });
    return `Eh = 0.4 × SDS × Ip × Wp × (Hf / Rμ) × (CAR / Rpo), ${limits}\n   = ${force.toFixed(2)} lb/ft with Hf ${heightFactor} (1 + 2.5z/h), Rμ ${rmu}, CAR ${seismicResult.car}, Rpo ${seismicResult.rpo}`;
  }

  /** Every combination against the capacity of the support, one chart down and one sideways. */
  function drawCharts(result) {
    shown = result;
    const { down, side } = combinationCharts(result);
    mountChart(byId('combo-down'), down);
    mountChart(byId('combo-side'), side);
  }
  onUnitsChange(() => {
    updateHints();
    if (shown && document.getElementById('combo-down')) drawCharts(shown);
  });

  // ---------------------------------------------------------------- every tray of the project

  function evaluateSchedule(fail = failBeside, { save = 'later' } = {}) {
    const trays = projectTrayLoads(getTrays(), getCables());
    if (!trays.length) { fail('No trays', 'There are no trays in the Raceway Schedule. Add trays there first.'); return; }
    const inputs = readInputs();
    if (firstProblem(fail, structuralInputChecks(inputs, true))) return;
    const sides = trays.map(row => traySideForWind(row, inputs.sideHeight_in));
    let evaluated;
    try {
      evaluated = evaluateTrayCombinations(trays.map((row, index) => ({ ...row, trayWidth_in: row.trayWidth_in ?? undefined, sideHeight_in: sides[index].height })), inputs);
    } catch (error) {
      fail('Loads not calculated', error.message);
      return;
    }
    const rows = evaluated.map(({ tray_id, result }, index) => {
      const { verticalUtilization: down, lateralUtilization: side } = result.capacityCheck;
      const sideGoverns = (side ?? -1) > (down ?? -1);
      const utilization = down === null && side === null ? null : Math.max(down ?? 0, side ?? 0);
      return {
        tray_id, weight_lbs_ft: result.deadLoad_lbs_ft, trayWidth_in: trays[index].trayWidth_in ?? inputs.trayWidth_in, sideHeight_in: sides[index].height, sideHeightFrom: sides[index].from, sdc: result.seismicResult.sdc,
        windLateral_lbs_ft: result.windLateral_lbs_ft, seismicLateral_lbs_ft: result.seismicLateral_lbs_ft,
        vertical_lbs_ft: result.governingVertical.demand_lbs_ft, governingVertical: result.governingVertical.id,
        lateral_lbs_ft: result.governingLateral.demand_lbs_ft, governingLateral: result.governingLateral.id,
        resultant_lbs_ft: result.governingResultant.demand_lbs_ft, governingResultant: result.governingResultant.id, governingLabel: result.governingResultant.label,
        anchor_lbs_ft: result.governingAnchor.demand_lbs_ft, governingAnchor: result.governingAnchor.id, anchorAdequate: result.capacityCheck.anchorAdequate,
        utilization, utilizationSide: sideGoverns ? 'sideways' : 'down', utilizationCombination: sideGoverns ? result.governingLateral.id : result.governingVertical.id,
        weightMissing: trays[index].load.missing.length > 0, cableCount: trays[index].load.cableCount,
        ...(utilization === null ? {} : { status: utilization > 1 ? 'fail' : result.capacityCheck.anchorAdequate === false ? 'incomplete' : 'pass' }),
      };
    });
    const result = { mode: 'schedule', designMethod: inputs.designMethod, inputs: { ...inputs, trayWeight_lbs_ft: undefined, cableWeight_lbs_ft: undefined, seismicWeight_lbs_ft: undefined, mode: 'schedule' }, trays: rows };
    renderSchedule(result, trays);
    saver[save](result, result.inputs, { dependencies: usedStudies() });
  }

  /** One bar per tray: the share of the capacity it uses, or its load where no capacity was entered. */
  const combinationBars = result => {
    const limited = result.trays.some(row => row.utilization !== null);
    return trayBarsHtml(limited ? 'Capacity used by every tray' : 'Largest load on every tray', result.trays.map(row => {
      const over = row.weightMissing ? 'over ' : '';
      const cause = `${limited ? row.utilizationCombination : row.governingResultant} governs.${row.weightMissing ? ' A cable weight is missing.' : ''}`;
      if (!limited) return { label: row.tray_id, value: row.resultant_lbs_ft, status: 'info', noBadge: true, valueLabel: `${over}${row.resultant_lbs_ft.toFixed(1)} lb/ft`, note: cause };
      return { label: row.tray_id, value: row.utilization * 100, limit: 100, status: row.utilization > 1 ? 'fail' : row.weightMissing || windOnWidth(result) || row.anchorAdequate === false || anchorsNotChecked(result, row) ? 'na' : 'pass', valueLabel: `${over}${(row.utilization * 100).toFixed(1)}% ${row.utilizationSide}`, note: cause };
    }), { ariaLabel: 'Every tray, worst first', max: limited ? 100 : undefined });
  };

  function renderSchedule(result, loads) {
    const limited = result.trays.some(row => row.utilization !== null);
    const open = windOnWidth(result);
    const verdict = row => (row.utilization > 1 ? 'OVER CAPACITY' : open || anchorsNotChecked(result, row) ? 'Incomplete' : row.anchorAdequate === false ? 'Check the anchors' : 'OK');
    const rows = [...result.trays].sort((a, b) => (b.utilization ?? 0) - (a.utilization ?? 0) || b.resultant_lbs_ft - a.resultant_lbs_ft).map(row => {
      // Weights that are too low make every load too low.
      const over = row.weightMissing ? 'over ' : '';
      return `<tr>
        <td>${esc(row.tray_id)}</td><td>${row.trayWidth_in}</td><td title="${esc(row.sideHeightFrom || '')}">${row.sideHeight_in ?? '–'}</td><td>${row.cableCount}</td><td>${over}${row.weight_lbs_ft.toFixed(2)}</td>
        <td>${row.windLateral_lbs_ft.toFixed(2)}</td><td>${over}${row.seismicLateral_lbs_ft.toFixed(2)}</td>
        <td>${over}${row.vertical_lbs_ft.toFixed(2)} (${esc(row.governingVertical)})</td><td>${over}${row.lateral_lbs_ft.toFixed(2)} (${esc(row.governingLateral)})</td>
        <td>${Number.isFinite(row.anchor_lbs_ft) ? `${over}${row.anchor_lbs_ft.toFixed(2)} (${esc(row.governingAnchor)})` : '–'}</td>
        <td>${over}${row.resultant_lbs_ft.toFixed(2)} (${esc(row.governingResultant)})</td>
        ${limited ? `<td class="status-badge ${row.weightMissing ? 'result-na' : row.utilization > 1 ? 'result-fail' : verdict(row) === 'OK' ? 'result-ok' : 'result-na'}">${row.weightMissing ? `${over}${(row.utilization * 100).toFixed(1)}%, weight missing` : `${(row.utilization * 100).toFixed(1)}% ${verdict(row)}`}</td>` : ''}</tr>`;
    }).join('');
    const missing = (loads || []).filter(row => row.load.missing.length).map(row => `<li>${esc(row.tray_id)}: ${esc(missingWeightMessage(row.load))}</li>`);
    const empty = loads ? trayCountSentence(loads) : '';
    scheduleDiv.innerHTML = `
      ${studyAnswerHtml('structuralCombinations', result)}${combinationBars(result)}
      <section class="card" aria-label="Every tray">
        <h2>Every tray, ${esc(result.designMethod)}</h2>
        <div class="table-responsive"><table class="result-table" aria-label="Schedule combined load results">
          <thead><tr><th scope="col">Tray ID</th><th scope="col" data-base-unit="in">Width (in)</th><th scope="col" data-base-unit="in">Side height (in)</th><th scope="col">Cables</th><th scope="col" data-base-unit="lb/ft">Weight (lb/ft)</th><th scope="col" data-base-unit="lbf/ft">Wind W (lb/ft)</th><th scope="col" data-base-unit="lbf/ft">Seismic E (lb/ft)</th>
            <th scope="col" data-base-unit="lbf/ft">Vertical (lb/ft)</th><th scope="col" data-base-unit="lbf/ft">Lateral (lb/ft)</th><th scope="col" data-base-unit="lbf/ft">Lateral, anchor in concrete or masonry (lb/ft)</th><th scope="col" data-base-unit="lbf/ft">Resultant (lb/ft)</th>${limited ? '<th scope="col">Capacity used</th>' : ''}</tr></thead>
          <tbody>${rows}</tbody>
        </table></div>
        ${empty ? `<p class="alert warning">${esc(empty)}</p>` : ''}
        ${missing.length ? `<h3>Cable weights to enter</h3><ul>${missing.join('')}</ul>` : ''}
        <p class="field-hint">The combination that governs is in brackets. The weight includes an estimated ladder tray (add solid bottoms and covers yourself).
          Cable weights are the entered ones, or published 600 V copper cable weights by conductor count and size. Height, roof, span and snow are the same for every tray.
          ${windOnWidth(result) ? OLD_WIND_NOTE : SCHEDULE_SIDE_NOTE}</p>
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

  const sketch = followUnits(createInputSketch({ host: byId('combo-sketch'), ...combinationsSketch }));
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
  WITH_DEFAULT.forEach(key => { if (!taken[key]) tagDefault(key); });
  updateMode();
  updateHints();
  sketch.refresh();

  document.addEventListener('input', updateHints);
  calcBtn.addEventListener('click', () => calculate(failBeside, { save: 'now' }));
  scheduleBtn.addEventListener('click', () => evaluateSchedule(failBeside, { save: 'now' }));
  recalculateOnInput({ regions: ['results'], run: ['calc-btn'], recalculate: calculate });
  recalculateOnInput({ regions: ['schedule-results'], run: ['schedule-btn'], recalculate: evaluateSchedule });
});
