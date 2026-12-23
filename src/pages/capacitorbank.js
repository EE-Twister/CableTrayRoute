import { capacitorBankFacts } from '../../analysis/answers/capacitorBankAnswer.mjs';
import { CAUTION_BAND, DANGER_BAND, runCapacitorBankAnalysis } from '../../analysis/capacitorBank.mjs';
import { missingValue } from '../../analysis/valueRecord.mjs';
import { captureStudyRunContext, getStudies, getStudyProvenance, hasNamedProjectContext } from '../../dataStore.mjs';
import { createInputSketch } from '../components/inputSketch.mjs';
import { needNumber, readNumber, reportProblems } from '../components/numberFields.js';
import { mountProjectPicker } from '../components/projectPicker.js';
import { linkFieldsToProject } from '../components/valueSourceTag.js';
import { escapeHtml } from '../htmlSafety.mjs';
import { readProjectValues } from '../projectValues.js';
import { draw, fields, title } from '../quality/capacitorDrawing.mjs';
import { mountOrderScale } from '../quality/orderScale.mjs';
import { goToField, showStudyAnswer } from '../quality/studyAnswer.mjs';
import { usedStudies } from '../quality/usedStudies.mjs';
import { saveShownStudy } from '../saveShownStudy.mjs';
import { initStudyApprovalPanel } from '../components/studyApproval.js';
import { showInputError } from '../components/fieldMessage.js';

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();

  const byId = id => document.getElementById(id);
  const form = byId('cap-bank-form');
  const resultsDiv = byId('results');

  initStudyApprovalPanel('capacitorBank');

  // --- Restore previous results from project store ---
  const saved = getStudies().capacitorBank;
  if (saved) {
    // A study from before runs were recorded holds its own inputs. The page's example must not stand beside its result.
    restoreFormInputs(getStudyProvenance().capacitorBank?.inputsSnapshot || saved);
    renderResults(saved, { restored: true });
  }

  // --- The project's load, voltage and fault level at a bus, or the running load of the whole plant ---
  const values = readProjectValues();
  const places = values.locationOptions();
  const link = linkFieldsToProject({ fields: projectFields(places.find(place => saved && place.label === byId('bus-label').value)?.value), keep: saved ? 'all' : [] });
  mountProjectPicker({
    host: byId('cap-project'), id: 'cap-project-item', label: 'Bus or equipment where the bank stands', options: places, none: 'Whole plant (Load List)',
    value: places.find(place => saved && place.label === byId('bus-label').value)?.value,
    hint: 'Fills the load, power factor, voltage and short-circuit MVA. You can type over each of them.',
    onPick: (place, label) => {
      byId('bus-label').value = label;
      link.update(projectFields(place), { force: true });
      sketch.refresh();
    },
  });
  const sketch = createInputSketch({ host: byId('cap-sketch'), title, fields, draw });

  // --- Form submission ---
  form.addEventListener('submit', e => {
    e.preventDefault();
    const inputs = readFormInputs();
    if (!inputs) return;

    let result;
    let runContext;
    try {
      runContext = captureStudyRunContext('capacitorBank', { inputs, options: inputs, dependencies: usedStudies(link.records()) });
      result = runCapacitorBankAnalysis(inputs);
    } catch (err) {
      showInputError(err, { title: 'Study not run', form });
      return;
    }

    renderResults(result);
    saveShownStudy('capacitorBank', result, runContext);
  });

  // --------------------------------------------------------------------------

  function projectFields(place) {
    const plant = values.plant();
    const at = place ? values.location(place) : {
      loadKw: plant.runningKw, powerFactor: plant.powerFactor,
      voltageV: missingValue('V', 'Pick a bus to take its voltage.'), supplyMva: missingValue('MVA', 'Pick a bus to take its fault level from Short Circuit.', 'Short Circuit'),
    };
    return {
      'p-kw': at.loadKw,
      'pf-existing': at.powerFactor,
      'voltage-kv': { record: at.voltageV, toField: volts => volts / 1000, unit: 'kV' },
      // A resonance worked out with an invented fault level would read as a check. In a project it stays blank until it is known.
      'kva-sc-mva': { record: at.supplyMva, unit: 'MVA', ...(hasNamedProjectContext() ? { whenMissing: 'blank' } : {}) },
    };
  }

  function restoreFormInputs(inputs) {
    if (!inputs) return;
    const fields = {
      'bus-label': inputs.busLabel, 'p-kw': inputs.pKw, 'pf-existing': inputs.pfExisting,
      'pf-target': inputs.pfTarget, 'voltage-kv': inputs.voltageKv ?? '', 'kva-sc-mva': inputs.kvaScMva || '',
    };
    Object.entries(fields).forEach(([id, value]) => {
      if (value !== null && value !== undefined) document.getElementById(id).value = value;
    });
    // Older results don't say which orders they looked at.
    if (Array.isArray(inputs.dominantHarmonics)) document.querySelectorAll('.harmonic-cb').forEach(checkbox => {
      checkbox.checked = inputs.dominantHarmonics.includes(parseInt(checkbox.value, 10));
    });
  }

  function readFormInputs() {
    const problems = [];
    const inPf = value => value > 0 && value <= 1;
    const inputs = {
      busLabel: byId('bus-label').value.trim(),
      pKw: needNumber('p-kw', problems, 'Enter a load above 0 kW.', value => value > 0),
      pfExisting: needNumber('pf-existing', problems, 'Enter a power factor above 0 and up to 1.', inPf),
      pfTarget: needNumber('pf-target', problems, 'Enter a target above 0 and up to 1.', inPf),
      voltageKv: readNumber('voltage-kv'),
      kvaScMva: readNumber('kva-sc-mva') || 0,
      dominantHarmonics: [...document.querySelectorAll('.harmonic-cb:checked')].map(checkbox => Number(checkbox.value)),
    };
    // A blank says that it isn't known. A number that can't be right is no blank.
    [['voltage-kv', 'Enter a voltage above 0 kV, or leave it blank.'], ['kva-sc-mva', 'Enter a short-circuit MVA above 0, or leave it blank to size the bank without the resonance.']]
      .forEach(([id, text]) => { if (byId(id).value.trim() && !(readNumber(id) > 0)) problems.push([id, text]); });
    return reportProblems(problems) ? null : inputs;
  }

  /** @param {{ restored?: boolean }} [options] `restored` for the result that was saved earlier */
  function renderResults(result, { restored = false } = {}) {
    const facts = capacitorBankFacts(result);
    const detuning = result.detuning || {};
    resultsDiv.innerHTML = `
      <div id="cap-answer"></div>
      <div id="cap-orders"></div>
      ${facts.required > 0 ? `<section class="results-panel" aria-labelledby="results-heading">
        <h2 id="results-heading">The numbers</h2>
        ${facts.unavailable ? `<div class="result-badge result-badge--fail"><strong>No adequate standard bank available.</strong></div>` : ''}
        <table class="result-table" aria-label="Capacitor bank sizing">
          <tbody>
            <tr><th scope="row">Required reactive compensation</th><td>${facts.required} kVAR</td></tr>
            <tr><th scope="row">Recommended standard bank size</th><td>${facts.bank === null ? 'Unavailable' : `${facts.bank} kVAR`}</td></tr>
            ${facts.bank === null ? '' : `<tr><th scope="row">2-stage switched option</th><td>2 × ${facts.bank / 2} kVAR</td></tr>
            <tr><th scope="row">Achieved power factor (selected bank)</th><td>${facts.achievedPf ?? '—'}${facts.leadingKvar > 0 ? ' leading' : ''}</td></tr>
            <tr><th scope="row">Resonance order h<sub>r</sub></th><td>${facts.order ?? 'Not checked'}</td></tr>`}
          </tbody>
        </table>
        <p class="field-hint result-formula">
          Q<sub>cap</sub> = P × (tan(cos⁻¹(${facts.pfExisting})) − tan(cos⁻¹(${facts.pfTarget})))
          = ${facts.pKw} × (${Number(result.tanDeltaExisting)} − ${Number(result.tanDeltaTarget)}) = ${facts.required} kVAR
        </p>
        ${facts.bank === null ? '' : `<p class="field-hint">Standard sizes near required: ${(result.standardSizes || []).map(Number).filter(Number.isFinite).map(size => `<span class="tag${size === facts.bank ? ' tag--primary' : ''}">${size} kVAR</span>`).join(' ')}</p>
        ${facts.order === null ? '' : `<h3>Reactor</h3><p>${escapeHtml(String(detuning.rationale || ''))}</p>`}`}
        ${result.warnings?.length ? `<ul class="drc-findings">${result.warnings.map(warning => `<li class="drc-finding drc-warn"><span class="drc-msg">${escapeHtml(String(warning))}</span></li>`).join('')}</ul>` : ''}
        <p class="field-hint result-timestamp">Analysis run: ${new Date(result.timestamp).toLocaleString()}</p>
      </section>` : ''}`;
    showStudyAnswer(byId('cap-answer'), 'capacitorBank', result, {
      restored,
      onAction: action => goToField({ fault: 'kva-sc-mva', target: 'pf-target', orders: 'harmonic-3' }[action]),
    });
    if (facts.order !== null && facts.bank) {
      mountOrderScale(byId('cap-orders'), {
        title: 'Where the bank resonates', present: facts.orders ?? (facts.nearest === null ? [] : [facts.nearest]), danger: DANGER_BAND, caution: CAUTION_BAND,
        resonances: [{ order: facts.order, status: { safe: 'pass', caution: 'warn', danger: 'fail' }[facts.risk] || 'na' }],
      });
    }
  }
});
