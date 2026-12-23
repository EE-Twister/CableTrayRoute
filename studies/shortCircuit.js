import { prefaultFactor, runShortCircuit } from '../analysis/shortCircuit.mjs';
import { enteredInterruptingRatingKA } from '../analysis/equipmentRatings.mjs';
import { interruptingDuty } from '../analysis/interruptingDuty.mjs';
import { getOneLine, getCables, getStudies, getStudyAssessments, captureStudyRunContext, assertStudyRunContextCurrent, saveStudyResult, getProjectInputFingerprint, getSiteData, getItem, setItem } from '../dataStore.mjs';
import { siteValue } from '../analysis/siteData.mjs';
import { getProjectState } from '../projectStorage.js';
import { downloadPDF } from '../reports/reporting.mjs';
import { barChartHtml, shareReason, shortCircuitBarRows, statusLegendHtml } from '../src/components/resultViz.mjs';
import { loadReferencedProtectiveDevices } from '../src/protectiveDevices/calculationCatalog.mjs';
import { studyExportMetadata } from '../analysis/studyExportMetadata.mjs';
import { isStudyResultCurrent } from '../analysis/studyResultContext.mjs';
import { describeStudyChanges } from '../analysis/studyChanges.mjs';
import { buildShortCircuitExportTable, groundFaultNote, shortCircuitInputQuality as inputQuality } from './shortCircuitExportTable.mjs';
import { escapeHtml } from '../src/htmlSafety.mjs';
import { projectLine } from './projectLine.mjs';
import { faultResultRows } from '../analysis/transformerFaultSides.mjs';
import { withOpenPlaceNotes } from '../analysis/openDevicePlaces.mjs';
import { describeWhereSaved } from '../src/saveShownStudy.mjs';
import { describeStudyAnswer } from '../analysis/studyAnswers.mjs';
import '../analysis/answers/network.mjs';
import { tidyNumber } from '../analysis/answerModel.mjs';
import { whatSetsTheFault } from '../analysis/answers/quickNetworkAnswers.mjs';
import { renderAnswer } from '../src/components/answerStrip.mjs';
import { shareChart } from '../src/quick-network/shareChart.mjs';
import { mountPlaceDetail } from '../src/quick-network/placeDetail.js';
import { mountChart } from '../src/components/chartKit.mjs';

function projectComponents() {
  const sheets = getOneLine()?.sheets;
  return Array.isArray(sheets) ? sheets.flatMap(sheet => Array.isArray(sheet?.components) ? sheet.components : []) : [];
}

function buildModel() {
  return { buses: projectComponents(), cables: getCables() };
}

function resultEntries(results = {}, scope = 'project') {
  if (!results || typeof results !== 'object' || Array.isArray(results)) return [];
  return Object.entries(results).filter(([id, result]) => {
    if (!result || typeof result !== 'object' || !Object.prototype.hasOwnProperty.call(result, 'threePhaseKA')) return false;
    return scope === 'project' || id === scope;
  });
}

/** The results with a word on each place behind an open device. An out of date result may be of another switch position. */
function shownEntries(results, scope, freshness) {
  const entries = resultEntries(results, scope);
  return freshness === 'stale' ? entries : withOpenPlaceNotes(entries, projectComponents());
}

function summaryResult(results = {}) {
  if (!results || typeof results !== 'object' || Array.isArray(results)) return null;
  const availableRaw = results.availableFaultKa ?? results.availableFaultKA ?? results.faultCurrentKA ?? results.faultKa;
  const availableFaultKa = availableRaw === null || availableRaw === undefined || availableRaw === '' ? NaN : Number(availableRaw);
  const status = String(results.status || '').trim();
  const updatedAt = results.updatedAt || results.generatedAt || results._meta?.updatedAt || null;
  if (!Number.isFinite(availableFaultKa) && !status && !updatedAt) return null;
  return {
    status: status || 'Saved',
    availableFaultKa: Number.isFinite(availableFaultKa) ? availableFaultKa : null,
    updatedAt
  };
}

function resultTimestamp(results = {}) {
  return results?.updatedAt || results?.generatedAt || results?._meta?.updatedAt || null;
}

function reviewableResults(results = {}) {
  return resultEntries(results).length > 0 || Boolean(summaryResult(results));
}

function resultHistory(results = {}) {
  return Array.isArray(results?._meta?.history) ? results._meta.history : [];
}

function summarizeForHistory(results = {}) {
  const entries = resultEntries(results);
  const summary = summaryResult(results);
  if (!entries.length && !summary) return null;
  const evaluatedThreePhase = entries
    .map(([, result]) => result.threePhaseKA === null || result.threePhaseKA === undefined || result.threePhaseKA === ''
      ? NaN
      : Number(result.threePhaseKA))
    .filter(value => Number.isFinite(value));
  return {
    updatedAt: resultTimestamp(results),
    method: entries[0]?.[1]?.method || results?._meta?.method || null,
    locations: entries.length,
    availableFaultKa: summary?.availableFaultKa ?? (evaluatedThreePhase.length ? Math.max(...evaluatedThreePhase) : null),
    inputFingerprint: results?._meta?.inputFingerprint || null,
    buses: entries.map(([id, result]) => ({
      id,
      equipmentTag: result.equipmentTag || id,
      threePhaseKA: finiteNullableNumber(result.threePhaseKA),
      lineToGroundKA: finiteNullableNumber(result.lineToGroundKA),
      lineToLineKA: finiteNullableNumber(result.lineToLineKA)
    }))
  };
}

/** The page's one verdict on the shown result, from the same assessment that every other page uses. */
export function getShortCircuitFreshness(assessment) {
  const freshness = ['current', 'stale'].includes(assessment?.freshness) ? assessment.freshness : 'unknown';
  const status = freshness === 'current' && !isStudyResultCurrent(assessment) ? 'incomplete' : freshness;
  const { headline, first, moreText } = describeStudyChanges(assessment ? { ...assessment, present: true } : { present: true });
  const detail = status === 'current' ? 'Nothing this study reads has changed since the run.'
    : status === 'incomplete' ? 'The results match the project, but some locations need more input. The Input quality column names them.'
      : [...first, moreText, 'Run the study again before you rely on these values.'].filter(Boolean).join(' ');
  return { status, usable: freshness === 'current', label: headline, detail };
}

export function buildShortCircuitComparison(results = {}) {
  const previous = resultHistory(results)[0] || null;
  const currentEntries = resultEntries(results);
  const previousBuses = Array.isArray(previous?.buses) ? previous.buses : [];
  const currentByTag = new Map(currentEntries.map(([id, result]) => [String(result.equipmentTag || id), result]));
  const previousByTag = new Map(previousBuses.map(result => [String(result.equipmentTag || result.id), result]));
  const tags = [...new Set([...currentByTag.keys(), ...previousByTag.keys()])];
  return {
    previous,
    rows: tags.map(tag => {
      const current = currentByTag.get(tag);
      const prior = previousByTag.get(tag);
      const currentKa = current ? finiteNullableNumber(current.threePhaseKA) : null;
      const previousKa = prior ? finiteNullableNumber(prior.threePhaseKA) : null;
      return {
        tag,
        currentKa: Number.isFinite(currentKa) ? currentKa : null,
        previousKa: Number.isFinite(previousKa) ? previousKa : null,
        deltaKa: Number.isFinite(currentKa) && Number.isFinite(previousKa) ? currentKa - previousKa : null
      };
    })
  };
}

export function formatKA(value) {
  const number = finiteNullableNumber(value);
  return Number.isFinite(number) ? number.toFixed(2) : 'Unevaluated';
}

function finiteNullableNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

/** The voltage before the fault is a project setting, so the One-Line's study run uses it too. */
function bindPrefaultFactor() {
  const input = document.getElementById('shortcircuit-prefault-factor');
  if (!input) return;
  input.value = getItem('studySettings', null)?.shortCircuit?.prefaultFactor ?? '';
  input.addEventListener('change', () => {
    const entered = input.value.trim() === '' ? null : Number(input.value);
    const factor = entered !== null && prefaultFactor(entered) === entered ? entered : null;
    if (factor === null) input.value = '';
    const settings = getItem('studySettings', null) || {};
    setItem('studySettings', { ...settings, shortCircuit: { ...settings.shortCircuit, prefaultFactor: factor } });
  });
}

export async function runShortCircuitStudy(input = {}) {
  const opts = { prefaultFactor: getItem('studySettings', null)?.shortCircuit?.prefaultFactor ?? null, ...input };
  const model = buildModel();
  if (!model.buses.length) throw new Error('The active project One-Line has no components to analyze.');
  const runContext = captureStudyRunContext('shortCircuit', {
    inputs: opts,
    options: opts,
    assumptions: ['The selected short-circuit method and protective-device catalog are evaluated against the active One-Line model.'],
  });
  const deviceCatalog = await loadReferencedProtectiveDevices(model);
  assertStudyRunContextCurrent(runContext);
  const results = runShortCircuit(model, { siteFrequencyHz: siteValue(getSiteData(), 'frequencyHz'), ...opts, deviceCatalog });
  const studies = getStudies();
  const previous = summarizeForHistory(studies.shortCircuit);
  const existingHistory = resultHistory(studies.shortCircuit);
  results._meta = {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    method: opts.method || 'ANSI',
    inputFingerprint: getProjectInputFingerprint(),
    modelCounts: { components: model.buses.length, cables: model.cables.length },
    history: [previous, ...existingHistory].filter(Boolean).slice(0, 5)
  };
  // Nothing is saved when no location could be worked out and an earlier usable study is there.
  if (!saveStudyResult('shortCircuit', results, runContext)) results._meta.keptSavedStudy = true;
  return results;
}

/**
 * Export the saved short-circuit study as a PDF. Resolves true only after the
 * PDF was generated and handed to the browser, false otherwise.
 */
export async function exportShortCircuitReport(results = {}) {
  const lifecycle = studyExportMetadata(results, { assessment: getStudyAssessments().shortCircuit });
  const entries = shownEntries(results, 'project', lifecycle.freshness);
  const summary = summaryResult(results);
  if (!entries.length && !summary) return false;
  if (!entries.length) {
    return downloadPDF('Short Circuit Saved Result', ['status', 'availableFaultKa', 'updatedAt', 'freshness', 'eligibility', 'calculationVersion', 'calculatedAt', 'provenance'], [{
      status: summary.status,
      availableFaultKa: summary.availableFaultKa,
      updatedAt: summary.updatedAt || '',
      freshness: lifecycle.freshness,
      eligibility: lifecycle.resultEligibility,
      calculationVersion: lifecycle.calculationVersion,
      calculatedAt: lifecycle.calculatedAt,
      provenance: lifecycle.provenance,
    }], 'shortcircuit.pdf');
  }
  const { title, headers, rows } = buildShortCircuitExportTable(entries, lifecycle);
  return downloadPDF(title, headers, rows, 'shortcircuit.pdf');
}

// A bar only carries a pass/review/fail verdict when its result is current and
// its inputs are complete; otherwise it shows why not.
function shortCircuitChartReadiness(result, freshness) {
  if (!freshness.usable) {
    return { ready: false, badge: freshness.label, reason: `${freshness.label}. Run the study again before relying on it` };
  }
  if (result?.calculationStatus === 'incomplete' || (Array.isArray(result?.requiredInputs) && result.requiredInputs.length)) {
    return { ready: false, badge: 'Incomplete', reason: 'Required inputs are missing for this location' };
  }
  return { ready: true };
}

function renderShortCircuitChart(entries, freshness) {
  const chart = document.getElementById('shortcircuit-chart');
  if (!chart) return;
  const ratings = {};
  const rated = new Map();
  projectComponents().forEach(component => {
    const rating = enteredInterruptingRatingKA(component);
    if (component?.id && rating !== null) {
      ratings[component.id] = rating;
      rated.set(component.id, component);
    }
  });
  // Both sides of a transformer have a bar: a rating picked from the low side would be far too low on the high side.
  const rows = shortCircuitBarRows(faultResultRows(entries), ratings, {
    readiness: (id, result) => shortCircuitChartReadiness(result, freshness),
    duty: (id, result, ratingKA) => interruptingDuty(result, { component: rated.get(id), ratingKA })
  });
  if (!rows.length) {
    chart.innerHTML = '';
    return;
  }
  const verdictRows = rows.filter(row => !row.notReady);
  const notReadyCount = rows.length - verdictRows.length;
  const uncheckedCount = verdictRows.filter(row => row.status === 'na').length;
  const ratedCount = verdictRows.filter(row => row.limit).length - uncheckedCount;
  const shown = shareReason(rows);
  chart.innerHTML = `<h3 class="study-chart__title">3-phase fault current by location</h3>
  ${shown.why ? `<p>${escapeHtml(shown.why)}</p>` : ''}
  ${barChartHtml(shown.rows, { unit: 'kA', ariaLabel: '3-phase fault current by location' })}
  ${!shown.why && (ratedCount || uncheckedCount || notReadyCount) ? statusLegendHtml(notReadyCount || uncheckedCount ? ['pass', 'warn', 'fail', 'na'] : undefined) : ''}
  <p class="field-hint">${shown.why ? 'The upright line is the rating entered on the One-Line.' : `Each bar has the color of its verdict. A bar without an entered rating is blue, and its note gives the smallest standard interrupting rating that covers the fault. The upright line is the rating entered on the One-Line.`}</p>`;
}

/** The first peak, which busbars are braced for: ip in an IEC run, the half-cycle crest in an ANSI run. */
const peakKA = result => result.ip ?? result.asymKA;
/** X/R of the fault as solved, from the impedance where the result doesn't state it. */
const solvedXR = ({ asymXR, impedanceProvenance: path }) => asymXR ?? (path?.totalR > 0 ? path.totalX / path.totalR : null);

let placeDetail = null;
/** One place looked at closer: what sets the fault current there. */
function renderPlace(entries, stale) {
  const host = document.getElementById('shortcircuit-place');
  if (!host) return;
  host.classList.toggle('is-outdated', stale);
  placeDetail ??= mountPlaceDetail({
    host, title: 'What sets the fault current at one place', label: 'Place',
    draw: ([, result], body) => {
      const model = shareChart(result, { named: true });
      body.innerHTML = '<p class="quick-place__words"></p><div data-units-text="ft"></div>';
      body.querySelector('p').textContent = model ? whatSetsTheFault(result, { named: true }) : 'The path to this place has no single chain of impedances, so there is nothing to divide up.';
      if (model) mountChart(body.querySelector('div'), model, { heading: 'h4' });
    },
  });
  const usable = entries.filter(([, result]) => finiteNullableNumber(result.threePhaseKA) !== null).sort((a, b) => b[1].threePhaseKA - a[1].threePhaseKA);
  placeDetail.show(usable.map(entry => ({ value: entry[0], label: entry[1].equipmentTag || entry[0], entry })));
}

function renderResults(results, scope = 'project', freshness = getShortCircuitFreshness(getStudyAssessments().shortCircuit)) {
  const entries = shownEntries(results, scope, freshness.status);
  const savedSummary = summaryResult(results);
  const table = document.getElementById('shortcircuit-results-table');
  const tbody = table?.querySelector('tbody');
  const summary = document.getElementById('shortcircuit-summary');
  const details = document.getElementById('shortcircuit-details');
  const output = document.getElementById('shortcircuit-output');
  const freshnessEl = document.getElementById('shortcircuit-freshness');
  const historyDetails = document.getElementById('shortcircuit-history');
  const historySummary = document.getElementById('shortcircuit-history-summary');
  const historyBody = document.getElementById('shortcircuit-history-tbody');
  if (!table || !tbody || !summary || !details || !output) return;

  tbody.innerHTML = '';
  /** What the line-ground currents rest on, each said once under the table. */
  const groundNotes = new Map();
  faultResultRows(entries).forEach(([id, result]) => {
    if (result.lineToGroundNote && !groundNotes.has(result.lineToGroundNote)) groundNotes.set(result.lineToGroundNote, `*${groundNotes.size ? groundNotes.size + 1 : ''}`);
    const row = document.createElement('tr');
    [
      result.equipmentTag || id,
      result.method || 'ANSI',
      Number.isFinite(result.prefaultKV) ? `${tidyNumber(result.prefaultKV, 2)} kV` : '–',
      formatKA(result.threePhaseKA),
      `${formatKA(result.lineToGroundKA)}${groundNotes.get(result.lineToGroundNote) || ''}`,
      formatKA(result.lineToLineKA),
      Number.isFinite(peakKA(result)) ? peakKA(result).toFixed(2) : '–',
      Number.isFinite(solvedXR(result)) ? tidyNumber(solvedXR(result), 1) : '–',
      inputQuality(result)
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
    tbody.appendChild(row);
  });
  let notes = document.getElementById('shortcircuit-ground-notes');
  if (!notes) {
    notes = document.createElement('p');
    notes.id = 'shortcircuit-ground-notes';
    notes.className = 'field-hint';
    table.after(notes);
  }
  notes.textContent = [...groundNotes].map(([note, mark]) => `${mark} ${note}`).join(' ');
  notes.hidden = !groundNotes.size;
  const assumedCount = entries.filter(([, result]) => inputQuality(result) !== 'Complete').length;
  const updatedAt = resultTimestamp(results);
  const updatedLabel = updatedAt ? new Date(updatedAt).toLocaleString() : 'date not recorded';
  const history = resultHistory(results);
  summary.innerHTML = '<div id="shortcircuit-answer"></div><p class="field-hint"></p>';
  const assessment = freshness.usable ? null : getStudyAssessments().shortCircuit;
  renderAnswer(summary.firstElementChild, describeStudyAnswer('shortCircuit', results, { components: projectComponents(), assessment }), { heading: 'h3' });
  summary.lastElementChild.textContent = entries.length
    ? `${entries.length} location(s) calculated; ${assumedCount} location(s) use assumptions or need additional input.${faultResultRows(entries).length > entries.length ? ' A transformer has a row for each side.' : ''} ${groundFaultNote(entries)} Saved ${updatedLabel}.${history.length ? ` ${history.length} previous run(s) retained.` : ''}`
    : `Saved study summary: ${savedSummary?.availableFaultKa != null ? `${savedSummary.availableFaultKa.toFixed(2)} kA available fault current` : savedSummary?.status || 'result available'}; updated ${updatedLabel}. Rerun the study to create bus-by-bus comparison results.`;
  summary.hidden = false;
  if (freshnessEl) {
    // The notice at the top of the page already says that a result is up to date, out of date or not confirmed.
    freshnessEl.hidden = freshness.status !== 'incomplete';
    freshnessEl.className = `study-freshness study-freshness--${freshness.status}`;
    const [label, detail] = ['strong', 'span'].map(tag => document.createElement(tag));
    // The detail holds names from the project.
    label.textContent = freshness.label;
    detail.textContent = freshness.detail;
    freshnessEl.replaceChildren(label, detail);
  }
  const comparison = buildShortCircuitComparison(results);
  if (historyDetails && historySummary && historyBody) {
    historyDetails.hidden = !comparison.previous;
    historySummary.textContent = comparison.previous
      ? `Previous run: ${comparison.previous.updatedAt ? new Date(comparison.previous.updatedAt).toLocaleString() : 'date not recorded'}${comparison.previous.method ? ` · ${comparison.previous.method}` : ''}`
      : '';
    historyBody.innerHTML = comparison.rows.length
      ? comparison.rows.map(row => `<tr>
          <td>${escapeHtml(row.tag)}</td>
          <td>${row.previousKa == null ? 'Not recorded' : row.previousKa.toFixed(2)}</td>
          <td>${row.currentKa == null ? 'Removed' : row.currentKa.toFixed(2)}</td>
          <td class="${row.deltaKa == null ? '' : row.deltaKa > 0 ? 'study-delta-up' : row.deltaKa < 0 ? 'study-delta-down' : ''}">${row.deltaKa == null ? '—' : `${row.deltaKa > 0 ? '+' : ''}${row.deltaKa.toFixed(2)}`}</td>
        </tr>`).join('')
      : '<tr><td colspan="4">The previous run contains a summary only. Run the study again to begin bus-by-bus comparisons.</td></tr>';
  }
  renderShortCircuitChart(entries, freshness);
  renderPlace(entries, freshness.status === 'stale');
  table.hidden = entries.length === 0;
  details.hidden = entries.length === 0;
  if (!entries.length) {
    output.textContent = '';
    return;
  }
  output.textContent = faultResultRows(entries).map(([id, result]) => {
    const provenance = result.impedanceProvenance || {};
    const segments = Array.isArray(provenance.segments) ? provenance.segments : [];
    const lines = [
      `${result.equipmentTag || id}`,
      `  Method: ${result.method || 'ANSI'} · Status=${result.calculationStatus || 'unknown'} · 3-phase=${formatKA(result.threePhaseKA)} kA · line-ground=${formatKA(result.lineToGroundKA)} kA · line-line=${formatKA(result.lineToLineKA)} kA`,
      ...(Number.isFinite(provenance.totalR) && Number.isFinite(provenance.totalX)
        ? [`  Total positive-sequence impedance: R=${provenance.totalR.toFixed(6)} Ω, X=${provenance.totalX.toFixed(6)} Ω`]
        : [])
    ];
    segments.forEach((segment, index) => {
      const source = segment.source ? ` · ${segment.source}` : '';
      const details = [
        segment.conductorSize,
        segment.conductorMaterial,
        segment.lengthFt ? `${segment.lengthFt} ft` : '',
        segment.parallelCount > 1 ? `${segment.parallelCount} parallel` : '',
        segment.conductorTemperatureC ? `${segment.conductorTemperatureC} °C` : ''
      ].filter(Boolean).join(' · ');
      lines.push(
        `  ${index + 1}. ${segment.type}: ${segment.tag || 'Unnamed'}${source}`,
        `     R=${Number(segment.rOhm || 0).toFixed(6)} Ω, X=${Number(segment.xOhm || 0).toFixed(6)} Ω${details ? ` · ${details}` : ''}`
      );
    });
    if (result.openDeviceNote) lines.push(`  ${result.openDeviceNote}`);
    (result.requiredInputs || []).forEach(message => lines.push(`  Required: ${message}`));
    (result.warnings || []).forEach(message => lines.push(`  Assumption: ${message}`));
    if (result.provenance?.prefaultFactor) lines.push(`  Voltage before the fault: ${result.provenance.prefaultFactor} × normal`);
    if (result.provenance?.cableResistance && segments.some(segment => segment.type === 'cable')) lines.push(`  Cables: ${result.provenance.cableResistance}`);
    if (result.lineToGroundNote) lines.push(`  Line-ground: ${result.lineToGroundNote}`);
    return lines.join('\n');
  }).join('\n\n');
}

function populateScope() {
  const select = document.getElementById('shortcircuit-scope');
  if (!select) return;
  projectComponents().forEach(component => {
    const option = document.createElement('option');
    option.value = component.id;
    option.textContent = component.label || component.ref || component.id;
    select.appendChild(option);
  });
}

function initializeShortCircuitPage() {
    const form = document.getElementById('shortcircuit-form');
    const scope = document.getElementById('shortcircuit-scope');
    const status = document.getElementById('shortcircuit-status');
    const exportButton = document.getElementById('shortcircuit-export-btn');
    const projectContext = document.getElementById('study-project-context');
    let latestResults = getStudies()?.shortCircuit || null;

    // A run that could not replace the saved study has no assessment of its own.
    const shownFreshness = () => (latestResults?._meta?.keptSavedStudy
      ? { status: 'incomplete', usable: true, label: 'This run is not saved', detail: 'No fault current could be worked out.' }
      : getShortCircuitFreshness(getStudyAssessments().shortCircuit));

    populateScope();
    const componentCount = projectComponents().length;
    if (projectContext) projectContext.textContent = projectLine(getProjectState()?.name, componentCount);
    if (reviewableResults(latestResults)) {
      renderResults(latestResults, scope?.value || 'project');
      if (exportButton) exportButton.disabled = false;
      const timestamp = resultTimestamp(latestResults);
      if (status) status.textContent = `Saved study result loaded${timestamp ? ` from ${new Date(timestamp).toLocaleString()}` : ''}.`;
      const savedMethod = resultEntries(latestResults)[0]?.[1]?.method || latestResults?._meta?.method;
      if (savedMethod && form?.method) form.method.value = savedMethod;
    }

    bindPrefaultFactor();
    form?.addEventListener('submit', async event => {
      event.preventDefault();
      if (status) status.textContent = 'Loading referenced protection data...';
      if (form) form.setAttribute('aria-busy', 'true');
      try {
        latestResults = await runShortCircuitStudy({ method: form.method.value });
        renderResults(latestResults, scope?.value || 'project', shownFreshness());
        if (exportButton) exportButton.disabled = !reviewableResults(latestResults);
        if (status) status.textContent = latestResults._meta?.keptSavedStudy
          ? 'No fault current could be worked out, so nothing was saved. The last saved study was kept. Reload the page to see it.'
          : `Study complete. ${describeWhereSaved()}`;
      } catch (error) {
        if (status) status.textContent = `Study blocked: ${error.message}`;
        const output = document.getElementById('shortcircuit-output');
        if (output) output.textContent = JSON.stringify({ error: error.message }, null, 2);
      } finally {
        if (form) form.removeAttribute('aria-busy');
      }
    });
    scope?.addEventListener('change', () => {
      if (latestResults) renderResults(latestResults, scope.value, shownFreshness());
    });
    exportButton?.addEventListener('click', async () => {
      if (!latestResults) return;
      const exported = await exportShortCircuitReport(latestResults);
      if (status) status.textContent = exported ? 'Short-circuit report exported.' : 'Short-circuit report could not be exported.';
    });
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initializeShortCircuitPage, { once: true });
  } else {
    initializeShortCircuitPage();
  }
}
