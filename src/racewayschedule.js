import {
  READINESS_VOCABULARY,
  getContractReadinessCopy
} from "./workflowStatus.js";
import { fetchDataFile } from "./fetchUtils.mjs";
import "../site.js";
import { NOT_SET_LABEL, readSheetRow } from "../tableUtils.mjs";
import { titleWithUnit } from "./units/unitLayer.mjs";
import { headerUnit, headerWithoutUnit, importedMeasure } from "./units/unitText.mjs";
import "../ductbankTable.js";
import "../e2e-helpers.js";
import { emitAsync } from "../utils/safeEvents.mjs";
import * as dataStore from "../dataStore.mjs";
import { openModal, showAlertModal } from "./components/modal.js";
import { ensureImportedOption } from "./components/importedOption.js";
import { mountScheduleSummary } from "./components/scheduleSummaryMount.js";
import { mountCrossHighlight } from "./components/crossHighlightMount.js";
import { start as startTour } from "../tour.js";
import { parseRevit } from "./importers/revit.mjs";
import { importCadFile } from "./cadImport.js";
import { loadProjectManufacturerCatalog } from "../analysis/projectCatalog.mjs";
import {
  assignCatalogProductToRoute,
  compatibleRouteCatalogProducts,
  routeCatalogOptionLabel
} from "../analysis/routingCatalog.mjs";
import {
  applyRecordImport,
  previewRecordImport,
  summarizeRacewayWorkflow
} from "../analysis/scheduleWorkflow.mjs";
import {
  createBimIssue,
  createBimSnapshot,
  exportBimIssueExchange,
  importBimIssueExchange,
  reconcileBimSnapshot
} from "../analysis/bimReconciliation.mjs";
import { csvRow, parseDelimitedRows } from "../utils/csv.mjs";

const RACEWAY_TOUR_STEPS = [
  { selector: '#add-tray-btn',          message: 'Add a Cable Tray — enter width, depth, start/end 3D coordinates, and tray type (ladder, solid bottom, wire mesh).' },
  { selector: '#trayTable',             message: 'Each row defines one tray segment. The X1/Y1/Z1 → X2/Y2/Z2 coordinates place it in 3D space for the routing engine.' },
  { selector: '#add-conduit-btn',       message: 'Add conduits here. Conduits follow the same coordinate scheme as trays and participate in the same Dijkstra routing.' },
  { selector: '#raceway-load-samples',  message: 'Load sample raceway data to see a complete tray network with coordinates already filled in.' },
  { selector: '#export-revit-btn',      message: 'Export tray and conduit data as Revit-compatible JSON for round-trip BIM workflows.' }
];
import { createImportMergeOptions, describeImportPreview, showImportPreview } from "./components/importMergeOptions.js";
import { askBeforeLosingRows, openPracticeProject } from "./replaceWorkPrompt.js";
import { projectRacewayCounts } from "./projectRacewayCounts.js";
import { reviewRacewayDeletion } from "./components/racewayDeletionReview.js";
import { mountRacewayPlan, showTypedLength } from "./racewayPlanPanel.js";
import { createRacewayNameSync } from "./raceway-schedule/racewayNameSync.mjs";
import { repeatedDuctbankConduit } from "../analysis/projectConduits.mjs";
import { describeConduitListImport, planConduitListImport } from "./importers/conduitListImport.mjs";
import { hasUnreadableSlotGroups } from "../analysis/cableGroups.mjs";
import { downloadRevitExport } from "../exporters/revit.mjs";
import { CONDUIT_INTERNAL_AREA_IN2, cableOutsideDiameterIn, normalizeTradeSize } from "../analysis/conduitFill.mjs";
import {
  normalizeDuctbankRow,
  normalizeConduitRow,
  normalizeTrayRow,
  sampleDuctbanks,
  sampleTrays,
  sampleConduits
} from "../racewaySampleData.mjs";

const RACEWAY_READINESS_COPY = getContractReadinessCopy('racewayschedule.html');
const BIM_COORDINATION_SNAPSHOT_KEY = 'bimCoordinationSnapshot';
const BIM_COORDINATION_ISSUES_KEY = 'bimCoordinationIssues';

function downloadBimJson(payload, filename) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function downloadBimCsv(rows, filename) {
  const headers = ['status', 'type', 'schedule_or_bim_id', 'ifc_guid', 'length_delta'];
  const content = [headers, ...rows.map(row => [
    row.status,
    row.kind,
    row.id || row.bim?.id || '',
    row.sourceGuid || '',
    row.lengthDelta ?? ''
  ])].map(values => csvRow(values)).join('\n');
  const blob = new Blob([content], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function createModalField(labelText, input) {
  const label = document.createElement('label');
  label.className = 'modal-form-field';
  label.textContent = labelText;
  label.appendChild(input);
  return label;
}

function displayLength(value) {
  return Number.isFinite(value) ? value.toFixed(2) : '—';
}

function openBimCoordinationModal() {
  let snapshot = dataStore.getItem(BIM_COORDINATION_SNAPSHOT_KEY, null);
  let issues = dataStore.getItem(BIM_COORDINATION_ISSUES_KEY, []);
  issues = Array.isArray(issues) ? issues : [];

  openModal({
    title: 'BIM Coordination',
    description: 'Import an IFC or Revit JSON model as a read-only review snapshot. Raceway, equipment, and support objects remain separate from the live schedule.',
    primaryText: 'Close',
    secondaryText: null,
    defaultWidth: 'wide',
    render(body) {
      const form = document.createElement('div');
      form.className = 'modal-form';
      const modelInput = document.createElement('input');
      modelInput.type = 'file';
      modelInput.accept = '.ifc,.json';
      modelInput.id = 'bim-coordination-model-input';
      form.appendChild(createModalField('Read-only IFC / Revit model', modelInput));

      const status = document.createElement('p');
      status.id = 'bim-coordination-status';
      status.className = 'panel-info-compact';
      form.appendChild(status);

      const differenceTable = document.createElement('table');
      differenceTable.id = 'bim-coordination-differences';
      differenceTable.className = 'data-table';
      differenceTable.innerHTML = '<thead><tr><th>Status</th><th>Type</th><th>Schedule / BIM ID</th><th>IFC GUID</th><th data-base-unit="ft">Length Δ (ft)</th></tr></thead>';
      const differenceBody = document.createElement('tbody');
      differenceTable.appendChild(differenceBody);
      form.appendChild(differenceTable);

      const quantityTable = document.createElement('table');
      quantityTable.id = 'bim-coordination-quantities';
      quantityTable.className = 'data-table';
      quantityTable.innerHTML = '<thead><tr><th>Type</th><th>System</th><th>Level / Area</th><th>Schedule</th><th>BIM</th><th data-base-unit="ft">Length Δ (ft)</th></tr></thead>';
      const quantityBody = document.createElement('tbody');
      quantityTable.appendChild(quantityBody);
      form.appendChild(quantityTable);

      const issueHeading = document.createElement('h3');
      issueHeading.textContent = 'Coordination issues';
      form.appendChild(issueHeading);
      const issueTarget = document.createElement('select');
      issueTarget.id = 'bim-issue-target';
      const issueTitle = document.createElement('input');
      issueTitle.id = 'bim-issue-title';
      issueTitle.placeholder = 'Issue title';
      const issueAssignee = document.createElement('input');
      issueAssignee.id = 'bim-issue-assignee';
      issueAssignee.placeholder = 'Assignee';
      const issueComment = document.createElement('textarea');
      issueComment.id = 'bim-issue-comment';
      issueComment.placeholder = 'Comment';
      const screenshot = document.createElement('input');
      screenshot.id = 'bim-issue-screenshot';
      screenshot.placeholder = 'Screenshot URL or evidence reference (optional)';
      const createIssueBtn = document.createElement('button');
      createIssueBtn.type = 'button';
      createIssueBtn.id = 'bim-create-issue-btn';
      createIssueBtn.className = 'btn';
      createIssueBtn.textContent = 'Create issue';
      const exportIssuesBtn = document.createElement('button');
      exportIssuesBtn.type = 'button';
      exportIssuesBtn.id = 'bim-export-issues-btn';
      exportIssuesBtn.className = 'btn secondary-btn';
      exportIssuesBtn.textContent = 'Export issue exchange';
      const importIssuesInput = document.createElement('input');
      importIssuesInput.type = 'file';
      importIssuesInput.accept = '.json';
      importIssuesInput.id = 'bim-import-issues-input';
      const exportChangesBtn = document.createElement('button');
      exportChangesBtn.type = 'button';
      exportChangesBtn.id = 'bim-export-changes-btn';
      exportChangesBtn.className = 'btn secondary-btn';
      exportChangesBtn.textContent = 'Export differences CSV';
      form.append(
        createModalField('Affected route', issueTarget),
        createModalField('Title', issueTitle),
        createModalField('Assignee', issueAssignee),
        createModalField('Comment', issueComment),
        createModalField('Screenshot / evidence', screenshot),
        createIssueBtn,
        exportIssuesBtn,
        createModalField('Import issue exchange', importIssuesInput),
        exportChangesBtn
      );
      const issueList = document.createElement('div');
      issueList.id = 'bim-coordination-issues';
      form.appendChild(issueList);
      body.appendChild(form);

      let reconciliation = null;
      const persistIssues = () => dataStore.setItem(BIM_COORDINATION_ISSUES_KEY, issues);
      const appendEmptyRow = (tbody, columns, message) => {
        const row = document.createElement('tr');
        const cell = document.createElement('td');
        cell.colSpan = columns;
        cell.textContent = message;
        row.appendChild(cell);
        tbody.appendChild(row);
      };
      const refresh = () => {
        differenceBody.replaceChildren();
        quantityBody.replaceChildren();
        issueTarget.replaceChildren();
        reconciliation = snapshot
          ? reconcileBimSnapshot({ trays: dataStore.getTrays(), conduits: dataStore.getEveryConduit() }, snapshot)
          : null;
        if (!reconciliation) {
          status.textContent = 'No coordination model has been imported for this project.';
          appendEmptyRow(differenceBody, 5, 'Import an IFC or Revit JSON file to compare it with the schedule.');
          appendEmptyRow(quantityBody, 6, 'No quantity comparison is available.');
        } else {
          const summary = reconciliation.summary;
          const elementCount = snapshot.elements.length;
          status.textContent = `${elementCount} BIM element${elementCount === 1 ? '' : 's'} from ${snapshot.sourceName || 'model'}: ${summary.matched} matched, ${summary.geometry_changed} geometry changes, ${summary.schedule_only} schedule-only, ${summary.bim_only} BIM-only.`;
          reconciliation.differences.forEach(difference => {
            const row = document.createElement('tr');
            [
              difference.status.replace('_', ' '),
              difference.kind,
              difference.id || difference.bim?.id || 'Unidentified',
              difference.sourceGuid || '—',
              displayLength(difference.lengthDelta)
            ].forEach(value => {
              const cell = document.createElement('td');
              cell.textContent = value;
              row.appendChild(cell);
            });
            differenceBody.appendChild(row);
            if (difference.status !== 'matched') {
              const option = document.createElement('option');
              option.value = difference.sourceGuid || `${difference.kind}:${difference.id}`;
              option.textContent = `${difference.kind}: ${difference.id || 'Unidentified'} (${difference.status.replace('_', ' ')})`;
              issueTarget.appendChild(option);
            }
          });
          if (!differenceBody.children.length) appendEmptyRow(differenceBody, 5, 'No BIM elements are available to compare.');
          reconciliation.quantities.forEach(quantity => {
            const row = document.createElement('tr');
            [quantity.kind, quantity.system, `${quantity.level} / ${quantity.area}`, `${quantity.projectCount}`, `${quantity.bimCount}`, displayLength(quantity.lengthDelta)].forEach(value => {
              const cell = document.createElement('td');
              cell.textContent = value;
              row.appendChild(cell);
            });
            quantityBody.appendChild(row);
          });
          if (!quantityBody.children.length) appendEmptyRow(quantityBody, 6, 'No quantity comparison is available.');
        }
        if (!issueTarget.options.length) {
          const option = document.createElement('option');
          option.value = '';
          option.textContent = 'General coordination issue';
          issueTarget.appendChild(option);
        }
        issueList.replaceChildren();
        if (!issues.length) {
          const empty = document.createElement('p');
          empty.textContent = 'No saved BIM coordination issues.';
          issueList.appendChild(empty);
        } else {
          const list = document.createElement('ul');
          issues.forEach(issue => {
            const item = document.createElement('li');
            const state = document.createElement('select');
            ['open', 'in_review', 'closed'].forEach(value => {
              const option = document.createElement('option');
              option.value = value;
              option.textContent = value.replace('_', ' ');
              option.selected = value === issue.status;
              state.appendChild(option);
            });
            state.addEventListener('change', () => {
              issue.status = state.value;
              issue.updatedAt = new Date().toISOString();
              persistIssues();
            });
            const text = document.createElement('span');
            text.textContent = ` ${issue.id}: ${issue.title}${issue.assignee ? ` — ${issue.assignee}` : ''}`;
            item.append(state, text);
            list.appendChild(item);
          });
          issueList.appendChild(list);
        }
      };
      modelInput.addEventListener('change', async () => {
        const file = modelInput.files?.[0];
        if (!file) return;
        try {
          snapshot = createBimSnapshot(parseRevit(await file.text()), { sourceName: file.name });
          dataStore.setItem(BIM_COORDINATION_SNAPSHOT_KEY, snapshot);
          refresh();
        } catch (error) {
          status.textContent = `Could not read the BIM model: ${error.message || error}`;
        }
      });
      createIssueBtn.addEventListener('click', () => {
        issues.unshift(createBimIssue({
          title: issueTitle.value,
          assignee: issueAssignee.value,
          comment: issueComment.value,
          elementIds: issueTarget.value ? [issueTarget.value] : [],
          screenshot: screenshot.value
        }));
        persistIssues();
        issueTitle.value = '';
        issueAssignee.value = '';
        issueComment.value = '';
        screenshot.value = '';
        refresh();
      });
      exportIssuesBtn.addEventListener('click', () => {
        downloadBimJson(exportBimIssueExchange(issues, { sourceName: snapshot?.sourceName || '' }), 'bim-coordination-issues.json');
      });
      importIssuesInput.addEventListener('change', async () => {
        const file = importIssuesInput.files?.[0];
        if (!file) return;
        try {
          const imported = importBimIssueExchange(await file.text());
          const byId = new Map(issues.map(issue => [issue.id, issue]));
          imported.forEach(issue => byId.set(issue.id, issue));
          issues = Array.from(byId.values());
          persistIssues();
          refresh();
        } catch (error) {
          status.textContent = `Could not import the issue exchange: ${error.message || error}`;
        } finally {
          importIssuesInput.value = '';
        }
      });
      exportChangesBtn.addEventListener('click', () => {
        if (!reconciliation) return;
        downloadBimCsv(reconciliation.differences, 'bim-reconciliation-differences.csv');
      });
      refresh();
      return modelInput;
    }
  });
}

// ---- Inline E2E helpers (no external import) ----
const E2E = new URLSearchParams(location.search).has('e2e');
const DUCTBANK_ROW_SELECTOR = '#ductbankTable > tbody > tr:not(.conduit-container)';

function e2eOpenDetailsAndControls() {
  const E2E = new URLSearchParams(location.search).has('e2e');
  if (!E2E) return;
  // open <details> to reveal nested buttons
  document.querySelectorAll('details').forEach(d => {
    if(!d.classList.contains('toolbar-menu')) d.open = true;
  });
  // unhide common containers that gate buttons in E2E
  ['#settings-panel', '#controls', '#toolbar', '#sidebar'].forEach(sel => {
    const el = document.querySelector(sel);
    if (!el) return;
    el.classList?.remove('hidden','is-hidden','invisible');
    el.removeAttribute?.('hidden');
    Object.assign(el.style, { display:'block', visibility:'visible', pointerEvents:'auto', opacity:'1' });
  });
  // make import button available for tests
  const importBtn = document.getElementById('import-project-btn');
  if (importBtn) { importBtn.disabled = false; importBtn.style.display = 'inline-block'; importBtn.style.pointerEvents = 'auto'; }
}

function ensureReadyBeacon(attrName, id) {
  let el = document.getElementById(id);
  if (!el) {
    el = document.createElement('div');
    el.id = id;
    el.style.cssText = 'position:fixed;left:0;bottom:0;width:1px;height:1px;opacity:0.01;z-index:2147483647;';
    document.body.appendChild(el);
  }
  el.setAttribute(attrName, '1');
}

function setReadyWhen(selector, attrName, id, timeoutMs = 25000) {
  const start = performance.now();
  const poll = () => {
    const el = document.querySelector(selector);
    const visible = !!el && !!(el.offsetParent || el.getClientRects().length);
    if (visible) return ensureReadyBeacon(attrName, id);
    if (performance.now() - start > timeoutMs) return;
    setTimeout(poll, 50);
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', poll, { once: true });
  } else {
    poll();
  }
}


function createDirtyTracker(win = (typeof window !== 'undefined' ? window : undefined)) {
  if (!win) throw new Error('Window object required');
  let dirty = false;
  const message = 'Project is auto-saved; you can safely leave.';

  const shouldPrompt = () => dirty && !Boolean(win.autoSaveEnabled);
  const handler = e => {
    if (!shouldPrompt()) return;
    e.preventDefault();
    e.returnValue = message;
  };
  const update = () => {
    if (dirty) {
      win.addEventListener('beforeunload', handler);
    } else {
      win.removeEventListener('beforeunload', handler);
    }
  };

  return {
    markDirty() { dirty = true; update(); },
    markClean() { dirty = false; update(); },
    isDirty() { return dirty; }
  };
}


function suppressResumeIfE2E() {
  if (!E2E) return;
  // Never clear browser project storage from URL-controlled flags.
  // Do NOT auto-click resume buttons. Let tests click #resume-no-btn.
}

// Show resume modal in E2E so tests can click the No button
function forceShowResumeIfE2E() {
  const E2E = new URLSearchParams(location.search).has('e2e');
  if (!E2E) return;
  const modal = document.getElementById('resume-modal');
  const noBtn = document.getElementById('resume-no-btn');
  if (modal) {
    modal.removeAttribute('hidden');
    modal.classList.remove('hidden', 'is-hidden', 'invisible');
    modal.style.display = 'block';
    modal.style.visibility = 'visible';
    modal.style.opacity = '1';
  }
  if (noBtn) {
    noBtn.style.display = 'inline-block';
    noBtn.disabled = false;
  }
}

window.E2E = E2E;

function emitSticky(name, flagKey) {
  if (!window.__e2eFlags) window.__e2eFlags = {};
  window.__e2eFlags[flagKey] = true;
  emitAsync(name);
  if (E2E) {
    let n = 0;
    const id = setInterval(() => {
      emitAsync(name);
      if (++n >= 20) clearInterval(id);
    }, 50);
    setTimeout(() => clearInterval(id), 1500);
  }
}

function whenPresent(selector, cb, timeoutMs = 5000) {
  const start = performance.now();
  const poll = () => {
    if (document.querySelector(selector)) return cb();
    if (performance.now() - start > timeoutMs) return;
    setTimeout(poll, 50);
  };
  poll();
}

let _renderingRaceway = false;
let _wiredRacewayHandlers = false;

function clearRacewayTables() {
  ['#ductbankTable tbody', '#trayTable tbody', '#conduitTable tbody'].forEach(sel => {
    const tb = document.querySelector(sel);
    if (tb) tb.innerHTML = '';
  });
}

function wireRacewayHandlersOnce() {
  if (_wiredRacewayHandlers) return;
  _wiredRacewayHandlers = true;
  // move existing handler wiring here and ensure not duplicated
}
// Toggle per-section empty-state banners when a raceway table has no rows.
// Banners live outside <tbody>, so row-count assertions stay accurate, and the
// tables stay in the DOM so their headers keep documenting the columns.
function wireRacewayEmptyStates() {
  const specs = [
    ['#ductbankTable tbody', 'ductbank-empty-state'],
    ['#trayTable tbody', 'tray-empty-state'],
    ['#conduitTable tbody', 'conduit-empty-state']
  ];
  specs.forEach(([tbodySel, stateId]) => {
    const tbody = document.querySelector(tbodySel);
    const state = document.getElementById(stateId);
    if (!tbody || !state) return;
    const sync = () => { state.hidden = tbody.rows.length > 0; };
    new MutationObserver(sync).observe(tbody, { childList: true });
    sync();
  });
  document.querySelectorAll('.raceway-empty-state [data-empty-add]').forEach(btn => {
    btn.addEventListener('click', () => document.getElementById(btn.dataset.emptyAdd)?.click());
  });
}

suppressResumeIfE2E();
document.addEventListener('DOMContentLoaded', forceShowResumeIfE2E);
document.addEventListener('DOMContentLoaded', wireRacewayEmptyStates);
document.addEventListener('DOMContentLoaded', () => {
  mountScheduleSummary('raceways');
  mountCrossHighlight({ kind: 'raceways', tableIds: ['trayTable', 'conduitTable'], keys: ['tray_id', 'conduit_id'] });
});

checkPrereqs([{key:'cableSchedule',page:'cableschedule.html',label:'Cable Schedule'}]);

// Expose conduit specifications globally so other modules bundled into
// this file can access them after Rollup wraps everything in an IIFE. If
// the object isn't assigned to the global scope, modules like
// `ductbankTable.js` will throw a ReferenceError when they look up
// `CONDUIT_SPECS` during initialization.
const CONDUIT_SPECS = globalThis.CONDUIT_SPECS = CONDUIT_INTERNAL_AREA_IN2;

function parseSize(sz){
  if(sz.includes('-')){const[w,f]=sz.split('-');const[n,d]=f.split('/');return parseFloat(w)+parseFloat(n)/parseFloat(d);}
  if(sz.includes('/')){const[n,d]=sz.split('/');return parseFloat(n)/parseFloat(d);}
  return parseFloat(sz);
}

const CONDUIT_TYPES=Object.keys(CONDUIT_SPECS);
function tradeSizeOptions(type){
  return Object.keys(CONDUIT_SPECS[type]||{}).sort((a,b)=>parseSize(a)-parseSize(b));
}
const ALL_TRADE_SIZE_OPTIONS=Array.from(new Set(CONDUIT_TYPES.flatMap(type=>tradeSizeOptions(type)))).sort((a,b)=>parseSize(a)-parseSize(b));

const TRAY_WIDTH_OPTIONS=['2','3','4','6','8','9','12','16','18','20','24','30','36'];
const TRAY_DEPTH_OPTIONS=['2','3','4','5','6','7','8','9','10','11','12'];
const TRAY_TYPE_OPTIONS=['Ladder (50 % fill)','Solid Bottom (40 % fill)','Ventilated Channel','Solid Channel'];
const TRAY_COVER_OPTIONS=['No Cover','Ventilated Cover','Solid Cover'];
const TRAY_MATERIAL_OPTIONS=['Steel','Aluminum','Stainless Steel','Fiberglass'];
const CONDUIT_MATERIAL_OPTIONS=['Steel','Aluminum','PVC','Stainless Steel','Fiberglass'];
const RACEWAY_VIEW_PRESET_KEY = dataStore.STORAGE_KEYS.racewayScheduleViewPreset || 'racewayScheduleViewPreset';
const RACEWAY_VIEW_PRESETS = {
  basic: {
    ductbanks: ['toggle','tag','from','to','concrete_encasement'],
    trays: ['tray_id','inside_width','tray_depth','tray_type','cover_condition','material','catalog_product','allowed_cable_group'],
    conduits: ['conduit_id','type','material','trade_size','catalog_product','allowed_cable_group']
  },
  geometry: {
    ductbanks: ['toggle','tag','from','to','start_x','start_y','start_z','end_x','end_y','end_z'],
    trays: ['tray_id','start_x','start_y','start_z','end_x','end_y','end_z'],
    conduits: ['conduit_id','type','trade_size','start_x','start_y','start_z','end_x','end_y','end_z']
  },
  fill: {
    ductbanks: ['toggle','tag','concrete_encasement'],
    trays: ['tray_id','inside_width','tray_depth','tray_type','cover_condition','num_slots','slot_groups','allowed_cable_group'],
    conduits: ['conduit_id','type','trade_size','capacity','allowed_cable_group']
  },
  bim: {
    ductbanks: ['toggle','tag','from','to','concrete_encasement','start_x','start_y','start_z','end_x','end_y','end_z'],
    trays: ['tray_id','start_x','start_y','start_z','end_x','end_y','end_z','inside_width','tray_depth','tray_type','cover_condition','material','catalog_product','manufacturer','catalog_number'],
    conduits: ['conduit_id','type','material','trade_size','start_x','start_y','start_z','end_x','end_y','end_z','catalog_product','manufacturer','catalog_number']
  },
  full: null
};
const ROW_ACTION_ICONS = {
  viewBtn: 'icons/toolbar/grid.svg',
  insertBelowBtn: 'icons/toolbar/add-arrangement.svg',
  duplicateBtn: 'icons/toolbar/copy.svg',
  removeBtn: 'icons/toolbar/trash.svg'
};
const TRAY_ACTION_LABELS = {
  viewBtn: 'Open tray fill',
  insertBelowBtn: 'Insert tray row below',
  duplicateBtn: 'Duplicate tray row',
  removeBtn: 'Delete tray row'
};
const CONDUIT_ACTION_LABELS = {
  viewBtn: 'Open conduit fill',
  insertBelowBtn: 'Insert conduit row below',
  duplicateBtn: 'Duplicate conduit row',
  removeBtn: 'Delete conduit row'
};

let racewayTablesRef = null;
let activeRacewayFilter = 'all';
let activeRacewayViewPreset = 'basic';
let updateRacewayExperience = () => {};

const normalize=s=>(s||'').trim().toUpperCase();

function parseNumber(value){
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function hasCompleteGeometry(row){
  return ['start_x','start_y','start_z','end_x','end_y','end_z'].every(key => parseNumber(row?.[key]) !== null);
}

function segmentLength(row){
  if(!hasCompleteGeometry(row)) return null;
  const sx=parseNumber(row.start_x), sy=parseNumber(row.start_y), sz=parseNumber(row.start_z);
  const ex=parseNumber(row.end_x), ey=parseNumber(row.end_y), ez=parseNumber(row.end_z);
  return Math.hypot(ex-sx, ey-sy, ez-sz);
}

function isZeroLength(row){
  const length = segmentLength(row);
  return length !== null && length === 0;
}

function normalizeConduitForDuctbank(row, ductbankTag, ductbank = {}){
  const normalized = normalizeConduitRow(row || {});
  return {
    ...normalized,
    ductbankTag: normalized.ductbankTag || ductbankTag || '',
    start_x: normalized.start_x ?? ductbank.start_x ?? '',
    start_y: normalized.start_y ?? ductbank.start_y ?? '',
    start_z: normalized.start_z ?? ductbank.start_z ?? '',
    end_x: normalized.end_x ?? ductbank.end_x ?? '',
    end_y: normalized.end_y ?? ductbank.end_y ?? '',
    end_z: normalized.end_z ?? ductbank.end_z ?? ''
  };
}

function normalizeRacewaySampleSets({ ductbanks = [], trays = [], conduits = [] } = {}){
  const dbRows = (ductbanks || []).map(row => {
    const db = normalizeDuctbankRow(row);
    db.conduits = Array.isArray(row?.conduits)
      ? row.conduits.map(c => normalizeConduitForDuctbank(c, db.tag, db))
      : [];
    db.expanded = row?.expanded ?? false;
    return db;
  });
  const trayRows = (trays || []).map(normalizeTrayRow);
  const standaloneConduits = [];
  const allConduits = [];
  const dbByTag = new Map(dbRows.map(db => [normalize(db.tag), db]));

  (conduits || []).map(normalizeConduitRow).forEach(conduit => {
    const tag = normalize(conduit.ductbankTag || conduit.ductbank_tag || conduit.ductbank);
    const targetDb = tag ? dbByTag.get(tag) : null;
    if (targetDb) {
      const embedded = normalizeConduitForDuctbank(conduit, targetDb.tag, targetDb);
      targetDb.conduits = targetDb.conduits || [];
      const exists = targetDb.conduits.some(existing => normalize(existing.conduit_id) === normalize(embedded.conduit_id));
      if(!exists) targetDb.conduits.push(embedded);
      if(!allConduits.some(existing => normalize(existing.conduit_id) === normalize(embedded.conduit_id))) allConduits.push(embedded);
    } else {
      standaloneConduits.push(conduit);
      if(!allConduits.some(existing => normalize(existing.conduit_id) === normalize(conduit.conduit_id))) allConduits.push(conduit);
    }
  });

  dbRows.forEach(db => {
    (db.conduits || []).forEach(conduit => {
      if (!allConduits.some(existing => normalize(existing.conduit_id) === normalize(conduit.conduit_id))) allConduits.push(conduit);
    });
  });

  return { ductbanks: dbRows, trays: trayRows, standaloneConduits, allConduits };
}

function ensureDuctbankRows(){
  const tbody=document.querySelector('#ductbankTable tbody');
  if(!tbody) return;
  // Move any rows directly under the table into the tbody and tag them
  document.querySelectorAll('#ductbankTable > tr').forEach(tr=>{
    tr.classList.add('ductbank-row');
    tbody.appendChild(tr);
  });
  Array.from(tbody.children).forEach(tr=>{
    if(tr.tagName !== 'TR') return;
    tr.classList.toggle('ductbank-row', !tr.classList.contains('conduit-container'));
  });
  Array.from(tbody.children)
    .filter(tr=>tr.classList.contains('conduit-container'))
    .forEach(tr=>tr.querySelectorAll('tr.ductbank-row').forEach(row=>row.classList.remove('ductbank-row')));
}

function getDuctbankRows(){
  return Array.from(document.querySelectorAll(DUCTBANK_ROW_SELECTOR));
}

async function renderRacewaySamples({ ductbanks = [], trays = [], conduits = [] }) {
  if (_renderingRaceway) return;
  _renderingRaceway = true;
  try {
    const normalized = normalizeRacewaySampleSets({ ductbanks, trays, conduits });
    try {
      dataStore.setDuctbanks(normalized.ductbanks);
      dataStore.setTrays(normalized.trays);
      dataStore.setConduits(normalized.standaloneConduits);
    } catch(e) {
      console.error('Failed to store raceway sample data', e);
    }
    if (racewayTablesRef?.ductbanks?.setData) {
      await racewayTablesRef.ductbanks.setData(normalized.ductbanks);
    } else if (typeof window.loadDuctbanks === 'function') {
      window.loadDuctbanks();
    }
    if (racewayTablesRef?.trays?.setData) racewayTablesRef.trays.setData(normalized.trays);
    if (racewayTablesRef?.conduits?.setData) racewayTablesRef.conduits.setData(normalized.standaloneConduits);
    ensureDuctbankRows();
    updateRacewayExperience();
    const rendered = getDuctbankRows().length;
    console.assert(rendered === normalized.ductbanks.length,
      `Assertion failed: Ductbank table rendered ${rendered} rows for ${normalized.ductbanks.length} samples`);
    wireRacewayHandlersOnce();
    emitSticky('samples-loaded', 'samplesLoaded');
  } finally {
    _renderingRaceway = false;
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  async function ensureTableUtils() {
    if (!globalThis.TableUtils) await import('../tableUtils.mjs');
  }
  await ensureTableUtils();
  const tableLoadState = { ductbanks: false, trays: false, conduits: false };
  const resetTableLoadState = () => {
    tableLoadState.ductbanks = false;
    tableLoadState.trays = false;
    tableLoadState.conduits = false;
  };
  const checkSamplesLoaded = () => {
    if (tableLoadState.ductbanks && tableLoadState.trays && tableLoadState.conduits) {
      requestAnimationFrame(() => requestAnimationFrame(() => emitSticky('samples-loaded', 'samplesLoaded')));
    }
  };
  resetTableLoadState();
  const projectId = window.currentProjectId;
  dataStore.openProject(projectId);
  // Save only this tab's own edits: another tab's change may belong to a
  // different project now held in the shared working copy.
  const save = (_value, meta) => {
    if (!dataStore.isRemoteChange(meta)) dataStore.saveProject(projectId);
  };
  [dataStore.STORAGE_KEYS.ductbanks, dataStore.STORAGE_KEYS.trays, dataStore.STORAGE_KEYS.conduits].forEach(k => dataStore.on(k, save));
  initSettings();
  initDarkMode();
  initCompactMode();
  initHelpModal('help-btn','help-modal','close-help-btn');
  initHelpModal('ductbank-help-btn','ductbank-help-modal');
  initHelpModal('tray-help-btn','tray-help-modal');
  initHelpModal('conduit-help-btn','conduit-help-modal');
  initNavToggle();

  const selectBtn=document.getElementById('select-raceway-btn') || document.createElement('button');
  if(!selectBtn.id) {
    selectBtn.id='select-raceway-btn';
    selectBtn.textContent='Select Raceway';
    document.getElementById('raceway-more-actions')?.appendChild(selectBtn);
  }
  const racewaySelect=document.createElement('select');
  racewaySelect.multiple=true;
  racewaySelect.style.display='none';
  document.body.appendChild(racewaySelect);

  function loadRacewayOptions(){
    const ids=new Set();
    try{ dataStore.getTrays().forEach(t=>{ if(t.tray_id) ids.add(t.tray_id); }); }catch(e){ console.warn('loadRacewayOptions: failed to read trays', e); }
    try{ dataStore.getConduits().forEach(c=>{ const id=c.tray_id||c.conduit_id; if(id) ids.add(id); }); }catch(e){ console.warn('loadRacewayOptions: failed to read conduits', e); }
    racewaySelect.innerHTML='';
    Array.from(ids).forEach(id=>{const o=document.createElement('option');o.value=id;o.textContent=id;racewaySelect.appendChild(o);});
  }

  selectBtn.addEventListener('click',()=>{
    loadRacewayOptions();
    TableUtils.showRacewayModal(racewaySelect,selectBtn);
  });
  const tables={};
  let routeCatalogProducts = [];
  const routeCatalogByLabel = new Map();

  function routeDataForRow(tr) {
    return Object.fromEntries(Array.from(tr?.querySelectorAll?.('[name]') || []).map(field => [field.name, field.value]));
  }

  function routeCatalogLabels(routeKind, route) {
    return compatibleRouteCatalogProducts(routeCatalogProducts, route, routeKind).map((product) => {
      const label = routeCatalogOptionLabel(product);
      routeCatalogByLabel.set(`${routeKind}:${label}`, product);
      return label;
    });
  }

  function writeRouteCatalogAssignment(tr, route) {
    Object.entries(route).forEach(([key, value]) => {
      const field = tr?.querySelector?.(`[name="${key}"]`);
      ensureImportedOption(field, value);
      if (field && value !== undefined && value !== null) field.value = String(value);
    });
  }

  function applyRouteCatalogSelection(routeKind, field, tr) {
    const selected = routeCatalogByLabel.get(`${routeKind}:${field.value}`);
    if (!selected) return;
    const result = assignCatalogProductToRoute(routeDataForRow(tr), selected, routeKind);
    if (!result.valid) {
      showAlertModal('Catalog Product Not Compatible', result.error);
      field.value = '';
      return;
    }
    writeRouteCatalogAssignment(tr, result.route);
    handleChange();
  }

  function routeCatalogColumns(routeKind) {
    return [
      {
        key: 'catalog_product',
        label: 'Approved Catalog Product',
        type: 'text',
        placeholder: 'Choose an approved compatible product',
        datalist: (tr) => routeCatalogLabels(routeKind, routeDataForRow(tr)),
        onChange: (field, tr) => applyRouteCatalogSelection(routeKind, field, tr)
      },
      { key: 'catalog_identity', label: 'Catalog Identity', type: 'text', readOnly: true },
      { key: 'manufacturer', label: 'Manufacturer', type: 'text', readOnly: true },
      { key: 'catalog_number', label: 'Catalog Number', type: 'text', readOnly: true },
      { key: 'approved_part', label: 'Approved Part', type: 'text', readOnly: true },
      { key: 'catalog_source', label: 'Catalog Source', type: 'text', readOnly: true },
      { key: 'catalog_last_verified', label: 'Catalog Last Verified', type: 'text', readOnly: true },
      { key: 'catalog_datasheet_url', label: 'Catalog Datasheet URL', type: 'text', readOnly: true },
      { key: 'catalog_approval_status', label: 'Catalog Approval Status', type: 'text', readOnly: true }
    ];
  }

  async function loadRouteCatalogChoices() {
    try {
      routeCatalogProducts = await loadProjectManufacturerCatalog();
      [tables.trays, tables.conduits].forEach((table) => {
        if (!table?.getData || !table?.setData) return;
        table.setData(table.getData());
      });
    } catch (error) {
      console.warn('Approved routing catalog choices could not be loaded.', error);
    }
  }

  function assertTablesReady(){
    for(const [name,t] of Object.entries(tables)){
      if(!t || typeof t.setData !== 'function'){
        console.error(`Table '${name}' not initialized`);
        showAlertModal('Initialization Error', 'Raceway tables not initialized. See console.');
        return false;
      }
    }
    return true;
  }
  function cablesForRaceway(id){
    try{
      const arr=dataStore.getCables();
      if(!arr) return [];
      return arr
        .filter(c=>{
          let ids=c.raceway_ids;
          if(typeof ids==='string') ids=ids.split(',').map(s=>s.trim()).filter(Boolean);
          return Array.isArray(ids)&&ids.includes(id);
        })
        .map(c=>{
          const val=cableOutsideDiameterIn(c)??undefined;
          return {
            ...c,
            cable_od:val,
            OD:c.OD??val,
            od:c.od??val,
            diameter:c.diameter??val,
            rating:c.rating??c.cable_rating,
            voltage:c.voltage??c.operating_voltage,
            circuitGroup:c.circuitGroup??c.circuit_group,
            zone:c.zone??c.cable_zone
          };
        });
    }catch(e){
      // Non-critical: returns [] as a safe fallback so the UI can still render
      console.warn('Failed to load cables for',id,e);return[];
    }
  }
  const dirty = createDirtyTracker();
  const markSaved = () => dirty.markClean();
  const markUnsaved = () => dirty.markDirty();
  const TABLE_AUTOSAVE_DELAY_MS = 150;
  let tableAutosaveTimer = null;
  let tableAutosavePending = false;

  function canAutosaveTable(table) {
    if (!table?.tbody || !Array.isArray(table.columns)) return false;
    const requiredCellCount = table.columns.length + (table.colOffset || 0);
    return Array.from(table.tbody.rows).every(row => row.cells.length >= requiredCellCount);
  }

  function flushRacewayTableAutosave() {
    if (!tableAutosavePending) return;
    if (tableAutosaveTimer) {
      clearTimeout(tableAutosaveTimer);
      tableAutosaveTimer = null;
    }
    tableAutosavePending = false;
    try {
      if (canAutosaveTable(tables.trays)) {
        tables.trays.save();
      }
      if (canAutosaveTable(tables.conduits)) {
        tables.conduits.save();
        persistAllConduits();
      }
      markSaved();
    } catch (e) {
      console.error('Failed to auto-save raceway table data', e);
    }
  }

  function scheduleRacewayTableAutosave() {
    if (tableAutosaveTimer) clearTimeout(tableAutosaveTimer);
    tableAutosavePending = true;
    tableAutosaveTimer = setTimeout(flushRacewayTableAutosave, TABLE_AUTOSAVE_DELAY_MS);
  }

  let settleRacewayNames = () => {};
  let importInProgress = false;
  let importType = null;
  const handleChange = () => {
    markUnsaved();
    scheduleRacewayTableAutosave();
    updateRacewayExperience();
    if (importInProgress) {
      importInProgress = false;
      if (importType === 'trays') emitSticky('imports-ready-trays', 'importsReadyTrays');
      if (importType === 'cables') emitSticky('imports-ready-cables', 'importsReadyCables');
      importType = null;
      emitAsync('imports-ready');
    }
  };

  const flushBeforeLeaving = () => {
    settleRacewayNames();
    flushRacewayTableAutosave();
  };
  window.addEventListener('pagehide', flushBeforeLeaving);
  window.addEventListener('beforeunload', flushBeforeLeaving);

  ['import-tray-xlsx-input','import-conduit-xlsx-input'].forEach(id => {
    document.getElementById(id)?.addEventListener('change', () => {
      importInProgress = true;
      importType = id === 'import-tray-xlsx-input' ? 'trays' : 'cables';
    });
  });

  const importCadInput = document.getElementById('import-cad-input');
  if (importCadInput) {
    importCadInput.addEventListener('change', async e => {
      const file = e.target.files[0];
      e.target.value='';
      if (!file) return;
      // Store the edits still waiting, so the import compares with them.
      flushBeforeLeaving();
      if (!await importCadFile(file, (cadFile, options) => dataStore.importFromCad(cadFile, options))) return;
      // The tables still show the rows from before the import, and their next
      // autosave would write those back.
      window.location.reload();
    });
  }

  if(typeof initDuctbankTable==='function'){
    initDuctbankTable();
    const dbTable=document.getElementById('ductbankTable');
    if(dbTable){
      dbTable.addEventListener('input',()=>{markUnsaved();scheduleRacewayTableAutosave();});
      dbTable.addEventListener('click',e=>{if(e.target.tagName==='BUTTON'&&(['Add Conduit','Delete'].includes(e.target.textContent))) markUnsaved();});
    }
    ['add-ductbank-btn','delete-ductbank-btn'].forEach(id=>{const el=document.getElementById(id);if(el) el.addEventListener('click',markUnsaved);});
    const importDb=document.getElementById('import-ductbank-xlsx-input');
    if(importDb) importDb.addEventListener('change',markUnsaved);
    ['save-ductbank-btn','load-ductbank-btn','export-ductbank-xlsx-btn'].forEach(id=>{const el=document.getElementById(id);if(el) el.addEventListener('click',markSaved);});
    tables.ductbanks={
      async setData(rows){
        try{dataStore.setDuctbanks(rows);}catch(e){console.error('Failed to set ductbank data',e);}
        // Ensure ductbank table is initialized before loading
        if(!document.querySelector('#ductbankTable tbody')){
          window.initDuctbankTable?.();
        }
        if(typeof window.loadDuctbanks==='function') window.loadDuctbanks();
        ensureDuctbankRows();
        const rendered=getDuctbankRows().length;
        console.assert(rendered===rows.length && rendered>0,
          `Ductbank table rendered ${rendered} rows for ${rows.length} samples`);
        tableLoadState.ductbanks = true;
        checkSamplesLoaded();
      },
      getData(){try{return window.getDuctbanks?window.getDuctbanks():[];}catch{return[];}},
      getDataCount(){return this.getData().length;}
    };
  }

  const trayColumns=[
    {key:'tray_id',label:'Tray ID',type:'text',validate:['required']},
    {key:'start_x',label:'Start X',type:'number',baseUnit:'ft',validate:['required','numeric']},
    {key:'start_y',label:'Start Y',type:'number',baseUnit:'ft',validate:['required','numeric']},
    {key:'start_z',label:'Start Z',type:'number',baseUnit:'ft',validate:['required','numeric']},
    {key:'end_x',label:'End X',type:'number',baseUnit:'ft',validate:['required','numeric']},
    {key:'end_y',label:'End Y',type:'number',baseUnit:'ft',validate:['required','numeric']},
    {key:'end_z',label:'End Z',type:'number',baseUnit:'ft',validate:['required','numeric']},
    {key:'inside_width',label:'Inside Width (in)',baseUnit:'in',type:'select',options:TRAY_WIDTH_OPTIONS,validate:['required']},
    {key:'tray_depth',label:'Tray Depth (in)',baseUnit:'in',type:'select',options:TRAY_DEPTH_OPTIONS,validate:['required']},
    {key:'tray_type',label:'Tray Type',type:'select',options:TRAY_TYPE_OPTIONS,validate:['required']},
    {key:'cover_condition',label:'Cover',type:'select',options:TRAY_COVER_OPTIONS,tooltip:'Cover condition used by wind load calculations. Solid covers are treated as flat-plate wind surfaces.'},
    {key:'material',label:'Material',type:'select',options:TRAY_MATERIAL_OPTIONS,tooltip:'Raceway material used by procurement, BIM export, and tray hardware BOM outputs.'},
    {key:'num_slots',label:'Slots',type:'number',tooltip:'Number of longitudinal compartments (divider strips). Fill capacity is divided equally among slots. Default: 1 (single undivided tray).'},
    {key:'slot_groups',label:'Slot Groups (JSON)',type:'text',tooltip:'Optional JSON mapping slot index (0-based) to cable group name. Example: {"0":"power","1":"instrument"}. Leave blank for an undivided tray.'},
    ...routeCatalogColumns('tray'),
    {key:'allowed_cable_group',label:'Allowed Group',type:'text'}
  ];
  const trayTable=TableUtils.createTable({
    tableId:'trayTable',
    storageKey:TableUtils.STORAGE_KEYS.trays,
    addRowBtnId:null,
    saveBtnId:'save-tray-btn',
    loadBtnId:'load-tray-btn',
    clearFiltersBtnId:'clear-tray-filters-btn',
    exportBtnId:'export-tray-xlsx-btn',
    importInputId:'import-tray-xlsx-input',
    importBtnId:'import-tray-xlsx-btn',
    deleteAllBtnId:'delete-tray-btn',
    columns:trayColumns,
    showActionColumn:false,
    enableContextMenu:true,
    contextMenuViewLabel:'Open Tray Fill',
    actionButtonIcons:ROW_ACTION_ICONS,
    actionButtonLabels:TRAY_ACTION_LABELS,
    onChange:handleChange,
    onSave:markSaved,
    rowCountId:'tray-row-count',
    beforeDelete:({records,type})=>reviewRacewayDeletion(racewayNameSync.namesOf('tray',records),dataStore.getProjectEntityDeletionImpact,{all:type==='all'}),
    onView:(row)=>{
      try{
        trayTable.save();
        const tray={tray_id:row.tray_id,width:parseFloat(row.inside_width),height:parseFloat(row.tray_depth),tray_type:row.tray_type||'',cover_condition:row.cover_condition||'',material:row.material||'',allowed_cable_group:row.allowed_cable_group,num_slots:Math.max(1,parseInt(row.num_slots)||1),slot_groups:row.slot_groups||null};
        const cables=cablesForRaceway(row.tray_id);
        dataStore.setItem('trayFillData',{tray,cables});
      }catch(e){console.error('Failed to store tray fill data',e);}
      window.location.href='cabletrayfill.html';
    }
  });
  const setTrayTableData=trayTable.setData.bind(trayTable);
  trayTable.setData=function(rows){
    setTrayTableData(rows||[]);
    tableLoadState.trays = true;
    checkSamplesLoaded();
  };
  trayTable.getDataCount=function(){return this.getData().length;};
  tables.trays=trayTable;

  function downloadTrayTemplate(){
    if(typeof XLSX === 'undefined' || !XLSX?.utils?.aoa_to_sheet || !XLSX?.writeFile){
      showAlertModal('Template Export Unavailable', 'Spreadsheet template generation needs XLSX runtime. Use the visible tray table headers as the import guide for now.');
      return;
    }
    const headers = trayColumns.map(column => column.key);
    const workbook = XLSX.utils.book_new();
    const worksheet = XLSX.utils.aoa_to_sheet([headers]);
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Trays');
    XLSX.writeFile(workbook, 'tray-schedule-template.xlsx');
  }

  document.getElementById('download-trays-template-btn')?.addEventListener('click', downloadTrayTemplate);

  // Offer the sizes of the chosen type. A size it also comes in stays; any other has to be chosen again.
  function offerTradeSizes(typeSelect,tr){
    const sizeSelect=tr.querySelector('select[name="trade_size"]');
    if(!sizeSelect) return;
    const sizes=tradeSizeOptions(typeSelect.value);
    const current=normalizeTradeSize(sizeSelect.value,typeSelect.value);
    sizeSelect.innerHTML='';
    ['',...sizes].forEach(size=>{
      const option=document.createElement('option');
      option.value=size;
      option.textContent=size||NOT_SET_LABEL;
      sizeSelect.appendChild(option);
    });
    sizeSelect.value=sizes.includes(current)?current:'';
  }

  const conduitColumns=[
    {key:'conduit_id',label:'Conduit ID',type:'text',validate:['required']},
    {key:'type',label:'Type',type:'select',options:CONDUIT_TYPES,validate:['required'],onChange:offerTradeSizes},
    {key:'material',label:'Material',type:'select',options:CONDUIT_MATERIAL_OPTIONS,tooltip:'Raceway material used by procurement and BIM export outputs.'},
    {key:'trade_size',label:'Trade Size',type:'select',options:(tr)=>tradeSizeOptions(tr.querySelector('select[name="type"]').value),validate:['required']},
    {key:'start_x',label:'Start X',type:'number',baseUnit:'ft',validate:['required','numeric']},
    {key:'start_y',label:'Start Y',type:'number',baseUnit:'ft',validate:['required','numeric']},
    {key:'start_z',label:'Start Z',type:'number',baseUnit:'ft',validate:['required','numeric']},
    {key:'end_x',label:'End X',type:'number',baseUnit:'ft',validate:['required','numeric']},
    {key:'end_y',label:'End Y',type:'number',baseUnit:'ft',validate:['required','numeric']},
    {key:'end_z',label:'End Z',type:'number',baseUnit:'ft',validate:['required','numeric']},
    {key:'capacity',label:'Capacity',type:'number',validate:['numeric']},
    ...routeCatalogColumns('conduit'),
    {key:'allowed_cable_group',label:'Allowed Group',type:'text'}
  ];
  const conduitTable=TableUtils.createTable({
    tableId:'conduitTable',
    storageKey:TableUtils.STORAGE_KEYS.conduits,
    addRowBtnId:null,
    saveBtnId:'save-conduit-btn',
    loadBtnId:'load-conduit-btn',
    clearFiltersBtnId:'clear-conduit-filters-btn',
    exportBtnId:'export-conduit-xlsx-btn',
    importInputId:'import-conduit-xlsx-input',
    importBtnId:'import-conduit-xlsx-btn',
    deleteAllBtnId:'delete-conduit-btn',
    columns:conduitColumns,
    showActionColumn:false,
    enableContextMenu:true,
    contextMenuViewLabel:'Open Conduit Fill',
    actionButtonIcons:ROW_ACTION_ICONS,
    actionButtonLabels:CONDUIT_ACTION_LABELS,
    onChange:handleChange,
    onSave:()=>{markSaved();persistAllConduits();},
    rowCountId:'conduit-row-count',
    beforeDelete:({records,type})=>reviewRacewayDeletion(racewayNameSync.namesOf('conduit',records),dataStore.getProjectEntityDeletionImpact,{all:type==='all'}),
    onView:(row)=>{
      try{
        const cables=cablesForRaceway(row.conduit_id);
        dataStore.setItem('conduitFillData',{type:row.type,material:row.material||'',tradeSize:row.trade_size,cables});
      }catch(e){console.error('Failed to store conduit fill data',e);}
      window.location.href='conduitfill.html';
    }
  });
  const setConduitTableData=conduitTable.setData.bind(conduitTable);
  conduitTable.setData=function(rows){
    setConduitTableData(rows||[]);
    tableLoadState.conduits = true;
    checkSamplesLoaded();
  };
  conduitTable.getDataCount=function(){return this.getData().length;};
  tables.conduits=conduitTable;
  racewayTablesRef = tables;
  loadRouteCatalogChoices();
  wireRacewayImportPreview(trayTable, trayColumns, {
    label: 'Tray Schedule',
    identityFields: ['tray_id', 'trayId', 'id', 'tag', 'ref'],
    aliases: {
      trayid: 'tray_id',
      id: 'tray_id',
      width: 'inside_width',
      insidewidth: 'inside_width',
      depth: 'tray_depth',
      traydepth: 'tray_depth',
      type: 'tray_type',
      traytype: 'tray_type',
      cover: 'cover_condition',
      material: 'material'
    }
  });
  wireRacewayImportPreview(conduitTable, conduitColumns, {
    label: 'Conduit Schedule',
    identityFields: ['conduit_id', 'conduitId', 'tray_id', 'trayId', 'id', 'tag', 'ref'],
    aliases: {
      conduitid: 'conduit_id',
      id: 'conduit_id',
      conduittype: 'type',
      type: 'type',
      tradesize: 'trade_size',
      size: 'trade_size',
      material: 'material'
    }
  });
  // Fill in what the list knows of a conduit and its ductbank does not. Earlier
  // versions listed such a conduit twice, and its second copy could be edited.
  // The row on screen already has defaults where the ductbank stores nothing.
  function takeListedValues(conduit,stored,listed){
    const same=(a,b)=>String(a??'').trim()===String(b??'').trim()||(String(a??'').trim()!==''&&Number(a)===Number(b));
    const differs=[];
    let taken=false;
    Object.entries(listed).forEach(([field,value])=>{
      if(['id','tray_id','ductbankTag','ductbank_tag','conduit_id'].includes(field)||field.startsWith('_')) return;
      if(String(value??'').trim()===''||same(conduit[field],value)) return;
      if(String(stored[field]??'').trim()===''){
        conduit[field]=value;
        taken=true;
      }else differs.push(`${conduitColumns.find(column=>column.key===field)?.label||field} ${value}`);
    });
    return {taken,differs};
  }

  // A ductbank holds its own conduits and the project's conduit list holds the
  // others. Older projects list the ductbanks' conduits too: they show in the
  // ductbank's row, and the next save of the list leaves them out.
  function showStoredConduits(){
    const ductbanks = tables.ductbanks?.getData?.() || [];
    const byTag = new Map(ductbanks.map(db => [normalize(db.tag), db]));
    const standalone = [];
    const storedDuctbanks = dataStore.getDuctbanks();
    const otherCopies = [];
    let moved = false;
    dataStore.getConduits().forEach(conduit => {
      const parent = normalize(conduit.ductbankTag || conduit.ductbank_tag);
      // A row that names no ductbank and repeats one of its conduits exactly is that conduit.
      const target = parent ? byTag.get(parent) : repeatedDuctbankConduit(conduit, ductbanks)?.ductbank;
      if(!target){
        standalone.push(conduit);
        return;
      }
      target.conduits = target.conduits || [];
      const sameConduit = existing => normalize(existing.conduit_id) === normalize(conduit.conduit_id);
      const shown = target.conduits.find(sameConduit);
      if(shown){
        const stored = storedDuctbanks.find(db => normalize(db.tag) === normalize(target.tag))?.conduits?.find(sameConduit) || {};
        const {taken, differs} = takeListedValues(shown, stored, conduit);
        moved = moved || taken;
        if(differs.length) otherCopies.push(`${conduit.conduit_id} in ${target.tag}: ${differs.join(', ')}`);
        return;
      }
      target.conduits.push({ ...conduit, ductbankTag: target.tag });
      moved = true;
    });
    conduitTable.setData(standalone);
    if(otherCopies.length){
      showAlertModal('Conduits Stored Twice', `An earlier version stored these ductbank conduits twice, with different values. The page uses the values stored with the ductbank. The other copy had: ${otherCopies.join('; ')}. Change the ductbank row if those are the right ones.`);
    }
    if(!moved) return;
    dataStore.setDuctbanks(ductbanks);
    tables.ductbanks.setData?.(ductbanks);
    dataStore.setConduits(standalone);
  }
  conduitTable.load=showStoredConduits;
  conduitTable.save=function(){
    this.validateAll();
    persistAllConduits();
  };
  showStoredConduits();
  document.addEventListener('ctr:ductbanks-saved',persistAllConduits);

  const racewayNameSync=createRacewayNameSync({
    trayTable,
    conduitTable,
    getDuctbanks:()=>tables.ductbanks?.getData?.() || [],
    saveDuctbanks:()=>window.saveDuctbanks?.({rerender:false}),
    renameInCables:dataStore.renameRacewaysInCables,
    onRenamed:({renames,cables})=>{
      scheduleRacewayTableAutosave();
      flushRacewayTableAutosave();
      if(!cables) return;
      dataStore.saveProject(projectId);
      const change=renames.length===1 ? `${renames[0].from.id} is now ${renames[0].to.id}` : `${renames.length} raceway IDs changed`;
      showToast(`${change}: ${cables} cable${cables===1?'':'s'} updated.`);
    }
  });
  settleRacewayNames=()=>{racewayNameSync.settle();};
  // Cables follow an ID once its cell is left, not while it is being typed.
  const isRacewayIdField=field=>field?.tagName==='INPUT'&&(field.closest('#ductbankTable')||['tray_id','conduit_id'].includes(field.name));
  ['trayTable','conduitTable','ductbankTable'].forEach(id=>{
    const element=document.getElementById(id);
    element?.addEventListener('focusin',e=>{if(isRacewayIdField(e.target)) racewayNameSync.observe();});
    element?.addEventListener('change',e=>{if(isRacewayIdField(e.target)) racewayNameSync.settle();});
  });
  ['load-tray-btn','load-conduit-btn','load-ductbank-btn'].forEach(id=>{
    document.getElementById(id)?.addEventListener('click',()=>racewayNameSync.reset());
  });

  if(typeof window.saveDuctbanks==='function'){
    const origSave=window.saveDuctbanks;
    window.saveDuctbanks=options=>{origSave(options);persistAllConduits();};
  }

  function showToast(msg,type='success'){
    const t=document.getElementById('toast');
    if(!t)return; t.textContent=msg;
    t.className='toast '+(type==='error'?'toast-error':'toast-success');
    requestAnimationFrame(()=>t.classList.add('show'));
    setTimeout(()=>t.classList.remove('show'),4000);
  }

  async function onRacewayLoadSamples(){
    if(!assertTablesReady()) return;
    console.time('raceway:loadSamples');
    try{
      let ductbanks=[],trays=[],conduits=[];
      const sampleData=await fetchDataFile('examples/sampleRaceways.json', null);
      if(sampleData){
        ({ductbanks=[],trays=[],conduits=[]}=sampleData);
      }else{
        ductbanks=sampleDuctbanks;
        trays=sampleTrays;
        conduits=sampleConduits;
      }
      const normalized = normalizeRacewaySampleSets({ ductbanks, trays, conduits });
      flushBeforeLeaving();
      const answer = await askBeforeLosingRows({
        rows: projectRacewayCounts(),
        detail: 'The sample ductbanks, trays and conduits take the place of every raceway in this project, on all pages. This cannot be undone. Cables stay, but some may then name a raceway that is gone. A practice project leaves this project as it is.',
        practice: true
      });
      if(answer==='practice') await openPracticeProject('Sample raceways practice', { ductbanks: normalized.ductbanks, trays: normalized.trays, conduits: normalized.standaloneConduits });
      if(answer!=='go') return;
      resetTableLoadState();
      await renderRacewaySamples({ ductbanks, trays, conduits });
      markSaved();
      showToast(`Loaded samples: ${normalized.ductbanks.length} ductbanks, ${normalized.allConduits.length} conduits, ${normalized.trays.length} trays.`, 'success');
    }catch(err){
      console.error(err);
      showToast('Sample load failed – see console.','error');
    }finally{
      console.timeEnd('raceway:loadSamples');
    }
  }

  function serializeDuctbankSchedule(){
    const nested=getDuctbanks();
    const ductbanks=nested.map(({conduits,...db})=>db);
    const conduits=[];
    nested.forEach(db=>{
      (db.conduits||[]).forEach(c=>{
        c.ductbankTag=db.tag;
        const {error,...stored}=c;
        conduits.push({
          ...stored,
          ductbankTag:db.tag,
          conduit_id:c.conduit_id,
          tray_id:`${db.tag}-${c.conduit_id}`,
          type:c.type,
          material:c.material,
          trade_size:c.trade_size,
          start_x:c.start_x,
          start_y:c.start_y,
          start_z:c.start_z,
          end_x:c.end_x,
          end_y:c.end_y,
          end_z:c.end_z,
          allowed_cable_group:c.allowed_cable_group
        });
      });
    });
    return {ductbanks,conduits};
  }

  function persistAllConduits(){
    const standalone=conduitTable.getData();
    const ductbanks=getDuctbanks().map(db=>({...db,conduits:(db.conduits||[]).map(({error,...conduit})=>({...conduit,ductbankTag:db.tag}))}));
    persistConduits({ductbanks,conduits:standalone});
    try{dataStore.setConduits(standalone);}catch(e){console.error('Failed to store conduits',e);}
  }

  function getRacewaySchedule(){
    saveDuctbanks();
    trayTable.save();
    conduitTable.save();
    const {ductbanks,conduits:dbConduits}=serializeDuctbankSchedule();
    const conduits=[...dbConduits,...conduitTable.getData()];
    return {ductbanks,trays:trayTable.getData(),conduits};
  }
  window.getRacewaySchedule=getRacewaySchedule;

  function normalizeImportHeader(header) {
    return String(header || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '');
  }

  function buildRacewayImportLookup(columns, aliases = {}) {
    const lookup = new Map();
    columns.forEach(col => {
      lookup.set(normalizeImportHeader(col.key), col.key);
      lookup.set(normalizeImportHeader(col.label), col.key);
    });
    Object.entries(aliases).forEach(([header, key]) => lookup.set(normalizeImportHeader(header), key));
    return lookup;
  }

  function readRacewayImportRows(file) {
    if (!file) return Promise.resolve([]);
    if (typeof XLSX === 'undefined' || !XLSX?.read || !XLSX?.utils?.sheet_to_json) {
      showAlertModal('Import Error', 'Excel import is not available in this environment.');
      return Promise.resolve([]);
    }
    return file.arrayBuffer()
      .then(buffer => {
        const workbook = XLSX.read(buffer, { type: 'array' });
        const sheetName = workbook.SheetNames && workbook.SheetNames[0];
        if (!sheetName) return [];
        return XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { defval: '', raw: true });
      })
      .catch(error => {
        console.error('Failed to read raceway import file', error);
        showAlertModal('Import Error', 'Unable to read the selected Excel file.');
        return [];
      });
  }

  function wireRacewayImportPreview(table, columns, options = {}) {
    const label = options.label || 'Raceway Schedule';
    const lookup = buildRacewayImportLookup(columns, options.aliases || {});
    const baseUnits = new Map(columns.filter(col => col.baseUnit).map(col => [col.key, col.baseUnit]));
    const resolveHeaderKey = header => {
      const plain = lookup.get(normalizeImportHeader(headerWithoutUnit(header))) || '';
      return lookup.get(normalizeImportHeader(header)) || (baseUnits.has(plain) && headerUnit(header, baseUnits.get(plain)) ? plain : '');
    };
    const parseValue = value => (typeof value === 'string' ? value.trim() : value ?? '');
    table.importXlsx = async file => {
      const rows = await readRacewayImportRows(file);
      if (!rows.length) {
        showAlertModal('Import Error', `No ${label.toLowerCase()} rows were found in the selected file.`);
        return;
      }
      const headers = Object.keys(rows[0] || {});
      const mappingSelects = new Map();
      let modeSelect = null;
      let previewPanel = null;
      const resolveMappings = () => Array.from(mappingSelects.entries())
        .map(([header, select]) => [header, select.value])
        .filter(([, key]) => key);
      const buildRows = mappings => rows.map(source => {
        const next = {};
        mappings.forEach(([header, key]) => {
          next[key] = importedMeasure(header, parseValue(source[header]), baseUnits.get(key));
        });
        return readSheetRow(next, columns);
      }).filter(row => Object.values(row).some(value => String(value ?? '').trim() !== ''));
      const mergeOptions = createImportMergeOptions(() => refreshPreview());
      const refreshPreview = () => {
        if (!previewPanel) return;
        const mappings = resolveMappings();
        if (!mappings.length) {
          previewPanel.textContent = 'Map at least one column to preview the import.';
          return;
        }
        const importedRows = buildRows(mappings);
        const mode = modeSelect?.value || 'merge';
        mergeOptions.setMode(mode);
        const preview = previewRecordImport(table.getData(), importedRows, {
          mode,
          identityFields: options.identityFields || ['id', 'tag', 'ref'],
          ...mergeOptions.read()
        });
        showImportPreview(previewPanel, describeImportPreview(preview, key => columns.find(col => col.key === key)?.label || key));
      };

      openModal({
        title: `Map ${label} Import`,
        description: 'Match spreadsheet columns to schedule fields, then review the merge impact before applying.',
        primaryText: 'Apply Import',
        secondaryText: 'Cancel',
        variant: 'wide',
        render(body) {
          const wrapper = document.createElement('div');
          wrapper.className = 'import-mapping-grid';
          headers.forEach(header => {
            const row = document.createElement('div');
            row.className = 'import-mapping-row';
            const fieldLabel = document.createElement('span');
            fieldLabel.textContent = header;
            const select = document.createElement('select');
            const skip = document.createElement('option');
            skip.value = '';
            skip.textContent = 'Do not import';
            select.appendChild(skip);
            columns.forEach(col => {
              const option = document.createElement('option');
              option.value = col.key;
              option.textContent = titleWithUnit(col.label, col.baseUnit);
              select.appendChild(option);
            });
            select.value = resolveHeaderKey(header);
            select.addEventListener('change', refreshPreview);
            mappingSelects.set(header, select);
            row.append(fieldLabel, select);
            wrapper.appendChild(row);
          });
          const modeLabel = document.createElement('label');
          modeLabel.className = 'modal-form-field';
          modeLabel.textContent = 'Import Mode';
          modeSelect = document.createElement('select');
          [
            ['merge', 'Merge with existing rows (recommended)'],
            ['append', 'Append as new rows'],
            ['replace', 'Replace current schedule']
          ].forEach(([value, text]) => {
            const option = document.createElement('option');
            option.value = value;
            option.textContent = text;
            modeSelect.appendChild(option);
          });
          modeSelect.addEventListener('change', refreshPreview);
          modeLabel.appendChild(modeSelect);
          previewPanel = document.createElement('div');
          previewPanel.className = 'import-preview-list';
          body.append(wrapper, modeLabel, ...mergeOptions.elements, previewPanel);
          refreshPreview();
          return wrapper.querySelector('select');
        },
        onSubmit: () => {
          const mappings = resolveMappings();
          if (!mappings.length) {
            showAlertModal('Import Mapping Required', 'Map at least one spreadsheet column before importing.');
            return false;
          }
          const importedRows = buildRows(mappings);
          if (!importedRows.length) {
            showAlertModal('Import Error', `No usable ${label.toLowerCase()} data was found after mapping.`);
            return false;
          }
          const mode = modeSelect?.value || 'merge';
          const nextRows = applyRecordImport(table.getData(), importedRows, {
            mode,
            identityFields: options.identityFields || ['id', 'tag', 'ref'],
            ...mergeOptions.read()
          });
          table.setData(nextRows);
          table.save();
          handleChange();
          updateRacewayExperience();
          showToast(`${label}: applied ${importedRows.length} imported row${importedRows.length === 1 ? '' : 's'} using ${mode} mode.`, 'success');
          return true;
        }
      });
    };
  }

  function getRacewaySnapshot(){
    const ductbanks = tables.ductbanks?.getData?.() || [];
    const trays = trayTable.getData();
    const standaloneConduits = conduitTable.getData();
    const embeddedConduits = ductbanks.flatMap((db, ductbankIndex) => (db.conduits || []).map((c, conduitIndex) => ({
      ...c,
      ductbankTag: c.ductbankTag || db.tag,
      __ductbankIndex: ductbankIndex,
      __conduitIndex: conduitIndex
    })));
    const conduits = [...embeddedConduits, ...standaloneConduits];
    return { ductbanks, trays, standaloneConduits, embeddedConduits, conduits };
  }

  function duplicateSet(values){
    const counts = new Map();
    values.map(value => String(value || '').trim()).filter(Boolean).forEach(value => {
      counts.set(value, (counts.get(value) || 0) + 1);
    });
    return new Set(Array.from(counts.entries()).filter(([, count]) => count > 1).map(([value]) => value));
  }

  function getAssignedRacewayIds(){
    const ids = new Set();
    try {
      dataStore.getCables().forEach(cable => {
        const raw = cable.raceway_ids ?? cable.racewayIds ?? cable.raceway_id ?? cable.raceway ?? cable.tray_id ?? '';
        const list = Array.isArray(raw) ? raw : String(raw).split(',');
        list.map(value => String(value || '').trim()).filter(Boolean).forEach(id => ids.add(id));
      });
    } catch(e) {
      console.warn('Failed to read cable raceway assignments', e);
    }
    return ids;
  }

  function collectRacewayIssues(){
    const snapshot = getRacewaySnapshot();
    const issues = [];
    const duplicateDuctbanks = duplicateSet(snapshot.ductbanks.map(db => db.tag));
    const duplicateTrays = duplicateSet(snapshot.trays.map(tray => tray.tray_id));
    const duplicateConduits = duplicateSet(snapshot.conduits.map(conduit => conduit.conduit_id));

    snapshot.ductbanks.forEach((db, row) => {
      if(!String(db.tag || '').trim()) issues.push({message:'Ductbank is missing a tag',table:'ductbank',row,col:'tag',code:'missing'});
      if(duplicateDuctbanks.has(String(db.tag || '').trim())) issues.push({message:`Duplicate ductbank tag "${db.tag}"`,table:'ductbank',row,col:'tag',code:'duplicate'});
      if(!hasCompleteGeometry(db)) issues.push({message:`Ductbank ${db.tag || row + 1} is missing geometry`,table:'ductbank',row,col:'start_x',code:'missing'});
      if(isZeroLength(db)) issues.push({message:`Ductbank ${db.tag || row + 1} has zero length`,table:'ductbank',row,col:'end_x',code:'geometry'});
    });

    snapshot.trays.forEach((tray, row) => {
      if(!String(tray.tray_id || '').trim()) issues.push({message:'Tray is missing an ID',table:'tray',row,col:'tray_id',code:'missing'});
      if(duplicateTrays.has(String(tray.tray_id || '').trim())) issues.push({message:`Duplicate tray ID "${tray.tray_id}"`,table:'tray',row,col:'tray_id',code:'duplicate'});
      if(!hasCompleteGeometry(tray)) issues.push({message:`Tray ${tray.tray_id || row + 1} is missing geometry`,table:'tray',row,col:'start_x',code:'missing'});
      if(isZeroLength(tray)) issues.push({message:`Tray ${tray.tray_id || row + 1} has zero length`,table:'tray',row,col:'end_x',code:'geometry'});
      if(parseNumber(tray.inside_width) === null || parseNumber(tray.inside_width) <= 0) issues.push({message:`Tray ${tray.tray_id || row + 1} needs a positive inside width`,table:'tray',row,col:'inside_width',code:'missing'});
      if(parseNumber(tray.tray_depth) === null || parseNumber(tray.tray_depth) <= 0) issues.push({message:`Tray ${tray.tray_id || row + 1} needs a positive depth`,table:'tray',row,col:'tray_depth',code:'missing'});
      if(hasUnreadableSlotGroups({num_slots:2,slot_groups:tray.slot_groups})){
        issues.push({message:tray.slot_groups === '[object Object]'
          ? `Tray ${tray.tray_id || row + 1} lost its slot groups in an earlier version. Enter them again, for example {"0":"power","1":"instrument"}`
          : `Tray ${tray.tray_id || row + 1} has invalid slot group JSON`,table:'tray',row,col:'slot_groups',code:'format'});
      }
    });

    snapshot.conduits.forEach((conduit, index) => {
      const row = snapshot.standaloneConduits.indexOf(conduit);
      const isStandalone = row >= 0;
      const targetRow = isStandalone ? row : conduit.__ductbankIndex ?? index;
      const targetTable = isStandalone ? 'conduit' : 'ductbank';
      if(!String(conduit.conduit_id || '').trim()) issues.push({message:'Conduit is missing an ID',table:targetTable,row:targetRow,col:'conduit_id',code:'missing'});
      if(duplicateConduits.has(String(conduit.conduit_id || '').trim())) issues.push({message:`Duplicate conduit ID "${conduit.conduit_id}"`,table:targetTable,row:targetRow,col:'conduit_id',code:'duplicate'});
      if(!hasCompleteGeometry(conduit)) issues.push({message:`Conduit ${conduit.conduit_id || index + 1} is missing geometry`,table:targetTable,row:targetRow,col:'start_x',code:'missing'});
      if(isZeroLength(conduit)) issues.push({message:`Conduit ${conduit.conduit_id || index + 1} has zero length`,table:targetTable,row:targetRow,col:'end_x',code:'geometry'});
      if(!CONDUIT_SPECS[conduit.type] || !CONDUIT_SPECS[conduit.type][conduit.trade_size]) {
        issues.push({message:`Conduit ${conduit.conduit_id || index + 1} has illegal size`,table:targetTable,row:targetRow,col:'trade_size',code:'format'});
      }
    });

    return issues;
  }

  function setSummaryMetric(id, value, show = true){
    const el = document.getElementById(id);
    if(!el) return;
    el.textContent = value;
    const card = el.closest('.load-summary-card');
    if(card) card.hidden = !show;
  }

  function updateRacewaySummary(){
    const snapshot = getRacewaySnapshot();
    const issues = collectRacewayIssues();
    const assignedIds = getAssignedRacewayIds();
    const workflowSummary = summarizeRacewayWorkflow({
      ductbanks: snapshot.ductbanks,
      trays: snapshot.trays,
      conduits: snapshot.conduits,
      assignedIds
    });
    setSummaryMetric('raceway-total-count', String(workflowSummary.total));
    setSummaryMetric('raceway-ductbank-count', String(workflowSummary.ductbanks), workflowSummary.ductbanks > 0);
    setSummaryMetric('raceway-tray-count', String(workflowSummary.trays), workflowSummary.trays > 0);
    setSummaryMetric('raceway-conduit-count', `${workflowSummary.conduits}`, workflowSummary.conduits > 0);
    setSummaryMetric('raceway-ductbank-conduit-count', String(snapshot.embeddedConduits.length), snapshot.embeddedConduits.length > 0);
    setSummaryMetric('raceway-standalone-conduit-count', String(snapshot.standaloneConduits.length), snapshot.standaloneConduits.length > 0);
    setSummaryMetric('raceway-issue-count', String(issues.length), issues.length > 0);
    setSummaryMetric('raceway-assigned-count', String(workflowSummary.assignedRaceways), workflowSummary.assignedRaceways > 0);
    setSummaryMetric('raceway-missing-id-count', String(workflowSummary.missingIds), workflowSummary.missingIds > 0);
    setSummaryMetric('raceway-missing-geometry-count', String(workflowSummary.missingGeometry), workflowSummary.missingGeometry > 0);
    setSummaryMetric('raceway-unused-count', String(workflowSummary.unusedRaceways), workflowSummary.unusedRaceways > 0);
    const summary = document.getElementById('raceway-validation-summary');
    if(summary){
      const needsRecords = workflowSummary.total === 0;
      summary.className = issues.length || needsRecords ? 'load-validation-summary is-warning' : 'load-validation-summary is-success';
      summary.textContent = needsRecords
        ? 'Add a ductbank, tray, or conduit record to begin the raceway schedule.'
        : issues.length
        ? `${issues.length} schedule issue${issues.length === 1 ? '' : 's'} need review before routing or BIM export.`
        : 'Raceway schedules are ready for routing and export.';
    }
    updateRacewayNextAction({ ...workflowSummary, issues: issues.length, assignedCableRefs: assignedIds.size });
    return { snapshot, issues, assignedIds, workflowSummary };
  }

  function updateRacewayNextAction(summary){
    const host = document.getElementById('raceway-next-action');
    if(!host) return;
    let title = `${READINESS_VOCABULARY.downstreamHandoff}: Continue to fill and routing checks`;
    let detail = `${READINESS_VOCABULARY.ready}: ${RACEWAY_READINESS_COPY?.readyWhen || 'At least one tray, conduit, or ductbank record exists.'} Raceway records have IDs, geometry, and dimensions for downstream routing tools.`;
    let primaryHref = 'cabletrayfill.html';
    let primaryText = 'Open Tray Fill';
    let secondaryHref = 'cableschedule.html';
    let secondaryText = 'Review Cable Assignments';

    if(summary.total === 0){
      title = `${READINESS_VOCABULARY.missingInputs}: Add raceway records`;
      detail = RACEWAY_READINESS_COPY?.blockers?.[0] || 'Create trays, conduits, or ductbanks so schedule-ready cables have routing destinations.';
      primaryHref = '#ductbank-section';
      primaryText = 'Start Raceway Schedule';
      secondaryHref = 'cableschedule.html';
      secondaryText = 'Open Cable Schedule';
    }else if(summary.missingIds > 0 || summary.duplicateIds > 0){
      title = `${READINESS_VOCABULARY.missingInputs}: Resolve raceway ID issues`;
      detail = `${summary.missingIds} raceway${summary.missingIds === 1 ? '' : 's'} are missing IDs and ${summary.duplicateIds} duplicate ID row${summary.duplicateIds === 1 ? '' : 's'} need review.`;
      primaryHref = '#raceway-summary-panel';
      primaryText = 'Review IDs';
    }else if(summary.missingGeometry > 0){
      title = `${READINESS_VOCABULARY.missingInputs}: Complete raceway geometry`;
      detail = `${summary.missingGeometry} raceway${summary.missingGeometry === 1 ? '' : 's'} need start/end coordinates before routing and BIM export.`;
      primaryHref = '#raceway-summary-panel';
      primaryText = 'Review Geometry';
    }else if(summary.missingDimensions > 0){
      title = `${READINESS_VOCABULARY.missingInputs}: Complete fill dimensions`;
      detail = `${summary.missingDimensions} raceway${summary.missingDimensions === 1 ? '' : 's'} need tray dimensions or conduit type and trade size.`;
      primaryHref = '#raceway-summary-panel';
      primaryText = 'Review Dimensions';
    }else if(summary.assignedRaceways === 0 && summary.assignedCableRefs > 0){
      title = `${READINESS_VOCABULARY.downstreamHandoff}: Connect cable assignments to raceway IDs`;
      detail = 'Cable assignments exist, but none match the current raceway IDs.';
      primaryHref = 'cableschedule.html';
      primaryText = 'Fix Cable Assignments';
    }else if(summary.assignedRaceways === 0){
      title = `${READINESS_VOCABULARY.downstreamHandoff}: Assign cables to raceways`;
      detail = 'Raceways are defined. Assign schedule-ready cables before running fill and route checks.';
      primaryHref = 'cableschedule.html';
      primaryText = 'Open Cable Schedule';
    }else{
      detail = `${READINESS_VOCABULARY.ready}: ${summary.assignedRaceways} raceway${summary.assignedRaceways === 1 ? '' : 's'} are assigned to cables. Continue into fill or routing checks.`;
      secondaryHref = 'optimalRoute.html';
      secondaryText = 'Open Optimal Route';
    }

    host.innerHTML = `
      <div>
        <strong>${title}</strong>
        <p>${detail}</p>
      </div>
      <span>
        <a class="btn secondary-btn" href="${secondaryHref}">${secondaryText}</a>
        <a class="btn primary-btn" href="${primaryHref}">${primaryText}</a>
      </span>
    `;
  }

  function rowHasIssue(issues, table, row, codes = null){
    return issues.some(issue => issue.table === table && issue.row === row && (!codes || codes.includes(issue.code)));
  }

  function racewayIdFor(type, row){
    if(type === 'ductbank') return row.tag || '';
    if(type === 'tray') return row.tray_id || '';
    return row.conduit_id || row.tray_id || '';
  }

  function matchesRacewayFilter(type, row, index, context){
    if(activeRacewayFilter === 'all') return true;
    const id = String(racewayIdFor(type, row) || '').trim();
    if(activeRacewayFilter === 'missing') return !hasCompleteGeometry(row) || rowHasIssue(context.issues, type, index, ['missing','geometry','format']);
    if(activeRacewayFilter === 'duplicates') return rowHasIssue(context.issues, type, index, ['duplicate']);
    if(activeRacewayFilter === 'unused') return id ? !context.assignedIds.has(id) : false;
    if(activeRacewayFilter === 'assigned') return id ? context.assignedIds.has(id) : false;
    if(activeRacewayFilter === 'ductbank') return type === 'ductbank' && (row.conduits || []).length > 0;
    if(activeRacewayFilter === 'standalone') return type === 'conduit';
    return true;
  }

  function applyDuctbankQuickFilter(context){
    const rows = getDuctbankRows();
    rows.forEach((row, index) => {
      const db = context.snapshot.ductbanks[index] || {};
      const visible = matchesRacewayFilter('ductbank', db, index, context);
      row.style.display = visible ? '' : 'none';
      const conduitRow = row.nextElementSibling;
      if(conduitRow?.classList?.contains('conduit-container')) {
        conduitRow.style.display = visible && db.expanded ? '' : 'none';
      }
    });
  }

  function applyManagedTableQuickFilter(table, type, context){
    if(!table?.customFilters) return;
    if(activeRacewayFilter === 'all'){
      table.customFilters.delete('racewayQuick');
    }else{
      table.customFilters.set('racewayQuick', row => {
        const data = table.getRowData(row);
        const index = Array.from(table.tbody.rows).indexOf(row);
        return matchesRacewayFilter(type, data, index, context);
      });
    }
    table.applyFilters();
  }

  function applyRacewayQuickFilter(){
    const context = updateRacewaySummary();
    applyDuctbankQuickFilter(context);
    applyManagedTableQuickFilter(trayTable, 'tray', context);
    applyManagedTableQuickFilter(conduitTable, 'conduit', context);
    document.querySelectorAll('[data-raceway-filter]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.racewayFilter === activeRacewayFilter);
    });
  }

  function applyRacewayViewPreset(presetName, { persist = true } = {}){
    activeRacewayViewPreset = RACEWAY_VIEW_PRESETS[presetName] !== undefined ? presetName : 'basic';
    const preset = RACEWAY_VIEW_PRESETS[activeRacewayViewPreset];
    // Each table remembers its columns and hides heading and cells together whenever it draws rows.
    window.setDuctbankVisibleColumns?.(preset?.ductbanks || null);
    trayTable.setVisibleColumns(preset?.trays || null);
    conduitTable.setVisibleColumns(preset?.conduits || null);
    document.querySelectorAll('[data-raceway-view]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.racewayView === activeRacewayViewPreset);
    });
    if(persist) dataStore.setItem(RACEWAY_VIEW_PRESET_KEY, activeRacewayViewPreset);
  }

  function decorateRacewayActionButtons(){
    document.querySelectorAll('#ductbankTable .viewBtn, #ductbankTable .insertBelowBtn, #ductbankTable .duplicateBtn, #ductbankTable .removeBtn, #trayTable .viewBtn, #trayTable .insertBelowBtn, #trayTable .duplicateBtn, #trayTable .removeBtn, #conduitTable .viewBtn, #conduitTable .insertBelowBtn, #conduitTable .duplicateBtn, #conduitTable .removeBtn').forEach(btn => {
      if(btn.dataset.iconified === 'true') return;
      const iconClass = Array.from(btn.classList).find(cls => ROW_ACTION_ICONS[cls]);
      const icon = ROW_ACTION_ICONS[iconClass];
      if(!icon) return;
      const label = btn.getAttribute('aria-label') || btn.title || btn.textContent.trim();
      btn.classList.add('row-icon-btn');
      btn.title = label;
      btn.setAttribute('aria-label', label);
      btn.innerHTML = `<img src="${icon}" alt="" aria-hidden="true" class="control-icon" loading="lazy" decoding="async">`;
      btn.dataset.iconified = 'true';
    });
  }

  const racewayPlan = mountRacewayPlan({
    readTables: getRacewaySnapshot,
    openRow(table, row, col){
      // The points are not in every view of the tables.
      if(!['geometry','bim','full'].includes(activeRacewayViewPreset)) applyRacewayViewPreset('geometry', { persist: false });
      focusIssue({ table, row, col });
    }
  });

  updateRacewayExperience = () => {
    if(!racewayTablesRef) return;
    racewayPlan.refresh();
    updateRacewaySummary();
    applyRacewayQuickFilter();
    applyRacewayViewPreset(activeRacewayViewPreset, { persist: false });
    decorateRacewayActionButtons();
  };

  function optionValue(option){
    return typeof option === 'object' && option !== null ? option.value : option;
  }

  function optionLabel(option){
    return typeof option === 'object' && option !== null ? option.label : option;
  }

  function modalField({ label, name, type = 'text', value = '', options = null, min = null, step = null, baseUnit = '' }){
    const wrap = document.createElement('label');
    wrap.className = 'modal-form-field';
    const span = document.createElement('span');
    span.textContent = titleWithUnit(label, baseUnit);
    wrap.appendChild(span);
    const field = options ? document.createElement('select') : document.createElement('input');
    if(baseUnit) field.dataset.baseUnit = baseUnit;
    field.name = name;
    if(!options) field.type = type;
    if(min !== null) field.min = String(min);
    if(step !== null) field.step = String(step);
    if(options){
      options.forEach(option => {
        const opt = document.createElement('option');
        opt.value = optionValue(option);
        opt.textContent = optionLabel(option);
        field.appendChild(opt);
      });
    }
    field.value = value ?? '';
    wrap.appendChild(field);
    return wrap;
  }

  function getFormData(form){
    return Object.fromEntries(new FormData(form).entries());
  }

  function renderEntryForm(body, fields){
    const form = document.createElement('form');
    form.className = 'raceway-entry-form load-entry-grid';
    fields.forEach(field => form.appendChild(modalField(field)));
    body.appendChild(form);
    showTypedLength(form);
    return form;
  }

  function lastRowData(table){
    const rows = table?.getData?.() || [];
    return rows[rows.length - 1] || {};
  }

  const BATCH_SCOPE_OPTIONS = [
    {value:'visible',label:'Visible rows'},
    {value:'all',label:'All rows'}
  ];
  const GEOMETRY_BATCH_FIELDS = [
    {key:'start_x',label:'Start X',type:'number',baseUnit:'ft',step:'any'},
    {key:'start_y',label:'Start Y',type:'number',baseUnit:'ft',step:'any'},
    {key:'start_z',label:'Start Z',type:'number',baseUnit:'ft',step:'any'},
    {key:'end_x',label:'End X',type:'number',baseUnit:'ft',step:'any'},
    {key:'end_y',label:'End Y',type:'number',baseUnit:'ft',step:'any'},
    {key:'end_z',label:'End Z',type:'number',baseUnit:'ft',step:'any'}
  ];
  const DUCTBANK_BATCH_FIELDS = [
    {key:'from',label:'From'},
    {key:'to',label:'To'},
    {key:'concrete_encasement',label:'Concrete Encasement',options:['No','Yes'],value:'No'},
    ...GEOMETRY_BATCH_FIELDS
  ];
  const DUCTBANK_CONDUIT_BATCH_FIELDS = [
    {key:'type',label:'Type',options:CONDUIT_TYPES,value:'PVC Sch 40'},
    {key:'material',label:'Material',options:CONDUIT_MATERIAL_OPTIONS,value:'PVC'},
    {key:'trade_size',label:'Trade Size',options:ALL_TRADE_SIZE_OPTIONS,value:'4'},
    {key:'allowed_cable_group',label:'Allowed Group'},
    ...GEOMETRY_BATCH_FIELDS
  ];
  const TRAY_BATCH_FIELDS = [
    {key:'inside_width',label:'Inside Width (in)',baseUnit:'in',options:TRAY_WIDTH_OPTIONS,value:'24'},
    {key:'tray_depth',label:'Tray Depth (in)',baseUnit:'in',options:TRAY_DEPTH_OPTIONS,value:'4'},
    {key:'tray_type',label:'Tray Type',options:TRAY_TYPE_OPTIONS,value:TRAY_TYPE_OPTIONS[0]},
    {key:'cover_condition',label:'Cover',options:TRAY_COVER_OPTIONS,value:TRAY_COVER_OPTIONS[0]},
    {key:'material',label:'Material',options:TRAY_MATERIAL_OPTIONS,value:TRAY_MATERIAL_OPTIONS[0]},
    {key:'num_slots',label:'Slots',type:'number',min:1,step:1,value:'1'},
    {key:'slot_groups',label:'Slot Groups (JSON)'},
    {key:'allowed_cable_group',label:'Allowed Group'},
    ...GEOMETRY_BATCH_FIELDS
  ];
  const CONDUIT_BATCH_FIELDS = [
    {key:'type',label:'Type',options:CONDUIT_TYPES,value:'EMT'},
    {key:'material',label:'Material',options:CONDUIT_MATERIAL_OPTIONS,value:CONDUIT_MATERIAL_OPTIONS[0]},
    {key:'trade_size',label:'Trade Size',options:ALL_TRADE_SIZE_OPTIONS,value:'1'},
    {key:'capacity',label:'Capacity',type:'number',step:'any'},
    {key:'allowed_cable_group',label:'Allowed Group'},
    ...GEOMETRY_BATCH_FIELDS
  ];

  function rowIsVisible(row){
    return row && row.style.display !== 'none';
  }

  function createBatchValueField(field){
    const hasOptions = Array.isArray(field.options) && field.options.length;
    const defaultValue = field.value !== undefined
      ? field.value
      : (hasOptions ? optionValue(field.options[0]) : '');
    return modalField({
      label:'Value',
      name:'batch_value',
      type:field.type || 'text',
      value:defaultValue,
      options:hasOptions ? field.options : null,
      min:field.min ?? null,
      step:field.step ?? null,
      baseUnit:field.baseUnit
    });
  }

  function selectedBatchTarget(config, form){
    if(!config.targets) return config;
    const key = form.elements.batch_target?.value || config.targets[0]?.value;
    return config.targets.find(target => target.value === key) || config.targets[0];
  }

  function batchFieldsForForm(config, form){
    return selectedBatchTarget(config, form)?.fields || config.fields || [];
  }

  function selectedBatchField(config, form){
    const fields = batchFieldsForForm(config, form);
    const key = form.elements.batch_field?.value || fields[0]?.key;
    return fields.find(field => field.key === key) || fields[0] || null;
  }

  function applyManagedTableBatchEdit(table, fieldKey, value, scope = 'visible'){
    if(!table?.tbody || !Array.isArray(table.columns)) return {count:0,skipped:0};
    const colIndex = table.columns.findIndex(col => col.key === fieldKey);
    if(colIndex < 0) return {count:0,skipped:0};
    const column = table.columns[colIndex] || {};
    const rows = Array.from(table.tbody.rows).filter(row => scope === 'all' || rowIsVisible(row));
    let count = 0;
    let skipped = 0;
    rows.forEach(row => {
      const cell = row.cells[colIndex + (table.colOffset || 0)];
      const control = cell?.querySelector('input,select,textarea');
      if(!control){skipped+=1;return;}
      if(control.tagName === 'SELECT' && !Array.from(control.options).some(option => option.value === value)){
        skipped+=1;
        return;
      }
      if(column.type === 'number' && value !== '' && Number.isNaN(Number(value))){
        skipped+=1;
        return;
      }
      control.value = value;
      control.dispatchEvent(new Event('input',{bubbles:true}));
      control.dispatchEvent(new Event('change',{bubbles:true}));
      count+=1;
    });
    if(count){
      table.save?.();
      table.updateRowCount?.();
      table.applyFilters?.();
      table.onChange?.();
    }
    return {count,skipped};
  }

  function batchEditConfig(kind){
    const configs = {
      ductbank: {
        title:'Batch Edit Ductbank Schedule',
        label:'Ductbank schedule',
        description:'Apply one field value to the visible ductbank rows, all ductbank rows, or the nested conduit rows.',
        targets:[
          {value:'ductbanks',label:'Ductbank rows',rowLabel:'ductbank rows',fields:DUCTBANK_BATCH_FIELDS},
          {value:'ductbankConduits',label:'Nested conduits',rowLabel:'nested conduits',fields:DUCTBANK_CONDUIT_BATCH_FIELDS}
        ],
        apply({target,field,value,scope}){
          if(typeof window.applyDuctbankBatchEdit !== 'function') return {count:0,skipped:0};
          return window.applyDuctbankBatchEdit({target,field:field.key,value,scope});
        }
      },
      tray: {
        title:'Batch Edit Tray Schedule',
        label:'Tray schedule',
        description:'Apply one field value to the visible tray rows or every tray row.',
        fields:TRAY_BATCH_FIELDS,
        rowLabel:'tray rows',
        apply({field,value,scope}){
          return applyManagedTableBatchEdit(trayTable, field.key, value, scope);
        }
      },
      conduit: {
        title:'Batch Edit Standalone Conduits',
        label:'Standalone conduit schedule',
        description:'Apply one field value to the visible standalone conduit rows or every standalone conduit row.',
        fields:CONDUIT_BATCH_FIELDS,
        rowLabel:'standalone conduit rows',
        apply({field,value,scope}){
          return applyManagedTableBatchEdit(conduitTable, field.key, value, scope);
        }
      }
    };
    return configs[kind] || null;
  }

  function setBatchStatus(form, message){
    const status = form.querySelector('.batch-edit-status');
    if(status) status.textContent = message;
  }

  function announceBatchEdit(config, result, field, scope, target){
    const summary = document.getElementById('raceway-validation-summary');
    if(!summary) return;
    const rowLabel = target?.rowLabel || config.rowLabel || 'rows';
    const scopeLabel = scope === 'all' ? 'all rows' : 'visible rows';
    const skippedText = result.skipped ? ` ${result.skipped} skipped because the value is not valid for that row.` : '';
    summary.className = 'load-validation-summary is-success';
    summary.textContent = `${config.label}: updated ${result.count} ${rowLabel} for ${field.label} across ${scopeLabel}.${skippedText}`;
  }

  function openBatchEditModal(kind){
    const config = batchEditConfig(kind);
    if(!config) return;
    document.querySelectorAll('.raceway-section-card details.toolbar-menu-danger').forEach(menu => {
      menu.removeAttribute('open');
    });
    openModal({
      title: config.title,
      description: config.description,
      primaryText: 'Apply Batch Edit',
      defaultWidth: 'medium',
      render(body, controller){
        const form = document.createElement('form');
        form.className = 'raceway-entry-form load-entry-grid';
        if(config.targets){
          form.appendChild(modalField({
            label:'Table Area',
            name:'batch_target',
            options:config.targets.map(target => ({value:target.value,label:target.label})),
            value:config.targets[0]?.value || ''
          }));
        }
        const fieldWrap = modalField({label:'Field',name:'batch_field',options:[]});
        const fieldSelect = fieldWrap.querySelector('select');
        const valueHost = document.createElement('div');
        const scopeWrap = modalField({label:'Apply To',name:'batch_scope',options:BATCH_SCOPE_OPTIONS,value:'visible'});
        const status = document.createElement('p');
        status.className = 'form-helper-text batch-edit-status';
        status.setAttribute('aria-live','polite');

        function refreshValue(){
          valueHost.innerHTML = '';
          const field = selectedBatchField(config, form);
          if(field) valueHost.appendChild(createBatchValueField(field));
        }

        function refreshFields(){
          const fields = batchFieldsForForm(config, form);
          fieldSelect.innerHTML = '';
          fields.forEach(field => {
            const opt = document.createElement('option');
            opt.value = field.key;
            opt.textContent = field.label;
            fieldSelect.appendChild(opt);
          });
          refreshValue();
        }

        form.append(fieldWrap, valueHost, scopeWrap, status);
        body.appendChild(form);
        form.elements.batch_target?.addEventListener('change', refreshFields);
        fieldSelect.addEventListener('change', refreshValue);
        refreshFields();
        controller.registerForm(form);
        return fieldSelect;
      },
      onSubmit(controller){
        const form = controller.body.querySelector('.raceway-entry-form');
        const field = selectedBatchField(config, form);
        const target = selectedBatchTarget(config, form);
        const value = form.elements.batch_value?.value ?? '';
        const scope = form.elements.batch_scope?.value || 'visible';
        if(!field){
          setBatchStatus(form, 'Choose a field before applying the batch edit.');
          return false;
        }
        const result = config.apply({target:target?.value,field,value,scope}) || {count:0,skipped:0};
        if(!result.count){
          const scopeText = scope === 'all' ? 'rows' : 'visible rows';
          const skippedText = result.skipped ? ` ${result.skipped} rows could not use that value.` : '';
          setBatchStatus(form, `No ${scopeText} were updated.${skippedText}`);
          return false;
        }
        persistAllConduits();
        markUnsaved();
        updateRacewayExperience();
        announceBatchEdit(config, result, field, scope, target);
        return true;
      }
    });
  }

  function openDuctbankEntryModal(){
    const last = (tables.ductbanks?.getData?.() || []).slice(-1)[0] || {};
    openModal({
      title: 'Add Ductbank',
      description: 'Create the ductbank run and optionally seed conduits inside it.',
      primaryText: 'Add Ductbank',
      defaultWidth: 'wide',
      render(body, controller){
        const form = renderEntryForm(body, [
          {label:'Tag',name:'tag',value:''},
          {label:'From',name:'from',value:last.to || ''},
          {label:'To',name:'to',value:''},
          {label:'Concrete Encasement',name:'concrete_encasement',options:['No','Yes'],value:'No'},
          {label:'Start X',name:'start_x',type:'number',baseUnit:'ft',value:last.end_x ?? '',step:'any'},
          {label:'Start Y',name:'start_y',type:'number',baseUnit:'ft',value:last.end_y ?? '',step:'any'},
          {label:'Start Z',name:'start_z',type:'number',baseUnit:'ft',value:last.end_z ?? '',step:'any'},
          {label:'End X',name:'end_x',type:'number',baseUnit:'ft',value:'',step:'any'},
          {label:'End Y',name:'end_y',type:'number',baseUnit:'ft',value:'',step:'any'},
          {label:'End Z',name:'end_z',type:'number',baseUnit:'ft',value:'',step:'any'},
          {label:'Conduit Count',name:'conduit_count',type:'number',value:'0',min:0,step:1},
          {label:'Conduit Type',name:'conduit_type',options:CONDUIT_TYPES,value:'PVC Sch 40'},
          {label:'Conduit Material',name:'conduit_material',options:CONDUIT_MATERIAL_OPTIONS,value:'PVC'},
          {label:'Trade Size',name:'trade_size',options:tradeSizeOptions('PVC Sch 40'),value:'4'},
          {label:'Allowed Group',name:'allowed_cable_group',value:''}
        ]);
        const typeSel = form.elements.conduit_type;
        const materialSel = form.elements.conduit_material;
        const sizeSel = form.elements.trade_size;
        typeSel.addEventListener('change', () => {
          const sizes = tradeSizeOptions(typeSel.value);
          sizeSel.innerHTML = '';
          sizes.forEach(size => {
            const opt = document.createElement('option');
            opt.value = size;
            opt.textContent = size;
            sizeSel.appendChild(opt);
          });
          if(materialSel && (materialSel.value === 'Steel' || materialSel.value === 'PVC')){
            materialSel.value = /PVC|ENT|LFNC/i.test(typeSel.value) ? 'PVC' : 'Steel';
          }
        });
        controller.registerForm(form);
        return form.elements.tag;
      },
      onSubmit(controller){
        const form = controller.body.querySelector('.raceway-entry-form');
        const values = getFormData(form);
        const tag = String(values.tag || '').trim();
        if(!tag){
          showAlertModal('Ductbank Tag Required', 'Enter a ductbank tag before adding the row.');
          return false;
        }
        const count = Math.max(0, Math.min(99, Number.parseInt(values.conduit_count, 10) || 0));
        const conduits = Array.from({length: count}, (_, index) => ({
          conduit_id: `${tag}-C${index + 1}`,
          type: values.conduit_type,
          material: values.conduit_material,
          trade_size: values.trade_size,
          allowed_cable_group: values.allowed_cable_group || '',
          ductbankTag: tag,
          start_x: values.start_x,
          start_y: values.start_y,
          start_z: values.start_z,
          end_x: values.end_x,
          end_y: values.end_y,
          end_z: values.end_z
        }));
        window.addDuctbankRow?.({
          tag,
          from: values.from,
          to: values.to,
          concrete_encasement: values.concrete_encasement === 'Yes',
          start_x: values.start_x,
          start_y: values.start_y,
          start_z: values.start_z,
          end_x: values.end_x,
          end_y: values.end_y,
          end_z: values.end_z,
          conduits,
          expanded: count > 0
        });
        persistAllConduits();
        markUnsaved();
        updateRacewayExperience();
        return true;
      }
    });
  }

  function openTrayEntryModal(){
    const last = lastRowData(trayTable);
    openModal({
      title: 'Add Tray',
      description: 'Enter the core tray definition. Coordinates can be chained from the previous tray.',
      primaryText: 'Add Tray',
      defaultWidth: 'wide',
      render(body, controller){
        const form = renderEntryForm(body, [
          {label:'Tray ID',name:'tray_id',value:''},
          {label:'Start X',name:'start_x',type:'number',baseUnit:'ft',value:last.end_x ?? '',step:'any'},
          {label:'Start Y',name:'start_y',type:'number',baseUnit:'ft',value:last.end_y ?? '',step:'any'},
          {label:'Start Z',name:'start_z',type:'number',baseUnit:'ft',value:last.end_z ?? '',step:'any'},
          {label:'End X',name:'end_x',type:'number',baseUnit:'ft',value:'',step:'any'},
          {label:'End Y',name:'end_y',type:'number',baseUnit:'ft',value:'',step:'any'},
          {label:'End Z',name:'end_z',type:'number',baseUnit:'ft',value:'',step:'any'},
          {label:'Inside Width (in)',name:'inside_width',baseUnit:'in',options:TRAY_WIDTH_OPTIONS,value:'24'},
          {label:'Tray Depth (in)',name:'tray_depth',baseUnit:'in',options:TRAY_DEPTH_OPTIONS,value:'4'},
          {label:'Tray Type',name:'tray_type',options:TRAY_TYPE_OPTIONS,value:TRAY_TYPE_OPTIONS[0]},
          {label:'Cover',name:'cover_condition',options:TRAY_COVER_OPTIONS,value:last.cover_condition || TRAY_COVER_OPTIONS[0]},
          {label:'Material',name:'material',options:TRAY_MATERIAL_OPTIONS,value:last.material || TRAY_MATERIAL_OPTIONS[0]},
          {label:'Slots',name:'num_slots',type:'number',value:'1',min:1,step:1},
          {label:'Allowed Group',name:'allowed_cable_group',value:''}
        ]);
        controller.registerForm(form);
        return form.elements.tray_id;
      },
      onSubmit(controller){
        const values = getFormData(controller.body.querySelector('.raceway-entry-form'));
        if(!String(values.tray_id || '').trim()){
          showAlertModal('Tray ID Required', 'Enter a tray ID before adding the row.');
          return false;
        }
        trayTable.addRow(values);
        trayTable.save();
        markUnsaved();
        updateRacewayExperience();
        return true;
      }
    });
  }

  function openConduitEntryModal(){
    const last = lastRowData(conduitTable);
    openModal({
      title: 'Add Standalone Conduit',
      description: 'Use this for conduits outside a ductbank. Ductbank conduits are added from a ductbank row.',
      primaryText: 'Add Conduit',
      defaultWidth: 'wide',
      render(body, controller){
        const initialType = last.type || 'EMT';
        const form = renderEntryForm(body, [
          {label:'Conduit ID',name:'conduit_id',value:''},
          {label:'Type',name:'type',options:CONDUIT_TYPES,value:initialType},
          {label:'Material',name:'material',options:CONDUIT_MATERIAL_OPTIONS,value:last.material || CONDUIT_MATERIAL_OPTIONS[0]},
          {label:'Trade Size',name:'trade_size',options:tradeSizeOptions(initialType),value:last.trade_size || tradeSizeOptions(initialType)[0]},
          {label:'Start X',name:'start_x',type:'number',baseUnit:'ft',value:last.end_x ?? '',step:'any'},
          {label:'Start Y',name:'start_y',type:'number',baseUnit:'ft',value:last.end_y ?? '',step:'any'},
          {label:'Start Z',name:'start_z',type:'number',baseUnit:'ft',value:last.end_z ?? '',step:'any'},
          {label:'End X',name:'end_x',type:'number',baseUnit:'ft',value:'',step:'any'},
          {label:'End Y',name:'end_y',type:'number',baseUnit:'ft',value:'',step:'any'},
          {label:'End Z',name:'end_z',type:'number',baseUnit:'ft',value:'',step:'any'},
          {label:'Capacity',name:'capacity',type:'number',value:'',step:'any'},
          {label:'Allowed Group',name:'allowed_cable_group',value:''}
        ]);
        const typeSel = form.elements.type;
        const materialSel = form.elements.material;
        const sizeSel = form.elements.trade_size;
        typeSel.addEventListener('change', () => {
          const sizes = tradeSizeOptions(typeSel.value);
          sizeSel.innerHTML = '';
          sizes.forEach(size => {
            const opt = document.createElement('option');
            opt.value = size;
            opt.textContent = size;
            sizeSel.appendChild(opt);
          });
          if(materialSel && (materialSel.value === 'Steel' || materialSel.value === 'PVC')){
            materialSel.value = /PVC|ENT|LFNC/i.test(typeSel.value) ? 'PVC' : 'Steel';
          }
        });
        controller.registerForm(form);
        return form.elements.conduit_id;
      },
      onSubmit(controller){
        const values = getFormData(controller.body.querySelector('.raceway-entry-form'));
        if(!String(values.conduit_id || '').trim()){
          showAlertModal('Conduit ID Required', 'Enter a conduit ID before adding the row.');
          return false;
        }
        conduitTable.addRow(values);
        conduitTable.save();
        persistAllConduits();
        markUnsaved();
        updateRacewayExperience();
        return true;
      }
    });
  }

  document.getElementById('add-ductbank-btn')?.addEventListener('click', openDuctbankEntryModal);
  document.getElementById('add-tray-btn')?.addEventListener('click', openTrayEntryModal);
  document.getElementById('add-conduit-btn')?.addEventListener('click', openConduitEntryModal);
  document.getElementById('batch-ductbank-btn')?.addEventListener('click', event => {
    event.currentTarget.closest('details')?.removeAttribute('open');
    openBatchEditModal('ductbank');
  });
  document.getElementById('batch-tray-btn')?.addEventListener('click', event => {
    event.currentTarget.closest('details')?.removeAttribute('open');
    openBatchEditModal('tray');
  });
  document.getElementById('batch-conduit-btn')?.addEventListener('click', event => {
    event.currentTarget.closest('details')?.removeAttribute('open');
    openBatchEditModal('conduit');
  });
  document.querySelectorAll('[data-raceway-view]').forEach(btn => {
    btn.addEventListener('click', () => {
      applyRacewayViewPreset(btn.dataset.racewayView);
      btn.closest('details')?.removeAttribute('open');
    });
  });
  document.querySelectorAll('[data-raceway-filter]').forEach(btn => {
    btn.addEventListener('click', () => {
      activeRacewayFilter = btn.dataset.racewayFilter || 'all';
      applyRacewayQuickFilter();
    });
  });
  document.getElementById('import-cad-btn')?.addEventListener('click', () => document.getElementById('import-cad-input')?.click());
  document.getElementById('export-cad-btn')?.addEventListener('click', () => dataStore.exportToCad('json'));
  document.getElementById('bim-coordination-btn')?.addEventListener('click', openBimCoordinationModal);
  ['load-ductbank-btn','delete-ductbank-btn','load-tray-btn','delete-tray-btn','load-conduit-btn','delete-conduit-btn','clear-ductbank-filters-btn','clear-tray-filters-btn','clear-conduit-filters-btn'].forEach(id => {
    document.getElementById(id)?.addEventListener('click', () => requestAnimationFrame(updateRacewayExperience));
  });
  document.addEventListener('imports-ready', () => requestAnimationFrame(updateRacewayExperience));
  try {
    activeRacewayViewPreset = dataStore.getItem(RACEWAY_VIEW_PRESET_KEY, 'basic') || 'basic';
  } catch {
    activeRacewayViewPreset = 'basic';
  }
  requestAnimationFrame(updateRacewayExperience);
  const loadSamplesBtn=document.getElementById('raceway-load-samples');
  console.assert(loadSamplesBtn,'#raceway-load-samples button missing');
  loadSamplesBtn?.addEventListener('click', () => {
    onRacewayLoadSamples();
    whenPresent(DUCTBANK_ROW_SELECTOR, () => emitSticky('samples-loaded','samplesLoaded'));
  });

  function parseCsv(txt){
    const [headers=[],...lines]=parseDelimitedRows(txt);
    return lines.map(cols=>Object.fromEntries(headers.map((h,i)=>[h,cols[i]||''])));
  }

  async function parseConduitFile(file){
    const name=file.name.toLowerCase();
    if(name.endsWith('.csv')) return parseCsv(await file.text());
    const data=new Uint8Array(await file.arrayBuffer());
    const wb=XLSX.read(data,{type:'array'});
    const sheet=wb.Sheets[wb.SheetNames[0]];
    return XLSX.utils.sheet_to_json(sheet);
  }

  async function addConduitList(rows){
    settleRacewayNames();
    const plan=planConduitListImport(rows.map(row=>({...readSheetRow(normalizeConduitRow(row),conduitColumns),ductbank_id:row.ductbank_id})), {
      ductbanks:tables.ductbanks?.getData?.() || [],
      conduits:conduitTable.getData()
    });
    await tables.ductbanks?.setData(plan.ductbanks);
    conduitTable.setData(plan.conduits);
    conduitTable.save();
    racewayNameSync.reset();
    handleChange();
    return plan;
  }

  function showConduitsWizard(){
    const fileInput=document.createElement('input');
    fileInput.type='file';
    fileInput.id='wizard-conduit-file';
    fileInput.accept='.csv,.xlsx';
    const sampleBtn=document.createElement('button');
    sampleBtn.type='button';
    sampleBtn.id='wizard-load-sample';
    sampleBtn.className='btn';
    sampleBtn.textContent='Load Sample';
    const status=document.createElement('p');
    status.id='wizard-status';
    status.setAttribute('role','status');
    const table=document.createElement('table');
    table.id='wizard-conduit-table';
    const addRow=(parent,tag,values,className='')=>{
      const tr=document.createElement('tr');
      if(className) tr.className=className;
      values.forEach(value=>{
        const cell=document.createElement(tag);
        cell.textContent=value;
        tr.appendChild(cell);
      });
      parent.appendChild(tr);
    };
    addRow(table.createTHead(),'th',['Ductbank Tag','Conduit ID']);
    const tbody=table.createTBody();
    const importRows=async read=>{
      try{
        const plan=await addConduitList(await read());
        status.textContent=describeConduitListImport(plan);
        tbody.innerHTML='';
        plan.rows.forEach(r=>addRow(tbody,'td',[r.ductbankTag,r.conduit_id],['no-ductbank','no-id'].includes(r.status)?'missing-tag-row':''));
      }catch(err){
        console.error('Failed to import conduits',err);
        status.textContent='The conduits could not be read. Nothing was added.';
      }
    };
    fileInput.addEventListener('change',()=>{
      const file=fileInput.files?.[0];
      if(file) importRows(()=>parseConduitFile(file));
    });
    sampleBtn.addEventListener('click',()=>importRows(async()=>{
      const res=await fetch('examples/ductbank_schedule_conduits.csv');
      if(!res.ok) throw new Error(`HTTP ${res.status}`);
      return parseCsv(await res.text());
    }));
    openModal({
      title:'Add/Import Conduits',
      description:'Choose a CSV or XLSX file with the columns ductbankTag, conduit_id, type, material and trade_size. The conduits are added to the schedule as soon as the file is read.',
      primaryText:'Close',
      secondaryText:null,
      render(body){
        body.append(createModalField('Conduit list',fileInput),sampleBtn,status,table);
        return fileInput;
      }
    });
  }

  const params=new URLSearchParams(window.location.search);
  if(params.get('expandAll')==='true'){
    getDuctbankRows().forEach(row=>{
      const btn = row.cells[0]?.querySelector('button');
      if(btn?.textContent==='\u25B6') btn.click();
    });
  }
  if(params.get('focus')==='ductbanks'){
    const tbl=document.getElementById('ductbankTable');
    if(tbl) tbl.scrollIntoView({behavior:'smooth',block:'start'});
  }
  if(params.get('showConduitsWizard')==='true') showConduitsWizard();

  // Validation button and lint panel
  const validateBtn=document.getElementById('validate-raceway-btn');
  const lintPanel=document.getElementById('lint-panel');
  const lintList=document.getElementById('lint-list');
  const lintCloseBtn=document.getElementById('lint-close-btn');

  function focusIssue(issue){
    if(!issue) return;
    let row, el;
    if(issue.table==='tray'){
      row=document.querySelectorAll('#trayTable tbody tr')[issue.row];
      el=row?row.querySelector(`[name="${issue.col}"]`):null;
    }else if(issue.table==='conduit'){
      row=document.querySelectorAll('#conduitTable tbody tr')[issue.row];
      el=row?row.querySelector(`[name="${issue.col}"]`):null;
    }else if(issue.table==='ductbank'){
      const rows=getDuctbankRows();
      row=rows[issue.row];
      el=row?row.cells[1].querySelector('input'):null;
    }
    if(el){
      el.focus();
      if(typeof el.scrollIntoView==='function') el.scrollIntoView({behavior:'smooth',block:'center'});
    }
  }

  function lintRaceways(){
    return collectRacewayIssues();
  }

  const exportRevitBtn = document.getElementById('export-revit-btn');
  if (exportRevitBtn) {
    exportRevitBtn.addEventListener('click', () => {
      const trays = dataStore.getTrays();
      const conduits = dataStore.getEveryConduit();
      const cables = dataStore.getCables();
      const projectName = 'CableTrayRoute Export';
      downloadRevitExport({ trays, conduits, cables, projectName });
    });
  }

  if(validateBtn){
    validateBtn.addEventListener('click',()=>{
      const issues=lintRaceways();
      lintList.innerHTML='';
      if(issues.length===0){
        const li=document.createElement('li');
        const { trays, conduits, ductbanks } = getRacewaySnapshot();
        li.textContent=trays.length || conduits.length || ductbanks.length
          ? 'No missing or duplicate data found. Fill and code rules are checked in the Design Rule Checker.'
          : 'Nothing to check. The schedule has no raceways.';
        lintList.appendChild(li);
      }else{
        issues.forEach(issue=>{
          const li=document.createElement('li');
          li.textContent=issue.message;
          li.addEventListener('click',()=>focusIssue(issue));
          lintList.appendChild(li);
        });
      }
      lintPanel.classList.remove('hidden');
      updateRacewayExperience();
    });
  }

  if(lintCloseBtn){
    lintCloseBtn.addEventListener('click',()=>{
      lintPanel.classList.add('hidden');
    });
  }

  requestAnimationFrame(() => {
    const trayRows = document.querySelectorAll('#trayTable tbody tr');
    const conduitRows = document.querySelectorAll('#conduitTable tbody tr');
    const dbRows = document.querySelectorAll('#ductbankTable tbody tr');
    if (dbRows.length || trayRows.length || conduitRows.length) {
      ensureDuctbankRows();
      emitSticky('samples-loaded','samplesLoaded');
      document.body.dataset.racewayReady = '1';
    }
  });
  e2eOpenDetailsAndControls();
  setReadyWhen('#raceway-load-samples', 'data-raceway-ready', 'raceway-ready-beacon');

  // Reload all three tables whenever a remote collaborator's patch is applied
  document.addEventListener('ctr:remote-applied', () => {
    // Show the stored rows as they are: reading them as sample data would drop
    // the fields samples do not have, such as slots and catalog products.
    window.loadDuctbanks?.();
    ensureDuctbankRows();
    trayTable.setData(dataStore.getTrays());
    showStoredConduits();
    racewayNameSync.reset();
    updateRacewayExperience();
  });

  // --- Tour ---
  const tourBtn = document.getElementById('tour-btn');
  if (tourBtn) {
    tourBtn.addEventListener('click', () => startTour(RACEWAY_TOUR_STEPS, 'racewaySchedule'));
  }
});

