import { dcDevices } from '../../analysis/answers/dcShortCircuitAnswer.mjs';
import { CELL_VOLTAGE, runDcShortCircuitStudy } from '../../analysis/dcShortCircuit.mjs';
import { digitsApart } from '../../analysis/roundApart.mjs';
import { captureStudyRunContext, getStudies } from '../../dataStore.mjs';
import { showInputError } from '../components/fieldMessage.js';
import { createInputSketch } from '../components/inputSketch.mjs';
import { needNumber, readNumber, reportProblems } from '../components/numberFields.js';
import { mountProjectPicker } from '../components/projectPicker.js';
import { statusBadgeHtml } from '../components/resultViz.mjs';
import { initStudyApprovalPanel } from '../components/studyApproval.js';
import { linkFieldsToProject } from '../components/valueSourceTag.js';
import { escapeHtml as escHtml } from '../htmlUtils.mjs';
import { readProjectValues } from '../projectValues.js';
import { draw, fields, title } from '../quality/dcDrawing.mjs';
import { batteryFields, cableField } from '../quality/dcProject.mjs';
import { goToField, showStudyAnswer } from '../quality/studyAnswer.mjs';
import { usedStudies } from '../quality/usedStudies.mjs';
import { saveShownStudy } from '../saveShownStudy.mjs';
import { inUnits, measureHtml, onUnitsChange } from '../units/unitLayer.mjs';

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();

  const form = document.getElementById('dc-sc-form');
  const resultsDiv = document.getElementById('results');
  const arcFlashToggle = document.getElementById('run-arc-flash');
  const arcFlashSection = document.getElementById('arc-flash-section');
  const addDeviceBtn = document.getElementById('add-device-btn');
  const deviceTableBody = document.getElementById('device-table-body');
  const voltageInput = document.getElementById('battery-voltage');
  const cellCountInput = document.getElementById('cell-count');
  const chemistrySelect = document.getElementById('chemistry');

  initStudyApprovalPanel('dcShortCircuit');

  // --- Restore saved results ---
  const saved = getStudies().dcShortCircuit;
  if (saved) {
    restoreForm(saved);
    renderResults(saved, { restored: true });
  }

  // --- The bank of Battery Sizing, and the resistance of a cable of the Cable Schedule ---
  const values = readProjectValues();
  const cables = values.options(['circuit']);
  const savedCable = cables.some(option => option.value === saved?.inputs?.cableItem) ? saved.inputs.cableItem : '';
  let filling = false;
  const link = linkFieldsToProject({ fields: { ...batteryFields(values), 'cable-resistance': cableField(values, savedCable) }, keep: saved ? 'all' : [] });
  const cablePicker = mountProjectPicker({
    host: document.getElementById('dc-cable'), id: 'dc-cable-item', label: 'Fill the resistance from a cable', options: cables, value: savedCable,
    hint: 'Takes the size, material and length from the Cable Schedule.',
    onPick: picked => {
      filling = true;
      link.update({ 'cable-resistance': cableField(values, picked) }, { force: true });
      filling = false;
      sketch.refresh();
    },
  });

  // --- Toggle arc flash section visibility ---
  arcFlashToggle.addEventListener('change', () => {
    arcFlashSection.hidden = !arcFlashToggle.checked;
  });

  // --- Auto-compute voltage from cells × chemistry ---
  function updateVoltageFromCells() {
    const cells = Number(cellCountInput.value);
    const chem = chemistrySelect.value;
    const vPerCell = CELL_VOLTAGE[chem] || 2.0;
    if (filling || !Number.isInteger(cells) || cells < 1) return;
    voltageInput.value = String(Math.round(cells * vPerCell * 10) / 10);
    voltageInput.dispatchEvent(new Event('input', { bubbles: true }));
  }
  cellCountInput.addEventListener('input', updateVoltageFromCells);
  chemistrySelect.addEventListener('change', updateVoltageFromCells);

  const sketch = createInputSketch({ host: document.getElementById('dc-sketch'), title, fields, draw });
  onUnitsChange(() => sketch.refresh());

  // --- Add/remove protection device rows ---
  addDeviceBtn.addEventListener('click', () => addDeviceRow());

  deviceTableBody.addEventListener('click', e => {
    if (e.target.closest('.remove-device-btn')) {
      e.target.closest('tr').remove();
    }
  });

  // --- Form submission ---
  form.addEventListener('submit', e => {
    e.preventDefault();
    const inputs = readFormInputs();
    if (!inputs) return;

    let result;
    let runContext;
    try {
      runContext = captureStudyRunContext('dcShortCircuit', { inputs, options: inputs, dependencies: usedStudies(link.records()) });
      result = runDcShortCircuitStudy(inputs);
    } catch (err) {
      showInputError(err, { title: 'Study not run', form });
      return;
    }

    renderResults({ inputs, result });
    saveShownStudy('dcShortCircuit', { inputs, result }, runContext);
  });

  // --------------------------------------------------------------------------

  function addDeviceRow(tag = '', type = 'fuse', ratedA = '', interruptA = '', clearMs = '', voltRatingV = '', ratedLrMs = '') {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><input type="text" class="dev-tag" value="${escHtml(String(tag))}"
          placeholder="F1 / CB1" aria-label="Device tag"></td>
      <td>
        <select class="dev-type" aria-label="Device type">
          <option value="fuse"${type === 'fuse' ? ' selected' : ''}>Fuse</option>
          <option value="breaker"${type === 'breaker' ? ' selected' : ''}>Breaker</option>
          <option value="disconnect"${type === 'disconnect' ? ' selected' : ''}>Disconnect</option>
        </select>
      </td>
      <td><input type="number" class="dev-rated" min="0.1" step="any"
          value="${escHtml(String(ratedA ?? ''))}" aria-label="Rated current A"></td>
      <td><input type="number" class="dev-interrupt" min="0.1" step="any"
          value="${escHtml(String(interruptA ?? ''))}" aria-label="Interrupt rating A"></td>
      <td><input type="number" class="dev-vrating" min="0.1" step="any"
          value="${escHtml(String(voltRatingV ?? ''))}" aria-label="DC voltage rating V"></td>
      <td><input type="number" class="dev-lr" min="0.1" step="any"
          value="${escHtml(String(ratedLrMs ?? ''))}" aria-label="Rated L/R ms"></td>
      <td><input type="number" class="dev-clear" min="0.1" step="any"
          value="${escHtml(String(clearMs ?? ''))}" aria-label="Clearing time ms"></td>
      <td><button type="button" class="remove-device-btn btn-icon"
          aria-label="Remove device" title="Remove">×</button></td>`;
    deviceTableBody.appendChild(tr);
  }

  function readFormInputs() {
    const getEl = id => document.getElementById(id);
    const problems = [];
    const orZero = id => (readNumber(id) === null ? 0 : needNumber(id, problems, 'Enter 0 or more.', value => value >= 0));
    const inputs = {
      chemistry: chemistrySelect.value,
      // The cells only set the voltage, which can also be typed, so they may stay blank.
      cellCount: document.getElementById('cell-count').value.trim() ? needNumber('cell-count', problems, 'Enter a whole number of cells, 1 or more, or leave it blank and enter the voltage.', value => Number.isInteger(value) && value >= 1) : null,
      batteryVoltageV: needNumber('battery-voltage', problems, 'Enter a voltage above 0 V.', value => value > 0),
      batteryInternalResistanceOhm: needNumber('battery-resistance', problems, 'Enter the resistance of one string, above 0 mΩ.', value => value > 0) / 1000, // mΩ to Ω
      cableResistanceOhm: needNumber('cable-resistance', problems, 'Enter the resistance one way. With no cable, enter 0. That gives the highest current.', value => value >= 0) / 1000,
      busbarResistanceOhm: needNumber('bus-resistance', problems, 'Enter the resistance of the bus. If you leave it out on purpose, enter 0.', value => value >= 0) / 1000,
      inductanceMH: orZero('inductance'),
      parallelStrings: needNumber('parallel-strings', problems, 'Enter a whole number of strings, 1 or more.', value => Number.isInteger(value) && value >= 1),
      cableItem: cablePicker.value,
      runArcFlash: arcFlashToggle.checked,
    };
    if (inputs.runArcFlash) {
      Object.assign(inputs, {
        arcDurationMs: needNumber('arc-duration', problems, 'Enter an arc time above 0 ms.', value => value > 0),
        gapMm: needNumber('gap-mm', problems, inUnits('Enter a gap of 1 mm or more.', 'mm'), value => value >= 1),
        workingDistanceMm: needNumber('working-distance', problems, inUnits('Enter a distance above 0 mm.', 'mm'), value => value > 0),
        enclosureType: getEl('enclosure-type').value,
      });
    }

    // A row left blank is not a device. One with a missing rating is, and its result says what to enter.
    inputs.devices = [...deviceTableBody.querySelectorAll('tr')].map(row => {
      const number = name => parseFloat(row.querySelector(name).value) || null;
      const type = row.querySelector('.dev-type').value;
      return {
        tag: row.querySelector('.dev-tag').value.trim(), type, ratedCurrentA: number('.dev-rated'), interruptRatingA: number('.dev-interrupt'),
        clearingTimeMs: number('.dev-clear'), voltageRatingV: number('.dev-vrating'), ratedTimeConstantMs: number('.dev-lr'),
      };
    }).filter(({ type: _type, ...entered }) => Object.values(entered).some(Boolean)).map(device => ({ ...device, tag: device.tag || device.type }));
    inputs.studyLabel = getEl('study-label').value.trim();
    return reportProblems(problems) ? null : inputs;
  }

  /** As typed: 0.012 mΩ stays 0.012. */
  function milliohms(ohms) {
    return Number(((Number(ohms) || 0) * 1000).toPrecision(10));
  }

  function restoreForm(saved) {
    const inputs = saved?.inputs;
    if (!inputs) return;
    const set = (id, val) => {
      const el = document.getElementById(id);
      if (el && val !== undefined && val !== null) el.value = val;
    };
    set('study-label', inputs.studyLabel);
    // Older studies didn't keep these two. A blank count can't be taken for the one that was calculated.
    set('chemistry', inputs.chemistry);
    set('cell-count', inputs.cellCount ?? (inputs.chemistry ? null : ''));
    set('battery-voltage', inputs.batteryVoltageV);
    set('battery-resistance', milliohms(inputs.batteryInternalResistanceOhm));
    set('cable-resistance', milliohms(inputs.cableResistanceOhm));
    set('bus-resistance', milliohms(inputs.busbarResistanceOhm));
    set('inductance', inputs.inductanceMH || 0);
    set('parallel-strings', inputs.parallelStrings || 1);
    if (inputs.runArcFlash) {
      arcFlashToggle.checked = true;
      arcFlashSection.hidden = false;
      set('arc-duration', inputs.arcDurationMs);
      set('gap-mm', inputs.gapMm);
      set('working-distance', inputs.workingDistanceMm);
      set('enclosure-type', inputs.enclosureType);
    }
    if (Array.isArray(inputs.devices)) {
      inputs.devices.forEach(d => addDeviceRow(d.tag, d.type, d.ratedCurrentA, d.interruptRatingA, d.clearingTimeMs, d.voltageRatingV, d.ratedTimeConstantMs));
    }
  }

  /** @param {{ restored?: boolean }} [options] `restored` for the result that was saved earlier */
  function renderResults(saved, { restored = false } = {}) {
    const { inputs, result } = saved;
    if (!result) return;
    const fc = result.faultCurrent;
    const af = result.arcFlash;
    // A saved file can hold anything here, so what isn't a number is shown as text.
    const amount = value => (value === null || value === undefined ? '–' : escHtml(typeof value === 'number' ? value.toLocaleString('en-US') : value));
    const badges = { true: ['pass', 'Pass'], false: ['fail', 'Fail'], null: ['na', 'Not checked'] };
    const devices = dcDevices(result);
    const share = device => (device.interruptRatingA > 0 ? `${((fc.boltedFaultCurrentA / device.interruptRatingA) * 100).toFixed(digitsApart((fc.boltedFaultCurrentA / device.interruptRatingA) * 100, 100, 0))}%` : '–');

    resultsDiv.innerHTML = `
      <div id="dc-answer"></div>
      <section class="results-card" aria-label="DC short-circuit numbers">
        <h2>The numbers${inputs?.studyLabel ? `: ${escHtml(inputs.studyLabel)}` : ''}</h2>
        <h3>Fault current (IEEE 946, IEC 61660)</h3>
        <table class="results-table">
          <tbody>
            <tr><th scope="row">DC system voltage</th><td>${Number(fc.openCircuitVoltageV.toFixed(1))} V</td></tr>
            <tr><th scope="row">Total circuit resistance</th><td>${(fc.totalResistanceOhm * 1000).toFixed(2)} mΩ</td></tr>
            <tr><th scope="row">Bolted fault current (I<sub>bf</sub>)</th><td><strong>${amount(fc.boltedFaultCurrentA)} A</strong></td></tr>
            ${fc.timeConstantMs > 0 ? `<tr><th scope="row">Time constant L/R</th><td>${fc.timeConstantMs.toFixed(1)} ms</td></tr>` : ''}
          </tbody>
        </table>
        ${devices.length ? `<h3>Protection devices</h3>
        <div class="table-scroll-x"><table class="results-table data-table">
          <thead>
            <tr><th scope="col">Tag</th><th scope="col">Result</th><th scope="col">Fault current of its rating</th><th scope="col">Interrupts (A)</th><th scope="col">DC rating (V)</th><th scope="col">Rated L/R (ms)</th><th scope="col">Rated current (A)</th><th scope="col">Type</th><th scope="col">Why</th></tr>
          </thead>
          <tbody>${devices.map(({ device, pass, note }) => `<tr>
            <th scope="row">${escHtml(device.tag)}</th>
            <td>${statusBadgeHtml(...badges[pass])}</td>
            <td>${share(device)}</td><td>${amount(device.interruptRatingA)}</td><td>${amount(device.voltageRatingV)}</td>
            <td>${amount(device.ratedTimeConstantMs)}</td><td>${amount(device.ratedCurrentA)}</td><td>${escHtml(device.type)}</td><td>${note ? escHtml(note) : '–'}</td>
          </tr>`).join('')}</tbody>
        </table></div>` : ''}
        ${af ? `<h3>Arc flash (NFPA 70E Annex D.8.1, Ammerman method)</h3>
        <table class="results-table">
          <tbody>
            <tr><th scope="row">Incident energy</th><td><strong>${af.incidentEnergyCalCm2.toFixed(2)} cal/cm²</strong></td></tr>
            <tr><th scope="row">Arc rating of the clothing</th><td>${af.minimumArcRatingCalCm2 > 0 ? `at least ${af.minimumArcRatingCalCm2.toFixed(2)} cal/cm²` : 'Below the 1.2 cal/cm² threshold'}</td></tr>
            <tr><th scope="row">Arc flash boundary</th><td>${measureHtml(af.arcFlashBoundaryMm, 'mm', { digits: 0 })}</td></tr>
            <tr><th scope="row">Working distance</th><td>${measureHtml(af.workingDistanceMm, 'mm', { digits: 0 })}</td></tr>
            <tr><th scope="row">Arc time</th><td>${af.arcDurationMs.toFixed(0)} ms</td></tr>
            <tr><th scope="row">Arc current</th><td>${amount(af.arcCurrentA)} A</td></tr>
            <tr><th scope="row">Arc voltage</th><td>${af.arcVoltageV.toFixed(1)} V</td></tr>
            <tr><th scope="row">Arc power</th><td>${(af.arcPowerW / 1000).toFixed(1)} kW</td></tr>
            <tr><th scope="row">How to choose clothing</th><td>${escHtml(af.ppeCategoryLabel)}</td></tr>
          </tbody>
        </table>
        ${af.notes?.length ? `<ul class="notes-list">${af.notes.map(note => `<li class="note-warning">${escHtml(note)}</li>`).join('')}</ul>` : ''}` : ''}
      </section>`;
    showStudyAnswer(document.getElementById('dc-answer'), 'dcShortCircuit', saved, {
      restored,
      onAction: action => {
        if (action === 'arc') return goToField('run-arc-flash');
        if (!deviceTableBody.querySelector('tr')) addDeviceRow();
        const blank = [...deviceTableBody.querySelectorAll('input')].find(input => !input.value);
        return (blank || deviceTableBody.querySelector('input'))?.focus();
      },
    });
  }
});
