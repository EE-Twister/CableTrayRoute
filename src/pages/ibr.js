import { bessDispatch, ibrFaultContribution, ibrPQCapability, pvArrayOutput } from '../../analysis/ibrModeling.mjs';
import { fingerprintStudyValue } from '../../analysis/studyLifecycle.mjs';
import { captureStudyRunContext, getStudies, getStudyProvenance } from '../../dataStore.mjs';
import { mountChart } from '../components/chartKit.mjs';
import { showInputError } from '../components/fieldMessage.js';
import { needNumber, reportProblems } from '../components/numberFields.js';
import { mountProjectPicker } from '../components/projectPicker.js';
import { initStudyApprovalPanel } from '../components/studyApproval.js';
import { linkFieldsToProject } from '../components/valueSourceTag.js';
import { escapeHtml } from '../htmlUtils.mjs';
import { arrayModel, batteryModel, voltVarModel } from '../quality/ibrCharts.mjs';
import { inverterFields, inverterOptions, RATING_FIELDS } from '../quality/ibrProject.mjs';
import { goToField, showStudyAnswer } from '../quality/studyAnswer.mjs';
import { saveShownStudy } from '../saveShownStudy.mjs';

const byId = id => document.getElementById(id);
const fmt = (value, digits = 2) => (Number.isFinite(value) ? value.toFixed(digits) : '–');
// 0.9675 back to the 96.75 that was typed. Rounded to 96.8, the saved result would read as run on other inputs.
const asPercent = fraction => Number((fraction * 100).toPrecision(12));
const above = (id, problems, text) => needNumber(id, problems, text, value => value > 0);
const percent = (id, problems, low, high) => needNumber(id, problems, `Enter ${low} to ${high}%.`, value => value >= low && value <= high);
const perUnit = (id, problems) => needNumber(id, problems, 'Enter the voltage per unit, about 0.8 to 1.2.', value => value > 0 && value < 2);

/**
 * The four calculations. Each has a tab, a form, its own fields of the saved study, and a region for its answer, chart and numbers.
 * `rows` are the numbers: name, value.
 */
const TABS = {
  pv: {
    name: 'PV Array', button: 'btn-pv', form: 'pv-form', region: 'pv-results', cards: 'pv-result-cards', reset: 'pv-reset-btn', inputs: 'pvInputs', result: 'pvResult', run: pvArrayOutput, model: arrayModel,
    read: problems => ({
      irradiance_W_m2: needNumber('pv-irradiance', problems, 'Enter the irradiance, 0 W/m² or more.', value => value >= 0),
      temp_C: needNumber('pv-temp', problems, 'Enter the temperature of the cells in °C.'),
      Pstc_kW: above('pv-pstc', problems, 'Enter the rating of the panels, above 0 kW.'),
      tempCoeff_pct: needNumber('pv-tempcoeff', problems, 'Enter the coefficient, such as -0.35.'),
      inverterEff: percent('pv-inveff', problems, 50, 100) / 100,
      sRated_kVA: above('pv-srated', problems, 'Enter the rating of the inverter, above 0 kVA.'),
    }),
    restore: inputs => ({ 'pv-irradiance': inputs.irradiance_W_m2, 'pv-temp': inputs.temp_C, 'pv-pstc': inputs.Pstc_kW, 'pv-tempcoeff': inputs.tempCoeff_pct, 'pv-inveff': asPercent(inputs.inverterEff), 'pv-srated': inputs.sRated_kVA }),
    rows: result => [
      ['DC output', `${fmt(result.pDC_kW)} kW`], ['AC output', `${fmt(result.pAC_kW)} kW`], ['Reactive power', `${fmt(result.qAC_kvar)} kvar`], ['Apparent power', `${fmt(result.sAC_kVA)} kVA`],
      ['Power factor', fmt(result.pf, 3)], ['Sunlight, of 1000 W/m²', `${fmt(result.irradFactor * 100, 1)}%`], ['Output at this cell temperature, of that at 25 °C', `${fmt(result.tempFactor * 100)}%`],
      ['Limited by the inverter', result.curtailed ? 'Yes' : 'No'],
    ],
  },
  bess: {
    name: 'BESS', button: 'btn-bess', form: 'bess-form', region: 'bess-results', cards: 'bess-result-cards', reset: 'bess-reset-btn', inputs: 'bessInputs', result: 'bessResult', run: bessDispatch, model: batteryModel,
    read: problems => ({
      sRated_kW: above('bess-kw', problems, 'Enter the rated power, above 0 kW.'),
      sRated_kVA: above('bess-kva', problems, 'Enter the rating of the inverter, above 0 kVA.'),
      soc_pct: percent('bess-soc', problems, 0, 100),
      mode: byId('bess-mode').value,
      roundTripEff: percent('bess-eff', problems, 50, 100) / 100,
      vBus_pu: perUnit('bess-vbus', problems),
    }),
    restore: inputs => ({ 'bess-kw': inputs.sRated_kW, 'bess-kva': inputs.sRated_kVA, 'bess-soc': inputs.soc_pct, 'bess-mode': inputs.mode, 'bess-eff': asPercent(inputs.roundTripEff), 'bess-vbus': inputs.vBus_pu }),
    rows: result => [
      ['Mode', { discharge: 'Discharge', charge: 'Charge', standby: 'Standby', volt_var: 'Volt-VAR' }[result.mode] || result.mode], [result.pAC_kW < 0 ? 'Drawn from the grid' : 'Given to the grid', `${fmt(Math.abs(result.pAC_kW))} kW`],
      ['Reactive power', `${fmt(result.qAC_kvar)} kvar`], ['Held back by the state of charge', result.socLimited ? 'Yes' : 'No'],
    ],
  },
  fault: {
    name: 'Fault Contribution', button: 'btn-fault', form: 'fault-form', region: 'fault-results', cards: 'fault-result-cards', reset: 'fault-reset-btn', inputs: 'faultInputs', result: 'faultResult', run: ibrFaultContribution,
    read: problems => ({
      sRated_kVA: above('fault-srated', problems, 'Enter the rating of the inverter, above 0 kVA.'),
      vLL_kV: above('fault-vll', problems, 'Enter the voltage, above 0 kV.'),
      vBus_pu: perUnit('fault-vbus', problems),
      limitFactor: needNumber('fault-limit', problems, 'Enter a factor of 1 or more.', value => value >= 1),
      rideThrough: byId('fault-ridethrough').checked,
    }),
    restore: inputs => ({ 'fault-srated': inputs.sRated_kVA, 'fault-vll': inputs.vLL_kV, 'fault-vbus': inputs.vBus_pu, 'fault-limit': inputs.limitFactor, 'fault-ridethrough': inputs.rideThrough !== false }),
    rows: result => [
      ['Rated current', `${fmt(result.Irated_A, 1)} A`], ['Fault current', `${fmt(result.Ifault_A, 1)} A`], ['Fault current over rated current', fmt(result.Ifault_pu, 3)],
      ['Inverter during the fault', result.tripped ? 'Trips' : 'Stays on'],
    ],
  },
  voltVar: {
    name: 'Volt-VAR', button: 'btn-voltvar', form: 'voltvar-form', region: 'voltvar-results', cards: 'vv-result-cards', reset: 'vv-reset-btn', inputs: 'voltVarInputs', result: 'voltVarResult', run: inputs => ibrPQCapability({ ...inputs, reactivePriority: true }), model: voltVarModel,
    read: problems => ({
      sRated_kVA: above('vv-srated', problems, 'Enter the rating of the inverter, above 0 kVA.'),
      pOutput_kW: needNumber('vv-pout', problems, 'Enter the active power, 0 kW or more.', value => value >= 0),
      vBus_pu: perUnit('vv-vbus', problems),
      voltVarEnabled: true,
      voltVarCategory: byId('vv-category').value,
    }),
    restore: inputs => ({ 'vv-srated': inputs.sRated_kVA, 'vv-pout': inputs.pOutput_kW, 'vv-vbus': inputs.vBus_pu, 'vv-category': inputs.voltVarCategory }),
    rows: result => [
      ['Most it can supply beside the full active power', `${fmt(result.qMax_kvar)} kvar`], ['Most it can absorb beside it', `${fmt(result.qMin_kvar)} kvar`],
      ['Asked by the Volt-VAR curve', `${fmt(result.qDroop_kvar)} kvar${result.qDroop_kvar > 0 ? ', supplied' : result.qDroop_kvar < 0 ? ', absorbed' : ''}`],
      ['Active power then', `${fmt(result.operatingPoint.pOutput_kW)} kW${result.pCut_kW > 0 ? `, ${fmt(result.pCut_kW)} kW given up for the reactive power` : ''}`],
      ['Apparent power', `${fmt(result.operatingPoint.sApparent_kVA)} kVA`], ['Power factor', fmt(result.operatingPoint.pf, 3)],
    ],
  },
};
const charts = {};

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();

  initStudyApprovalPanel('ibr');
  initTabs();

  const saved = getStudies().ibr;
  Object.values(TABS).forEach(tab => {
    if (saved?.[tab.inputs]) Object.entries(tab.restore(saved[tab.inputs])).forEach(([id, value]) => { if (typeof value === 'boolean') byId(id).checked = value; else if (value !== undefined && value !== null) byId(id).value = value; });
  });
  if (saved?.label) byId('pv-label').value = saved.label;
  // A tab that was never run is about the same inverter as the ones that were.
  const ranLast = TABS[getStudyProvenance().ibr?.optionsSnapshot?.activeTab] || Object.values(TABS).find(tab => saved?.[tab.inputs]);
  const rating = saved?.[ranLast?.inputs]?.sRated_kVA;
  if (rating) Object.values(TABS).forEach((tab, index) => { if (!saved[tab.inputs]) byId(RATING_FIELDS[index]).value = rating; });

  // --- An inverter of the One-Line, and one rating for all four tabs ---
  const places = inverterOptions();
  const savedPlace = places.some(place => place.value === saved?.inverterItem) ? saved.inverterItem : '';
  const link = linkFieldsToProject({ fields: inverterFields(savedPlace), keep: saved ? 'all' : [] });
  const picker = mountProjectPicker({
    host: byId('ibr-project'), id: 'ibr-project-item', label: 'Inverter on the One-Line', options: places, value: savedPlace,
    hint: 'Fills its rating, voltage and fault factor on all four tabs.',
    onPick: (place, label) => { byId('pv-label').value = label; link.update(inverterFields(place), { force: true }); },
  });
  let spreading = false;
  RATING_FIELDS.forEach(id => byId(id).addEventListener('input', () => {
    if (spreading) return;
    spreading = true;
    RATING_FIELDS.filter(other => other !== id && byId(other).value !== byId(id).value).forEach(other => {
      byId(other).value = byId(id).value;
      ['input', 'change'].forEach(type => byId(other).dispatchEvent(new Event(type, { bubbles: true })));
    });
    spreading = false;
  }));

  Object.entries(TABS).forEach(([key, tab]) => {
    const form = byId(tab.form);
    form.addEventListener('submit', event => {
      event.preventDefault();
      runTab(key, picker.value);
    });
    form.addEventListener('input', () => showTabStates());
    byId(tab.reset).addEventListener('click', () => {
      form.reset();
      byId(tab.region).classList.add('hidden');
      showTabStates();
    });
  });
  byId('export-csv-btn').addEventListener('click', exportCSV);
  byId('export-pdf-btn').addEventListener('click', () => window.print());

  if (saved) {
    Object.keys(TABS).forEach(key => { if (saved[TABS[key].result]) renderTab(key, saved, { restored: true }); });
    renderIbrTabLifecycle(saved);
    if (ranLast) byId(ranLast.button).click();
  }
  showTabStates();
});

// ---------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------

function initTabs() {
  const buttons = Object.values(TABS).map(tab => byId(tab.button));
  const open = button => {
    buttons.forEach(item => {
      const chosen = item === button;
      item.classList.toggle('active', chosen);
      item.setAttribute('aria-selected', String(chosen));
      item.tabIndex = chosen ? 0 : -1;
      byId(item.getAttribute('aria-controls')).hidden = !chosen;
    });
  };
  buttons.forEach((button, index) => {
    button.addEventListener('click', () => open(button));
    button.addEventListener('keydown', event => {
      const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: buttons.length - 1 }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      const target = buttons[(next + buttons.length) % buttons.length];
      open(target);
      target.focus();
    });
  });
}

/** Under the name of each tab: whether it was run, and whether its result still fits its inputs. */
function showTabStates() {
  const saved = getStudies().ibr;
  Object.entries(TABS).forEach(([key, tab]) => {
    let state = 'Not run';
    if (saved?.[tab.result]) {
      let current = false;
      try { current = isIbrTabCurrent(saved, key); } catch { /* inputs that can't be read are not those of the result */ }
      state = current ? 'Current' : 'Run again';
    }
    // Typing in a tab that has no result can't put the results of the other tabs out of date.
    byId(tab.form).toggleAttribute('data-study-part-not-run', state === 'Not run');
    byId(`${tab.button}-state`).textContent = state;
  });
}

// ---------------------------------------------------------------------------
// Running, saving and showing one tab
// ---------------------------------------------------------------------------

function runTab(key, inverterItem) {
  const tab = TABS[key];
  const problems = [];
  const inputs = tab.read(problems);
  if (reportProblems(problems)) return;
  const runContext = captureStudyRunContext('ibr', { inputs, options: { activeTab: key } });
  let result;
  try {
    result = tab.run(inputs);
  } catch (error) {
    showInputError(error, { title: 'Study not run', form: byId(tab.form) });
    return;
  }
  const label = byId('pv-label').value.trim();
  renderTab(key, { ...getStudies().ibr, label, [tab.inputs]: inputs, [tab.result]: result });
  saveIbrTabResult(key, inputs, result, runContext, { label, inverterItem });
  showTabStates();
}

/** @param {{ restored?: boolean }} [options] `restored` for the result that was saved earlier */
function renderTab(key, saved, { restored = false } = {}) {
  const tab = TABS[key];
  const [inputs, result] = [saved[tab.inputs], saved[tab.result]];
  byId(tab.region).classList.remove('hidden');
  byId(tab.cards).innerHTML = `<table class="results-table" aria-label="${tab.name} numbers"><tbody>${tab.rows(result).map(([name, value]) => `<tr><th scope="row">${escapeHtml(name)}</th><td>${escapeHtml(String(value))}</td></tr>`).join('')}</tbody></table>`;
  showStudyAnswer(byId(`${tab.region}-answer`), 'ibr', saved, { restored, tab: key, onAction: goToField });
  const host = byId(`${tab.region}-chart`);
  const model = inputs && tab.model ? tab.model(inputs, result) : null;
  if (!host) return;
  host.hidden = !model;
  if (!model) return;
  if (charts[key]) charts[key].update(model); else charts[key] = mountChart(host, model);
}

// The project's data is not among them: a picked inverter fills fields, and the fields are the inputs.
const IBR_CONTEXT_FIELDS = Object.freeze([
  'inputFingerprint',
  'optionsFingerprint',
  'settingsFingerprint',
  'dependencyFingerprint',
  'calculationRevision',
  'modelRevision',
  'scenario',
]);

function isIbrTabCurrent(saved, tab) {
  const state = saved?._tabLifecycle?.[tab];
  if (state?.calculationStatus !== 'evaluated' || !state.context) return false;
  const currentContext = captureStudyRunContext('ibr', {
    inputs: readIbrTabInputs(tab),
    options: { activeTab: tab },
  });
  return IBR_CONTEXT_FIELDS.every(field => state.context[field] === currentContext[field]);
}

/** Takes the numbers of a tab away when they don't belong to its inputs any more. */
function renderIbrTabLifecycle(saved) {
  Object.entries(TABS).forEach(([key, tab]) => {
    if (!saved?.[tab.result]) return;
    let current = false;
    try {
      current = isIbrTabCurrent(saved, key);
    } catch {
      current = false;
    }
    if (current) return;
    const reason = saved._tabLifecycle?.[key]?.requiredInputs?.[0] || `Run ${tab.name} for a current result.`;
    byId(tab.cards).innerHTML = `<p><strong>Not evaluated.</strong> ${escapeHtml(reason)}</p>`;
    byId(`${tab.region}-answer`).replaceChildren();
    const chart = byId(`${tab.region}-chart`);
    if (chart) chart.hidden = true;
    byId(tab.region).classList.remove('hidden');
  });
}

function saveIbrTabResult(tab, inputs, result, runContext, more) {
  const studies = getStudies();
  const previous = studies.ibr && typeof studies.ibr === 'object' ? studies.ibr : {};
  const current = {
    ...previous,
    ...more,
    [TABS[tab].inputs]: inputs,
    [TABS[tab].result]: result,
  };
  const tabStates = { ...(previous._tabLifecycle || {}) };
  Object.entries(TABS).forEach(([otherTab, other]) => {
    if (otherTab === tab || !previous[other.result]) return;
    const previousInputs = previous[other.inputs];
    const currentInputs = readIbrTabInputs(otherTab);
    const previousState = previous._tabLifecycle?.[otherTab];
    const currentContext = captureStudyRunContext('ibr', { inputs: currentInputs, options: { activeTab: otherTab } });
    const contextChanged = !previousState?.context
      || IBR_CONTEXT_FIELDS.some(field => previousState.context[field] !== currentContext[field]);
    const inputsChanged = !previousInputs
      || fingerprintStudyValue(previousInputs) !== fingerprintStudyValue(currentInputs);
    tabStates[otherTab] = inputsChanged || contextChanged || previousState?.calculationStatus !== 'evaluated'
      ? {
        calculationStatus: 'unevaluated',
        requiredInputs: [inputsChanged ? `The inputs of ${other.name} changed. Run it again.` : `Run ${other.name} again.`],
        context: previousState?.context || null,
      }
      : { calculationStatus: 'evaluated', context: previousState.context };
  });
  tabStates[tab] = { calculationStatus: 'evaluated', context: runContext };
  current._tabLifecycle = tabStates;
  renderIbrTabLifecycle(current);
  saveShownStudy('ibr', current, runContext);
}

/** The inputs as they stand now, without saying what is wrong with them. */
const readIbrTabInputs = tab => TABS[tab].read([]);

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

function exportCSV() {
  const studies = getStudies().ibr || {};
  const rows = [['Section', 'Parameter', 'Value', 'Unit']];
  const { label } = studies;
  if (label) rows.push(['Study', 'Label', label, '']);

  if (studies.pvResult) {
    const r = studies.pvResult;
    rows.push(['PV Array', 'DC Output', fmt(r.pDC_kW, 2), 'kW']);
    rows.push(['PV Array', 'AC Output', fmt(r.pAC_kW, 2), 'kW']);
    rows.push(['PV Array', 'Reactive Power', fmt(r.qAC_kvar, 2), 'kvar']);
    rows.push(['PV Array', 'Apparent Power', fmt(r.sAC_kVA, 2), 'kVA']);
    rows.push(['PV Array', 'Power Factor', fmt(r.pf, 3), '']);
    rows.push(['PV Array', 'Clipping', r.curtailed ? 'Yes' : 'No', '']);
  }
  if (studies.bessResult) {
    const r = studies.bessResult;
    rows.push(['BESS', 'Mode', r.mode, '']);
    rows.push(['BESS', 'SOC Limited', r.socLimited ? 'Yes' : 'No', '']);
    rows.push(['BESS', 'AC Power', fmt(r.pAC_kW, 2), 'kW']);
    rows.push(['BESS', 'Reactive Power', fmt(r.qAC_kvar, 2), 'kvar']);
  }
  if (studies.faultResult) {
    const r = studies.faultResult;
    rows.push(['Fault', 'Rated Current', fmt(r.Irated_A, 1), 'A']);
    rows.push(['Fault', 'Fault Current', fmt(r.Ifault_A, 1), 'A']);
    rows.push(['Fault', 'Fault Current (pu)', fmt(r.Ifault_pu, 3), 'pu']);
    rows.push(['Fault', 'Tripped', r.tripped ? 'Yes' : 'No', '']);
  }
  if (studies.voltVarResult) {
    const r = studies.voltVarResult;
    rows.push(['Volt-VAR', 'Q_max', fmt(r.qMax_kvar, 2), 'kvar']);
    rows.push(['Volt-VAR', 'Q_min', fmt(r.qMin_kvar, 2), 'kvar']);
    rows.push(['Volt-VAR', 'Q_droop', fmt(r.qDroop_kvar, 2), 'kvar']);
    rows.push(['Volt-VAR', 'Active Power', fmt(r.operatingPoint.pOutput_kW, 2), 'kW']);
    rows.push(['Volt-VAR', 'Active Power Given Up', fmt(r.pCut_kW, 2), 'kW']);
    rows.push(['Volt-VAR', 'Power Factor', fmt(r.operatingPoint.pf, 3), '']);
  }

  const csv = rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'ibr-study.csv';
  link.click();
  URL.revokeObjectURL(url);
}
