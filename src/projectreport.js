/**
 * Report Package Builder — page script.
 *
 * Orchestrates the UI for building, previewing, and exporting commercial-grade
 * engineering report packages.  Delegates pure computation to:
 *   - analysis/reportPackage.mjs  (section registry, presets, package assembly)
 *   - analysis/projectReport.mjs  (section builders, renderPackageHTML)
 */

import '../site.js';
import {
  getCables, getTrays, getEveryConduit, getDuctbanks,
  getStudies, getStudyApprovals, getStudyProvenance, getStudyAssessments, getEquipment, getLoads, getOneLine, getDrcAcceptedFindings,
  getReportSnapshots, setReportSnapshot, deleteReportSnapshot,
  getLifecyclePackages,
  getDeliverableArtifacts, getFieldExecutionRecords, getFieldObservationQueue, getFieldObservations, getProcurementRegister, upsertDeliverableArtifact,
  getDesignBasis, getDesignGateApprovals, getItem, getProjectInputFingerprint, getProjectMeta, setProjectMeta, getSiteData, updateSiteData,
  captureStudyRunContext,
} from '../dataStore.mjs';
import { assessHeatTraceCase } from './components/heatTraceLifecycle.mjs';
import { fingerprintStudyValue } from '../analysis/studyLifecycle.mjs';
import { getProjectState } from '../projectStorage.js';
import { normalizeProjectMeta } from '../analysis/projectIntegration.mjs';
import { siteValue } from '../analysis/siteData.mjs';
import { siteValueProblem } from '../analysis/siteDataFields.mjs';
import { buildArtifactRegisterRows, normalizeDeliverableArtifact } from '../analysis/deliverableArtifacts.mjs';
import { renderProjectInputPanel } from './components/projectInputBinding.js';
import { conduitFacts, trayFacts } from '../analysis/scheduleFacts.mjs';
import { buildDesignBasisReview } from '../analysis/designBasis.mjs';
import { buildDeliverableReadinessDiagnostics } from '../analysis/deliverableWorkflow.mjs';
import { normalizeRouteResultState } from '../analysis/routeResults.mjs';
import { countPullsWithoutWeightCorrection } from '../analysis/pullCards.mjs';
import { buildRacewayAssurance } from '../analysis/racewayAssurance.mjs';
import { buildPullConstructabilityAssurance } from '../analysis/pullConstructability.mjs';
import { COST_ESTIMATE_CALCULATION_REVISION, assessSavedRouteCostArtifact } from '../analysis/routeCostAssurance.mjs';
import { buildWorkflowCoreDiagnostics } from '../analysis/projectWorkflowCore.mjs';
import { DRC_RULE_STATUS_TEXT } from '../analysis/designRuleCoverage.mjs';
import { runProjectDesignRules } from '../analysis/projectDesignRules.mjs';
import { generateProjectReport, constructionWorkbookSheets } from '../analysis/projectReport.mjs';
import { buildDRCSection } from '../analysis/projectReport.mjs';
import { addAnswersToSections, addCasesToSections, buildStudyCasesSection, buildStudySections, otherCasesSheet, renderPackageWithCases } from '../analysis/studyCaseReport.mjs';
import { buildAnsweredCaseRows, symbolsOf } from '../analysis/answeredCases.mjs';
import { packageGaps, packageStudyAssessments } from '../analysis/lifecyclePackage.mjs';
import { checkedReviews } from '../analysis/studyReview.mjs';
import { listEveryConduit } from '../analysis/projectConduits.mjs';
import { getStudiesForReport } from './studyCaseStore.mjs';
import { branchLoadings } from './network-studies/loadFlowView.mjs';
import {
  SECTION_REGISTRY,
  PRESET_CONFIGS,
  buildReportPackage,
  buildCoverSheet,
  buildRevisionTable,
  snapshotPackage,
  getAvailableSections,
  sectionToAOA,
} from '../analysis/reportPackage.mjs';
import { buildFieldObservationReportRows, summarizeFieldObservations } from '../analysis/fieldObservations.mjs';
import { buildStudyContextIndex, studyMetadataColumns } from '../analysis/studyResultContext.mjs';

// ---------------------------------------------------------------------------
// DOM references (resolved after DOMContentLoaded)
// ---------------------------------------------------------------------------

let previewEl, statusEl;

function setStatus(msg, type = 'info') {
  if (!statusEl) return;
  statusEl.textContent = msg;
  statusEl.className = `report-status report-status--${type}`;
}

// ---------------------------------------------------------------------------
// Section selector UI
// ---------------------------------------------------------------------------

function buildSectionChecks(availableSections) {
  const container = document.getElementById('rpt-section-checks');
  if (!container) return;
  container.innerHTML = '';

  const groups = [...new Set(SECTION_REGISTRY.map(s => s.group))];
  for (const group of groups) {
    const groupEl = document.createElement('div');
    groupEl.className = 'rpt-section-group';

    const label = document.createElement('div');
    label.className = 'rpt-section-group-label';
    label.textContent = group;
    groupEl.appendChild(label);

    const checks = document.createElement('div');
    checks.className = 'rpt-section-checks';

    for (const def of SECTION_REGISTRY.filter(s => s.group === group)) {
      const lbl = document.createElement('label');
      const cb  = document.createElement('input');
      cb.type  = 'checkbox';
      cb.id    = `rpt-sec-${def.key}`;
      cb.name  = 'rpt-section';
      cb.value = def.key;
      const isAvailable = availableSections.has(def.key);
      cb.dataset.available = String(isAvailable);
      cb.checked = isAvailable;
      cb.disabled = !isAvailable;
      lbl.classList.toggle('rpt-section-unavailable', !isAvailable);
      if (!isAvailable) {
        cb.title = 'No data available for this section';
      }
      lbl.appendChild(cb);
      lbl.appendChild(document.createTextNode(' ' + def.label));
      if (!isAvailable) {
        const note = document.createElement('small');
        note.textContent = 'No project content';
        lbl.appendChild(note);
      }
      checks.appendChild(lbl);
    }
    groupEl.appendChild(checks);
    container.appendChild(groupEl);
  }
}

function getSelectedSections() {
  const checked = document.querySelectorAll('input[name="rpt-section"]:checked');
  return Array.from(checked).map(cb => cb.value);
}

// ---------------------------------------------------------------------------
// Preset application
// ---------------------------------------------------------------------------

function applyPreset(presetId) {
  const cfg = PRESET_CONFIGS[presetId];
  if (!cfg) return;

  // Uncheck all first
  document.querySelectorAll('input[name="rpt-section"]').forEach(cb => { cb.checked = false; });

  let skipped = 0;
  // Check preset sections that currently have project content
  for (const key of cfg.sections) {
    const cb = document.getElementById(`rpt-sec-${key}`);
    if (cb && cb.dataset.available === 'true') {
      cb.checked = true;
    } else if (cb) {
      skipped += 1;
    }
  }

  setStatus(`Preset applied: ${cfg.label}${skipped ? `; ${skipped} empty section(s) excluded` : ''}.`, 'info');
}

// ---------------------------------------------------------------------------
// Cover sheet reading
// ---------------------------------------------------------------------------

/** What the cover says. A box that was cleared is empty: the stored value counts only where the page has no box. */
function readCoverFields() {
  const state = getProjectState();
  const meta = normalizeProjectMeta(getProjectMeta(), state?.name || '');
  const typed = (id, stored) => document.getElementById(id)?.value?.trim() ?? stored;
  return {
    projectName:    typed('rpt-project-name', meta.name) || state?.name || 'Untitled Project',
    projectNumber:  typed('rpt-project-number', meta.number),
    client:         typed('rpt-client', meta.client),
    site:           typed('rpt-site', meta.site),
    location:       typed('rpt-location', meta.location),
    engineer:       typed('rpt-engineer', meta.engineer),
    license:        typed('rpt-license', meta.license),
    date:           typed('rpt-date', meta.issueDate) || new Date().toISOString().slice(0, 10),
    revisionNumber: typed('rpt-rev-number', meta.revision) || '0',
    notes:          typed('rpt-notes', meta.coverNotes),
    batteryRuntimeHours: Number.parseFloat(document.getElementById('rpt-battery-runtime-hours')?.value) || meta.batteryRuntimeHours,
  };
}

const SITE_FIELD_KEYS = { 'rpt-altitude-ft': 'elevationFt', 'rpt-min-ambient-temp-c': 'ambientMinC', 'rpt-max-ambient-temp-c': 'ambientMaxC' };

function hydrateProjectMetadata() {
  const state = getProjectState();
  const meta = normalizeProjectMeta(getProjectMeta(), state?.name || '');
  const values = {
    'rpt-project-name': meta.name,
    'rpt-project-number': meta.number,
    'rpt-client': meta.client,
    'rpt-site': meta.site,
    'rpt-location': meta.location,
    'rpt-engineer': meta.engineer,
    'rpt-license': meta.license,
    'rpt-date': meta.issueDate || new Date().toISOString().slice(0, 10),
    'rpt-rev-number': meta.revision,
    'rpt-notes': meta.coverNotes,
    ...Object.fromEntries(Object.entries(SITE_FIELD_KEYS).map(([id, key]) => [id, siteValue(getSiteData(), key) ?? ''])),
    'rpt-battery-runtime-hours': getProjectMeta().batteryRuntimeHours ?? '',
  };
  Object.entries(values).forEach(([id, value]) => {
    const element = document.getElementById(id);
    if (!element) return;
    if (value !== '') element.value = value;
    element.dataset.projectSource = `projectMeta.${id.replace('rpt-', '')}`;
    element.dataset.projectInputState = 'linked';
    element.title = 'Shared project metadata; changes are reused by studies and deliverables.';
  });
}

function persistProjectMetadata() {
  const state = getProjectState();
  const stored = getProjectMeta();
  const current = normalizeProjectMeta(stored, state?.name || '');
  const cover = readCoverFields();
  const meta = normalizeProjectMeta({
    ...current,
    name: cover.projectName,
    number: cover.projectNumber,
    client: cover.client,
    site: cover.site,
    location: cover.location,
    engineer: cover.engineer,
    license: cover.license,
    issueDate: cover.date,
    revision: cover.revisionNumber,
    coverNotes: cover.notes,
    updatedAt: new Date().toISOString(),
  }, state?.name || '');
  // Site values belong to the site data, and a battery runtime nobody typed is not the project's.
  ['altitudeFt', 'ambientTempC', 'minAmbientTempC', 'maxAmbientTempC', 'batteryRuntimeHours'].forEach(key => {
    if (stored[key] === undefined) delete meta[key];
    else meta[key] = stored[key];
  });
  const runtime = document.getElementById('rpt-battery-runtime-hours')?.value ?? '';
  if (runtime !== '') meta.batteryRuntimeHours = Number(runtime);
  setProjectMeta(meta);
}

/** Store the one site value that was edited here. A blank clears it. */
function persistSiteField(event) {
  const element = event.currentTarget;
  const key = SITE_FIELD_KEYS[element.id];
  const problem = siteValueProblem(key, element.value);
  element.setCustomValidity?.(problem);
  if (problem) {
    element.reportValidity?.();
    return;
  }
  updateSiteData({ [key]: element.value }, { from: 'Entered' });
}

// ---------------------------------------------------------------------------
// Revision history table
// ---------------------------------------------------------------------------

function addRevisionRow(rev = '', date = '', description = '', by = '') {
  const tbody = document.getElementById('rpt-rev-tbody');
  if (!tbody) return;

  const tr = document.createElement('tr');
  tr.innerHTML = `
    <td><input type="text" aria-label="Rev" value="${escAttr(rev)}" placeholder="1"></td>
    <td><input type="date" aria-label="Date" value="${escAttr(date)}"></td>
    <td><input type="text" aria-label="Description" value="${escAttr(description)}" placeholder="Initial issue"></td>
    <td><input type="text" aria-label="By" value="${escAttr(by)}" placeholder="JD"></td>
    <td><button type="button" aria-label="Remove row" style="padding:.1rem .4rem;font-size:.75rem;">&times;</button></td>
  `;
  tr.querySelector('button').addEventListener('click', () => tr.remove());
  tbody.appendChild(tr);
}

function readRevisionRows() {
  const rows = [];
  document.querySelectorAll('#rpt-rev-tbody tr').forEach(tr => {
    const inputs = tr.querySelectorAll('input');
    rows.push({
      rev:         inputs[0]?.value?.trim() || '',
      date:        inputs[1]?.value?.trim() || '',
      description: inputs[2]?.value?.trim() || '',
      by:          inputs[3]?.value?.trim() || '',
    });
  });
  return rows;
}

function buildDesignBasisAssumptionText(review) {
  if (!review) return '';
  const lines = [
    'Project Design Basis:',
    ...review.assumptions.map(item => `- ${item.label}: ${item.detail}`)
  ];
  if (review.gates.length) {
    lines.push('Review Gates:');
    review.gates.forEach(gate => {
      lines.push(`- [${gate.status}] ${gate.label}: ${gate.detail}`);
    });
  }
  return lines.join('\n');
}

function escAttr(s) {
  return String(s ?? '').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// ---------------------------------------------------------------------------
// Project data assembly
// ---------------------------------------------------------------------------

function loadProjectData() {
  const studiesWithCases = getStudiesForReport();
  const cables = getCables();
  const trays = getTrays();
  const conduits = getEveryConduit();
  const drcRun = runProjectDesignRules({
    trays,
    conduits,
    ductbanks: getDuctbanks(),
    cables,
    loads: getLoads(),
    equipment: getEquipment(),
    routeResults: getItem('latestRouteResults', null),
    designBasis: getDesignBasis(),
    studies: getStudies(),
    studyAssessments: getStudyAssessments(),
  }, { acceptedFindings: getDrcAcceptedFindings() });

  return {
    cables,
    trays,
    conduits,
    ductbanks: getDuctbanks(),
    equipment: getEquipment(),
    loads: getLoads(),
    oneLine: getOneLine(),
    studies:   getStudies(),
    studyProvenance: getStudyProvenance(),
    studyAssessments: getStudyAssessments(),
    studiesWithCases,
    studyCaseRows: buildAnsweredCaseRows(studiesWithCases, { components: symbolsOf(getOneLine()), loads: getLoads() }),
    approvals: getStudyApprovals(),
    designBasis: getDesignBasis(),
    designGateApprovals: getDesignGateApprovals(),
    designSynthesisReviewDraft: getItem('designSynthesisReviewDraft', null),
    tccSettings: getItem('tccSettings', null),
    routeResults: getItem('latestRouteResults', null),
    currentInputFingerprint: getProjectInputFingerprint(),
    pullPlans: getItem('pullPlanArtifact', null),
    procurement: getProcurementRegister(),
    costEstimate: getItem('costEstimateArtifact', null),
    fieldExecution: getFieldExecutionRecords(),
    fieldObservations: getFieldObservations(),
    fieldObservationQueue: getFieldObservationQueue(),
    deliverables: getDeliverableArtifacts(),
    siteData: getSiteData(),
    drcResults: drcRun.findings,
    drcRun: { summary: drcRun.summary, coverage: drcRun.coverage },
  };
}

// ---------------------------------------------------------------------------
// Package assembly
// ---------------------------------------------------------------------------

function buildPackageConfig() {
  const manualAssumptions = document.getElementById('rpt-assumptions')?.value?.trim() || '';
  const designBasisAssumptions = buildDesignBasisAssumptionText(currentDesignBasisReview());
  return {
    sections:       getSelectedSections(),
    coverSheet:     readCoverFields(),
    revisions:      readRevisionRows(),
    assumptions:    [manualAssumptions, designBasisAssumptions].filter(Boolean).join('\n\n'),
  };
}

function firstValue(record, fields) {
  for (const field of fields) {
    const value = record?.[field];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return '';
}

function sectionRows(value) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object') return [];
  if (value.pulls && typeof value.pulls === 'object' && !Array.isArray(value.pulls)) {
    return Object.values(value.pulls).map(pull => ({
      pullPlanId: pull.pullPlanId,
      pullNumber: pull.pullNumber,
      cables: Array.isArray(pull.cableTags) ? pull.cableTags.join(', ') : '',
      from: pull.route?.from,
      to: pull.route?.to,
      lengthFt: pull.route?.lengthFt,
      direction: pull.results?.direction,
      maxTensionLbf: pull.results?.maximumTensionLbf,
      allowableTensionLbf: pull.results?.allowableTensionLbf,
      tensionStatus: pull.results?.tensionStatus,
      maxSidewallPressureLbfFt: pull.results?.maximumSidewallPressureLbfFt,
      sidewallStatus: pull.results?.sidewallStatus,
      jamStatus: pull.results?.jamCheck?.status,
      warnings: Array.isArray(pull.coverageWarnings) ? pull.coverageWarnings.join('; ') : '',
    }));
  }
  for (const key of ['rows', 'items', 'routes', 'results', 'cards', 'groups', 'lineItems']) {
    if (Array.isArray(value[key])) return value[key];
  }
  return [];
}

function constructionSectionData(projectData) {
  const racewayRows = [
    ...projectData.trays.map(row => ({ kind: 'Tray', ...trayFacts(row) })),
    ...projectData.conduits.map(row => ({ kind: 'Conduit', ...conduitFacts(row) })),
    ...projectData.ductbanks.map(row => ({
      kind: 'Ductbank',
      id: firstValue(row, ['ductbank_id', 'id', 'tag']),
      type: firstValue(row, ['type', 'configuration']),
      size: firstValue(row, ['size', 'dimensions']),
      material: firstValue(row, ['material']),
      from: firstValue(row, ['from', 'start']),
      to: firstValue(row, ['to', 'end']),
      lengthFt: firstValue(row, ['length', 'length_ft']),
    })),
  ];
  const pullRows = sectionRows(projectData.pullPlans);
  const outdatedPulls = countPullsWithoutWeightCorrection(projectData.pullPlans);
  const routeState = normalizeRouteResultState(projectData.routeResults || {}, { cables: projectData.cables });
  const assurance = buildRacewayAssurance({
    routeResults: projectData.routeResults || [],
    cables: projectData.cables,
    trays: projectData.trays,
    conduits: projectData.conduits,
    ductbanks: projectData.ductbanks,
    currentInputFingerprint: projectData.currentInputFingerprint || '',
  });
  const assuranceByCable = new Map(assurance.resultChecks.map(check => [String(check.cable || '').trim().toLowerCase(), check]));
  const pullConstructability = buildPullConstructabilityAssurance({ routeResults: routeState.batchResults });
  const pullAssuranceByCable = new Map(pullConstructability.checks.map(check => [String(check.cable || '').trim().toLowerCase(), check]));
  const costAssurance = projectData.costEstimate && typeof projectData.costEstimate === 'object'
    ? assessSavedRouteCostArtifact(projectData.costEstimate, projectData.currentInputFingerprint || '')
    : null;
  const routeRows = routeState.batchResults.map(row => {
    const cable = firstValue(row, ['cable', 'cable_tag', 'tag', 'name']);
    const check = assuranceByCable.get(String(cable || '').trim().toLowerCase());
    const pullCheck = pullAssuranceByCable.get(String(cable || '').trim().toLowerCase());
    return {
      cable,
      status: firstValue(row, ['status']),
      totalLengthFt: firstValue(row, ['total_length', 'totalLength', 'length']),
      segmentCount: Array.isArray(row.route_segments) ? row.route_segments.length : 0,
      assurance: check ? (check.ready ? 'Pass' : 'Blocked') : 'Not evaluated',
      routeSignature: check?.signature || '',
      internalConduits: check?.conduitAssignments
        ?.filter(assignment => assignment.status === 'resolved')
        .map(assignment => assignment.identity)
        .filter(Boolean)
        .join(', ') || '',
      conduitAssignmentBasis: check?.conduitAssignments
        ?.map(assignment => `${assignment.identity || '(unresolved)'} [${assignment.source}]`)
        .join('; ') || '',
      fieldRouteBasis: check?.fieldRouteBasis?.code || 'contained-route',
      fieldRouteExplanation: check?.fieldRouteBasis?.explanation || 'Saved route uses contained raceway segments only.',
      assuranceIssues: check?.issues?.map(issue => issue.message).join('; ') || '',
      pullConstructability: pullCheck?.status || 'Not evaluated',
      pullConstructabilitySignature: pullCheck?.signature || '',
      pullPointAccess: pullCheck?.pullPoints
        ? `${pullCheck.pullPoints.confirmedCount || 0} of ${pullCheck.pullPoints.requiredCount || 0} confirmed`
        : 'Not evaluated',
      pullPointAccessRecords: pullCheck?.pullPoints?.records?.map(record => (
        `${record.label} @ ${Number(record.distanceFt).toFixed(1)} ft: ${record.status}${record.source ? ` [${record.source}]` : ''}${record.notes ? ` — ${record.notes}` : ''}`
      )).join('; ') || '',
      pullConstructabilityIssues: pullCheck?.issues?.map(issue => issue.message).join('; ') || '',
    };
  });
  return {
    equipment: {
      key: 'equipment',
      title: 'Equipment Schedule',
      rows: projectData.equipment.map(row => ({
        tag: firstValue(row, ['tag', 'equipment_tag', 'id']),
        type: firstValue(row, ['type', 'subtype', 'category']),
        description: firstValue(row, ['description', 'label', 'name']),
        voltage: firstValue(row, ['voltage', 'voltage_v', 'voltage_kv']),
        rating: firstValue(row, ['rating', 'rating_kw', 'rating_kva']),
        location: firstValue(row, ['location', 'area']),
      })),
    },
    loads: {
      key: 'loads',
      title: 'Load Schedule',
      rows: projectData.loads.map(row => ({
        tag: firstValue(row, ['tag', 'load_tag', 'id']),
        description: firstValue(row, ['description', 'name', 'label']),
        source: firstValue(row, ['source', 'source_tag', 'panel']),
        kW: firstValue(row, ['kw', 'load_kw', 'connected_kw']),
        kVA: firstValue(row, ['kva', 'load_kva']),
        demand: firstValue(row, ['demand_factor', 'demandFactor']),
      })),
    },
    raceways: {
      key: 'raceways',
      title: 'Raceway Schedule',
      rows: racewayRows,
    },
    routing: {
      key: 'routing',
      title: 'Routing Summary',
      // Printed table: readable columns only. The workbook keeps every field,
      // including route and pull-constructability signatures.
      headers: ROUTING_PRINT_HEADERS,
      exportHeaders: ROUTING_EXPORT_HEADERS,
      rows: routeRows,
      summary: {
        'Saved route records': routeRows.length,
        'Raceway assurance': assurance.status,
        'Assurance blockers': assurance.blockingIssues.length,
        'Assurance warnings': assurance.warnings.length,
        'Route signatures': assurance.summary.routeSignatures,
        'Field-route bases': assurance.summary.fieldRoutes,
        'Resolved internal-conduit assignments': assurance.summary.internalConduitAssignments,
        'Unresolved internal-conduit assignments': assurance.summary.unresolvedConduitAssignments,
        'Pull constructability assurance': pullConstructability.status,
        'Pull constructability blockers': pullConstructability.blockingIssues.length,
        'Pull constructability signatures': pullConstructability.checks.filter(check => check.signature).length,
        'Pull access points required': pullConstructability.checks.reduce((sum, check) => sum + Number(check.pullPoints?.requiredCount || 0), 0),
        'Pull access points confirmed': pullConstructability.checks.reduce((sum, check) => sum + Number(check.pullPoints?.confirmedCount || 0), 0),
        'Route input fingerprint': assurance.inputFingerprint || 'Not recorded',
      },
    },
    pullPlans: {
      key: 'pullPlans',
      title: 'Pull Plans',
      rows: pullRows,
      summary: {
        'Saved pull records': pullRows.length,
        ...(outdatedPulls ? { 'Pulls to recalculate': `${outdatedPulls} saved before the weight correction for several cables; save the pull plan again before issue` } : {}),
      },
    },
    procurement: {
      key: 'procurement',
      title: 'Procurement Register',
      rows: projectData.procurement,
      summary: { 'Procurement records': projectData.procurement.length },
    },
    costEstimate: {
      key: 'costEstimate',
      title: 'Cost Estimate',
      rows: sectionRows(projectData.costEstimate),
      summary: {
        // Freshness first, so stale totals are never read as current.
        'Estimate freshness': costEstimateFreshness(projectData.costEstimate, projectData.currentInputFingerprint),
        ...(projectData.costEstimate?.summary || {}),
        'Route cost assurance': costAssurance?.status || 'Not generated',
        'Assurance classification': projectData.costEstimate?.routeCostAssurance?.classification || 'Screening only',
        'Route cost signature': projectData.costEstimate?.routeCostAssurance?.signature || 'Not recorded',
        'Route quantity signature': projectData.costEstimate?.routeCostAssurance?.quantityLedger?.signature || 'Not recorded',
        'Route cost blockers': costAssurance?.blockingIssues?.length || 0,
        'Estimate input fingerprint': projectData.costEstimate?.inputFingerprint || 'Not recorded',
      },
    },
    fieldExecution: {
      key: 'fieldExecution',
      title: 'Field Execution Register',
      rows: projectData.fieldExecution,
      summary: { 'Field records': projectData.fieldExecution.length },
    },
    fieldObservations: {
      key: 'fieldObservations',
      title: 'Field Observations and Punch Items',
      rows: buildFieldObservationReportRows(projectData.fieldObservations, projectData.fieldObservationQueue),
      summary: summarizeFieldObservations(projectData.fieldObservations, projectData.fieldObservationQueue),
    },
    deliverables: {
      key: 'deliverables',
      title: 'Deliverable Register',
      rows: buildArtifactRegisterRows(projectData.deliverables, {
        currentInputFingerprint: projectData.currentInputFingerprint || '',
      }),
      summary: { 'Tracked deliverables': projectData.deliverables.length },
    },
  };
}

/** Compare a saved cost estimate's input fingerprint with the current project inputs. */
function costEstimateFreshness(estimate, currentInputFingerprint) {
  if (!estimate || typeof estimate !== 'object') return 'Not generated';
  if (estimate.routeCostAssurance?.calculationRevision !== COST_ESTIMATE_CALCULATION_REVISION) {
    return 'Out of date. It was made before parallel runs were counted. Run the estimate again before you issue it.';
  }
  const saved = String(estimate.inputFingerprint || estimate.routeCostAssurance?.inputFingerprint || '').trim();
  const current = String(currentInputFingerprint || '').trim();
  if (!saved || !current) return 'Not confirmed. Run the estimate again, so that it is known to match the project.';
  return saved === current
    ? 'Up to date'
    : 'Out of date. The project changed after the estimate was made. Run the estimate again before you issue it.';
}

const ROUTING_PRINT_HEADERS = [
  { key: 'cable', label: 'Cable' },
  { key: 'status', label: 'Status' },
  { key: 'totalLengthFt', label: 'Routed length (ft)' },
  { key: 'segmentCount', label: 'Segments' },
  { key: 'assurance', label: 'Raceway assurance' },
  { key: 'internalConduits', label: 'Internal conduits' },
  { key: 'fieldRouteExplanation', label: 'Route basis' },
  { key: 'assuranceIssues', label: 'Assurance issues' },
  { key: 'pullConstructability', label: 'Pull constructability' },
  { key: 'pullPointAccess', label: 'Pull points' },
  { key: 'pullConstructabilityIssues', label: 'Pull issues' },
];

const ROUTING_EXPORT_HEADERS = [
  ...ROUTING_PRINT_HEADERS,
  { key: 'routeSignature', label: 'Route signature' },
  { key: 'conduitAssignmentBasis', label: 'Conduit assignment basis' },
  { key: 'fieldRouteBasis', label: 'Route basis code' },
  { key: 'pullConstructabilitySignature', label: 'Pull constructability signature' },
  { key: 'pullPointAccessRecords', label: 'Pull point records' },
];

function availableSectionInputs(projectData) {
  return {
    studies: projectData.studies,
    studyProvenance: projectData.studyProvenance,
    cables: projectData.cables,
    trays: projectData.trays,
    conduits: projectData.conduits,
    ductbanks: projectData.ductbanks,
    equipment: projectData.equipment,
    loads: projectData.loads,
    routeResults: projectData.routeResults,
    pullPlans: projectData.pullPlans,
    procurement: projectData.procurement,
    costEstimate: projectData.costEstimate,
    fieldExecution: projectData.fieldExecution,
    fieldObservations: projectData.fieldObservations,
    fieldObservationQueue: projectData.fieldObservationQueue,
    deliverables: projectData.deliverables,
    drcResults: projectData.drcResults,
    drcSummary: projectData.drcRun?.summary || null,
    siteData: projectData.siteData,
    studyCaseRows: projectData.studyCaseRows,
  };
}

function assemblePackage(config, projectData) {
  const { studies, approvals, trays, cables, drcResults } = projectData;
  const studyOptions = {
    currentInputFingerprint: projectData.currentInputFingerprint || null,
    studyProvenance: projectData.studyProvenance || {},
    precomputedAssessments: projectData.studyAssessments || {},
    currentStudyContext: projectData.currentStudyContext || null,
    calculationVersion: projectData.calculationVersion || null,
    withholdIneligible: true,
    tccSettings: projectData.tccSettings || null,
    oneLine: projectData.oneLine || null,
  };

  const sectionOptions = { ...studyOptions, siteData: projectData.siteData, branchLoadings: result => branchLoadings(result, { cables }) };
  // Build per-section data for study and DRC sections
  const sectionData = {
    drc:          buildDRCSection(drcResults, projectData.drcRun),
    ...constructionSectionData(projectData),
    ...addAnswersToSections(addCasesToSections(buildStudySections(studies, approvals, sectionOptions), projectData.studiesWithCases || [], sectionOptions), projectData.studyCaseRows || []),
    ...(projectData.studyCaseRows?.length ? { studyCases: buildStudyCasesSection(projectData.studyCaseRows) } : {}),
  };

  return buildReportPackage({
    ...config,
    studyContextIndex: buildStudyContextIndex(studies, projectData.studyProvenance, studyOptions),
    currentInputFingerprint: projectData.currentInputFingerprint || null,
  }, sectionData);
}

// ---------------------------------------------------------------------------
// Base report (construction sections)
// ---------------------------------------------------------------------------

function buildBaseReport(projectData) {
  const state = getProjectState();
  const projectName = document.getElementById('rpt-project-name')?.value?.trim()
    || (state && state.name) || 'Untitled Project';
  return generateProjectReport({
    cables:      projectData.cables,
    trays:       projectData.trays,
    conduits:    projectData.conduits,
    ductbanks:   projectData.ductbanks,
    projectName,
    studies:     projectData.studies,
    approvals:   checkedReviews(projectData.approvals, projectData.studyProvenance, projectData.studyAssessments),
    routeResults: projectData.routeResults || null,
    assessHeatTraceCase: activeLifecyclePkg ? assessSnapshotHeatTraceCase : assessLiveHeatTraceCase,
  });
}

/**
 * Live project: the same freshness check the Heat Trace page applies before it
 * totals branches, so stale branches are not counted in the issued schedule.
 */
function assessLiveHeatTraceCase(caseItem) {
  return assessHeatTraceCase(caseItem, captureStudyRunContext('heatTraceSizing', {
    inputs: caseItem?.inputs,
    options: { unitSystem: caseItem?.unitSystem || 'imperial' },
  }));
}

/**
 * Lifecycle package: the snapshot is a frozen issue record, so each branch is
 * checked against its own provenance (inputs unchanged since its result was
 * calculated) rather than against the live project.
 */
function assessSnapshotHeatTraceCase(caseItem) {
  const provenance = caseItem?._provenance;
  const context = provenance
    ? { ...provenance, inputFingerprint: fingerprintStudyValue(caseItem?.inputs ?? null) }
    : null;
  return assessHeatTraceCase(caseItem, context);
}

// ---------------------------------------------------------------------------
// SheetJS cells must be scalar values. Structured validity-contract fields
// remain readable and round-trippable as JSON text in exported workbooks.
function xlsxCell(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') {
    try { return JSON.stringify(value); } catch (_) { return String(value); }
  }
  return value;
}

// Export: XLSX
// ---------------------------------------------------------------------------

function exportXLSX(pkg, baseReport) {
  if (typeof XLSX === 'undefined') {
    setStatus('XLSX library not loaded — cannot export.', 'error');
    return;
  }

  const wb = XLSX.utils.book_new();
  const sections = pkg.sections || {};

  // Cover sheet as a simple key-value sheet
  if (sections.cover) {
    const cover = sections.cover.data || {};
    const aoa = [['Field', 'Value'], ...Object.entries(cover).map(([k, v]) => [k, xlsxCell(v)])];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Cover');
  }

  // Revision history
  if (sections.revisions) {
    const rows = sections.revisions.rows || [];
    const aoa = [['Rev', 'Date', 'Description', 'By'], ...rows.map(r => [xlsxCell(r.rev), xlsxCell(r.date), xlsxCell(r.description), xlsxCell(r.by)])];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Revisions');
  }

  // Assumptions
  if (sections.assumptions) {
    const aoa = [['Assumptions / Basis of Design'], [xlsxCell(sections.assumptions.text)]];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Assumptions');
  }

  // Cable schedule
  if (sections.cables && baseReport.cables) {
    const rows = baseReport.cables.rows || [];
    const headers = ['id', 'from', 'to', 'size', 'insulation', 'ratedVoltage', 'operatingVoltage', 'lengthFt', 'routedLengthFt', 'lengthMismatch', 'raceway', 'routeStatus'];
    const aoa = [headers, ...rows.map(r => headers.map(h => xlsxCell(r[h])))];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Cables');
  }

  // Raceway fill
  if (sections.fill && baseReport.fill) {
    const { trays, conduits } = baseReport.fill;
    const headers = ['id', 'type', 'areaIn2', 'fillIn2', 'usedPct', 'limitPct', 'status', 'basis', 'note'];
    const aoa = [headers, ...[...trays, ...conduits].map(r => headers.map(h => xlsxCell(r[h])))];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Fill');
  }

  // DRC
  if (sections.drc && sections.drc.rows) {
    const headers = ['rule', 'severity', 'component', 'message', 'remediation', 'accepted'];
    const aoa = [headers, ...(sections.drc.rows || []).map(r => headers.map(h => xlsxCell(r[h])))];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'DRC');
    const coverage = [
      ['Rule', 'Title', 'Result', 'Checked', 'Not checked', 'What is missing'],
      ...(sections.drc.coverage || []).map(rule => [rule.ruleId, rule.title, DRC_RULE_STATUS_TEXT[rule.status], rule.checked, rule.notChecked, rule.note].map(xlsxCell)),
    ];
    if (coverage.length > 1) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(coverage), 'DRC Checked');
  }

  const studyIndex = Object.values(pkg.studyContextIndex || {});
  if (studyIndex.length) {
    const headers = [
      'studyKey', 'present', 'validity', 'freshness', 'eligible', 'resultStatus', 'resultStatusReason',
      'calculationVersion', 'calculationVersionStatus', 'sourceFingerprint',
      'currentInputFingerprint', 'calculatedAt', 'inputSources', 'source', 'inputSource',
      'assumptions', 'modelLimits', 'limitations', 'units', 'evidenceClass',
      'independentDerivation', 'warnings', 'studyOptions', 'provenance',
    ];
    const aoa = [headers, ...studyIndex.map(row => headers.map(header => xlsxCell(
      ({ eligible: row.eligible ? 'eligible' : 'withheld', resultStatus: row.label, resultStatusReason: row.statusReason, calculatedAt: row.runAt })[header] ?? row[header],
    )))];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'StudyIndex');
  }

  // Study sections
  const studySections = [
    { key: 'arcFlash',     headers: ['id', 'incidentEnergy', 'ppeSelection', 'boundary', 'clearingTime', 'voltage'],   sheetName: 'ArcFlash' },
    { key: 'shortCircuit', headers: ['id', 'method', 'studySource', 'i3ph_kA', 'iSlg_kA', 'iLL_kA', 'iDLG_kA', 'iDLGPhaseB_kA', 'iDLGPhaseC_kA', 'iDLGEarth_kA', 'voltage', 'validity', 'calculationStatus', 'requiredInputs', 'warnings', 'provenance', 'modelLimits', 'studyOptions', 'inputFingerprint', 'currentInputFingerprint', 'freshness', 'calculatedAt'], sheetName: 'ShortCircuit' },
    { key: 'loadFlow',     headers: ['id', 'voltagePu', 'voltageKv', 'angleDeg', 'loadKW', 'loadKVAR'],               sheetName: 'LoadFlow-Buses', rowKey: 'busRows' },
    { key: 'loadFlow',     headers: ['id', 'fromBus', 'toBus', 'flowKW', 'flowKVAR', 'loading_pct'],                 sheetName: 'LoadFlow-Branches', rowKey: 'branchRows' },
    { key: 'harmonics',    headers: ['id', 'ithd', 'vthd', 'limit', 'warning', 'calculationStatus'],                   sheetName: 'Harmonics' },
    { key: 'motorStart',   headers: ['id', 'inrushKA', 'voltageSagPct', 'accelTime', 'method', 'status'],              sheetName: 'MotorStart' },
    { key: 'voltageDrop',  headers: ['id', 'from', 'to', 'inputSource', 'path', 'dropPct', 'limitPct', 'status', 'combinedDropPct', 'combinedLimitPct', 'combinedStatus', 'recommendation', 'resultValidity', 'resultUnits', 'resultInputSources', 'resultAssumptions', 'resultModelLimits', 'resultWarnings', 'inputFingerprint'], sheetName: 'VoltageDrop' },
    { key: 'reliability',  headers: ['id', 'kw', 'critical', 'availabilityPct', 'outageHours', 'interruptionsPerYear', 'eensKwh'], sheetName: 'Reliability' },
    { key: 'quasiDynamic', headers: ['bus', 'minVm', 'maxVm', 'risk'], sheetName: 'QuasiDynamic' },
    { key: 'probabilisticLoadFlow', headers: ['bus', 'mean', 'p05', 'min', 'pUnder', 'pOver'], sheetName: 'ProbLoadFlow' },
    { key: 'contingency', headers: ['branch', 'type', 'converged', 'violations', 'status', 'transient'], sheetName: 'Contingency' },
    { key: 'voltageStability', headers: ['targetBus', 'operatingLoadMw', 'maxLoadMw', 'marginMw', 'marginPct', 'reactiveMargin'], sheetName: 'VoltageStability' },
    { key: 'frequencyScan', headers: ['order', 'frequencyHz', 'impedance', 'type', 'risk'], sheetName: 'FrequencyScan' },
    { key: 'transientStability', headers: ['status', 'clearingTime', 'maxAngle', 'cct', 'cctCycles'], sheetName: 'TransientStability' },
    { key: 'optimalPowerFlow', headers: ['unit', 'output', 'loading', 'incrementalCost', 'cost', 'limit'], sheetName: 'OptimalPowerFlow' },
    // Supplemental study sections export the columns their own headers declare.
    ...[
      { key: 'sustainability', sheetName: 'Sustainability' },
      { key: 'tccSettings', sheetName: 'TCC' },
      { key: 'hazAreaClass', sheetName: 'HazArea' },
      { key: 'insulationCoord', sheetName: 'InsulationCoord' },
      { key: 'lighting', sheetName: 'Lighting' },
      { key: 'windLoad', sheetName: 'WindLoad' },
      { key: 'seismicBracing', sheetName: 'SeismicBracing' },
      { key: 'supportSpan', sheetName: 'SupportSpan' },
      { key: 'structuralCombinations', sheetName: 'LoadCombinations' },
    ].map(entry => ({ ...entry, headers: (sections[entry.key]?.headers || []).map(header => header.key) })),
  ].map(section => ({
    ...section,
    headers: [...new Set([...section.headers, ...studyMetadataColumns()])],
  }));

  for (const { key, headers, sheetName, rowKey } of studySections) {
    const sec = sections[key];
    if (!sec || sec.empty) continue;
    const rows = sec[rowKey || 'rows'] || [];
    if (!rows.length) continue;
    const aoa = [headers, ...rows.map(r => headers.map(h => xlsxCell(r[h])))];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), sheetName);
    const others = otherCasesSheet(sec, headers, sheetName, rowKey);
    if (others) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(others.aoa.map(row => row.map(xlsxCell))), others.sheetName);
  }

  if (sections.reliability?.cutSets?.length) {
    const headers = ['order', 'failed', 'impacted', 'impactedKw', 'criticalKw', 'probability'];
    const aoa = [
      headers,
      ...sections.reliability.cutSets.map(row => headers.map(header => xlsxCell(row[header]))),
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'Reliability-CutSets');
  }

  // Heat trace branches
  if (sections.heatTrace && baseReport.heatTrace) {
    const branchRows = baseReport.heatTrace.branchSchedule?.rows || [];
    const headers = ['name', 'status', 'heatTraceCableTypeLabel', 'effectiveTraceLengthFt', 'maxCircuitLengthFt', 'selectedWPerFt', 'requiredWatts', 'voltageV', 'loadAmps'];
    const aoa = [headers, ...branchRows.map(r => headers.map(h => xlsxCell(r[h])))];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), 'HeatTrace');
  }

  // Clash Detection and Spool Sheets come from the base report, like the printed report.
  for (const { sheetName, aoa } of constructionWorkbookSheets(sections, baseReport)) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), sheetName);
  }

  const handledKeys = new Set([
    'cover', 'revisions', 'assumptions', 'cables', 'fill', 'drc', 'heatTrace', 'clashes', 'spools',
    ...studySections.map(item => item.key),
  ]);
  for (const [key, section] of Object.entries(sections)) {
    if (handledKeys.has(key) || section?.unavailable) continue;
    const aoa = sectionToAOA(section);
    if (!aoa) continue;
    const baseName = String(section.title || key).replace(/[\\/?*[\]:]/g, '').slice(0, 31) || 'Section';
    let sheetName = baseName;
    let suffix = 2;
    while (wb.SheetNames.includes(sheetName)) {
      const marker = `-${suffix++}`;
      sheetName = `${baseName.slice(0, 31 - marker.length)}${marker}`;
    }
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), sheetName);
  }

  if (wb.SheetNames.length === 0) {
    setStatus('No tabular sections selected — XLSX would be empty.', 'warn');
    return;
  }

  const date = new Date().toISOString().slice(0, 10);
  const cover = pkg.config?.coverSheet || {};
  const name  = (cover.projectName || 'report').replace(/[^a-z0-9_-]/gi, '_').toLowerCase();
  XLSX.writeFile(wb, `${name}-report-${date}.xlsx`);
  setStatus('XLSX exported.', 'success');
}

// ---------------------------------------------------------------------------
// Export: self-contained HTML
// ---------------------------------------------------------------------------

function exportHTML(pkg, baseReport) {
  const html = renderPackageWithCases(pkg, baseReport);
  if (!html) {
    setStatus('Generate the preview first.', 'warn');
    return;
  }

  const doc = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escAttr(pkg.config?.coverSheet?.projectName || 'Project Report')}</title>
<style>
  body { font-family: system-ui, sans-serif; max-width: 1100px; margin: 2rem auto; padding: 0 1rem; color: #111; }
  h1 { font-size: 1.6rem; } h2 { font-size: 1.2rem; border-bottom: 1px solid #ddd; padding-bottom: .25rem; }
  h3 { font-size: 1rem; }
  table { border-collapse: collapse; width: 100%; font-size: .85rem; }
  th, td { border: 1px solid #ccc; padding: .3rem .5rem; text-align: left; }
  th { background: #f0f0f0; font-weight: 600; }
  .badge { display: inline-block; padding: .1rem .4rem; border-radius: 3px; font-size: .75rem; font-weight: 700; }
  .badge-ok { background: #d4edda; color: #155724; }
  .badge-warn { background: #fff3cd; color: #856404; }
  .badge-error { background: #f8d7da; color: #721c24; }
  .badge-info { background: #d1ecf1; color: #0c5460; }
  .report-section { margin-bottom: 2rem; }
  .report-cover { border-bottom: 3px solid #333; padding-bottom: 1rem; margin-bottom: 2rem; }
  .report-toc-list { columns: 2; }
  .report-dl { display: grid; grid-template-columns: max-content 1fr; gap: .2rem .75rem; }
  dt { font-weight: 600; }
  .report-scroll { overflow-x: auto; }
  pre { white-space: pre-wrap; background: #f8f8f8; padding: .5rem; border-radius: 4px; }
  .report-approval { font-size: .85rem; margin: .5rem 0; }
  .report-answer { font-weight: 600; }
  .viz-badge { display: inline-block; padding: .1rem .4rem; border: 1px solid #ccc; border-radius: 3px; font-size: .75rem; }
  .viz-bars { list-style: none; padding: 0; }
  .viz-bar { display: grid; grid-template-columns: 14rem 1fr 16rem; gap: .2rem .75rem; align-items: center; margin: .5rem 0; font-size: .85rem; }
  .viz-bar__track { position: relative; height: .9rem; background: #e9edf2; }
  .viz-bar__track--missing { background: none; border: 1px dashed #888; }
  .viz-bar__fill { position: absolute; inset: 0 auto 0 0; background: #15803d; }
  .viz-bar--warn .viz-bar__fill { background: #c2690a; } .viz-bar--fail .viz-bar__fill { background: #dc2626; } .viz-bar--info .viz-bar__fill { background: #257de0; }
  .viz-bar__limit { position: absolute; top: -3px; bottom: -3px; border-left: 2px solid #111; }
  .viz-bar__note { grid-column: 2 / -1; color: #475569; }
  @media print { .report-cover { page-break-after: always; } .report-section { page-break-inside: avoid; } }
</style>
</head>
<body>
${html}
</body>
</html>`;

  const blob = new Blob([doc], { type: 'text/html' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  const date = new Date().toISOString().slice(0, 10);
  const name = (pkg.config?.coverSheet?.projectName || 'report').replace(/[^a-z0-9_-]/gi, '_').toLowerCase();
  a.download = `${name}-report-${date}.html`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 0);
  setStatus('HTML exported.', 'success');
}

// ---------------------------------------------------------------------------
// Export: JSON
// ---------------------------------------------------------------------------

function exportJSON(pkg) {
  const blob = new Blob([JSON.stringify(snapshotPackage(pkg), null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  const date = new Date().toISOString().slice(0, 10);
  a.download = `report-package-${date}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 0);
  setStatus('JSON exported.', 'success');
}

// ---------------------------------------------------------------------------
// Snapshot management
// ---------------------------------------------------------------------------

function renderSnapshotList() {
  const listEl = document.getElementById('rpt-snapshot-list');
  if (!listEl) return;

  const snaps = getReportSnapshots();
  const ids = Object.keys(snaps).sort().reverse();

  if (ids.length === 0) {
    listEl.innerHTML = '<p class="field-hint" style="font-size:.8rem;">No snapshots saved yet.</p>';
    return;
  }

  listEl.innerHTML = '';
  for (const id of ids) {
    const snap = snaps[id];
    const date = snap.generatedAt ? new Date(snap.generatedAt).toLocaleString() : id;
    const name = snap.config?.coverSheet?.projectName || 'Untitled';

    const item = document.createElement('div');
    item.className = 'rpt-snapshot-item';
    item.innerHTML = `
      <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escAttr(id)}">
        <strong>${escAttr(name)}</strong><br><small>${escAttr(date)}</small>
      </span>
      <button type="button" class="btn" data-action="load" data-id="${escAttr(id)}" title="Load snapshot">Load</button>
      <button type="button" class="btn secondary-btn" data-action="delete" data-id="${escAttr(id)}" title="Delete snapshot">&times;</button>
    `;
    listEl.appendChild(item);
  }

  listEl.querySelectorAll('button[data-action="delete"]').forEach(btn => {
    btn.addEventListener('click', () => {
      deleteReportSnapshot(btn.dataset.id);
      renderSnapshotList();
    });
  });

  listEl.querySelectorAll('button[data-action="load"]').forEach(btn => {
    btn.addEventListener('click', () => {
      const snap = getReportSnapshots()[btn.dataset.id];
      if (!snap) return;
      loadSnapshotIntoUI(snap);
    });
  });
}

function loadSnapshotIntoUI(snap) {
  const cfg = snap.config || {};

  // Apply section checkboxes
  document.querySelectorAll('input[name="rpt-section"]').forEach(cb => { cb.checked = false; });
  (cfg.sections || []).forEach(key => {
    const cb = document.getElementById(`rpt-sec-${key}`);
    if (cb) cb.checked = true;
  });

  // Fill cover fields
  const cover = cfg.coverSheet || {};
  const set = (id, val) => { const el = document.getElementById(id); if (el) el.value = val || ''; };
  set('rpt-project-name', cover.projectName);
  set('rpt-client',       cover.client);
  set('rpt-engineer',     cover.engineer);
  set('rpt-license',      cover.license);
  set('rpt-date',         cover.date);
  set('rpt-rev-number',   cover.revisionNumber);
  set('rpt-notes',        cover.notes);
  // Snapshots saved before the cover held these leave the boxes as they are.
  [['rpt-project-number', cover.projectNumber], ['rpt-site', cover.site], ['rpt-location', cover.location]]
    .forEach(([id, value]) => { if (value !== undefined) set(id, value); });

  // Revision rows
  const tbody = document.getElementById('rpt-rev-tbody');
  if (tbody) tbody.innerHTML = '';
  (cfg.revisions || []).forEach(r => addRevisionRow(r.rev, r.date, r.description, r.by));

  // Assumptions
  const assump = document.getElementById('rpt-assumptions');
  if (assump) assump.value = cfg.assumptions || '';

  setStatus('Snapshot loaded.', 'success');
}

// ---------------------------------------------------------------------------
// Main logic
// ---------------------------------------------------------------------------

let lastPkg = null;
let lastBaseReport = null;

// ---------------------------------------------------------------------------
// Lifecycle package source (Gap #71)
// ---------------------------------------------------------------------------

/** The lifecycle package whose snapshot is used as the report data source, or null for live data. */
let activeLifecyclePkg = null;

function renderLifecyclePkgSelector() {
  const select = document.getElementById('rpt-lifecycle-pkg-select');
  if (!select) return;
  const packages = getLifecyclePackages();
  const sourceRow = document.getElementById('rpt-source-row');
  if (sourceRow) sourceRow.hidden = packages.length === 0;
  select.innerHTML = '<option value="">— Live project data —</option>';
  for (const pkg of packages) {
    const date = pkg.createdAt ? pkg.createdAt.slice(0, 10) : '';
    const opt = document.createElement('option');
    opt.value = pkg.id;
    opt.textContent = `${pkg.revisionLabel} — ${pkg.status} — ${date}`;
    if (activeLifecyclePkg && activeLifecyclePkg.id === pkg.id) opt.selected = true;
    select.appendChild(opt);
  }
}

function updateLifecycleBanner() {
  const banner = document.getElementById('rpt-lifecycle-banner');
  if (!banner) return;
  if (activeLifecyclePkg) {
    const date = activeLifecyclePkg.createdAt ? activeLifecyclePkg.createdAt.slice(0, 10) : '';
    banner.textContent = [`This report shows package "${activeLifecyclePkg.revisionLabel}" (${activeLifecyclePkg.status}) as released on ${date}.`, ...packageGaps(activeLifecyclePkg)].join(' ');
    banner.hidden = false;
  } else {
    banner.textContent = '';
    banner.hidden = true;
  }
}

/** Override loadProjectData() with snapshot data when a package is selected. */
function loadProjectDataWithPackage() {
  if (!activeLifecyclePkg) return loadProjectData();
  const snap = activeLifecyclePkg.projectSnapshot || {};
  return {
    cables:    Array.isArray(snap.cables)  ? snap.cables  : [],
    trays:     Array.isArray(snap.trays)   ? snap.trays   : [],
    // The package keeps the conduits of a ductbank with the ductbank.
    conduits:  listEveryConduit({ conduits: snap.conduits || [], ductbanks: snap.ductbanks || [] }),
    ductbanks: Array.isArray(snap.ductbanks) ? snap.ductbanks : [],
    equipment: Array.isArray(snap.equipment) ? snap.equipment : getEquipment(),
    loads: Array.isArray(snap.loads) ? snap.loads : getLoads(),
    oneLine: snap.oneLine || getOneLine(),
    studies:   snap.studies   || {},
    studyProvenance: snap.studyProvenance || {},
    studyAssessments: packageStudyAssessments(snap),
    // Written down as they stood when the package was released.
    studyCaseRows: Array.isArray(snap.studyCaseRows) ? snap.studyCaseRows : [],
    approvals: snap.approvals || {},
    designBasis: snap.designBasis || getDesignBasis(),
    designGateApprovals: snap.designGateApprovals || getDesignGateApprovals(),
    designSynthesisReviewDraft: snap.designSynthesisReviewDraft ?? getItem('designSynthesisReviewDraft', null),
    tccSettings: snap.tccSettings || getItem('tccSettings', null),
    routeResults: snap.latestRouteResults || snap.routeResults || null,
    currentInputFingerprint: snap.currentInputFingerprint || '',
    pullPlans: snap.pullPlanArtifact || null,
    procurement: Array.isArray(snap.procurementRegister) ? snap.procurementRegister : [],
    costEstimate: snap.costEstimateArtifact || null,
    fieldExecution: Array.isArray(snap.fieldExecutionRecords) ? snap.fieldExecutionRecords : [],
    fieldObservations: Array.isArray(snap.fieldObservations) ? snap.fieldObservations : [],
    fieldObservationQueue: Array.isArray(snap.fieldObservationQueue) ? snap.fieldObservationQueue : [],
    deliverables: Array.isArray(snap.deliverableArtifacts) ? snap.deliverableArtifacts : [],
    drcResults: snap.drcRun?.findings || [],
    drcRun: snap.drcRun ? { summary: snap.drcRun.summary, coverage: snap.drcRun.coverage } : null,
    siteData: snap.siteData || getSiteData(),
  };
}

function currentReportReadinessDiagnostics() {
  const projectData = loadProjectDataWithPackage();
  const snap = activeLifecyclePkg?.projectSnapshot || {};
  return buildDeliverableReadinessDiagnostics({
    equipment: projectData.equipment,
    loads: projectData.loads,
    oneLine: projectData.oneLine,
    cables: projectData.cables,
    trays: projectData.trays,
    conduits: projectData.conduits,
    ductbanks: projectData.ductbanks,
    studies: projectData.studies,
    studyApprovals: projectData.approvals,
    drcResults: projectData.drcResults,
    drcSummary: projectData.drcRun?.summary || null,
    routeResults: activeLifecyclePkg
      ? snap.latestRouteResults || snap.routeResults || []
      : getItem('latestRouteResults', null),
    reportSnapshots: activeLifecyclePkg ? snap.reportSnapshots || {} : getReportSnapshots(),
    lifecyclePackages: getLifecyclePackages(),
    designBasis: projectData.designBasis,
    designGateApprovals: projectData.designGateApprovals,
    designSynthesisReviewDraft: projectData.designSynthesisReviewDraft,
    tccSettings: projectData.tccSettings,
    enforceDesignBasis: true,
    currentInputFingerprint: activeLifecyclePkg ? '' : getProjectInputFingerprint(),
    costEstimate: projectData.costEstimate,
  });
}

function currentDesignBasisReview() {
  const projectData = loadProjectDataWithPackage();
  const snap = activeLifecyclePkg?.projectSnapshot || {};
  return buildDesignBasisReview({
    designBasis: projectData.designBasis,
    designGateApprovals: projectData.designGateApprovals,
    designSynthesisReviewDraft: projectData.designSynthesisReviewDraft,
    equipment: projectData.equipment,
    loads: projectData.loads,
    oneLine: projectData.oneLine,
    cables: projectData.cables,
    trays: projectData.trays,
    conduits: projectData.conduits,
    ductbanks: projectData.ductbanks,
    studies: projectData.studies,
    studyApprovals: projectData.approvals,
    routeResults: activeLifecyclePkg ? snap.latestRouteResults || snap.routeResults || [] : getItem('latestRouteResults', null),
    tccSettings: projectData.tccSettings,
  });
}

function currentWorkflowDiagnostics() {
  const projectData = loadProjectDataWithPackage();
  const snap = activeLifecyclePkg?.projectSnapshot || {};
  return buildWorkflowCoreDiagnostics({
    ...projectData,
    reportSnapshots: activeLifecyclePkg ? snap.reportSnapshots || {} : getReportSnapshots(),
    deliverables: getLifecyclePackages(),
    routeResults: activeLifecyclePkg
      ? snap.latestRouteResults || snap.routeResults || []
      : getItem('latestRouteResults', null),
    reconcilePending: activeLifecyclePkg
      ? Boolean(snap.oneLineScheduleReconcilePending)
      : Boolean(getItem('oneLineScheduleReconcilePending', false)),
    currentInputFingerprint: activeLifecyclePkg ? '' : getProjectInputFingerprint()
  });
}

function ensureDeliverableGates(actionLabel) {
  const diagnostics = currentWorkflowDiagnostics();
  if (diagnostics.readyForDeliverables) return true;
  const blocker = diagnostics.issueBlockers[0] || diagnostics.designReview.deliverableBlockers[0];
  setStatus(`${actionLabel} blocked: ${blocker?.label || 'workflow readiness is incomplete'}. Resolve ${diagnostics.issueBlockers.length} workflow blocker(s) and ${diagnostics.designReview.deliverableBlockers.length} design basis gate(s) before issuing deliverables.`, 'warn');
  renderReportReadiness();
  return false;
}

function setActiveReportPanel(panel) {
  const layout = document.querySelector('.rpt-builder-layout');
  const configTab = document.getElementById('rpt-config-tab');
  const previewTab = document.getElementById('rpt-preview-tab');
  const next = panel === 'preview' ? 'preview' : 'config';
  if (layout) layout.dataset.activePanel = next;
  document.body.classList.toggle('rpt-preview-mode', next === 'preview');
  if (configTab) configTab.setAttribute('aria-selected', next === 'config' ? 'true' : 'false');
  if (previewTab) previewTab.setAttribute('aria-selected', next === 'preview' ? 'true' : 'false');
}

function renderReportReadiness() {
  const el = document.getElementById('rpt-deliverable-readiness');
  if (!el) return;
  const diagnostics = currentReportReadinessDiagnostics();
  const workflow = currentWorkflowDiagnostics();
  const action = diagnostics.nextAction;
  const routeCount = diagnostics.health.routeResults;
  const snapshotCount = diagnostics.health.reportSnapshots;
  const packageCount = diagnostics.health.lifecyclePackages;
  const reportInputCount = diagnostics.health.reportSections;
  const drcErrors = workflow.designRules?.errors || 0;
  const drcWarnings = workflow.designRules?.warnings || 0;
  const drcStatus = workflow.designRules?.status || 'not-checked';
  const drcTier = { failed: 'is-warning', passed: 'is-ready' }[drcStatus] || 'is-unchecked';
  const drcChecked = { incomplete: ', not fully checked', 'not-checked': ', not checked' }[drcStatus] || '';
  const cableMissing = workflow.cableDeliverables?.missingFields || 0;
  const reportContentLabel = reportInputCount > 0
    ? `${reportInputCount} report section(s) have current project content.`
    : 'No report sections have current project content yet.';
  // The words and the button name the same thing: the step that comes next by the rule of Home and the Dashboard.
  const next = workflow.nextAction;
  const blocker = workflow.issueBlockers.find(item => item.label === next?.label) || workflow.issueBlockers[0] || workflow.designReview.deliverableBlockers[0];
  const issueActionsBlocked = !workflow.readyForDeliverables;
  const blockerLabel = blocker?.label || action.label || 'Complete workflow readiness';
  const savedRoutes = activeLifecyclePkg ? routeCount : normalizeRouteResultState(getItem('latestRouteResults', null) || {}).batchResults.length;
  // Every reason at once: with one named and "3 more after it", nobody could tell how far off a print is.
  const reasons = issueActionsBlocked ? [...new Set([blocker, ...workflow.issueBlockers, ...workflow.designReview.deliverableBlockers].filter(Boolean))] : [];
  const blockerHref = globalThis.projectScopedHref?.(blocker?.href || action.href || 'workflowdashboard.html')
    || blocker?.href
    || action.href
    || 'workflowdashboard.html';
  el.classList.toggle('is-warning', action.severity === 'warning' || action.severity === 'critical');
  el.classList.toggle('is-ready', workflow.readyForDeliverables && diagnostics.ready.projectReport && routeCount > 0);
  el.innerHTML = `
    <div>
      <strong>${reportContentLabel}</strong>
      <p>Choose the sections to include, then generate a preview. Section availability is separate from issue readiness.</p>
      <p>${routeCount} route result(s)${savedRoutes > routeCount ? ` that match the project as it is now (${savedRoutes} saved, some from before a later change: run Optimal Route again)` : ''}, ${diagnostics.health.pullGroups} pull group(s), ${diagnostics.health.spoolCount} spool(s), ${snapshotCount} saved snapshot(s), and ${packageCount} release package(s).</p>
      <div class="report-readiness-tiers" aria-label="Report readiness tiers">
        <span class="report-readiness-tier ${reportInputCount > 0 ? 'is-ready' : 'is-warning'}">Data package: ${reportInputCount > 0 ? 'available' : 'missing'}</span>
        <span class="report-readiness-tier ${drcTier}">Validation: ${drcErrors} error(s), ${drcWarnings} warning(s)${drcChecked}</span>
        <span class="report-readiness-tier ${cableMissing === 0 ? 'is-ready' : 'is-warning'}">Cable fields: ${cableMissing === 0 ? 'complete' : `${cableMissing} missing`}</span>
        <span class="report-readiness-tier ${workflow.readyForDeliverables ? 'is-ready' : 'is-warning'}">Issue readiness: ${workflow.readyForDeliverables ? 'ready' : 'blocked'}</span>
      </div>
    </div>
    <div class="report-readiness-reasons">
      ${issueActionsBlocked ? `<p><strong>Printing and saving open when ${reasons.length === 1 ? 'this is' : `these ${reasons.length} are`} done. The preview works now.</strong></p>
      <ol>${reasons.map(item => `<li><b>${escAttr(item.label)}.</b> ${escAttr(item.detail || '')}</li>`).join('')}</ol>
      <a class="btn" href="${escAttr(blockerHref)}">Review blocker</a>` : `<p>Next: ${escAttr(action.label)}</p>`}
    </div>`;
  const gatedButtonIds = [
    'rpt-print-btn',
    'rpt-xlsx-btn',
    'rpt-html-btn',
    'rpt-json-btn',
    'rpt-snapshot-btn',
    'rpt-mobile-print-btn'
  ];
  gatedButtonIds.forEach(id => {
    const button = document.getElementById(id);
    if (!button) return;
    button.disabled = issueActionsBlocked;
    button.setAttribute('aria-disabled', issueActionsBlocked ? 'true' : 'false');
    if (issueActionsBlocked) {
      button.title = `Blocked: ${blockerLabel}`;
    } else {
      button.removeAttribute('title');
    }
  });
}

/**
 * Build the report from what is ticked, typed and stored now. Every file is made from a fresh one, never from an
 * earlier preview.
 * @returns {boolean} whether it was built
 */
function generatePreview() {
  try {
    setStatus('Generating…', 'info');
    const projectData = loadProjectDataWithPackage();
    const config      = buildPackageConfig();
    const pkg         = assemblePackage(config, projectData);
    const baseReport  = buildBaseReport(projectData);

    lastPkg        = pkg;
    lastBaseReport = baseReport;

    const html = renderPackageWithCases(pkg, baseReport);
    if (previewEl) {
      previewEl.innerHTML = html || '<p class="field-hint">No sections selected.</p>';
      previewEl.tabIndex = -1;
    }

    const selectedSectionCount = config.sections.length;
    const availableSections = getAvailableSections(availableSectionInputs(projectData));
    const contentSectionCount = config.sections.filter(key => availableSections.has(key)).length;
    setStatus(`Preview built — ${selectedSectionCount} section(s) selected; ${contentSectionCount} currently have project content.`, 'success');
    const generateButton = document.getElementById('rpt-generate-btn');
    if (generateButton) generateButton.textContent = 'Regenerate Preview';
    setActiveReportPanel('preview');
    document.querySelector('.rpt-view-tabs')?.scrollIntoView({ behavior: 'smooth', block: 'start', inline: 'nearest' });
    requestAnimationFrame(() => previewEl?.focus({ preventScroll: true }));
    renderReportReadiness();
    return true;
  } catch (err) {
    console.error('[projectreport] Generation failed:', err);
    setStatus('Generation failed: ' + err.message, 'error');
    return false;
  }
}

// ---------------------------------------------------------------------------
// Initialisation
// ---------------------------------------------------------------------------

document.addEventListener('DOMContentLoaded', () => {
  previewEl = document.getElementById('report-preview');
  statusEl  = document.getElementById('report-status');
  document.getElementById('rpt-config-tab')?.addEventListener('click', () => setActiveReportPanel('config'));
  document.getElementById('rpt-preview-tab')?.addEventListener('click', () => setActiveReportPanel('preview'));

  hydrateProjectMetadata();
  renderProjectInputPanel({
    container: document.querySelector('.rpt-config-panel'),
    title: 'Shared project metadata',
    summary: 'Edit these values once here; Battery, Generator Sizing, and report deliverables reuse them automatically.',
    bindings: { metadata: { sourceLabel: 'Canonical project record', sourcePath: 'projectMeta' } },
  });
  ['rpt-project-name', 'rpt-project-number', 'rpt-client', 'rpt-site', 'rpt-location', 'rpt-engineer', 'rpt-license', 'rpt-date', 'rpt-rev-number', 'rpt-notes', 'rpt-battery-runtime-hours']
    .forEach(id => document.getElementById(id)?.addEventListener('change', persistProjectMetadata));
  Object.keys(SITE_FIELD_KEYS).forEach(id => document.getElementById(id)?.addEventListener('change', persistSiteField));

  // Set default date
  const dateEl = document.getElementById('rpt-date');
  if (dateEl && !dateEl.value) dateEl.value = new Date().toISOString().slice(0, 10);

  // ── Lifecycle package selector (Gap #71) ──
  renderLifecyclePkgSelector();
  updateLifecycleBanner();

  // Pre-select a package if ?pkg=<id> is in the URL
  const urlPkgId = new URLSearchParams(window.location.search).get('pkg');
  if (urlPkgId) {
    const found = getLifecyclePackages().find(p => p.id === urlPkgId);
    if (found) {
      activeLifecyclePkg = found;
      const select = document.getElementById('rpt-lifecycle-pkg-select');
      if (select) select.value = urlPkgId;
      updateLifecycleBanner();
    }
  }

  document.getElementById('rpt-lifecycle-pkg-select')?.addEventListener('change', e => {
    const id = e.target.value;
    if (!id) {
      activeLifecyclePkg = null;
    } else {
      activeLifecyclePkg = getLifecyclePackages().find(p => p.id === id) || null;
    }
    updateLifecycleBanner();
    // Rebuild section availability for the chosen source
    const pd = loadProjectDataWithPackage();
    const avail = getAvailableSections(availableSectionInputs(pd));
    buildSectionChecks(avail);
    renderReportReadiness();
  });

  // Build section checkboxes based on available data
  const projectData = loadProjectDataWithPackage();
  const available = getAvailableSections(availableSectionInputs(projectData));
  buildSectionChecks(available);
  renderReportReadiness();

  // Default preset: ownerTurnover (all sections, scoped to available)
  applyPreset('ownerTurnover');

  // Render snapshot list
  renderSnapshotList();

  // ── Preset buttons ──
  document.getElementById('rpt-presets-row')?.addEventListener('click', e => {
    const btn = e.target.closest('[data-preset]');
    if (btn) applyPreset(btn.dataset.preset);
  });
  document.getElementById('rpt-select-available-btn')?.addEventListener('click', () => {
    document.querySelectorAll('input[name="rpt-section"][data-available="true"]').forEach(cb => {
      cb.checked = true;
    });
    setStatus('All sections with project content selected.', 'info');
  });
  document.getElementById('rpt-clear-sections-btn')?.addEventListener('click', () => {
    document.querySelectorAll('input[name="rpt-section"]').forEach(cb => {
      cb.checked = false;
    });
    setStatus('Report section selection cleared.', 'info');
  });

  // ── Add revision row ──
  document.getElementById('rpt-add-rev-btn')?.addEventListener('click', () => {
    const rev  = (document.querySelectorAll('#rpt-rev-tbody tr').length + 1).toString();
    const date = new Date().toISOString().slice(0, 10);
    addRevisionRow(rev, date, '', '');
  });

  // ── Generate preview ──
  document.getElementById('rpt-generate-btn')?.addEventListener('click', generatePreview);
  document.getElementById('rpt-mobile-generate-btn')?.addEventListener('click', generatePreview);
  document.getElementById('rpt-mobile-print-btn')?.addEventListener('click', () => document.getElementById('rpt-print-btn')?.click());

  // ── Print / PDF ──
  document.getElementById('rpt-print-btn')?.addEventListener('click', () => {
    if (!ensureDeliverableGates('Print / PDF')) return;
    if (generatePreview()) setTimeout(() => window.print(), 300);
  });

  // ── Export XLSX ──
  document.getElementById('rpt-xlsx-btn')?.addEventListener('click', () => {
    if (!ensureDeliverableGates('XLSX export')) return;
    if (generatePreview()) exportXLSX(lastPkg, lastBaseReport);
  });

  // ── Export HTML ──
  document.getElementById('rpt-html-btn')?.addEventListener('click', () => {
    if (!ensureDeliverableGates('HTML export')) return;
    if (generatePreview()) exportHTML(lastPkg, lastBaseReport);
  });

  // ── Export JSON ──
  document.getElementById('rpt-json-btn')?.addEventListener('click', () => {
    if (!ensureDeliverableGates('JSON export')) return;
    if (generatePreview()) exportJSON(lastPkg);
  });

  // ── Save snapshot ──
  document.getElementById('rpt-snapshot-btn')?.addEventListener('click', () => {
    if (!ensureDeliverableGates('Snapshot')) return;
    if (!generatePreview()) return;
    const snap = snapshotPackage(lastPkg);
    setReportSnapshot(snap.id, snap);
    upsertDeliverableArtifact(normalizeDeliverableArtifact({
      id: snap.id,
      type: 'project-report',
      title: `${snap.config?.coverSheet?.projectName || 'Project'} Report`,
      revision: snap.config?.coverSheet?.revisionNumber || '0',
      status: 'draft',
      generatedAt: snap.generatedAt,
      generatedBy: snap.config?.coverSheet?.engineer || '',
      sourceFingerprint: getProjectInputFingerprint(),
      sourcePage: 'projectreport.html',
      includedSections: snap.config?.sections || [],
      summary: {
        sections: Object.keys(snap.sections || {}).length,
      },
    }));
    renderSnapshotList();
    renderReportReadiness();
    // Open the snapshots panel
    const panel = document.getElementById('rpt-snapshots-panel');
    if (panel) panel.open = true;
    setStatus('Snapshot saved.', 'success');
  });
});
