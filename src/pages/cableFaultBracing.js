/**
 * Cable Fault Bracing (cableFaultBracing.html): how strong a cleat must be to hold cables in a fault, for one cable or for every
 * cable of the project, each at the fault current of its own bus.
 */
import { calcCableFaultBracing, calcPeakFactor } from '../../analysis/cableFaultBracing.mjs';
import {
  describeCableFaultBracing, describeScheduleBracing, evaluateScheduleBracing, isPowerRow, longestCleatSpacingMm, spacingFromDiameter,
} from '../../analysis/cableFaultBracingAnswer.mjs';
import { buildAnswer } from '../../analysis/answerModel.mjs';
import { defaultValue, hasValue, missingValue } from '../../analysis/valueRecord.mjs';
import { getCables, hasNamedProjectContext, on, STORAGE_KEYS } from '../../dataStore.mjs';
import { renderAnswer } from '../components/answerStrip.mjs';
import { mountChart } from '../components/chartKit.mjs';
import { createInputSketch } from '../components/inputSketch.mjs';
import { recalculateOnInput } from '../components/resultFreshness.js';
import { linkFieldsToProject, showValueSource } from '../components/valueSourceTag.js';
import { bracingSketch, strengthChart } from '../cable-fault-bracing/drawing.mjs';
import { scheduleCsv, scheduleDetailsHtml, scheduleSummary, singleDetailsHtml, singleSummary } from '../cable-fault-bracing/results.mjs';
import { readProjectValues } from '../projectValues.js';
import { failBeside, firstProblem } from '../structural/pageMessages.mjs';
import { followUnits } from '../structural/sketchFields.mjs';
import { copyText, saveTextFile } from '../structural/textOut.mjs';
import { inUnits, onUnitsChange } from '../units/unitLayer.mjs';
import { escapeHtml as esc } from '../htmlSafety.mjs';
import cableSizes from '../../data/cableSizes.json' with { type: 'json' };

const LISTED_MM = Object.fromEntries(cableSizes.map(entry => [`${entry.conductors}C-${entry.size}`, entry.OD * 25.4]));

document.addEventListener('DOMContentLoaded', () => {
  if (!document.getElementById('project-name-input')) initSettings();
  if (!document.body.dataset.themeBound) { initDarkMode(); document.body.dataset.themeBound = 'true'; }
  if (!document.body.dataset.compactBound) { initCompactMode(); document.body.dataset.compactBound = 'true'; }
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();

  const byId = id => document.getElementById(id);
  const arrangement = byId('arrangement');
  const cards = [...document.querySelectorAll('.arrangement-card')];
  const touching = byId('spacingFromOD');
  const everyCable = byId('modeSchedule');
  const calcBtn = byId('calcBtn');
  const resultsDiv = byId('results');
  const scheduleResultsDiv = byId('scheduleResults');
  const status = byId('faultBracingActionStatus');
  /** What is on screen, for the copy and export buttons and to draw again in other units. */
  let single = null;
  let schedule = null;

  const say = text => { if (status.textContent !== text) status.textContent = text; };
  const typed = id => { const value = parseFloat(byId(id).value); return Number.isFinite(value) ? value : null; };
  const readInputs = () => ({
    iSc: typed('faultCurrent'), xr: typed('xrRatio'), sysType: byId('systemType').value, arrg: arrangement.value, spacing: typed(touching.checked ? 'cableOD' : 'spacing'),
    cleatSpan: typed('cleatSpacing'), sf: typed('safetyFactor'), userRating: typed('cleatRating') > 0 ? typed('cleatRating') : null,
  });

  // ---- The form ----
  function setArrangement(name) {
    const changed = arrangement.value !== name;
    arrangement.value = name;
    cards.forEach(card => {
      const active = card.dataset.arrangement === name;
      card.classList.toggle('active', active);
      card.setAttribute('aria-checked', String(active));
      card.tabIndex = active ? 0 : -1;
    });
    if (changed) arrangement.dispatchEvent(new Event('change', { bubbles: true }));
  }
  cards.forEach((card, index) => {
    card.addEventListener('click', () => setArrangement(card.dataset.arrangement));
    card.addEventListener('keydown', event => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? cards.length - 1 : step ? (index + step + cards.length) % cards.length : -1;
      if (next < 0) return;
      event.preventDefault();
      setArrangement(cards[next].dataset.arrangement);
      cards[next].focus();
    });
  });
  setArrangement(arrangement.value || 'trefoil');

  function showPeak() {
    const { iSc, xr } = readInputs();
    const note = byId('kappa-preview');
    if (!(xr >= 0) || xr === null) { note.textContent = ''; return; }
    const kappa = calcPeakFactor(xr);
    note.textContent = `Peak factor κ = ${kappa.toFixed(3)}. The first peak is ${(kappa * Math.SQRT2).toFixed(2)} times the fault current${iSc > 0 ? `, ${(iSc * kappa * Math.SQRT2).toFixed(1)} kA` : ''}.`;
  }

  /** Show the fields that this case uses. */
  function showFields() {
    const all = everyCable.checked;
    byId('arrangementRow').hidden = byId('systemType').value !== 'three-phase' || all;
    byId('systemTypeRow').hidden = all;
    byId('geometry').hidden = all;
    byId('spacingDirectRow').classList.toggle('hidden', touching.checked);
    byId('spacingODRow').classList.toggle('hidden', !touching.checked);
    byId('cable-pick').hidden = all || !byId('cable-picker');
    byId('scheduleSection').hidden = !all;
    calcBtn.textContent = all ? 'Check Every Cable' : 'Calculate Required Cleat Strength';
    byId('fault-role').textContent = all ? 'Used only for cables that Short Circuit has no result for. Leave blank to leave them out.' : '';
    showPeak();
  }

  // ---- Values from the project ----
  let chosen = '';
  const recordsFor = tag => {
    if (!tag) {
      return {
        faultCurrent: { record: missingValue('kA', 'Type it, or pick a cable of a project that has a Short Circuit result.', 'Short Circuit'), whenMissing: 'blank' },
        xrRatio: { record: missingValue('', 'Type it, or pick a cable.', 'Short Circuit'), whenMissing: 'blank' },
        cableOD: { record: missingValue('mm', 'Type it, or pick a cable.', 'Cable Schedule'), whenMissing: 'blank' },
      };
    }
    const cable = readProjectValues().cable(tag);
    return {
      faultCurrent: { record: cable.highestFaultKA, whenMissing: 'blank' },
      xrRatio: { record: cable.xrRatio, whenMissing: 'blank' },
      cableOD: { record: cable.outsideDiameterIn, toField: inches => Number((inches * 25.4).toFixed(2)), whenMissing: 'blank' },
    };
  };
  const link = linkFieldsToProject({ fields: recordsFor(''), onFill: () => { showPeak(); sketch.refresh(); if (single) calculate(() => {}); } });
  showValueSource(byId('cleatSpacing'), defaultValue(byId('cleatSpacing').value, 'mm', 'The starting value of this page. Nobody entered it.'));
  ['cleatSpacing', 'spacing'].forEach(id => byId(id).addEventListener('input', event => showValueSource(event.target, event.target.value === '' ? missingValue('mm') : { value: event.target.value, unit: 'mm', state: 'typed', source: '', detail: '', href: '' })));

  function drawPicker() {
    const host = byId('cable-pick');
    const options = hasNamedProjectContext() ? readProjectValues().options(['circuit']) : [];
    if (!options.length) { host.replaceChildren(); return; }
    host.innerHTML = `<label for="cable-picker">Take the values of a cable</label>
      <select id="cable-picker" data-study-lifecycle-ignore="true"><option value="">Type them myself</option>${options.map(item => `<option value="${esc(item.value)}">${esc(item.label)}</option>`).join('')}</select>`;
    const picker = byId('cable-picker');
    picker.value = options.some(item => item.value === chosen) ? chosen : '';
    picker.addEventListener('change', () => {
      chosen = picker.value;
      if (chosen) { touching.checked = true; byId('spacingDirect').checked = false; }
      link.update(recordsFor(chosen), { force: true });
      showFields();
      sketch.refresh();
    });
  }

  // ---- One cable ----
  const commonChecks = p => [
    ['cleatSpacing', !(p.cleatSpan > 0), inUnits('Enter the distance between cleats. It must be more than 0 mm.', 'mm')],
    ['safetyFactor', !(p.sf >= 1), 'Enter a safety factor of 1 or more. IEC 61914 uses 2.5.'],
    ['cleatRating', typed('cleatRating') !== null && !(typed('cleatRating') > 0), 'The cleat rating must be more than 0, or blank.'],
  ];

  function calculate(fail = failBeside) {
    if (everyCable.checked) { checkEveryCable(fail); return; }
    const p = readInputs();
    if (firstProblem(fail, [
      ['faultCurrent', !(p.iSc > 0), 'Enter the fault current at the cable, from Short Circuit.'],
      ['xrRatio', p.xr === null || p.xr < 0, 'Enter X/R at the same place, 0 or more.'],
      [touching.checked ? 'cableOD' : 'spacing', !(p.spacing > 0), touching.checked ? 'Enter the outside diameter of the cable.' : 'Enter the distance between the centers of the cables.'],
      ...commonChecks(p),
    ])) return;
    let result;
    try {
      result = calcCableFaultBracing({
        faultCurrent_kA: p.iSc, xrRatio: p.xr, systemType: p.sysType, arrangement: p.arrg, spacing_mm: p.spacing, cleatSpacing_mm: p.cleatSpan, safetyFactor: p.sf,
      });
    } catch (error) {
      fail('Strength not calculated', error.message);
      return;
    }
    schedule = null;
    single = { result, params: p };
    resultsDiv.innerHTML = `<div id="bracing-answer"></div><div id="bracing-chart" data-units-skip></div>${singleDetailsHtml(result, p)}`;
    drawAnswer();
    say('Result updated.');
  }

  /** The answer and the chart of one cable, in the units of the moment. */
  function drawAnswer() {
    const { result, params: p } = single;
    const answer = buildAnswer(describeCableFaultBracing(result, { rating_kN: p.userRating, cleatSpacing_mm: p.cleatSpan }));
    answer.next = answer.next.map(step => ({ ...step, label: inUnits(step.label, 'mm') }));
    renderAnswer(byId('bracing-answer'), answer, { onAction: act });
    mountChart(byId('bracing-chart'), strengthChart(result, { cleatSpacing_mm: p.cleatSpan, rating_kN: p.userRating }));
  }

  function act(action) {
    if (action === 'rating') byId('cleatRating').focus();
    if (action === 'closer' && single) {
      const field = byId('cleatSpacing');
      field.value = String(Math.floor(longestCleatSpacingMm(single.result, single.params.userRating) / 10) * 10);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }

  // ---- Every cable ----
  function checkEveryCable(fail) {
    const p = readInputs();
    const all = getCables();
    if (!all.length) { fail('No cables', 'There are no cables in the Cable Schedule. Add cables there first.'); return; }
    if (firstProblem(fail, [
      ['faultCurrent', p.iSc !== null && !(p.iSc > 0), 'The fault current must be more than 0, or blank.'],
      ['xrRatio', p.xr !== null && p.xr < 0, 'X/R must be 0 or more, or blank.'],
      ...commonChecks(p),
    ])) return;
    const withControl = byId('include-control').checked;
    const asked = all.filter(cable => withControl || isPowerRow(cable));
    const values = readProjectValues();
    const rows = evaluateScheduleBracing(asked.map(cable => {
      const tag = `${cable.tag || cable.cable_tag || cable.id || '-'}`;
      const known = values.cable(cable.id ?? tag);
      const conductors = cable.conductors == null || cable.conductors === '' ? '3' : `${cable.conductors}`;
      const size = `${cable.conductor_size || cable.size || ''}`;
      return {
        tag, size, conductors, power: isPowerRow(cable),
        spacing: spacingFromDiameter(hasValue(known.outsideDiameterIn) ? known.outsideDiameterIn.value : null, LISTED_MM[`${conductors}C-${size}`] ?? null),
        faultKA: hasValue(known.highestFaultKA) ? known.highestFaultKA.value : null, xrRatio: hasValue(known.xrRatio) ? known.xrRatio.value : null, faultSource: known.highestFaultKA.source || 'Short Circuit', why: known.highestFaultKA.detail,
      };
    }), { faultCurrent_kA: p.iSc, xrRatio: p.xr, cleatSpacing_mm: p.cleatSpan, safetyFactor: p.sf, rating_kN: p.userRating });
    single = null;
    schedule = { rows, params: { cleatSpan: p.cleatSpan, sf: p.sf, rating_kN: p.userRating } };
    scheduleResultsDiv.innerHTML = `<div id="bracing-schedule-answer"></div>${rows.length ? scheduleDetailsHtml(rows, schedule.params) : ''}`;
    renderAnswer(byId('bracing-schedule-answer'), buildAnswer(describeScheduleBracing(rows, { rating_kN: p.userRating, leftOut: all.length - asked.length })));
    say('Every cable was worked out.');
  }

  // ---- Buttons ----
  document.querySelectorAll('[data-fault-preset]').forEach(button => button.addEventListener('click', () => {
    byId('faultCurrent').value = button.dataset.faultCurrent;
    byId('xrRatio').value = button.dataset.xrRatio;
    ['faultCurrent', 'xrRatio'].forEach(id => byId(id).dispatchEvent(new Event('input', { bubbles: true })));
    say(`${button.textContent.trim()}: a typical value, not that of your system.`);
  }));
  calcBtn.addEventListener('click', () => calculate());
  resultsDiv.addEventListener('click', async event => {
    if (event.target.closest?.('[data-copy-single-result]') && single && await copyText(singleSummary(single.result, single.params))) say('Summary copied.');
  });
  scheduleResultsDiv.addEventListener('click', async event => {
    if (!schedule) return;
    if (event.target.closest?.('[data-copy-schedule-results]') && await copyText(scheduleSummary(schedule.rows, schedule.params))) say('Summary copied.');
    if (event.target.closest?.('[data-export-schedule-csv]')) {
      saveTextFile('cable-fault-bracing-results.csv', scheduleCsv(schedule.rows, schedule.params.rating_kN));
      say('CSV exported, in SI units.');
    }
  });
  [byId('modeSingle'), everyCable].forEach(radio => radio.addEventListener('change', () => {
    resultsDiv.replaceChildren();
    scheduleResultsDiv.replaceChildren();
    single = null;
    schedule = null;
    say('');
    showFields();
  }));
  [byId('systemType'), byId('spacingDirect'), touching].forEach(field => field.addEventListener('change', showFields));
  ['faultCurrent', 'xrRatio'].forEach(id => byId(id).addEventListener('input', showPeak));

  const sketch = followUnits(createInputSketch({ host: byId('bracing-sketch'), ...bracingSketch }));
  drawPicker();
  showFields();
  sketch.refresh();
  on(STORAGE_KEYS.cables, () => { drawPicker(); link.update(recordsFor(chosen)); showFields(); });
  on(STORAGE_KEYS.studies, () => link.update(recordsFor(chosen)));
  onUnitsChange(() => { if (single) drawAnswer(); });
  recalculateOnInput({ regions: ['results', 'scheduleResults'], run: ['calcBtn'], recalculate: calculate });
});
