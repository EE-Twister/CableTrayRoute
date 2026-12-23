import { buildAnswer } from '../../analysis/answerModel.mjs';
import { describeEmf } from '../../analysis/answers/emfAnswer.mjs';
import { atNearWall, buildThreePhaseConductors, checkCompliance, distanceBelowField, fieldFromConductorArray, fieldProfile } from '../../analysis/emf.mjs';
import { renderAnswer } from '../components/answerStrip.mjs';
import { mountChart } from '../components/chartKit.mjs';
import { createInputSketch } from '../components/inputSketch.mjs';
import { needNumber, reportProblems } from '../components/numberFields.js';
import { mountProjectPicker } from '../components/projectPicker.js';
import { recalculateOnInput } from '../components/resultFreshness.js';
import { mountSiteDataStrip } from '../components/siteDataStrip.js';
import { linkFieldsToProject } from '../components/valueSourceTag.js';
import { readProjectValues } from '../projectValues.js';
import { draw, fields, profileModel, title } from '../quality/emfDrawing.mjs';
import { emfFields, emfOptions } from '../quality/emfProject.mjs';
import { siteFieldsFor } from '../siteFieldMap.mjs';
import { inUnits, measure, measureHtml, onUnitsChange, unitLabel } from '../units/unitLayer.mjs';

const metres = inches => inches * 0.0254;
/** More would not stand in one tray, and a current typed into this box would keep the page busy for minutes. */
const MOST_SETS = 200;

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();

  const byId = id => document.getElementById(id);
  const results = byId('results');
  let shown = null;
  let chart = null;

  mountSiteDataStrip({ before: byId('site-strip-place'), fields: siteFieldsFor('emf.html') });
  const values = readProjectValues();
  const link = linkFieldsToProject({ fields: emfFields(values) });
  mountProjectPicker({
    host: byId('emf-project'), id: 'emf-project-item', label: 'Fill from a tray or a cable', options: emfOptions(values),
    hint: 'A tray is taken with the highest current of its three-phase cables.',
    onPick: pick => { link.update(emfFields(values, pick), { force: true }); sketch.refresh(); },
  });
  const sketch = createInputSketch({ host: byId('emf-sketch'), title, fields, draw });

  function readInputs(fail) {
    const problems = [];
    const inputs = {
      frequency: Number(byId('frequency').value),
      currentA: needNumber('load-current', problems, 'Enter a load current above 0 A.', value => value > 0),
      nCables: needNumber('n-cables', problems, `Enter a whole number of cable sets from 1 to ${MOST_SETS}.`, value => Number.isInteger(value) && value >= 1 && value <= MOST_SETS),
      trayWidthIn: needNumber('tray-width', problems, inUnits('Enter a tray width above 0 in.', 'in'), value => value > 0),
      cableOdIn: needNumber('cable-od', problems, inUnits('Enter a cable diameter above 0 in.', 'in'), value => value > 0),
      measDistanceIn: needNumber('meas-distance', problems, inUnits('Enter a distance of 0 in or more.', 'in'), value => value >= 0),
      measHeightIn: needNumber('meas-height', problems, inUnits('Enter a height of 0 in or more.', 'in'), value => value >= 0),
    };
    return reportProblems(problems, fail) ? null : inputs;
  }

  function calculate(fail = null) {
    const inputs = readInputs(fail);
    if (!inputs) return;
    const trayWidth = metres(inputs.trayWidthIn);
    const height = metres(inputs.measHeightIn);
    const conductors = buildThreePhaseConductors(inputs.currentA, inputs.nCables, trayWidth, metres(inputs.cableOdIn));
    const field = fieldFromConductorArray(conductors, { x: trayWidth / 2 + metres(inputs.measDistanceIn), y: height });
    const nearWall = fieldFromConductorArray(atNearWall(conductors, trayWidth, metres(inputs.cableOdIn)), { x: trayWidth / 2 + metres(inputs.measDistanceIn), y: height });
    const compliance = checkCompliance(field.bRms_uT, inputs.frequency);
    const publicLimit = compliance.generalPublic.limit;
    const workLimit = compliance.occupational.limit;
    // Out to 120 in, or past the measured point when that is farther.
    const reach = Math.max(120, Math.ceil(inputs.measDistanceIn * 1.25));
    show({
      inputs, field, nearWall, compliance, publicLimit, workLimit,
      publicFromIn: distanceBelowField(conductors, trayWidth, publicLimit, height) / 0.0254,
      workFromIn: distanceBelowField(conductors, trayWidth, workLimit, height) / 0.0254,
      profile: fieldProfile(conductors, trayWidth, Array.from({ length: 121 }, (_, index) => metres((reach * index) / 120)), height),
    });
  }

  const chartModel = ({ profile, inputs, publicLimit, workLimit }) => profileModel(
    { profile, distanceIn: inputs.measDistanceIn, publicLimit, workLimit },
    { toShown: inches => measure(inches, 'in').value, unit: unitLabel('in') },
  );

  function numbersHtml({ inputs, field, compliance }) {
    const limits = Object.values(compliance).map(limit => `<tr>
      <th scope="row">${limit.label}</th><td>${limit.limit} µT</td><td>${field.bRms_uT.toFixed(3)} µT</td>
      <td>${(limit.ratio * 100).toFixed(1)}%</td><td class="status-badge ${limit.pass ? 'result-ok' : 'result-fail'}">${limit.pass ? 'PASS' : 'FAIL'}</td></tr>`).join('');
    return `<h2>The numbers</h2>
      <table class="result-table" aria-label="Field calculation results"><tbody>
        <tr><th scope="row">Frequency</th><td>${inputs.frequency} Hz</td></tr>
        <tr><th scope="row">Current per phase</th><td>${inputs.currentA.toFixed(1)} A in each of ${inputs.nCables} cable set${inputs.nCables === 1 ? '' : 's'}</td></tr>
        <tr><th scope="row">Tray and cables</th><td>${measureHtml(inputs.trayWidthIn, 'in')} wide, cables of ${measureHtml(inputs.cableOdIn, 'in')}</td></tr>
        <tr><th scope="row">Measured at</th><td>${measureHtml(inputs.measDistanceIn, 'in')} from the tray edge, ${measureHtml(inputs.measHeightIn, 'in')} above the tray floor</td></tr>
        <tr><th scope="row">Peak Flux Density (B<sub>peak</sub>)</th><td><strong>${field.bPeak_uT.toFixed(3)} µT</strong></td></tr>
        <tr><th scope="row">RMS Flux Density (B<sub>rms</sub>)</th><td><strong>${field.bRms_uT.toFixed(3)} µT</strong></td></tr>
      </tbody></table>
      <h3>ICNIRP 2010 Compliance</h3>
      <table class="result-table" aria-label="ICNIRP compliance check">
        <thead><tr><th scope="col">Limit</th><th scope="col">Limit (µT)</th><th scope="col">Calculated (µT)</th><th scope="col">Share of the limit</th><th scope="col">Status</th></tr></thead>
        <tbody>${limits}</tbody>
      </table>
      <details class="method-note"><summary>Calculation details</summary>
        <p>B = (µ₀/2π) × (I/d) for each of the ${inputs.nCables * 3} conductors (${inputs.nCables} cable set(s) × 3 phases), added as vectors.
        The conductors are taken as endless parallel lines. Peak and RMS are found over 360 steps of one cycle.</p></details>`;
  }

  function show(result) {
    shown = result;
    if (!byId('emf-answer')) {
      results.innerHTML = '<div id="emf-answer" data-units-text="in"></div><div id="emf-profile"></div><div id="emf-numbers"></div>';
      chart = null;
    }
    renderAnswer(byId('emf-answer'), buildAnswer(describeEmf({
      bRms_uT: result.field.bRms_uT, nearWall_uT: result.nearWall.bRms_uT, publicLimit: result.publicLimit, workLimit: result.workLimit,
      distanceIn: result.inputs.measDistanceIn, publicFromIn: result.publicFromIn, workFromIn: result.workFromIn,
    })));
    if (chart) chart.update(chartModel(result)); else chart = mountChart(byId('emf-profile'), chartModel(result));
    byId('emf-numbers').innerHTML = numbersHtml(result);
  }

  byId('calc-btn').addEventListener('click', () => calculate());
  recalculateOnInput({
    regions: ['results'], run: ['calc-btn'], ignore: ['emf-project-item'],
    recalculate: fail => { if (results.childElementCount) calculate(fail); },
  });
  onUnitsChange(() => { sketch.refresh(); if (shown && chart) chart.update(chartModel(shown)); });
});
