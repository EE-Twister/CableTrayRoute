import { tidyNumber } from './analysis/answerModel.mjs';
import { ctRatioMismatch, runDifferentialStudy, TEST_CASES } from './analysis/differentialProtection.mjs';
import { studyLifecycleMetadataRows } from './analysis/studyExportMetadata.mjs';
import { captureStudyRunContext, getStudies, getStudyAssessments } from './dataStore.mjs';
import { downloadCSV } from './reports/reporting.mjs';
import { mountChart } from './src/components/chartKit.mjs';
import { showInputError } from './src/components/fieldMessage.js';
import { needNumber, readNumber, reportProblems } from './src/components/numberFields.js';
import { mountProjectPicker } from './src/components/projectPicker.js';
import { initStudyApprovalPanel } from './src/components/studyApproval.js';
import { linkFieldsToProject } from './src/components/valueSourceTag.js';
import { escapeHtml } from './src/htmlUtils.mjs';
import { readProjectValues } from './src/projectValues.js';
import { relayCurveModel } from './src/quality/differentialChart.mjs';
import { zoneFields, zoneOptions, zoneTypeOf } from './src/quality/differentialProject.mjs';
import { goToField, showStudyAnswer } from './src/quality/studyAnswer.mjs';
import { usedStudies } from './src/quality/usedStudies.mjs';
import { saveShownStudy } from './src/saveShownStudy.mjs';

/** What to enter for the two currents in each case. */
const CASE_HINTS = {
  load: 'The current goes in at one side and out at the other: enter the second one with a minus. The relay must not trip.',
  outside: 'The largest fault current that passes through the zone. Enter the second one with a minus. The relay must not trip.',
  inrush: 'The current flows on the side that is switched on, and the other side is 0. The second harmonic must hold the relay back.',
  inside: 'The fault current that comes from each side, both without a minus. A side with no supply is 0. The relay must trip.',
  '': 'Without a case the page only says what the relay does, not whether that is right.',
};

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();

  const byId = id => document.getElementById(id);
  const form = byId('diff-form');
  const resultsDiv = byId('results');
  const exportBtn = byId('export-btn');
  const zoneType = byId('zone-type');
  const testCase = byId('test-case');
  let shown = null;
  let chart = null;

  initStudyApprovalPanel('differentialProtection');

  // --- Restore the saved result ---
  const saved = getStudies().differentialProtection;
  if (saved) {
    restoreForm({ ...saved.inputs, systemLabel: saved.systemLabel ?? saved.inputs?.systemLabel, zoneType: saved.zoneType ?? saved.inputs?.zoneType });
    renderResults(saved, { restored: true });
  }

  // --- Voltages from the One-Line and fault currents from Short Circuit ---
  const values = readProjectValues();
  const places = zoneOptions();
  const savedPlace = places.some(place => place.value === saved?.inputs?.zoneItem) ? saved.inputs.zoneItem : '';
  const link = linkFieldsToProject({ fields: zoneFields(values, savedPlace, testCase.value), keep: saved ? 'all' : [] });
  const picker = mountProjectPicker({
    host: byId('diff-project'), id: 'diff-project-item', label: 'Protected equipment', options: places, value: savedPlace,
    hint: 'Fills the voltages, and the currents of the case you test. CT ratios are not in the project.',
    onPick: (place, label) => {
      byId('system-label').value = label;
      if (place) zoneType.value = zoneTypeOf(place);
      link.update(zoneFields(values, place, testCase.value), { force: true });
      followZone();
    },
  });
  testCase.addEventListener('change', () => {
    // The currents belong to the case. What somebody typed stays, and its tag offers the project's value.
    const next = zoneFields(values, picker.value, testCase.value);
    link.update(Object.fromEntries(['ia-amps', 'ib-amps', 'second-harm-pct'].map(id => [id, next[id]])));
    followInputs();
  });

  zoneType.addEventListener('change', followZone);
  form.addEventListener('input', followInputs);
  byId('use-tap').addEventListener('click', () => {
    const tap = byId('tap-setting');
    tap.value = String(Number(nominalTap().toFixed(3)));
    ['input', 'change'].forEach(type => tap.dispatchEvent(new Event(type, { bubbles: true })));
  });
  followZone();

  form.addEventListener('submit', event => {
    event.preventDefault();
    const problems = [];
    const inputs = readInputs(problems);
    if (reportProblems(problems)) return;
    let result;
    let runContext;
    try {
      runContext = captureStudyRunContext('differentialProtection', { inputs, options: inputs, dependencies: usedStudies(link.records()) });
      result = runDifferentialStudy(inputs);
      result.inputs.zoneItem = inputs.zoneItem;
    } catch (error) {
      showInputError(error, { title: 'Study not run', form });
      return;
    }
    renderResults(result);
    saveShownStudy('differentialProtection', result, runContext);
  });

  exportBtn.addEventListener('click', () => { if (shown) exportCSV(shown); });

  // ---------------------------------------------------------------------------

  /** Shows the inputs that this kind of zone has. */
  function followZone() {
    byId('voltage-rows').hidden = zoneType.value !== '87T';
    byId('harmonic-fieldset').hidden = zoneType.value === '87B';
    byId('second-harm-row').hidden = zoneType.value === '87G';
    followInputs();
  }

  /** The tap that fits the CT ratios and voltages, or null while one is missing. */
  function nominalTap() {
    const [ct1, ct2] = [readNumber('ct1-ratio'), readNumber('ct2-ratio')];
    const [kv1, kv2] = zoneType.value === '87T' ? [readNumber('voltage1-kv'), readNumber('voltage2-kv')] : [1, 1];
    return [ct1, ct2, kv1, kv2].every(value => value > 0) ? ctRatioMismatch(ct1, ct2, 1, kv1, kv2).nominalTap : null;
  }

  /** The tap that fits, and the curve with the test point, as the inputs change. */
  function followInputs() {
    byId('test-case-hint').textContent = CASE_HINTS[testCase.value] ?? CASE_HINTS[''];
    const tap = nominalTap();
    const off = tap && readNumber('tap-setting') > 0 ? ctRatioMismatch(readNumber('ct1-ratio'), readNumber('ct2-ratio'), readNumber('tap-setting'), ...(zoneType.value === '87T' ? [readNumber('voltage1-kv'), readNumber('voltage2-kv')] : [1, 1])).mismatchPct : null;
    byId('nominal-tap').textContent = tap ? `The tap that fits is ${tidyNumber(tap, 3)}.${off === null ? '' : off > 5 ? ` Yours is ${tidyNumber(off, 1)}% off, and 5% is the limit.` : ` Yours is ${tidyNumber(off, 1)}% off.`}` : 'Enter the CT ratios and voltages to see the tap that fits.';
    byId('use-tap').hidden = !tap || Number(tap.toFixed(3)) === readNumber('tap-setting');

    const problems = [];
    const inputs = readInputs(problems);
    let model = null;
    try { model = problems.length ? null : relayCurveModel(runDifferentialStudy(inputs)); } catch { /* the message comes with Run */ }
    byId('diff-chart').hidden = !model;
    byId('diff-chart-missing').hidden = Boolean(model);
    if (!model) return;
    if (chart) chart.update(model); else chart = mountChart(byId('diff-chart'), model);
  }

  function readInputs(problems) {
    const above = (id, text) => needNumber(id, problems, text, value => value > 0);
    const kind = zoneType.value;
    const transformer = kind === '87T';
    const inputs = {
      systemLabel: byId('system-label').value.trim(),
      zoneType: kind,
      zoneItem: picker.value,
      testCase: testCase.value,
      ct1Ratio: above('ct1-ratio', 'Enter the primary current of the CT, such as 600 for 600:5.'),
      ct2Ratio: above('ct2-ratio', 'Enter the primary current of the CT, such as 1000 for 1000:5.'),
      ctSecondary: Number(byId('ct-secondary').value),
      tapSetting: above('tap-setting', 'Enter a tap above 0.'),
      // On a bus or a generator both sides have the same voltage, and only the ratio counts.
      voltage1Kv: transformer ? above('voltage1-kv', 'Enter the voltage of this side in kV.') : 1,
      voltage2Kv: transformer ? above('voltage2-kv', 'Enter the voltage of this side in kV.') : 1,
      slope1: needNumber('slope1', problems, 'Enter a slope between 0 and 100%.', value => value > 0 && value < 100) / 100,
      slope2: needNumber('slope2', problems, 'Enter a slope above slope 1.', value => value > (readNumber('slope1') ?? 0)) / 100,
      minPickupPu: above('min-pickup', 'Enter a pickup above 0 pu.'),
      breakpointPu: above('breakpoint', 'Enter a breakpoint above 0 pu.'),
      unrestrainedPu: byId('unrestrained-pu').value.trim() ? above('unrestrained-pu', 'Enter a pickup above 0 pu, or leave it blank.') : null,
      iaA: needNumber('ia-amps', problems, 'Enter the current at terminal 1. 0 is allowed.'),
      ibA: needNumber('ib-amps', problems, 'Enter the current at terminal 2. 0 is allowed.'),
      secondHarmPct: 0,
      fifthHarmPct: 0,
    };
    const percent = id => needNumber(id, problems, 'Enter 0 to 100%.', value => value >= 0 && value <= 100);
    if (transformer) inputs.secondHarmPct = percent('second-harm-pct');
    if (kind !== '87B') inputs.fifthHarmPct = percent('fifth-harm-pct');
    return inputs;
  }

  function restoreForm(inputs) {
    const set = (id, value) => { if (value !== undefined && value !== null) byId(id).value = value; };
    const percent = value => Number((value * 100).toPrecision(6));
    set('system-label', inputs.systemLabel);
    set('zone-type', inputs.zoneType);
    // Studies saved before the case was asked for open without one.
    byId('test-case').value = TEST_CASES[inputs.testCase] ? inputs.testCase : '';
    set('ct1-ratio', inputs.ct1Ratio);
    set('ct2-ratio', inputs.ct2Ratio);
    set('ct-secondary', inputs.ctSecondary);
    set('tap-setting', inputs.tapSetting);
    // Equal voltages of 1 stand for "none entered".
    const entered = inputs.voltage1Kv !== undefined && !(inputs.voltage1Kv === 1 && inputs.voltage2Kv === 1);
    byId('voltage1-kv').value = entered ? inputs.voltage1Kv : '';
    byId('voltage2-kv').value = entered ? inputs.voltage2Kv : '';
    byId('unrestrained-pu').value = inputs.unrestrainedPu ?? '';
    if (inputs.slope1 !== undefined) set('slope1', percent(inputs.slope1));
    if (inputs.slope2 !== undefined) set('slope2', percent(inputs.slope2));
    set('min-pickup', inputs.minPickupPu);
    set('breakpoint', inputs.breakpointPu);
    set('ia-amps', inputs.iaA);
    set('ib-amps', inputs.ibA);
    set('second-harm-pct', inputs.secondHarmPct);
    set('fifth-harm-pct', inputs.fifthHarmPct);
  }

  /** @param {{ restored?: boolean }} [options] `restored` for the result that was saved earlier */
  function renderResults(result, { restored = false } = {}) {
    shown = result;
    exportBtn.disabled = false;
    const { currents, tripResult, ctMismatch, harmonic, warnings = [] } = result;
    const text = value => escapeHtml(String(value ?? '–'));
    const rows = [
      ['Relay', tripResult.trip ? 'Trips' : 'Does not trip'],
      ['Operating current I<sub>op</sub>', `${currents.iOp.toFixed(4)} pu`],
      ['Restraint current I<sub>rst</sub>', `${currents.iRst.toFixed(4)} pu`],
      ['The relay trips above', `${tripResult.threshold.toFixed(4)} pu`],
      ['Distance below the curve', tripResult.trip && tripResult.marginPct < 0 ? `None. ${Math.abs(tripResult.marginPct).toFixed(1)}% above it` : `${tripResult.marginPct.toFixed(1)}%`],
      ['Harmonic restraint', harmonic.restrain ? `Active. ${text(harmonic.reason)}` : 'Not active'],
      ['Current of side 1, times the tap', `${currents.i1Pu.toFixed(4)} pu`],
      ['Current of side 2', `${currents.i2Pu.toFixed(4)} pu`],
      ['Tap that fits (V<sub>1</sub>/V<sub>2</sub> × CT<sub>1</sub>/CT<sub>2</sub>)', ctMismatch.nominalTap.toFixed(4)],
      ['Tap that is set', text(result.inputs.tapSetting)],
      ['Mismatch of the tap', `${ctMismatch.mismatchPct.toFixed(2)}%`],
      ['2nd harmonic', `${harmonic.secondPct.toFixed(1)}%`],
      ['5th harmonic', `${harmonic.fifthPct.toFixed(1)}%`],
    ];
    resultsDiv.innerHTML = `
      <div id="diff-answer"></div>
      <section class="results-section" aria-label="Differential study numbers">
        <h2>The numbers: ${text(result.systemLabel || result.zoneLabel)}</h2>
        ${warnings.length ? `<ul class="drc-findings">${warnings.map(warning => `<li class="drc-finding drc-warn"><span class="drc-msg">${text(warning)}</span></li>`).join('')}</ul>` : ''}
        <table class="results-table" aria-label="Currents, curve and tap"><tbody>${rows.map(([name, value]) => `<tr><th scope="row">${name}</th><td>${value}</td></tr>`).join('')}</tbody></table>
        <p class="field-hint">1 pu is the rated secondary current of the CTs, ${text(result.inputs.ctSecondary)} A.</p>
      </section>`;
    showStudyAnswer(byId('diff-answer'), 'differentialProtection', result, {
      restored,
      onAction: action => {
        if (action === 'tap' || action === 'case') return goToField(action === 'tap' ? 'tap-setting' : 'test-case');
        testCase.value = action;
        testCase.dispatchEvent(new Event('change', { bubbles: true }));
        return goToField('ia-amps');
      },
    });
  }

  function exportCSV(result) {
    const test = TEST_CASES[result.inputs.testCase];
    const rows = [
      ['Zone type', result.zoneType],
      ['Zone label', result.zoneLabel],
      ['System label', result.systemLabel || ''],
      ['Case tested', test?.label || 'Not chosen'],
      ['Relay does what it should', result.correct === true ? 'Yes' : result.correct === false ? 'No' : 'Not judged'],
      ['CT1 ratio', result.inputs.ct1Ratio],
      ['CT2 ratio', result.inputs.ct2Ratio],
      ['Tap setting', result.inputs.tapSetting],
      ['Nominal tap', result.ctMismatch.nominalTap],
      ['CT mismatch (%)', result.ctMismatch.mismatchPct],
      ['Slope 1 (%)', Number((result.inputs.slope1 * 100).toPrecision(6))],
      ['Slope 2 (%)', Number((result.inputs.slope2 * 100).toPrecision(6))],
      ['Min pickup (pu)', result.inputs.minPickupPu],
      ['Breakpoint (pu)', result.inputs.breakpointPu],
      ['IA (A primary)', result.inputs.iaA],
      ['IB (A primary)', result.inputs.ibA],
      ['I_op (pu)', result.currents.iOp],
      ['I_rst (pu)', result.currents.iRst],
      ['Threshold at I_rst (pu)', result.tripResult.threshold],
      ['Security margin (%)', result.tripResult.marginPct],
      ['Harmonic restraint active', result.harmonic.restrain ? 'Yes' : 'No'],
      ['Trip determination', result.tripResult.trip ? 'TRIP' : 'NO TRIP'],
      ...studyLifecycleMetadataRows(result, { assessment: getStudyAssessments().differentialProtection }).map(([key, value]) => [`Lifecycle: ${key}`, value]),
    ].map(([parameter, value]) => ({ parameter, value }));
    downloadCSV(['Parameter', 'Value'], rows, 'differential-protection.csv');
  }
});
