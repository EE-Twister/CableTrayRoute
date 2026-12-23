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
  getProjectInputFingerprint,
  getProjectMeta,
  getTrays,
  getEveryConduit,
  setProjectMeta,
  upsertDeliverableArtifact,
} from '../../dataStore.mjs';
import { showAlertModal } from '../components/modal.js';
import { buildBomCatalogFields, buildCatalogTraceabilityReport, buildCatalogWarnings } from '../../analysis/manufacturerCatalog.mjs';
import { buildArtifactRegisterRows, normalizeDeliverableArtifact } from '../../analysis/deliverableArtifacts.mjs';
import { buildComplianceStatements, complianceRows } from '../../analysis/complianceStatements.mjs';
import { complianceSectionHtml } from '../components/complianceStatementView.mjs';
import { STUDY_CASE_COLUMNS, buildStudyCaseRows } from '../../analysis/studyCaseView.mjs';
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

  document.getElementById('preview-btn').addEventListener('click', generatePreview);
  document.getElementById('print-btn').addEventListener('click', () => {
    generatePreview();
    setTimeout(() => window.print(), 300);
  });
  document.getElementById('export-xlsx-btn').addEventListener('click', exportXlsx);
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
  const current = getProjectMeta();
  const info = getProjectInfo();
  setProjectMeta({
    ...current,
    projectName: info.projectName === '(Untitled Project)' ? '' : info.projectName,
    projectNumber: info.projectNumber === '—' ? '' : info.projectNumber,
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

function catalogFields(record) {
  return buildBomCatalogFields(record || {});
}

function approvalLabel(record) {
  const fields = catalogFields(record);
  return fields.approvedPart ? 'Approved' : (fields.approvalStatus || 'unreviewed');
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

  const catalogWarnings = buildCatalogWarnings([...equipment, ...cables, ...trays, ...conduits]);
  if (catalogWarnings.length) {
    html += buildCatalogWarningsSection(catalogWarnings);
  }

  html += buildCatalogTraceabilitySection(buildCatalogTraceability([...equipment, ...cables, ...trays, ...conduits], info.date));

  // Equipment Schedule
  if (sectionEnabled('sec-equipment')) {
    html += buildEquipmentSection(equipment);
  }

  // Cable Schedule
  if (sectionEnabled('sec-cables')) {
    html += buildCableSection(cables);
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
    html += buildStudyCasesSection(buildStudyCaseRows(getStudiesForReport()));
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

  document.getElementById('submittal-preview').innerHTML = html;
}

function savePackageRecord() {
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
    <table class="result-table submittal-table">
      <thead><tr>${STUDY_CASE_COLUMNS.map(({ label }) => `<th>${esc(label)}</th>`).join('')}</tr></thead>
      <tbody>${rows.map(row => `<tr>${STUDY_CASE_COLUMNS.map(({ key }) => `<td>${esc(row[key])}</td>`).join('')}</tr>`).join('')}</tbody>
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
        </tbody>
      </table>
    </section>`;
}

function buildCatalogWarningsSection(warnings) {
  const rows = warnings.map(warning => `
    <tr>
      <td>${esc(warning.id)}</td>
      <td>${esc(warning.code)}</td>
      <td>${esc(warning.message)}</td>
    </tr>`).join('');
  return `
    <section class="submittal-section" aria-label="Catalog governance warnings">
      <h2>Catalog Governance Warnings</h2>
      <p class="field-hint">Resolve these before procurement issue or final construction submittal.</p>
      <table class="result-table submittal-table" aria-label="Catalog governance warnings">
        <thead>
          <tr>
            <th scope="col">Item</th>
            <th scope="col">Warning</th>
            <th scope="col">Message</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </section>`;
}

function buildCatalogTraceabilitySection(report) {
  const summary = report.summary || {};
  const rows = (report.rows || []).filter(row => row.manufacturer || row.catalogNumber || row.confidence?.status !== 'incomplete');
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

function buildEquipmentSection(equipment) {
  if (!equipment.length) {
    return `<section class="submittal-section" aria-label="Equipment schedule">
      <h2>Equipment Schedule</h2>
      <p class="field-hint">No equipment found. Add equipment in the <a href="equipmentlist.html">Equipment List</a>.</p>
    </section>`;
  }

  const rows = equipment.map(e => `
    <tr>
      <td>${esc(e.tag || e.id)}</td>
      <td>${esc(e.description || e.name)}</td>
      <td>${esc(catalogFields(e).manufacturer)}</td>
      <td>${esc(catalogFields(e).catalogNumber)}</td>
      <td>${esc(approvalLabel(e))}</td>
      <td>${esc(e.voltage || '—')}</td>
      <td>${esc(e.kva || e.kw || '—')}</td>
      <td>${esc(e.phase || '—')}</td>
      <td>${esc(e.location || '—')}</td>
    </tr>`).join('');

  return `
    <section class="submittal-section" aria-label="Equipment schedule">
      <h2>Equipment Schedule</h2>
      <table class="result-table submittal-table" aria-label="Equipment schedule">
        <thead>
          <tr>
            <th scope="col">Tag</th>
            <th scope="col">Description</th>
            <th scope="col">Manufacturer</th>
            <th scope="col">Catalog No.</th>
            <th scope="col">Approval</th>
            <th scope="col">Voltage (V)</th>
            <th scope="col">Rating (kVA/kW)</th>
            <th scope="col">Phase</th>
            <th scope="col">Location</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </section>`;
}

function buildCableSection(cables) {
  if (!cables.length) {
    return `<section class="submittal-section" aria-label="Cable schedule">
      <h2>Cable Schedule</h2>
      <p class="field-hint">No cables found. Add cables in the <a href="cableschedule.html">Cable Schedule</a>.</p>
    </section>`;
  }

  const rows = cables.map(c => `
    <tr>
      <td>${esc(c.cable_tag || c.tag)}</td>
      <td>${esc(c.from_device || c.from)}</td>
      <td>${esc(c.to_device || c.to)}</td>
      <td>${esc(catalogFields(c).manufacturer)}</td>
      <td>${esc(catalogFields(c).catalogNumber)}</td>
      <td>${esc(approvalLabel(c))}</td>
      <td>${esc(c.voltage_rating || c.voltage || '—')}</td>
      <td>${esc(c.conductors)}</td>
      <td>${esc(c.conductor_size || c.size || '—')}</td>
      <td>${esc(c.insulation || '—')}</td>
      <td>${esc(c.cable_group || c.group || '—')}</td>
    </tr>`).join('');

  return `
    <section class="submittal-section" aria-label="Cable schedule">
      <h2>Cable Schedule</h2>
      <table class="result-table submittal-table" aria-label="Cable schedule">
        <thead>
          <tr>
            <th scope="col">Tag</th>
            <th scope="col">From</th>
            <th scope="col">To</th>
            <th scope="col">Manufacturer</th>
            <th scope="col">Catalog No.</th>
            <th scope="col">Approval</th>
            <th scope="col">Voltage (V)</th>
            <th scope="col">Conductors</th>
            <th scope="col">Size</th>
            <th scope="col">Insulation</th>
            <th scope="col">Group</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </section>`;
}

function buildRacewaySection(trays, conduits, ductbanks) {
  let html = `<section class="submittal-section" aria-label="Raceway schedule"><h2>Raceway Schedule</h2>`;

  if (trays.length) {
    const rows = trays.map(t => [t, trayFacts(t)]).map(([t, facts]) => `
      <tr>
        <td>${esc(facts.id)}</td>
        <td>${esc(facts.type || '—')}</td>
        <td>${esc(facts.widthIn || '—')}</td>
        <td>${esc(facts.depthIn || '—')}</td>
        <td>${esc(facts.material || '—')}</td>
        <td>${esc(catalogFields(t).manufacturer)}</td>
        <td>${esc(catalogFields(t).catalogNumber)}</td>
        <td>${esc(approvalLabel(t))}</td>
        <td>${esc(facts.lengthFt || '—')}</td>
      </tr>`).join('');
    html += `
      <h3>Cable Trays (${trays.length})</h3>
      <table class="result-table submittal-table" aria-label="Tray schedule">
        <thead>
          <tr>
            <th scope="col">Tray ID</th>
            <th scope="col">Type</th>
            <th scope="col">Width (in)</th>
            <th scope="col">Depth (in)</th>
            <th scope="col">Material</th>
            <th scope="col">Manufacturer</th>
            <th scope="col">Catalog No.</th>
            <th scope="col">Approval</th>
            <th scope="col">Length (ft)</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>`;
  }

  if (conduits.length) {
    const rows = conduits.map(c => `
      <tr>
        <td>${esc(c.conduit_id)}</td>
        <td>${esc(c.conduit_type || '—')}</td>
        <td>${esc(c.trade_size || c.diameter || '—')}</td>
        <td>${esc(catalogFields(c).manufacturer)}</td>
        <td>${esc(catalogFields(c).catalogNumber)}</td>
        <td>${esc(approvalLabel(c))}</td>
        <td>${esc(c.length_ft || '—')}</td>
      </tr>`).join('');
    html += `
      <h3>Conduits (${conduits.length})</h3>
      <table class="result-table submittal-table" aria-label="Conduit schedule">
        <thead>
          <tr>
            <th scope="col">Conduit ID</th>
            <th scope="col">Type</th>
            <th scope="col">Trade Size (in)</th>
            <th scope="col">Manufacturer</th>
            <th scope="col">Catalog No.</th>
            <th scope="col">Approval</th>
            <th scope="col">Length (ft)</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>`;
  }

  if (ductbanks.length) {
    html += `<h3>Ductbanks (${ductbanks.length})</h3>
      <p>${ductbanks.map(d => esc(d.tag || d.id)).join(', ')}</p>`;
  }

  if (!trays.length && !conduits.length && !ductbanks.length) {
    html += `<p class="field-hint">No raceways found. Add raceways in the <a href="racewayschedule.html">Raceway Schedule</a>.</p>`;
  }

  html += `</section>`;
  return html;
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
  const rows = trays.map(t => {
    const assigned = cablesAssignedToTray(t, cables);
    const result = evaluateTrayFillWithCompartments(t, assigned);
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
    routeResults: getItem('latestRouteResults', null),
    designBasis: getDesignBasis(),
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
  ]);

  if (sectionEnabled('sec-compliance')) {
    addSheet('Compliance', complianceRows(currentCompliance(info)));
  }

  // Equipment
  if (equipment.length) {
    const rows = [['Tag', 'Description', 'Manufacturer', 'Catalog No.', 'Approval', 'Voltage (V)', 'Rating (kVA/kW)', 'Phase', 'Location']];
    equipment.forEach(e => rows.push([
      e.tag || e.id || '', e.description || e.name || '',
      catalogFields(e).manufacturer || '',
      catalogFields(e).catalogNumber || '',
      approvalLabel(e),
      e.voltage || '', e.kva || e.kw || '', e.phase || '', e.location || '',
    ]));
    addSheet('Equipment', rows);
  }

  // Cables
  if (cables.length) {
    const rows = [['Tag', 'From', 'To', 'Manufacturer', 'Catalog No.', 'Approval', 'Voltage (V)', 'Conductors', 'Size', 'Insulation', 'Group']];
    cables.forEach(c => rows.push([
      c.cable_tag || c.tag || '', c.from_device || c.from || '',
      c.to_device || c.to || '',
      catalogFields(c).manufacturer || '',
      catalogFields(c).catalogNumber || '',
      approvalLabel(c),
      c.voltage_rating || c.voltage || '',
      c.conductors || '', c.conductor_size || c.size || '',
      c.insulation || '', c.cable_group || c.group || '',
    ]));
    addSheet('Cables', rows);
  }

  // Trays
  if (trays.length) {
    const rows = [['Tray ID', 'Type', 'Width (in)', 'Depth (in)', 'Material', 'Manufacturer', 'Catalog No.', 'Approval', 'Length (ft)']];
    trays.map(t => [t, trayFacts(t)]).forEach(([t, facts]) => rows.push([
      facts.id, facts.type, facts.widthIn || '',
      facts.depthIn || '', facts.material,
      catalogFields(t).manufacturer || '',
      catalogFields(t).catalogNumber || '',
      approvalLabel(t),
      facts.lengthFt || '',
    ]));
    addSheet('Trays', rows);
  }

  // Conduits
  if (conduits.length) {
    const rows = [['Conduit ID', 'Type', 'Trade Size (in)', 'Manufacturer', 'Catalog No.', 'Approval', 'Length (ft)']];
    conduits.forEach(c => rows.push([
      c.conduit_id || '', c.conduit_type || '', c.trade_size || c.diameter || '',
      catalogFields(c).manufacturer || '',
      catalogFields(c).catalogNumber || '',
      approvalLabel(c),
      c.length_ft || '',
    ]));
    addSheet('Conduits', rows);
  }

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

  const studyCases = buildStudyCaseRows(getStudiesForReport());
  if (studyCases.length && sectionEnabled('sec-study-cases')) {
    addSheet('Study Cases', [
      STUDY_CASE_COLUMNS.map(({ label }) => label),
      ...studyCases.map(row => STUDY_CASE_COLUMNS.map(({ key }) => row[key])),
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
