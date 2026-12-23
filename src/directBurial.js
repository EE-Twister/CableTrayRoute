/**
 * Direct Burial Circuit Sizing — page orchestration.
 *
 * Reads the form, runs analysis/directBurial.mjs, and renders the KPI strip,
 * recommendation notes, and the size × spacing results table.
 */
import '../site.js';

import {
  runDirectBurial,
  CONDUCTOR_SIZES,
  DEFAULT_SPACINGS_MM,
} from '../analysis/directBurial.mjs';
import { escapeHtml } from './htmlSafety.mjs';
import { recalculateOnInput } from './components/resultFreshness.js';
import { buildAnswer } from '../analysis/answerModel.mjs';
import { describeDirectBurial, inches as inchesFromMm } from '../analysis/answers/directBurialAnswer.mjs';
import { missingValue } from '../analysis/valueRecord.mjs';
import { hasNamedProjectContext } from '../dataStore.mjs';
import { renderAnswer } from './components/answerStrip.mjs';
import { clearFieldMessages, showInputError } from './components/fieldMessage.js';
import { createInputSketch } from './components/inputSketch.mjs';
import { offerCableChanges, proposalOutcomeText } from './components/scheduleProposalDialog.js';
import { mountSiteDataStrip } from './components/siteDataStrip.js';
import { linkFieldsToProject } from './components/valueSourceTag.js';
import { siteFieldsFor } from './siteFieldMap.mjs';
import { fillCablePicker, readCableRecords } from './sizing/cableRecords.mjs';
import { cheapestHtml, optionGridHtml, rememberTrench, trenchSketch } from './sizing/trenchView.mjs';
import { measureHtml, onUnitsChange } from './units/unitLayer.mjs';

const MM_PER_IN = 25.4;
const EXAMPLE = missingValue('', 'An example. Type the value of your job.');

document.addEventListener('DOMContentLoaded', () => {
  if (typeof globalThis.initSettings === 'function') globalThis.initSettings();
  if (typeof globalThis.initDarkMode === 'function') globalThis.initDarkMode();
  if (typeof globalThis.initCompactMode === 'function') globalThis.initCompactMode();
  if (typeof globalThis.initNavToggle === 'function') globalThis.initNavToggle();

  renderCandidateControls();

  const form = document.getElementById('db-form');
  let lastResult = null;

  const site = mountSiteDataStrip({ before: document.getElementById('site-strip-place'), fields: siteFieldsFor('directburial.html') });
  const picker = document.getElementById('db-cable');
  fillCablePicker(document.getElementById('db-cable-row'), picker);
  const fieldsFor = scope => {
    const { material, insulation, currentA } = readCableRecords(scope);
    return {
      'db-current': scope ? currentA : EXAMPLE, 'db-circuits': EXAMPLE, 'db-cover': EXAMPLE, 'db-material': material,
      // This page has no LSZH.
      'db-insulation': insulation.toField ? { ...insulation, toField: value => (name => (['XLPE', 'EPR', 'PVC'].includes(name) ? name : null))(insulation.toField(value)) } : insulation,
    };
  };
  const link = linkFieldsToProject({ fields: fieldsFor('') });
  const sketch = createInputSketch({ host: document.getElementById('db-sketch'), ...trenchSketch });
  picker.addEventListener('change', () => { link.update(fieldsFor(picker.value), { force: true }); sketch.refresh(); });
  onUnitsChange(() => { sketch.refresh(); if (lastResult) renderAll(lastResult); });

  /** The size goes back to the cable that was picked. One set per phase is what is sized here. */
  async function sendSize() {
    const { tag } = readCableRecords(picker.value);
    const { size } = lastResult.best;
    const outcome = await offerCableChanges({
      title: `Send this size to ${tag}`,
      description: 'Only what you tick is written to the Cable Schedule.',
      results: [{
        cable: tag, note: `Sized for ${lastResult.inputs.requiredCurrentA} A, buried.`,
        values: { conductor_size: /^\d+ AWG$/.test(size) ? `#${size}` : size, conductor_material: lastResult.inputs.cable.material === 'Al' ? 'Aluminum' : 'Copper' },
      }],
      tick: 'all',
    });
    if (outcome) document.getElementById('db-sent').textContent = proposalOutcomeText(outcome);
  }

  function calculate() {
    clearFieldMessages(form);
    try {
      lastResult = runDirectBurial(readForm());
      renderAll(lastResult);
    } catch (err) {
      lastResult = null;
      showError(err, form);
    }
    sketch.refresh();
  }

  function renderAll(result) {
    rememberTrench(result);
    const { tag } = result.best && hasNamedProjectContext() ? readCableRecords(picker.value) : { tag: '' };
    const host = document.getElementById('db-result');
    host.innerHTML = `<div id="db-answer" data-units-text="in $/ft"></div>
      ${tag ? `<p><button type="button" class="btn" id="db-send">Send this size to ${escapeHtml(tag)}</button> <span id="db-sent" role="status"></span></p>` : ''}
      <ul class="db-notes" id="db-notes" data-units-text="in">${result.notes.map(note => `<li>${escapeHtml(note)}</li>`).join('')}</ul>
      ${optionGridHtml(result)}
      ${cheapestHtml(result)}`;
    renderAnswer(document.getElementById('db-answer'), buildAnswer(describeDirectBurial(result)));
    document.getElementById('db-send')?.addEventListener('click', sendSize);
    document.getElementById('db-all').hidden = false;
    renderTable(result);
  }
  form.addEventListener('submit', event => {
    event.preventDefault();
    calculate();
  });
  recalculateOnInput({ inputs: '#db-form', regions: ['db-result'], companions: ['db-all'], recalculate: calculate });

  document.getElementById('db-export-btn').addEventListener('click', () => {
    // With a wrong input this marks the field instead of doing nothing.
    if (!lastResult) calculate();
    if (lastResult) downloadCsv(lastResult);
  });

  document.getElementById('db-reset-btn').addEventListener('click', () => {
    form.reset();
    renderCandidateControls();
    lastResult = null;
    rememberTrench(null);
    document.getElementById('db-result').innerHTML = '<p data-no-result>Press Calculate to see which size and distance to use.</p>';
    document.getElementById('db-all').hidden = true;
    link.update(fieldsFor(''), { force: true });
    site.refresh();
    sketch.refresh();
  });
});

function renderCandidateControls() {
  const sizes = document.getElementById('db-sizes');
  const spacings = document.getElementById('db-spacings');
  sizes.querySelectorAll('label').forEach(el => el.remove());
  spacings.querySelectorAll('label').forEach(el => el.remove());

  sizes.insertAdjacentHTML('beforeend', CONDUCTOR_SIZES.map(size => (
    `<label><input type="checkbox" name="db-size" value="${escapeHtml(size.label)}" checked> ${escapeHtml(size.label)}</label>`
  )).join(''));
  spacings.insertAdjacentHTML('beforeend', DEFAULT_SPACINGS_MM.map(mm => {
    return `<label><input type="checkbox" name="db-spacing" value="${mm}" checked> ${mm ? measureHtml(inchesFromMm(mm), 'in') : 'touching'}</label>`;
  }).join(''));
}

function readForm() {
  const value = id => document.getElementById(id).value;
  // The study has its own starting values for these. A field that was cleared must not fall back on them unseen.
  const entered = (id, name) => {
    if (value(id).trim() === '') throw Object.assign(new Error(`${name} must be a number`), { field: id });
    return value(id);
  };
  if (value('db-circuits').trim() !== '' && !(Number(value('db-circuits')) >= 1)) throw new Error('Circuits needed must be 1 or more, or blank to find the most that fit');
  const checked = name => [...document.querySelectorAll(`input[name="${name}"]:checked`)].map(el => el.value);

  return {
    requiredCurrentA: value('db-current'),
    continuousFactor: entered('db-continuous', 'Continuous-load multiplier'),
    designMarginPct: entered('db-margin', 'Model margin'),
    requiredCircuits: value('db-circuits'),
    cover: { coverMm: Number(value('db-cover')) * MM_PER_IN },
    cable: {
      material: value('db-material'),
      insulation: value('db-insulation'),
      arrangement: value('db-arrangement'),
    },
    soil: {
      resistivityKmW: entered('db-rho', 'Soil thermal resistivity'),
      tempC: entered('db-soil-temp', 'Soil temperature'),
    },
    frequencyHz: value('db-frequency'),
    sizes: checked('db-size'),
    spacingsMm: checked('db-spacing').map(Number),
    costs: {
      trenchCostPerCubicYard: value('db-trench-cost'),
      aluminumPriceFactor: value('db-al-factor'),
    },
  };
}

function showError(error, form) {
  rememberTrench(null);
  // The words stay in the region, so that a corrected input is worked out at once again.
  document.getElementById('db-result').innerHTML = '<p>No result until the marked input is right.</p>';
  document.getElementById('db-all').hidden = true;
  showInputError(error, { title: 'Nothing was calculated', form, field: error.field || null });
}

function renderTable({ inputs, rows, best }) {
  const summary = inputs.requiredCircuits == null
    ? 'Costs are shown at the maximum circuit count each option can carry.'
    : `Costs are shown for ${inputs.requiredCircuits} circuits; a row that can't carry them has no cost.`;
  document.getElementById('db-summary').textContent = summary;

  const body = document.getElementById('db-results-body');
  body.innerHTML = rows.map(row => {
    const cost = row.cost;
    const maxCell = row.maxCircuits >= 1 ? String(row.maxCircuits) : '0';
    return `<tr class="${row === best ? 'db-best' : row.feasible ? '' : 'db-no'}">
      <td>${escapeHtml(row.size)}</td>
      <td>${inchesFromMm(row.clearanceMm)}</td>
      <td>${row.singleCircuitAmpacityA}</td>
      <td>${maxCell}${row.maxCircuits >= inputs.maxCircuits ? '+' : ''}</td>
      <td>${row.feasible ? row.ampacityAtEvaluatedA : 'no'}</td>
      <td>${cost ? cost.trenchWidthIn : '—'}</td>
      <td>${cost ? cost.cableCostPerFt.toFixed(2) : '—'}</td>
      <td>${cost ? cost.trenchCostPerFt.toFixed(2) : '—'}</td>
      <td>${cost ? cost.totalCostPerFt.toFixed(2) : '—'}</td>
      <td>${cost ? cost.costPerCircuitFt.toFixed(2) : '—'}</td>
    </tr>`;
  }).join('');
}

function downloadCsv({ inputs, rows }) {
  const headers = ['Size', 'Spacing in', '1-circuit A', 'Max circuits', 'Evaluated circuits', 'A at evaluated count', 'Trench width in', 'Cable $/ft', 'Trench $/ft', 'Total $/ft', '$/circuit-ft'];
  const data = rows.map(r => [
    r.size,
    inchesFromMm(r.clearanceMm),
    r.singleCircuitAmpacityA,
    r.maxCircuits,
    r.evaluatedCircuits ?? '',
    r.ampacityAtEvaluatedA ?? '',
    r.cost?.trenchWidthIn ?? '',
    r.cost?.cableCostPerFt ?? '',
    r.cost?.trenchCostPerFt ?? '',
    r.cost?.totalCostPerFt ?? '',
    r.cost?.costPerCircuitFt ?? '',
  ]);
  const lines = [
    [`Required current A`, inputs.requiredCurrentA, `Cover mm`, Number(inputs.cover.coverMm.toFixed(1)), `Soil rho K.m/W`, inputs.soil.resistivityKmW],
    headers,
    ...data,
  ].map(r => r.map(cell => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
  const blob = new Blob([lines], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: 'direct-burial-circuits.csv' });
  a.click();
  URL.revokeObjectURL(url);
}

