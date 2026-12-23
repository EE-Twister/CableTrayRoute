import {
  getCables,
  getDeliverableArtifacts,
  getDesignBasis,
  getDrcAcceptedFindings,
  getDuctbanks,
  getEquipment,
  getFieldExecutionRecords,
  getItem,
  getLoads,
  getOneLine,
  getProjectInputFingerprint,
  getProjectMeta,
  getStudies,
  getStudyAssessments,
  getTrays,
  getEveryConduit,
  setProjectMeta,
  upsertDeliverableArtifact
} from '../../dataStore.mjs';
import { getLatestRouteResults } from '../savedRoutes.js';
import { buildCatalogTraceabilityReport, buildCatalogWarnings } from '../../analysis/manufacturerCatalog.mjs';
import { buildArtifactRegisterRows, normalizeDeliverableArtifact } from '../../analysis/deliverableArtifacts.mjs';
import { buildComplianceStatements, complianceRows } from '../../analysis/complianceStatements.mjs';
import { complianceSectionHtml } from '../components/complianceStatementView.mjs';
import { ANSWERED_CASE_COLUMNS, buildAnsweredCaseRows, limitBarRows, symbolsOf } from '../../analysis/answeredCases.mjs';
import { limitBarsHtml } from '../../analysis/studyCaseReport.mjs';
import { cableTable, conduitTable, equipmentTable, trayTable } from '../../analysis/submittalTables.mjs';
import { submittalReadiness } from '../../analysis/submittalReadiness.mjs';
import { buildAnswer } from '../../analysis/answerModel.mjs';
import { renderAnswer } from '../components/answerStrip.mjs';
import { barChartHtml, statusBadgeHtml } from '../components/resultViz.mjs';
import { openModal, showAlertModal } from '../components/modal.js';
import { normalizeRouteResultState } from '../../analysis/routeResults.mjs';
import { getStudiesForReport } from '../studyCaseStore.mjs';
import { summarizeFieldExecution } from '../../analysis/fieldExecution.mjs';
import { cablesAssignedToTray, evaluateTrayFillWithCompartments, summarizeTrayFillResult } from '../../analysis/trayFill.mjs';
import { trayFacts } from '../../analysis/scheduleFacts.mjs';

document.addEventListener('DOMContentLoaded', () => {
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn', 'help-modal', 'close-help-btn');
  initNavToggle();

  // Set today's date as default submittal date
  const dateInput = document.getElementById('sub-date');
  if (dateInput && !dateInput.value) {
    dateInput.value = new Date().toISOString().slice(0, 10);
  }
  hydrateProjectInfo();

  document.getElementById('preview-btn').addEventListener('click', () => {
    generatePreview();
    document.getElementById('submittal-readiness')?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  });
  renderReadiness();
  // Paper and workbook carry the status too, so an issue with open items is asked about there as well.
  document.getElementById('print-btn').addEventListener('click', async () => {
    if (!(await confirmIssue(renderReadiness()))) return;
    generatePreview();
    setTimeout(() => window.print(), 300);
  });
  document.getElementById('export-xlsx-btn').addEventListener('click', async () => {
    if (await confirmIssue(renderReadiness())) exportXlsx();
  });
  document.getElementById('save-package-record-btn')?.addEventListener('click', savePackageRecord);
  ['sub-project-name', 'sub-project-number', 'sub-client', 'sub-engineer', 'sub-revision']
    .forEach(id => document.getElementById(id)?.addEventListener('change', persistProjectInfo));
});

function hydrateProjectInfo() {
  const meta = getProjectMeta();
  const assignments = {
    'sub-project-name': meta.projectName || meta.name,
    'sub-project-number': meta.projectNumber || meta.number,
    'sub-client': meta.client || meta.owner,
    'sub-engineer': meta.engineer || meta.engineerOfRecord,
    'sub-revision': meta.revision,
  };
  for (const [id, value] of Object.entries(assignments)) {
    const input = document.getElementById(id);
    if (input && value !== undefined && value !== null && value !== '') input.value = String(value);
  }
}

function persistProjectInfo() {
  // Earlier versions kept a second name and number here, which the Project Report didn't read.
  const { projectName: _name, projectNumber: _number, ...current } = getProjectMeta();
  const info = getProjectInfo();
  setProjectMeta({
    ...current,
    name: info.projectName === '(Untitled Project)' ? '' : info.projectName,
    number: info.projectNumber === '—' ? '' : info.projectNumber,
    client: info.client === '—' ? '' : info.client,
    engineer: info.engineer === '—' ? '' : info.engineer,
    revision: info.revision,
  });
}

function getProjectInfo() {
  return {
    projectName: document.getElementById('sub-project-name').value.trim() || '(Untitled Project)',
    projectNumber: document.getElementById('sub-project-number').value.trim() || '—',
    client: document.getElementById('sub-client').value.trim() || '—',
    engineer: document.getElementById('sub-engineer').value.trim() || '—',
    date: document.getElementById('sub-date').value || new Date().toISOString().slice(0, 10),
    necEdition: document.getElementById('sub-nec-edition').value,
    revision: document.getElementById('sub-revision').value.trim() || '0',
    statusLabel: { issued: 'Issued', superseded: 'Superseded', void: 'Void' }[document.getElementById('sub-package-status')?.value] || 'Draft',
  };
}

function sectionEnabled(id) {
  return document.getElementById(id).checked;
}

function esc(s) {
  return String(s ?? '—')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function formatBimRef(value) {
  if (!value || typeof value !== 'object') return '';
  return [value.familyName, value.typeName, value.classification, value.url]
    .filter(Boolean)
    .join(' / ');
}

function buildCatalogTraceability(records, date) {
  return buildCatalogTraceabilityReport(records, [], { today: date });
}

function generatePreview() {
  const info = getProjectInfo();
  const cables = getCables();
  const trays = getTrays();
  const conduits = getEveryConduit();
  const equipment = getEquipment();
  const ductbanks = getDuctbanks();

  let html = '';

  // Cover page
  html += buildCoverPage(info);

  // Open catalog notes are for the author: they are counted on the page and listed in the workbook, not printed.
  html += buildCatalogTraceabilitySection(buildCatalogTraceability([...equipment, ...cables, ...trays, ...conduits], info.date));

  // Equipment Schedule
  if (sectionEnabled('sec-equipment')) {
    html += buildScheduleSection(equipmentTable(equipment), 'No equipment found. Add equipment in the <a href="equipmentlist.html">Equipment List</a>.');
  }

  // Cable Schedule
  if (sectionEnabled('sec-cables')) {
    html += buildScheduleSection(cableTable(cables, routedLengths()), 'No cables found. Add cables in the <a href="cableschedule.html">Cable Schedule</a>.');
  }

  // Raceway Schedule
  if (sectionEnabled('sec-raceways')) {
    html += buildRacewaySection(trays, conduits, ductbanks);
  }

  // Tray Fill Summary
  if (sectionEnabled('sec-tray-fill')) {
    html += buildTrayFillSection(trays, cables);
  }

  if (sectionEnabled('sec-study-cases')) {
    html += buildStudyCasesSection(answeredCases());
  }

  if (sectionEnabled('sec-artifact-register')) {
    html += buildDeliverableRegisterSection(getDeliverableArtifacts());
  }

  if (sectionEnabled('sec-field-execution')) {
    html += buildFieldExecutionSection(getFieldExecutionRecords());
  }

  // Code Compliance Statement
  if (sectionEnabled('sec-compliance')) {
    html += complianceSectionHtml(currentCompliance(info), info.necEdition);
  }

  // Signature Block
  if (sectionEnabled('sec-signature')) {
    html += buildSignatureSection(info);
  }

  renderReadiness();
  document.getElementById('submittal-preview').innerHTML = html;
}

const answeredCases = () => buildAnsweredCaseRows(getStudiesForReport(), { components: symbolsOf(getOneLine()), loads: getLoads() });

/** Routed length of a cable in feet, from the last routing run, or null. */
function routedLengths() {
  const lengths = new Map(normalizeRouteResultState(getLatestRouteResults() || {}, { cables: getCables() }).batchResults
    .map(row => [String(row.cable || row.cable_tag || row.tag || '').trim().toLowerCase(), Number(row.total_length ?? row.totalLength ?? row.length)]));
  return cable => { const length = lengths.get(String(cable.tag || cable.name || cable.id || '').trim().toLowerCase()); return length > 0 ? Math.round(length * 10) / 10 : null; };
}

/** What stands between this package and its issue. */
function currentReadiness() {
  const trays = getTrays();
  const cables = getCables();
  const conduits = getEveryConduit();
  const equipment = getEquipment();
  const fills = trayFills(trays, cables).filter(({ assigned }) => assigned.length);
  return submittalReadiness({
    tables: [
      ...(sectionEnabled('sec-equipment') ? [{ table: equipmentTable(equipment), href: 'equipmentlist.html' }] : []),
      ...(sectionEnabled('sec-cables') ? [{ table: cableTable(cables, routedLengths()), href: 'cableschedule.html' }] : []),
      ...(sectionEnabled('sec-raceways') ? [{ table: trayTable(trays), href: 'racewayschedule.html' }, { table: conduitTable(conduits), href: 'racewayschedule.html' }] : []),
    ],
    trayFill: sectionEnabled('sec-tray-fill') ? { total: fills.length, over: fills.filter(({ result }) => result.status === 'fail').map(({ tray }) => trayFacts(tray).id), notChecked: fills.filter(({ result }) => result.evaluable !== true).length } : null,
    caseRows: sectionEnabled('sec-study-cases') ? answeredCases() : null,
    compliance: sectionEnabled('sec-compliance') ? currentCompliance(getProjectInfo()) : null,
    catalogWarnings: buildCatalogWarnings([...equipment, ...cables, ...trays, ...conduits]).length,
  });
}

const CONTENT_STATUS = { pass: 'Ready', warn: 'Check', fail: 'Fails', na: 'Empty' };

/** The answer and the list of contents, above the document and never printed. */
function renderReadiness() {
  const host = document.getElementById('submittal-readiness');
  if (!host) return null;
  const readiness = currentReadiness();
  renderAnswer(host, buildAnswer(readiness.answer));
  host.insertAdjacentHTML('beforeend', `<table class="result-table submittal-contents" aria-label="What is in this package">
    <thead><tr><th scope="col">Section</th><th scope="col">Rows</th><th scope="col">State</th><th scope="col">Blank or not checked</th><th scope="col">Fails</th></tr></thead>
    <tbody>${readiness.lines.map(line => `<tr><th scope="row"><a href="${line.href}">${esc(line.section)}</a></th><td>${line.rows}</td><td>${statusBadgeHtml(line.status, CONTENT_STATUS[line.status])}</td><td>${esc(line.blanks)}</td><td>${esc(line.problems)}</td></tr>`).join('')}</tbody>
  </table>`);
  return readiness;
}

/** "Issued" with something open is asked about once, with the list. */
async function confirmIssue(readiness) {
  if (document.getElementById('sub-package-status')?.value !== 'issued' || !readiness?.open.length) return true;
  return await openModal({
    title: 'Issue this package with open items?',
    description: 'The package goes out with these still open. They stay listed on this page.',
    primaryText: 'Issue it anyway',
    secondaryText: 'Go back',
    render: body => {
      const items = document.createElement('ul');
      readiness.open.forEach(text => { const item = document.createElement('li'); item.textContent = text; items.append(item); });
      body.append(items);
    },
    onSubmit: () => true,
  }) === true;
}

async function savePackageRecord() {
  if (!(await confirmIssue(renderReadiness()))) return;
  generatePreview();
  persistProjectInfo();
  const info = getProjectInfo();
  const idInput = document.getElementById('sub-package-id');
  const generatedId = `SUB-${info.projectNumber}-${info.revision}`
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const id = idInput?.value.trim() || generatedId || `SUB-${Date.now()}`;
  if (idInput) idInput.value = id;
  const includedSections = [...document.querySelectorAll('fieldset input[type="checkbox"][id^="sec-"]:checked')]
    .map(input => input.id.replace(/^sec-/, ''));
  const existingArtifacts = getDeliverableArtifacts();
  const artifact = normalizeDeliverableArtifact({
    id,
    type: 'submittal',
    title: `${info.projectName} Submittal`,
    revision: info.revision,
    status: document.getElementById('sub-package-status')?.value || 'draft',
    transmittalNumber: document.getElementById('sub-transmittal')?.value || '',
    generatedBy: document.getElementById('sub-generated-by')?.value || info.engineer,
    generatedAt: new Date().toISOString(),
    sourceFingerprint: getProjectInputFingerprint(),
    sourcePage: 'submittal.html',
    includedSections,
    sourceArtifacts: existingArtifacts.filter(item => item.type !== 'submittal').map(item => item.id),
    notes: document.getElementById('sub-package-notes')?.value || '',
    summary: {
      equipment: getEquipment().length,
      cables: getCables().length,
      raceways: getTrays().length + getEveryConduit().length + getDuctbanks().length,
      fieldRecords: getFieldExecutionRecords().length,
    },
  });
  upsertDeliverableArtifact(artifact);
  const status = document.getElementById('sub-package-save-status');
  if (status) status.textContent = `Saved ${artifact.id} revision ${artifact.revision} as ${artifact.status}.`;
}

// Every case of every study with a saved result, the active case first.
function buildStudyCasesSection(rows) {
  return `<section class="submittal-section" aria-label="Study results by case">
    <h2>Study Results by Case</h2>
    ${rows.length ? `<p class="field-hint">Results that are not current are withheld.</p>
    ${limitBarsHtml(limitBarRows(rows))}
    <table class="result-table submittal-table">
      <thead><tr>${ANSWERED_CASE_COLUMNS.map(({ label }) => `<th>${esc(label)}</th>`).join('')}</tr></thead>
      <tbody>${rows.map(row => `<tr>${ANSWERED_CASE_COLUMNS.map(({ key }) => `<td>${esc(row[key])}</td>`).join('')}</tr>`).join('')}</tbody>
    </table>` : '<p class="field-hint">No study in this project has a saved result.</p>'}
  </section>`;
}

function buildDeliverableRegisterSection(artifacts) {
  const rows = buildArtifactRegisterRows(artifacts);
  if (!rows.length) {
    return `<section class="submittal-section" aria-label="Deliverable register">
      <h2>Deliverable Register</h2>
      <p class="field-hint">No saved deliverable artifacts exist yet.</p>
    </section>`;
  }
  return `<section class="submittal-section" aria-label="Deliverable register">
    <h2>Deliverable Register</h2>
    <table class="result-table submittal-table">
      <thead><tr><th>ID</th><th>Type</th><th>Title</th><th>Rev</th><th>Status</th><th>Transmittal</th><th>Generated</th><th>By</th></tr></thead>
      <tbody>${rows.map(row => `<tr>
        <td>${esc(row.id)}</td><td>${esc(row.type)}</td><td>${esc(row.title)}</td>
        <td>${esc(row.revision)}</td><td>${esc(row.status)}</td><td>${esc(row.transmittal)}</td>
        <td>${esc(row.generatedAt)}</td><td>${esc(row.generatedBy)}</td>
      </tr>`).join('')}</tbody>
    </table>
  </section>`;
}

function buildFieldExecutionSection(records) {
  const summary = summarizeFieldExecution(records);
  const rows = Array.isArray(records) ? records : [];
  return `<section class="submittal-section" aria-label="Field execution register">
    <h2>Field Execution Register</h2>
    <p>${summary.total} tracked record(s); ${summary.complete} accepted; ${summary.blocked} blocked; ${summary.punchOpen} open punch item(s).</p>
    ${rows.length ? `<table class="result-table submittal-table">
      <thead><tr><th>Type</th><th>Record</th><th>Status</th><th>Quantity</th><th>Crew</th><th>Updated</th><th>Punch</th><th>Notes</th></tr></thead>
      <tbody>${rows.map(row => `<tr>
        <td>${esc(row.recordType)}</td><td>${esc(row.sourceId)}</td><td>${esc(row.status)}</td>
        <td>${esc(row.quantityComplete)}</td><td>${esc(row.crew)}</td><td>${esc(row.updatedAt)}</td>
        <td>${row.punchOpen ? esc(row.punchDescription || 'Open') : '—'}</td><td>${esc(row.notes)}</td>
      </tr>`).join('')}</tbody>
    </table>` : '<p class="field-hint">No field execution records exist yet.</p>'}
  </section>`;
}

function buildCoverPage(info) {
  return `
    <section class="submittal-cover" aria-label="Cover page">
      <div class="submittal-logo-row">
        <img src="icons/route.svg" alt="CableTrayRoute" class="submittal-logo" width="48" height="48">
        <span class="submittal-brand">CableTrayRoute</span>
      </div>
      <h2 class="submittal-title">Engineering Submittal Package</h2>
      <table class="submittal-cover-table" aria-label="Project information">
        <tbody>
          <tr><th scope="row">Project Name</th><td>${esc(info.projectName)}</td></tr>
          <tr><th scope="row">Project Number</th><td>${esc(info.projectNumber)}</td></tr>
          <tr><th scope="row">Client / Owner</th><td>${esc(info.client)}</td></tr>
          <tr><th scope="row">Engineer of Record</th><td>${esc(info.engineer)}</td></tr>
          <tr><th scope="row">Submittal Date</th><td>${esc(info.date)}</td></tr>
          <tr><th scope="row">NEC Edition</th><td>NEC ${esc(info.necEdition)}</td></tr>
          <tr><th scope="row">Revision</th><td>${esc(info.revision)}</td></tr>
          <tr><th scope="row">Status</th><td>${esc(info.statusLabel)}</td></tr>
        </tbody>
      </table>
    </section>`;
}

function buildCatalogTraceabilitySection(report) {
  const summary = report.summary || {};
  const rows = (report.rows || []).filter(row => row.matchedCatalogId || row.approvalStatus === 'approved' || row.confidence?.status !== 'incomplete');
  if (!rows.length) return '';
  const rowHtml = rows.slice(0, 20).map(row => `
    <tr>
      <td>${esc(row.id)}</td>
      <td>${esc(row.manufacturer)}</td>
      <td>${esc(row.catalogNumber)}</td>
      <td>${esc(row.approvalStatus)}</td>
      <td>${esc(row.confidence?.status)} (${esc(row.confidence?.score)})</td>
      <td>${esc((row.confidence?.missingEvidence || []).join(', ') || 'None')}</td>
    </tr>`).join('');
  return `
    <section class="submittal-section" aria-label="Catalog traceability summary">
      <h2>Catalog Traceability Summary</h2>
      <p class="field-hint">Approved: ${esc(summary.approved || 0)} / ${esc(summary.total || 0)}. Confidence: ${esc(summary.byConfidence?.complete || 0)} complete, ${esc(summary.byConfidence?.review || 0)} review, ${esc(summary.byConfidence?.incomplete || 0)} incomplete.</p>
      <table class="result-table submittal-table" aria-label="Catalog traceability summary">
        <thead>
          <tr>
            <th scope="col">Item</th>
            <th scope="col">Manufacturer</th>
            <th scope="col">Catalog No.</th>
            <th scope="col">Approval</th>
            <th scope="col">Confidence</th>
            <th scope="col">Missing Evidence</th>
          </tr>
        </thead>
        <tbody>${rowHtml}</tbody>
      </table>
    </section>`;
}

/** A schedule as a printed table. A value nobody entered prints as a dash. */
function scheduleTableHtml({ title, headers, rows }) {
  return `<table class="result-table submittal-table" aria-label="${esc(title)}">
        <thead><tr>${headers.map(header => `<th scope="col">${esc(header)}</th>`).join('')}</tr></thead>
        <tbody>${rows.map(row => `<tr>${row.map(cell => `<td>${esc(cell === '' ? null : cell)}</td>`).join('')}</tr>`).join('')}</tbody>
      </table>`;
}

function buildScheduleSection(table, emptyText) {
  return `<section class="submittal-section" aria-label="${esc(table.title)}">
      <h2>${esc(table.title)}</h2>
      ${table.rows.length ? scheduleTableHtml(table) : `<p class="field-hint">${emptyText}</p>`}
    </section>`;
}

function buildRacewaySection(trays, conduits, ductbanks) {
  const none = !trays.length && !conduits.length && !ductbanks.length;
  return `<section class="submittal-section" aria-label="Raceway schedule"><h2>Raceway Schedule</h2>
    ${trays.length ? `<h3>Cable Trays (${trays.length})</h3>${scheduleTableHtml(trayTable(trays))}` : ''}
    ${conduits.length ? `<h3>Conduits (${conduits.length})</h3>${scheduleTableHtml(conduitTable(conduits))}` : ''}
    ${ductbanks.length ? `<h3>Ductbanks (${ductbanks.length})</h3><p>${ductbanks.map(d => esc(d.tag || d.id)).join(', ')}</p>` : ''}
    ${none ? '<p class="field-hint">No raceways found. Add raceways in the <a href="racewayschedule.html">Raceway Schedule</a>.</p>' : ''}
  </section>`;
}

const trayFills = (trays, cables) => trays.map(tray => {
  const assigned = cablesAssignedToTray(tray, cables);
  return { tray, assigned, result: evaluateTrayFillWithCompartments(tray, assigned) };
});

/** Which trays are over, at a glance: each tray against its own NEC allowance. */
function trayFillBars(fills) {
  return barChartHtml(fills.filter(({ assigned }) => assigned.length).map(({ tray, assigned, result }) => (result.evaluable === true
    ? { label: trayFacts(tray).id, value: result.utilizationPercent, limit: 100, valueLabel: `${result.utilizationPercent.toFixed(1)}% of its limit`, status: result.status === 'fail' ? 'fail' : result.utilizationPercent > 80 ? 'warn' : 'pass', note: `${assigned.length} cable${assigned.length === 1 ? '' : 's'}` }
    : { label: trayFacts(tray).id, value: null, missing: true, note: summarizeTrayFillResult(result) })), { max: 100, ariaLabel: 'Tray fill as a percentage of the NEC allowance' });
}

function buildTrayFillSection(trays, cables) {
  if (!trays.length) {
    return `<section class="submittal-section" aria-label="Tray fill summary">
      <h2>Tray Fill Summary</h2>
      <p class="field-hint">No trays found.</p>
    </section>`;
  }

  // Same NEC 392.22 evaluation the Tray Fill page uses (Table 392.22(A) allowable areas,
  // 4/0 rules, real cable cross-sections), so the submittal cannot disagree with the study.
  const rows = trayFills(trays, cables).map(({ tray: t, assigned, result }) => {
    const evaluated = result.evaluable === true;
    const empty = assigned.length === 0;
    const statusClass = empty ? 'result-na' : !evaluated ? 'result-warn' : result.status === 'pass' ? 'result-ok' : 'result-fail';
    const statusText = empty ? 'No cables' : !evaluated ? 'Incomplete' : result.status === 'pass' ? 'Pass' : 'Fail';
    return `<tr class="${statusClass}">
      <td>${esc(t.tray_id)}</td>
      <td>${esc(trayFacts(t).widthIn || '—')}</td>
      <td>${assigned.length}</td>
      <td>${evaluated ? esc(result.clause) : '—'}</td>
      <td>${evaluated ? `${result.utilizationPercent.toFixed(1)}%` : empty ? '0.0%' : '—'}</td>
      <td class="status-badge ${statusClass}">${statusText}</td>
      <td>${empty ? 'No cables assigned to this tray.' : esc(summarizeTrayFillResult(result))}</td>
    </tr>`;
  }).join('');

  return `
    <section class="submittal-section" aria-label="Tray fill summary">
      <h2>Tray Fill Summary</h2>
      <p class="field-hint">Fill evaluated per NEC 392.22(A) with the same method as the Tray Fill study.
      Cables are matched to trays through the raceways in the Cable Schedule, and through their saved route.</p>
      ${trayFillBars(trayFills(trays, cables))}
      <table class="result-table submittal-table" aria-label="Tray fill summary">
        <thead>
          <tr>
            <th scope="col">Tray ID</th>
            <th scope="col">Width (in)</th>
            <th scope="col">Cables</th>
            <th scope="col">NEC clause</th>
            <th scope="col">Utilization</th>
            <th scope="col">Status</th>
            <th scope="col">Basis</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </section>`;
}

function currentCompliance(info) {
  return buildComplianceStatements({
    trays: getTrays(),
    conduits: getEveryConduit(),
    ductbanks: getDuctbanks(),
    cables: getCables(),
    loads: getLoads(),
    equipment: getEquipment(),
    routeResults: getLatestRouteResults(),
    designBasis: getDesignBasis(),
    studies: getStudies(),
    studyAssessments: getStudyAssessments(),
  }, { acceptedFindings: getDrcAcceptedFindings(), necEdition: info.necEdition });
}

function buildSignatureSection(info) {
  return `
    <section class="submittal-section submittal-signatures" aria-label="Signature block">
      <h2>Approval &amp; Signature</h2>
      <table class="submittal-signature-table" aria-label="Signature block">
        <thead>
          <tr>
            <th scope="col">Role</th>
            <th scope="col">Name / Title</th>
            <th scope="col">Signature</th>
            <th scope="col">Date</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>Prepared by</td>
            <td>${esc(info.engineer)}</td>
            <td class="sig-line"></td>
            <td class="sig-line"></td>
          </tr>
          <tr>
            <td>Reviewed by</td>
            <td></td>
            <td class="sig-line"></td>
            <td class="sig-line"></td>
          </tr>
          <tr>
            <td>Approved by (EOR)</td>
            <td></td>
            <td class="sig-line"></td>
            <td class="sig-line"></td>
          </tr>
          <tr>
            <td>Client Acceptance</td>
            <td>${esc(info.client)}</td>
            <td class="sig-line"></td>
            <td class="sig-line"></td>
          </tr>
        </tbody>
      </table>
      <p class="field-hint" style="margin-top:1rem">
        Generated by CableTrayRoute on ${esc(info.date)}. Project: ${esc(info.projectName)} (Rev. ${esc(info.revision)})
      </p>
    </section>`;
}

function exportXlsx() {
  const info = getProjectInfo();
  const cables = getCables();
  const trays = getTrays();
  const conduits = getEveryConduit();
  const equipment = getEquipment();

  const wb = { SheetNames: [], Sheets: {} };

  // Helper: array of arrays → sheet
  function arrayToSheet(data) {
    if (typeof XLSX !== 'undefined') return XLSX.utils.aoa_to_sheet(data);
    return null;
  }

  function addSheet(name, data) {
    if (!window.XLSX) return;
    const ws = XLSX.utils.aoa_to_sheet(data);
    wb.SheetNames.push(name);
    wb.Sheets[name] = ws;
  }

  if (!window.XLSX) {
    showAlertModal('XLSX Export', 'XLSX library not available. Use Print / Save as PDF instead.');
    return;
  }

  // Cover sheet
  addSheet('Cover', [
    ['CableTrayRoute — Submittal Package'],
    ['Project Name', info.projectName],
    ['Project Number', info.projectNumber],
    ['Client', info.client],
    ['Engineer', info.engineer],
    ['Date', info.date],
    ['NEC Edition', `NEC ${info.necEdition}`],
    ['Revision', info.revision],
    ['Status', info.statusLabel],
  ]);

  if (sectionEnabled('sec-compliance')) {
    addSheet('Compliance', complianceRows(currentCompliance(info)));
  }

  // The same tables as in the printed document
  [equipmentTable(equipment), cableTable(cables, routedLengths()), trayTable(trays), conduitTable(conduits)]
    .filter(table => table.rows.length)
    .forEach(table => addSheet(table.name, [table.headers, ...table.rows]));

  const catalogWarnings = buildCatalogWarnings([...equipment, ...cables, ...trays, ...conduits]);
  if (catalogWarnings.length) {
    addSheet('Catalog Warnings', [
      ['Item', 'Code', 'Severity', 'Message'],
      ...catalogWarnings.map(warning => [warning.id, warning.code, warning.severity, warning.message])
    ]);
  }

  const traceability = buildCatalogTraceability([...equipment, ...cables, ...trays, ...conduits], info.date);
  if (traceability.rows.length) {
    addSheet('Catalog Traceability', [
      ['Item', 'Matched Catalog ID', 'Manufacturer', 'Catalog No.', 'Approval', 'Confidence Status', 'Confidence Score', 'Missing Evidence', 'Stale Evidence', 'Source', 'Last Verified', 'Datasheet URL', 'BIM Reference', 'Standards', 'CO2e kg/unit', 'EPD Source', 'EPD Valid Until'],
      ...traceability.rows.map(row => [
        row.id,
        row.matchedCatalogId,
        row.manufacturer,
        row.catalogNumber,
        row.approvalStatus,
        row.confidence.status,
        row.confidence.score,
        row.confidence.missingEvidence.join('; '),
        row.confidence.staleEvidence.join('; '),
        row.source,
        row.lastVerified,
        row.datasheetUrl,
        formatBimRef(row.bimRef),
        row.standards.join('; '),
        row.co2eKgPerUnit ?? '',
        row.epdSource,
        row.epdValidUntil
      ])
    ]);
  }

  const studyCases = answeredCases();
  if (studyCases.length && sectionEnabled('sec-study-cases')) {
    addSheet('Study Cases', [
      ANSWERED_CASE_COLUMNS.map(({ label }) => label),
      ...studyCases.map(row => ANSWERED_CASE_COLUMNS.map(({ key }) => row[key])),
    ]);
  }

  const artifacts = buildArtifactRegisterRows(getDeliverableArtifacts());
  if (artifacts.length && sectionEnabled('sec-artifact-register')) {
    addSheet('Deliverable Register', [
      ['ID', 'Type', 'Title', 'Revision', 'Status', 'Transmittal', 'Generated At', 'Generated By', 'Source Fingerprint'],
      ...artifacts.map(row => [
        row.id, row.type, row.title, row.revision, row.status, row.transmittal,
        row.generatedAt, row.generatedBy, row.sourceFingerprint,
      ]),
    ]);
  }

  const fieldRecords = getFieldExecutionRecords();
  if (fieldRecords.length && sectionEnabled('sec-field-execution')) {
    addSheet('Field Execution', [
      ['Type', 'Record', 'Status', 'Quantity Complete', 'Crew', 'Updated At', 'Updated By', 'Open Punch', 'Punch Description', 'As-Built Deviation', 'Notes', 'Evidence References'],
      ...fieldRecords.map(row => [
        row.recordType, row.sourceId, row.status, row.quantityComplete, row.crew,
        row.updatedAt, row.updatedBy, row.punchOpen ? 'Yes' : 'No',
        row.punchDescription, row.asBuiltDeviation, row.notes,
        Array.isArray(row.evidenceReferences) ? row.evidenceReferences.join('; ') : '',
      ]),
    ]);
  }

  const filename = `submittal_${info.projectNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}_Rev${info.revision}.xlsx`;
  XLSX.writeFile(wb, filename);
}
