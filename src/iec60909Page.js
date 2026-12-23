import { initStudyApprovalPanel } from './components/studyApproval.js';
import { initStudyBasisPanel } from './components/studyBasis.js';
import { DEFAULT_END_TEMPERATURE_C, END_TEMPERATURE_RANGE_C, usedVoltageFactors } from '../analysis/iec60909.mjs';
import { runShortCircuit } from '../analysis/shortCircuit.mjs';
import { getCables, getOneLine, getStudies, getStudyAssessments, captureStudyRunContext, getProjectInputFingerprint, getSiteData } from '../dataStore.mjs';
import { isStudyResultStale, staleResultWords } from '../analysis/studyResultReadiness.mjs';
import { saveShownStudy } from './saveShownStudy.mjs';
import { escapeHtml } from './htmlSafety.mjs';
import { barChartHtml, shareReason, shortCircuitBarRows } from './components/resultViz.mjs';
import { describeStudyAnswer } from '../analysis/studyAnswers.mjs';
import '../analysis/answers/network.mjs';
import { enteredInterruptingRatingKA } from '../analysis/equipmentRatings.mjs';
import { interruptingDuty } from '../analysis/interruptingDuty.mjs';
import { renderAnswer } from './components/answerStrip.mjs';
import { drawIecPlace } from './quick-network/iecPlace.js';
import { mountPlaceDetail } from './quick-network/placeDetail.js';
import { showFieldMessage, clearFieldMessages } from './components/fieldMessage.js';
import { downloadIEC60909PDF } from '../reports/iec60909Report.mjs';
import { drawnFrequencyHz } from '../analysis/systemFrequency.mjs';
import { siteValue } from '../analysis/siteData.mjs';
import { faultResultRows } from '../analysis/transformerFaultSides.mjs';
import { withOpenPlaceNotes } from '../analysis/openDevicePlaces.mjs';
import { getOneLineComponents } from './quick-network/drawnNetwork.js';
import { mountQuickShortCircuit } from './quick-network/quickShortCircuit.js';
import { loadReferencedProtectiveDevices } from './protectiveDevices/calculationCatalog.mjs';

document.addEventListener('DOMContentLoaded', () => {
  initStudyBasisPanel('iec60909', {
    standard: 'IEC 60909-0:2016',
    clause: '§4 — Short-circuit current calculation',
    formulas: [
      'I″k3 = c × Un / (√3 × Zk) — initial symmetrical fault current',
      'ip = κ × √2 × I″k3 — peak current; κ = 1.02 + 0.98 e^(−3/(X/R)), with X/R by method (c) (equivalent frequency 0.4 f) where more than one path feeds the fault',
      'Ib = μ × I″kG + (I″k − I″kG) — symmetrical breaking current (§8)',
      'μ = a + b e^(−k · I″kG/I_rG) — decay factor, tabulated by t_min (§8.1.5.2)',
      'K_G = (Un/U_rG) · c_max / (1 + x″d · sin φ_rG) — generator correction (§6.6.1)',
      'K_T = 0.95 · c_max / (1 + 0.6 · x_T) — transformer correction (§6.3.3)',
      'Ith = I″k3 × √(m + n) — thermal equivalent short-time current',
    ],
    assumptions: [
      'Equivalent voltage source at fault location (no pre-fault load currents)',
      'Voltage factor c applied to nominal voltage per IEC 60909-0 Table 1',
      'A minimum calculation leaves out running motors and, where another source feeds the bus, inverters',
      'The impedance of a grid is c × Un / (√3 × I″kQ), so a fault at its own bus gives back the fault level entered for it. For a minimum calculation, enter the minimum fault level of the grid',
      'NEC Table 9 cable resistance is brought from 75 °C to 20 °C for the maximum current and to the end temperature for the minimum, with 0.004 per °C. Ohms entered for a cable are used as entered',
      'K_G and K_T correct each element impedance before the cascade; they apply only when the IEC method is selected',
      'μ decays the synchronous-machine share of I″k; other infeed is carried through undecayed',
      'Minimum time delay t_min defaults to 0.05 s and is interpolated between the tabulated μ curves',
    ],
    limitations: [
      'Radial cascade: for a bus fed only by a synchronous machine the whole I″k is treated as the generator contribution. Meshed networks with several machines are not apportioned per source, so μ = 1 (conservative) unless one terminal machine dominates',
      'K_G assumes a generator connected without a unit transformer (no K_S / K_SO power-station-unit correction)',
      'Asynchronous (induction) generators are left uncorrected',
      'Unbalanced faults use simplified symmetrical-component method',
    ],
    benchmarkId: 'iec60909-short-circuit',
  });
  initStudyApprovalPanel('iec60909');
});

const form           = document.getElementById('iec60909-form');
const runBtn         = document.getElementById('run-btn');
const resultsSection = document.getElementById('results-section');
const tbody          = document.getElementById('results-tbody');
const metaEl         = document.getElementById('study-meta');
const tableArea      = document.getElementById('results-table-area');
const pdfBtn         = document.getElementById('download-pdf-btn');
const csvBtn         = document.getElementById('download-csv-btn');

let lastResults = null;
let lastObservedFingerprint = '';

function buildInputFingerprint(options = {}) {
  return `${getProjectInputFingerprint()}|iec60909:${JSON.stringify({
    cMode: options.cMode ?? form?.cMode?.value ?? 'max',
    lvTolerancePct: options.lvTolerancePct ?? Number(form?.lvTolerancePct?.value),
    faultDurationS: options.faultDurationS ?? Number(form?.faultDurationS?.value),
    freqHz: options.freqHz ?? Number(form?.freqHz?.value),
    minTimeDelayS: options.minTimeDelayS ?? Number(form?.minTimeDelayS?.value),
    endTemperatureC: 'cMode' in options ? options.endTemperatureC : enteredEndTemperature(),
  })}`;
}

/** The end temperature typed on the page, undefined when blank, so that it stays out of the options. */
const enteredEndTemperature = () => {
  const text = String(form?.endTemperatureC?.value ?? '').trim();
  return text ? Number(text) : undefined;
};

const csvCell = value => {
  const text = value == null ? '' : String(value);
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

/** Whether a shown result matches the project and the options on the page, and if not, why. */
function resultStatus(result) {
  if (!result?.inputFingerprint) return { freshness: 'unknown', text: staleResultWords(null).text };
  const [savedProject, savedOptions] = result.inputFingerprint.split('|iec60909:');
  const [project, options] = buildInputFingerprint().split('|iec60909:');
  if (savedOptions !== options) return { freshness: 'stale', text: 'Out of date. An option on this page changed after the run.' };
  if (savedProject === project) return { freshness: 'fresh', text: 'Up to date.' };
  // The project changed. Whether this study reads what changed is on the record of its run.
  const assessment = getStudyAssessments().iec60909;
  const isSaved = Object.values(getStudies().iec60909 || {}).find(isFaultResult)?.inputFingerprint === result.inputFingerprint;
  return isSaved && !isStudyResultStale(result, project, assessment) && assessment?.provenance?.inputRecord
    ? { freshness: 'fresh', text: 'Up to date.' }
    : { freshness: 'stale', text: staleResultWords(isSaved ? assessment : { present: true, freshness: 'stale', reasons: ['project_inputs_changed'] }).text };
}
const resultFreshness = result => resultStatus(result).freshness;

const isFaultResult = value => value && typeof value === 'object' && !Array.isArray(value)
  && ['threePhaseKA', 'lineToGroundKA', 'lineToLineKA', 'doubleLineGroundKA', 'validity', 'calculationStatus', 'requiredInputs'].some(key => Object.prototype.hasOwnProperty.call(value, key));

function buildModel() {
  const { sheets } = getOneLine();
  const comps = Array.isArray(sheets[0]?.components)
    ? sheets.flatMap(s => s.components)
    : sheets;
  // Feeder impedance between buses comes from the Cable Schedule, matching
  // the One-Line short-circuit study and the REST API.
  return { buses: comps, components: comps, cables: getCables() };
}

let placeDetail = null;

/** Everything else a row holds, closed until somebody asks for it. */
function explainRow(id, r) {
  const lines = [
    ['Name on the One-Line', id], ['Voltage factor c', r.cFactor], ['Peak factor κ', r.kappa], ['Decay factor μ', r.mu],
    ['Line to earth, I″k1 (kA)', r.lineToGroundKA], ['About line to earth', r.lineToGroundNote], ['Line to line, I″k2 (kA)', r.lineToLineKA], ['Two lines to earth, I″k2E (kA)', r.doubleLineGroundKA],
    ['Two lines to earth, phase B (kA)', r.doubleLineGroundPhaseBKA], ['Two lines to earth, phase C (kA)', r.doubleLineGroundPhaseCKA], ['Two lines to earth, through earth (kA)', r.doubleLineGroundEarthKA],
    ['Cable resistance', r.provenance?.cableResistance], ['Checked', r.validity], ['Status', r.calculationStatus], ['Compared with the project', resultFreshness(r)],
    ['Still needed', (r.requiredInputs || []).join('; ') || 'nothing'], ['Assumed', (r.warnings || []).join('; ') || 'nothing'],
    ['Limits of the method', Object.values(r.modelLimits || {}).join(' ')],
  ].filter(([, value]) => value !== null && value !== undefined && value !== '');
  const row = document.createElement('tr');
  const cell = document.createElement('td');
  cell.colSpan = 7;
  const details = document.createElement('details');
  // What is missing should not have to be looked for.
  details.open = Boolean(r.requiredInputs?.length);
  const summary = document.createElement('summary');
  summary.textContent = `Explain ${r.equipmentTag || id}`;
  const list = document.createElement('dl');
  list.className = 'quick-explain';
  lines.forEach(([name, value]) => {
    const [term, text] = ['dt', 'dd'].map(tag => document.createElement(tag));
    term.textContent = name;
    text.textContent = String(value);
    list.append(term, text);
  });
  details.append(summary, list);
  cell.appendChild(details);
  row.appendChild(cell);
  return row;
}

/** The fault results, with a word on each place behind an open device. An out of date result may be of another switch position. */
function shownEntries(res) {
  const entries = Object.entries(res).filter(([id, value]) => !id.startsWith('_') && isFaultResult(value));
  return entries.some(([, value]) => resultFreshness(value) === 'stale') ? entries : withOpenPlaceNotes(entries, buildModel().components);
}

function renderResults(res) {
  tbody.innerHTML = '';
  const entries = shownEntries(res);
  resultsSection.hidden = false;
  tableArea.hidden = !entries.length;
  pdfBtn.disabled = csvBtn.disabled = !entries.length;
  if (!entries.length) {
    document.getElementById('results-chart').innerHTML = '';
    document.getElementById('iec60909-answer').innerHTML = '';
    document.getElementById('iec60909-place').hidden = true;
    metaEl.textContent = 'Nothing to calculate yet. This study reads its network from the One-Line. Draw a source and a bus there, then run it again.';
    return;
  }

  const sampleEntry = (entries.find(([, value]) => Number.isFinite(value.cFactor)) || entries[0])[1];
  metaEl.textContent =
    `Method: IEC 60909-0:2016 | c = ${usedVoltageFactors(entries.map(([, value]) => value))} | ` +
    `Voltage factor mode: ${sampleEntry.studyOptions?.cMode === 'max' ? 'Maximum (c_max)' : 'Minimum (c_min)'} | ` +
    (sampleEntry.provenance?.cableTemperatureC ? `Cable resistance at ${sampleEntry.provenance.cableTemperatureC} °C | ` : '') +
    `Status: ${sampleEntry.calculationStatus || 'screening-only'} | ${resultStatus(sampleEntry).text}`;

  for (const [id, r] of faultResultRows(entries)) {
    const tr = document.createElement('tr');
    [r.equipmentTag || id, r.prefaultKV, r.threePhaseKA, r.ip, r.Ib, r.Ith, { fresh: r.calculationStatus, stale: 'out of date' }[resultFreshness(r)] || 'not confirmed'].forEach((value, index) => {
      const cell = document.createElement(index ? 'td' : 'th');
      if (!index) cell.scope = 'row';
      cell.textContent = value == null ? '–' : String(value);
      tr.appendChild(cell);
    });
    if (r.openDeviceNote) {
      const note = document.createElement('small');
      note.className = 'field-hint';
      note.textContent = r.openDeviceNote;
      tr.firstElementChild.append(document.createElement('br'), note);
    }
    tbody.appendChild(tr);
    tbody.appendChild(explainRow(id, r));
  }
  const stale = entries.some(([, value]) => resultFreshness(value) === 'stale');
  const components = buildModel().components;
  renderAnswer(document.getElementById('iec60909-answer'), describeStudyAnswer('iec60909', res, { components, assessment: stale ? { ...getStudyAssessments().iec60909, freshness: 'stale' } : null }), { heading: 'h3' });
  const minimum = sampleEntry.studyOptions?.cMode === 'min';
  const rated = new Map(minimum ? [] : components.filter(component => enteredInterruptingRatingKA(component) !== null).map(component => [component.id, component]));
  const chart = document.getElementById('results-chart');
  if (chart) {
    const rows = shortCircuitBarRows(faultResultRows(entries), Object.fromEntries([...rated].map(([id, component]) => [id, enteredInterruptingRatingKA(component)])), {
      readiness: (id, result) => (resultFreshness(result) === 'stale' ? { ready: false, badge: 'Out of date', reason: 'Run the study again before relying on it' } : { ready: true }),
      duty: (id, result, ratingKA) => interruptingDuty(result, { component: rated.get(id), ratingKA }),
    }).map(row => (minimum ? { ...row, note: '' } : row));
    const shown = shareReason(rows);
    chart.innerHTML = rows.length
      ? `<h3 class="study-chart__title">Initial symmetrical short-circuit current I″k3 by bus</h3>
        ${shown.why && !minimum ? `<p>${escapeHtml(shown.why)}</p>` : ''}
        ${barChartHtml(minimum ? rows : shown.rows, { unit: 'kA', ariaLabel: 'Initial symmetrical short-circuit current by bus' })}
        <p class="field-hint">${minimum ? 'These are minimum faults, so they aren’t held against a rating.' : 'A bar without an entered rating is blue, and its note gives the smallest standard interrupting rating that covers the fault. The upright line is the rating entered on the One-Line.'}</p>`
      : '';
  }
  const place = document.getElementById('iec60909-place');
  if (place) {
    placeDetail ??= mountPlaceDetail({ host: place, title: 'The four currents at one place', label: 'Place', draw: ([, result], body) => drawIecPlace(body, result, result.studyOptions) });
    place.classList.toggle('is-outdated', stale);
    placeDetail.show(faultResultRows(entries).filter(([, r]) => r.threePhaseKA > 0).sort((a, b) => b[1].threePhaseKA - a[1].threePhaseKA).map(entry => ({ value: entry[0], label: entry[1].equipmentTag || entry[0], entry })));
  }
  lastObservedFingerprint = buildInputFingerprint();
}

form.addEventListener('submit', async ev => {
  ev.preventDefault();
  runBtn.disabled = true;
  try {
    clearFieldMessages(form);
    const readRequiredNumber = key => {
      const field = form.elements.namedItem(key);
      const raw = String(field?.value ?? '').trim();
      const value = Number(raw);
      if (raw && Number.isFinite(value) && value > 0) return value;
      // Only the duration is typed. The other options are lists.
      if (field) showFieldMessage(field, 'Enter a number of seconds above 0.', { focus: true });
      throw new Error('The fault duration must be a positive number of seconds.');
    };
    const opts = {
      method: 'IEC',
      cMode: form.cMode.value,
      lvTolerancePct: readRequiredNumber('lvTolerancePct'),
      faultDurationS: readRequiredNumber('faultDurationS'),
      freqHz: readRequiredNumber('freqHz'),
      minTimeDelayS: readRequiredNumber('minTimeDelayS'),
    };
    const endTemperatureC = enteredEndTemperature();
    if (endTemperatureC !== undefined) {
      const [low, high] = END_TEMPERATURE_RANGE_C;
      if (!(endTemperatureC >= low && endTemperatureC <= high)) {
        const message = `Enter an end temperature from ${low} to ${high} °C, or leave it blank for ${DEFAULT_END_TEMPERATURE_C} °C.`;
        showFieldMessage(form.endTemperatureC, message, { focus: true });
        throw new Error(message);
      }
      opts.endTemperatureC = endTemperatureC;
    }
    if (!['max', 'min'].includes(opts.cMode) || ![opts.lvTolerancePct, opts.faultDurationS, opts.freqHz, opts.minTimeDelayS].every(Number.isFinite)
      || opts.lvTolerancePct < 0 || opts.faultDurationS <= 0 || opts.freqHz <= 0 || opts.minTimeDelayS <= 0) {
      throw new Error('Study options must be finite and positive (LV tolerance may be zero).');
    }
    const model = buildModel();
    const runContext = captureStudyRunContext('iec60909', {
      inputs: opts,
      options: opts,
      assumptions: ['Equivalent voltage source and the selected IEC 60909 correction factors are applied to the active One-Line model.'],
    });
    const deviceCatalog = await loadReferencedProtectiveDevices(model);
    const res = runShortCircuit(model, { ...opts, deviceCatalog });
    // Drawings with buses of the older `Bus` subtype list those alone; the study still needs what feeds them.
    const busIds = new Set(model.components.filter(c => c?.subtype === 'Bus').map(c => c.id));
    if (busIds.size) Object.keys(res).forEach(id => { if (!busIds.has(id)) delete res[id]; });
    const inputFingerprint = buildInputFingerprint(opts);
    Object.values(res).forEach(result => {
      result.inputFingerprint = inputFingerprint;
      result.studyOptions = { ...opts };
      result.calculatedAt = new Date().toISOString();
      result.validity = result.validity || (result.warnings?.some(w => /missing|invalid/i.test(w)) ? 'unevaluated' : 'evaluated');
      result.calculationStatus = result.calculationStatus || (result.validity === 'unevaluated' ? 'incomplete' : 'screening-only');
      if (!Array.isArray(result.warnings)) result.warnings = [];
      if (result.impedanceProvenance) result.inputSources = { impedanceProvenance: result.impedanceProvenance };
    });
    lastResults = Object.keys(res).length ? res : null;
    renderResults(res);
    // A run with nothing to calculate must not take the place of a saved result.
    if (lastResults) saveShownStudy('iec60909', res, runContext);
  } catch (error) {
    // The rows of the last run belong to other options, so they don't stay under this message.
    lastResults = null;
    tbody.replaceChildren();
    document.getElementById('results-chart').innerHTML = '';
    document.getElementById('iec60909-answer').innerHTML = '';
    document.getElementById('iec60909-place').hidden = true;
    tableArea.hidden = true;
    pdfBtn.disabled = csvBtn.disabled = true;
    metaEl.textContent = `IEC 60909 calculation failed: ${error instanceof Error ? error.message : String(error)}`;
    resultsSection.hidden = false;
  } finally {
    runBtn.disabled = false;
  }
});

const savedResults = getStudies().iec60909;
if (savedResults && typeof savedResults === 'object') {
  const savedOptions = Object.values(savedResults).find(isFaultResult)?.studyOptions;
  const savedValue = key => (key === 'lvTolerancePct' ? (Number(savedOptions[key]) <= 6 ? 6 : 10) : savedOptions[key]);
  const optionKeys = ['cMode', 'lvTolerancePct', 'faultDurationS', 'freqHz', 'minTimeDelayS', 'endTemperatureC'];
  if (savedOptions) optionKeys.forEach(key => {
    const control = form.elements.namedItem(key);
    if (control && savedOptions[key] != null) control.value = savedValue(key);
  });
  lastResults = savedResults;
  renderResults(savedResults);
} else {
  const { sheets = [] } = getOneLine();
  const drawnHz = drawnFrequencyHz(Array.isArray(sheets[0]?.components) ? sheets.flatMap(sheet => sheet.components || []) : sheets);
  const systemHz = siteValue(getSiteData(), 'frequencyHz') ?? drawnHz;
  if ([50, 60].includes(systemHz)) form.elements.namedItem('freqHz').value = String(systemHz);
}

['cMode', 'lvTolerancePct', 'faultDurationS', 'freqHz', 'minTimeDelayS', 'endTemperatureC'].forEach(key => {
  const refreshFreshness = () => { if (lastResults) renderResults(lastResults); };
  form[key]?.addEventListener('input', refreshFreshness);
  form[key]?.addEventListener('change', refreshFreshness);
});

document.addEventListener('ctr:project-saved', () => { if (lastResults) renderResults(lastResults); });
document.addEventListener('ctr:remote-applied', () => { if (lastResults) renderResults(lastResults); });
window.addEventListener('storage', () => { if (lastResults) renderResults(lastResults); });
setInterval(() => {
  if (!lastResults) return;
  const fingerprint = buildInputFingerprint();
  if (fingerprint !== lastObservedFingerprint) renderResults(lastResults);
}, 750);

const quickPanel = mountQuickShortCircuit({
  host: document.getElementById('quick-network'),
  startQuick: !getOneLineComponents().length,
  method: () => 'IEC',
  options: () => ({
    cMode: form.cMode.value,
    ...Object.fromEntries(['lvTolerancePct', 'faultDurationS', 'freqHz', 'minTimeDelayS', 'endTemperatureC'].map(key => [key, Number(form.elements.namedItem(key).value)]).filter(([, value]) => value > 0)),
  }),
});
form.addEventListener('change', () => quickPanel?.update());

pdfBtn.addEventListener('click', () => {
  if (!lastResults) return;
  const exportResults = Object.fromEntries(faultResultRows(shownEntries(lastResults)).map(([id, result]) => [id, { ...result, currentInputFingerprint: buildInputFingerprint(), freshness: resultFreshness(result) }]));
  downloadIEC60909PDF(exportResults).catch(error => { metaEl.textContent = `IEC 60909 PDF export failed: ${error.message}`; });
});

csvBtn.addEventListener('click', () => {
  if (!lastResults) return;
  const cols = ['bus', 'prefaultKV', 'cFactor', 'kappa', 'threePhaseKA_kA', 'lineToGroundKA_kA', 'lineToLineKA_kA', 'doubleLineGroundKA_kA', 'doubleLineGroundPhaseBKA_kA', 'doubleLineGroundPhaseCKA_kA', 'doubleLineGroundEarthKA_kA', 'ip_kA', 'mu', 'Ib_kA', 'Ith_kA', 'validity', 'calculationStatus', 'requiredInputs', 'warnings', 'provenance', 'modelLimits', 'studyOptions', 'inputFingerprint', 'currentInputFingerprint', 'freshness', 'calculatedAt'];
  const lines = [cols.map(csvCell).join(',')];
  for (const [id, r] of faultResultRows(shownEntries(lastResults))) {
    lines.push([id, r.prefaultKV, r.cFactor, r.kappa,
                r.threePhaseKA, r.lineToGroundKA, r.lineToLineKA, r.doubleLineGroundKA,
                r.doubleLineGroundPhaseBKA, r.doubleLineGroundPhaseCKA, r.doubleLineGroundEarthKA,
                r.ip, r.mu, r.Ib, r.Ith, r.validity, r.calculationStatus,
                (r.requiredInputs || []).join('; '), [r.openDeviceNote, ...(r.warnings || []), r.lineToGroundNote].filter(Boolean).join('; '), JSON.stringify(r.provenance || {}), JSON.stringify(r.modelLimits || {}), JSON.stringify(r.studyOptions || {}), r.inputFingerprint, buildInputFingerprint(), resultFreshness(r), r.calculatedAt].map(csvCell).join(','));
  }
  const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'iec60909.csv';
  a.click();
  URL.revokeObjectURL(a.href);
});

