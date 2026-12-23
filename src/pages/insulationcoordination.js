import { insulationChecks, sparePct } from '../../analysis/answers/insulationCoordinationAnswer.mjs';
import { getStandardLevels, marginAtArrester, marginAtEquipment, IEC60071_RANGE_I, IEC60071_RANGE_II, runInsulationCoordinationStudy } from '../../analysis/insulationCoordination.mjs';
import { tidyNumber } from '../../analysis/answerModel.mjs';
import { defaultValue, missingValue } from '../../analysis/valueRecord.mjs';
import { captureStudyRunContext, getStudies, hasNamedProjectContext } from '../../dataStore.mjs';
import { showInputError } from '../components/fieldMessage.js';
import { createInputSketch } from '../components/inputSketch.mjs';
import { needNumber, readNumber, reportProblems } from '../components/numberFields.js';
import { mountProjectPicker } from '../components/projectPicker.js';
import { mountSiteDataStrip } from '../components/siteDataStrip.js';
import { initStudyApprovalPanel } from '../components/studyApproval.js';
import { initStudyBasisPanel } from '../components/studyBasis.js';
import { linkFieldsToProject } from '../components/valueSourceTag.js';
import { escapeHtml } from '../htmlUtils.mjs';
import { readProjectValues } from '../projectValues.js';
import { draw, fields, title } from '../quality/insulationDrawing.mjs';
import { placeOptions } from '../quality/placeOptions.mjs';
import { goToField, showStudyAnswer } from '../quality/studyAnswer.mjs';
import { usedStudies } from '../quality/usedStudies.mjs';
import { saveShownStudy } from '../saveShownStudy.mjs';
import { siteFieldsFor } from '../siteFieldMap.mjs';

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();

  initStudyBasisPanel('insulationCoordination', {
    standard: 'IEC 60071-1 / IEC 60071-2:2023 / IEEE 1313.2',
    clause: 'Preliminary deterministic and simplified-statistical screening workflow',
    formulas: [
      'Ucw = Urp × Ks × Ka — coordination withstand voltage',
      'Ka = e^(m × H / 8150) — atmospheric correction (IEC 60071-2 §3.3)',
      'U = Ures + 2 × S × L / 300, at most 2 × Ures — lightning voltage at the equipment (IEC 60071-2, 2.3.4.5)',
      'Mp (%) = (selected BIL / U − 1) × 100 for lightning, (selected SIL / Ures − 1) × 100 for switching — protective margin',
      'R ≈ Φ((μs − U50) / √(σs² + σw²)) — statistical risk of failure (Gaussian convolution)',
    ],
    assumptions: [
      'Standard insulation levels from IEC 60071-1 Tables 2 (Range I, Um ≤ 245 kV) and 3 (Range II, Um > 245 kV)',
      'Safety factor Ks = 1.15 for internal insulation and 1.05 for external insulation',
      'Ka uses exponent m = 1.0 for impulses and for power frequency (clean insulators in air)',
      'Ka is applied to internal insulation too, which is on the safe side',
    ],
    limitations: [
      'Switching impulse PFWV not separately tabulated for Range II (governed by SIWV)',
      'Full statistical convolution integral requires site-measured overvoltage distributions',
      'The voltage at the equipment is a simplified estimate. The capacitance of a transformer can raise it further',
      'Transferred overvoltages from transformer coupling not modeled',
      'Detailed simulation and the complete IEC 60071-2:2023 application workflow are not implemented',
    ],
    benchmarkId: 'iec60071',
  });
  initStudyApprovalPanel('insulationCoordination');

  // Populate Um selector from IEC tables
  populateUmSelector();

  const byId = id => document.getElementById(id);
  const form = byId('inscoord-form');
  const resultsDiv = byId('results');
  const saved = getStudies().insulationCoordination;

  const site = mountSiteDataStrip({ before: byId('site-strip-place'), fields: siteFieldsFor('insulationcoordination.html') });
  if (saved) restoreForm(saved);
  site.restored();

  // Um follows the system voltage until somebody picks another one.
  let ownUm = Boolean(saved);
  let filling = false;

  // --- The voltage of a bus or equipment. Surge voltages and arrester data stand nowhere in the project. ---
  const values = readProjectValues();
  const places = placeOptions(values);
  const savedPlace = places.find(place => saved && place.label === byId('study-label').value)?.value;
  const link = linkFieldsToProject({ fields: projectFields(savedPlace), keep: saved ? 'all' : [] });
  mountProjectPicker({
    host: byId('inscoord-project'), id: 'inscoord-project-item', label: 'Bus or equipment to protect', options: places, value: savedPlace,
    hint: 'Fills the voltage. The surge and arrester voltages come from a surge study and the arrester data sheet.',
    onPick: (place, label) => {
      byId('study-label').value = label;
      filling = true;
      link.update(projectFields(place), { force: true });
      filling = false;
      ownUm = false;
      sketch.refresh();
    },
  });

  const showParts = () => {
    byId('li-fields').hidden = !byId('li-enabled').checked;
    byId('si-fields').hidden = !byId('si-enabled').checked;
    byId('statistical-panel').hidden = byId('approach-select').value !== 'statistical';
  };
  ['li-enabled', 'si-enabled', 'approach-select'].forEach(id => byId(id).addEventListener('change', showParts));
  showParts();
  byId('um-select').addEventListener('change', () => { ownUm ||= !filling; });
  byId('nominal-kv').addEventListener('input', () => {
    const level = readNumber('nominal-kv') > 0 ? getStandardLevels(readNumber('nominal-kv')) : null;
    if (ownUm || !level) return;
    filling = true;
    link.update({ 'um-select': defaultValue(level.um, 'kV', 'The lowest standard value at or above the system voltage.') }, { force: true });
    filling = false;
    sketch.refresh();
  });
  const sketch = createInputSketch({ host: byId('inscoord-sketch'), title, fields, draw });

  if (saved) {
    try {
      renderResults(runInsulationCoordinationStudy(readInputs()), { restored: true });
    } catch {
      // A saved study that can't be read waits for a new run.
    }
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    const inputs = readInputs();
    if (reportProblems(problemsOf(inputs))) return;
    let result;
    try {
      result = runInsulationCoordinationStudy(inputs);
    } catch (error) {
      showInputError(error, { title: 'Study not run', form });
      return;
    }
    renderResults(result);
    saveShownStudy('insulationCoordination', result, captureStudyRunContext('insulationCoordination', { inputs, options: inputs, dependencies: usedStudies(link.records()) }));
  });

  function projectFields(place) {
    const inProject = hasNamedProjectContext();
    const starting = (value, unit) => defaultValue(value, unit, 'The starting number of this page. Type your own.');
    const fromSheet = (value, detail) => (inProject ? { record: missingValue('kV', detail), whenMissing: 'blank' } : starting(value, 'kV'));
    const voltage = place ? values.location(place).voltageV : null;
    return {
      'nominal-kv': voltage ? { record: voltage, toField: volts => Number((volts / 1000).toFixed(3)), unit: 'kV', whenMissing: 'blank' } : starting(138, 'kV'),
      // The lowest standard Um at or above the system voltage.
      'um-select': voltage ? { record: voltage, toField: volts => getStandardLevels(volts / 1000)?.um ?? '', unit: 'kV', whenMissing: 'blank' } : starting(145, 'kV'),
      'li-urp': fromSheet(550, 'From a surge study, or the arrester residual voltage plus the rise along the leads.'),
      'li-ures': fromSheet(416, 'From the data sheet of the arrester.'),
    };
  }

  // -----------------------------------------------------------------------
  // Populate Um dropdown from IEC 60071-1 standard table
  // -----------------------------------------------------------------------
  function populateUmSelector() {
    const sel = document.getElementById('um-select');
    if (!sel) return;
    sel.appendChild(Object.assign(document.createElement('option'), { value: '', textContent: 'Choose Um' }));
    const all = [
      ...IEC60071_RANGE_I.map(e => ({ um: e.um, range: 'I' })),
      ...IEC60071_RANGE_II.map(e => ({ um: e.um, range: e.levelsNotHeld ? 'II, levels not held here' : 'II' })),
    ];
    all.forEach(({ um, range }) => {
      const opt = document.createElement('option');
      opt.value = um;
      opt.textContent = `${um} kV (Range ${range})`;
      if (um === 145) opt.selected = true;
      sel.appendChild(opt);
    });
  }

  // -----------------------------------------------------------------------
  // Form reading
  // -----------------------------------------------------------------------
  /** The form as numbers. A blank is not a number, and the study says which ones are missing. */
  function readInputs() {
    const number = id => readNumber(id) ?? NaN;
    const ticked = id => byId(id).checked;
    const approach = byId('approach-select').value;
    const mcov = readNumber('arrester-mcov');
    return {
      studyLabel: byId('study-label').value.trim(),
      nominalVoltageKv: number('nominal-kv'),
      umKv: number('um-select'),
      altitudeM: number('altitude-m'),
      groundingType: byId('grounding-type').value,
      approach,
      insulationType: byId('insulation-type').value,
      lightningImpulse: ticked('li-enabled') ? { representativeKvPeak: number('li-urp'), arresterResidualKvPeak: number('li-ures'), distanceM: number('li-distance'), steepnessKvPerUs: number('li-steepness') } : undefined,
      switchingImpulse: ticked('si-enabled') ? { representativeKvPeak: number('si-urp'), arresterResidualKvPeak: number('si-ures') } : undefined,
      surgeArresterMcovKv: mcov ?? undefined,
      statisticalLI: approach === 'statistical' && ticked('li-enabled') ? { meanKvPeak: number('stat-li-mean'), cov: number('stat-li-cov') } : undefined,
    };
  }

  /** What stops a run. A blank surge or arrester voltage doesn't: the answer then says what was not checked. */
  function problemsOf(inputs) {
    const problems = [];
    needNumber('nominal-kv', problems, 'Enter the system voltage in kV.', value => value > 0);
    needNumber('um-select', problems, 'Choose the highest voltage for equipment.');
    needNumber('altitude-m', problems, 'Enter the altitude in metres, 0 or more.', value => value >= 0);
    const positiveOrBlank = (id, text) => { if (byId(id).value.trim() && !(readNumber(id) > 0)) problems.push([id, text]); };
    positiveOrBlank('arrester-mcov', 'Enter an MCOV above 0 kV, or leave it blank.');
    if (inputs.lightningImpulse) ['li-urp', 'li-ures'].forEach(id => positiveOrBlank(id, 'Enter a voltage above 0 kV.'));
    if (inputs.lightningImpulse) {
      positiveOrBlank('li-distance', 'Enter a distance above 0 m. The leads of the arrester always count.');
      positiveOrBlank('li-steepness', 'Enter a steepness above 0 kV/µs.');
    }
    if (inputs.switchingImpulse) ['si-urp', 'si-ures'].forEach(id => positiveOrBlank(id, 'Enter a voltage above 0 kV.'));
    if (inputs.statisticalLI) {
      positiveOrBlank('stat-li-mean', 'Enter a mean overvoltage above 0 kV.');
      needNumber('stat-li-cov', problems, 'Enter a value between 0 and 1.', value => value > 0 && value < 1);
    }
    return problems;
  }

  // -----------------------------------------------------------------------
  // Form restoration
  // -----------------------------------------------------------------------
  function restoreForm(savedStudy) {
    const inputs = savedStudy?.inputs;
    if (!inputs || typeof inputs !== 'object') return;
    const set = (id, v) => { const el = document.getElementById(id); if (el && v != null) el.value = v; };
    set('study-label', inputs.studyLabel);
    set('nominal-kv', inputs.nominalVoltageKv);
    set('altitude-m', inputs.altitudeM);
    set('arrester-mcov', inputs.surgeArresterMcovKv);

    const umSel = document.getElementById('um-select');
    if (umSel && inputs.umKv) {
      const opt = Array.from(umSel.options).find(o => parseFloat(o.value) === inputs.umKv);
      if (opt) umSel.value = opt.value;
    }

    const gSel = document.getElementById('grounding-type');
    if (gSel && inputs.groundingType) gSel.value = inputs.groundingType;

    const aSel = document.getElementById('approach-select');
    if (aSel && inputs.approach) aSel.value = inputs.approach;

    // A study saved before the page asked has no kind: it stays on Internal, the higher factor.
    if (inputs.insulationType) document.getElementById('insulation-type').value = inputs.insulationType;

    // Studies saved before the impulse inputs were kept hold only the result, so
    // the arrester voltage comes back blank rather than as the form's example.
    const fill = (id, value) => { const el = document.getElementById(id); if (el) el.value = value ?? ''; };
    const restoreImpulse = (key, prefix, savedResult) => {
      const impulse = key in inputs
        ? inputs[key]
        : savedResult && { representativeKvPeak: savedResult.representativeKvPeak };
      document.getElementById(`${prefix}-enabled`).checked = Boolean(impulse);
      if (!impulse) return;
      fill(`${prefix}-urp`, impulse.representativeKvPeak);
      fill(`${prefix}-ures`, impulse.arresterResidualKvPeak);
    };
    restoreImpulse('lightningImpulse', 'li', savedStudy.liResult);
    fill('li-distance', inputs.lightningImpulse?.distanceM);
    fill('li-steepness', inputs.lightningImpulse?.steepnessKvPerUs);
    restoreImpulse('switchingImpulse', 'si', savedStudy.siResult);
    if (inputs.statisticalLI) {
      fill('stat-li-mean', inputs.statisticalLI.meanKvPeak);
      fill('stat-li-cov', inputs.statisticalLI.cov);
    }

  }

  // -----------------------------------------------------------------------
  // Results rendering
  // -----------------------------------------------------------------------
  /** @param {{ restored?: boolean }} [options] `restored` for the result that was saved earlier */
  function renderResults(result, { restored = false } = {}) {
    const { standardRow, atmosphericCorrection: air, safetyFactor, mcovCheck, tovResult: tov, liResult: li, siResult: si, warnings } = result;
    const kv = value => (Number.isFinite(value) ? `${tidyNumber(value, value % 1 ? 1 : 0)} kV` : '–');
    const percent = value => (value === null || value === undefined ? '–' : `${tidyNumber(value, 1)}%`);
    const noLevel = standardRow.levelsNotHeld ? 'Not held here' : 'No standard level';
    const list = levels => (levels?.length ? levels.map(level => ([li?.selectedBilKv, si?.selectedSilKv, tov?.selectedPfwvKv].includes(level) && levels.length > 1 ? `<strong>${level}</strong>` : level)).join(', ') : standardRow.levelsNotHeld ? noLevel : 'None listed');
    const verdict = pass => (pass === null || pass === undefined ? 'Not checked' : pass ? 'Pass' : 'Fail');
    const arresterRow = (name, stress, margin, chosen, result) => `<tr><th scope="row">${name}</th><td>${stress}</td><td>${margin ? `${margin.minMarginPct}% above` : '–'}</td><td>${chosen ? kv(chosen) : '–'}</td><td>${percent(margin?.marginPct)}</td><td>${result ?? verdict(margin?.pass)}</td></tr>`;
    const lightningMargin = () => {
      const [atEquipment, atArrester] = [marginAtEquipment(li), marginAtArrester(li)];
      const residual = result.inputs.lightningImpulse?.arresterResidualKvPeak;
      return [
        arresterRow('Lightning: level against the arrester', 'Residual voltage', atArrester, li.selectedBilKv, atArrester?.pass && !atEquipment ? 'Only at the arrester' : undefined),
        arresterRow('Lightning: level at the equipment', li.equipmentKvPeak ? `${kv(residual)} + ${kv(li.equipmentKvPeak - residual)} over ${tidyNumber(result.inputs.lightningImpulse.distanceM)} m` : 'Distance or steepness missing', atEquipment, li.selectedBilKv),
      ];
    };
    const impulse = (name, part, chosen, levels) => {
      if (!part) return [`<tr><th scope="row">${name}</th><td>–</td><td>–</td><td>–</td><td>–</td><td>Not checked</td></tr>`];
      const none = levels?.length ? 'None is high enough' : noLevel;
      return [
        `<tr><th scope="row">${name}: level against the surge</th><td>${kv(part.surgeKvPeak ?? part.representativeKvPeak)} × ${part.ks} × ${part.ka}</td><td>${kv(part.ucwKvPeak)}</td><td>${chosen ? kv(chosen) : none}</td><td>${percent(sparePct(chosen, part.ucwKvPeak))}</td><td>${verdict(chosen ? true : levels?.length ? false : null)}</td></tr>`,
        ...(part === li ? lightningMargin() : [arresterRow(`${name}: level against the arrester`, 'Residual voltage', part.protectiveMargin, chosen)]),
      ];
    };
    const rows = [
      ...impulse('Lightning', li, li?.selectedBilKv, li?.availableBilKv),
      ...impulse('Switching', si, si?.selectedSilKv, si?.availableSiwv),
      tov ? `<tr><th scope="row">Power frequency withstand</th><td>${kv(tov.tovKvRms)} rms (${tov.tovFactor}×)</td><td>${kv(tov.ucwTovKvRms)} rms</td><td>${tov.selectedPfwvKv ? `${kv(tov.selectedPfwvKv)} rms` : 'None is high enough'}</td><td>${percent(sparePct(tov.selectedPfwvKv, tov.ucwTovKvRms))}</td><td>${verdict(tov.availablePfwvKv?.length ? tov.selectedPfwvKv !== null : null)}</td></tr>` : '',
      mcovCheck ? `<tr><th scope="row">Arrester voltage rating (MCOV)</th><td>${escapeHtml(byId('grounding-type').selectedOptions?.[0]?.textContent.replace(/ \(.*/, '') || '')}</td><td>${kv(mcovCheck.requiredMcovKv)} rms</td><td>${kv(mcovCheck.providedMcovKv)} rms</td><td>${percent(sparePct(mcovCheck.providedMcovKv, mcovCheck.requiredMcovKv))}</td><td>${verdict(mcovCheck.pass)}</td></tr>`
        : '<tr><th scope="row">Arrester voltage rating (MCOV)</th><td>–</td><td>–</td><td>–</td><td>–</td><td>Not checked</td></tr>',
    ];
    const risk = li?.risk;
    const checks = insulationChecks(result);

    resultsDiv.innerHTML = `
      <div id="inscoord-answer"></div>
      <section class="results-panel" aria-labelledby="results-heading" data-no-auto-summary>
        <h2 id="results-heading">The numbers</h2>
        <div class="table-scroll-x">
          <table class="data-table" aria-label="Insulation checks">
            <caption class="sr-only">${checks.done} of ${checks.total} checks were made</caption>
            <thead><tr><th scope="col">Check</th><th scope="col">Stress</th><th scope="col">Needed</th><th scope="col">Rating</th><th scope="col">Margin</th><th scope="col">Result</th></tr></thead>
            <tbody>${rows.join('')}</tbody>
          </table>
        </div>
        <p class="field-hint">Impulse voltages are peak values. Safety factor ${safetyFactor}${result.inputs?.insulationType ? ` (${result.inputs.insulationType === 'external' ? 'external' : 'internal'} insulation)` : ', from before the kind of insulation was asked'}. Altitude correction at ${tidyNumber(air.altitudeM, 0)} m: ${air.kaLI} for impulses, ${air.kaPF} for power frequency.</p>
        <h3>Standard levels at Um ${standardRow.um} kV</h3>
        <div class="table-scroll-x">
          <table class="data-table" aria-label="Standard insulation levels">
            <thead><tr><th scope="col">Lightning, BIL (kV peak)</th><th scope="col">Switching, SIL (kV peak)</th><th scope="col">Power frequency (kV rms)</th></tr></thead>
            <tbody><tr><td>${list(standardRow.liwv)}</td><td>${list(standardRow.siwv)}</td><td>${list(standardRow.pfwv)}</td></tr></tbody>
          </table>
        </div>
        <p class="field-hint">IEC 60071-1, ${standardRow.rangeII ? 'Range II' : 'Range I'}. ${standardRow.levelsNotHeld ? 'This study does not hold the levels for this voltage. Take them from Table 3 of the standard.' : `The level in bold is the one that was chosen.${li?.selectedBilKv && si?.selectedSilKv ? ' The two are chosen one by one, so check that they are a standard pair in Table 3.' : ''}`}</p>
        ${risk ? `<h3>Risk of a flashover per lightning surge</h3>
        <p><strong>${risk.riskOfFailure > 0 ? risk.riskOfFailure.toExponential(2) : 'Below 1e-8'}</strong>. The usual targets are 1e-4 or less for transmission and 1e-3 or less for distribution (IEC 60071-2 Annex A).</p>
        <p class="field-hint">Insulation that flashes over in half of all cases at ${kv(risk.u50)}, z = ${risk.z}.</p>` : ''}
        ${warnings.length ? `<ul class="drc-findings">${warnings.map(warning => `<li class="drc-finding drc-warn"><span class="drc-msg">${escapeHtml(warning)}</span></li>`).join('')}</ul>` : ''}
      </section>`;
    showStudyAnswer(byId('inscoord-answer'), 'insulationCoordination', result, {
      restored, onAction: action => goToField({ mcov: 'arrester-mcov', residual: 'li-ures', distance: byId('li-distance').value.trim() ? 'li-steepness' : 'li-distance', switching: 'si-enabled' }[action]),
    });
  }
});
