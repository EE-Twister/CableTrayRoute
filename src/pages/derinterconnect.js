import { derChecks } from '../../analysis/answers/derInterconnectAnswer.mjs';
import { harmonicLimitPct, impedanceMva, runDERInterconnectStudy, sourceImpedancePu, SOURCE_TOLERANCE } from '../../analysis/derInterconnect.mjs';
import { tidyNumber } from '../../analysis/answerModel.mjs';
import { studyLifecycleMetadataLines } from '../../analysis/studyExportMetadata.mjs';
import { captureStudyRunContext, getStudies, getStudyAssessments } from '../../dataStore.mjs';
import { clearFieldMessages, showFieldMessages, showInputError } from '../components/fieldMessage.js';
import { createInputSketch } from '../components/inputSketch.mjs';
import { needNumber, readNumber, reportProblems } from '../components/numberFields.js';
import { mountProjectPicker } from '../components/projectPicker.js';
import { statusBadgeHtml } from '../components/resultViz.mjs';
import { mountSiteDataStrip } from '../components/siteDataStrip.js';
import { initStudyApprovalPanel } from '../components/studyApproval.js';
import { linkFieldsToProject } from '../components/valueSourceTag.js';
import { escapeHtml } from '../htmlUtils.mjs';
import { readProjectValues } from '../projectValues.js';
import { connectionFields, inverterFields, inverterValues, INVERTER_SOURCE } from '../quality/derProject.mjs';
import { placeOptions } from '../quality/placeOptions.mjs';
import { draw, fields, title } from '../quality/rideWindow.mjs';
import { goToField, showStudyAnswer } from '../quality/studyAnswer.mjs';
import { usedStudies } from '../quality/usedStudies.mjs';
import { saveShownStudy } from '../saveShownStudy.mjs';
import { siteFieldsFor } from '../siteFieldMap.mjs';

const byId = id => document.getElementById(id);
/** The last result on the page: { inputs, result }. */
let shown = null;

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();

  initStudyApprovalPanel('derInterconnect');

  // The limits beside the inputs are the ones the check uses.
  document.querySelectorAll('.harm-limit').forEach(cell => {
    cell.textContent = harmonicLimitPct(cell.dataset.order).toFixed(1);
  });

  const site = mountSiteDataStrip({ before: byId('site-strip-place'), fields: siteFieldsFor('derinterconnect.html') });
  const saved = getStudies().derInterconnect;
  if (saved?.inputs) restoreForm(saved.inputs);
  site.restored();

  // --- The connection point from the One-Line and Short Circuit, the unit from the inverter study ---
  const values = readProjectValues();
  const places = placeOptions(values);
  const savedPlace = places.some(place => place.value === saved?.inputs?.connection_item) ? saved.inputs.connection_item : '';
  // What the last run took from the inverter study still belongs to it after a reload.
  const kept = saved?.inputs?.from_inverter_study || [];
  const fromInverter = inverterFields(inverterValues(getStudies().ibr).filter(item => kept.includes(item.id)));
  const link = linkFieldsToProject({ fields: { ...connectionFields(values, savedPlace), ...fromInverter }, keep: saved ? 'all' : [] });
  const picker = mountProjectPicker({
    host: byId('der-project'), id: 'der-project-item', label: 'Bus where the DER connects', options: places, value: savedPlace,
    hint: 'Fills the voltage and the fault level from Short Circuit.',
    onPick: place => {
      ['line-r', 'line-x'].forEach(id => { byId(id).value = ''; });
      link.update(connectionFields(values, place), { force: true });
      checkSource();
    },
  });
  const sketch = createInputSketch({ host: byId('der-sketch'), title, fields, draw });

  const form = byId('der-study-form');
  form.addEventListener('input', checkSource);
  checkSource();

  form.addEventListener('submit', event => {
    event.preventDefault();
    // A message can be about two fields, so filling in one doesn't take it off the other.
    clearFieldMessages(form);
    const problems = [];
    const wrongOrders = [...document.querySelectorAll('.harm-input')].filter(field => field.value.trim() && !(Number(field.value) >= 0)).map(field => [field, 'Enter 0% or more, or leave it blank.']);
    const inputs = readInputs(problems);
    if (reportProblems(problems) || showFieldMessages(wrongOrders)) return;
    inputs.connection_item = picker.value;
    inputs.from_inverter_study = Object.entries(link.records()).filter(([, record]) => record.state === 'study' && record.source === INVERTER_SOURCE).map(([id]) => id);
    const runContext = captureStudyRunContext('derInterconnect', { inputs, options: inputs, dependencies: usedStudies(link.records()) });
    let result;
    try {
      result = runStudy(inputs);
    } catch (error) {
      showInputError(error, { title: 'Study not run', form });
      return;
    }
    renderResults({ inputs, result });
    saveShownStudy('derInterconnect', { inputs, result }, runContext);
  });

  byId('reset-form-btn').addEventListener('click', () => {
    form.reset();
    byId('study-results').classList.add('hidden');
    byId('ibr-changes').textContent = '';
    checkSource();
    sketch.refresh();
  });

  byId('import-ibr-btn').addEventListener('click', () => fillFromInverter(link));
  byId('export-csv-btn').addEventListener('click', exportCSV);

  if (saved?.result) renderResults(saved, { restored: true });
});

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

const typedImpedance = () => Boolean(byId('line-r').value.trim() || byId('line-x').value.trim());

/** Says what fault level the entries stand for, and when two of them don't fit together. */
function checkSource() {
  const [mva, kv, faultKa] = ['sc-mva', 'pcc-kv', 'existing-fault-ka'].map(readNumber);
  const lines = [];
  const far = (a, b) => Math.abs(a / b - 1) > SOURCE_TOLERANCE;
  if (mva > 0 && kv > 0) {
    const amps = mva / (Math.sqrt(3) * kv);
    lines.push(`${tidyNumber(mva)} MVA at ${tidyNumber(kv)} kV is ${tidyNumber(amps, 2)} kA.${faultKa > 0 && far(faultKa, amps) ? ` The existing fault current below is ${tidyNumber(faultKa, 2)} kA. Check which one is right.` : ''}`);
  }
  const own = typedImpedance() ? impedanceMva(readNumber('line-r') ?? 0, readNumber('line-x') ?? 0) : null;
  if (own && mva > 0 && far(own, mva)) lines.push(`The impedance you entered stands for ${tidyNumber(own)} MVA, not ${tidyNumber(mva)} MVA. The voltage is worked out with the impedance.`);
  byId('source-check').textContent = lines.join(' ');
}

/** @param {Array<[string, string]>} problems */
function readInputs(problems) {
  const above = (id, text) => needNumber(id, problems, text, value => value > 0);
  const inputs = {
    der_type: byId('der-type').value,
    der_label: byId('der-label').value.trim(),
    der_kw: above('der-kw', 'Enter the rated power, above 0 kW.'),
    der_kva: above('der-kva', 'Enter the rating of the inverter, above 0 kVA.'),
    der_kvar: byId('der-kvar').value.trim() ? needNumber('der-kvar', problems, 'Enter a number, or leave it blank for 0.') : 0,
    category_1547: byId('der-1547-category').value,
    rt_category: byId('der-rt-category').value,
    pcc_kv: above('pcc-kv', 'Enter the voltage, above 0 kV.'),
    v_pcc_pu: needNumber('pcc-v-pu', problems, 'Enter the voltage before the DER, about 0.9 to 1.1 pu.', value => value > 0.5 && value < 1.5),
    sc_mva: above('sc-mva', 'Enter the short-circuit MVA, above 0.'),
    source_xr: null,
    source_typed: typedImpedance(),
    device_int_ka: above('device-int-ka', 'Enter the interrupting rating, above 0 kA.'),
    existing_fault_ka: above('existing-fault-ka', 'Enter the fault current without the DER, above 0 kA.'),
    k_limit: needNumber('k-limit', problems, 'Enter a factor of 1 or more.', value => value >= 1),
    freq_hz: Number(byId('system-freq').value),
    ai_trip_time: needNumber('ai-trip-time', problems, 'Enter the clearing time, 0 s or more.', value => value >= 0),
    ai_agreed_limit: needNumber('ai-agreed-limit', problems, 'Enter 2 to 5 s.', value => value >= 2 && value <= 5),
    ai_method: byId('ai-method').value,
    v_rt_lo: above('v-rt-lo', 'Enter a voltage above 0 pu.'),
    v_rt_hi: above('v-rt-hi', 'Enter a voltage above 0 pu.'),
    f_rt_lo: above('f-rt-lo', 'Enter a frequency above 0 Hz.'),
    f_rt_hi: above('f-rt-hi', 'Enter a frequency above 0 Hz.'),
    thd_pct: needNumber('harm-thd', problems, 'Enter the total distortion, 0% or more.', value => value >= 0),
    individual_harmonics: [...document.querySelectorAll('.harm-input')].map(input => ({ order: Number(input.dataset.order), pct: input.value.trim() ? Number(input.value) : null })),
  };
  if (inputs.source_typed) {
    inputs.line_r = needNumber('line-r', problems, 'Enter the resistance too, 0 or more.', value => value >= 0);
    inputs.line_x = needNumber('line-x', problems, 'Enter the reactance too, 0 or more.', value => value >= 0);
  } else {
    inputs.source_xr = needNumber('source-xr', problems, 'Enter the X/R of the source, 0 or more.', value => value >= 0);
    if (inputs.sc_mva > 0 && inputs.source_xr !== null && inputs.source_xr >= 0) {
      const { r_pu: r, x_pu: x } = sourceImpedancePu(inputs.sc_mva, inputs.source_xr);
      Object.assign(inputs, { line_r: r, line_x: x });
    }
  }
  return inputs;
}

const runStudy = inputs => runDERInterconnectStudy({
  pcc_voltage: { v_pcc_pu: inputs.v_pcc_pu, der_rated_kW: inputs.der_kw, der_rated_kVAR: inputs.der_kvar, sc_MVA: inputs.sc_mva, r_pu: inputs.line_r, x_pu: inputs.line_x },
  fault_impact: { der_rated_kVA: inputs.der_kva, v_ll_kV: inputs.pcc_kv, existing_fault_kA: inputs.existing_fault_ka, device_interrupting_kA: inputs.device_int_ka, k_limit: inputs.k_limit },
  anti_islanding: { trip_time_s: inputs.ai_trip_time, agreed_limit_s: inputs.ai_agreed_limit, monitoring_type: inputs.ai_method },
  ride_through: { category: inputs.rt_category, v_rt_lo_pu: inputs.v_rt_lo, v_rt_hi_pu: inputs.v_rt_hi, f_rt_lo_hz: inputs.f_rt_lo, f_rt_hi_hz: inputs.f_rt_hi, frequency_hz: inputs.freq_hz },
  // A blank order isn't checked. Read as 0%, it would pass.
  harmonics: { thd_pct: inputs.thd_pct, individual_harmonics: inputs.individual_harmonics.filter(item => item.pct !== null) },
});

/** Takes the unit's values from the inverter study, and lists each with its old and new value. */
function fillFromInverter(link) {
  const host = byId('ibr-changes');
  const found = inverterValues(getStudies().ibr);
  const page = '<a href="ibr.html">Inverter-Based Resources</a>';
  if (!found.some(item => item.value !== null)) {
    host.innerHTML = `<p class="field-hint">There is no inverter study in this project. Run ${page} first, or type the values.</p>`;
    return;
  }
  const old = Object.fromEntries(found.map(item => [item.id, byId(item.id).value]));
  link.update(inverterFields(found), { force: true });
  const text = value => escapeHtml(value === '' || value === null ? 'blank' : String(value));
  const stale = getStudyAssessments().ibr?.freshness === 'stale';
  host.innerHTML = `
    ${stale ? `<p class="field-hint">Something changed after the inverter study was run. Check ${page}.</p>` : ''}
    <table class="results-table" aria-label="Values from the inverter study">
      <thead><tr><th scope="col">Value</th><th scope="col">Was</th><th scope="col">Now</th></tr></thead>
      <tbody>${found.map(item => `<tr><th scope="row">${escapeHtml(item.label)}${item.unit ? ` (${item.unit})` : ''}</th><td>${text(old[item.id])}</td><td>${item.value === null
        ? `Not found. Run the ${escapeHtml(item.tab)} tab` : `${text(item.value)}${String(item.value) === old[item.id] ? ', the same' : ''}`}</td></tr>`).join('')}</tbody>
    </table>`;
}

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

/** @param {{ restored?: boolean }} [options] `restored` for the result that was saved earlier */
function renderResults(saved, { restored = false } = {}) {
  shown = saved;
  const { result } = saved;
  byId('study-results').classList.remove('hidden');
  byId('summary-tbody').innerHTML = derChecks(saved).map(check => `<tr>
    <th scope="row">${escapeHtml(check.name)}</th>
    <td>${check.pass ? statusBadgeHtml('pass', 'Pass') : statusBadgeHtml('fail', 'Fail')}</td>
    <td>${escapeHtml(check.value)}</td><td>${escapeHtml(check.limit)}</td><td>${escapeHtml(check.standard)}</td>
  </tr>`).join('');
  const { pcc_voltage: volts, fault_impact: fault, harmonics } = result;
  const number = (value, digits) => (Number.isFinite(value) ? value.toFixed(digits) : '–');
  const rows = [
    ['Voltage change by the DER', `${number(volts.delta_v_pct, 3)}%`],
    ['ANSI C84.1 Range B, for short times', volts.rangeB_pass ? 'Inside 0.917 to 1.058 pu' : 'Outside 0.917 to 1.058 pu'],
    ['Rated current of the inverter', `${number(fault.ibr_rated_A, 1)} A`],
    ['Fault current of the inverter', `${number(fault.ibr_fault_A, 1)} A`],
    ['Spare interrupting rating of the device', `${number(fault.interrupting_margin_pct, 1)}%`],
    ['Total harmonic distortion', `${number(harmonics.thd_pct, 2)}%, limit ${number(harmonics.thd_limit_pct, 0)}%`],
    ['Harmonic orders above their limit', harmonics.violations.length ? harmonics.violations.map(item => `order ${item.order}: ${item.actual_pct}% against ${item.limit_pct}%`).join('; ') : 'None'],
  ];
  byId('detail-tbody').innerHTML = rows.map(([name, value]) => `<tr><th scope="row">${escapeHtml(name)}</th><td>${escapeHtml(value)}</td></tr>`).join('');
  showStudyAnswer(byId('der-answer'), 'derInterconnect', saved, { restored, onAction: goToField });
}

function exportCSV() {
  if (!shown?.result) return;
  const cell = value => `"${String(value ?? '').replace(/"/g, '""')}"`;
  const lines = [
    'Check,Standard,Limit,Value,Result',
    ...derChecks(shown).map(check => [cell(check.name), cell(check.standard), cell(check.limit), cell(check.value), check.pass ? 'PASS' : 'FAIL'].join(',')),
    `Screening,,,,${shown.result.overall_pass ? 'PASS' : 'FAIL'}`,
    ...studyLifecycleMetadataLines(shown.result, { assessment: getStudyAssessments().derInterconnect }),
  ];
  downloadText(lines.join('\n'), 'der-interconnect-study.csv', 'text/csv');
}

// ---------------------------------------------------------------------------
// Restore form
// ---------------------------------------------------------------------------

function restoreForm(inputs) {
  setValue('der-label', inputs.der_label);
  setSelect('der-type', inputs.der_type);
  setValue('der-kw', inputs.der_kw);
  setValue('der-kva', inputs.der_kva);
  setValue('der-kvar', inputs.der_kvar);
  // Older studies could hold a Category C, which the standard doesn't have.
  setSelect('der-1547-category', ['A', 'B'].includes(inputs.category_1547) ? inputs.category_1547 : '');
  setSelect('der-rt-category', inputs.rt_category);
  setValue('pcc-kv', inputs.pcc_kv);
  setValue('pcc-v-pu', inputs.v_pcc_pu);
  setValue('sc-mva', inputs.sc_mva);
  // Studies saved before X/R was asked for hold an impedance that somebody typed.
  const typed = inputs.source_typed ?? inputs.line_r !== undefined;
  setValue('line-r', typed ? inputs.line_r : '');
  setValue('line-x', typed ? inputs.line_x : '');
  byId('own-impedance').open = typed;
  setValue('source-xr', inputs.source_xr);
  setValue('device-int-ka', inputs.device_int_ka);
  setValue('existing-fault-ka', inputs.existing_fault_ka);
  setValue('k-limit', inputs.k_limit);
  setSelect('system-freq', inputs.freq_hz);
  setValue('ai-trip-time', inputs.ai_trip_time);
  setValue('ai-agreed-limit', inputs.ai_agreed_limit);
  setSelect('ai-method', inputs.ai_method);
  setValue('v-rt-lo', inputs.v_rt_lo);
  setValue('v-rt-hi', inputs.v_rt_hi);
  setValue('f-rt-lo', inputs.f_rt_lo);
  setValue('f-rt-hi', inputs.f_rt_hi);
  setValue('harm-thd', inputs.thd_pct);
  if (inputs.individual_harmonics) {
    inputs.individual_harmonics.forEach(h => {
      const el = document.querySelector(`.harm-input[data-order="${h.order}"]`);
      if (el) el.value = h.pct ?? '';
    });
  }
}

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------

function setValue(id, val) {
  const el = document.getElementById(id);
  if (el && val !== undefined && val !== null) el.value = val;
}

function setSelect(id, val) {
  const el = document.getElementById(id);
  if (el && val !== undefined) el.value = val;
}

function downloadText(content, filename, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
