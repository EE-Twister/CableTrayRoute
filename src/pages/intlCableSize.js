import { recalculateOnInput } from '../components/resultFreshness.js';
import {
  STANDARDS,
  INSTALLATION_METHODS,
  CABLE_SIZES_MM2,
  GROUP_ARRANGEMENTS,
  METHOD_ARRANGEMENTS,
  cableSizeLadder,
  sizeCable,
  checkCableAdequacy,
} from '../../analysis/intlCableSize.mjs';
import { buildAnswer } from '../../analysis/answerModel.mjs';
import { describeIntlCable } from '../../analysis/answers/intlCableAnswer.mjs';
import { missingValue } from '../../analysis/valueRecord.mjs';
import { hasNamedProjectContext } from '../../dataStore.mjs';
import { renderAnswer } from '../components/answerStrip.mjs';
import { mountChart } from '../components/chartKit.mjs';
import { clearFieldMessages, showFieldMessage, showInputError } from '../components/fieldMessage.js';
import { offerCableChanges, proposalOutcomeText } from '../components/scheduleProposalDialog.js';
import { mountSiteDataStrip, showSiteTag } from '../components/siteDataStrip.js';
import { linkFieldsToProject } from '../components/valueSourceTag.js';
import { readProjectValues } from '../projectValues.js';
import { siteFieldsFor } from '../siteFieldMap.mjs';
import { fillCablePicker, readCableRecords } from '../sizing/cableRecords.mjs';
import { mountMethodPicker, sizeLadderChart } from '../sizing/methodPicker.mjs';

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();

  const standardSel    = document.getElementById('standard');
  const methodSel      = document.getElementById('method');
  const phasesSel      = document.getElementById('phases');
  const materialSel    = document.getElementById('material');
  const insulationSel  = document.getElementById('insulation');
  const loadAmpsInput  = document.getElementById('loadAmps');
  const ambientInput   = document.getElementById('ambientTemp');
  const numGroupsInput = document.getElementById('numGroups');
  const arrangementSel = document.getElementById('arrangement');
  const modeSelect     = document.getElementById('sizingMode');
  const checkSizeRow   = document.getElementById('checkSizeRow');
  const checkSizeSel   = document.getElementById('checkSize');
  const calcBtn        = document.getElementById('calcBtn');
  const resultsDiv     = document.getElementById('results');
  const refAmbientHint = document.getElementById('refAmbientHint');

  // ---------------------------------------------------------------------------
  // Populate selects
  // ---------------------------------------------------------------------------

  Object.entries(STANDARDS).forEach(([key, s]) => {
    const opt = document.createElement('option');
    opt.value = key;
    opt.textContent = s.name;
    standardSel.appendChild(opt);
  });

  Object.entries(INSTALLATION_METHODS).forEach(([key, m]) => {
    const opt = document.createElement('option');
    opt.value = key;
    opt.textContent = `${m.label} — ${m.description}`;
    methodSel.appendChild(opt);
  });

  CABLE_SIZES_MM2.forEach(sz => {
    const opt = document.createElement('option');
    opt.value = sz;
    opt.textContent = `${sz} mm²`;
    checkSizeSel.appendChild(opt);
  });

  // ---------------------------------------------------------------------------
  // Reactive UI helpers
  // ---------------------------------------------------------------------------

  // Only the arrangements the method can have. One that no longer fits goes back to bunched, the lowest.
  function updateArrangements() {
    const picked = arrangementSel.value;
    const allowed = METHOD_ARRANGEMENTS[methodSel.value];
    arrangementSel.replaceChildren(...allowed.map(key => {
      const opt = document.createElement('option');
      opt.value = key;
      opt.textContent = GROUP_ARRANGEMENTS[key].label;
      return opt;
    }));
    arrangementSel.value = allowed.includes(picked) ? picked : 'bunched';
  }

  function updateRefAmbientHint() {
    const std = STANDARDS[standardSel.value];
    if (std) {
      refAmbientHint.textContent =
        `Reference ambient for ${std.name} is ${std.refAmbient} °C. ` +
        'Leave it empty to use that temperature.';
      if (ambientInput.placeholder !== undefined) {
        ambientInput.placeholder = String(std.refAmbient);
      }
    }
  }

  function updateModeUI() {
    const isCheck = modeSelect.value === 'check';
    checkSizeRow.hidden = !isCheck;
    calcBtn.textContent = isCheck ? 'Check Adequacy' : 'Size Cable';
  }

  standardSel.addEventListener('change', updateRefAmbientHint);
  methodSel.addEventListener('change', updateArrangements);
  modeSelect.addEventListener('change', updateModeUI);

  updateRefAmbientHint();
  updateArrangements();
  updateModeUI();
  mountMethodPicker(document.getElementById('method-pictures'), methodSel);

  // ---------------------------------------------------------------------------
  // Values from the project
  // ---------------------------------------------------------------------------

  mountSiteDataStrip({ before: document.getElementById('site-strip-place'), fields: siteFieldsFor('intlCableSize.html') });
  // An empty field is a choice here: the table's own temperature.
  const tagAmbient = () => {
    if (ambientInput.value === '') showSiteTag(ambientInput, { state: 'default', source: '', detail: `Empty uses the ${STANDARDS[standardSel.value].refAmbient} °C the tables are made for.` });
  };
  ['input', 'change'].forEach(type => document.addEventListener(type, tagAmbient));
  tagAmbient();

  const picker = document.getElementById('project-cable');
  if (hasNamedProjectContext()) fillCablePicker(document.getElementById('project-cable-row'), picker);
  const fieldsFor = scope => {
    if (!scope) return { loadAmps: missingValue('A', 'Pick a cable or type the current.', 'Cable Schedule') };
    const { currentA, material, insulation } = readCableRecords(scope);
    return {
      loadAmps: currentA, material,
      // The tables put EPR with XLPE. They have no row for other insulation.
      insulation: { ...insulation, toField: value => ({ XLPE: 'XLPE', EPR: 'XLPE', PVC: 'PVC' })[insulation.toField?.(value)] ?? null },
      phases: { record: readProjectValues().cable(scope).phases, toField: value => (Number(value) === 1 ? '2' : '3') },
    };
  };
  const link = linkFieldsToProject({ fields: {} });
  picker.addEventListener('change', () => link.update(fieldsFor(picker.value), { force: true }));

  // ---------------------------------------------------------------------------
  // Calculate
  // ---------------------------------------------------------------------------

  function calculate(fail = null) {
    clearFieldMessages(document.getElementById('main-content'));
    const wrong = (field, text) => {
      showFieldMessage(field, text, { focus: !fail });
      if (fail) fail(text);
      else resultsDiv.innerHTML = '<p>No size until the marked input is right.</p>';
    };
    const standard   = standardSel.value;
    const method     = methodSel.value;
    const phases     = parseInt(phasesSel.value, 10);
    const material   = materialSel.value;
    const insulation = insulationSel.value;
    const loadAmps   = parseFloat(loadAmpsInput.value);
    const ambientRaw = ambientInput.value.trim();
    const ambientTemp = ambientRaw === ''
      ? STANDARDS[standard].refAmbient
      : parseFloat(ambientRaw);
    const numGroups  = parseInt(numGroupsInput.value, 10);
    const mode       = modeSelect.value;

    if (!Number.isFinite(loadAmps) || loadAmps <= 0) {
      wrong(loadAmpsInput, 'Enter a design current above 0 A.');
      return;
    }
    if (!Number.isFinite(ambientTemp)) {
      wrong(ambientInput, 'Enter a temperature in °C, or leave it empty for the temperature of the tables.');
      return;
    }
    if (!(numGroups >= 1)) {
      wrong(numGroupsInput, 'Enter 1 or more circuits.');
      return;
    }

    const baseParams = { standard, method, phases, material, insulation, loadAmps, ambientTemp, numGroups, arrangement: arrangementSel.value };

    let result;
    try {
      if (mode === 'check') {
        const size = parseFloat(checkSizeSel.value);
        result = checkCableAdequacy({ ...baseParams, size });
      } else {
        result = sizeCable(baseParams);
      }
    } catch (err) {
      resultsDiv.innerHTML = '<p>No size until the marked input is right.</p>';
      showInputError(err, { title: 'Cable not sized' });
      return;
    }

    renderResult(result, baseParams, mode);
  }
  calcBtn.addEventListener('click', () => calculate());
  // The page has no form, so Enter in a field presses the button.
  document.getElementById('intl-inputs').addEventListener('keydown', event => {
    if (event.key !== 'Enter' || !event.target.matches('input:not([type="checkbox"], [type="radio"])')) return;
    event.preventDefault();
    calcBtn.click();
  });
  recalculateOnInput({ inputs: '#intl-inputs', regions: ['results'], run: ['calcBtn'], recalculate: calculate });

  // ---------------------------------------------------------------------------
  // Result rendering
  // ---------------------------------------------------------------------------

  function renderResult(r, given, mode) {
    const params = { ...given, checked: mode === 'check' };
    const sizeDisplay = r.size != null ? `${r.size} mm²` : '—';
    const baseDisplay = r.baseAmpacity != null ? `${r.baseAmpacity} A` : '—';
    const corrDisplay = r.correctedAmpacity != null ? `${r.correctedAmpacity} A` : '—';

    const stdName = esc(STANDARDS[params.standard]?.name ?? params.standard);

    let skippedWarning = '';
    if (r.skippedSizes && r.skippedSizes.length > 0) {
      const items = r.skippedSizes
        .map(s => `<li><strong>${esc(String(s.sizeMm2))} mm²</strong> — ${esc(s.reason)}</li>`)
        .join('');
      skippedWarning = `
      <div class="result-warn" role="alert">
        <strong>Warning: ${r.skippedSizes.length} size(s) not evaluated</strong>
        <p>The following candidate size(s) were skipped because no ampacity data exists for the selected combination of standard, method, conductor, and insulation:</p>
        <ul>${items}</ul>
        <p>The result above reflects only the sizes that were evaluated. Consider selecting a different installation method or conductor material if these sizes are required.</p>
      </div>`;
    }

    const ladder = cableSizeLadder(params);
    const smallest = ladder.find(item => item.passes);
    const { tag } = smallest && hasNamedProjectContext() ? readCableRecords(picker.value) : { tag: '' };
    const sent = r.status === 'PASS' ? r.size : smallest?.size;
    resultsDiv.innerHTML = `
      <div id="intl-answer"></div>
      ${tag ? `<p><button type="button" class="btn" id="send-size">Send ${sent} mm² to ${esc(tag)}</button> <span id="size-sent" role="status"></span></p>` : ''}
      <div id="intl-chart"></div>
      <details class="sizing-details">
        <summary>Every value behind this answer</summary>
        <table class="result-table" aria-label="Cable sizing results">
          <tbody>
            <tr><th scope="row">Standard</th>
                <td>${stdName}</td></tr>
            <tr><th scope="row">Installation Method</th>
                <td>${esc(params.method)} — ${esc(INSTALLATION_METHODS[params.method]?.description ?? '')}</td></tr>
            <tr><th scope="row">Configuration</th>
                <td>${params.phases === 2 ? 'Single-phase (2 loaded conductors)' : 'Three-phase (3 loaded conductors)'}</td></tr>
            <tr><th scope="row">Conductor</th>
                <td>${esc(params.material)} / ${esc(params.insulation)}</td></tr>
            <tr><th scope="row">Design Current (I<sub>b</sub>)</th>
                <td>${params.loadAmps.toFixed(1)} A</td></tr>
            <tr><th scope="row">Ambient Temperature</th>
                <td>${params.ambientTemp} °C</td></tr>
            <tr><th scope="row">Grouped Circuits</th>
                <td>${params.numGroups}${params.numGroups > 1 ? `, ${esc(GROUP_ARRANGEMENTS[params.arrangement].label.toLowerCase())}` : ''}</td></tr>
            <tr class="result-divider"><td colspan="2"></td></tr>
            <tr><th scope="row">${mode === 'check' ? 'Size checked' : 'Size chosen'}</th>
                <td><strong>${esc(sizeDisplay)}</strong></td></tr>
            <tr><th scope="row">Base Ampacity (I<sub>z</sub>)</th>
                <td>${esc(baseDisplay)}</td></tr>
            <tr><th scope="row">Temperature Factor (C<sub>a</sub>)</th>
                <td>${r.tempFactor}</td></tr>
            <tr><th scope="row">Grouping Factor (C<sub>g</sub>)</th>
                <td>${r.groupFactor}</td></tr>
            <tr><th scope="row">Total Derating Factor</th>
                <td>${r.totalFactor}</td></tr>
            <tr><th scope="row">Derated Ampacity (I<sub>z</sub>′)</th>
                <td><strong>${esc(corrDisplay)}</strong></td></tr>
          </tbody>
        </table>
          <p>Per ${stdName}, the derated ampacity is:</p>
          <pre>I\u2082\u2032 = I\u2082 \u00D7 C\u2090 \u00D7 C\u1D4D
     = ${esc(baseDisplay)} \u00D7 ${r.tempFactor} \u00D7 ${r.groupFactor}
     = ${esc(corrDisplay)}</pre>
          <p>Where C\u2090 is the ambient temperature correction factor and
          C\u1D4D is the grouping (bunching) derating factor.</p>
          <p>The design current I\u1D47 = ${params.loadAmps.toFixed(1)} A must satisfy
          I\u1D47 \u2264 I\u2082\u2032.</p>
      </details>
      ${skippedWarning}`;
    renderAnswer(document.getElementById('intl-answer'), buildAnswer(describeIntlCable(r, params, ladder)));
    mountChart(document.getElementById('intl-chart'), sizeLadderChart(r, params, ladder));
    document.getElementById('send-size')?.addEventListener('click', () => sendSize(tag, sent, params));
  }

  /** Only what the user ticks in the list of changes is written. */
  async function sendSize(tag, size, params) {
    const outcome = await offerCableChanges({
      title: `Send this size to ${tag}`,
      description: 'Only what you tick is written to the Cable Schedule.',
      results: [{
        cable: tag, note: `Sized for ${params.loadAmps} A by ${STANDARDS[params.standard].name}.`,
        values: { conductor_size: `${size} mm²`, conductor_material: params.material === 'Al' ? 'Aluminum' : 'Copper' },
      }],
      tick: 'all',
    });
    const said = document.getElementById('size-sent');
    if (outcome && said) said.textContent = proposalOutcomeText(outcome);
  }

  function esc(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }
});
