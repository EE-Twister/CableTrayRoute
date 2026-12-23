import {
  getScenarioSnapshot,
  listScenarios,
} from '../dataStore.mjs';
import {
  compareProjectScenarios,
} from '../analysis/scenarioComparison.mjs';
import { downloadCSV } from '../reports/reporting.mjs';
import { mountPersistentNavigation } from './components/navigation.js';
import '../site.js';
import { describeStudyAnswer } from '../analysis/answers/all.mjs';
import { fieldChanges, fieldName } from '../analysis/scenarioReport.mjs';
import { comparablePairs, mountCopyForm, renderComparison } from './scenarioPanels.js';

const STUDY_PAGE_LINKS = {
  arcFlash: 'arcFlash.html',
  batterySizing: 'battery.html',
  bessHazard: 'bessHazard.html',
  busDuctSizing: 'busdust.html',
  cableThermalEnvironment: 'cablethermalenv.html',
  capacitorBank: 'capacitorbank.html',
  cathodicProtection: 'cathodicprotection.html',
  contingency: 'contingency.html',
  dcShortCircuit: 'dcshortcircuit.html',
  derInterconnect: 'derinterconnect.html',
  differentialProtection: 'differentialprotection.html',
  dissimilarMetals: 'dissimilarmetals.html',
  frequencyScan: 'frequencyscan.html',
  generatorSizing: 'generatorsizing.html',
  groundGrid: 'groundgrid.html',
  harmonics: 'harmonics.html',
  harmonicScan: 'harmonics.html',
  hazAreaClassification: 'hazareaclassification.html',
  heatTraceSizing: 'heattracesizing.html',
  iec60287: 'iec60287.html',
  iec60909: 'iec60909.html',
  ibr: 'ibr.html',
  insulationCoordination: 'insulationcoordination.html',
  lighting: 'lighting.html',
  lightningProtection: 'lightningprotection.html',
  loadFlow: 'loadFlow.html',
  motorStart: 'motorStart.html',
  optimalPowerFlow: 'optimalpowerflow.html',
  probabilisticLoadFlow: 'probabilisticloadflow.html',
  quasiDynamic: 'quasidynamic.html',
  reliability: 'reliability.html',
  sagTension: 'sagtension.html',
  shortCircuit: 'shortCircuit.html',
  substationLayout: 'substationlayout.html',
  transientStability: 'transientstability.html',
  voltageDropStudy: 'voltagedropstudy.html',
  voltageFlicker: 'voltageflicker.html',
  voltageStability: 'voltagestability.html',
  windLoad: 'windload.html',
  seismicBracing: 'seismicBracing.html',
  supportSpan: 'supportspan.html',
  structuralCombinations: 'structuralcombinations.html',
};

let lastComparison = null;
let lastSnapshots = null;

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatValue(value) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return '—';
    if (Math.abs(value) >= 1000) return value.toLocaleString(undefined, { maximumFractionDigits: 1 });
    return Number(value.toFixed(4)).toString();
  }
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return String(value ?? '—');
}

function populateSelects() {
  const selectA = document.getElementById('sc-select-a');
  const selectB = document.getElementById('sc-select-b');
  if (!selectA || !selectB) return;
  const scenarios = listScenarios();
  for (const select of [selectA, selectB]) {
    select.innerHTML = scenarios
      .map(name => `<option value="${esc(name)}">${esc(name)}</option>`)
      .join('');
  }
  if (scenarios.length >= 2) {
    selectA.value = scenarios[0];
    selectB.value = scenarios[1];
  }
}

function renderSummaryBadges(result) {
  const container = document.getElementById('sc-summary-badges');
  if (!container) return;
  const totals = result.totals;
  if (!totals.totalChanges) {
    container.innerHTML = '<span class="sc-badge sc-badge--unchanged">No differences</span>';
    return;
  }
  container.innerHTML = [
    `<span class="sc-badge sc-badge--added">${totals.added} records added</span>`,
    `<span class="sc-badge sc-badge--removed">${totals.removed} records removed</span>`,
    `<span class="sc-badge sc-badge--changed">${totals.changed} records changed</span>`,
    `<span class="sc-badge sc-badge--changed">${totals.changedStudies} study results changed</span>`,
  ].join('');
}

function renderDomainSummary(result) {
  const container = document.getElementById('sc-domain-summary-content');
  if (!container) return;
  const rows = result.domains.map(domain => `
    <tr${domain.counts.totalChanges ? ' class="cmp-changed"' : ''}>
      <td>${esc(domain.label)}</td>
      <td class="num">${domain.counts.before}</td>
      <td class="num">${domain.counts.after}</td>
      <td class="num">${domain.counts.added}</td>
      <td class="num">${domain.counts.removed}</td>
      <td class="num">${domain.counts.changed}</td>
    </tr>`).join('');

  container.innerHTML = `
    <div class="sc-diff-scroll">
      <table class="sc-diff-table" aria-label="Project domain comparison">
        <thead><tr>
          <th scope="col">Project Domain</th>
          <th scope="col" class="num">${esc(result.beforeScenario)}</th>
          <th scope="col" class="num">${esc(result.afterScenario)}</th>
          <th scope="col" class="num">Added</th>
          <th scope="col" class="num">Removed</th>
          <th scope="col" class="num">Changed</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
}

/** The tag that a person knows the record by, before the id the app gave it. */
const changeLabel = change => {
  const record = change.after || change.before || {};
  return record.tag || record.cable_tag || record.tray_id || record.conduit_id || record.panel_name || record.label || change.label;
};

const changeListHtml = items => `<ul class="sc-field-list">${items.map(item => `<li>${esc(item.text)}</li>`).join('')}</ul>`;

function renderDomainChanges(result) {
  const container = document.getElementById('sc-domain-diff-content');
  if (!container) return;
  const LABELS = { added: 'Added', removed: 'Removed', changed: 'Changed', recalculated: 'Recalculated' };
  const own = result.domains.flatMap(domain => domain.changes.filter(change => change.status !== 'recalculated').map(change => ({ domain, change })));
  const rows = own.map(({ domain, change }) => `
      <tr class="cmp-${change.status}">
        <td>${LABELS[change.status]}</td>
        <td>${esc(domain.label)}</td>
        <td>${esc(changeLabel(change))}</td>
        <td>${change.fields.length ? changeListHtml(fieldChanges(change, domain.key, change.fields)) : '–'}</td>
      </tr>`);
  const worked = result.domains.flatMap(domain => domain.changes.filter(change => change.recalculated?.length).map(change => ({ domain, change })));
  const recalculated = document.getElementById('sc-recalculated');
  if (recalculated) {
    recalculated.hidden = !worked.length;
    recalculated.innerHTML = worked.length ? `<summary>Only recalculated (${worked.length})</summary>
      <p class="text-muted">A study or the routing wrote these values. They follow from a run, so they don’t count as changes to the design.</p>
      <div class="sc-diff-scroll"><table class="sc-diff-table" aria-label="Recalculated values">
        <thead><tr><th scope="col">Domain</th><th scope="col">Record</th><th scope="col">Before and after</th></tr></thead>
        <tbody>${worked.slice(0, 200).map(({ domain, change }) => `<tr><td>${esc(domain.label)}</td><td>${esc(changeLabel(change))}</td><td>${changeListHtml(fieldChanges(change, domain.key, change.recalculated))}</td></tr>`).join('')}</tbody>
      </table></div>${worked.length > 200 ? `<p class="text-muted">And ${worked.length - 200} more.</p>` : ''}` : '';
  }

  container.innerHTML = rows.length
    ? `<div class="sc-diff-scroll">
        <table class="sc-diff-table" aria-label="Changed project records">
          <thead><tr>
            <th scope="col">Status</th>
            <th scope="col">Domain</th>
            <th scope="col">Record</th>
            <th scope="col">Before and after</th>
          </tr></thead>
          <tbody>${rows.join('')}</tbody>
        </table>
      </div>`
    : '<p class="sc-empty-note">No schedule, model, or arrangement records differ.</p>';
}

function studyState(study, side) {
  const summary = study[side];
  const approval = study[`${side}Approval`];
  if (!summary.present) return 'Not run';
  const approvalText = approval?.status
    || approval?.decision
    || (approval?.approved === true ? 'approved' : 'not approved');
  const sentence = approvalText.charAt(0).toUpperCase() + approvalText.slice(1).replaceAll('_', ' ');
  return `${summary.resultStatusReason || `${summary.resultStatus}.`} ${sentence}.`;
}

/** What the study says in its own words. A result with no words of its own shows its first few numbers. */
function resultText(study, side) {
  if (!study[side].present) return '–';
  const saved = lastSnapshots?.[side === 'before' ? 'first' : 'second']?.studies?.[study.key];
  const answer = describeStudyAnswer(study.key, saved);
  if (answer) return answer.headline;
  return (study[side].metrics || []).slice(0, 4).map(metric => `${fieldName(metric.key.split('.').slice(-1)[0])}: ${formatValue(metric.value)}`).join(', ') || '–';
}

function renderStudies(result) {
  const container = document.getElementById('sc-study-diff-content');
  if (!container) return;
  const rows = result.studies.map(study => {
    const href = STUDY_PAGE_LINKS[study.key];
    const name = href
      ? `<a href="${href}">${esc(study.label)}</a>`
      : esc(study.label);
    return `
      <tr class="${study.status === 'unchanged' ? '' : `cmp-${study.status}`}">
        <td>${name}</td>
        <td>${esc(study.status)}</td>
        <td>${esc(studyState(study, 'before'))}</td>
        <td>${esc(resultText(study, 'before'))}</td>
        <td>${esc(studyState(study, 'after'))}</td>
        <td>${esc(resultText(study, 'after'))}</td>
      </tr>`;
  }).join('');

  container.innerHTML = rows
    ? `<div class="sc-diff-scroll">
        <table class="sc-diff-table" aria-label="Electrical study result comparison">
          <thead><tr>
            <th scope="col">Study</th>
            <th scope="col">Difference</th>
            <th scope="col">${esc(result.beforeScenario)} State</th>
            <th scope="col">${esc(result.beforeScenario)} Result</th>
            <th scope="col">${esc(result.afterScenario)} State</th>
            <th scope="col">${esc(result.afterScenario)} Result</th>
          </tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>`
    : '<p class="sc-empty-note">Neither scenario contains saved study results.</p>';
}

function renderImpact(result) {
  const container = document.getElementById('sc-impact-content');
  if (!container) return;
  const rows = result.impact.map(impact => {
    const href = STUDY_PAGE_LINKS[impact.key];
    const name = href
      ? `<a href="${href}">${esc(impact.label)}</a>`
      : esc(impact.label);
    const action = impact.action === 'rerun' ? 'Rerun recommended' : 'Consider running';
    return `
      <tr class="sc-impact--${esc(impact.priority)}">
        <td>${name}</td>
        <td><span class="sc-impact-priority">${esc(impact.priority.toUpperCase())}</span></td>
        <td>${esc(action)}</td>
        <td>${esc(impact.targetState)}</td>
        <td>${esc(impact.domains.join(', '))}</td>
      </tr>`;
  }).join('');
  container.innerHTML = rows
    ? `<div class="sc-diff-scroll">
        <table class="sc-diff-table" aria-label="Study-impact rerun checklist">
          <thead><tr>
            <th scope="col">Study</th>
            <th scope="col">Priority</th>
            <th scope="col">Suggested action</th>
            <th scope="col">Comparison-scenario state</th>
            <th scope="col">Changed model domains</th>
          </tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>`
    : '<p class="sc-empty-note">No model changes mapped to study rerun recommendations.</p>';
}

function runComparison() {
  const scenarioA = document.getElementById('sc-select-a')?.value;
  const scenarioB = document.getElementById('sc-select-b')?.value;
  const status = document.getElementById('sc-status');
  if (!scenarioA || !scenarioB) return;
  if (scenarioA === scenarioB) {
    if (status) status.textContent = 'Choose two different scenarios.';
    return;
  }
  const [first, second] = [getScenarioSnapshot(scenarioA), getScenarioSnapshot(scenarioB)];
  lastComparison = compareProjectScenarios(first, second);
  lastSnapshots = { first, second };
  renderComparison(lastComparison, comparablePairs(lastComparison, first, second));
  renderSummaryBadges(lastComparison);
  renderDomainSummary(lastComparison);
  renderDomainChanges(lastComparison);
  renderStudies(lastComparison);
  renderImpact(lastComparison);
  const results = document.getElementById('sc-results');
  if (results) results.hidden = false;
  const exportBtn = document.getElementById('sc-export-btn');
  if (exportBtn) exportBtn.disabled = false;
  if (status) {
    status.textContent = `Compared “${scenarioA}” with “${scenarioB}”.`;
  }
}

function exportComparison() {
  if (!lastComparison) return;
  const headers = [
    'Type', 'Domain / Study', 'Status', 'Record', 'Details', 'Scenario A', 'Scenario B',
    'Validity A', 'Freshness A', 'Eligibility A', 'Source Fingerprint A', 'Calculation Version A',
    'Assumptions A', 'Warnings A', 'Model Limits A', 'Limitations A', 'Expected Units A', 'Input Sources A', 'Source A', 'Input Source A', 'Evidence Class A', 'Independent Derivation A', 'Provenance A',
    'Validity B', 'Freshness B', 'Eligibility B', 'Source Fingerprint B', 'Calculation Version B',
    'Assumptions B', 'Warnings B', 'Model Limits B', 'Limitations B', 'Expected Units B', 'Input Sources B', 'Source B', 'Input Source B', 'Evidence Class B', 'Independent Derivation B', 'Provenance B',
  ];
  const serialise = value => value == null ? '' : (typeof value === 'string' ? value : JSON.stringify(value));
  const rows = [];
  lastComparison.domains.forEach(domain => {
    domain.changes.forEach(change => {
      rows.push({
        Type: 'project-record',
        'Domain / Study': domain.label,
        Status: change.status,
        Record: change.label,
        Details: [...change.fields, ...(change.recalculated || [])].length ? fieldChanges(change, domain.key, [...change.fields, ...(change.recalculated || [])]).map(item => item.text).join('; ') : '',
        'Scenario A': lastComparison.beforeScenario,
        'Scenario B': lastComparison.afterScenario,
      });
    });
  });
  lastComparison.studies.forEach(study => {
      rows.push({
        Type: 'study-result',
        'Domain / Study': study.label,
        Status: study.status,
        Record: '',
        Details: `${studyState(study, 'before')} -> ${studyState(study, 'after')}`,
        'Scenario A': lastComparison.beforeScenario,
        'Scenario B': lastComparison.afterScenario,
        'Validity A': study.before.validity,
        'Freshness A': study.before.freshness,
        'Eligibility A': study.before.eligibility,
        'Source Fingerprint A': study.before.sourceFingerprint,
        'Calculation Version A': study.before.calculationVersion,
        'Assumptions A': serialise(study.before.assumptions),
        'Warnings A': serialise(study.before.warnings),
        'Model Limits A': serialise(study.before.modelLimits),
        'Limitations A': serialise(study.before.limitations),
        'Expected Units A': serialise(study.before.units),
        'Input Sources A': serialise(study.before.inputSources),
        'Source A': serialise(study.before.source),
        'Input Source A': serialise(study.before.inputSource),
        'Evidence Class A': study.before.evidenceClass,
        'Independent Derivation A': serialise(study.before.independentDerivation),
        'Provenance A': serialise(study.before.provenance),
        'Validity B': study.after.validity,
        'Freshness B': study.after.freshness,
        'Eligibility B': study.after.eligibility,
        'Source Fingerprint B': study.after.sourceFingerprint,
        'Calculation Version B': study.after.calculationVersion,
        'Assumptions B': serialise(study.after.assumptions),
        'Warnings B': serialise(study.after.warnings),
        'Model Limits B': serialise(study.after.modelLimits),
        'Limitations B': serialise(study.after.limitations),
        'Expected Units B': serialise(study.after.units),
        'Input Sources B': serialise(study.after.inputSources),
        'Source B': serialise(study.after.source),
        'Input Source B': serialise(study.after.inputSource),
        'Evidence Class B': study.after.evidenceClass,
        'Independent Derivation B': serialise(study.after.independentDerivation),
        'Provenance B': serialise(study.after.provenance),
      });
    });
  lastComparison.impact.forEach(impact => {
    rows.push({
      Type: 'study-impact',
      'Domain / Study': impact.label,
      Status: impact.action,
      Record: impact.priority,
      Details: `${impact.targetState}; changed domains: ${impact.domains.join('; ')}`,
      'Scenario A': lastComparison.beforeScenario,
      'Scenario B': lastComparison.afterScenario,
    });
  });
  downloadCSV(
    headers,
    rows,
    `scenario-comparison-${lastComparison.beforeScenario}-vs-${lastComparison.afterScenario}.csv`,
  );
}

window.addEventListener('DOMContentLoaded', () => {
  mountPersistentNavigation();
  populateSelects();
  mountCopyForm({
    onMade(from, name) {
      populateSelects();
      document.getElementById('sc-select-a').value = from;
      document.getElementById('sc-select-b').value = name;
      runComparison();
      const status = document.getElementById('sc-status');
      if (status) status.textContent = `“${name}” is a copy of “${from}”. Choose it on the One-Line to work on it.`;
    }
  });
  document.getElementById('sc-compare-btn')?.addEventListener('click', runComparison);
  document.getElementById('sc-export-btn')?.addEventListener('click', exportComparison);
  if (listScenarios().length >= 2) runComparison();
});
