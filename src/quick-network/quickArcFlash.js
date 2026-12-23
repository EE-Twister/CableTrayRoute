/** The quick arc flash: one place, from a known fault current or from the supply, transformer and cable. */
import { buildAnswer, tidyNumber } from '../../analysis/answerModel.mjs';
import { describeQuickArcFlash } from '../../analysis/answers/quickArcFlashAnswer.mjs';
import { EQUIPMENT_CLASSES, quickAssumptions } from '../../analysis/quickNetwork.mjs';
import { runQuickArcFlash } from '../../analysis/quickArcFlash.mjs';
import { defaultValue, typedValue } from '../../analysis/valueRecord.mjs';
import { mountChart } from '../components/chartKit.mjs';
import { createInputSketch } from '../components/inputSketch.mjs';
import { linkFieldsToProject, showValueSource } from '../components/valueSourceTag.js';
import { escapeHtml } from '../htmlSafety.mjs';
import { measureHtml, formatMeasure } from '../units/unitLayer.mjs';
import { energyTimeChart } from './arcCharts.mjs';
import { mountDevicePicker } from './devicePicker.js';
import { fieldId } from './quickForm.mjs';
import { mountQuickPanel, SHOWN_UNITS } from './quickPanel.js';
import { arcSketchFields, drawArcSide } from './quickSketches.mjs';

const MM_PER_IN = 25.4;

function resultRows(location) {
  const used = location.calculationInputs;
  const mm = (value, digits = 1) => measureHtml(value / MM_PER_IN, 'in', { digits });
  return [
    ['Incident energy', `${tidyNumber(location.incidentEnergy, 2)} cal/cm²`],
    ['Arc rating needed, at least', location.minimumArcRatingCalCm2 > 0 ? `${tidyNumber(location.minimumArcRatingCalCm2, 2)} cal/cm²` : 'None, the energy is under 1.2 cal/cm²'],
    ['Arc flash boundary', `${measureHtml(location.boundary / 304.8, 'ft', { digits: 1 })} (${tidyNumber(location.boundary, 0)} mm)`],
    ['Bolted fault current', `${tidyNumber(used.boltedFaultCurrentKA, 2)} kA`],
    ['Arcing current', `${tidyNumber(used.arcingCurrentKA, 2)} kA, the ${used.governingScenario.startsWith('reduced') ? 'reduced' : 'full'} case governs`],
    ['Clearing time', `${tidyNumber(location.clearingTime, 3)} s`],
    ['Limited approach for shock', Number.isFinite(location.limitedApproach) ? mm(location.limitedApproach, 0) : '–'],
    ['Restricted approach for shock', Number.isFinite(location.restrictedApproach) ? mm(location.restrictedApproach, 0) : '–'],
    ['Enclosure correction factor', tidyNumber(used.enclosureCorrectionFactor, 3)],
  ];
}

/**
 * @param {{ host: any, startQuick: boolean, values?: any }} options `values` reads the open project (src/projectValues.js)
 */
export function mountQuickArcFlash({ host, startQuick, values = null }) {
  let picker = null;
  let chart = null;
  let side = null;
  const sideFields = arcSketchFields(SHOWN_UNITS);
  const showSide = (panel, location) => {
    const energy = location?.incidentEnergy > 0 && location.calculationInputs.withinModelRange !== false;
    sideFields.boundary.value = energy ? location.boundary / MM_PER_IN : '';
    // The drawing compares it with the working distance as typed, which follows the unit on screen in words only.
    sideFields.boundaryText.value = energy ? formatMeasure(location.boundary / 304.8, 'ft', { digits: 1 }) : '';
    sideFields.energy.value = energy ? `${tidyNumber(location.incidentEnergy, 1)} cal/cm²` : '';
    side ??= createInputSketch({ host: host.querySelector('#quick-arc-side'), root: panel.form, title: 'The arc from the side', fields: sideFields, draw: drawArcSide, maxWidth: 560, hint: 'Click a part to go to its field.' });
    side.refresh();
  };

  const panel = mountQuickPanel({
    host, arc: true, startQuick,
    intro: 'Work out the arc flash at one place, from a fault current you know or from the supply, transformer and cable. It runs the same IEEE 1584-2018 calculation as the project study.',
    needs: 'Enter the fault current, the place and the clearing time, and the energy shows here.',
    run: async input => {
      const chosen = picker?.chosen() || { id: '', device: null, settings: {} };
      const outcome = await runQuickArcFlash({ ...input, deviceId: chosen.id, deviceSettings: chosen.settings }, { device: chosen.device });
      showSide(opened, outcome.location);
      return outcome;
    },
    describe: outcome => {
      const answer = describeQuickArcFlash(outcome.location);
      return answer && buildAnswer(answer);
    },
    currents: ({ location }) => ({ atBus: location.calculationInputs.boltedFaultCurrentKA }),
    detail: ({ location }, input, detailHost) => {
      const notes = [...new Set([...(input.known === 'equipment' ? ['The fault current is used as entered.'] : quickAssumptions(input, { arc: true })), ...(location.notes || [])])];
      detailHost.innerHTML = `<div id="quick-energy-chart"></div>
        <table class="results-table quick-table"><caption>The numbers behind it</caption><tbody>${resultRows(location).map(([name, text]) => `<tr><th scope="row">${name}</th><td>${text}</td></tr>`).join('')}</tbody></table>
        <div class="quick-basis"><h3>What was assumed</h3><ul>${notes.map(text => `<li>${escapeHtml(text)}</li>`).join('')}</ul>
        <p class="field-hint">For planning. A label needs the project study, with an approved clearing time, and an engineer’s review.</p></div>`;
      chart?.destroy?.();
      const model = energyTimeChart(location);
      chart = model ? mountChart(detailHost.querySelector('#quick-energy-chart'), model, { heading: 'h3' }) : null;
    },
    onSetup: made => {
      opened = made;
      const holder = document.createElement('div');
      holder.id = 'quick-arc-side';
      host.querySelector('#quick-answer').insertAdjacentElement('beforebegin', holder);
      const { form } = made;
      picker = mountDevicePicker({ host: form.querySelector('#qn-device-picker'), onChange: () => made.update() });
      const clearing = form.querySelector(`#${fieldId('clearing')}`);
      clearing.addEventListener('change', () => { if (clearing.value === 'device') picker.open(); });
      if (clearing.value === 'device') picker.open();

      // Picking the kind of equipment fills in what is typical for it, and says so until somebody types over it.
      const kind = form.querySelector(`#${fieldId('equipmentClass')}`);
      const typical = ['gapMm', 'workingDistanceMm', 'heightMm', 'widthMm', 'depthMm'];
      kind.addEventListener('change', () => {
        const chosen = EQUIPMENT_CLASSES.find(item => item.value === kind.value);
        if (!chosen) return;
        const [heightMm, widthMm, depthMm] = chosen.boxIn.map(inches => inches * MM_PER_IN);
        const filled = { gapMm: chosen.gapMm, workingDistanceMm: chosen.distanceIn * MM_PER_IN, heightMm, widthMm, depthMm };
        made.write(filled);
        typical.forEach(key => showValueSource(form.querySelector(`#${fieldId(key)}`), defaultValue(filled[key], 'mm', `Typical for ${chosen.label}, from IEEE 1584-2018. Measure yours where you can.`)));
      });
      typical.forEach(key => {
        const field = form.querySelector(`#${fieldId(key)}`);
        field.addEventListener('input', () => { if (field.dataset.valueState === 'default') showValueSource(field, typedValue(field.value, '')); });
      });
      linkPlace(made, values);
    },
  });
  return panel;
}

let opened = null;

/** In a project, one of its places can give the voltage, the fault current and the clearing time. */
function linkPlace(panel, values) {
  const places = values?.locationOptions?.() || [];
  if (!places.length) return;
  const group = panel.form.querySelector('[data-quick-group="known"]');
  const holder = document.createElement('div');
  holder.className = 'quick-field quick-field--wide';
  holder.innerHTML = `<label for="qn-place">Take it from the project</label><select id="qn-place"><option value="">I’ll type it</option>${places.map(place => `<option value="${escapeHtml(place.value)}">${escapeHtml(place.label)}</option>`).join('')}</select>
    <span class="field-hint">Fills in the voltage and the results of Short Circuit there. Change any of them to try something else.</span>`;
  group.querySelector('.quick-fields').insertAdjacentElement('beforebegin', holder);
  const select = holder.querySelector('select');
  const fieldsFor = at => ({
    [fieldId('knownV')]: { record: at.voltageV, whenMissing: 'blank' },
    [fieldId('knownKa')]: { record: at.faultKA, whenMissing: 'blank' },
    [fieldId('knownXr')]: { record: at.xrRatio, whenMissing: 'blank' },
    [fieldId('clearingTimeS')]: { record: at.clearingTimeS, whenMissing: 'blank' },
  });
  let link = null;
  select.addEventListener('change', event => {
    event.stopPropagation();
    if (!select.value) return;
    const fields = fieldsFor(values.location(select.value));
    if (link) link.update(fields, { force: true });
    else link = linkFieldsToProject({ fields, onFill: () => panel.update() });
    panel.update();
  });
}
