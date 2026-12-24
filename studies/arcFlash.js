import { runArcFlash } from '../analysis/arcFlash.mjs';
import { getItem, getOneLine, getStudies, getStudyAssessments, captureStudyRunContext, assertStudyRunContextCurrent, saveStudyResult, setItem } from '../dataStore.mjs';
import { isStudyResultCurrent } from '../analysis/studyResultContext.mjs';
import { staleResultWords } from '../analysis/studyResultReadiness.mjs';
import { getProjectState } from '../projectStorage.js';
import { generateArcFlashReport } from '../reports/arcFlashReport.mjs';
import { arcFlashBarRows, barChartHtml, shareReason, statusLegendHtml } from '../src/components/resultViz.mjs';
import { describeStudyAnswer } from '../analysis/studyAnswers.mjs';
import '../analysis/answers/network.mjs';
import { tidyNumber } from '../analysis/answerModel.mjs';
import { mountChart } from '../src/components/chartKit.mjs';
import { createInputSketch } from '../src/components/inputSketch.mjs';
import { renderAnswer } from '../src/components/answerStrip.mjs';
import { energyTimeChart } from '../src/quick-network/arcCharts.mjs';
import { mountPlaceDetail } from '../src/quick-network/placeDetail.js';
import { drawArcSide } from '../src/quick-network/quickSketches.mjs';
import { h } from '../src/components/svgKit.mjs';
import { formatMeasure } from '../src/units/unitLayer.mjs';
import { escapeHtml } from '../src/htmlSafety.mjs';
import { projectLine } from './projectLine.mjs';
import { assessArcFlashResultPlausibility } from '../analysis/arcFlashResultUnits.mjs';
import { withOpenPlaceNotes } from '../analysis/openDevicePlaces.mjs';
import {
  arcFlashPlaceInputs,
  arcFlashReadinessLabel,
  arcFlashResultEntries,
  formatArcFlashClearingBasis,
  isArcFlashLabelEligible,
  missingArcFlashInputs,
  summarizeArcFlashResults,
} from './arcFlashReadiness.mjs';

function projectComponents() {
  const sheets = getOneLine()?.sheets;
  return Array.isArray(sheets)
    ? sheets.flatMap(sheet => Array.isArray(sheet?.components) ? sheet.components : [])
      .filter(component => component && component.type !== 'annotation' && component.type !== 'dimension')
    : [];
}

/** The maximum arc duration is a project setting, so the One-Line's study run uses it too. */
function bindMaximumArcDuration() {
  const input = document.getElementById('arcflash-max-duration');
  if (!input) return;
  input.value = getItem('studySettings', null)?.arcFlash?.maxArcDurationS ?? '';
  input.addEventListener('change', () => {
    const seconds = Number(input.value);
    if (!(seconds > 0)) input.value = '';
    const settings = getItem('studySettings', null) || {};
    setItem('studySettings', { ...settings, arcFlash: { ...settings.arcFlash, maxArcDurationS: seconds > 0 ? seconds : null } });
  });
}

export async function runArcFlashStudy() {
  if (!projectComponents().length) throw new Error('The active project One-Line has no components to analyze.');
  const runContext = captureStudyRunContext('arcFlash', {
    inputs: { oneLine: projectComponents() },
    options: { maxArcDurationS: getItem('studySettings', null)?.arcFlash?.maxArcDurationS ?? null },
    assumptions: ['Arc-flash incident energy is evaluated from the active One-Line fault and protective-device inputs.'],
  });
  const results = await runArcFlash();
  assertStudyRunContextCurrent(runContext);
  try {
    // Nothing is saved when no location could be worked out and an earlier usable study is there.
    if (!saveStudyResult('arcFlash', results, runContext)) {
      return { ...results, persisted: false, persistenceWarning: 'Not saved. This run gave no usable result, so the last saved study was kept.' };
    }
    return { ...results, persisted: true };
  } catch (error) {
    return {
      ...results,
      persisted: false,
      persistenceWarning: `Study was calculated but not saved: ${error.message || error}`,
    };
  }
}

/**
 * Chart readiness for one location. A bar only carries a PPE pass/review/fail
 * badge when its result is current and label-ready; otherwise it shows why not.
 * A boundary that contradicts the incident energy is marked invalid and is
 * excluded from the headline KPIs.
 */
function arcFlashChartReadiness(result, { stale = false } = {}) {
  const plausibility = assessArcFlashResultPlausibility(result);
  if (!plausibility.plausible) return { ready: false, badge: 'Invalid', reason: plausibility.reason, invalid: true };
  if (stale) return { ready: false, badge: staleResultWords(getStudyAssessments().arcFlash).headline, reason: 'Run the study again before you rely on it' };
  if (!isArcFlashLabelEligible(result)) return { ready: false, badge: 'Not label-ready', reason: arcFlashReadinessLabel(result) };
  return { ready: true };
}

function renderArcFlashChart(entries, { stale = false } = {}) {
  const chart = document.getElementById('arcflash-chart');
  if (!chart) return;
  const states = new Map(entries.map(([id, result]) => [id, arcFlashChartReadiness(result, { stale })]));
  const rows = arcFlashBarRows(entries, { readiness: id => states.get(id) }).map(row => {
    const state = states.get(row.id);
    return state?.invalid
      ? { ...row, valueLabel: `${row.value.toFixed(2)} cal/cm² · Invalid result`, note: state.reason, invalid: true }
      : row;
  }).map(row => {
    // The bar says the energy. What it asks of the clothing stands with the boundary, once the place is chosen.
    const [energy, ...need] = row.valueLabel.split(' · ');
    return row.invalid || !need.length ? row : { ...row, valueLabel: energy, note: [need.join(' · '), row.note].filter(Boolean).join(' · '), ...(row.rest !== undefined ? { rest: [need.join(' · '), row.rest].filter(Boolean).join(' · ') } : {}) };
  });
  if (!rows.length) {
    chart.innerHTML = '';
    return;
  }
  const invalidCount = rows.filter(row => row.invalid).length;
  const shown = shareReason(rows);
  chart.innerHTML = `<h3 class="study-chart__title">Incident energy by equipment</h3>
  ${shown.why ? `<p>${escapeHtml(shown.why)}${stale ? '' : ' What is missing is listed below.'}</p>` : ''}
  ${barChartHtml(shown.rows, { unit: 'cal/cm²', ariaLabel: 'Incident energy by equipment' })}
  ${shown.why ? '' : statusLegendHtml()}
  ${invalidCount ? `<p class="field-hint">${invalidCount} ${invalidCount === 1 ? "result contradicts itself" : "results contradict themselves"} and can’t be used. Check the units of the boundary.</p>` : ""}
  <p class="field-hint">Press a place to see it closer. The upright line is 40 cal/cm², above which energized work is generally not permitted. Below that, clothing and PPE need an arc rating of at least the energy. These are ratings for the energy method of NFPA 70E, not PPE categories.</p>`;
}

/** @param {string[]} places @param {number} total */
const placesText = (places, total) => places.length === total && total > 3 ? `At all ${total} places`
  : `${places.length === 1 ? 'At' : `${places.length} places:`} ${places.slice(0, 6).join(', ')}${places.length > 6 ? ` and ${places.length - 6} more` : ''}`;

/** The inputs that are missing, each once with the places that need it. */
function renderMissing(results, scope) {
  const host = document.getElementById('arcflash-missing');
  if (!host) return;
  const missing = missingArcFlashInputs(results, scope);
  host.hidden = !missing.length;
  host.innerHTML = missing.length ? `<h3 class="study-chart__title">What is missing</h3><ul>${missing.map(({ input, places }) => `<li>${escapeHtml(input)} <span class="field-hint">${escapeHtml(placesText(places, Object.keys(results).length))}.</span></li>`).join('')}</ul><p><a href="oneline.html">Enter them on the One-Line</a></p>` : '';
}

let placeDetail = null;
let sideSketch = null;

/** The side view at the width of the page. Wider than the drawing needs, it grows with its words instead of leaving a gap. */
function drawLargeArcSide(values, { width }) {
  const scale = Math.min(1.4, Math.max(1, width / 560));
  const drawn = drawArcSide(values, { width: width / scale });
  return { ...drawn, height: drawn.height * scale, parts: [h('g', { transform: `scale(${scale})` }, drawn.parts)] };
}

/** The chosen place in large: its energy with how far to trust it, the clothing, the boundary and what they rest on. */
function renderHeadline([id, result], stale) {
  const host = document.getElementById('arcflash-headline');
  if (!host) return;
  const tag = result.equipmentTag || id;
  const energy = result.incidentEnergy;
  const inputs = arcFlashPlaceInputs(result);
  const assessment = getStudyAssessments().arcFlash;
  const chips = [
    stale ? `<span class="chip chip--${assessment?.freshness === 'stale' ? 'old' : 'na'}">${escapeHtml(assessment?.freshness === 'stale' ? 'Old result' : staleResultWords(assessment).headline)}</span>` : '',
    inputs.some(input => input.assumed) ? '<span class="chip">Rests on assumed inputs</span>' : '',
    energy > 40 ? '<span class="chip chip--fail">Above 40 cal/cm²</span>' : '',
  ].join('');
  const shown = input => (input.unit === 'mm' && input.key === 'distance' ? formatMeasure(input.value / 25.4, 'in', { digits: 0 }) : `${tidyNumber(input.value, input.unit === 's' ? 3 : 0)} ${input.unit}`);
  host.hidden = false;
  host.innerHTML = `<h2>Incident energy at ${escapeHtml(tag)}</h2>
    <p class="arcflash-headline__number${stale ? ' arcflash-headline__number--old' : ''}">${energy.toFixed(energy < 10 ? 2 : 1)}<small> cal/cm²</small></p>
    <div class="arcflash-headline__track${stale || inputs.some(input => input.assumed) ? ' arcflash-headline__track--open' : ''}" aria-hidden="true"><i><b style="width:${Math.min(100, energy / 0.4).toFixed(1)}%"></b></i><div><span>0</span><span>40, generally no energized work above</span></div></div>
    <p class="arcflash-headline__chips">${chips}</p>
    <dl class="arcflash-headline__pair">
      <div><dt>Clothing and PPE</dt><dd>${energy <= 1.2 ? 'Under 1.2' : `≥ ${(Math.ceil(energy * 10 - 1e-6) / 10).toFixed(1)}`}<small>${energy <= 1.2 ? 'cal/cm², the burn threshold' : 'cal/cm² arc rating'}</small></dd></div>
      <div><dt>Boundary</dt><dd>${escapeHtml(formatMeasure(result.boundary / 304.8, 'ft', { digits: 1 }))}<small>from the arc, for everyone</small></dd></div>
    </dl>
    ${inputs.length ? '<h3>It rests on these inputs</h3>' : ''}
    <dl class="sleek-rows">${inputs.map(input => `<div><dt>${escapeHtml(input.label)}</dt><dd>${escapeHtml(shown(input))}${input.assumed ? ' <em class="assumed">assumed</em>' : ''}</dd></div>`).join('')}</dl>`;
}

/** Each bar is also the way to its place. */
function linkBars(chosen) {
  document.querySelectorAll('#arcflash-chart .viz-bar[data-row]').forEach(bar => {
    const label = bar.querySelector('.viz-bar__label');
    if (label && !label.querySelector('button')) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'arcflash-pick';
      button.textContent = label.textContent;
      label.replaceChildren(button);
    }
    bar.classList.toggle('is-chosen', bar.dataset.row === chosen);
    label?.querySelector('button')?.setAttribute('aria-pressed', String(bar.dataset.row === chosen));
  });
}
/** One place looked at closer: where people can stand, and what a faster trip would do. */
function renderPlace(entries, stale, worst = '') {
  const host = document.getElementById('arcflash-place');
  if (!host) return;
  host.classList.toggle('is-outdated', stale);
  placeDetail ??= mountPlaceDetail({
    host, title: 'One place looked at closer', label: 'Place',
    draw: ([id, result], body) => {
      renderHeadline([id, result], host.classList.contains('is-outdated'));
      linkBars(id);
      body.innerHTML = '<div class="quick-place__two"><div data-side></div><div data-curve></div></div>';
      const used = result.calculationInputs || {};
      const given = (label, value, unit = '') => ({ label, unit, value: value ?? '', href: 'oneline.html', choice: typeof value === 'string' });
      sideSketch?.destroy();
      sideSketch = createInputSketch({
        host: body.querySelector('[data-side]'), title: `The arc at ${result.equipmentTag || 'this place'} from the side`, draw: drawLargeArcSide, maxWidth: 1100,
        fields: {
          workingDistanceMm: { ...given('Working distance', used.workingDistanceMM / 25.4), text: value => formatMeasure(Number(value), 'in', { digits: 0 }) },
          gapMm: given('Gap between conductors', used.gapMM, 'mm'), electrodes: given('How the conductors lie', String(used.electrodeConfiguration || '')), heightMm: given('Enclosure height', used.boxHeightMM, 'mm'),
          boundary: { label: 'Arc flash boundary', optional: true, value: result.boundary > 0 ? result.boundary / 25.4 : '' },
          boundaryText: { label: 'Arc flash boundary', optional: true, choice: true, value: formatMeasure(result.boundary / 304.8, 'ft', { digits: 1 }) },
          energy: { label: 'Energy at the worker', optional: true, choice: true, value: `${tidyNumber(result.incidentEnergy, 1)} cal/cm²` },
        },
      });
      const model = energyTimeChart(result);
      if (model) mountChart(body.querySelector('[data-curve]'), model, { heading: 'h4' });
      else body.querySelector('[data-curve]').innerHTML = '<p class="field-hint">Several devices clear this arc one after another, so its energy doesn’t follow a single clearing time.</p>';
    },
  });
  const usable = entries.filter(([, result]) => result.incidentEnergy > 0 && result.calculationInputs?.workingDistanceMM > 0 && assessArcFlashResultPlausibility(result).plausible).sort((a, b) => b[1].incidentEnergy - a[1].incidentEnergy || Number(b[1].equipmentTag === worst) - Number(a[1].equipmentTag === worst));
  const headline = document.getElementById('arcflash-headline');
  // An older result without its inputs can't be drawn, but its number still leads the page.
  const [highest] = entries.filter(([, result]) => result.incidentEnergy > 0 && assessArcFlashResultPlausibility(result).plausible).sort((a, b) => b[1].incidentEnergy - a[1].incidentEnergy);
  if (!usable.length && highest) renderHeadline(highest, stale);
  else if (headline && !usable.length) headline.hidden = true;
  placeDetail.show(usable.map(entry => ({ value: entry[0], label: entry[1].equipmentTag || entry[0], entry })));
}

/** A press on a bar chooses its place, as the list over the drawing does. */
function chooseFromBars(event) {
  const bar = event.target.closest?.('.viz-bar[data-row]');
  const select = document.getElementById('arcflash-place-choice');
  if (!bar || !select || ![...select.options].some(option => option.value === bar.dataset.row)) return;
  select.value = bar.dataset.row;
  select.dispatchEvent(new Event('change'));
}

function renderResults(results, scope = 'project', { stale = false } = {}) {
  // An out of date result may be of another switch position, so nothing is said about it.
  const entries = stale ? arcFlashResultEntries(results, scope) : withOpenPlaceNotes(arcFlashResultEntries(results, scope), projectComponents(), 'incident energy');
  const table = document.getElementById('arcflash-results-table');
  const tbody = table?.querySelector('tbody');
  const summary = document.getElementById('arcflash-summary');
  const details = document.getElementById('arcflash-details');
  const output = document.getElementById('arcflash-output');
  if (!table || !tbody || !summary || !details || !output) return;
  tbody.innerHTML = '';
  entries.forEach(([id, result]) => {
    const row = document.createElement('tr');
    const finite = value => typeof value === 'number' && Number.isFinite(value);
    const plausibility = assessArcFlashResultPlausibility(result);
    const incidentEnergy = finite(result.incidentEnergy) ? `${result.incidentEnergy.toFixed(2)} cal/cm²` : 'Not evaluated';
    const minimumRating = finite(result.minimumArcRatingCalCm2) ? result.minimumArcRatingCalCm2 : null;
    const boundary = !plausibility.plausible
      ? 'Invalid - check boundary units'
      : finite(result.boundary) ? `${result.boundary.toFixed(0)} mm (${(result.boundary / 304.8).toFixed(1)} ft)` : 'Not evaluated';
    const clearingTimeText = finite(result.clearingTime) ? `${result.clearingTime.toFixed(3)} s` : 'Not evaluated';
    [
      result.equipmentTag || id,
      incidentEnergy,
      minimumRating == null ? 'Not evaluated' : minimumRating > 0 ? `≥ ${minimumRating.toFixed(2)} cal/cm²` : 'Below 1.2 cal/cm² threshold',
      boundary,
    ].forEach(value => {
      const cell = document.createElement('td');
      cell.textContent = value;
      row.appendChild(cell);
    });
    if (result.openDeviceNote) {
      const note = document.createElement('small');
      note.className = 'field-hint';
      note.textContent = result.openDeviceNote;
      row.firstElementChild.append(document.createElement('br'), note);
    }
    const clearingCell = document.createElement('td');
    clearingCell.className = 'arcflash-clearing-basis';
    const clearingTime = document.createElement('span');
    clearingTime.textContent = clearingTimeText;
    const clearingBasis = document.createElement('small');
    clearingBasis.textContent = formatArcFlashClearingBasis(result);
    clearingCell.append(clearingTime, clearingBasis);
    row.appendChild(clearingCell);

    const readinessCell = document.createElement('td');
    const readiness = document.createElement('span');
    readiness.className = `arcflash-readiness-pill${isArcFlashLabelEligible(result) ? ' arcflash-readiness-pill--ready' : ''}`;
    readiness.textContent = arcFlashReadinessLabel(result);
    readinessCell.appendChild(readiness);
    if (!plausibility.plausible) {
      const note = document.createElement('div');
      note.className = 'arcflash-readiness-note';
      note.textContent = plausibility.reason;
      readinessCell.appendChild(note);
    }
    if (Array.isArray(result.requiredInputs) && result.requiredInputs.length) {
      const note = document.createElement('div');
      note.className = 'arcflash-readiness-note';
      note.textContent = `${result.requiredInputs.length} required input(s), listed under What is missing`;
      readinessCell.appendChild(note);
    }
    row.appendChild(readinessCell);
    tbody.appendChild(row);
  });
  const readiness = summarizeArcFlashResults(results, scope);
  summary.innerHTML = '<div id="arcflash-answer" data-units-text="ft"></div><p class="field-hint"></p>';
  const answer = describeStudyAnswer('arcFlash', Object.fromEntries(entries), { components: projectComponents(), ...(stale ? { assessment: getStudyAssessments().arcFlash } : {}) });
  renderAnswer(summary.firstElementChild, answer, { heading: 'h3' });
  summary.lastElementChild.textContent = readiness.summary;
  summary.hidden = false;
  renderArcFlashChart(entries, { stale });
  renderPlace(entries, stale, answer?.worst?.item);
  renderMissing(results, scope);
  table.hidden = entries.length === 0;
  details.hidden = false;
  output.textContent = JSON.stringify(Object.fromEntries(entries), null, 2);
}

function renderReadiness(results = null, options = {}) {
  const readiness = summarizeArcFlashResults(results || {});
  const panel = document.getElementById('arcflash-readiness');
  const title = document.getElementById('arcflash-readiness-title');
  const summary = document.getElementById('arcflash-readiness-summary');
  if (!panel || !title || !summary) return readiness;

  const status = options.stale ? 'stale' : readiness.status;
  const stale = staleResultWords(getStudyAssessments().arcFlash);
  panel.dataset.status = status;
  title.textContent = options.title || (options.stale ? stale.headline : readiness.title);
  summary.textContent = options.summary || (options.stale
    ? `${stale.why} Run the study again before you rely on the draft report or labels.`
    : readiness.summary);
  const metrics = {
    'arcflash-metric-locations': readiness.total,
    'arcflash-metric-eligible': readiness.labelEligible,
    'arcflash-metric-incomplete': readiness.total - readiness.labelEligible,
    'arcflash-metric-range': readiness.outsideModelRange,
  };
  Object.entries(metrics).forEach(([id, value]) => {
    const element = document.getElementById(id);
    if (element) element.textContent = String(value);
  });
  return readiness;
}

function populateScope() {
  const select = document.getElementById('arcflash-scope');
  if (!select) return;
  projectComponents().forEach(component => {
    const option = document.createElement('option');
    option.value = component.id;
    option.textContent = component.label || component.ref || component.id;
    select.appendChild(option);
  });
}

function initializeArcFlashPage() {
    const form = document.getElementById('arcflash-form');
    const scope = document.getElementById('arcflash-scope');
    const status = document.getElementById('arcflash-status');
    const exportButton = document.getElementById('arcflash-export-btn');
    const projectContext = document.getElementById('study-project-context');
    const runButton = form?.querySelector('button[type="submit"]');
    let latestResults = getStudies()?.arcFlash || null;
    let latestStale = false;

    populateScope();
    bindMaximumArcDuration();
    document.getElementById('arcflash-chart')?.addEventListener('click', chooseFromBars);
    const componentCount = projectComponents().length;
    if (projectContext) projectContext.textContent = projectLine(getProjectState()?.name, componentCount);
    if (runButton) runButton.disabled = componentCount === 0;

    if (!componentCount) {
      renderReadiness(null, {
        title: 'Add equipment to the One-Line to begin',
        summary: 'Arc Flash needs connected project equipment and source/impedance data before it can calculate fault current and incident energy.',
      });
      if (status) status.textContent = 'Study blocked: the active project One-Line has no components to analyze.';
    } else if (latestResults && arcFlashResultEntries(latestResults).length) {
      const assessment = getStudyAssessments().arcFlash;
      // A result with missing inputs is not out of date. The page says which locations need more.
      const stale = assessment?.freshness !== 'current';
      latestStale = stale;
      renderResults(latestResults, scope?.value || 'project', { stale });
      renderReadiness(latestResults, { stale });
      if (exportButton) exportButton.disabled = !isStudyResultCurrent(assessment);
      if (status) {
        status.textContent = stale
          ? `${staleResultWords(assessment).text} Run the study again before you export it.`
          : isStudyResultCurrent(assessment)
            ? 'Current saved results loaded. Review required inputs and engineer-review status before export.'
            : 'Saved results loaded. They match the project, but some locations need more input before export.';
      }
    } else {
      renderReadiness();
    }

    form?.addEventListener('submit', async event => {
      event.preventDefault();
      if (status) status.textContent = 'Running IEEE 1584 analysis...';
      try {
        latestResults = await runArcFlashStudy();
        latestStale = false;
        renderResults(latestResults, scope?.value || 'project');
        const readiness = renderReadiness(latestResults);
        if (exportButton) exportButton.disabled = readiness.total === 0;
        if (status) {
          status.textContent = latestResults.persisted === false
            ? latestResults.persistenceWarning
            : readiness.labelEligible < readiness.total
            ? `Study saved. ${readiness.total - readiness.labelEligible} location(s) need input confirmation; only eligible label drafts will export.`
            : 'Study saved. Results are calculation-complete; engineer review is still required before field use.';
        }
      } catch (error) {
        if (status) status.textContent = `Study blocked: ${error.message}`;
        const output = document.getElementById('arcflash-output');
        if (output) output.textContent = JSON.stringify({ error: error.message }, null, 2);
      }
    });
    scope?.addEventListener('change', () => {
      if (latestResults) renderResults(latestResults, scope.value, { stale: latestStale });
    });
    exportButton?.addEventListener('click', () => {
      if (!latestResults) return;
      const noted = latestStale ? latestResults : { ...latestResults, ...Object.fromEntries(withOpenPlaceNotes(arcFlashResultEntries(latestResults, 'project'), projectComponents(), 'incident energy')) };
      const exportSummary = generateArcFlashReport(noted, { assessment: getStudyAssessments().arcFlash, scope: scope?.value || 'project' });
      if (status) {
        status.textContent = exportSummary?.omittedLabelCount
          ? `Draft report exported; ${exportSummary.omittedLabelCount} incomplete label draft(s) were withheld.`
          : 'Draft report and calculation-complete label drafts exported. Engineer review is required before field use.';
      }
    });
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initializeArcFlashPage, { once: true });
  } else {
    initializeArcFlashPage();
  }
}
