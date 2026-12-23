/** One motor of the table up close: its supply and starter as a drawing, its voltage while it starts, and ohms from a fault current. */
import { withUnit } from '../../analysis/answerModel.mjs';
import { impedanceFromFault, motorStartProfile } from '../../analysis/motorStartProfile.mjs';
import { typedValue } from '../../analysis/valueRecord.mjs';
import { mountChart } from '../components/chartKit.mjs';
import { clearFieldMessages, showFieldMessages } from '../components/fieldMessage.js';
import { createInputSketch } from '../components/inputSketch.mjs';
import { showValueSource } from '../components/valueSourceTag.js';
import { escapeHtml } from '../htmlSafety.mjs';
import { onUnitsChange } from '../units/unitLayer.mjs';
import { drawMotor, motorSketchFields } from './motorSketch.mjs';

/** The voltage of a start as a chart. @param {any} result @param {any} criteria */
export function startChartModel(result, criteria) {
  const profile = motorStartProfile(result);
  if (!profile) return null;
  const lowest = 100 - criteria.maxVoltageSagPct;
  const long = profile.seconds > criteria.maxAccelerationTimeSec;
  return {
    type: 'line', title: `Voltage at ${result.label} while it starts`,
    description: `It falls to ${withUnit(profile.lowestPct, '%', 1)} and is back at ${withUnit(profile.runningPct, '%', 1)} after ${withUnit(profile.seconds, 's', 1)}`,
    x: { label: 'Time', unit: 's' }, y: { label: 'Voltage at the motor', unit: '%', max: 102 },
    series: [{ name: 'Voltage', points: profile.points }],
    limits: [{ value: lowest, label: `Lowest allowed ${withUnit(lowest, '%')}` }, ...(long ? [{ axis: 'x', value: criteria.maxAccelerationTimeSec, label: `Time allowed ${withUnit(criteria.maxAccelerationTimeSec, 's')}` }] : [])],
    points: [{ x: 0, y: profile.lowestPct, label: withUnit(profile.lowestPct, '%', 1), status: profile.lowestPct < lowest ? 'fail' : 'pass' }],
  };
}

/** How the curve was made, in a sentence. */
export function startChartNote(result) {
  const type = result.starterType || result.type;
  const shape = ['vfd', 'soft_starter'].includes(type) ? 'The starter is taken to hold its current limit through the ramp.' : 'The speed is taken to rise evenly, and the current falls as the motor nears full speed.';
  return `The dip and the time are the study’s. ${shape}${type === 'wye_delta' ? ' A second, shorter dip can follow the change to delta. This study doesn’t include it.' : ''}`;
}

export function mountMotorDetail({ host, chart, inputs, rows, rowOf, resultOf, criteria }) {
  host.innerHTML = `<label for="motor-detail-pick" data-study-lifecycle-ignore>One motor up close <select id="motor-detail-pick" data-study-lifecycle-ignore></select></label>
    <div class="study-split"><div id="motor-sketch"></div>
      <details class="study-more" data-study-lifecycle-ignore><summary>Work out R and X from a fault current</summary>
        <p class="field-hint">Enter the three-phase fault current at the motor’s terminals, so with its own cable included. A current at the panel gives too small a dip.</p>
        <div class="controls-row">
          <label for="motor-fault-ka">Fault current (kA) <input id="motor-fault-ka" type="number" min="0" step="any"></label>
          <label for="motor-fault-xr">X/R <input id="motor-fault-xr" type="number" min="0" step="any"></label>
          <button type="button" class="btn" id="motor-fault-use">Fill in R and X</button>
        </div></details></div>`;
  const pick = host.querySelector('#motor-detail-pick');
  let sketch = null;
  let shown = '';

  function draw() {
    const row = rowOf(pick.value);
    host.hidden = !row;
    if (!row) return;
    if (shown !== pick.value || !sketch) {
      sketch?.destroy();
      shown = pick.value;
      sketch = createInputSketch({ host: host.querySelector('#motor-sketch'), title: 'The motor and its supply', fields: motorSketchFields(`tr[data-id="${shown}"]`), draw: drawMotor, root: inputs });
    } else sketch.refresh();
    const result = resultOf(shown);
    const model = result && startChartModel(result, criteria());
    chart.innerHTML = '';
    if (!model) {
      return;
    }
    const place = document.createElement('div');
    chart.append(place);
    mountChart(place, model);
    chart.insertAdjacentHTML('beforeend', `<p class="field-hint">${escapeHtml(startChartNote(result))}</p>`);
  }

  function refresh() {
    const wanted = pick.value;
    const list = rows();
    pick.innerHTML = list.map(({ id, name }) => `<option value="${escapeHtml(id)}">${escapeHtml(name)}</option>`).join('');
    pick.value = list.some(({ id }) => id === wanted) ? wanted : list[0]?.id || '';
    draw();
  }

  pick.addEventListener('change', draw);
  // The row being typed in is the one to look at.
  inputs.addEventListener('focusin', event => {
    const id = event.target.closest?.('tr[data-id]')?.dataset.id;
    if (id && id !== pick.value) { pick.value = id; draw(); }
  });
  inputs.addEventListener('change', () => sketch?.refresh());
  onUnitsChange(() => sketch?.refresh());
  host.querySelector('#motor-fault-use').addEventListener('click', () => {
    const row = rowOf(pick.value);
    const [kaField, xrField] = [host.querySelector('#motor-fault-ka'), host.querySelector('#motor-fault-xr')];
    clearFieldMessages(host);
    const volts = Number(row.querySelector('.motor-volts').value);
    const wrong = [
      ...(volts > 0 ? [] : [[row.querySelector('.motor-volts'), 'Enter the voltage first.']]),
      ...(Number(kaField.value) > 0 ? [] : [[kaField, 'Enter the fault current.']]), ...(Number(xrField.value) > 0 ? [] : [[xrField, 'Enter the X/R.']]),
    ];
    if (showFieldMessages(wrong)) return;
    const ohms = impedanceFromFault({ volts, faultKA: Number(kaField.value), xr: Number(xrField.value) });
    ['r', 'x'].forEach(field => {
      const input = row.querySelector(`.motor-${field}`);
      input.value = ohms[field];
      ['input', 'change'].forEach(type => input.dispatchEvent(new Event(type, { bubbles: true })));
      showValueSource(input, typedValue(ohms[field], 'Ω', `From ${kaField.value} kA at X/R ${xrField.value}.`));
    });
  });
  return {
    refresh,
    /** @param {string} id @param {{ ifNone?: boolean }} [options] `ifNone` only when the motor shown has no result */
    show(id, { ifNone = false } = {}) {
      if (!ifNone || !resultOf(pick.value)) pick.value = id;
      if (![...pick.options].some(option => option.value === id)) { refresh(); pick.value = id; }
      draw();
    },
  };
}
