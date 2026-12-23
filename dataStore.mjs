/**
 * Centralized data store wrapper around localStorage with typed getters and setters
 * for core schedule data. Emits simple change events.
 */

// Removed Ajv dependency to avoid bundling issues in the browser.
// Implement a lightweight manual validator instead.

/**
 * @typedef {{[key:string]:any}} GenericRecord
 * @typedef {GenericRecord} Tray
 * @typedef {GenericRecord} Cable
 * @typedef {GenericRecord} Ductbank
 * @typedef {GenericRecord} Conduit
 */

// Revit parser is an ES module and exports the `parseRevit` helper
// directly. Import it with a named import so it works consistently in
// both the browser and Node test environments.
import { parseRevit } from './src/importers/revit.mjs';
import { planCadImport } from './src/importers/cadMerge.mjs';
import { csvRow } from './utils/csv.mjs';
import { renameCableRaceways } from './analysis/racewayReferences.mjs';
import { listEveryConduit } from './analysis/projectConduits.mjs';
import { withoutReplacedDimensions } from './utils/cableDimensions.mjs';
import { startPerformanceMeasurement } from './src/performance/performanceMetrics.js';
import { COMPACT_SYNTHESIS_KEYS, isCompactSynthesisKey, isDeviceEvidenceEnvelope, packDeviceEvidence, unpackDeviceEvidence } from './utils/designSynthesisDeviceEvidenceCodec.mjs';
import { resolveActiveProjectName, uniqueProjectName } from './src/projectContext.js';
import {
  announceUnsavedStudies,
  asStored,
  discardUnsavedStudies,
  hasUnsavedStudies,
  keepUnsavedStudies,
  withUnsavedProvenance,
  withUnsavedStudies
} from './src/unsavedStudies.mjs';
import { endQuickCalculation, hold, holdsWrites, listHeld, mergeHeld, readHeld, withStoredProject } from './src/quickCalculation.mjs';
import { withTypedRoutingRows } from './src/routing/typedRoutingRows.mjs';
import { createScratchStore } from './src/scratchStore.mjs';
import { giveStudiesTo } from './src/studyIdentity.mjs';
import { isProjectSettingKey, sanitizeProjectSettings } from './src/projectSettingKeys.js';
import { assertShownCaseIsActive, casesAfterRun, heldCaseProvenance } from './src/studyCases.mjs';
import {
  createImportableProjectSnapshot,
  isVersionedProjectSnapshot,
  prepareProjectSnapshotForSave
} from './src/projectSnapshot.js';
import { buildOneLineProjectView, hashProjectInputs, normalizeOneLineReferences, normalizeProjectEntities } from './analysis/projectIntegration.mjs';
import { editSiteData, projectMetaWithSite, resolveSiteData, siteDataForFingerprint } from './analysis/siteData.mjs';
import { normalizeStudyResultsArcFlashUnits } from './analysis/arcFlashResultUnits.mjs';
import { normalizeCableOperatingVoltage } from './analysis/cableOperatingVoltage.mjs';
import { validateAndNormalizeCanonicalProject } from './src/canonicalProject.mjs';
import {
  getProjectEntityDeletionImpact as buildProjectEntityDeletionImpact,
  getProjectReferenceDiagnostics as buildProjectReferenceDiagnostics,
  propagateProjectEntityLifecycle,
  relinkMovedCableEnds
} from './analysis/projectEntityLifecycle.mjs';
import {
  PROJECT_SCHEMA_VERSION,
  formatProjectSchemaErrors,
  upgradeProjectImport
} from './src/projectSchema.js';
import { updateRecordStore } from './analysis/studyInputRecord.mjs';
import { createRunSource } from './src/studyRunSource.mjs';
import {
  assessStudyRun,
  assessUsedStudies,
  buildStudyProvenance,
  captureStudyRunContext as captureLifecycleRunContext,
  dependencySnapshot,
  fingerprintStudyValue,
  isFailedRunOverSavedResult,
  listRunDifferences,
  selectStudySettings,
  getStudyDependencies,
  getStudyDefinition,
  STUDY_LIFECYCLE_SCHEMA_VERSION
} from './analysis/studyLifecycle.mjs';
import {
  PROJECT_KEY,
  beginProjectMutationBatch,
  endProjectMutationBatch,
  getProjectSchemaLoadError,
  getProjectState,
  getScenarioListState,
  getKnownScenarioNames,
  removeProjectKey,
  setProjectState,
  setScenarioListState,
  registerScenario,
  getCurrentScenarioNameState,
  setProjectKey,
  setCurrentScenarioNameState,
  isValidScenarioName,
  readScenarioTexts,
  readScenarioValue,
  refreshScenarioCacheFromStorageEvent,
  writeScenarioValue,
  writeScenarioSessionValue,
  removeScenarioValue,
  listScenarioKeysState,
  listLeftoverScenarioNames,
  clearScenarioStorage,
  cloneScenarioStorage,
  writeSavedProject,
  readSavedProject,
  removeSavedProject,
  listSavedProjects,
  listAppSettingKeys,
  clearWorkingCopy,
  clearProjectHistory,
  readAppSetting,
  writeAppSetting,
  wasSavedProjectMigrated,
  clearConduitCache,
  captureProjectTransactionSnapshot,
  restoreProjectTransactionSnapshot,
  getProjectStorageDiagnostics,
  claimWorkingCopy,
  getOutOfDateTabMessage,
  getProjectName,
  getProjectNameFromOtherTab,
  getStoredScenarioNames,
  refuseOutOfDateWrite,
  showStorageBanner,
  onProjectChange
} from './projectStorage.js';

registerScenario(getCurrentScenarioNameState());

export function listScenarios() {
  return [...getScenarioListState()];
}

export function getCurrentScenario() {
  return getCurrentScenarioNameState();
}

export function switchScenario(name) {
  if (!name || refuseOutOfDateWrite()) return;
  // Records stored under a scenario this project does not have are another
  // project's.
  if (!getKnownScenarioNames().includes(name)) clearScenarioStorage(name);
  registerScenario(name);
  setCurrentScenarioNameState(name);
  projectInputFingerprintCache = null;
  emit('scenario', getCurrentScenarioNameState());
}

export function cloneScenario(newName, from = getCurrentScenarioNameState()) {
  if (!newName || refuseOutOfDateWrite()) return;
  cloneScenarioStorage(from, newName);
  oneLineProjectViewCache.delete(newName);
  registerScenario(newName);
}

export function compareStudies(a, b) {
  const first = read(KEYS.studies, {}, a);
  const second = read(KEYS.studies, {}, b);
  return { [a]: first, [b]: second };
}

/**
 * Read the core project state for a named scenario without changing the
 * active scenario. Scenario Comparison uses this read-only snapshot so every
 * compared domain comes from the same scenario revision.
 *
 * @param {string} scenarioName
 * @returns {Object}
 */
export function getScenarioSnapshot(scenarioName) {
  const scenario = scenarioName || getCurrentScenarioNameState();
  const snapshot = {
    scenario,
    equipment: read(KEYS.equipment, [], scenario),
    loads: read(KEYS.loads, [], scenario),
    panels: read(KEYS.panels, [], scenario),
    cables: read(KEYS.cables, [], scenario),
    trays: read(KEYS.trays, [], scenario),
    conduits: read(KEYS.conduits, [], scenario),
    ductbanks: read(KEYS.ductbanks, [], scenario),
    oneLine: read(KEYS.oneLine, { activeSheet: 0, sheets: [] }, scenario),
    studies: read(KEYS.studies, {}, scenario),
    studyProvenance: read(EXTRA_KEYS.studyProvenance, {}, scenario),
    studyApprovals: read(EXTRA_KEYS.studyApprovals, {}, scenario),
    designBasis: read(EXTRA_KEYS.designBasis, null, scenario),
  };
  const lifecycle = getScenarioStudyLifecycleContext(scenario, snapshot);
  return {
    ...snapshot,
    projectMeta: lifecycle.projectMeta,
    settings: lifecycle.settings,
    studyContext: lifecycle,
  };
}

function getScenarioStudyLifecycleContext(scenario, snapshot) {
  const projectMeta = read(EXTRA_KEYS.projectMeta, {}, scenario) || {};
  const studies = snapshot.studies && typeof snapshot.studies === 'object' ? snapshot.studies : {};
  const studyProvenance = snapshot.studyProvenance && typeof snapshot.studyProvenance === 'object'
    ? snapshot.studyProvenance : {};
  const settingKeys = new Set(['studySettings', 'tccSettings', 'trayHardwareCatalogCustomProducts']);
  Object.keys(studies).forEach(studyKey => getStudyDefinition(studyKey).settings.forEach(key => settingKeys.add(key)));
  Object.keys(studyProvenance).forEach(studyKey => getStudyDefinition(studyKey).settings.forEach(key => settingKeys.add(key)));
  const settings = Object.fromEntries([...settingKeys].sort().map(key => [key, read(key, null, scenario)]));
  const recordStore = read(EXTRA_KEYS.studyInputRecords, null, scenario);
  // As a run records it, so that a scenario's results are not all "Not confirmed" in the comparison.
  const projectIdentity = getStudyProjectIdentity(projectMeta);
  const currentContexts = {};
  const dependencySnapshots = studyKey => {
    const savedDependencies = studyProvenance?.[studyKey]?.dependencies;
    const dependencyKeys = Array.isArray(savedDependencies)
      ? savedDependencies.map(entry => entry.studyKey).filter(Boolean)
      : getStudyDependencies(studyKey).filter(dependency => Object.prototype.hasOwnProperty.call(studies, dependency));
    return Object.fromEntries([...new Set(dependencyKeys)]
      .map(dependency => [dependency, dependencySnapshot(studies[dependency], studyProvenance?.[dependency])]));
  };
  const assess = (studyKey, chain) => {
    const saved = studyProvenance?.[studyKey] || {};
    const definition = getStudyDefinition(studyKey);
    const studySettings = selectStudySettings(studyKey, key => settings[key]);
    const context = currentContexts[studyKey] ??= captureLifecycleRunContext(studyKey, {
      inputs: saved.inputsSnapshot === undefined ? null : saved.inputsSnapshot,
      options: saved.optionsSnapshot === undefined ? null : saved.optionsSnapshot,
      settings: studySettings,
      ...runSource(scenario, studySettings),
      dependencies: dependencySnapshots(studyKey),
      projectIdentity,
      scenario,
      modelRevision: definition.modelRevision,
      calculationRevision: definition.calculationRevision,
    });
    return assessStudyRun(studyKey, studies[studyKey], saved, context, assessUsedStudies(studyKey, saved, chain, assess), recordStore);
  };
  const assessments = Object.fromEntries([...new Set([...Object.keys(studies), ...Object.keys(studyProvenance)])]
    .filter(studyKey => !studyKey.startsWith('_')).sort().map(studyKey => [studyKey, assess(studyKey, new Set([studyKey]))]));
  return {
    schemaVersion: STUDY_LIFECYCLE_SCHEMA_VERSION,
    scenario,
    projectMeta,
    projectIdentity,
    settings,
    currentContexts,
    currentStudyContexts: currentContexts,
    assessments,
    precomputedAssessments: assessments,
  };
}

const KEYS = {
  // Preferred property names
  trays: 'traySchedule',
  cables: 'cableSchedule',
  cableTypicals: 'cableTypicals',
  ductbanks: 'ductbankSchedule',
  conduits: 'conduitSchedule',
  panels: 'panelSchedule',
  loads: 'loadList',
  equipment: 'equipment',
  oneLine: 'oneLineDiagram',
  studies: 'studyResults',
  // Legacy aliases for backward compatibility
  traySchedule: 'traySchedule',
  cableSchedule: 'cableSchedule',
  ductbankSchedule: 'ductbankSchedule',
  conduitSchedule: 'conduitSchedule',
  panelSchedule: 'panelSchedule',
  loadList: 'loadList',
  equipmentList: 'equipment',
  oneLineDiagram: 'oneLineDiagram'
};

const EXTRA_KEYS = {
  equipmentColumns: 'equipmentColumns',
  collapsedGroups: 'collapsedGroups',
  cableSchedulePreset: 'cableSchedulePreset',
  cableTemplates: 'cableTemplates',
  cableTagSettings: 'cableTagSettings',
  cableChangeLog: 'cableChangeLog',
  loadListViewPreset: 'loadListViewPreset',
  equipmentListViewPreset: 'equipmentListViewPreset',
  racewayScheduleViewPreset: 'racewayScheduleViewPreset',
  equipmentFilterPresets: 'equipmentFilterPresets',
  trayHardwareCatalogCustomProducts: 'trayHardwareCatalogCustomProducts',
  bimCoordinationSnapshot: 'bimCoordinationSnapshot',
  bimCoordinationIssues: 'bimCoordinationIssues',
  drcAcceptedFindings: 'drcAcceptedFindings',
  studyApprovals: 'studyApprovals',
  studyProvenance: 'studyProvenance',
  studyInputRecords: 'studyInputRecords',
  studyCases: 'studyCases',
  cathodicProtectionDraft: 'cathodicProtectionDraft',
  reportSnapshots: 'reportSnapshots',
  lifecyclePackages: 'lifecyclePackages',
  deliverableArtifacts: 'deliverableArtifacts',
  fieldExecutionRecords: 'fieldExecutionRecords',
  fieldObservations: 'fieldObservations',
  fieldObservationQueue: 'fieldObservationQueue',
  procurementRegister: 'procurementRegister',
  projectMeta: 'projectMeta',
  siteData: 'siteData',
  designBasis: 'designBasis',
  designGateApprovals: 'designGateApprovals',
  coachAuditTrail: 'coachAuditTrail',
  groundGridSoilMeasurements: 'groundGridSoilMeasurements',
  groundGridRiskPoints: 'groundGridRiskPoints',
  mccLineups: 'mccLineups',
  switchingProcedures: 'switchingProcedures',
  transferStudySteps: 'transferStudySteps',
};

const LEGACY_STUDIES_SETTING_KEY = 'studies';
const PROJECT_INPUT_KEYS = new Set([
  KEYS.equipment,
  KEYS.loads,
  KEYS.panels,
  KEYS.cables,
  KEYS.trays,
  KEYS.conduits,
  KEYS.ductbanks,
  KEYS.oneLine,
  EXTRA_KEYS.projectMeta,
  EXTRA_KEYS.siteData,
  EXTRA_KEYS.designBasis,
]);
const ONE_LINE_VIEW_INPUT_KEYS = new Set([
  KEYS.equipment,
  KEYS.loads,
  KEYS.panels,
  KEYS.cables,
  KEYS.oneLine,
]);
let projectInputFingerprintCache = null;
let projectInputFingerprintScenario = '';
const ONE_LINE_VIEW_CACHE_SYMBOL = Symbol.for('cabletrayroute.oneLineProjectViewCache');
const oneLineProjectViewCache = globalThis[ONE_LINE_VIEW_CACHE_SYMBOL] instanceof Map
  ? globalThis[ONE_LINE_VIEW_CACHE_SYMBOL]
  : new Map();
globalThis[ONE_LINE_VIEW_CACHE_SYMBOL] = oneLineProjectViewCache;

onProjectChange(() => {
  projectInputFingerprintCache = null;
  projectInputFingerprintScenario = '';
  oneLineProjectViewCache.clear();
});

export const STORAGE_KEYS = { ...KEYS, ...EXTRA_KEYS };

const listeners = {};
let deferredEvents = null;

/**
 * Second argument passed to listeners for changes that another browser tab
 * made. The working copy in localStorage is shared by every tab, so handlers
 * that persist this tab's project (save-on-change) must ignore these: the
 * other tab may have opened a different project.
 */
const REMOTE_CHANGE = Object.freeze({ remote: true });

function emit(event, detail, meta) {
  if (deferredEvents) {
    deferredEvents.set(event, { detail, meta });
    return;
  }
  (listeners[event] || []).forEach(fn => {
    try { fn(detail, meta); } catch (e) { console.error(e); }
  });
}

/**
 * True when a change event came from another tab's `storage` event.
 * @param {{remote?:boolean}|undefined} meta Second listener argument.
 * @returns {boolean}
 */
export function isRemoteChange(meta) {
  return meta?.remote === true;
}

/**
 * Subscribe to change events. Handlers receive `(detail, meta)`; `meta` is
 * `{ remote: true }` when the change came from another tab (see
 * isRemoteChange) and undefined for changes made in this tab.
 * @param {string} event
 * @param {(data:any, meta?:{remote?:boolean})=>void} handler
 */
export function on(event, handler) {
  if (!listeners[event]) listeners[event] = [];
  listeners[event].push(handler);
}

/**
 * Remove an event listener.
 * @param {string} event
 * @param {(data:any)=>void} handler
 */
export function off(event, handler) {
  const arr = listeners[event];
  if (!arr) return;
  const idx = arr.indexOf(handler);
  if (idx >= 0) arr.splice(idx, 1);
}

// Propagate localStorage changes across browser tabs/windows. When one page
// updates a schedule (e.g. cables from the One-Line view), other open pages
// need to receive the same event so their UIs stay in sync. The `storage`
// event only fires in other tabs, so we translate the changed key back into
// our internal event name and emit it.
const crossWindowKeys = new Set([
  ...Object.values(KEYS),
  ...Object.values(EXTRA_KEYS),
  ...COMPACT_SYNTHESIS_KEYS
]);

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', e => {
    if (!e.key) return;
    const scenarioPrefix = `${getCurrentScenarioNameState()}:`;
    if (!e.key.startsWith(scenarioPrefix)) return;
    const key = e.key.slice(scenarioPrefix.length);
    if (!key || key.includes(':')) return;
    if (!crossWindowKeys.has(key)) return;
    try {
      const stored = e.newValue ? JSON.parse(e.newValue) : undefined;
      const val = isCompactSynthesisKey(key) ? unpackDeviceEvidence(stored) : stored;
      if (PROJECT_INPUT_KEYS.has(key)) projectInputFingerprintCache = null;
      if (ONE_LINE_VIEW_INPUT_KEYS.has(key)) oneLineProjectViewCache.delete(getCurrentScenarioNameState());
      // Refresh this bundle's cache before notification, regardless of the
      // registration order of the separate project-storage listener.
      if (isCompactSynthesisKey(key)) refreshScenarioCacheFromStorageEvent(key, e.newValue);
      emit(key, val, REMOTE_CHANGE);
    } catch (err) {
      console.warn('storage event: failed to parse value for key', e.key, err);
    }
  });
}

function read(key, fallback, scenario = getCurrentScenarioNameState()) {
  const held = readHeld(scenario, key);
  if (held) return held.value === undefined ? fallback : held.value;
  const stored = readScenarioValue(key, fallback, scenario);
  return isCompactSynthesisKey(key) ? unpackDeviceEvidence(stored) : stored;
}

/** Outside an ordinary browser page (Node, jsdom, the ?e2e test pages) the working copy counts as a project. */
function countsAsProject() {
  if (typeof window === 'undefined') return true;
  if (!window.location?.href || /jsdom/i.test(window.navigator?.userAgent || '')) return true;
  return new URLSearchParams(window.location?.search || '').has('e2e');
}

export function hasNamedProjectContext() {
  if (countsAsProject()) return true;
  let storedProjectName = '';
  try {
    storedProjectName = getProjectName() || '';
  } catch (e) {
    console.warn('Failed to read active project context', e);
  }
  const projectId = resolveActiveProjectName(window.currentProjectId, storedProjectName);
  if (projectId && window.currentProjectId !== projectId) {
    window.currentProjectId = projectId;
  }
  return Boolean(projectId);
}

/** Drop what was worked out from a value that has changed. */
function forgetDerived(key, scenario) {
  if (PROJECT_INPUT_KEYS.has(key)) projectInputFingerprintCache = null;
  if (ONE_LINE_VIEW_INPUT_KEYS.has(key)) oneLineProjectViewCache.delete(scenario);
}

/** In a quick calculation the page keeps the value to itself (src/quickCalculation.mjs). */
function holdValue(key, value, scenario) {
  const stored = withStoredProject(() => read(key, undefined, scenario));
  if (!hold(scenario, key, value, stored)) return false;
  forgetDerived(key, scenario);
  emit(key, value ?? null);
  return true;
}

function write(key, value, scenario = getCurrentScenarioNameState(), options = {}) {
  try {
    const visible = isCompactSynthesisKey(key) ? unpackDeviceEvidence(value) : value;
    if (holdsWrites(key)) return holdValue(key, visible, scenario);
    if (isCompactSynthesisKey(key)) {
      const current = unpackDeviceEvidence(readScenarioValue(key, null, scenario));
      if (isDeviceEvidenceEnvelope(visible) || isDeviceEvidenceEnvelope(current)) {
        throw new Error('Device evidence is corrupted or uses an unsupported encoding; the stored data was preserved.');
      }
    }
    const stored = isCompactSynthesisKey(key) ? packDeviceEvidence(visible) : visible;
    const changed = writeScenarioValue(key, stored, scenario, options);
    if (!changed) return false;
    forgetDerived(key, scenario);
    emit(key, visible);
    return true;
  } catch (e) {
    console.error('Failed to store', key, e);
    return false;
  }
}

// Opening a project replaces the records of the one that was open. A record
// with the same id is not that record renamed, so nothing is carried over.
const REPLACES_PROJECT = Object.freeze({ replacesProject: true });

/** A getter that tidies stored records is not a change the user made. */
function tidyOnRead(key, records) {
  if (readHeld(getCurrentScenarioNameState(), key)) write(key, records);
  else withStoredProject(() => write(key, records));
}

function writeCanonicalCollection(collection, key, previousRecords, nextRecords, scenario, options = {}) {
  if (options.replacesProject === true) return write(key, nextRecords, scenario, options);
  const lifecycle = propagateProjectEntityLifecycle({
    collection,
    previousRecords,
    nextRecords,
    loads: read(KEYS.loads, [], scenario),
    cables: read(KEYS.cables, [], scenario),
    oneLine: read(KEYS.oneLine, { activeSheet: 0, sheets: [] }, scenario)
  });
  const ownsEventBatch = !deferredEvents;
  if (ownsEventBatch) beginEventBatch();
  beginProjectMutationBatch();
  try {
    const changed = write(key, nextRecords, scenario, options);
    if (!changed) return false;
    if (key !== KEYS.loads && lifecycle.loads.changed) write(KEYS.loads, lifecycle.loads.value, scenario);
    if (key !== KEYS.cables && lifecycle.cables.changed) write(KEYS.cables, lifecycle.cables.value, scenario);
    if (lifecycle.oneLine.changed) {
      setOneLine(lifecycle.oneLine.value, scenario, { captureRevision: false });
    }
    return true;
  } finally {
    endProjectMutationBatch();
    if (ownsEventBatch) flushEventBatch();
  }
}

/**
 * @returns {Tray[]}
 */
export const getTrays = () => read(KEYS.trays, []);
/**
 * @param {Tray[]} trays
 */
export const setTrays = trays => write(KEYS.trays, trays);

/**
 * @returns {Cable[]}
 */
export const getCables = () => {
  const raw = read(KEYS.cables, []);
  const normalized = normalizeProjectEntities({
    equipment: getEquipment(),
    loads: getLoads(),
    cables: raw,
  }).cables;
  if (JSON.stringify(raw) !== JSON.stringify(normalized)) tidyOnRead(KEYS.cables, normalized);
  return normalized;
};
/** Every edit of a cable is stored here, so a changed size takes the old cable's hidden diameter along everywhere. */
function dropReplacedDimensions(previous, cables) {
  const before = new Map((previous || []).filter(cable => cable?.id).map(cable => [cable.id, cable]));
  return Array.isArray(cables) ? cables.map(cable => withoutReplacedDimensions(before.get(cable?.id), cable)) : cables;
}

/**
 * @param {Cable[]} cables
 */
export const setCables = (cables, options = {}) => {
  const scenario = options.scenario || getCurrentScenarioNameState();
  const previous = read(KEYS.cables, [], scenario);
  const equipment = getEquipment();
  // Not getLoads(), which rewrites the stored loads in the page's own shape.
  const loads = read(KEYS.loads, [], scenario);
  const normalized = normalizeProjectEntities({
    equipment,
    loads,
    cables: options.replacesProject === true
      ? cables
      : relinkMovedCableEnds(previous, dropReplacedDimensions(previous, cables), { equipment, panels: read(KEYS.panels, [], scenario), loads }),
  }).cables;
  return writeCanonicalCollection('cables', KEYS.cables, previous, normalized, scenario, options);
};

/**
 * Read the cable schedule for a specific named scenario without switching the
 * active scenario.  Used by the scenario comparison UI.
 * @param {string} scenarioName
 * @returns {Cable[]}
 */
export const getCablesForScenario = scenarioName => read(KEYS.cables, [], scenarioName);

/**
 * Read the tray schedule for a specific named scenario without switching the
 * active scenario.  Used by the scenario comparison UI.
 * @param {string} scenarioName
 * @returns {Tray[]}
 */
export const getTraysForScenario = scenarioName => read(KEYS.trays, [], scenarioName);

export const getCableTypicals = () => read(KEYS.cableTypicals, []);
export const setCableTypicals = typicals => write(KEYS.cableTypicals, typicals);

export const getCableTemplates = () => read(EXTRA_KEYS.cableTemplates, []);
export const setCableTemplates = templates => write(EXTRA_KEYS.cableTemplates, templates);

export const getCableTagSettings = () => read(EXTRA_KEYS.cableTagSettings, {});
export const setCableTagSettings = settings => write(EXTRA_KEYS.cableTagSettings, settings);

export const getCableChangeLog = () => read(EXTRA_KEYS.cableChangeLog, []);
export const setCableChangeLog = entries => write(EXTRA_KEYS.cableChangeLog, entries);


export const getEquipmentFilterPresets = () => read(EXTRA_KEYS.equipmentFilterPresets, []);
export const setEquipmentFilterPresets = presets => write(EXTRA_KEYS.equipmentFilterPresets, presets);

export const getSwitchingProcedures = () => read(EXTRA_KEYS.switchingProcedures, []);
export const setSwitchingProcedures = procedures => write(EXTRA_KEYS.switchingProcedures, Array.isArray(procedures) ? procedures : []);
export const getTransferStudySteps = () => read(EXTRA_KEYS.transferStudySteps, []);
export const setTransferStudySteps = steps => write(EXTRA_KEYS.transferStudySteps, Array.isArray(steps) ? steps : []);

export const getTrayHardwareCatalogCustomProducts = () => read(EXTRA_KEYS.trayHardwareCatalogCustomProducts, []);
export const setTrayHardwareCatalogCustomProducts = products => write(EXTRA_KEYS.trayHardwareCatalogCustomProducts, products);

/**
 * DRC accepted findings — engineer "Accept Risk" annotations persisted per scenario.
 * Each entry: { key, ruleId, location, note, reviewedBy?, acceptedAt }
 * @returns {object[]}
 */
export const getDrcAcceptedFindings = () => read(EXTRA_KEYS.drcAcceptedFindings, []);
export const setDrcAcceptedFindings = list => write(EXTRA_KEYS.drcAcceptedFindings, list);

/**
 * Study-level engineer approval / PE stamp records.
 * Keyed by study name (e.g. 'arcFlash', 'loadFlow', 'shortCircuit').
 * Each entry: { status: 'pending'|'flagged', reviewedBy, approvedAt, note }
 * @returns {Object.<string, {status:string, reviewedBy:string, approvedAt:string, note:string}>}
 */
export const getStudyApprovals = () => read(EXTRA_KEYS.studyApprovals, {});

/**
 * Set or merge the approval record for a single study.
 * @param {string} studyKey
 * @param {{status?:string, reviewedBy?:string, approvedAt?:string, note?:string}} approval
 */
export const setStudyApproval = (studyKey, approval) => {
  const all = getStudyApprovals();
  const status = approval?.status === 'flagged' ? 'flagged' : 'pending';
  all[studyKey] = {
    ...all[studyKey],
    ...approval,
    status,
    reviewedBy: typeof approval?.reviewedBy === 'string' ? approval.reviewedBy : (all[studyKey]?.reviewedBy || ''),
    approvedAt: typeof approval?.approvedAt === 'string' ? approval.approvedAt : (all[studyKey]?.approvedAt || ''),
    note: typeof approval?.note === 'string' ? approval.note : (all[studyKey]?.note || ''),
  };
  // The run this review is about. A later run needs a review of its own (analysis/studyReview.mjs).
  const reviewedRun = getStudyProvenance()?.[studyKey]?.capturedAt;
  if (reviewedRun) all[studyKey].reviewedRun = reviewedRun;
  else delete all[studyKey].reviewedRun;
  write(EXTRA_KEYS.studyApprovals, all);
};

/**
 * Remove the approval record for a single study (resets to "no review").
 * @param {string} studyKey
 */
export const clearStudyApproval = studyKey => {
  const all = getStudyApprovals();
  delete all[studyKey];
  write(EXTRA_KEYS.studyApprovals, all);
};

// ---------------------------------------------------------------------------
// Report package snapshots
// ---------------------------------------------------------------------------

/** Return all saved report package snapshots keyed by snapshot id. */
export const getReportSnapshots = () => read(EXTRA_KEYS.reportSnapshots, {});

/**
 * Persist a report package snapshot.
 * @param {string} id - snapshot identifier (e.g. 'pkg-1234567890')
 * @param {object} pkg - serializable ReportPackage object
 */
export const setReportSnapshot = (id, pkg) => {
  const all = getReportSnapshots();
  all[id] = pkg;
  write(EXTRA_KEYS.reportSnapshots, all);
};

/**
 * Delete a saved report package snapshot.
 * @param {string} id
 */
export const deleteReportSnapshot = id => {
  const all = getReportSnapshots();
  delete all[id];
  write(EXTRA_KEYS.reportSnapshots, all);
};

// ---------------------------------------------------------------------------
// Lifecycle packages (Gap #71 — project model governance)
// ---------------------------------------------------------------------------

/** Return all saved lifecycle packages as an array, newest first. */
export const getLifecyclePackages = () => read(EXTRA_KEYS.lifecyclePackages, []);

/**
 * Append a lifecycle package to storage.
 * @param {object} pkg - serializable LifecyclePackage object
 */
export const addLifecyclePackage = pkg => {
  const list = getLifecyclePackages();
  list.unshift(pkg); // newest first
  write(EXTRA_KEYS.lifecyclePackages, list);
};

/**
 * Delete a lifecycle package by id.
 * @param {string} id
 */
export const deleteLifecyclePackage = id => {
  const list = getLifecyclePackages().filter(p => p.id !== id);
  write(EXTRA_KEYS.lifecyclePackages, list);
};

// Structured deliverable records connect page exports back to the project.
// Each artifact carries its own source fingerprint, revision, status, and
// included-section manifest so downstream packages can identify stale inputs.
export const getDeliverableArtifacts = () => read(EXTRA_KEYS.deliverableArtifacts, []);
export const setDeliverableArtifacts = artifacts => write(
  EXTRA_KEYS.deliverableArtifacts,
  Array.isArray(artifacts) ? artifacts : []
);
export const upsertDeliverableArtifact = artifact => {
  if (!artifact || typeof artifact !== 'object' || !artifact.id) return;
  const artifacts = getDeliverableArtifacts();
  const index = artifacts.findIndex(item => item?.id === artifact.id);
  if (index >= 0) artifacts[index] = artifact;
  else artifacts.unshift(artifact);
  setDeliverableArtifacts(artifacts);
};

// Field execution records are keyed by stable record type and source tag.
// The presentation can evolve independently from this shared project data.
export const getFieldExecutionRecords = () => read(EXTRA_KEYS.fieldExecutionRecords, []);
export const setFieldExecutionRecords = records => write(
  EXTRA_KEYS.fieldExecutionRecords,
  Array.isArray(records) ? records : []
);

// Offline-first field observations and their pending project-save queue.
// Attachments are metadata/data-URI records owned by the active project.
export const getFieldObservations = () => read(EXTRA_KEYS.fieldObservations, []);
export const setFieldObservations = observations => write(
  EXTRA_KEYS.fieldObservations,
  Array.isArray(observations) ? observations : []
);
export const getFieldObservationQueue = () => read(EXTRA_KEYS.fieldObservationQueue, []);
export const setFieldObservationQueue = queue => write(
  EXTRA_KEYS.fieldObservationQueue,
  Array.isArray(queue) ? queue : []
);

// Procurement schedule workflow state. The procurement page owns the record
// shape while storage keeps it scenario-aware and included in project exports.
export const getProcurementRegister = () => read(EXTRA_KEYS.procurementRegister, []);
export const setProcurementRegister = records => write(
  EXTRA_KEYS.procurementRegister,
  Array.isArray(records) ? records : []
);

// Canonical project identity and site context. Keep this separate from the
// display-only project name so every calculator and deliverable can bind to
// the same client, location, engineer, revision, and environmental values.
export const getProjectMeta = () => read(EXTRA_KEYS.projectMeta, {});
export const setProjectMeta = meta => write(
  EXTRA_KEYS.projectMeta,
  meta && typeof meta === 'object' && !Array.isArray(meta) ? meta : {}
);

// Wind, seismic, snow, soil, ambient, elevation and frequency, entered once for every page (analysis/siteData.mjs).
export const getSiteData = () => resolveSiteData(read(EXTRA_KEYS.siteData, null), getProjectMeta());
/** Change some site values; null or '' clears one. Throws with a message for the user when a value is out of range. */
export const updateSiteData = (patch, options) => write(EXTRA_KEYS.siteData, editSiteData(getSiteData(), patch, options));
/** The project details with the site values that older adapters read from them; a blank one is absent. */
export const getSiteProjectMeta = () => projectMetaWithSite(getProjectMeta(), getSiteData());

// Project-level design basis wizard settings
export const getDesignBasis = () => read(EXTRA_KEYS.designBasis, null);
export const setDesignBasis = basis => write(EXTRA_KEYS.designBasis, basis);
export const getDesignGateApprovals = () => read(EXTRA_KEYS.designGateApprovals, {});
export const setDesignGateApprovals = approvals => write(EXTRA_KEYS.designGateApprovals, approvals && typeof approvals === 'object' && !Array.isArray(approvals) ? approvals : {});


// Design Coach audit trail (Gap #79 — cross-study design coach)
// ---------------------------------------------------------------------------

export const getCoachAuditTrail = () => read(EXTRA_KEYS.coachAuditTrail, []);
export const setCoachAuditTrail = list => write(EXTRA_KEYS.coachAuditTrail, list);

// Ground grid advanced study persistence (Gap #74)
export const getGroundGridSoilMeasurements = () => read(EXTRA_KEYS.groundGridSoilMeasurements, []);
export const setGroundGridSoilMeasurements = list => write(EXTRA_KEYS.groundGridSoilMeasurements, list);
export const getGroundGridRiskPoints = () => read(EXTRA_KEYS.groundGridRiskPoints, []);
export const setGroundGridRiskPoints = list => write(EXTRA_KEYS.groundGridRiskPoints, list);

// MCC lineup layout persistence
export const getMccLineups = () => read(EXTRA_KEYS.mccLineups, []);
export const setMccLineups = lineups => write(EXTRA_KEYS.mccLineups, Array.isArray(lineups) ? lineups : []);

/**
 * Append a cable record to the existing cable schedule.
 * @param {Cable} cable
 */
export const addCable = cable => {
  const list = getCables();
  list.push(cable);
  setCables(list);
};

/**
 * @returns {Ductbank[]}
 */
export const getDuctbanks = () => read(KEYS.ductbanks, []);
/**
 * @param {Ductbank[]} banks
 */
export const setDuctbanks = banks => write(KEYS.ductbanks, banks);

/**
 * @returns {Conduit[]}
 */
export const getConduits = () => read(KEYS.conduits, []);
/**
 * @param {Conduit[]} conduits
 */
export const setConduits = conduits => write(KEYS.conduits, conduits);

/** Every conduit once: the ones in ductbanks, then the others. For lists and exports, not for writing back. */
export const getEveryConduit = () => listEveryConduit({ conduits: getConduits(), ductbanks: getDuctbanks() });

/**
 * Append a raceway record. If the object contains `tray_id` it is stored
 * with trays; otherwise it is assumed to be a conduit.
 * @param {Tray|Conduit} raceway
 */
export const addRaceway = raceway => {
  if (!raceway) return;
  if (raceway.tray_id) {
    const trays = getTrays();
    trays.push(raceway);
    setTrays(trays);
  } else {
    const conduits = getConduits();
    conduits.push(raceway);
    setConduits(conduits);
  }
};

/**
 * @returns {GenericRecord[]}
 */
export const getPanels = () => read(KEYS.panels, []);

/**
 * Read and normalize the four schedules consumed together by One-Line.
 * This avoids re-reading equipment and loads through dependent getters for
 * every render while preserving the individual getter APIs elsewhere.
 */
export function getOneLineScheduleCollections(scenario = getCurrentScenarioNameState()) {
  return normalizeOneLineScheduleCollections({
    equipment: read(KEYS.equipment, [], scenario),
    panels: read(KEYS.panels, [], scenario),
    loads: read(KEYS.loads, [], scenario),
    cables: read(KEYS.cables, [], scenario),
  });
}

/**
 * Pure counterpart of getOneLineScheduleCollections: normalizes raw schedule
 * arrays without touching storage, so callers holding a project snapshot
 * (e.g. the REST API) get exactly the records the browser studies see.
 * @param {{equipment?:GenericRecord[], panels?:GenericRecord[], loads?:GenericRecord[], cables?:GenericRecord[]}} raw
 * @returns {Map<string, GenericRecord[]>}
 */
export function normalizeOneLineScheduleCollections(raw = {}) {
  const list = value => (Array.isArray(value) ? value : []);
  const equipment = normalizeProjectEntities({
    equipment: list(raw.equipment).map(ensureEquipmentFields),
  }).equipment;
  const panels = normalizeProjectEntities({
    panels: list(raw.panels).map(ensurePanelFields),
  }).panels;
  const loads = normalizeProjectEntities({
    equipment,
    loads: list(raw.loads).map(ensureLoadFields),
  }).loads;
  // Opening a project fills a blank operating voltage from `voltage`. That must not read as a change since a run.
  const cables = normalizeProjectEntities({ equipment, loads, cables: normalizeCableOperatingVoltage(list(raw.cables)) }).cables;
  return new Map([
    ['equipment', equipment],
    ['panel', panels],
    ['load', loads],
    ['cable', cables],
  ]);
}

const DEFAULT_PANEL_CIRCUIT_COUNT = 42;
const MAX_PANEL_CIRCUITS = 512;

function normalizePanelCircuitCount(value) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return DEFAULT_PANEL_CIRCUIT_COUNT;
  return Math.min(parsed, MAX_PANEL_CIRCUITS);
}
/**
 * @param {GenericRecord} panel
 */
function ensurePanelFields(panel) {
  const normalized = {
    id: '',
    description: '',
    ref: '',
    voltage: '',
    manufacturer: '',
    model: '',
    catalog_number: '',
    catalogNumber: '',
    approved_part: false,
    catalog_source: '',
    catalog_last_verified: '',
    datasheet_url: '',
    bim_ref: '',
    phases: '',
    notes: '',
    mainRating: '',
    circuitCount: DEFAULT_PANEL_CIRCUIT_COUNT,
    ...panel
  };
  normalized.circuitCount = normalizePanelCircuitCount(normalized.circuitCount);
  return normalized;
}
/**
 * @param {GenericRecord[]} panels
 */
export const setPanels = (panels, options = {}) => {
  const scenario = options.scenario || getCurrentScenarioNameState();
  const source = options.preserveShape ? panels : panels.map(ensurePanelFields);
  const normalized = normalizeProjectEntities({ panels: source }).panels;
  return writeCanonicalCollection('panels', KEYS.panels, read(KEYS.panels, [], scenario), normalized, scenario, options);
};

/**
 * @returns {GenericRecord[]}
 */
export const getEquipment = () => {
  const raw = read(KEYS.equipment, []);
  const withFields = raw.map(ensureEquipmentFields);
  const normalized = normalizeProjectEntities({ equipment: withFields }).equipment;
  if (JSON.stringify(raw) !== JSON.stringify(normalized)) tidyOnRead(KEYS.equipment, normalized);
  return normalized;
};
/**
 * @param {GenericRecord[]} equipment
 */
function ensureEquipmentFields(eq) {
  return {
    id: '',
    ref: '',
    tag: '',
    description: '',
    voltage: '',
    category: '',
    subCategory: '',
    arrangement: '',
    width: '',
    depth: '',
    height: '',
    baseElevation: '',
    lineup: '',
    x: '',
    y: '',
    z: '',
    manufacturer: '',
    model: '',
    cyberAssetClass: '',
    cyberCriticality: '',
    firmwareVersion: '',
    protocols: [],
    cyberZone: '',
    remoteAccess: {},
    passwordPolicy: false,
    patchCurrent: false,
    cipEvidence: '',
    phases: '',
    notes: '',
    ...eq
  };
}

export const setEquipment = (list, options = {}) => {
  const scenario = options.scenario || getCurrentScenarioNameState();
  const source = options.preserveShape ? list : list.map(ensureEquipmentFields);
  const normalized = normalizeProjectEntities({ equipment: source }).equipment;
  return writeCanonicalCollection('equipment', KEYS.equipment, read(KEYS.equipment, [], scenario), normalized, scenario, options);
};

export const addEquipment = item => {
  const list = getEquipment();
  list.push(ensureEquipmentFields(item));
  setEquipment(list);
};

export const updateEquipment = (index, item) => {
  const list = getEquipment();
  if (index >= 0 && index < list.length) {
    list[index] = ensureEquipmentFields({ ...list[index], ...item });
    setEquipment(list);
  }
};

export const removeEquipment = index => {
  const list = getEquipment();
  if (index >= 0 && index < list.length) {
    list.splice(index, 1);
    setEquipment(list);
  }
};

/**
 * @typedef {Object} OneLineComponent
 * @property {string} id Unique identifier
 * @property {string} type Component type (equipment, panel, load)
 * @property {number} x X coordinate
 * @property {number} y Y coordinate
 * @property {string} [label] Display label
 * @property {string} [ref] Linked schedule id
 * @property {{target:string, cable?:Cable}[]} [connections] Connections to other components with optional cable spec
 * @property {string} [layer] Named layer id this component belongs to (Gap #51)
 */

/**
 * @typedef {Object} OneLineLayer
 * @property {string} id Unique layer identifier
 * @property {string} name Display name
 * @property {boolean} visible Whether components on this layer are rendered
 * @property {boolean} locked Whether components on this layer are selectable/editable
 */

/**
 * @typedef {Object} OneLineSheet
 * @property {string} name
 * @property {OneLineComponent[]} components
 * @property {OneLineLayer[]} [layers] Named layers for this sheet (Gap #51)
 */

/**
 * Retrieve the saved one-line diagram. Supports legacy single-sheet format.
 * @returns {{activeSheet:number, sheets:OneLineSheet[]}}
 */
export const getOneLine = (scenario = getCurrentScenarioNameState()) => {
  const cloneView = value => {
    if (typeof structuredClone === 'function') return structuredClone(value);
    return JSON.parse(JSON.stringify(value));
  };
  if (oneLineProjectViewCache.has(scenario)) {
    return cloneView(oneLineProjectViewCache.get(scenario));
  }
  const view = buildOneLineView(
    read(KEYS.oneLine, {}, scenario),
    // The scenario's own schedules: its diagram shows their cable sizes and lengths.
    () => oneLineReferencesFromSchedules(getOneLineScheduleCollections(scenario))
  );
  oneLineProjectViewCache.set(scenario, cloneView(view));
  return view;
};

function oneLineReferencesFromSchedules(schedules) {
  return {
    equipment: schedules.get('equipment'),
    panels: schedules.get('panel'),
    loads: schedules.get('load'),
    cables: schedules.get('cable'),
  };
}

/**
 * Normalize stored one-line data (legacy component array or sheet object) and
 * join it to the project schedules. Pure: storage access is left to callers.
 * @param {any} data Raw stored one-line value.
 * @param {() => object} resolveReferences Lazily supplies normalized schedules.
 * @returns {{activeSheet:number, sheets:OneLineSheet[]}}
 */
function buildOneLineView(data, resolveReferences) {
  const normalizeActiveSheet = value => (Number.isInteger(value) && value >= 0 ? value : 0);
  if (Array.isArray(data)) {
    const references = resolveReferences();
    // legacy array of components
    const normalized = normalizeOneLineReferences(
      { activeSheet: 0, sheets: [{ name: 'Sheet 1', components: data, connections: [], layers: [] }] },
      references
    );
    return buildOneLineProjectView(normalized, references);
  }
  if (data && Array.isArray(data.sheets)) {
    const references = resolveReferences();
    const normalized = normalizeOneLineReferences({
      activeSheet: normalizeActiveSheet(data.activeSheet),
      sheets: data.sheets.map(s => ({
        name: s.name,
        components: Array.isArray(s.components) ? s.components : [],
        connections: Array.isArray(s.connections) ? s.connections : [],
        layers: Array.isArray(s.layers) ? s.layers : [],
        // Gap #52: preserve background image underlay per sheet
        ...(s.backgroundImage ? { backgroundImage: s.backgroundImage } : {}),
        // Gap #50: preserve protection zone definitions per sheet
        ...(Array.isArray(s.protectionZones) ? { protectionZones: s.protectionZones } : {})
      }))
    }, references);
    return buildOneLineProjectView(normalized, references);
  }
  return { activeSheet: 0, sheets: [] };
}

/**
 * Build request-scoped study inputs from a saved project snapshot (the shape
 * produced by exportProject) without reading or writing storage. Server-side
 * study endpoints use this so concurrent requests never share mutable state
 * and see the same normalized one-line, cable schedule, and TCC settings that
 * the browser studies use.
 * @param {object} project Saved project data.
 * @returns {{oneLine:{activeSheet:number, sheets:OneLineSheet[]}, cables:Cable[], tccSettings:object|null}}
 */
export function buildProjectAnalysisModel(project = {}) {
  const source = project && typeof project === 'object' ? project : {};
  const schedules = normalizeOneLineScheduleCollections({
    equipment: source.equipment,
    panels: source.panels,
    loads: source.loads,
    cables: Array.isArray(source.cables) ? source.cables : source.cableSchedule,
  });
  const oneLine = buildOneLineView(
    source.oneLine ?? source.oneLineData ?? {},
    () => oneLineReferencesFromSchedules(schedules)
  );
  const tccSettings = source.settings?.tccSettings ?? source.tccSettings ?? null;
  return { oneLine, cables: schedules.get('cable'), tccSettings };
}
/**
 * Persist one-line sheets
 * @param {OneLineSheet[]} sheets
 */
const REVISION_KEY = 'oneLineRevisions';
const MAX_REVISION_COUNT = 6;
// Each revision holds a whole diagram and every scenario is stored more than once, so a large
// diagram's history would crowd out the project itself. Past this size no revisions are kept.
const MAX_REVISION_BYTES = 256 * 1024;

const revisionSize = revision => (JSON.stringify(revision) ?? 'null').length;
// Length of JSON.stringify({ time, sheets }) when `sheets` is already serialized.
const revisionSizeFrom = (time, serializedSheets) => '{"time":,"sheets":}'.length + JSON.stringify(time).length + serializedSheets.length;
const isPlainRevision = revision => revision && Number.isFinite(revision.time)
  && Object.keys(revision).join() === 'time,sheets';

// `sizes` holds each entry's serialized length, so the list's own length is
// "[" + the entries joined by "," + "]" and no entry is serialized twice.
function pruneRevisions(revisions, sizes = Array.isArray(revisions) ? revisions.map(revisionSize) : []) {
  if (!Array.isArray(revisions)) return [];
  if (revisions.length > MAX_REVISION_COUNT) {
    const excess = revisions.length - MAX_REVISION_COUNT;
    revisions.splice(0, excess);
    sizes.splice(0, excess);
  }
  if (MAX_REVISION_BYTES > 0) {
    let total = 2 + sizes.reduce((sum, size) => sum + size, 0) + Math.max(0, sizes.length - 1);
    while (revisions.length > 1 && total > MAX_REVISION_BYTES) {
      revisions.shift();
      total -= sizes.shift() + 1;
    }
    if (total > MAX_REVISION_BYTES) {
      revisions.length = 0;
    }
  }
  return revisions;
}

export const getRevisions = (scenario = getCurrentScenarioNameState()) => read(REVISION_KEY, [], scenario);

function addRevision(sheets, scenario = getCurrentScenarioNameState()) {
  const revs = getRevisions(scenario);
  const serialized = JSON.stringify(sheets);
  // A save that changed nothing since the newest revision (a repeated save of the same diagram) adds none.
  const newest = revs[revs.length - 1];
  const newestSheets = newest ? JSON.stringify(newest.sheets) : null;
  if (newestSheets === serialized) return;
  const time = Date.now();
  const newSize = revisionSizeFrom(time, serialized);
  if (MAX_REVISION_BYTES > 0 && newSize + 2 > MAX_REVISION_BYTES) {
    // Too large to keep even alone: skip copying it, and keep no revisions, as pruning would.
    write(REVISION_KEY, [], scenario);
    return;
  }
  const sizes = revs.map(revision => (revision === newest && isPlainRevision(revision)
    ? revisionSizeFrom(revision.time, newestSheets)
    : revisionSize(revision)));
  revs.push({ time, sheets: JSON.parse(serialized) });
  pruneRevisions(revs, [...sizes, newSize]);
  write(REVISION_KEY, revs, scenario);
}

export const restoreRevision = (index, scenario = getCurrentScenarioNameState()) => {
  const revs = getRevisions(scenario);
  const rev = revs[index];
  if (rev) {
    write(KEYS.oneLine, { activeSheet: 0, sheets: rev.sheets }, scenario);
  }
  return rev ? rev.sheets : null;
};

export const setOneLine = (data, scenario = getCurrentScenarioNameState(), options = {}) => {
  const normalizeActiveSheet = value => (Number.isInteger(value) && value >= 0 ? value : 0);
  if (options.captureRevision !== false) {
    const prev = getOneLine(scenario);
    if (Array.isArray(prev.sheets) && prev.sheets.length) addRevision(prev.sheets, scenario);
  }
  const payload = {
    activeSheet: normalizeActiveSheet(data.activeSheet),
    sheets: Array.isArray(data.sheets) ? data.sheets.map(sheet => ({
      ...sheet,
      components: (Array.isArray(sheet.components) ? sheet.components : []).map(component => {
        const diagramComponent = { ...component };
        delete diagramComponent.projectEntity;
        return diagramComponent;
      }),
      connections: (Array.isArray(sheet.connections) ? sheet.connections : []).map(connection => {
        const diagramConnection = { ...connection };
        delete diagramConnection.projectCircuit;
        return diagramConnection;
      })
    })) : []
  };
  write(KEYS.oneLine, payload, scenario);
};

// With no project open a study's result stays in this page's memory
// (src/unsavedStudies.mjs) until the user saves it. When schedules were typed
// with no project open, the result is also kept beside them.
let bringingScratchBack = false;
const noProjectForStudies = () => !bringingScratchBack && !hasNamedProjectContext();
const showsUnsavedStudies = () => hasUnsavedStudies() && noProjectForStudies();

/**
 * Retrieve persisted study results, or the ones this page worked out while no
 * project is open.
 * @returns {Object}
 */
export const getStudies = () => {
  const stored = read(KEYS.studies, {});
  return showsUnsavedStudies() ? withUnsavedStudies(stored) : stored;
};

export function getStudyProjectIdentity(meta = getProjectMeta()) {
  return {
    projectId: globalThis.window?.currentProjectId || meta?.id || meta?.projectId || null,
    projectName: meta?.name || meta?.projectName || getProjectName() || null,
  };
}

export function getStudyDependencySnapshots(studyKey, studies = getStudies(), provenance = getStudyProvenance(), dependencyKeys = null) {
  const keys = Array.isArray(dependencyKeys) ? dependencyKeys : getStudyDependencies(studyKey);
  return Object.fromEntries(keys
    .filter(dependency => Object.prototype.hasOwnProperty.call(studies || {}, dependency))
    .map(dependency => [dependency, dependencySnapshot(studies[dependency], provenance?.[dependency])]));
}

function getStudySettingsSnapshot(studyKey) {
  return selectStudySettings(studyKey, key => read(key, null));
}

const RUN_SOURCE_KEYS = [
  KEYS.equipment, KEYS.loads, KEYS.panels, KEYS.cables, KEYS.trays, KEYS.conduits, KEYS.ductbanks, KEYS.oneLine,
  EXTRA_KEYS.projectMeta, EXTRA_KEYS.designBasis, EXTRA_KEYS.siteData,
];

/** What a study's run is compared with. For any scenario, without storing a tidied copy as the getters do. */
const runSource = createRunSource({
  readTexts: scenario => {
    const texts = readScenarioTexts(RUN_SOURCE_KEYS, scenario);
    // What a quick calculation holds counts, as it does for readInputs.
    return RUN_SOURCE_KEYS.map((key, index) => { const held = readHeld(scenario, key); return held ? `held ${JSON.stringify(held.value)}` : texts[index]; });
  },
  readInputs: scenario => {
    const schedules = getOneLineScheduleCollections(scenario);
    return {
      projectMeta: read(EXTRA_KEYS.projectMeta, {}, scenario),
      ...withEditedSiteData(scenario),
      designBasis: read(EXTRA_KEYS.designBasis, null, scenario),
      equipment: schedules.get('equipment'),
      loads: schedules.get('load'),
      cables: schedules.get('cable'),
      trays: read(KEYS.trays, [], scenario),
      conduits: read(KEYS.conduits, [], scenario),
      ductbanks: read(KEYS.ductbanks, [], scenario),
      panels: read(KEYS.panels, [], scenario),
      oneLine: getOneLine(scenario),
    };
  },
});

/** Canonical source projection used by lifecycle/report consumers. */
export const getStudySourceSnapshot = studyKey => ({
  ...getProjectInputSnapshot(),
  projectMeta: getProjectMeta(),
  settings: getStudySettingsSnapshot(studyKey),
  scenario: getCurrentScenario(),
});

/**
 * Capture the source context before an asynchronous solver starts. This
 * wrapper supplies the active scenario/project snapshot and dependency hashes;
 * callers can add solver inputs, options, assumptions, and units explicitly.
 */
export const captureStudyRunContext = (studyKey, options = {}) => {
  const scenario = options.scenario || getCurrentScenario();
  const source = options.projectSnapshot === undefined
    ? runSource(getCurrentScenario(), getStudySettingsSnapshot(studyKey))
    : { projectSnapshot: options.projectSnapshot };
  const projectIdentity = options.projectIdentity || getStudyProjectIdentity();
  const dependencies = options.dependencies || getStudyDependencySnapshots(studyKey);
  const definition = getStudyDefinition(studyKey);
  const settings = options.settings === undefined ? getStudySettingsSnapshot(studyKey) : options.settings;
  return captureLifecycleRunContext(studyKey, {
    ...options,
    ...source,
    projectIdentity,
    dependencies,
    settings,
    scenario,
    modelRevision: options.modelRevision === undefined ? definition.modelRevision : options.modelRevision,
    calculationRevision: options.calculationRevision === undefined
      ? definition.calculationRevision
      : options.calculationRevision,
  });
};

const RUN_CHANGES = {
  project_inputs_changed: 'project inputs',
  manual_inputs_changed: 'manual inputs',
  study_options_changed: 'study options',
  study_settings_changed: 'study settings',
  dependencies_changed: 'study dependencies',
};

/** The context of a run whose own results were just drawn on the One-Line: it ran on the project as it is now. */
export const rebaseStudyRunContext = context => ({
  ...context,
  ...runSource(getCurrentScenario(), getStudySettingsSnapshot(context.studyKey)),
});

/** Whether the project data that a study reads was edited while it was solving. */
export const haveRunInputsChanged = context => listRunDifferences(context.studyKey, context, rebaseStudyRunContext(context))
  .reasons.includes('project_inputs_changed');

/** Reject an asynchronous result when the source or run inputs changed while it was solving. */
export const assertStudyRunContextCurrent = (context, options = {}) => {
  if (!context?.studyKey) return context;
  const recordedDependencyKeys = Array.isArray(context.dependencies)
    ? context.dependencies.map(entry => entry?.studyKey).filter(Boolean)
    : Object.keys(context.dependencies || {});
  const dependencyOptions = options.dependencies === undefined
    ? { dependencies: getStudyDependencySnapshots(context.studyKey, getStudies(), getStudyProvenance(), recordedDependencyKeys) }
    : { dependencies: options.dependencies };
  const current = captureStudyRunContext(context.studyKey, {
    inputs: options.inputs === undefined ? context.inputsSnapshot : options.inputs,
    options: options.options === undefined ? context.optionsSnapshot : options.options,
    settings: options.settings,
    ...dependencyOptions,
  });
  const savedIdentity = context.projectIdentity || {};
  const currentIdentity = current.projectIdentity || {};
  if ((savedIdentity.projectId && savedIdentity.projectId !== currentIdentity.projectId)
      || (!savedIdentity.projectId && savedIdentity.projectName !== currentIdentity.projectName)) {
    throw new Error(`${context.studyKey} project changed while the study was running.`);
  }
  if (context.scenario && context.scenario !== current.scenario) {
    throw new Error(`${context.studyKey} scenario changed while the study was running.`);
  }
  const [changed] = listRunDifferences(context.studyKey, context, current).reasons;
  if (RUN_CHANGES[changed]) throw new Error(`${context.studyKey} ${RUN_CHANGES[changed]} changed while the study was running.`);
  return current;
};

function makeUnknownBulkRestoreProvenance(studyKey, previous = null) {
  // Preserve one bounded copy of the last run for report traceability. A
  // previous bulk restore already contains that copy; nesting it again on
  // every metadata edit would grow the sidecar without adding evidence.
  const sourceRun = previous?.previousRun && typeof previous.previousRun === 'object'
    ? previous.previousRun
    : previous;
  const previousRun = sourceRun && typeof sourceRun === 'object'
    ? JSON.parse(JSON.stringify(sourceRun))
    : null;
  if (previousRun && Object.prototype.hasOwnProperty.call(previousRun, 'previousRun')) {
    delete previousRun.previousRun;
  }
  return {
    ...(previousRun || {}),
    schemaVersion: STUDY_LIFECYCLE_SCHEMA_VERSION,
    studyKey,
    capturedAt: previous?.capturedAt || null,
    scenario: previous?.scenario || getCurrentScenario(),
    projectIdentity: previous?.projectIdentity || null,
    resultHash: null,
    projectSnapshotHash: null,
    inputRecord: null,
    inputFingerprint: null,
    optionsFingerprint: null,
    manualInputFingerprint: null,
    settingsFingerprint: null,
    dependencyFingerprint: null,
    dependencies: [],
    calculationRevision: null,
    modelRevision: null,
    previousRun,
    inputsSnapshot: previous?.inputsSnapshot || null,
    optionsSnapshot: previous?.optionsSnapshot || null,
    inputSourcesSnapshot: previous?.inputSourcesSnapshot || null,
    settingsSnapshot: previous?.settingsSnapshot || null,
    assumptions: previous?.assumptions === undefined ? [] : JSON.parse(JSON.stringify(previous.assumptions)),
    warnings: previous?.warnings === undefined ? [] : JSON.parse(JSON.stringify(previous.warnings)),
    limitations: previous?.limitations === undefined ? [] : JSON.parse(JSON.stringify(previous.limitations)),
    units: previous?.units && typeof previous.units === 'object' ? { ...previous.units } : {},
    validity: { state: 'unknown' },
    evaluation: { state: 'unknown' },
    freshness: 'unknown',
    reason: 'bulk_restore_without_run_context',
  };
}

/** Keep the results that differ from `previous` in this page's memory and tell the page, as a stored write would. */
function keepStudyStateUnsaved(previous, results, provenance) {
  const previousProvenance = getStudyProvenance();
  const differs = (before, after, studyKey) => JSON.stringify(before?.[studyKey]) !== JSON.stringify(after[studyKey]);
  const changed = [...new Set([...Object.keys(previous || {}), ...Object.keys(results)])]
    .filter(studyKey => differs(previous, results, studyKey) || differs(previousProvenance, provenance, studyKey));
  if (!changed.length) return;
  const pick = source => Object.fromEntries(changed.map(studyKey => [studyKey, asStored(source[studyKey])]));
  const heldWork = scratch.describe() !== null;
  keepUnsavedStudies({ studies: pick(results), provenance: pick(provenance) });
  if (heldWork) {
    beginProjectMutationBatch();
    writeStudyState(asStored(results), asStored(provenance));
    endProjectMutationBatch();
  }
  emit(KEYS.studies, getStudies());
  emit(EXTRA_KEYS.studyProvenance, getStudyProvenance());
  announceUnsavedStudies();
}

/** @type {((scenario: string) => any[])[]} */
const otherStudyRuns = [];

/**
 * Tell which other runs are kept beside each study's active result, such as its other cases. The rows they ran on
 * are then kept too, so their changes can be named.
 * @param {(scenario: string) => any[]} readProvenance gives the provenance records of a scenario
 */
export const addStudyRuns = readProvenance => { otherStudyRuns.push(readProvenance); };
addStudyRuns(scenario => heldCaseProvenance(read(EXTRA_KEYS.studyCases, {}, scenario)));

/** Keep the rows the saved runs were worked out from. A failure here costs only the names of later changes. */
export function keepStudyInputRecords(provenance = getStudyProvenance(), scenario = getCurrentScenario()) {
  const store = read(EXTRA_KEYS.studyInputRecords, null, scenario);
  const next = updateRecordStore(store, [...Object.values(provenance || {}), ...otherStudyRuns.flatMap(readRuns => readRuns(scenario) || [])]);
  if (next !== store && (store || Object.keys(next.parts).length)) write(EXTRA_KEYS.studyInputRecords, next, scenario);
}

function writeStudyState(results, provenance, scenario = getCurrentScenario()) {
  const changedResults = write(KEYS.studies, results, scenario);
  const changedProvenance = write(EXTRA_KEYS.studyProvenance, provenance, scenario);
  keepStudyInputRecords(provenance, scenario);
  return changedResults || changedProvenance;
}

/**
 * Store study results.
 * @param {Object} results
 */
export const setStudies = (results, options = {}) => {
  const previous = getStudies();
  const next = results && typeof results === 'object' && !Array.isArray(results) ? results : {};
  const previousProvenance = getStudyProvenance();
  const importedProvenance = options.provenance && typeof options.provenance === 'object'
    ? options.provenance
    : null;
  const provenance = {};
  [...new Set([...Object.keys(previous || {}), ...Object.keys(next)])].forEach(studyKey => {
    if (!(studyKey in next) || studyKey.startsWith('_')) return;
    if (importedProvenance && importedProvenance[studyKey]) {
      provenance[studyKey] = importedProvenance[studyKey];
      return;
    }
    const unchanged = JSON.stringify(previous?.[studyKey]) === JSON.stringify(next[studyKey]);
    provenance[studyKey] = unchanged && previousProvenance?.[studyKey]
      ? previousProvenance[studyKey]
      : makeUnknownBulkRestoreProvenance(studyKey, previousProvenance?.[studyKey]);
  });
  if (noProjectForStudies()) {
    keepStudyStateUnsaved(previous, next, provenance);
    return;
  }
  const ownsEventBatch = !deferredEvents;
  if (ownsEventBatch) beginEventBatch();
  beginProjectMutationBatch();
  try {
    writeStudyState(next, provenance);
  } finally {
    endProjectMutationBatch();
    if (ownsEventBatch) flushEventBatch();
  }
};

export const getStudyProvenance = () => {
  const stored = read(EXTRA_KEYS.studyProvenance, {});
  return showsUnsavedStudies() ? withUnsavedProvenance(stored) : stored;
};

/** Keep beside a saved result that a later run gave none, so that no report shows the result as the last word. */
function noteFailedRun(studyKey, context, results, provenance) {
  if (!provenance?.[studyKey]) return;
  const next = { ...provenance, [studyKey]: { ...provenance[studyKey], failedRunAt: context.capturedAt || new Date().toISOString() } };
  if (noProjectForStudies()) keepStudyStateUnsaved(results, results, next);
  else write(EXTRA_KEYS.studyProvenance, next);
}

/**
 * Save a completed result and the exact pre-run context atomically. A blocked or failed run never replaces a
 * usable saved result; null is returned then, and only the time of that run is noted beside the result. With no project open the result stays in this
 * page's memory instead, and the page offers to save it (src/components/unsavedResultLine.js).
 */
export const saveStudyResult = (studyKey, result, context) => {
  if (!context || context.studyKey !== studyKey) {
    throw new Error(`saveStudyResult(${studyKey}) requires a matching pre-run context.`);
  }
  const currentScenario = getCurrentScenario();
  if (context.scenario && context.scenario !== currentScenario) {
    throw new Error(`Study ${studyKey} completed in scenario ${context.scenario}, but ${currentScenario} is active.`);
  }
  const currentIdentity = getStudyProjectIdentity();
  if (context.projectIdentity?.projectId !== currentIdentity.projectId
      && (context.projectIdentity?.projectId || currentIdentity.projectId)) {
    throw new Error(`Study ${studyKey} completed for a different project.`);
  }
  if (!context.projectIdentity?.projectId && !currentIdentity.projectId
      && context.projectIdentity?.projectName !== currentIdentity.projectName) {
    throw new Error(`Study ${studyKey} completed for a different project.`);
  }
  const cases = getStudyCases();
  assertShownCaseIsActive(cases, studyKey);
  const results = getStudies();
  const provenance = getStudyProvenance();
  if (isFailedRunOverSavedResult(results?.[studyKey], result)) {
    noteFailedRun(studyKey, context, results, provenance);
    return null;
  }
  const kept = asStored(result);
  const record = buildStudyProvenance(studyKey, kept, context);
  if (noProjectForStudies()) {
    keepStudyStateUnsaved(results, { ...results, [studyKey]: kept }, { ...provenance, [studyKey]: record });
    return record;
  }
  const nextResults = { ...(results && !Array.isArray(results) ? results : {}), [studyKey]: kept };
  const nextProvenance = { ...provenance, [studyKey]: record };
  const resultChanged = JSON.stringify(results) !== JSON.stringify(nextResults);
  const provenanceChanged = JSON.stringify(provenance) !== JSON.stringify(nextProvenance);
  if (typeof window !== 'undefined'
      && !getStudyProjectIdentity().projectId
      && !getStudyProjectIdentity().projectName
      && !getProjectName()) {
    throw new Error(`Study ${studyKey} cannot be stored without an active named project.`);
  }
  const ownsEventBatch = !deferredEvents;
  if (ownsEventBatch) beginEventBatch();
  beginProjectMutationBatch();
  try {
    const resultWritten = write(KEYS.studies, nextResults);
    if (resultChanged && !resultWritten) throw new Error(`Study ${studyKey} result could not be stored.`);
    const provenanceWritten = write(EXTRA_KEYS.studyProvenance, nextProvenance);
    if (provenanceChanged && !provenanceWritten) {
      if (resultChanged) write(KEYS.studies, results);
      throw new Error(`Study ${studyKey} provenance could not be stored.`);
    }
    const nextCases = casesAfterRun(cases, studyKey);
    if (nextCases) write(EXTRA_KEYS.studyCases, nextCases);
    keepStudyInputRecords(nextProvenance);
  } finally {
    endProjectMutationBatch();
    if (ownsEventBatch) flushEventBatch();
  }
  return nextProvenance[studyKey];
};

/**
 * Store results that were worked out with no project open in the project that
 * is open now. Each keeps the fingerprint of the project data it ran on, so it
 * reads out of date when this project's data differs.
 * @param {{studies: Object<string, any>, provenance: Object<string, any>}} set See copyUnsavedStudies.
 * @returns {boolean} Whether every result is now stored.
 */
export function storeUnsavedStudies({ studies, provenance }) {
  const studyKeys = Object.keys(studies || {});
  if (!studyKeys.length || noProjectForStudies()) return false;
  const records = giveStudiesTo(provenance || {}, { projectIdentity: getStudyProjectIdentity(), scenario: getCurrentScenario() });
  setStudies({ ...getStudies(), ...studies }, { provenance: records });
  const stored = getStudies();
  return studyKeys.every(studyKey => JSON.stringify(stored[studyKey]) === JSON.stringify(studies[studyKey]));
}

/** The named cases beside each study's shown result (src/studyCases.mjs). */
export const getStudyCases = () => read(EXTRA_KEYS.studyCases, {});
export const setStudyCases = (cases, options = {}) => write(EXTRA_KEYS.studyCases, cases, getCurrentScenarioNameState(), options);

/**
 * Store a study's cases together with what the active one shows: all of it, or nothing.
 * @param {{studyCases: any, studies?: Object<string, any>, provenance?: Object<string, any>, approvals?: Object<string, any>, settings?: Object<string, any>}} change
 *   Whole values, not differences. A setting left undefined or null is removed.
 * @returns {boolean} Whether this browser has stored it.
 */
export function writeStudyCaseState({ studyCases, studies, provenance, approvals, settings = {} }) {
  if (noProjectForStudies() || refuseOutOfDateWrite()) return false;
  const transaction = captureProjectTransactionSnapshot();
  const wanted = [[EXTRA_KEYS.studyCases, studyCases], [KEYS.studies, studies], [EXTRA_KEYS.studyProvenance, provenance],
    [EXTRA_KEYS.studyApprovals, approvals], ...Object.entries(settings)].filter(([key, value]) => value !== undefined || key in settings);
  const ownsEventBatch = !deferredEvents;
  if (ownsEventBatch) beginEventBatch();
  beginProjectMutationBatch();
  let stored = false;
  try {
    wanted.forEach(([key, value]) => (value === undefined || value === null ? removeItem(key) : write(key, value)));
  } finally {
    endProjectMutationBatch();
    stored = wanted.every(([key, value]) => JSON.stringify(read(key, null)) === JSON.stringify(value ?? null))
      && (typeof localStorage === 'undefined' || getProjectStorageDiagnostics().persistentStorageAvailable);
    if (!stored) {
      restoreProjectTransactionSnapshot(transaction);
      if (ownsEventBatch) deferredEvents = null;
    }
    if (ownsEventBatch) flushEventBatch();
  }
  return stored;
}

/** Whether the result of a case, active or not, still matches the project. */
export const assessStudyCase = (studyKey, result, provenance) => getStudyRunAssessment(studyKey, result, provenance);

function getCurrentAssessmentContext(studyKey, options, studies, provenance) {
  const saved = provenance?.[studyKey];
  const savedDependencyKeys = Array.isArray(saved?.dependencies)
    ? saved.dependencies.map(entry => entry?.studyKey).filter(Boolean)
    : null;
  const dependencies = options.dependencies === undefined
    ? getStudyDependencySnapshots(studyKey, studies, provenance, savedDependencyKeys)
    : options.dependencies;
  return captureStudyRunContext(studyKey, {
    inputs: options.inputs === undefined ? saved?.inputsSnapshot : options.inputs,
    options: options.options === undefined ? saved?.optionsSnapshot : options.options,
    settings: options.settings === undefined ? getStudySettingsSnapshot(studyKey) : options.settings,
    projectSnapshot: options.projectSnapshot,
    dependencies,
    modelRevision: options.modelRevision,
    calculationRevision: options.calculationRevision,
  });
}

function buildStudyAssessment(studyKey, options, studies, provenance, chain = new Set([studyKey])) {
  // Without a record of the run, as for the many studies nobody ran, there is nothing to compare the project with.
  if (!provenance?.[studyKey]) return assessStudyRun(studyKey, studies?.[studyKey], null, null);
  const currentContext = options.currentContext || getCurrentAssessmentContext(studyKey, options, studies, provenance);
  const dependencies = assessUsedStudies(studyKey, provenance?.[studyKey], chain, (dependency, nextChain) => {
    const dependencyOptions = { ...options };
    delete dependencyOptions.currentContext;
    delete dependencyOptions.inputs;
    delete dependencyOptions.options;
    delete dependencyOptions.settings;
    delete dependencyOptions.projectSnapshot;
    delete dependencyOptions.modelRevision;
    delete dependencyOptions.calculationRevision;
    return buildStudyAssessment(dependency, dependencyOptions, studies, provenance, nextChain);
  });
  return assessStudyRun(studyKey, studies?.[studyKey], provenance?.[studyKey], currentContext, dependencies, read(EXTRA_KEYS.studyInputRecords, null));
}

/**
 * Whether a saved result still matches the project, with what changed in words in `changes`.
 * Show it with describeStudyChanges() (analysis/studyChanges.mjs).
 */
export const getStudyAssessment = (studyKey, options = {}) => buildStudyAssessment(studyKey, options, getStudies(), getStudyProvenance());

/**
 * The same for any run of a study, such as a case that is not the active one. The studies it used are looked up
 * among the project's active results.
 * @param {string} studyKey
 * @param {any} result
 * @param {any} provenance the record saveStudyResult() gave for that run
 */
export const getStudyRunAssessment = (studyKey, result, provenance, options = {}) => buildStudyAssessment(
  studyKey, options, { ...getStudies(), [studyKey]: result }, { ...getStudyProvenance(), [studyKey]: provenance },
);

export const getStudyAssessments = (options = {}) => {
  const studies = getStudies();
  const provenance = getStudyProvenance();
  return Object.keys(studies && !Array.isArray(studies) ? studies : {})
    .filter(studyKey => !studyKey.startsWith('_'))
    .reduce((result, studyKey) => {
      result[studyKey] = buildStudyAssessment(studyKey, options, studies, provenance);
      return result;
    }, {});
};

export const getEligibleStudies = (options = {}) => Object.values(getStudyAssessments(options))
  .filter(assessment => assessment.eligible)
  .reduce((result, assessment) => {
    result[assessment.studyKey] = assessment;
    return result;
  }, {});
// Left out until someone edits the site data, so that older results stay comparable.
function withEditedSiteData(scenario = undefined) {
  const siteData = siteDataForFingerprint(read(EXTRA_KEYS.siteData, null, scenario));
  return siteData ? { siteData } : {};
}

export const getCathodicProtectionDraft = () => read(EXTRA_KEYS.cathodicProtectionDraft, null);
export const setCathodicProtectionDraft = draft => write(EXTRA_KEYS.cathodicProtectionDraft, draft);
export const getProjectInputSnapshot = () => ({
  projectMeta: getProjectMeta(),
  ...withEditedSiteData(),
  designBasis: getDesignBasis(),
  equipment: getEquipment(),
  loads: getLoads(),
  cables: getCables(),
  trays: getTrays(),
  conduits: getConduits(),
  ductbanks: getDuctbanks(),
  panels: getPanels(),
  oneLine: getOneLine(),
});
export const getProjectReferenceDiagnostics = () => buildProjectReferenceDiagnostics({
  equipment: getEquipment(),
  panels: getPanels(),
  loads: getLoads(),
  cables: getCables(),
  trays: getTrays(),
  conduits: getConduits(),
  ductbanks: getDuctbanks(),
  oneLine: getOneLine(),
});
export const getProjectEntityDeletionImpact = (collection, records = []) => buildProjectEntityDeletionImpact({
  collection,
  records,
  loads: getLoads(),
  cables: getCables(),
  trays: getTrays(),
  conduits: getConduits(),
  ductbanks: getDuctbanks(),
  oneLine: getOneLine(),
});
/**
 * Carry renamed raceway ids into the cables that use them.
 * @param {import('./analysis/racewayReferences.mjs').RacewayRename[]} renames
 * @param {import('./analysis/racewayReferences.mjs').RacewayName[]} previousNames
 * @returns {number} how many cables changed
 */
export const renameRacewaysInCables = (renames, previousNames) => {
  const result = renameCableRaceways(getCables(), renames, previousNames);
  if (result.changed) setCables(result.cables);
  return result.changed;
};
export const getProjectInputFingerprint = () => {
  const scenario = getCurrentScenarioNameState();
  if (projectInputFingerprintScenario !== scenario) {
    projectInputFingerprintCache = null;
    projectInputFingerprintScenario = scenario;
  }
  if (projectInputFingerprintCache === null) projectInputFingerprintCache = hashProjectInputs(getProjectInputSnapshot());
  return projectInputFingerprintCache;
};

/**
 * @returns {GenericRecord[]}
 */
export const getLoads = () => {
  const raw = read(KEYS.loads, []);
  const loads = normalizeProjectEntities({
    equipment: getEquipment(),
    loads: raw.map(ensureLoadFields),
  }).loads;
  if (JSON.stringify(raw) !== JSON.stringify(loads)) {
    tidyOnRead(KEYS.loads, loads);
  }
  return loads;
};
/**
 * @param {GenericRecord[]} loads
 */
function ensureLoadFields(load) {
  const l = { ...load };
  delete l.quantity;
  delete l.qty;
  delete l.count;
  if ('power' in l && !('kw' in l)) {
    l.kw = l.power;
    delete l.power;
  }
  const hasKw = typeof l.kw === 'string' ? l.kw.trim() !== '' : l.kw != null && l.kw !== '';
  if ('watts' in l && !hasKw) {
    const watts = Number.parseFloat(l.watts);
    if (!Number.isNaN(watts)) l.kw = watts / 1000;
  }
  return {
    id: '',
    ref: '',
    source: '',
    tag: '',
    description: '',
    voltage: '',
    loadType: '',
    mccUnitType: '',
    starterType: '',
    controlScheme: '',
    breakerTripA: '',
    breakerFrameA: '',
    duty: '',
    kw: '',
    hp: '',
    powerFactor: '',
    loadFactor: '',
    efficiency: '',
    demandFactor: '',
    phases: '',
    circuit: '',
    manufacturer: '',
    model: '',
    notes: '',
    ...l
  };
}

function isEmptyLoad(load) {
  const l = ensureLoadFields(load);
  return Object.values(l).every(v => v === '');
}

export const setLoads = (loads, options = {}) => {
  const scenario = options.scenario || getCurrentScenarioNameState();
  const source = options.preserveShape ? loads : (loads.length ? loads : [{}]).map(ensureLoadFields);
  const list = normalizeProjectEntities({
    equipment: getEquipment(),
    loads: source,
  }).loads;
  return writeCanonicalCollection('loads', KEYS.loads, read(KEYS.loads, [], scenario), list, scenario, options);
};

export const addLoad = load => {
  const loads = getLoads();
  const normalized = ensureLoadFields(load);
  if (loads.length === 1 && isEmptyLoad(loads[0]) && !isEmptyLoad(normalized)) {
    loads[0] = normalized;
  } else {
    loads.push(normalized);
  }
  setLoads(loads);
};

export const insertLoad = (index, load) => {
  const loads = getLoads();
  const normalized = ensureLoadFields(load);
  const idx = Math.max(0, Math.min(index, loads.length));
  loads.splice(idx, 0, normalized);
  setLoads(loads);
};

export const updateLoad = (index, load) => {
  const loads = getLoads();
  if (index >= 0 && index < loads.length) {
    loads[index] = ensureLoadFields({ ...loads[index], ...load });
    setLoads(loads);
  }
};

export const deleteLoad = index => {
  const loads = getLoads();
  if (index >= 0 && index < loads.length) {
    loads.splice(index, 1);
    setLoads(loads);
  }
};

// Backward compatibility
export const removeLoad = deleteLoad;

/**
 * Persist the canonical project entity collections as one undoable mutation.
 * Pages that edit a projection of shared project data (such as One-Line)
 * should use this instead of maintaining a page-local copy of the records.
 *
 * @param {{equipment?:GenericRecord[], panels?:GenericRecord[], loads?:GenericRecord[], cables?:GenericRecord[]}} collections
 */
export function setProjectEntityCollections(collections = {}) {
  beginEventBatch();
  beginProjectMutationBatch();
  try {
    if (Array.isArray(collections.equipment)) setEquipment(collections.equipment);
    if (Array.isArray(collections.panels)) setPanels(collections.panels);
    if (Array.isArray(collections.loads)) setLoads(collections.loads, { preserveShape: true });
    if (Array.isArray(collections.cables)) setCables(collections.cables);
  } finally {
    endProjectMutationBatch();
    flushEventBatch();
  }
}

// generic access for other values so pages never touch localStorage directly
/**
 * Read a project key for the active (or given) scenario.
 * @param {string} key
 * @param {any} [fallback]
 * @param {string} [scenario]
 * @returns {any}
 */
export const getItem = (key, fallback = null, scenario) => read(key, fallback, scenario);
export const setItem = (key, value, scenario) => {
  if (key === KEYS.equipment && Array.isArray(value)) return setEquipment(value, { scenario, preserveShape: true });
  if (key === KEYS.panels && Array.isArray(value)) return setPanels(value, { scenario, preserveShape: true });
  if (key === KEYS.loads && Array.isArray(value)) return setLoads(value, { scenario, preserveShape: true });
  if (key === KEYS.cables && Array.isArray(value)) return setCables(value, { scenario, preserveShape: true });
  return write(key, value, scenario);
};
export const setSessionItem = (key, value, scenario = getCurrentScenarioNameState()) => {
  if (refuseOutOfDateWrite()) return false;
  const visible = isCompactSynthesisKey(key) ? unpackDeviceEvidence(value) : value;
  if (isCompactSynthesisKey(key) && isDeviceEvidenceEnvelope(visible)) return false;
  if (holdsWrites(key)) return holdValue(key, visible, scenario);
  const stored = isCompactSynthesisKey(key) ? packDeviceEvidence(visible) : visible;
  if (writeScenarioSessionValue(key, stored, scenario) === false && isCompactSynthesisKey(key)) return false;
  emit(key, visible);
};
export const removeItem = (key, scenario = getCurrentScenarioNameState(), options = {}) => {
  if (refuseOutOfDateWrite()) return;
  if (holdsWrites(key)) {
    holdValue(key, undefined, scenario);
    return;
  }
  try {
    if (PROJECT_INPUT_KEYS.has(key)) projectInputFingerprintCache = null;
    removeScenarioValue(key, scenario, options);
    emit(key, null);
  } catch (e) {
    console.error('Failed to remove', key, e);
  }
};

export function migrateLegacyItem(legacyKey, targetKey, fallback = null) {
  const missing = Symbol('missing');
  const current = getItem(targetKey, missing);
  if (current !== missing && current !== null) return current;
  if (typeof localStorage === 'undefined') return fallback;
  try {
    const raw = localStorage.getItem(legacyKey);
    if (raw === null || raw === undefined) return fallback;
    const value = JSON.parse(raw);
    if (refuseOutOfDateWrite()) return value;
    setItem(targetKey, value);
    localStorage.removeItem(legacyKey);
    return value;
  } catch {
    return fallback;
  }
}


export const keys = (scenario = getCurrentScenarioNameState()) => {
  try {
    return listScenarioKeysState(scenario);
  } catch {
    return [];
  }
};

// The exact snapshot saveProject writes. Fingerprints of it decide whether the
// working copy still matches the project's last save (see getProjectSaveState).
function projectSaveSnapshot(scenario) {
  const exported = exportProject(scenario);
  // The versioned envelope already carries the active scenario at its top
  // level. Do not serialize that same scenario a second time in
  // scenarioData; large generated one-line/cable records otherwise consume
  // the browser's storage budget twice on every named-project save.
  if (exported.scenarioData && typeof exported.scenarioData === 'object') {
    delete exported.scenarioData[scenario];
    if (!Object.keys(exported.scenarioData).length) delete exported.scenarioData;
  }
  return prepareProjectSnapshotForSave(exported, {
    transientSettingKeys: [EXTRA_KEYS.fieldObservationQueue]
  });
}

// No ':' in the key, so it can never be listed as a scenario-scoped project setting.
const saveBaselineKey = (projectName, scenario) => `ctrProjectSaveBaseline|${scenario}|${projectName}`;

// Record what the working copy looked like right after it was saved to, or
// loaded from, the project's saved version. Comparing against the working
// copy (rather than the stored record) avoids false differences from shape
// normalization when a saved record is imported.
function recordProjectSaveBaseline(projectName, scenario) {
  if (!projectName) return;
  try {
    writeAppSetting(saveBaselineKey(projectName, scenario), hashProjectInputs(projectSaveSnapshot(scenario)));
  } catch (e) {
    console.warn('Failed to record project save baseline', e);
  }
}

/**
 * Whether the working copy matches the active project's last saved version.
 * Moving between pages and reloading keep the working copy (see openProject);
 * opening another project replaces it, so "unsaved" changes are the ones
 * that would be lost then.
 * @param {string} [projectId] Defaults to the active project.
 * @param {string} [scenario]
 * @returns {{state:'unnamed'|'saved'|'unsaved', projectName:string, hasSavedVersion:boolean, holdsWork?:boolean}}
 *   `holdsWork` says whether something was typed with no project open.
 */
export function getProjectSaveState(projectId, scenario = getCurrentScenarioNameState()) {
  let storedName = '';
  try {
    storedName = getProjectName() || '';
  } catch {
    storedName = '';
  }
  const activeId = typeof window !== 'undefined' ? window.currentProjectId : '';
  const projectName = resolveActiveProjectName(projectId, activeId, storedName);
  if (!projectName) return { state: 'unnamed', projectName: '', hasSavedVersion: false, holdsWork: scratch.describe() !== null };
  const hasSavedVersion = listSavedProjects().includes(projectName);
  let baseline = null;
  try {
    baseline = readAppSetting(saveBaselineKey(projectName, scenario));
  } catch {
    baseline = null;
  }
  let saved = false;
  if (hasSavedVersion) {
    // Projects saved before baselines were kept are compared with the record.
    const reference = baseline || hashProjectInputs(createImportableProjectSnapshot(readSavedProject(projectName)));
    saved = reference === hashProjectInputs(projectSaveSnapshot(scenario));
  }
  return { state: saved ? 'saved' : 'unsaved', projectName, hasSavedVersion };
}

/**
 * Run a change the page makes for itself, such as adding the default
 * scenarios, without the project showing "Unsaved changes" for it. Only for
 * changes the page would make again: they are not in the saved version, and a
 * project that already had unsaved changes keeps showing them.
 * @template T
 * @param {() => T} change
 * @returns {T}
 */
export function keepSavedState(change) {
  const { state, projectName } = getProjectSaveState();
  const result = scratch.withoutCounting(change);
  if (state === 'saved') recordProjectSaveBaseline(projectName, getCurrentScenarioNameState());
  return result;
}

export function saveProject(requestedId, scenario = getCurrentScenarioNameState()) {
  return withStoredProject(() => saveWorkingCopy(requestedId, scenario));
}

function saveWorkingCopy(requestedId, scenario) {
  const projectId = projectHeldInsteadOf(requestedId);
  if (!projectId) return false;
  try {
    const activeProjectName = resolveActiveProjectName(projectId);
    // Work with no project is kept in the working copy alone, never as a project named "default".
    if (!activeProjectName && !countsAsProject()) return false;
    // The working copy is shared by every tab. When another tab has since
    // opened a different project, saving it under this tab's project name
    // would overwrite this project's saved copy with the other project.
    const otherTabProject = getProjectNameFromOtherTab();
    if (otherTabProject !== null && (resolveActiveProjectName(otherTabProject) !== activeProjectName
        || !getStoredScenarioNames().includes(scenario))) {
      refuseOutOfDateWrite();
      console.warn(`Not saving project "${activeProjectName}": another tab opened project "${otherTabProject || 'Untitled'}" in this browser.`);
      return false;
    }
    if (activeProjectName) {
      const state = getProjectState();
      if (state?.name !== activeProjectName) {
        setProjectState({ ...state, name: activeProjectName });
      }
      if (typeof window !== 'undefined') window.currentProjectId = activeProjectName;
    }
    const pendingFieldObservationQueue = getFieldObservationQueue();
    const payload = projectSaveSnapshot(scenario);
    writeSavedProject(projectId, payload, { replace: true });
    if (pendingFieldObservationQueue.length) setFieldObservationQueue([]);
    recordProjectSaveBaseline(activeProjectName || projectId, scenario);
    // Notify collaboration layer so remote clients receive the update
    if (typeof document !== 'undefined') {
      try {
        document.dispatchEvent(new CustomEvent('ctr:project-saved', { detail: payload }));
      } catch { /* non-critical */ }
    }
    return true;
  } catch (e) {
    console.error('Failed to save project', e);
    return false;
  }
}

/**
 * What is typed with no project open: the working copy while it has no name
 * (src/scratchWorkspace.mjs). `scratch.describe()` is null while a project is open.
 */
export const scratch = createScratchStore({
  isOpen: () => !countsAsProject() && resolveActiveProjectName(getProjectName()) === '',
  snapshot: () => {
    const names = getStoredScenarioNames();
    const current = getCurrentScenarioNameState();
    return withTypedRoutingRows(projectSaveSnapshot(!names.length || names.includes(current) ? current : names[0]), getItem('ctrSession', null));
  },
  fingerprint: hashProjectInputs,
  importSnapshot: snapshot => {
    bringingScratchBack = true;
    try {
      return importProject(createImportableProjectSnapshot(snapshot));
    } finally {
      bringingScratchBack = false;
    }
  }
});
const NO_ROOM_FOR_SCRATCH = 'What you typed with no project open could not be kept aside: this browser has no room for it. Save it as a project or export it first.';

/**
 * Close the open project. Its saved copy stays, and what was typed before it
 * was opened comes back. Callers ask about unsaved changes first
 * (src/unsavedProjectPrompt.js) and reload the page after.
 * @returns {boolean} Whether it was closed; nothing changes when it was not.
 */
export function closeProject() {
  const projectName = resolveActiveProjectName(getProjectName());
  // In a tab that is out of date the working copy is the other tab's to close.
  if (!projectName || getProjectNameFromOtherTab() !== null) return false;
  const transaction = captureProjectTransactionSnapshot();
  try {
    clearWorkingCopy();
  } catch (e) {
    console.error('Failed to close project', e);
    restoreProjectTransactionSnapshot(transaction);
    return false;
  }
  if (typeof window !== 'undefined') window.currentProjectId = 'default';
  projectsNotOpened.add(projectName);
  discardUnsavedStudies();
  endQuickCalculation();
  // When it cannot be stored now it stays aside, where the page offers it (src/components/workspaceLine.js).
  scratch.bringBack();
  return true;
}

/**
 * Write what a quick calculation held to the project, and switch it off. A
 * project whose changes were all saved stays that way.
 * @returns {{saved: boolean, conflicts: string[], reason?: string}} Nothing is written unless `saved`. `conflicts` are
 *   the lists another tab changed meanwhile, by storage key: they stay as that tab left them.
 */
export function saveQuickCalculation() {
  if (refuseOutOfDateWrite()) return { saved: false, conflicts: [] };
  const held = listHeld();
  try {
    // A result belongs to the case that was shown when it was worked out.
    const cases = withStoredProject(getStudyCases);
    held.filter(entry => entry.key === KEYS.studies).forEach(({ base, value }) => Object.keys(value || {})
      .filter(studyKey => JSON.stringify(value[studyKey]) !== JSON.stringify(base?.[studyKey])).forEach(studyKey => assertShownCaseIsActive(cases, studyKey)));
  } catch (error) {
    return { saved: false, conflicts: [], reason: error.message };
  }
  const { state, projectName } = getProjectSaveState();
  const transaction = captureProjectTransactionSnapshot();
  const conflicts = [];
  const written = withStoredProject(() => {
    const ownsEventBatch = !deferredEvents;
    if (ownsEventBatch) beginEventBatch();
    beginProjectMutationBatch();
    try {
      held.forEach(entry => {
        const { value, conflict } = mergeHeld(entry, read(entry.key, undefined, entry.scenario));
        if (conflict) conflicts.push(entry.key);
        else if (value === undefined) removeItem(entry.key, entry.scenario);
        else write(entry.key, value, entry.scenario);
      });
    } finally {
      endProjectMutationBatch();
      if (ownsEventBatch) flushEventBatch();
    }
    return getProjectStorageDiagnostics().persistentStorageAvailable;
  });
  if (!written) {
    restoreProjectTransactionSnapshot(transaction);
    return { saved: false, conflicts: [] };
  }
  endQuickCalculation();
  if (state === 'saved') saveProject(projectName);
  return { saved: true, conflicts };
}

/**
 * Turn what was typed with no project open into a project, where it is: the
 * page keeps its rows and its results, and nothing is left in the scratch
 * workspace.
 * @param {string} projectId A name no saved project has.
 * @param {{studies: Object<string, any>, provenance: Object<string, any>}} [unsaved] Results
 *   this page still holds in memory (copyUnsavedStudies).
 * @returns {boolean} Whether it was saved; nothing changes when it was not.
 */
export function saveScratchAsProject(projectId, unsaved = { studies: {}, provenance: {} }) {
  const projectName = resolveActiveProjectName(projectId);
  lastProjectImportError = '';
  if (!projectName || refuseOutOfDateWrite() || resolveActiveProjectName(getProjectName())) return false;
  if (listSavedProjects().some(name => name.toLowerCase() === projectName.toLowerCase())) {
    lastProjectImportError = `A project named "${projectName}" already exists.`;
    return false;
  }
  const previousProjectId = typeof window !== 'undefined' ? window.currentProjectId : undefined;
  const transaction = captureProjectTransactionSnapshot();
  try {
    projectsNotOpened.delete(projectName);
    // Cables and trays that only Optimal Route holds go to the schedules of the project.
    const schedules = { cables: getCables(), trays: getTrays() };
    const full = withTypedRoutingRows(schedules, getItem('ctrSession', null));
    if (full !== schedules) {
      setCables(full.cables);
      setTrays(full.trays);
      // A setter also answers false for rows that are there already, so count what is stored.
      if (getCables().length < full.cables.length || getTrays().length < full.trays.length) throw new Error('This browser has no room for it.');
    }
    setProjectState({ ...getProjectState(), name: projectName }, { captureUndo: false });
    if (typeof window !== 'undefined') window.currentProjectId = projectName;
    // The results already kept beside the rows belong to the project from now on.
    const all = { studies: { ...getStudies(), ...unsaved.studies }, provenance: { ...getStudyProvenance(), ...unsaved.provenance } };
    if (Object.keys(all.studies).length && !storeUnsavedStudies(all)) throw new Error('A study result could not be stored.');
    if (!saveProject(projectName) || !getProjectStorageDiagnostics().persistentStorageAvailable) throw new Error('This browser has no room for it.');
  } catch (e) {
    console.error('Failed to save the scratch workspace as a project', e);
    lastProjectImportError = e instanceof Error ? e.message : 'It could not be stored.';
    restoreProjectTransactionSnapshot(transaction);
    if (typeof window !== 'undefined') window.currentProjectId = previousProjectId;
    return false;
  }
  discardUnsavedStudies();
  return true;
}

// The working copy keeps every scenario under its own prefix. Remove the ones
// the project being opened does not have, so they are not read as its own.
function clearOtherScenarios(previousScenarios, scenariosToKeep) {
  previousScenarios.filter(name => !scenariosToKeep.has(name)).forEach(name => {
    clearScenarioStorage(name);
    oneLineProjectViewCache.delete(name);
  });
}

function emptyProjectSnapshot() {
  return {
    schemaVersion: PROJECT_SCHEMA_VERSION,
    meta: { version: 1, scenario: 'base', scenarios: ['base'] },
    ductbanks: [],
    conduits: [],
    trays: [],
    cables: [],
    cableTypicals: [],
    panels: [],
    equipment: [],
    loads: [],
    oneLine: { activeSheet: 0, sheets: [] },
    mccLineups: [],
    settings: {}
  };
}

/**
 * Replace the working copy with a new, empty project named `projectId` and
 * store that as the project's saved version. The empty project is written as
 * a versioned snapshot, so opening it goes through importProject, which
 * replaces every collection, study result and setting and removes the
 * previous project's other scenarios. A new project used to keep
 * the previous project's client and job number, study results, DRC findings,
 * tool settings and other scenarios, and saved them as its own.
 * @param {string} projectId
 * @param {{cables?: object[], trays?: object[], conduits?: object[], ductbanks?: object[]}} [starter]
 *   Template rows to start from.
 * @returns {boolean} Whether the new project was created; nothing changes when it was not.
 */
export function createNewProject(projectId, starter = {}) {
  const projectName = resolveActiveProjectName(projectId);
  if (!projectName) return false;
  const rows = list => (Array.isArray(list) ? list.map(row => ({ ...row })) : []);
  const snapshot = {
    ...emptyProjectSnapshot(),
    ductbanks: rows(starter?.ductbanks),
    conduits: rows(starter?.conduits),
    trays: rows(starter?.trays),
    cables: rows(starter?.cables)
  };
  return createProjectFromSnapshot(projectName, snapshot, { replace: true });
}

/**
 * Store `snapshot` as a new saved project named `projectId` and open it. The
 * project that was open and every other saved project keep their saved copy;
 * a name already in use is refused unless `replace` is set. Callers ask about
 * unsaved work first (src/unsavedProjectPrompt.js). getLastProjectImportError()
 * says why it was not created.
 * @param {string} projectId
 * @param {object} snapshot A versioned project, as exportProject() returns.
 * @param {{replace?: boolean}} [options]
 * @returns {boolean} Whether it was created; nothing changes when it was not.
 */
export function createProjectFromSnapshot(projectId, snapshot, { replace = false } = {}) {
  const projectName = resolveActiveProjectName(projectId);
  if (!projectName || !isVersionedProjectSnapshot(snapshot)) return false;
  const previousProjectId = typeof window !== 'undefined' ? window.currentProjectId : undefined;
  const transaction = captureProjectTransactionSnapshot();
  const releaseWorkingCopy = claimWorkingCopy();
  lastProjectImportError = '';
  try {
    if (!replace && listSavedProjects().includes(projectName)) throw new Error(`A project named "${projectName}" already exists.`);
    writeSavedProject(projectName, createImportableProjectSnapshot(snapshot), { replace: true });
    if (!loadProject(projectName)) throw new Error(getLastProjectImportError() || 'The new project could not be opened.');
    return true;
  } catch (e) {
    console.error('Failed to create project', e);
    if (!lastProjectImportError) lastProjectImportError = e instanceof Error ? e.message : 'The new project could not be stored.';
    restoreProjectTransactionSnapshot(transaction);
    releaseWorkingCopy();
    if (typeof window !== 'undefined') window.currentProjectId = previousProjectId;
    return false;
  }
}

/**
 * Delete a project from this browser. When it is the one that is open, the
 * working copy is emptied and left without a name: it used to keep the
 * deleted project's name and records, so the next autosave stored it again.
 * @param {string} projectId
 * @returns {boolean} Whether it was deleted; nothing changes when it was not.
 */
export function deleteLocalProject(projectId) {
  const projectName = resolveActiveProjectName(projectId);
  if (!projectName) return false;
  const otherTabProject = getProjectNameFromOtherTab();
  // The working copy is the other tab's to close.
  if (otherTabProject !== null && resolveActiveProjectName(otherTabProject) === projectName) return false;
  const isOpen = otherTabProject === null && resolveActiveProjectName(getProjectName()) === projectName;
  if (isOpen) {
    const previousProjectId = typeof window !== 'undefined' ? window.currentProjectId : undefined;
    const transaction = captureProjectTransactionSnapshot();
    try {
      // Closed before its saved copy goes, so a page saving on change has no
      // project of that name to store again.
      clearWorkingCopy();
      if (typeof window !== 'undefined') window.currentProjectId = 'default';
      removeSavedProject(projectName);
    } catch (e) {
      console.error('Failed to delete project', e);
      restoreProjectTransactionSnapshot(transaction);
      if (typeof window !== 'undefined') window.currentProjectId = previousProjectId;
      throw e;
    }
  } else {
    removeSavedProject(projectName);
  }
  projectsNotOpened.add(projectName);
  if (isOpen) scratch.bringBack();
  // A later project of this name starts without this one's save times.
  [...listAppSettingKeys('ctrProjectSaveBaseline|').filter(key => key.endsWith(`|${projectName}`)),
    `ctrProjectSaveStatus:${encodeURIComponent(projectName)}`].forEach(key => writeAppSetting(key, null));
  return true;
}

// An unversioned saved project (written before schemaVersion existed) lists
// only the sections it has and no scenarios. Start from an empty base scenario
// so the previous project's studies, settings and scenarios are not kept.
function clearWorkingCopyForUnversionedProject() {
  if (keys('base').some(key => isCompactSynthesisKey(key) && isDeviceEvidenceEnvelope(getItem(key, null, 'base')))) {
    throw new Error('Unsupported or damaged device evidence cannot be removed by opening a project.');
  }
  const previousScenarios = getKnownScenarioNames();
  switchScenario('base');
  setScenarioListState(['base']);
  clearOtherScenarios([...previousScenarios, ...listLeftoverScenarioNames()], new Set(['base']));
  clearScenarioStorage('base');
  clearConduitCache();
}

export function loadProject(projectId, scenario = getCurrentScenarioNameState()) {
  const loaded = withStoredProject(() => loadSavedProject(projectId, scenario));
  if (loaded) endQuickCalculation();
  return loaded;
}

function loadSavedProject(projectId, scenario) {
  if (!projectId) return false;
  let releaseWorkingCopy = () => {};
  try {
    const rawPayload = readSavedProject(projectId);
    if (!rawPayload) return false;
    const release = claimWorkingCopy();
    const payload = rawPayload;
    const migrated = wasSavedProjectMigrated(projectId);
    const previousName = getProjectName() || '';
    const openedName = resolveActiveProjectName(projectId);
    const sameProject = resolveActiveProjectName(previousName) === openedName;
    if (openedName) projectsNotOpened.delete(openedName);
    const takeScratchBack = scratch.putAside();
    if (!takeScratchBack) {
      release();
      lastProjectImportError = NO_ROOM_FOR_SCRATCH;
      return false;
    }
    const stayWithPrevious = sameProject ? () => {} : leaveProject(previousName);
    releaseWorkingCopy = () => {
      takeScratchBack();
      if (openedName && previousName !== openedName) setProjectState({ ...getProjectState(), name: previousName }, { captureUndo: false });
      stayWithPrevious();
      release();
    };
    // Name the working copy before its data changes, so another tab knows it is
    // out of date before it sees, and could save, the first of that data.
    if (openedName && previousName !== openedName) setProjectState({ ...getProjectState(), name: openedName }, { captureUndo: false });
    if (isVersionedProjectSnapshot(payload)) {
      const snapshot = createImportableProjectSnapshot(payload);
      const imported = importProject(snapshot, { sameProject });
      if (!imported) {
        releaseWorkingCopy();
        return false;
      }
      const activeProjectName = resolveActiveProjectName(projectId);
      if (activeProjectName) {
        const state = getProjectState();
        if (state?.name !== activeProjectName) {
          setProjectState({ ...state, name: activeProjectName });
        }
        if (typeof window !== 'undefined') window.currentProjectId = activeProjectName;
      }
      recordProjectSaveBaseline(activeProjectName || projectId, getCurrentScenarioNameState());
      if (!sameProject) clearProjectHistory();
      return true;
    }
    const equipment = payload.equipment;
    const panels = payload.panels;
    const loads = payload.loads;
    const cables = payload.cables;
    const cableTypicals = payload.cableTypicals;
    const cableTemplates = payload.cableTemplates;
    const cableTagSettings = payload.cableTagSettings;
    const cableChangeLog = payload.cableChangeLog;
    const designBasis = payload.designBasis;
    const designGateApprovals = payload.designGateApprovals;
    const workflowArtifacts = payload.workflowArtifacts || {};
    const mccLineups = payload.mccLineups;
    const raceways = payload.raceways || {};
    const oneLine = payload.oneLine || {};
    beginEventBatch();
    beginProjectMutationBatch();
    try {
      if (!sameProject) {
        clearWorkingCopyForUnversionedProject();
        scenario = getCurrentScenarioNameState();
      }
      setEquipment(Array.isArray(equipment) ? equipment : [], REPLACES_PROJECT);
      setPanels(Array.isArray(panels) ? panels : [], REPLACES_PROJECT);
      if (Array.isArray(loads)) setLoads(loads, { ...REPLACES_PROJECT, preserveShape: true });
      setCables(Array.isArray(cables) ? normalizeCableOperatingVoltage(cables) : [], REPLACES_PROJECT);
      if (Array.isArray(cableTypicals)) setCableTypicals(cableTypicals); else setCableTypicals([]);
      if (Array.isArray(cableTemplates)) setCableTemplates(cableTemplates); else setCableTemplates([]);
      if (cableTagSettings && typeof cableTagSettings === 'object' && !Array.isArray(cableTagSettings)) setCableTagSettings(cableTagSettings); else setCableTagSettings({});
      if (Array.isArray(cableChangeLog)) setCableChangeLog(cableChangeLog); else setCableChangeLog([]);
      if (designBasis && typeof designBasis === 'object' && !Array.isArray(designBasis)) setDesignBasis(designBasis); else setDesignBasis(null);
      if (designGateApprovals && typeof designGateApprovals === 'object' && !Array.isArray(designGateApprovals)) setDesignGateApprovals(designGateApprovals); else setDesignGateApprovals({});
      setDeliverableArtifacts(workflowArtifacts.deliverableArtifacts);
      setFieldExecutionRecords(workflowArtifacts.fieldExecutionRecords);
      setFieldObservations(workflowArtifacts.fieldObservations);
      setFieldObservationQueue(workflowArtifacts.fieldObservationQueue);
      setProcurementRegister(workflowArtifacts.procurementRegister);
      if (workflowArtifacts.reportSnapshots && typeof workflowArtifacts.reportSnapshots === 'object') {
        write(EXTRA_KEYS.reportSnapshots, workflowArtifacts.reportSnapshots);
      }
      if (Array.isArray(workflowArtifacts.lifecyclePackages)) {
        write(EXTRA_KEYS.lifecyclePackages, workflowArtifacts.lifecyclePackages);
      }
      if (workflowArtifacts.pullPlanArtifact !== undefined) setItem('pullPlanArtifact', workflowArtifacts.pullPlanArtifact);
      if (workflowArtifacts.costEstimateArtifact !== undefined) setItem('costEstimateArtifact', workflowArtifacts.costEstimateArtifact);
      if (workflowArtifacts.latestRouteResults !== undefined) setItem('latestRouteResults', workflowArtifacts.latestRouteResults);
      setSwitchingProcedures(workflowArtifacts.switchingProcedures);
      if (Array.isArray(mccLineups)) setMccLineups(mccLineups); else setMccLineups([]);
      setTrays(Array.isArray(raceways.trays) ? raceways.trays : []);
      setConduits(Array.isArray(raceways.conduits) ? raceways.conduits : []);
      setDuctbanks(Array.isArray(raceways.ductbanks) ? raceways.ductbanks : []);
      if (Array.isArray(oneLine)) {
        setOneLine({ activeSheet: 0, sheets: oneLine }, scenario, { captureRevision: false });
      } else {
        setOneLine(oneLine || { activeSheet: 0, sheets: [] }, scenario, { captureRevision: false });
      }
      const activeProjectName = resolveActiveProjectName(projectId);
      if (activeProjectName) {
        const state = getProjectState();
        if (state?.name !== activeProjectName) {
          setProjectState({ ...state, name: activeProjectName });
        }
        if (typeof window !== 'undefined') window.currentProjectId = activeProjectName;
      }
    } finally {
      endProjectMutationBatch();
      flushEventBatch();
    }
    discardUnsavedStudies();
    if (migrated) saveProject(projectId, scenario);
    recordProjectSaveBaseline(resolveActiveProjectName(projectId) || projectId, scenario);
    if (!sameProject) clearProjectHistory();
    return !!rawPayload;
  } catch (e) {
    console.error('Failed to load project', e);
    releaseWorkingCopy();
    return false;
  }
}

// Page scripts keep the name their address asked for and save under it. When
// that project could not be opened, the working copy still holds another one,
// and saving would store that project under the asked-for name: a project just
// deleted came back holding whatever was open. The page's bundles share this.
const NOT_OPENED_SYMBOL = Symbol.for('cabletrayroute.projectsNotOpened');
/** @type {Set<string>} */
const projectsNotOpened = globalThis[NOT_OPENED_SYMBOL] instanceof Set ? globalThis[NOT_OPENED_SYMBOL] : new Set();
globalThis[NOT_OPENED_SYMBOL] = projectsNotOpened;

/**
 * Call before the working copy is given to another project. The Raceway
 * Schedule and the Load List save on every change under the name they were
 * opened with, so opening a sample there stored it over the open project's
 * saved copy. Their saves now go to the project the working copy holds.
 * @param {string} projectName the project being left
 * @returns {() => void} call it when that project stays open after all
 */
function leaveProject(projectName) {
  const name = resolveActiveProjectName(projectName);
  if (!name || projectsNotOpened.has(name)) return () => {};
  projectsNotOpened.add(name);
  return () => { projectsNotOpened.delete(name); };
}

/** The project a page's save under `projectId` is really for. */
function projectHeldInsteadOf(projectId) {
  const pageProject = resolveActiveProjectName(projectId);
  // A page opened with no project saves under no name; its work may have been saved as a project since.
  if ((pageProject && !projectsNotOpened.has(pageProject)) || getProjectNameFromOtherTab() !== null) return projectId;
  // With no project held, the page's was closed or deleted: saving would store what is open now over it.
  return resolveActiveProjectName(getProjectName()) || (pageProject ? '' : projectId);
}

function stayOnOpenProject(requestedName, heldName, reason) {
  projectsNotOpened.add(requestedName);
  if (typeof window !== 'undefined') window.currentProjectId = heldName;
  showStorageBanner(`Project "${requestedName}" was not opened: ${reason} "${heldName}" is still open.`);
  return false;
}

/**
 * Opening a project from an address (a bookmark, or reloading a tab after
 * another one opened a project) replaces the working copy with no chance to
 * ask. Keep unsaved work as a saved project of its own first.
 * @returns {boolean} false when it could not be kept.
 */
function keepUnsavedWorkingCopy(heldName, nextName) {
  const { state, hasSavedVersion } = getProjectSaveState(heldName);
  if (state !== 'unsaved') return true;
  const copyName = uniqueProjectName(hasSavedVersion ? `${heldName} (unsaved changes)` : heldName, listSavedProjects());
  try {
    writeSavedProject(copyName, projectSaveSnapshot(getCurrentScenarioNameState()), { replace: true });
  } catch (e) {
    console.warn('Unsaved work could not be kept', e);
    return false;
  }
  showStorageBanner(`"${heldName}" had changes that were not saved when "${nextName}" was opened. They were kept as the project "${copyName}".`);
  return true;
}

/**
 * Open a named project for a page that was reached with `#name` (or that
 * names the active project on load). The working copy in this browser is the
 * project being edited, so it is replaced by the saved version only when it
 * holds another project or none. Restoring the saved version for the project
 * that is already open threw away every edit made since the last save each
 * time the user moved to another page or reloaded.
 * When the project is not saved here, or unsaved work could not be kept, the
 * project that is open stays open under its own name.
 * @param {string} projectId
 * @returns {boolean} Whether the working copy now holds that project.
 */
export function openProject(projectId) {
  const projectName = resolveActiveProjectName(projectId);
  if (!projectName) return false;
  let workingCopyName = '';
  try {
    workingCopyName = resolveActiveProjectName(getProjectName());
  } catch {
    workingCopyName = '';
  }
  projectsNotOpened.delete(projectName);
  if (workingCopyName === projectName) {
    if (typeof window !== 'undefined') window.currentProjectId = projectName;
    return true;
  }
  if (!workingCopyName && scratch.describe()) {
    // A page adopts the name of its address for an empty workspace; work typed without a project must not become it.
    const isSaved = listSavedProjects().includes(projectName);
    lastProjectImportError = '';
    if (isSaved && loadProject(projectName)) return true;
    projectsNotOpened.add(projectName);
    if (typeof window !== 'undefined') window.currentProjectId = 'default';
    showStorageBanner(`Project "${projectName}" was not opened${isSaved ? `. ${lastProjectImportError}` : ': it is not saved in this browser.'}`);
    return false;
  }
  if (workingCopyName && getProjectNameFromOtherTab() === null) {
    if (!listSavedProjects().includes(projectName)) {
      return stayOnOpenProject(projectName, workingCopyName, 'it is not saved in this browser.');
    }
    if (!keepUnsavedWorkingCopy(workingCopyName, projectName)) {
      return stayOnOpenProject(projectName, workingCopyName, 'the open project has unsaved changes that could not be kept.');
    }
  }
  return loadProject(projectName);
}

/**
 * Apply a remote project snapshot received from the collaboration server.
 *
 * Unlike saveProject() + loadProject(), this function applies data directly
 * to in-memory state and persists it WITHOUT dispatching 'ctr:project-saved'
 * (which would echo the patch back to the server and cause an infinite loop).
 *
 * After applying, it dispatches 'ctr:remote-applied' so page-level code can
 * refresh its rendered tables.
 *
 * @param {object} snapshot - Full project payload as sent by saveProject()
 * @param {string} [projectId] - Target project ID (defaults to window.currentProjectId)
 */
/**
 * Re-centre a whole-project snapshot on `scenario`. A collaborator's save
 * carries their active scenario at the top level (meta.scenario) and every
 * other scenario under scenarioData; importing it as-is would switch this
 * user to the sender's scenario. Swapping the receiver's scenario to the top
 * level imports the same data for every scenario while keeping the
 * receiver's scenario active. Returns the snapshot unchanged when it has no
 * copy of `scenario` (for example a scenario only this user has created).
 * @param {object} snapshot
 * @param {string} scenario
 * @returns {object}
 */
function rebaseRemoteSnapshotOnScenario(snapshot, scenario) {
  const senderScenario = snapshot?.meta?.scenario;
  const scenarioData = snapshot?.scenarioData;
  if (!isValidScenarioName(scenario) || !isValidScenarioName(senderScenario) || senderScenario === scenario) return snapshot;
  if (!scenarioData || typeof scenarioData !== 'object' || Array.isArray(scenarioData)) return snapshot;
  const receiverEntry = scenarioData[scenario];
  if (!receiverEntry || typeof receiverEntry !== 'object' || Array.isArray(receiverEntry)) return snapshot;
  const { scenarioData: _omitted, ...senderEntry } = snapshot;
  const nextScenarioData = { ...scenarioData, [senderScenario]: senderEntry };
  delete nextScenarioData[scenario];
  return {
    ...receiverEntry,
    meta: { ...(receiverEntry.meta || {}), ...snapshot.meta, scenario },
    scenarioData: nextScenarioData,
  };
}

export function applyRemoteSnapshot(snapshot, projectId) {
  if (!snapshot || typeof snapshot !== 'object' || refuseOutOfDateWrite()) return;
  // Stay on this user's scenario; the sender's active scenario is only where
  // their snapshot's top level came from.
  snapshot = rebaseRemoteSnapshotOnScenario(snapshot, getCurrentScenarioNameState());
  if (snapshot.schemaVersion !== undefined && Array.isArray(snapshot.cables)
    && Array.isArray(snapshot.ductbanks) && Array.isArray(snapshot.conduits)) {
    if (!importProject(snapshot, { keepOtherScenarios: true })) throw new Error(getLastProjectImportError() || 'Remote project snapshot is invalid.');
    const pid = projectId || (typeof window !== 'undefined' && window.currentProjectId) || null;
    if (pid) writeSavedProject(pid, snapshot);
    if (typeof document !== 'undefined') {
      try { document.dispatchEvent(new CustomEvent('ctr:remote-applied', { detail: { projectId: pid } })); } catch { /* non-critical */ }
    }
    return;
  }
  const transaction = captureProjectTransactionSnapshot();
  let batchStarted = false;
  try {
    // Collaboration payloads may still carry the legacy storage envelope
    // alongside the canonical project fields. Remove only those explicitly
    // supported envelope fields before strict canonical validation; arbitrary
    // unknown project fields must continue to fail closed.
    if (snapshot.settings !== undefined && (!snapshot.settings || typeof snapshot.settings !== 'object' || Array.isArray(snapshot.settings))) {
      throw new Error('Project settings must be an object.');
    }
    const canonicalInput = { ...snapshot, settings: { ...(snapshot.settings || {}) } };
    const legacySettings = ['cableTemplates', 'cableTagSettings', 'cableChangeLog', 'designBasis', 'designGateApprovals', 'workflowArtifacts'];
    for (const key of legacySettings) {
      if (canonicalInput[key] !== undefined && canonicalInput.settings[key] === undefined) {
        canonicalInput.settings[key] = canonicalInput[key];
      }
      delete canonicalInput[key];
    }
    // Flatten artifact keys into settings as well so a canonical save/reload
    // can restore scalar artifact entries through the normal importer.
    if (canonicalInput.settings.workflowArtifacts && typeof canonicalInput.settings.workflowArtifacts === 'object'
      && !Array.isArray(canonicalInput.settings.workflowArtifacts)) {
      for (const [key, value] of Object.entries(canonicalInput.settings.workflowArtifacts)) {
        if (canonicalInput.settings[key] === undefined) canonicalInput.settings[key] = value;
      }
    }
    const canonical = validateAndNormalizeCanonicalProject(canonicalInput, { scenario: getCurrentScenarioNameState() });
    const { settings = {} } = canonical;
    if (settings.cableTemplates !== undefined && !Array.isArray(settings.cableTemplates)) throw new Error('cableTemplates must be an array.');
    if (settings.cableTagSettings !== undefined && (!settings.cableTagSettings || typeof settings.cableTagSettings !== 'object' || Array.isArray(settings.cableTagSettings))) throw new Error('cableTagSettings must be an object.');
    if (settings.cableChangeLog !== undefined && !Array.isArray(settings.cableChangeLog)) throw new Error('cableChangeLog must be an array.');
    if (settings.designBasis !== undefined && (!settings.designBasis || typeof settings.designBasis !== 'object' || Array.isArray(settings.designBasis))) throw new Error('designBasis must be an object.');
    if (settings.designGateApprovals !== undefined && (!settings.designGateApprovals || typeof settings.designGateApprovals !== 'object' || Array.isArray(settings.designGateApprovals))) throw new Error('designGateApprovals must be an object.');
    if (settings.workflowArtifacts !== undefined && (!settings.workflowArtifacts || typeof settings.workflowArtifacts !== 'object' || Array.isArray(settings.workflowArtifacts))) throw new Error('workflowArtifacts must be an object.');
    if (!importProject(canonical, { keepOtherScenarios: true })) throw new Error(getLastProjectImportError() || 'Remote project snapshot is invalid.');
    // Persist to storage so subsequent loadProject() calls see the updated data
    const pid = projectId || (typeof window !== 'undefined' && window.currentProjectId) || null;
    if (pid) writeSavedProject(pid, canonical);
    // Notify page-level code that remote data has been applied
    if (typeof document !== 'undefined') {
      try {
        document.dispatchEvent(new CustomEvent('ctr:remote-applied', { detail: { projectId: pid } }));
      } catch { /* non-critical */ }
    }
  } catch (e) {
    if (transaction) restoreProjectTransactionSnapshot(transaction);
    if (batchStarted) {
      endProjectMutationBatch();
      flushEventBatch();
    }
    console.warn('[collab] Failed to apply remote snapshot', e);
  }
}

/**
 * Export current project data.
 */
function exportScenarioProject(scenario = getCurrentScenarioNameState()) {
  const project = {
    schemaVersion: PROJECT_SCHEMA_VERSION,
    ductbanks: read(KEYS.ductbanks, [], scenario),
    conduits: read(KEYS.conduits, [], scenario),
    trays: read(KEYS.trays, [], scenario),
    cables: read(KEYS.cables, [], scenario),
    cableTypicals: read(KEYS.cableTypicals, [], scenario),
    panels: read(KEYS.panels, [], scenario),
    equipment: read(KEYS.equipment, [], scenario),
    loads: read(KEYS.loads, [], scenario),
    oneLine: read(KEYS.oneLine, { activeSheet: 0, sheets: [] }, scenario),
    mccLineups: read(EXTRA_KEYS.mccLineups, [], scenario),
    settings: {}
  };
  const reserved = new Set([...Object.values(KEYS), EXTRA_KEYS.mccLineups, REVISION_KEY, 'CTR_PROJECT_V1', LEGACY_STUDIES_SETTING_KEY]);
  for (const key of keys(scenario)) {
    if (!reserved.has(key) && isProjectSettingKey(key)) {
      project.settings[key] = read(key, null, scenario);
    }
  }
  const studyResults = read(KEYS.studies, {}, scenario);
  if (studyResults && typeof studyResults === 'object' && !Array.isArray(studyResults) && Object.keys(studyResults).length) {
    project.settings.studyResults = studyResults;
  }
  const meta = { version: 1, scenario, scenarios: listScenarios() };
  return { meta, ...project };
}

/** Export a complete, versioned project envelope including every scenario. */
export function exportProject(scenario = getCurrentScenarioNameState()) {
  return withStoredProject(() => ({
    ...exportScenarioProject(scenario),
    scenarioData: Object.fromEntries(listScenarios().map(name => [name, exportScenarioProject(name)]))
  }));
}

function beginEventBatch() {
  if (!deferredEvents) deferredEvents = new Map();
}

function flushEventBatch() {
  const pending = deferredEvents;
  deferredEvents = null;
  pending?.forEach(({ detail, meta }, event) => emit(event, detail, meta));
}

let lastProjectImportError = '';

export function getLastProjectImportError() {
  return lastProjectImportError;
}

/**
 * Import trays and conduits from a CAD export file (Revit JSON, IFC or this
 * app's own Export CAD file) into the schedules. Rows are matched by ID: a
 * match takes the values the file gives, the others are added, and rows the
 * file does not have are kept.
 *
 * @param {File|string} file Input file or raw text
 * @param {{confirm?: (plan: object) => boolean|Promise<boolean>}} [options]
 *   `confirm` is asked before anything is stored. Without it an import that
 *   would change existing rows is not applied.
 * @returns {Promise<{trays:any[], conduits:any[], plan:object, confirmed:boolean, applied:boolean}>}
 */
export async function importFromCad(file, { confirm } = {}) {
  let text;
  if (typeof file === 'string') {
    text = file;
  } else if (file && typeof file.text === 'function') {
    text = await file.text();
  } else {
    throw new Error('Unsupported CAD file');
  }

  const { trays = [], conduits = [] } = parseRevit(text);
  const planImport = () => planCadImport({ trays, conduits }, { trays: getTrays(), conduits: getConduits(), ductbanks: getDuctbanks() });
  let plan = planImport();
  const result = { trays, conduits, plan, confirmed: false, applied: false };
  if (!plan.hasChanges) return result;
  if (typeof confirm === 'function') {
    const shown = JSON.stringify(plan);
    if ((await confirm(plan)) !== true) return result;
    // The schedules may have changed while the question was open.
    plan = planImport();
    if (JSON.stringify(plan) !== shown) throw new Error('The raceways changed while the import was open. Import the file again.');
  } else if (plan.trays.updated.length || plan.conduits.updated.length) {
    return result;
  }
  result.confirmed = true;
  const transaction = captureProjectTransactionSnapshot();
  const changes = part => part.added.length > 0 || part.updated.length > 0;
  beginEventBatch();
  beginProjectMutationBatch();
  try {
    result.applied = [
      !changes(plan.trays) || setTrays(plan.trays.rows),
      // Storing a list that is already the same reports no change.
      !changes(plan.conduits) || JSON.stringify(plan.conduits.rows) === JSON.stringify(getConduits()) || setConduits(plan.conduits.rows),
      !plan.ductbanks || JSON.stringify(plan.ductbanks) === JSON.stringify(getDuctbanks()) || setDuctbanks(plan.ductbanks)
    ].every(Boolean);
  } finally {
    endProjectMutationBatch();
    // A full browser storage does not make the writes above fail.
    if (typeof localStorage !== 'undefined' && !getProjectStorageDiagnostics().persistentStorageAvailable) result.applied = false;
    if (!result.applied) {
      restoreProjectTransactionSnapshot(transaction);
      deferredEvents = null;
    }
    flushEventBatch();
  }
  return result;
}

/**
 * Export tray and conduit geometry to a CAD-friendly format. Currently
 * only JSON is supported. When executed in a browser environment the
 * file is automatically downloaded.
 *
 * @param {string} [fileType='json']
 * @returns {string} serialized content
 */
export function exportToCad(fileType = 'json') {
  const data = { trays: getTrays(), conduits: getEveryConduit() };
  let mime = 'application/json';
  let ext = 'json';
  let content = JSON.stringify(data, null, 2);

  if (fileType === 'csv') {
    const trayHeader = 'id,start_x,start_y,start_z,end_x,end_y,end_z,width,height,material';
    const trayRows = data.trays.map(t => csvRow([
      t.tray_id || t.id,
      t.start_x,
      t.start_y,
      t.start_z,
      t.end_x,
      t.end_y,
      t.end_z,
      t.inside_width ?? t.width,
      t.tray_depth ?? t.height,
      t.material
    ]));
    const conduitHeader = 'conduit_id,type,material,trade_size,start_x,start_y,start_z,end_x,end_y,end_z,capacity';
    const conduitRows = data.conduits.map(c => csvRow([c.conduit_id, c.type, c.material, c.trade_size, c.start_x, c.start_y, c.start_z, c.end_x, c.end_y, c.end_z, c.capacity]));
    content = `# trays\n${[trayHeader, ...trayRows].join('\n')}\n# conduits\n${[conduitHeader, ...conduitRows].join('\n')}`;
    mime = 'text/csv';
    ext = 'csv';
  }

  if (typeof document !== 'undefined') {
    try {
      const blob = new Blob([content], { type: mime });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `raceways.${ext}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(a.href);
    } catch (e) {
      console.error('Failed to export CAD data', e);
    }
  }
  return content;
}

/**
 * Import project data with schema validation. The project replaces the whole
 * working copy: scenarios it does not list are removed, and a scenario it
 * lists without data starts empty.
 * @param {any} obj
 * @param {object} [options]
 * @param {boolean} [options.sameProject] The working copy already holds this
 *   project, so keep its own copy of a scenario that is listed without data.
 * @param {boolean} [options.keepOtherScenarios] A collaborator's save of the
 *   open project: keep scenarios only this user has.
 * @param {boolean} [options.nested] One scenario of an import in progress.
 * @returns {boolean} success
 */
export function importProject(obj, options = {}) {
  const imported = withStoredProject(() => importSnapshot(obj, options));
  if (imported && !options.nested && !options.keepOtherScenarios) endQuickCalculation();
  return imported;
}

function importSnapshot(obj, options) {
  const finishMeasurement = startPerformanceMeasurement('ctr.project-import', {
    schemaVersion: Number(obj?.schemaVersion) || null,
  });
  let upgraded;
  try {
    // Normalize legacy aliases and canonical documents once at the import
    // boundary. The adapter performs final strict schema validation after
    // aliases and storage-envelope metadata have been separated.
    upgraded = validateAndNormalizeCanonicalProject(obj);
    upgraded.settings = sanitizeProjectSettings(upgraded.settings);
  } catch (error) {
    if (Array.isArray(error?.errors)) {
      lastProjectImportError = `Project import is invalid: ${formatProjectSchemaErrors(error.errors)}`;
    } else {
      lastProjectImportError = error instanceof Error ? error.message : 'Project import is invalid.';
    }
    finishMeasurement({ success: false });
    return false;
  }
  const candidateScenarioData = upgraded.scenarioData && typeof upgraded.scenarioData === 'object'
    ? upgraded.scenarioData : null;
  if (candidateScenarioData) {
    try {
      for (const [scenarioName, scenarioSnapshot] of Object.entries(candidateScenarioData)) {
        if (!isValidScenarioName(scenarioName) || !scenarioSnapshot || typeof scenarioSnapshot !== 'object') {
          throw new Error(`Invalid scenario snapshot: ${scenarioName}`);
        }
        const nested = { ...scenarioSnapshot };
        if (nested.scenarioData !== undefined) throw new Error(`Nested scenarioData is not supported: ${scenarioName}`);
        validateAndNormalizeCanonicalProject(nested, { scenario: scenarioName });
      }
    } catch (error) {
      lastProjectImportError = error instanceof Error ? error.message : 'Invalid scenario snapshot.';
      finishMeasurement({ success: false });
      return false;
    }
  }

  const { meta } = upgraded;
  const scenarioData = candidateScenarioData;
  const data = { ...upgraded };
  delete data.meta;
  delete data.schemaVersion;
  delete data.scenarioData;
  // An import replaces the working copy. With no project open that is work
  // typed without one, so callers put it aside and name the project first.
  if (!hasNamedProjectContext() && !bringingScratchBack) {
    lastProjectImportError = 'Open or create a project before importing project data.';
    finishMeasurement({ success: false, reason: 'no-project' });
    return false;
  }
  // Opening a project claims the working copy first (claimWorkingCopy).
  if (refuseOutOfDateWrite()) {
    lastProjectImportError = getOutOfDateTabMessage();
    finishMeasurement({ success: false, reason: 'out-of-date-tab' });
    return false;
  }
  // List every stored scenario first, so the snapshot can restore them all.
  if (!options.nested) getKnownScenarioNames().forEach(registerScenario);
  const transaction = captureProjectTransactionSnapshot();
  const importScenario = meta && isValidScenarioName(meta.scenario) ? meta.scenario : null;
  const importScenarios = meta && Array.isArray(meta.scenarios) ? meta.scenarios : null;
  lastProjectImportError = '';
  if (options.nested || options.keepOtherScenarios) {
    if (importScenarios) {
      const known = new Set(getKnownScenarioNames());
      importScenarios.filter(name => !known.has(name)).forEach(clearScenarioStorage);
      setScenarioListState([...known, ...importScenarios]);
    }
    if (importScenario) switchScenario(importScenario);
  } else {
    const previousScenarios = listScenarios();
    // The active scenario always stays listed, so leave the previous
    // project's scenario before replacing its list.
    if (importScenario) switchScenario(importScenario);
    if (importScenarios) setScenarioListState(importScenarios);
    const provided = new Set([
      getCurrentScenarioNameState(),
      ...Object.keys(scenarioData || {}),
      ...(options.sameProject ? listScenarios() : [])
    ]);
    clearOtherScenarios([...new Set([...previousScenarios, ...listScenarios()])], provided);
  }

  beginEventBatch();
  beginProjectMutationBatch();
  let mutationBatchStarted = true;
  let importSucceeded = true;
  try {
    setDuctbanks(data.ductbanks);
    setConduits(data.conduits);
    clearConduitCache();
    setTrays(data.trays);
    setCableTypicals(Array.isArray(data.cableTypicals) ? data.cableTypicals : []);
    setPanels(Array.isArray(data.panels) ? data.panels : [], REPLACES_PROJECT);
    // Loads and cables without a link are matched to the stored equipment by
    // tag, so this project's equipment has to be stored before them.
    setEquipment(Array.isArray(data.equipment) ? data.equipment : [], REPLACES_PROJECT);
    setLoads(Array.isArray(data.loads) ? data.loads : [], { ...REPLACES_PROJECT, preserveShape: true });
    // Cables reach scenario storage through setCables, not migrateProject, so
    // imports fill a blank operating_voltage from the row's `voltage` here.
    setCables(normalizeCableOperatingVoltage(data.cables), REPLACES_PROJECT);
    setMccLineups(Array.isArray(data.mccLineups) ? data.mccLineups : []);
    if (Array.isArray(data.oneLine)) {
      setOneLine({ activeSheet: 0, sheets: data.oneLine }, getCurrentScenarioNameState(), { captureRevision: false });
    } else if (data.oneLine && Array.isArray(data.oneLine.sheets)) {
      setOneLine({ activeSheet: data.oneLine.activeSheet || 0, sheets: data.oneLine.sheets }, getCurrentScenarioNameState(), { captureRevision: false });
    } else {
      setOneLine({ activeSheet: 0, sheets: [] }, getCurrentScenarioNameState(), { captureRevision: false });
    }
    const importedStudies = data.settings?.studyResults ?? data.settings?.[LEGACY_STUDIES_SETTING_KEY] ?? {};
    if (importedStudies && typeof importedStudies === 'object' && !Array.isArray(importedStudies)) {
      // Study results reach scenario storage through setStudies, not
      // migrateProject, so file, sample, saved-project, and server imports
      // convert legacy arc-flash boundary units here before they are stored.
      setStudies(normalizeStudyResultsArcFlashUnits(importedStudies));
    } else {
      setStudies({});
    }
    removeItem(LEGACY_STUDIES_SETTING_KEY);
    removeItem(REVISION_KEY);

    const reserved = new Set([...Object.values(KEYS), EXTRA_KEYS.mccLineups, REVISION_KEY, 'CTR_PROJECT_V1', LEGACY_STUDIES_SETTING_KEY]);
    for (const key of keys()) {
      if (!reserved.has(key) && !(data.settings && key in data.settings)) {
        if (isCompactSynthesisKey(key) && isDeviceEvidenceEnvelope(getItem(key, null))) {
          throw new Error('Unsupported or damaged device evidence cannot be removed by import; the project was restored.');
        }
        removeItem(key);
      }
    }
    if (data.settings) {
      for (const [k, v] of Object.entries(data.settings)) {
        if (!reserved.has(k)) {
          setItem(k, v);
          if (isCompactSynthesisKey(k)) {
            const expected = unpackDeviceEvidence(v);
            const actual = getItem(k, null);
            if (isDeviceEvidenceEnvelope(expected) || isDeviceEvidenceEnvelope(actual)
                || JSON.stringify(actual) !== JSON.stringify(expected)) {
              throw new Error('Device evidence could not be imported without loss; the project was restored.');
            }
          }
        }
      }
    }
    const persistentStorageExpected = typeof localStorage !== 'undefined';
    if (persistentStorageExpected && !getProjectStorageDiagnostics().persistentStorageAvailable) {
      throw new Error('Project import could not be durably saved because persistent storage is unavailable.');
    }
    // Capture the complete active projection before inactive scenario imports;
    // restoring this exact object avoids leaking inactive-only settings and
    // retains fields that are not part of the comparison helper.
    const activeProjectProjection = getProjectState();
    // Restore additional scenarios through the same validated transactional
    // importer. Each nested document is a single-scenario snapshot and cannot
    // recursively contain scenarioData.
    if (scenarioData) {
      const activeScenario = getCurrentScenarioNameState();
      for (const [name, scenarioSnapshot] of Object.entries(scenarioData)) {
        if (!isValidScenarioName(name) || name === activeScenario || !scenarioSnapshot) continue;
        const imported = importProject({ ...scenarioSnapshot, meta: { ...(scenarioSnapshot.meta || {}), scenario: name, scenarios: listScenarios() } }, { nested: true });
        if (!imported) throw new Error(getLastProjectImportError() || `Could not restore scenario ${name}.`);
      }
      switchScenario(importScenario || activeScenario);
      setProjectState(activeProjectProjection, { captureUndo: false });
    }
  } catch (error) {
    restoreProjectTransactionSnapshot(transaction);
    lastProjectImportError = error instanceof Error ? error.message : 'Project import failed.';
    finishMeasurement({ success: false });
    return false;
  } finally {
    // Closing the batch performs the final durable PROJECT_KEY write. A quota
    // failure here must not escape as a successful import.
    if (mutationBatchStarted) {
      try {
        endProjectMutationBatch();
        if (typeof localStorage !== 'undefined' && !getProjectStorageDiagnostics().persistentStorageAvailable) {
          throw new Error('Project import could not be durably saved because persistent storage is unavailable.');
        }
        mutationBatchStarted = false;
      } catch (error) {
        importSucceeded = false;
        restoreProjectTransactionSnapshot(transaction);
        lastProjectImportError = error instanceof Error ? error.message : 'Project import could not be durably saved.';
        finishMeasurement({ success: false });
      }
    }
    try {
      flushEventBatch();
    } catch (error) {
      importSucceeded = false;
      restoreProjectTransactionSnapshot(transaction);
      lastProjectImportError = error instanceof Error ? error.message : 'Project import could not be completed.';
      finishMeasurement({ success: false });
    }
  }
  if (!importSucceeded) return false;
  discardUnsavedStudies();
  if (!options.nested && !options.keepOtherScenarios) listLeftoverScenarioNames().forEach(clearScenarioStorage);
  if (getProjectSchemaLoadError()) {
    removeProjectKey(PROJECT_KEY);
    setProjectState(getProjectState());
  }
  finishMeasurement({
    success: true,
    cableCount: data.cables.length,
    trayCount: data.trays.length,
  });
  return true;
}

// expose on window for non-module scripts
if (typeof window !== 'undefined') {
  window.dataStore = {
    STORAGE_KEYS,
    getTrays,
    setTrays,
    getCables,
    setCables,
    getCableTypicals,
    setCableTypicals,
    getCableTemplates,
    setCableTemplates,
    getCableTagSettings,
    setCableTagSettings,
    getCableChangeLog,
    setCableChangeLog,
    addCable,
    getDuctbanks,
    setDuctbanks,
    getConduits,
    setConduits,
    addRaceway,
    getPanels,
    setPanels,
    getEquipment,
    setEquipment,
    addEquipment,
    updateEquipment,
    removeEquipment,
    getMccLineups,
    setMccLineups,
    getLoads,
    setLoads,
    addLoad,
    insertLoad,
    updateLoad,
    removeLoad,
    getOneLine,
    setOneLine,
    getRevisions,
    restoreRevision,
    getStudies,
    setStudies,
    getStudyProvenance,
    getStudySourceSnapshot,
    captureStudyRunContext,
    rebaseStudyRunContext,
    haveRunInputsChanged,
    assertStudyRunContextCurrent,
    saveStudyResult,
    storeUnsavedStudies,
    getStudyCases,
    getStudyAssessment,
    getStudyRunAssessment,
    getStudyAssessments,
    getEligibleStudies,
    getProjectInputFingerprint,
    getProjectEntityDeletionImpact,
    getProjectReferenceDiagnostics,
    getProjectMeta,
    setProjectMeta,
    getSiteData,
    updateSiteData,
    getDesignBasis,
    setDesignBasis,
    getDesignGateApprovals,
    setDesignGateApprovals,
    getItem,
    setItem,
    removeItem,
    migrateLegacyItem,
    listScenarios,
    getCurrentScenario,
    switchScenario,
    cloneScenario,
    compareStudies,
    getScenarioSnapshot,
    on,
    off,
    isRemoteChange,
    keys,
    exportProject,
    importProject,
    getLastProjectImportError,
    saveProject,
    getProjectSaveState,
    createNewProject,
    createProjectFromSnapshot,
    closeProject,
    loadProject,
    openProject,
    applyRemoteSnapshot,
    importFromCad,
    exportToCad,
    getReportSnapshots,
    setReportSnapshot,
    deleteReportSnapshot,
    getDeliverableArtifacts,
    setDeliverableArtifacts,
    upsertDeliverableArtifact,
    getFieldExecutionRecords,
    setFieldExecutionRecords,
    getProcurementRegister,
    setProcurementRegister
  };
}
