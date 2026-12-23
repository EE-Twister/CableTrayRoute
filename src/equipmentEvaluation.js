/**
 * Equipment Duty Evaluation — Page orchestration (Gap #80)
 *
 * Loads one-line components, cable schedule, and study results, then runs
 * the equipment evaluation engine and renders pass/fail/incomplete results.
 */
import './workflowStatus.js';
import '../site.js';

import {
  CHECK_NAMES,
  evaluateEquipment,
  evaluateOneItem,
  evaluationChecks,
  buildEquipmentReport,
  uncheckedBuses,
  REPORT_HEADERS,
} from '../analysis/equipmentEvaluation.mjs';
import {
  getCables,
  getStudies,
  getStudyAssessments,
  getOneLine,
  captureStudyRunContext,
  assertStudyRunContextCurrent,
  on as onDataStoreChange,
  STORAGE_KEYS,
} from '../dataStore.mjs';
import {
  assessStudyResult,
  buildStudyProvenance,
} from '../analysis/studyLifecycle.mjs';
import { studyExportMetadata, unsavedRunAssessment } from '../analysis/studyExportMetadata.mjs';
import { createCrossProbeLink } from './crossProbe.js';
import { buildAnswer } from '../analysis/answerModel.mjs';
import { digitsApart } from '../analysis/roundApart.mjs';
import { describeEquipmentEvaluation } from '../analysis/answers/equipmentEvaluationAnswer.mjs';
import { describeStudyAnswer } from '../analysis/studyAnswers.mjs';
import { STUDY_LABELS } from '../analysis/studyNames.mjs';
import { renderAnswer } from './components/answerStrip.mjs';
import { needNumber, readNumber, reportProblems } from './components/numberFields.js';
import { mountProjectPicker } from './components/projectPicker.js';
import { barChartHtml, stackedBarHtml, statusBadgeHtml } from './components/resultViz.mjs';
import { linkFieldsToProject } from './components/valueSourceTag.js';
import { missingValue } from '../analysis/valueRecord.mjs';
import { readProjectValues } from './projectValues.js';
import { placeOptions } from './quality/placeOptions.mjs';
import { goToField } from './quality/studyAnswer.mjs';
import '../analysis/answers/quality.mjs';
import { createProtectiveDeviceCatalogLoader } from './protectiveDevices/catalogLoader.mjs';
import { loadReferencedProtectiveDevices } from './protectiveDevices/calculationCatalog.mjs';

const protectiveDeviceCatalog = createProtectiveDeviceCatalogLoader();

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();

  const runBtn         = document.getElementById('equip-run-btn');
  const filterStatus   = document.getElementById('equip-filter-status');
  const filterType     = document.getElementById('equip-filter-type');
  const exportCsvBtn   = document.getElementById('equip-export-csv-btn');
  const results        = document.getElementById('equip-results');
  const emptyMsg       = document.getElementById('equip-empty-msg');

  let lastEvaluations = null;
  let lastRunContext = null;
  let lastRunProvenance = null;
  let runSequence = 0;

  runBtn.addEventListener('click', runAndRender);
  filterStatus.addEventListener('change', () => { if (lastEvaluations) renderTable(lastEvaluations); });
  filterType.addEventListener('change',   () => { if (lastEvaluations) renderTable(lastEvaluations); });
  initOneItem();
  // With nothing drawn, one item is all there is to check.
  document.getElementById('one-item').open = !flattenComponents(getOneLine()).length;

  /** Takes the answer, the bars and both tables away together, so that no old number stays. */
  function hideResults(message) {
    results.hidden = true;
    ['equip', 'equip-cable'].forEach(name => {
      document.getElementById(`${name}-table`).hidden = true;
      document.getElementById(`${name === 'equip' ? 'equip-table' : name}-body`).innerHTML = '';
    });
    emptyMsg.hidden = false;
    emptyMsg.textContent = message;
  }

  function clearEphemeralResult() {
    runSequence += 1;
    lastEvaluations = null;
    lastRunContext = null;
    lastRunProvenance = null;
    exportCsvBtn.disabled = true;
    hideResults('Project or study inputs changed. Run the evaluation again.');
  }

  [
    STORAGE_KEYS.equipment,
    STORAGE_KEYS.loads,
    STORAGE_KEYS.panels,
    STORAGE_KEYS.cables,
    STORAGE_KEYS.trays,
    STORAGE_KEYS.conduits,
    STORAGE_KEYS.ductbanks,
    STORAGE_KEYS.oneLine,
    STORAGE_KEYS.projectMeta,
    STORAGE_KEYS.designBasis,
    STORAGE_KEYS.studies,
    STORAGE_KEYS.studyResults,
    STORAGE_KEYS.studyProvenance,
  ].filter(Boolean).forEach(key => onDataStoreChange(key, clearEphemeralResult));
  onDataStoreChange('scenario', clearEphemeralResult);
  exportCsvBtn.disabled = true;

  function getCurrentRunAssessment() {
    const resultAtExport = lastEvaluations;
    const contextAtExport = lastRunContext;
    const provenanceAtExport = lastRunProvenance;
    if (!resultAtExport || !contextAtExport || !provenanceAtExport) return null;
    const currentInputs = {
      components: flattenComponents(getOneLine()),
      cables: getCables() || [],
      studies: getStudies() || {},
    };
    const currentContext = captureStudyRunContext('equipmentEvaluation', {
      inputs: currentInputs,
      options: { catalogRevision: 'protective-device-catalog-v1' },
      dependencies: [],
      modelRevision: 'equipment-evaluation-v1',
      calculationRevision: 'calculation-v1',
    });
    return assessStudyResult('equipmentEvaluation', resultAtExport, provenanceAtExport, currentContext);
  }

  exportCsvBtn.addEventListener('click', () => {
    if (!lastEvaluations) return;
    const rows  = buildEquipmentReport(lastEvaluations);
    const assessedRun = getCurrentRunAssessment();
    const assessment = unsavedRunAssessment(assessedRun);
    const metadata = studyExportMetadata(lastEvaluations, { assessment });
    const lines = [REPORT_HEADERS, ...rows, ['Lifecycle Field', 'Value'], ...Object.entries(metadata)]
      .map(r => r.map(cell => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([lines], { type: 'text/csv' });
    const url  = URL.createObjectURL(blob);
    const a    = Object.assign(document.createElement('a'), { href: url, download: 'equipment-evaluation.csv' });
    a.click();
    URL.revokeObjectURL(url);
  });

  async function runAndRender() {
    const runToken = ++runSequence;
    runBtn.disabled = true;
    runBtn.textContent = 'Running…';
    try {
      const components = flattenComponents(getOneLine());
      const cables     = getCables() || [];
      const studies    = getStudies() || {};
      const runContext = captureStudyRunContext('equipmentEvaluation', {
        inputs: { components, cables, studies },
        options: { catalogRevision: 'protective-device-catalog-v1' },
        dependencies: [],
        modelRevision: 'equipment-evaluation-v1',
        calculationRevision: 'calculation-v1',
      });

      const protectiveDevices = await loadReferencedProtectiveDevices(components, { catalog: protectiveDeviceCatalog });
      if (runToken !== runSequence) return;
      const currentInputs = {
        components: flattenComponents(getOneLine()),
        cables: getCables() || [],
        studies: getStudies() || {},
      };
      assertStudyRunContextCurrent(runContext, { inputs: currentInputs });
      const evaluations = evaluateEquipment(currentInputs.components, currentInputs.cables, currentInputs.studies, protectiveDevices, { studyAssessments: getStudyAssessments() });
      if (runToken !== runSequence) return;
      lastEvaluations = evaluations;
      lastRunContext = runContext;
      lastRunProvenance = buildStudyProvenance('equipmentEvaluation', evaluations, runContext, { validity: 'evaluated' });
      exportCsvBtn.disabled = false;
      renderSummary(lastEvaluations);
      renderTable(lastEvaluations);
      renderUncheckedBuses(uncheckedBuses(currentInputs.components));
      document.dispatchEvent(new CustomEvent('ctr:study-ephemeral-complete', {
        detail: { href: 'equipmentevaluation.html' },
      }));
    } catch (error) {
      if (runToken === runSequence) {
        lastEvaluations = null;
        lastRunContext = null;
        lastRunProvenance = null;
        exportCsvBtn.disabled = true;
        hideResults(`Evaluation could not be completed: ${error?.message || error}`);
      }
      console.error('[equipment-evaluation] run failed', error);
    } finally {
      runBtn.disabled = false;
      runBtn.textContent = 'Run Evaluation';
    }
  }

  function renderUncheckedBuses(tags) {
    const note = document.getElementById('equip-unchecked');
    if (!note) return;
    note.hidden = !tags.length;
    note.textContent = tags.length
      ? `Not checked: ${tags.length} item${tags.length === 1 ? '' : 's'} drawn as a plain bus (${tags.join(', ')}). Draw a main board as a Switchboard, Panel or MCC with its rating to check it here.`
      : '';
  }

  function renderSummary(evals) {
    results.hidden = false;
    emptyMsg.hidden = true;
    const assessments = getStudyAssessments();
    const outdatedStudies = ['shortCircuit', 'arcFlash'].filter(key => getStudies()?.[key] && assessments?.[key] && assessments[key].eligible !== true).map(key => STUDY_LABELS[key]);
    // Nothing drawn is an answer of its own, and not a study that wasn't run.
    const answer = evals.length ? describeStudyAnswer('equipmentEvaluation', evals, { outdatedStudies }) : buildAnswer(describeEquipmentEvaluation(evals));
    renderAnswer(document.getElementById('equip-answer'), answer, { onAction: openOneItem });
    const checks = evaluationChecks(evals);
    const count = status => checks.filter(check => check.status === status).length;
    document.getElementById('equip-kpi-bar').innerHTML = checks.length ? stackedBarHtml([
      { label: 'Passed', count: count('pass'), status: 'pass' },
      { label: 'Failed', count: count('fail'), status: 'fail' },
      { label: 'Need a value', count: count('incomplete'), status: 'warn' },
    ], { ariaLabel: `${checks.length} checks by result` }) : '';
    const known = checks.filter(check => check.share !== null);
    const shown = known.slice(0, BARS);
    document.getElementById('equip-bars').innerHTML = shown.length
      ? `${barChartHtml(shown.map(check => ({
        label: `${check.entry.label}: ${CHECK_NAMES[check.check].toLowerCase()}`, value: check.share * 100, limit: 100, status: check.status === 'incomplete' ? 'na' : check.status,
        valueLabel: `${(check.share * 100).toFixed(digitsApart(check.share, 1, 2) - 2)}%`, badgeLabel: check.status === 'incomplete' ? 'Not checked' : undefined, note: `${check.duty} of ${check.rating} ${check.unit}`,
      })), { unit: '%', ariaLabel: 'Share of each rating that is used, the highest first' })}
        <p class="field-hint">The mark is the full rating.${known.length > shown.length ? ` ${known.length - shown.length} more ${known.length - shown.length === 1 ? 'check is' : 'checks are'} in the tables.` : ''}</p>`
      : '<p class="field-hint">No item has both a rating and a fault current yet.</p>';
  }

  function renderTable(evals) {
    const statusFilter = filterStatus.value;
    const typeFilter   = filterType.value;
    const rows = evaluationChecks(evals).filter(({ entry, status }) => (statusFilter === 'all' || status === statusFilter) && (typeFilter === 'all' || entryTypeGroup(entry.type) === typeFilter));
    const cables = rows.filter(row => row.check === 'thermal');
    fillTable('equip-table', 'equip-table-body', rows.filter(row => row.check !== 'thermal'), row => [
      typeName(row.entry), CHECK_NAMES[row.check], badge(row.status), withKind(row, row.result.ratingKA ?? row.result.sccrKA), withKind(row, row.result.faultKA), row.result.marginKA,
    ]);
    fillTable('equip-cable-table', 'equip-cable-body', cables, row => [badge(row.status), row.rating, row.duty, row.result.faultKA, row.result.clearingTimeS]);
    emptyMsg.hidden = rows.length > 0 || !evals.length;
    emptyMsg.textContent = 'No items match the current filter.';
  }

  /** @param {(row: any) => any[]} cells between the name and the notes; a badge is an object with its markup */
  function fillTable(tableId, bodyId, rows, cells) {
    const body = document.getElementById(bodyId);
    document.getElementById(tableId).hidden = !rows.length;
    body.innerHTML = '';
    rows.forEach(row => {
      const tr = document.createElement('tr');
      tr.innerHTML = `<th scope="row">${esc(row.entry.label)}</th>${cells(row).map(cell => `<td>${cell?.html ?? esc(cell ?? '–')}</td>`).join('')}<td class="equip-notes">${esc(_checkNoteUI(row.check, row.result))}</td>`;
      const probeCell = document.createElement('td');
      probeCell.appendChild(createCrossProbeLink(
        { componentId: row.entry.id, tag: row.entry.label, probeType: 'study' },
        { probeType: 'study', label: 'Show' }
      ));
      tr.appendChild(probeCell);
      body.appendChild(tr);
    });
  }
});

/** Bars before the rest is left to the tables. */
const BARS = 15;
const badge = status => ({ html: { pass: statusBadgeHtml('pass', 'Pass'), fail: statusBadgeHtml('fail', 'Fail') }[status] || statusBadgeHtml('na', 'Not checked') });
/** "breaker / lv_cb" as people write it. */
const typeName = entry => [entry.type, entry.subtype].filter((name, index, all) => name && all.indexOf(name) === index).join(', ').replaceAll('_', ' ');

// ---------------------------------------------------------------------------
// One item by itself
// ---------------------------------------------------------------------------

function openOneItem(field = 'one-fault') {
  document.getElementById('one-item').open = true;
  goToField(field);
}

/** The form for one item. It answers as you type and stores nothing. */
function initOneItem() {
  const form = document.getElementById('one-item-form');
  const host = document.getElementById('one-answer');
  let saying = 0;
  const values = readProjectValues();
  const fieldsAt = place => {
    const at = place ? values.location(place) : null;
    const starting = missingValue('', 'The starting number of this page. Type your own.');
    return {
      'one-fault': at ? { record: at.highestFaultKA, whenMissing: 'blank', unit: 'kA' } : starting,
      'one-xr': at ? { record: at.xrRatio, whenMissing: 'blank' } : starting,
      'one-time': at ? { record: at.clearingTimeS, whenMissing: 'blank', unit: 's' } : missingValue('s', 'From the curve of the device, or from Arc Flash.'),
      'one-rating': at ? { record: missingValue('kA', 'From the nameplate.'), whenMissing: 'blank' } : starting,
    };
  };
  const link = linkFieldsToProject({ fields: fieldsAt('') });
  let place = '';
  mountProjectPicker({
    host: document.getElementById('one-project'), id: 'one-place', label: 'Where it stands', options: placeOptions(values),
    hint: 'Fills the fault current and X/R from Short Circuit, and the clearing time.',
    onPick: (picked, label) => { place = picked ? label : ''; link.update(fieldsAt(picked), { force: true }); answer(); },
  });

  function answer() {
    const problems = [];
    const optional = (id, text) => (readNumber(id) === null ? null : needNumber(id, problems, text, value => value > 0));
    const item = {
      tag: place, device: document.getElementById('one-device').value,
      faultKA: needNumber('one-fault', problems, 'Enter the fault current, above 0 kA.', value => value > 0),
      xr: optional('one-xr', 'Enter an X/R above 0, or leave it blank.'),
      ratingKA: optional('one-rating', 'Enter a rating above 0 kA.'),
      withstandKA: optional('one-withstand', 'Enter a rating above 0 kA, or leave it blank.'),
      withstandCycles: optional('one-cycles', 'Enter the cycles, above 0.'),
      clearingTimeS: optional('one-time', 'Enter a time above 0 s.'),
    };
    clearTimeout(saying);
    if (reportProblems(problems, () => host.replaceChildren())) return;
    const evaluation = evaluateOneItem(item);
    const said = describeStudyAnswer('equipmentEvaluation', evaluation, { single: true });
    renderAnswer(host, said);
    // Read aloud once typing has stopped, and only the verdict.
    saying = setTimeout(() => { document.getElementById('one-answer-said').textContent = said ? `${said.label}. ${said.headline}` : ''; }, 700);
    const notes = [...new Set(evaluationChecks(evaluation).map(check => _checkNoteUI(check.check, check.result, true)).filter(Boolean))];
    host.insertAdjacentHTML('beforeend', notes.map(note => `<p class="field-hint">${esc(note)}</p>`).join(''));
  }
  form.addEventListener('submit', event => event.preventDefault());
  form.addEventListener('input', answer);
  form.addEventListener('change', answer);
  answer();
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function flattenComponents(oneLine) {
  if (!oneLine) return [];
  const sheets = Array.isArray(oneLine.sheets) ? oneLine.sheets : [];
  return sheets.flatMap(s => Array.isArray(s.components) ? s.components : []);
}

function entryTypeGroup(type) {
  if (
    type === 'breaker'
    || type === 'fuse'
    || type === 'relay'
    || type === 'disconnect'
    || type === 'recloser'
    || type === 'switch'
    || type === 'contactor'
    || type === 'motor_starter'
    || type === 'motor_controller'
  ) return 'breaker';
  if (type === 'switchboard' || type === 'panel' || type === 'mcc' || type === 'busway' || type === 'dc_bus') return 'switchboard';
  if (type === 'cable') return 'cable';
  return 'other';
}

/** Peak and momentary values are not symmetrical rms like the others in the table. */
const FIRST_CYCLE_UNITS = { peak: 'peak', momentary: 'asym.' };
const withKind = (row, value) => (value !== null && value !== undefined && FIRST_CYCLE_UNITS[row.check] ? `${value} ${FIRST_CYCLE_UNITS[row.check]}` : value);

/** @param {boolean} [single] for the item that is typed on this page: what is missing is entered here, not on the drawing */
function _checkNoteUI(checkName, result, single = false) {
  const reason = _checkReasonUI(checkName, result);
  return [single ? reason.replace(' in one-line properties', '').replace('Run Arc Flash for a clearing time, or enter one', 'Enter the clearing time') : reason, result.note].filter(Boolean).join(' ');
}

function _checkReasonUI(checkName, result) {
  if (result.status === 'incomplete') {
    if (checkName === 'aic' && result.ratingKA == null)       return 'Enter interrupt rating in one-line properties.';
    if (checkName === 'aic' && result.faultKA == null)        return 'Run Short Circuit study first.';
    if (checkName === 'aic')                                  return '';
    if (result.voltageGap)                                    return '';
    if (checkName === 'peak' && result.ratingKA == null)      return 'Enter peak rating or interrupt rating in one-line properties.';
    if (checkName === 'peak' || checkName === 'momentary')    return result.xrUnknown ? '' : 'Run Short Circuit study first.';
    if (result.durationMissing)                               return 'Enter how many cycles the withstand rating is for in one-line properties.';
    if (checkName === 'withstand' && result.ratingKA == null) return 'Enter withstand rating in one-line properties.';
    if (checkName === 'sccr' && result.sccrKA == null)        return 'Enter SCCR in one-line properties.';
    if (checkName === 'thermal' && result.actualMm2 == null)  return 'Specify conductor size in one-line properties.';
    if (checkName === 'thermal' && result.faultKA == null)    return 'No short-circuit data for this cable.';
    if ((checkName === 'withstand' || checkName === 'thermal') && result.clearingTimeS == null && result.faultKA != null) {
      return result.note ? '' : 'Run Arc Flash for a clearing time, or enter one in one-line properties.';
    }
    return 'Missing data.';
  }
  if (result.status === 'fail') {
    if (checkName === 'aic')       return `Fault ${result.dutyKA ?? result.faultKA} kA${result.xrFactor > 1 ? ' (with the X/R factor)' : ''} > rating ${result.ratingKA} kA.`;
    if (checkName === 'withstand') return `Fault ${result.faultKA} kA > adj. withstand ${result.adjustedRatingKA} kA.`;
    if (checkName === 'peak')      return `Fault peak ${result.faultKA} kA > peak rating ${result.ratingKA} kA.`;
    if (checkName === 'momentary') return `Fault ${result.faultKA} kA rms asymmetrical > momentary rating ${result.ratingKA} kA.`;
    if (checkName === 'sccr')      return `Fault ${result.faultKA} kA > SCCR ${result.sccrKA} kA.`;
    if (checkName === 'thermal')   return `Min ${result.minMm2} mm² > actual ${result.actualMm2} mm².`;
  }
  return '';
}

function esc(str) {
  return String(str ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
