/**
 * Cable Thermal Environment — Page orchestration (Gap #75)
 *
 * Reads form inputs, runs the unified-thermal-environment analysis, and
 * renders KPI strip, installation comparison table, per-installation
 * derating waterfalls, and the optional load-profile timeline.
 */
import '../site.js';

import { runThermalEnvironment } from '../analysis/cableThermalEnvironment.mjs';
import { getStudies, captureStudyRunContext } from '../dataStore.mjs';
import { saveShownStudy } from './saveShownStudy.mjs';
import { initStudyBasisPanel } from './components/studyBasis.js';
import { initStudyApprovalPanel } from './components/studyApproval.js';
import { escapeHtml } from './htmlSafety.mjs';
import { clearFieldMessages, fieldName, showInputError } from './components/fieldMessage.js';
import { loadCheck } from '../analysis/answers/thermalEnvAnswer.mjs';
import { mountChart } from './components/chartKit.mjs';
import { createInputSketch } from './components/inputSketch.mjs';
import { statusBadgeHtml } from './components/resultViz.mjs';
import { mountSiteDataStrip } from './components/siteDataStrip.js';
import { linkFieldsToProject } from './components/valueSourceTag.js';
import { siteFieldsFor } from './siteFieldMap.mjs';
import { fillCablePicker, readCableRecords } from './sizing/cableRecords.mjs';
import { showStudyAnswer } from './sizing/studyAnswerView.mjs';
import { dayChart, ratingChart, thermalEnvSketch } from './sizing/thermalEnvView.mjs';

const STUDY_KEY = 'cableThermalEnvironment';

const PROFILE_PRESETS = {
  flat:        Array.from({ length: 24 }, () => 1.0),
  'daily-peak':[0.5,0.5,0.5,0.5,0.5,0.5,0.6,0.7,0.9,1.0,1.0,1.0,1.0,1.0,1.0,0.9,0.8,0.8,0.7,0.6,0.6,0.5,0.5,0.5],
  industrial:  [0.4,0.4,0.4,0.4,0.5,0.6,0.8,1.0,1.0,1.0,1.0,0.9,0.7,0.9,1.0,1.0,1.0,0.9,0.7,0.6,0.5,0.5,0.4,0.4],
};

document.addEventListener('DOMContentLoaded', () => {
  if (typeof globalThis.initSettings === 'function')   globalThis.initSettings();
  if (typeof globalThis.initDarkMode === 'function')   globalThis.initDarkMode();
  if (typeof globalThis.initCompactMode === 'function') globalThis.initCompactMode();
  if (typeof globalThis.initNavToggle === 'function')  globalThis.initNavToggle();

  initStudyBasisPanel(STUDY_KEY, {
    standard: 'IEC 60287-1-1:2023 + NEC 310 (composite)',
    clause: '§3 Current rating; NEC 310.15(B)(1)(a) ambient; NEC 392.80(A) tray fill',
    formulas: [
      'I = sqrt{ [Δθ − W_d(0.5·T1 + n(T2+T3+T4))] / [R_ac(T1 + n(1+λ1)·T2 + n(1+λ1+λ2)(T3+T4))] }',
      'I_derated = I_base × f_ambient × f_grouping × f_installation',
    ],
    assumptions: [
      'Steady-state thermal equilibrium (single operating point).',
      'Buried groups: mutual heating from cable positions (IEC 60287-2-1 image method); cables share a conduit when they fit.',
      'Tray groups: screening factor table by cable count.',
      'Identical cables in any group; symmetric duct-bank geometry.',
      'Single-layer tray; touching trefoil for >3-core groups.',
    ],
    limitations: [
      'No transient overload analysis beyond first-order RC screening.',
      'Soil thermal resistivity static (no moisture or drying).',
      'No mutual heating between adjacent duct banks.',
      'Sheath bonding fixed at single-point (λ1=0).',
      'Full IEC 60853 cyclic ratings out of scope.',
    ],
    benchmarkId: 'cable-thermal-env-unified',
  }, 'study-basis-container');

  initStudyApprovalPanel(STUDY_KEY, 'study-approval-container');

  const runBtn        = document.getElementById('ctenv-run-btn');
  const exportBtn     = document.getElementById('ctenv-export-csv-btn');
  const resetBtn      = document.getElementById('ctenv-reset-btn');
  const presetSelect  = document.getElementById('ct-profile-preset');

  let lastStudy = null;
  const site = mountSiteDataStrip({ before: document.getElementById('site-strip-place'), fields: siteFieldsFor('cablethermalenv.html') });
  const picker = document.getElementById('ct-cable');
  fillCablePicker(document.getElementById('ct-cable-row'), picker);
  const sketch = createInputSketch({ host: document.getElementById('ctenv-sketch'), ...thermalEnvSketch });
  const showUsedFields = () => document.querySelectorAll('[data-ct-used]').forEach(row => {
    row.hidden = !row.dataset.ctUsed.split(' ').some(name => document.getElementById(`ct-inst-${name}`).checked);
  });
  document.getElementById('ctenv-form').addEventListener('change', showUsedFields);

  // Hydrate from saved study if present
  const existing = (getStudies() || {})[STUDY_KEY];
  if (existing && existing.inputs) {
    hydrateForm(existing.inputs);
    lastStudy = existing;
    renderAll(existing, { saved: true });
    site.restored();
  }
  picker.value = existing?.inputs?.cableScope || '';
  const fieldsFor = scope => {
    const { sizeMm2, material, insulation, conductors, currentA, count } = readCableRecords(scope);
    return {
      'ct-size': sizeMm2, 'ct-material': material, 'ct-insulation': insulation, 'ct-ncables': count, 'ct-design-current': currentA,
      'ct-cores': { record: conductors, toField: value => (Number(value) === 1 ? '1' : '3') },
    };
  };
  const link = linkFieldsToProject({ fields: fieldsFor(picker.value), keep: existing?.inputs ? 'all' : [] });
  picker.addEventListener('change', () => { link.update(fieldsFor(picker.value), { force: true }); sketch.refresh(); });
  showUsedFields();
  sketch.refresh();

  runBtn.addEventListener('click', () => {
    clearFieldMessages(document.getElementById('ctenv-form'));
    try {
      const rawInputs = readForm();
      const runContext = captureStudyRunContext(STUDY_KEY, {
        inputs: rawInputs,
        options: rawInputs,
        assumptions: ['Steady-state thermal equilibrium at the selected operating point.'],
      });
      const study = runThermalEnvironment(rawInputs);
      if (picker.value) study.inputs.cableScope = picker.value;
      lastStudy = study;
      renderAll(study);
      saveShownStudy(STUDY_KEY, study, runContext);
    } catch (err) {
      showInputError(err, { title: 'Study not run', form: document.getElementById('ctenv-form'), field: err.field || null });
    }
  });

  exportBtn.addEventListener('click', () => {
    if (!lastStudy) return;
    downloadCsv(lastStudy);
  });

  resetBtn.addEventListener('click', () => {
    document.getElementById('ctenv-form').reset();
    lastStudy = null;
    exportBtn.disabled = true;
    clearResult();
    link.update(fieldsFor(''), { force: true });
    site.refresh();
    showUsedFields();
    sketch.refresh();
  });

  presetSelect.addEventListener('change', () => {
    const preset = PROFILE_PRESETS[presetSelect.value];
    if (preset) {
      document.getElementById('ct-profile-hourly').value = preset.join(',');
      document.getElementById('ct-profile-basis').value = 'per-unit';
    }
  });
});

// ---------------------------------------------------------------------------
// Form ↔ inputs
// ---------------------------------------------------------------------------

/** {key: value} when the field holds a number, {} when it is blank (use the default). */
function optionalNumber(id, key) {
  const raw = document.getElementById(id)?.value;
  if (raw == null || String(raw).trim() === '') return {};
  const value = Number(raw);
  return Number.isFinite(value) ? { [key]: value } : {};
}

/**
 * A number that one of the ticked installations uses. A blank box is asked for: read as 0 it would rate a bank as
 * one circuit, or leave the installation out. A field that isn't in use keeps what it holds.
 */
function needed(id, { atLeast = -Infinity, above = -Infinity, atMost = Infinity } = {}) {
  const field = document.getElementById(id);
  const value = field.value.trim() === '' ? NaN : Number(field.value);
  if (field.closest('[hidden]')) return Number.isFinite(value) ? value : undefined;
  const name = fieldName(field).replace(/\s*\([^)]*\)$/, '');
  const problem = !Number.isFinite(value) ? 'a number' : value <= above ? `more than ${above}` : value < atLeast ? `${atLeast} or more` : value > atMost ? `${atMost} or less` : '';
  if (problem) throw Object.assign(new Error(`${name} must be ${problem}`), { field: id });
  return value;
}

/** A current that can be left blank. 0 stands for blank, a negative one is a slip. */
function currentOrBlank(id) {
  const field = document.getElementById(id);
  return field.value.trim() === '' ? null : needed(id, { atLeast: 0 }) || null;
}

function readForm() {
  const hourlyRaw = (document.getElementById('ct-profile-hourly').value || '').trim();
  const hourly = hourlyRaw
    ? hourlyRaw.split(/[,\s]+/).filter(Boolean).map(Number)
    : null;
  if (hourly?.some(value => !(value >= 0))) {
    throw Object.assign(new Error('Enter one number for each hour, 0 or more, with commas between them'), { field: 'ct-profile-hourly' });
  }

  return {
    cable: {
      sizeMm2:      needed('ct-size', { above: 0 }),
      material:     document.getElementById('ct-material').value,
      insulation:   document.getElementById('ct-insulation').value,
      nCores:       Number(document.getElementById('ct-cores').value),
      voltageClass: document.getElementById('ct-voltageclass').value,
    },
    ambient: {
      tempC:       needed('ct-ambient-air'),
      soilTempC:   needed('ct-ambient-soil'),
      frequencyHz: Number(document.getElementById('ct-frequency').value),
    },
    grouping: {
      // More than 50 would keep the browser busy for minutes.
      nCables:     needed('ct-ncables', { atLeast: 1, atMost: 50 }),
      arrangement: document.getElementById('ct-arrangement').value,
    },
    installations: {
      tray:            { included: document.getElementById('ct-inst-tray').checked },
      conduit:         {
        included:       document.getElementById('ct-inst-conduit').checked,
        conduitOD_mm:   needed('ct-conduit-od', { above: 0 }),
        burialDepthMm:  needed('ct-burial-depth', { above: 0 }),
      },
      'duct-bank':     {
        included:       document.getElementById('ct-inst-duct').checked,
        ductCount:      needed('ct-duct-count', { atLeast: 1 }),
        spacingMm:      needed('ct-duct-spacing', { atLeast: 0 }),
        ...optionalNumber('ct-duct-rows', 'rows'),
        ...optionalNumber('ct-duct-cols', 'cols'),
        conduitOD_mm:   needed('ct-conduit-od', { above: 0 }),
        burialDepthMm:  needed('ct-burial-depth', { above: 0 }),
      },
      'direct-burial': {
        included:        document.getElementById('ct-inst-burial').checked,
        burialDepthMm:   needed('ct-burial-depth', { above: 0 }),
        soilResistivity: needed('ct-soil-rho', { above: 0 }),
        ...optionalNumber('ct-burial-spacing', 'spacingMm'),
      },
    },
    loadProfile: hourly && hourly.length > 0 ? {
      hourly,
      basis:    document.getElementById('ct-profile-basis').value,
      peakAmps: currentOrBlank('ct-profile-peak'),
    } : null,
    designCurrentA: currentOrBlank('ct-design-current'),
    plannedInstallation: document.getElementById('ct-planned').value,
  };
}

function hydrateForm(norm) {
  const set = (id, v) => { const el = document.getElementById(id); if (el != null && v != null) el.value = v; };
  const check = (id, v) => { const el = document.getElementById(id); if (el != null) el.checked = !!v; };
  set('ct-size',          norm.cable?.sizeMm2);
  set('ct-material',      norm.cable?.material);
  set('ct-insulation',    norm.cable?.insulation);
  set('ct-cores',         norm.cable?.nCores);
  set('ct-voltageclass',  norm.cable?.voltageClass);
  set('ct-ambient-air',   norm.ambient?.tempC);
  set('ct-ambient-soil',  norm.ambient?.soilTempC);
  set('ct-frequency',     norm.ambient?.frequencyHz);
  set('ct-ncables',       norm.grouping?.nCables);
  set('ct-arrangement',   norm.grouping?.arrangement);
  set('ct-design-current', norm.designCurrentA);
  set('ct-planned', norm.plannedInstallation);
  check('ct-inst-tray',    norm.installations?.tray?.included);
  check('ct-inst-conduit', norm.installations?.conduit?.included);
  check('ct-inst-duct',    norm.installations?.['duct-bank']?.included);
  check('ct-inst-burial',  norm.installations?.['direct-burial']?.included);
  set('ct-soil-rho',       norm.installations?.['direct-burial']?.soilResistivity);
  set('ct-burial-depth',   norm.installations?.['direct-burial']?.burialDepthMm);
  set('ct-conduit-od',     norm.installations?.conduit?.conduitOD_mm);
  set('ct-duct-count',     norm.installations?.['duct-bank']?.ductCount);
  set('ct-duct-spacing',   norm.installations?.['duct-bank']?.spacingMm);
  set('ct-duct-rows',      norm.installations?.['duct-bank']?.rows);
  set('ct-duct-cols',      norm.installations?.['duct-bank']?.cols);
  set('ct-burial-spacing', norm.installations?.['direct-burial']?.spacingMm);
  if (norm.loadProfile?.hourly) {
    set('ct-profile-hourly', norm.loadProfile.hourly.join(','));
    set('ct-profile-basis',  norm.loadProfile.basis);
    set('ct-profile-peak',   norm.loadProfile.peakAmps ?? '');
  }
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

function clearResult() {
  document.getElementById('ctenv-body').innerHTML = '';
  document.getElementById('ctenv-empty-msg').hidden = false;
}

function renderAll(study, options = {}) {
  const cases = Array.isArray(study.cases) ? study.cases : [];
  if (!cases.length) { clearResult(); return; }
  document.getElementById('ctenv-empty-msg').hidden = true;
  document.getElementById('ctenv-body').innerHTML = `
    <div id="ctenv-answer"></div>
    <div id="ctenv-chart"></div>
    ${comparisonHtml(study)}
    <div id="ctenv-day"></div>
    <details class="sizing-details">
      <summary>What takes the current down in each installation</summary>
      ${cases.map(stepsHtml).join('')}
    </details>`;
  showStudyAnswer(document.getElementById('ctenv-answer'), STUDY_KEY, study, options);
  const day = dayChart(study);
  [['ctenv-chart', ratingChart(study)], ['ctenv-day', day]].forEach(([id, model]) => { if (model) mountChart(document.getElementById(id), model); });
  if (day) document.getElementById('ctenv-day').insertAdjacentHTML('beforeend', dayLineHtml(study));
}

/** Studies saved before cables in a conduit shared its soil path rate it too high. */
const hasOldConduitGroup = item => item.installation === 'conduit' && item.iec60287Raw?.groupingMethod === 'table' && item.iec60287Raw?.nCables > 1;

function comparisonHtml(study) {
  const { cases, load, planned } = loadCheck(study);
  const rows = cases.map((item, index) => {
    const source = study.cases[index];
    const status = item.rating === null ? statusBadgeHtml('na', 'Not rated') : item.carries === null ? '—' : statusBadgeHtml(item.carries ? 'pass' : 'fail', item.carries ? 'Carries it' : 'Too small');
    const note = [item.reason && `Not rated: ${item.reason}`, hasOldConduitGroup(source) && 'Saved with an older grouping factor that rates this too high. Run the study again.'].filter(Boolean).join(' ');
    return `<tr${item.key === planned ? ' class="ctenv-row--planned"' : ''}>
      <th scope="row">${escapeHtml(item.label)}${item.key === planned ? ' (planned)' : ''}</th>
      <td>${status}</td>
      <td class="num"><strong>${item.rating === null ? '—' : formatNumber(source.deratedAmpacity_A)}</strong></td>
      <td class="num">${item.usedPct === null ? '—' : item.usedPct.toFixed(0)}</td>
      <td class="num">${load === null || item.rating === null ? '—' : (item.rating - load).toFixed(0)}</td>
      <td class="num">${item.tempAtLoadC === null ? '—' : item.tempAtLoadC.toFixed(0)}</td>
      <td>${escapeHtml(note || item.limit || 'Nothing takes it down')}</td>
      <td class="num">${item.rating === null ? '—' : formatNumber(source.baseAmpacity_A)}</td>
    </tr>`;
  }).join('');
  return `<table id="ctenv-compare" class="results-table" aria-label="Installations against the load">
    <thead><tr>
      <th scope="col">Installation</th><th scope="col">Load</th><th scope="col" class="num">Can carry (A)</th><th scope="col" class="num">Used (%)</th>
      <th scope="col" class="num">To spare (A)</th><th scope="col" class="num">Conductor at the load (°C)</th><th scope="col">Takes the most off</th><th scope="col" class="num">Rating before that (A)</th>
    </tr></thead>
    <tbody>${rows}</tbody>
  </table>`;
}

/** The steps that change the rating of one installation. A factor of 1 changes nothing and is only counted. */
function stepsHtml(item) {
  const steps = Array.isArray(item.waterfall?.steps) ? item.waterfall.steps : [];
  if (!steps.length) return '';
  const shown = steps.filter((step, index) => index === 0 || Math.abs((safeNumber(step.factor) ?? 1) - 1) > 0.0005);
  const same = steps.length - shown.length;
  return `<h3>${escapeHtml(item.label)}</h3>
    <ul class="ctenv-steps">${shown.map((step, index) => `<li><strong>${formatNumber(step.value)} A</strong> ${escapeHtml(step.label)}${index ? `, × ${formatNumber(step.factor, 3)}` : ''}${step.source ? ` <span class="field-hint">${escapeHtml(step.source)}</span>` : ''}</li>`).join('')}</ul>
    ${same ? `<p class="field-hint">${same} other ${same === 1 ? 'step changes' : 'steps change'} nothing.</p>` : ''}`;
}

function dayLineHtml(study) {
  const { maxTempC, hottestHour, thetaMax, headroomC, installation } = study.loadProfile;
  const place = (study.cases.find(item => item.installation === (installation || study.comparison?.bestCase)) || {}).label || '';
  return `<p id="ctenv-timeline-summary">${escapeHtml(place)}: at most ${formatNumber(maxTempC)} °C, at hour ${formatNumber(hottestHour)}. The insulation allows ${formatNumber(thetaMax)} °C, so ${formatNumber(headroomC)} °C is left.</p>`;
}

// ---------------------------------------------------------------------------
// CSV export
// ---------------------------------------------------------------------------

function downloadCsv(study) {
  const headers = ['Installation', 'Base A', 'Derated A', 'Limiting Factor', 'θ_conductor °C', 'Design current A', 'Used %', 'Carries the load', 'Conductor at the load °C'];
  const { cases: checked, load } = loadCheck(study);
  const rows = study.cases.map((c, index) => [
    c.label,
    c.baseAmpacity_A ?? '',
    c.deratedAmpacity_A ?? '',
    c.waterfall.limitingFactor || '',
    c.maxConductorTempC ?? '',
    load ?? '',
    checked[index].usedPct?.toFixed(1) ?? '',
    checked[index].carries === null ? '' : checked[index].carries ? 'Yes' : 'No',
    checked[index].tempAtLoadC?.toFixed(1) ?? '',
  ]);

  // Add waterfall detail
  rows.push([]);
  rows.push(['Installation', 'Step', 'Factor', 'Cumulative A', 'Source']);
  for (const c of study.cases) {
    for (const step of (c.waterfall.steps || [])) {
      rows.push([c.label, step.label, step.factor, step.value, step.source || '']);
    }
  }

  const lines = [headers, ...rows]
    .map(r => r.map(cell => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(','))
    .join('\n');
  const blob = new Blob([lines], { type: 'text/csv' });
  const url  = URL.createObjectURL(blob);
  const a    = Object.assign(document.createElement('a'), { href: url, download: 'cable-thermal-environment.csv' });
  a.click();
  URL.revokeObjectURL(url);
}

function safeNumber(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function formatNumber(value, digits = null) {
  const n = safeNumber(value);
  if (n == null) return '—';
  return digits == null ? String(n) : n.toFixed(digits);
}
