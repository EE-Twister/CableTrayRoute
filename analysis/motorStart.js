import { getEquipment, getLoads, getOneLine, getStudies, getStudyAssessments, captureStudyRunContext } from '../dataStore.mjs';
import { downloadCSV } from '../reports/reporting.mjs';
import { studyExportMetadata } from './studyExportMetadata.mjs';
import {
  createStudyInputSnapshot,
  withStudyProvenance,
} from './projectIntegration.mjs';
import {
  buildMotorStartProjectInputs,
  summarizeMotorStartDemand,
} from './motorStartProjectInputs.mjs';
import { renderProjectInputPanel } from '../src/components/projectInputBinding.js';
import {
  calculateMotorStartCase,
  getStarterProfile,
  isMotorComponent,
  normalizeMotorStartInput,
  runMotorStart,
  unconfirmedWords,
  validateMotorStartInput
} from './motorStartCalc.mjs';
import { escapeHtml } from '../src/htmlSafety.mjs';
import { describeWhereSaved, saveShownStudy } from '../src/saveShownStudy.mjs';
import { mountMotorDetail } from '../src/motor-start/motorDetail.mjs';
import { LOAD_SHAPES_HTML, MOTOR_TABLE_HEAD, missingInRow, motorRowsHtml, readMotorRow, showStarterFields, tagMotorRow, typedMotor, unconfirmedInRow } from '../src/motor-start/motorTable.mjs';
import { renderAnswer } from '../src/components/answerStrip.mjs';
import { barChartHtml, statusBadgeHtml, statusLegendHtml } from '../src/components/resultViz.mjs';
import { clearFieldMessages, showFieldMessage, showFieldMessages } from '../src/components/fieldMessage.js';
import { withUnit } from './answerModel.mjs';
import { describeStudyAnswer } from './studyAnswers.mjs';
import './answers/power.mjs';

export {
  calculateMotorStartCase,
  getStarterProfile,
  isMotorComponent,
  normalizeMotorStartInput,
  runMotorStart,
  validateMotorStartInput
};

function getProjectInputModel() {
  return buildMotorStartProjectInputs({
    oneLine: getOneLine(),
    equipment: getEquipment(),
    loads: getLoads(),
    studies: getStudies(),
    studyAssessments: getStudyAssessments(),
  });
}

const METHOD_NAMES = { dol: 'Direct-on-line', vfd: 'Drive', soft_starter: 'Soft starter', wye_delta: 'Wye-delta', autotransformer: 'Autotransformer' };
const verdict = (pass, value, limit) => (!pass ? 'fail' : value > limit * 0.8 ? 'warn' : 'pass');

const timeText = result => (result.reachedSpeed === false ? 'Did not reach speed' : Number.isFinite(result.accelTime) ? result.accelTime.toFixed(2) : 'Not checked');

/** What a bar is missing, in words, or '' for one that is judged. */
function openNote(result, value) {
  const open = (result.unconfirmed || []).filter(part => value === 'accelTime' || part === 'supply');
  if (result[value] === null) return 'Enter the load torque to work it out.';
  if (open.length) return `Not confirmed: ${unconfirmedWords(open)}, from the library symbol.`;
  return value === 'voltageSagPct' && result.checks?.voltageSag === null ? 'The start in wye only: the change to delta needs the load torque.' : '';
}

/** Both criteria for each motor, worst first, then every number. */
function resultHtml(study) {
  const { results, criteria } = study;
  const check = { voltageSagPct: 'voltageSag', accelTime: 'accelerationTime' };
  const rows = (value, limit, unit, digits) => results.map(result => ({
    label: result.label, value: result[value], limit, missing: true, status: verdict(result[value] <= limit, result[value], limit),
    // A wye-delta dip within the limit still leaves out the change to delta, and a library value nobody confirmed is no pass.
    ...(result[value] === null || result.checks?.[check[value]] === null ? { badgeLabel: 'Incomplete', status: 'na' } : {}),
    valueLabel: withUnit(result[value], unit, digits), note: [result[value] === null ? '' : `Limit ${withUnit(limit, unit)}${openNote(result, value) ? '.' : ''}`, openNote(result, value)].filter(Boolean).join(' '),
  }));
  return `<h3>Voltage dip of each motor, worst first</h3>
    ${barChartHtml(rows('voltageSagPct', criteria.maxVoltageSagPct, '%', 1), { unit: '%', ariaLabel: 'Voltage dip of each motor against the limit' })}
    <h3>Time to reach speed, longest first</h3>
    ${barChartHtml(rows('accelTime', criteria.maxAccelerationTimeSec, 's', 1), { unit: 's', ariaLabel: 'Time to reach speed against the limit' })}
    ${statusLegendHtml()}
    <div class="table-scroll"><table class="data-table" aria-label="Motor starting results">
      <thead><tr><th>Motor</th><th>Status</th><th>Method</th><th>Full-load current (A)</th><th>Starting current (kA)</th><th>Voltage dip (%)</th><th>Time to reach speed (s)</th></tr></thead>
      <tbody>${results.map(result => `<tr><th scope="row">${escapeHtml(result.label)}</th><td>${result.status === 'incomplete' ? statusBadgeHtml('na', 'Incomplete') : statusBadgeHtml(result.status === 'pass' ? 'pass' : 'fail')}</td><td>${escapeHtml(METHOD_NAMES[result.starterType] || result.starterType)}</td><td>${result.fullLoadAmps.toFixed(1)}</td><td>${result.inrushKA.toFixed(3)}</td><td>${result.voltageSagPct.toFixed(2)}</td><td>${timeText(result)}</td></tr>`).join('')}</tbody>
    </table></div>`;
}

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', () => {
    const byId = id => document.getElementById(id);
    const loadBtn = byId('load-motors-btn');
    const runBtn = byId('run-motors-btn');
    const exportBtn = byId('export-motors-btn');
    const inputs = byId('motor-inputs');
    const readiness = byId('motorstart-readiness');
    const resultsElement = byId('motorstart-results');
    if (!loadBtn || !runBtn || !exportBtn || !inputs || !readiness || !resultsElement) return;
    const projectOverrides = new Set();
    let projectInputModel = getProjectInputModel();
    let sourceById = new Map();
    let lastStudy = null;
    let typedCount = 0;

    const rowsNow = () => [...inputs.querySelectorAll('tbody tr')];
    const rowOf = id => rowsNow().find(row => row.dataset.id === id);
    const nameOf = row => row.querySelector('.motor-tag')?.value.trim() || row.querySelector('.motor-name strong')?.textContent || 'Motor';
    const say = (kind, title, text) => { readiness.innerHTML = title ? `<div class="result-card result-${kind}"><strong>${escapeHtml(title)}</strong>${text ? `<p>${escapeHtml(text)}</p>` : ''}</div>` : ''; };

    const detail = mountMotorDetail({
      host: byId('motor-detail'), chart: byId('motorstart-chart'), inputs,
      rows: () => rowsNow().map(row => ({ id: row.dataset.id, name: nameOf(row) })),
      rowOf,
      resultOf: id => lastStudy?.results.find(result => result.id === id) || null,
      criteria: () => lastStudy?.criteria || readCriteria(),
    });

    function readCriteria() {
      return { maxVoltageSagPct: Number(byId('max-sag-pct').value), maxAccelerationTimeSec: Number(byId('max-accel-sec').value) };
    }

    /** Prepares the rows a table was just given. */
    function wireRows(rows) {
      rows.forEach(row => {
        const component = sourceById.get(row.dataset.id);
        showStarterFields(row, component, { fill: true });
        tagMotorRow(row, component, projectOverrides);
        row.querySelector('.motor-starter').addEventListener('change', () => showStarterFields(row, component, { fill: true }));
        row.querySelector('.motor-tag')?.addEventListener('input', () => detail.refresh());
      });
    }

    function addTypedMotor() {
      typedCount += 1;
      const motor = typedMotor(typedCount);
      sourceById.set(motor.id, motor);
      inputs.querySelector('tbody').insertAdjacentHTML('beforeend', motorRowsHtml([motor]));
      const row = rowOf(motor.id);
      wireRows([row]);
      return row;
    }

    function loadMotors() {
      projectOverrides.clear();
      projectInputModel = getProjectInputModel();
      const { motors } = projectInputModel;
      typedCount = 0;
      sourceById = new Map(motors.map(motor => [motor.id, motor]));
      inputs.innerHTML = `<div class="table-scroll"><table class="data-table motor-start-input-table" aria-label="Motors to study">${MOTOR_TABLE_HEAD}<tbody>${motorRowsHtml(motors)}</tbody></table></div>${LOAD_SHAPES_HTML}`;
      wireRows(rowsNow());
      // With no motor in the project there is one blank row, so that a single motor can be studied at once.
      if (!motors.length) addTypedMotor();
      runBtn.disabled = false;
      detail.refresh();
    }

    function showStudy(study, { assessment = null } = {}) {
      lastStudy = study;
      resultsElement.innerHTML = `<div id="motorstart-answer"></div>${resultHtml(study)}`;
      renderAnswer(byId('motorstart-answer'), describeStudyAnswer('motorStart', study, { assessment }), {
        onAction: () => {
          const failing = study.results.filter(result => result.status !== 'pass').sort((a, b) => b.voltageSagPct - a.voltageSagPct)[0];
          const starter = rowOf(failing?.id)?.querySelector('.motor-starter');
          starter?.scrollIntoView?.({ block: 'center' });
          starter?.focus();
        },
      });
      exportBtn.disabled = false;
      detail.refresh();
    }

    loadBtn.addEventListener('click', () => {
      lastStudy = null;
      exportBtn.disabled = true;
      resultsElement.innerHTML = '<p class="field-hint" data-no-result>Not run yet.</p>';
      say();
      loadMotors();
    });
    loadMotors();

    byId('add-motor-btn').addEventListener('click', () => {
      const row = addTypedMotor();
      detail.show(row.dataset.id);
      row.querySelector('.motor-tag').focus();
    });
    inputs.addEventListener('click', event => {
      const row = event.target.closest?.('.motor-remove-btn')?.closest('tr');
      if (!row) return;
      sourceById.delete(row.dataset.id);
      row.remove();
      detail.refresh();
    });

    if (projectInputModel.motors.length) {
      renderProjectInputPanel({
        container: document.querySelector('.main-content > .card'),
        title: 'Motors of this project',
        summary: 'Names and electrical values come from the One-Line, the Equipment List and the Load List. A drive or starter drawn above a motor says how that motor starts. What you change here stays in this study.',
        bindings: projectInputModel.panelBindings,
        missing: projectInputModel.missing,
        onRefresh: () => loadBtn.click(),
      });
      // It says which motors have no source R and X. Once every row has them, nothing is missing any more.
      const missingLine = document.querySelector('.project-input-panel__missing');
      const checkMissing = () => { if (missingLine) missingLine.hidden = rowsNow().every(row => ['r', 'x'].every(name => row.querySelector(`.motor-${name}`)?.value.trim())); };
      inputs.addEventListener('input', checkMissing);
      loadBtn.addEventListener('click', checkMissing);
      checkMissing();
    } else {
      loadBtn.hidden = true;
    }

    const saved = getStudies()?.motorStart;
    if (Array.isArray(saved?.results) && saved.results.length && saved.results.every(result => Number.isFinite(result?.voltageSagPct))) {
      if (saved.criteria) {
        byId('max-sag-pct').value = saved.criteria.maxVoltageSagPct;
        byId('max-accel-sec').value = saved.criteria.maxAccelerationTimeSec;
      }
      showStudy(saved, { assessment: getStudyAssessments().motorStart });
    }

    runBtn.addEventListener('click', () => {
      clearFieldMessages(document.querySelector('main'));
      const criteria = readCriteria();
      const wrong = [['max-sag-pct', criteria.maxVoltageSagPct, 'Enter a voltage dip above 0%.'], ['max-accel-sec', criteria.maxAccelerationTimeSec, 'Enter a time above 0 s.']].filter(([, value]) => !(value > 0));
      const picked = rowsNow().filter(row => row.querySelector('.motor-selected')?.checked);
      const block = (title, text) => {
        say('warn', title, text);
        lastStudy = null;
        resultsElement.innerHTML = '<p class="field-hint" data-no-result>No result for these inputs.</p>';
        exportBtn.disabled = true;
        detail.refresh();
      };
      if (wrong.length) { block('Input review required', 'Complete the marked fields.'); wrong.forEach(([id, , text]) => showFieldMessage(byId(id), text, { focus: true })); return; }
      if (!picked.length) { block('Tick at least one motor.', ''); return; }
      const all = picked.map(row => { const input = readMotorRow(row, sourceById.get(row.dataset.id)); return { row, input, missing: missingInRow(row, input) }; });
      const ready = all.filter(({ input }) => validateMotorStartInput(input).ready);
      const open = all.filter(item => !ready.includes(item));
      const notChecked = open.map(({ row, input }) => ({ label: nameOf(row), reason: `needs ${validateMotorStartInput(input).errors.join(', ').replace('Thevenin R or X', 'supply R or X').replace('combined inertia', 'inertia')}` }));
      if (!ready.length) {
        block('Input review required', `${open.length === 1 ? 'The motor needs' : 'No motor can be studied yet. Each needs'} the marked values.`);
        showFieldMessages(open.flatMap(({ missing }) => missing));
        return;
      }

      const cases = ready.map(({ input }) => input);
      const runContext = captureStudyRunContext('motorStart', {
        inputs: { criteria, cases },
        options: { criteria },
        assumptions: ['Thevenin motor-start screening uses the selected motor cases and active project network inputs.'],
      });
      const results = cases.map(input => calculateMotorStartCase(input, criteria));
      const snapshot = createStudyInputSnapshot('motorStart', { criteria, cases }, projectInputModel.bindingsById, projectOverrides);
      const study = withStudyProvenance({
        runAt: new Date().toISOString(),
        method: 'Thevenin screening',
        criteria,
        cases,
        results,
        ...(notChecked.length ? { notChecked } : {}),
        ...summarizeMotorStartDemand(cases, results),
      }, snapshot);
      showStudy(study);
      detail.show(ready[0].row.dataset.id, { ifNone: true });
      open.forEach(({ missing }) => missing.forEach(([control, text]) => showFieldMessage(control, text)));
      const untimed = ready.filter((item, index) => results[index].accelTime === null);
      const unconfirmed = ready.filter(({ input }) => input.unconfirmed);
      unconfirmed.forEach(({ row, input }) => unconfirmedInRow(row, input).forEach(([control, text]) => showFieldMessage(control, text)));
      untimed.forEach(({ row }) => showFieldMessage(row.querySelector('.motor-load'), 'Enter the load torque to work out the time.'));
      saveShownStudy('motorStart', study, runContext);
      say(open.length || untimed.length || unconfirmed.length ? 'warn' : 'ok', `${results.length} of ${all.length} ${all.length === 1 ? 'motor' : 'motors'} studied.`, `${describeWhereSaved()} The largest start is ${study.controllingMotor?.label || 'the motor'}, ${study.startingKva.toFixed(0)} kVA${results.find(result => result.id === study.controllingMotor?.id)?.starterType === 'vfd' ? ' through its drive' : ' at a power factor of about 0.2 to 0.4'}.${open.length ? ' The others need the marked values.' : ''}${untimed.length ? ` The time to reach speed is not worked out for ${untimed.length === 1 ? 'one motor' : `${untimed.length} motors`}, because the load torque is missing.` : ''}${unconfirmed.length ? ` ${unconfirmed.length === 1 ? 'One motor rests' : `${unconfirmed.length} motors rest`} on values that came with the library symbol and that nobody confirmed.` : ''}`);
    });

    exportBtn.addEventListener('click', () => {
      if (!lastStudy) return;
      const headers = ['motor', 'starter', 'fullLoadAmps', 'startingKA', 'voltageSagPct', 'accelerationTimeSec', 'status', 'freshness', 'eligibility', 'resultStatus', 'calculationVersion', 'calculatedAt', 'assumptions', 'warnings', 'provenance'];
      const lifecycle = studyExportMetadata(lastStudy, { assessment: getStudyAssessments().motorStart });
      const rows = lastStudy.results.map(result => ({
        motor: result.label,
        starter: result.starterType,
        fullLoadAmps: result.fullLoadAmps,
        startingKA: result.inrushKA,
        voltageSagPct: result.voltageSagPct,
        accelerationTimeSec: result.accelTime === null || result.reachedSpeed === false ? timeText(result) : result.accelTime,
        status: result.status,
        freshness: lifecycle.freshness,
        eligibility: lifecycle.resultEligibility,
        resultStatus: lifecycle.resultStatus,
        calculationVersion: lifecycle.calculationVersion,
        calculatedAt: lifecycle.calculatedAt,
        assumptions: lifecycle.assumptions,
        warnings: lifecycle.warnings,
        provenance: lifecycle.provenance,
      }));
      downloadCSV(headers, rows, 'motor-start-results.csv');
    });
  });
}
