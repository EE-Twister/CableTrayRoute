// First import: when earlier pages moved project values to IndexedDB, it reads them back before
// anything below loads the project (docs/project-storage-size.md).
import { browserStorage } from './src/storage/browserStorage.mjs';
import { repairMojibakeDeep } from './src/textEncoding.js';
import { COMPACT_SYNTHESIS_KEYS, isCompactSynthesisKey, isDeviceEvidenceEnvelope, packProjectDeviceEvidence, unpackDeviceEvidence, unpackProjectDeviceEvidence } from './utils/designSynthesisDeviceEvidenceCodec.mjs';
import { isProjectSettingKey, isProjectStorageKey, sanitizeProjectSettings, sessionWithoutRows } from './src/projectSettingKeys.js';
import { migrateStudyCases } from './src/studyCases.mjs';
import { normalizeStudyResultsArcFlashUnits } from './analysis/arcFlashResultUnits.mjs';
import { withMigratedSiteData } from './analysis/siteData.mjs';
import { normalizeCableOperatingVoltage } from './analysis/cableOperatingVoltage.mjs';
import {
  PROJECT_SCHEMA_VERSION,
  assertValidStoredProject,
  readProjectSchemaVersion
} from './src/projectSchema.js';

const PROJECT_KEY = 'CTR_PROJECT_V1';
const SCENARIOS_KEY = 'ctr_scenarios_v1';
const CURRENT_SCENARIO_KEY = 'ctr_current_scenario_v1';
// The active scenario is per tab: each tab keeps its own in memory and in
// sessionStorage (so a reload keeps it). CURRENT_SCENARIO_KEY in localStorage
// only says which scenario a newly opened tab starts on.
const TAB_SCENARIO_KEY = 'ctr_tab_scenario_v1';
// PROJECT_KEY holds one scenario's records at a time: the scenario of the tab
// that wrote it last, named here.
const PROJECT_SCENARIO_KEY = 'ctr_project_scenario_v1';
const SAVED_PROJECTS_KEY = 'CTR_SAVED_PROJECTS_V1';
const CONDUIT_CACHE_KEY = 'CTR_CONDUITS';
// Work typed with no project open, kept aside while a project is (src/scratchWorkspace.mjs).
const KEPT_SCRATCH_KEY = 'CTR_SCRATCH_V1';
const AUTH_TOKEN_KEY = 'authToken';
const AUTH_CSRF_KEY = 'authCsrfToken';
const AUTH_EXPIRES_KEY = 'authExpiresAt';
const AUTH_USER_KEY = 'authUser';
const AUTH_EMAIL_KEY = 'ctr-auth-email';
const AUTH_PENDING_EMAIL_KEY = 'ctr-auth-pending-email';
const AUTH_ROLE_KEY = 'ctr-user-role';
const AUTH_PROVIDER_KEY = 'ctr-auth-provider';
const AUTH_USER_ID_KEY = 'ctr-auth-user-id';
const AUTH_SUPABASE_ACCESS_KEY = 'ctr-supabase-access-token';
const AUTH_SUPABASE_REFRESH_KEY = 'ctr-supabase-refresh-token';
const FAST_JSON_PATCH_URL = (() => {
  if (typeof document !== 'undefined' && document.baseURI) {
    return new URL('dist/vendor/fast-json-patch.mjs', document.baseURI).href;
  }
  if (typeof location !== 'undefined' && location.href) {
    return new URL('dist/vendor/fast-json-patch.mjs', location.href).href;
  }
  return './dist/vendor/fast-json-patch.mjs';
})();

function defaultProject() {
  return {
    schemaVersion: PROJECT_SCHEMA_VERSION,
    name: '',
    ductbanks: [],
    conduits: [],
    trays: [],
    cables: [],
    cableTypicals: [],
    settings: { session: {}, collapsedGroups: {}, units: 'imperial', theme: 'system' }
  };
}

const VALID_THEMES = new Set(['system', 'light', 'dark', 'high-contrast']);

function normalizeThemePreference(value) {
  if (typeof value !== 'string') return '';
  const normalized = value.trim().toLowerCase();
  if (VALID_THEMES.has(normalized)) return normalized;
  if (normalized === 'contrast' || normalized === 'high_contrast') return 'high-contrast';
  return '';
}



const PHASE1_COMPONENT_DEFAULTS = {
  baseline: {
    tag: (component) => component.ref || component.label || component.id || '',
    description: (component) => component.label || '',
    manufacturer: 'Unspecified',
    model: 'Unspecified',
    catalog_number: '',
    approved_part: false,
    catalog_source: '',
    catalog_last_verified: '',
    datasheet_url: '',
    bim_ref: '',
    phases: 3,
    commissioning_state: 'existing',
    service_status: 'in_service',
    notes: ''
  },
  mcc: {
    rated_voltage_kv: 0.48,
    bus_rating_a: 1600,
    main_device_type: 'mccb',
    sccr_ka: 65,
    bucket_count: 6,
    spare_bucket_count: 1,
    form_type: 'form_2b'
  },
  busway: {
    tag: (component) => component.ref || component.label || component.id || '',
    description: (component) => component.label || 'Busway segment',
    manufacturer: 'Unspecified',
    model: 'Unspecified',
    length_ft: 10,
    material: 'copper',
    insulation_type: 'epoxy',
    enclosure_rating: 'NEMA 1',
    busway_type: 'feeder',
    ampacity_a: 1200,
    r_ohm_per_kft: 0.03,
    x_ohm_per_kft: 0.01,
    short_circuit_rating_ka: 65
  },
  ct: {
    tag: (component) => component.ref || component.label || component.id || '',
    ratio_primary: 600,
    ratio_secondary: 5,
    accuracy_class: '0.3',
    burden_va: 15,
    knee_point_v: 400,
    polarity: 'H1-X1',
    location_context: 'protection',
    protected_device_id: '',
    meter_id: '',
    relay_id: ''
  },
  pt_vt: {
    tag: (component) => component.ref || component.label || component.id || '',
    primary_voltage: 12470,
    secondary_voltage: 120,
    accuracy_class: '0.3',
    burden_va: 50,
    connection_type: 'wye-grounded',
    fuse_protection: 'yes',
    location_context: 'protection',
    protected_device_id: '',
    meter_id: '',
    relay_id: '',
    consumer_ids: ''
  },
  ups: {
    tag: (component) => component.ref || component.label || component.id || '',
    manufacturer: 'Unspecified',
    model: 'Unspecified',
    topology: 'double_conversion',
    rated_kva: 500,
    input_voltage_kv: 0.48,
    output_voltage_kv: 0.48,
    efficiency_pct: 96,
    battery_runtime_min: 15,
    battery_dc_v: 480,
    static_bypass_supported: true,
    operating_mode: 'normal',
    mode_normal_enabled: true,
    mode_battery_enabled: true,
    mode_bypass_enabled: true,
    runtime_normal_min: 0,
    runtime_battery_min: 15,
    runtime_bypass_min: 0
  }
};

function isMissingFieldValue(value) {
  return value === undefined
    || value === null
    || (typeof value === 'string' && value.trim() === '');
}

function ensureComponentField(component, key, defaultValue) {
  if (!component || typeof component !== 'object') return;
  if (!component.props || typeof component.props !== 'object') {
    component.props = { ...(component.props || {}) };
  }
  const hasRootValue = !isMissingFieldValue(component[key]);
  const hasPropValue = !isMissingFieldValue(component.props[key]);
  if (hasRootValue && !hasPropValue) {
    component.props[key] = component[key];
    return;
  }
  if (hasPropValue && !hasRootValue) {
    component[key] = component.props[key];
    return;
  }
  if (hasRootValue || hasPropValue) return;
}

function applySubtypeDefaults(component, subtype) {
  Object.entries(PHASE1_COMPONENT_DEFAULTS.baseline).forEach(([key, value]) => {
    ensureComponentField(component, key, value);
  });
  const subtypeDefaults = PHASE1_COMPONENT_DEFAULTS[subtype];
  if (!subtypeDefaults) return;
  Object.entries(subtypeDefaults).forEach(([key, value]) => {
    ensureComponentField(component, key, value);
  });
}

function migrateOneLineDiagram(data) {
  if (!data || typeof data !== 'object') return data;
  if (!Array.isArray(data.sheets)) return data;
  const normalized = {
    ...data,
    sheets: data.sheets.map((sheet) => {
      const components = Array.isArray(sheet?.components) ? sheet.components : [];
      return {
        ...sheet,
        components: components.map((component) => {
          if (!component || typeof component !== 'object') return component;
          const normalizedSubtype = `${component.subtype || component.type || ''}`.trim().toLowerCase();
          if (!['mcc', 'busway', 'ct', 'pt_vt', 'ups'].includes(normalizedSubtype)) {
            return component;
          }
          const hasRuntimeBatteryBefore = !isMissingFieldValue(component?.runtime_battery_min)
            || !isMissingFieldValue(component?.props?.runtime_battery_min);
          const hasBatteryRuntimeBefore = !isMissingFieldValue(component?.battery_runtime_min)
            || !isMissingFieldValue(component?.props?.battery_runtime_min);
          const next = {
            ...component,
            props: component.props && typeof component.props === 'object'
              ? { ...component.props }
              : {}
          };
          applySubtypeDefaults(next, normalizedSubtype);
          if (normalizedSubtype === 'mcc') {
            const bucketCount = Number(next.bucket_count ?? next.props.bucket_count);
            const spareBucketCount = Number(next.spare_bucket_count ?? next.props.spare_bucket_count);
            if (Number.isFinite(bucketCount) && Number.isFinite(spareBucketCount) && spareBucketCount > bucketCount) {
              next.spare_bucket_count = bucketCount;
              next.props.spare_bucket_count = bucketCount;
            }
          }
          if (normalizedSubtype === 'ups') {
            const runtimeBatteryMin = Number(next.runtime_battery_min ?? next.props.runtime_battery_min);
            const batteryRuntimeMin = Number(next.battery_runtime_min ?? next.props.battery_runtime_min);
            if (hasRuntimeBatteryBefore && !hasBatteryRuntimeBefore && Number.isFinite(runtimeBatteryMin)) {
              next.battery_runtime_min = runtimeBatteryMin;
              next.props.battery_runtime_min = runtimeBatteryMin;
            } else if (hasBatteryRuntimeBefore && !hasRuntimeBatteryBefore && Number.isFinite(batteryRuntimeMin)) {
              next.runtime_battery_min = batteryRuntimeMin;
              next.props.runtime_battery_min = batteryRuntimeMin;
            } else if (Number.isFinite(runtimeBatteryMin) && !Number.isFinite(batteryRuntimeMin)) {
              next.battery_runtime_min = runtimeBatteryMin;
              next.props.battery_runtime_min = runtimeBatteryMin;
            } else if (!Number.isFinite(runtimeBatteryMin) && Number.isFinite(batteryRuntimeMin)) {
              next.runtime_battery_min = batteryRuntimeMin;
              next.props.runtime_battery_min = batteryRuntimeMin;
            }
          }
          return next;
        })
      };
    })
  };
  return normalized;
}

// Settings every stored project has. Without one of them the project is
// refused when the page is next opened, so removing one puts its default back.
const REQUIRED_SETTING_DEFAULTS = {
  session: () => ({}),
  collapsedGroups: () => ({}),
  units: () => 'imperial',
  theme: () => 'system'
};

function withRequiredSettings(settings) {
  const next = { ...settings };
  Object.entries(REQUIRED_SETTING_DEFAULTS).forEach(([key, defaultValue]) => {
    if (next[key] === undefined) next[key] = defaultValue();
  });
  return next;
}

function migrateSettingsPayload(settings = {}) {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return settings;
  const next = sanitizeProjectSettings(settings);
  const oneLine = next.oneLineDiagram;
  if (oneLine && typeof oneLine === 'object') {
    next.oneLineDiagram = migrateOneLineDiagram(oneLine);
  }
  const studyResults = next.studyResults;
  if (studyResults && typeof studyResults === 'object' && !Array.isArray(studyResults)) {
    next.studyResults = { ...studyResults };
    if (next.studyResults.frequencyScan === undefined && next.studyResults.freqScan !== undefined) {
      next.studyResults.frequencyScan = next.studyResults.freqScan;
    }
    delete next.studyResults.freqScan;
    // Saved arc-flash boundaries are millimetres; convert legacy inch/foot values.
    next.studyResults = normalizeStudyResultsArcFlashUnits(next.studyResults);
  }
  const legacyStudies = next.studies;
  if (legacyStudies && typeof legacyStudies === 'object' && !Array.isArray(legacyStudies)) {
    next.studies = normalizeStudyResultsArcFlashUnits(legacyStudies);
  }
  if (next.studyCases !== undefined) next.studyCases = migrateStudyCases(next.studyCases);
  return next;
}

function migrateProjectV0ToV1(source) {
  let settings = source.settings;
  if (settings === undefined || settings === null) {
    settings = {
      session: source.session || source.ctrSession || {},
      collapsedGroups: source.collapsedGroups || {}
    };
  } else if (typeof settings === 'object' && !Array.isArray(settings)) {
    settings = { ...settings };
  }
  if (settings && typeof settings === 'object' && !Array.isArray(settings)) {
    if (!settings.session) settings.session = {};
    if (!settings.collapsedGroups) settings.collapsedGroups = {};
    if (!settings.units) settings.units = 'imperial';
    const sessionDarkMode = settings.session && typeof settings.session === 'object'
      ? settings.session.darkMode
      : undefined;
    settings.theme = normalizeThemePreference(settings.theme)
      || normalizeThemePreference(source.themePreference)
      || (typeof sessionDarkMode === 'boolean' ? (sessionDarkMode ? 'dark' : 'light') : 'system');
  }
  const migratedSettings = migrateSettingsPayload(settings);
  return {
    schemaVersion: 1,
    name: source.name ?? '',
    ductbanks: source.ductbanks ?? source.ductbankSchedule ?? [],
    conduits: source.conduits ?? source.conduitSchedule ?? [],
    trays: source.trays ?? source.traySchedule ?? [],
    cables: source.cables ?? source.cableSchedule ?? [],
    cableTypicals: source.cableTypicals ?? [],
    settings: migratedSettings
  };
}

const PROJECT_MIGRATIONS = new Map([
  [0, migrateProjectV0ToV1]
]);

function migrateProject(old = {}) {
  let projectDocument = repairMojibakeDeep(old);
  // Manufacturer evidence and encoded/future payloads are source data, not
  // display text to repair. Preserve them through unrelated migrations.
  if (old?.settings && projectDocument?.settings && typeof projectDocument.settings === 'object') {
    for (const key of COMPACT_SYNTHESIS_KEYS) {
      if (Object.prototype.hasOwnProperty.call(old.settings, key)) projectDocument.settings[key] = cloneSavedProjectValue(old.settings[key]);
    }
  }
  let version = readProjectSchemaVersion(projectDocument);
  while (version < PROJECT_SCHEMA_VERSION) {
    const migrate = PROJECT_MIGRATIONS.get(version);
    if (!migrate) throw new Error(`No stored project migration exists for schema version ${version}.`);
    projectDocument = migrate(projectDocument);
    const nextVersion = readProjectSchemaVersion(projectDocument);
    if (nextVersion <= version) throw new Error(`Stored project migration ${version} did not advance the schema version.`);
    version = nextVersion;
  }
  // Cable rows that record the system voltage only as `voltage` get the
  // `operating_voltage` the Cable Schedule and its checks read.
  const cables = normalizeCableOperatingVoltage(projectDocument.cables);
  if (cables !== projectDocument.cables) projectDocument = { ...projectDocument, cables };
  if (projectDocument.settings && typeof projectDocument.settings === 'object' && !Array.isArray(projectDocument.settings)) {
    projectDocument = {
      ...projectDocument,
      // Opening another project used to remove `session`, which left a store
      // that no page could open again. Such a store is made whole here.
      settings: withMigratedSiteData(withRequiredSettings(migrateSettingsPayload(projectDocument.settings))),
    };
  }
  return assertValidStoredProject(projectDocument);
}

let project = defaultProject();
let compare;
let applyPatch;
let jsonPatchPromise;
const undoStack = [];
const redoStack = [];
let projectMutationBatch = null;
let trackedSettingsKeys = new Set();
const listeners = new Set();
const RAW_STORAGE_CACHE_SYMBOL = Symbol.for('cabletrayroute.rawStorageCache');
const MISSING_STORAGE_CACHE_SYMBOL = Symbol.for('cabletrayroute.missingStorageCache');
const STORAGE_SCAN_STATE_SYMBOL = Symbol.for('cabletrayroute.storageScanState');
const memoryStorage = globalThis[RAW_STORAGE_CACHE_SYMBOL] instanceof Map
  ? globalThis[RAW_STORAGE_CACHE_SYMBOL]
  : new Map();
const missingStorageKeys = globalThis[MISSING_STORAGE_CACHE_SYMBOL] instanceof Set
  ? globalThis[MISSING_STORAGE_CACHE_SYMBOL]
  : new Set();
const storageScanState = globalThis[STORAGE_SCAN_STATE_SYMBOL] || { primed: false, complete: false, localLength: -1, sessionLength: -1 };
globalThis[RAW_STORAGE_CACHE_SYMBOL] = memoryStorage;
globalThis[MISSING_STORAGE_CACHE_SYMBOL] = missingStorageKeys;
globalThis[STORAGE_SCAN_STATE_SYMBOL] = storageScanState;
let storageWriteBlocked = false;
let projectSchemaLoadError = null;
// Every tab shares one working copy. `tabProject` is the project this tab
// loaded or named; `otherTabProject` is the one another tab has since put in
// the working copy, or null while it is still this tab's. A page can run
// several bundles, each with its own copy of this module, so the state is
// shared between them.
const WORKING_COPY_SYMBOL = Symbol.for('cabletrayroute.workingCopy');
/** @type {{tabProject: string|null, otherTabProject: string|null, warned: boolean, listening: boolean}} */
const workingCopy = globalThis[WORKING_COPY_SYMBOL]
  || { tabProject: null, otherTabProject: null, warned: false, listening: false };
globalThis[WORKING_COPY_SYMBOL] = workingCopy;
const STALE_TAB_BANNER_CLASS = 'ctr-stale-tab-banner';
let quotaWarningShown = false;
const sessionOnlyProjectKeys = new Set();
const MAX_SCENARIO_ENTRY_SIZE = 2.5 * 1024 * 1024;
// Entries too large to be stored twice (without IndexedDB): the only stored
// copy is the one inside PROJECT_KEY, so they are kept only while it holds
// their scenario.
/** @type {Set<string>} Shared by the page's bundles, as the storage cache is. */
const entriesOnlyInProject = globalThis[Symbol.for('cabletrayroute.entriesOnlyInProject')] || new Set();
globalThis[Symbol.for('cabletrayroute.entriesOnlyInProject')] = entriesOnlyInProject;
let scenarioListCache = ['base'];
let currentScenarioName = 'base';
let conduitCacheState = null;
let savedProjectsCache = {};
// The stored CTR_SAVED_PROJECTS_V1 text savedProjectsCache was read from or
// last written as; another tab's write makes the stored text differ.
/** @type {string|null} */
let savedProjectsCacheRaw = null;
let savedProjectsLoaded = false;
let savedProjectsError = null;
const migratedSavedProjects = new Set();
const DERIVED_SYNC_KEYS = {
  cables: 'cableSchedule',
  trays: 'traySchedule',
  conduits: 'conduitSchedule',
  ductbanks: 'ductbankSchedule',
  cableTypicals: 'cableTypicals'
};
// Project data lives in PROJECT_KEY and in the scenario-prefixed copies (`base:cableSchedule`) that
// dataStore reads. A third copy under the bare key doubled the stored size of a large project
// (docs/project-storage-size.md), so only these small keys are still mirrored under their bare name:
// site.js listens for `ctrSession` storage events, and theme and units have no scenario copy.
const BARE_MIRROR_KEYS = new Set(['ctrSession', 'collapsedGroups', 'theme', 'units']);
const NON_EXPORTABLE_SETTING_KEYS = new Set(['gistToken']);
const UNDO_COALESCE_WINDOW_MS = 200;
const MAX_UNDO_HISTORY_ENTRIES = 50;
const MAX_UNDO_HISTORY_BYTES = 8 * 1024 * 1024;
const derivedStorageCache = new Map();
const mutationCounters = new Map();
let undoCoalesceState = null;
let undoHistoryBytes = 0;
let redoHistoryBytes = 0;

function estimatePatchBytes(patch) {
  try {
    return JSON.stringify(patch).length * 2;
  } catch {
    return MAX_UNDO_HISTORY_BYTES + 1;
  }
}

function trimHistory(stack, byteState) {
  let bytes = byteState;
  while (stack.length > MAX_UNDO_HISTORY_ENTRIES || (stack.length > 1 && bytes > MAX_UNDO_HISTORY_BYTES)) {
    const removed = stack.shift();
    bytes -= removed?.__ctrBytes || 0;
  }
  return Math.max(0, bytes);
}

function wrapHistoryPatch(patch) {
  return { patch, __ctrBytes: estimatePatchBytes(patch) };
}

// Undo steps are differences from the scenario they were made in, so each
// scenario keeps its own while another one is open.
const otherScenarioHistory = new Map();

function switchProjectHistory(fromScenario, toScenario) {
  otherScenarioHistory.set(fromScenario, { undo: undoStack.splice(0), redo: redoStack.splice(0), undoBytes: undoHistoryBytes, redoBytes: redoHistoryBytes });
  const kept = otherScenarioHistory.get(toScenario);
  otherScenarioHistory.delete(toScenario);
  undoStack.push(...(kept?.undo || []));
  redoStack.push(...(kept?.redo || []));
  undoHistoryBytes = kept?.undoBytes || 0;
  redoHistoryBytes = kept?.redoBytes || 0;
  undoCoalesceState = null;
}

/** Forget the undo and redo steps, when they no longer describe the data they would change. */
export function clearProjectHistory() {
  otherScenarioHistory.clear();
  undoStack.length = 0;
  undoHistoryBytes = 0;
  undoCoalesceState = null;
  clearRedoHistory();
}

function clearRedoHistory() {
  redoStack.length = 0;
  redoHistoryBytes = 0;
}

function pushUndoPatch(patch) {
  const entry = wrapHistoryPatch(patch);
  undoStack.push(entry);
  undoHistoryBytes += entry.__ctrBytes;
  undoHistoryBytes = trimHistory(undoStack, undoHistoryBytes);
}

function replaceLatestUndoPatch(patch) {
  const previous = undoStack.pop();
  undoHistoryBytes -= previous?.__ctrBytes || 0;
  pushUndoPatch(patch);
}

function pushRedoPatch(patch) {
  const entry = wrapHistoryPatch(patch);
  redoStack.push(entry);
  redoHistoryBytes += entry.__ctrBytes;
  redoHistoryBytes = trimHistory(redoStack, redoHistoryBytes);
}

function popUndoPatch() {
  const entry = undoStack.pop();
  undoHistoryBytes = Math.max(0, undoHistoryBytes - (entry?.__ctrBytes || 0));
  return entry?.patch;
}

function popRedoPatch() {
  const entry = redoStack.pop();
  redoHistoryBytes = Math.max(0, redoHistoryBytes - (entry?.__ctrBytes || 0));
  return entry?.patch;
}

function getNowMs() {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

function isDevMutationLoggingEnabled() {
  if (typeof window === 'undefined') return false;
  if (window.__CTR_DEBUG_PROJECT_STORAGE__ === true) return true;
  const query = String(window.location?.search || '');
  if (query.includes('debugProjectStorage=1')) return true;
  const hostname = String(window.location?.hostname || '');
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname.endsWith('.local');
}

function logMutationMetric(type, startedAt, details = {}) {
  if (!isDevMutationLoggingEnabled()) return;
  const count = (mutationCounters.get(type) || 0) + 1;
  mutationCounters.set(type, count);
  const durationMs = Math.round((getNowMs() - startedAt) * 100) / 100;
  console.debug('[projectStorage]', {
    type,
    count,
    durationMs,
    undoDepth: undoStack.length,
    redoDepth: redoStack.length,
    ...details
  });
}

function createChangeSet(changes = []) {
  return new Set(changes.filter(Boolean));
}

/** The message shown while this tab is out of date, or '' when it is not. */
export function getOutOfDateTabMessage() {
  if (workingCopy.otherTabProject === null) return '';
  // No name means that the other tab closed the project.
  const change = workingCopy.otherTabProject ? `Project "${workingCopy.otherTabProject}" was opened or renamed` : 'The project was closed';
  return `${change} in another tab, so this tab is out of date and changes made here are not saved. `
    + 'Save your work in the other tab, then reload this tab.';
}

/** Whether another tab has put a different project in the shared working copy. */
export function isWorkingCopyOutOfDate() {
  return workingCopy.otherTabProject !== null;
}

/**
 * Every function that changes the working copy asks this first. In a tab that
 * is out of date the working copy holds another tab's project, so writing this
 * tab's data would replace that project's records.
 * @returns {boolean} true when the write must not happen.
 */
export function refuseOutOfDateWrite() {
  if (!isWorkingCopyOutOfDate()) return false;
  if (!workingCopy.warned) {
    workingCopy.warned = true;
    console.warn(getOutOfDateTabMessage());
  }
  showOutOfDateTabBanner();
  return true;
}

/**
 * Take over the shared working copy because the user is opening or creating a
 * project in this tab. The tab that held it becomes the one that is out of date.
 * @returns {() => void} Undo, for when the project could not be opened.
 */
export function claimWorkingCopy() {
  const { tabProject, otherTabProject } = workingCopy;
  if (otherTabProject === null) return () => {};
  const raw = readRawStorage(PROJECT_KEY);
  try {
    if (raw) project = migrateProject(JSON.parse(raw));
  } catch (e) {
    console.warn('Failed to read the shared project', e);
  }
  setWorkingCopyOwner(otherTabProject, null);
  return () => setWorkingCopyOwner(tabProject, otherTabProject);
}

function setWorkingCopyOwner(tabProject, otherTabProject) {
  workingCopy.tabProject = tabProject;
  workingCopy.otherTabProject = otherTabProject;
  if (otherTabProject === null) {
    workingCopy.warned = false;
    if (typeof document !== 'undefined' && typeof document.querySelector === 'function') {
      document.querySelector(`.${STALE_TAB_BANNER_CLASS}`)?.remove();
    }
  } else {
    showOutOfDateTabBanner();
  }
}

/** Compare the project another tab stored with the one this tab shows. */
function noteStoredProject(raw) {
  let name;
  try {
    name = JSON.parse(raw)?.name;
  } catch {
    return;
  }
  const storedName = typeof name === 'string' ? name : '';
  setWorkingCopyOwner(workingCopy.tabProject, storedName === workingCopy.tabProject ? null : storedName);
}

function watchWorkingCopy() {
  if (workingCopy.listening || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  workingCopy.listening = true;
  window.addEventListener('storage', event => {
    if (event.key === PROJECT_KEY && event.newValue) noteStoredProject(event.newValue);
  });
  // A page kept by the browser for the Back button got no storage events.
  window.addEventListener('pageshow', event => {
    if (!event.persisted) return;
    const raw = safeGet(getStorage(), PROJECT_KEY);
    if (raw) noteStoredProject(raw);
  });
}

function hasChange(changeSet, change) {
  return !changeSet || changeSet.has(change);
}

function readRawStorage(key) {
  if (memoryStorage.has(key)) return memoryStorage.get(key);
  if (storageScanState.primed && storageCacheLengthsChanged()) primeRawStorageCache(true);
  if (memoryStorage.has(key)) return memoryStorage.get(key);
  if (missingStorageKeys.has(key)) return null;
  if (storageScanState.primed && storageScanState.complete) return null;
  const storage = getStorage();
  if (storage) {
    const value = safeGet(storage, key);
    if (value !== null && value !== undefined) {
      memoryStorage.set(key, value);
      missingStorageKeys.delete(key);
      return value;
    }
  }
  const session = getSessionStorage();
  if (session) {
    const value = safeGet(session, key);
    if (value !== null && value !== undefined) {
      memoryStorage.set(key, value);
      missingStorageKeys.delete(key);
      return value;
    }
  }
  missingStorageKeys.add(key);
  return null;
}

function storageLength(storage) {
  try { return storage?.length ?? 0; } catch { return 0; }
}

function updateStorageScanLengths() {
  storageScanState.localLength = storageLength(getStorage());
  storageScanState.sessionLength = storageLength(getSessionStorage());
}

function storageCacheLengthsChanged() {
  return storageScanState.localLength !== storageLength(getStorage())
    || storageScanState.sessionLength !== storageLength(getSessionStorage());
}

function primeRawStorageCache(force = false) {
  if (storageScanState.primed && !force) return;
  const collect = storage => {
    if (!storage) return true;
    if (typeof storage.key !== 'function' || !Number.isFinite(Number(storage.length))) return false;
    try {
      for (let index = 0; index < storage.length; index += 1) {
        const key = storage.key(index);
        if (!key || memoryStorage.has(key)) continue;
        const value = safeGet(storage, key);
        if (value !== null && value !== undefined) memoryStorage.set(key, value);
      }
      return true;
    } catch (error) {
      console.warn('project storage cache warmup failed', error);
      return false;
    }
  };
  const localComplete = collect(getStorage());
  const sessionComplete = collect(getSessionStorage());
  storageScanState.primed = true;
  storageScanState.complete = localComplete && sessionComplete;
  updateStorageScanLengths();
}

function writeSessionStorage(key, value) {
  if (value === null || value === undefined) {
    memoryStorage.delete(key);
    missingStorageKeys.add(key);
  } else {
    memoryStorage.set(key, value);
    missingStorageKeys.delete(key);
  }
  const storage = getStorage();
  if (storage) {
    try { storage.removeItem(key); } catch {}
  }
  const session = getSessionStorage();
  if (!session) {
    updateStorageScanLengths();
    return;
  }
  try {
    if (value === null || value === undefined) session.removeItem(key);
    else session.setItem(key, value);
  } catch (error) {
    console.warn('session storage write failed', key, error);
  }
  updateStorageScanLengths();
}

function readSessionStorage(key) {
  return safeGet(getSessionStorage(), key);
}

function writeRawStorage(key, value, options = {}) {
  const skipLocalStorage = Boolean(options && options.skipLocalStorage);
  if (value === null || value === undefined) {
    memoryStorage.delete(key);
    missingStorageKeys.add(key);
  } else {
    memoryStorage.set(key, value);
    missingStorageKeys.delete(key);
  }
  const session = getSessionStorage();
  if (session) {
    try { session.removeItem(key); } catch {}
  }
  const storage = getStorage();
  if (!storage || storageWriteBlocked) {
    updateStorageScanLengths();
    return false;
  }
  if (skipLocalStorage && value !== null && value !== undefined) {
    updateStorageScanLengths();
    return true;
  }
  let written = true;
  try {
    if (value === null || value === undefined) {
      storage.removeItem(key);
    } else {
      setItemMakingRoom(storage, key, value);
    }
  } catch (e) {
    // The rows of a run are left out when they don't fit. That is no reason to stop storing the rest.
    if (!isDroppedRecord(key)) handleStorageWriteError('project storage write failed', key, e);
    written = false;
  }
  updateStorageScanLengths();
  return written;
}

function listPrefixedKeys(prefix) {
  const keys = new Set();
  const storage = getStorage();
  if (storage) {
    try {
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i);
        if (!key || !key.startsWith(prefix)) continue;
        keys.add(key.slice(prefix.length));
      }
    } catch (e) {
      console.warn('project storage enumerate failed', e);
    }
  }
  const session = getSessionStorage();
  if (session) {
    try {
      for (let i = 0; i < session.length; i++) {
        const key = session.key(i);
        if (!key || !key.startsWith(prefix)) continue;
        keys.add(key.slice(prefix.length));
      }
    } catch (e) {
      console.warn('session storage enumerate failed', e);
    }
  }
  for (const key of memoryStorage.keys()) {
    if (key.startsWith(prefix)) keys.add(key.slice(prefix.length));
  }
  return [...keys];
}

const SCENARIO_NAME_MAX_LENGTH = 64;
const SCENARIO_NAME_PATTERN = /^[A-Za-z0-9_-]+$/;

function sanitizeScenarioName(name) {
  if (typeof name !== 'string') return '';
  const trimmed = name.trim();
  if (!trimmed) return '';
  if (trimmed.length > SCENARIO_NAME_MAX_LENGTH) return '';
  if (!SCENARIO_NAME_PATTERN.test(trimmed)) return '';
  return trimmed;
}

export function isValidScenarioName(name) {
  return sanitizeScenarioName(name) === name;
}

function ensureScenarioList(list) {
  const normalized = Array.isArray(list) ? list.map(sanitizeScenarioName).filter(Boolean) : [];
  if (!normalized.length) normalized.push('base');
  return [...new Set(normalized)];
}

let rememberedTabScenario = '';

function rememberTabScenario() {
  if (rememberedTabScenario === currentScenarioName) return;
  const session = getSessionStorage();
  if (!session) return;
  try {
    session.setItem(TAB_SCENARIO_KEY, currentScenarioName);
    rememberedTabScenario = currentScenarioName;
  } catch { /* the tab falls back to the shared default on reload */ }
  // Keep the read-through cache's scan valid after this sessionStorage write.
  updateStorageScanLengths();
}

function persistScenarioState({ shareCurrent = true } = {}) {
  scenarioListCache = ensureScenarioList(scenarioListCache);
  if (!scenarioListCache.includes(currentScenarioName)) {
    scenarioListCache.push(currentScenarioName);
  }
  writeRawStorage(SCENARIOS_KEY, JSON.stringify(scenarioListCache));
  if (shareCurrent) writeRawStorage(CURRENT_SCENARIO_KEY, currentScenarioName);
  rememberTabScenario();
}

/** This tab's scenario from before a reload, if any. */
function readTabScenario() {
  const session = getSessionStorage();
  const stored = session ? safeGet(session, TAB_SCENARIO_KEY) : null;
  const name = sanitizeScenarioName(typeof stored === 'string' ? stored : '');
  if (name && name === stored) rememberedTabScenario = name;
  return name;
}

/** The scenario a newly opened tab starts on. */
function readSharedScenario() {
  const stored = readRawStorage(CURRENT_SCENARIO_KEY);
  return sanitizeScenarioName(typeof stored === 'string' ? stored : '');
}

function loadScenarioState() {
  const storedList = safeParse(readRawStorage(SCENARIOS_KEY), ['base']);
  scenarioListCache = ensureScenarioList(storedList);
  // Another project may have been opened since this tab chose its scenario. A
  // scenario that project does not list must not be added to it here.
  const tabScenario = readTabScenario();
  const tabCurrent = scenarioListCache.includes(tabScenario) ? tabScenario : '';
  currentScenarioName = tabCurrent || readSharedScenario() || scenarioListCache[0] || 'base';
  if (!scenarioListCache.includes(currentScenarioName)) scenarioListCache.push(currentScenarioName);
  // Reloading a tab keeps its scenario without changing other tabs' default.
  persistScenarioState({ shareCurrent: !tabCurrent });
}

function scenarioStorageKey(scenario, key) {
  return `${scenario}:${key}`;
}

const COLLECTION_FIELDS = {
  cableSchedule: 'cables',
  traySchedule: 'trays',
  conduitSchedule: 'conduits',
  ductbankSchedule: 'ductbanks',
  cableTypicals: 'cableTypicals'
};
// Kept per browser or per project, never per scenario.
const UNSCOPED_SETTINGS = new Set(['session', 'ctrSession', 'collapsedGroups', 'units', 'theme']);

/**
 * Make the in-memory project hold the current scenario's records. After a
 * scenario switch it still held the previous scenario's, so the next edit was
 * stored beside them and undoing it wrote them into the current scenario.
 * @param {string} [previousScenario] The scenario being left. A setting it
 *   stored belongs to it, so the setting is dropped when the current scenario
 *   has none.
 */
function loadScenarioIntoProject(previousScenario = '') {
  const settings = project.settings && typeof project.settings === 'object' ? { ...project.settings } : {};
  const next = { ...project, settings };
  if (previousScenario) {
    for (const key of listScenarioKeysState(previousScenario)) {
      if (COLLECTION_FIELDS[key]) next[COLLECTION_FIELDS[key]] = [];
      else if (!UNSCOPED_SETTINGS.has(key)) delete settings[key];
    }
  }
  for (const key of listScenarioKeysState(currentScenarioName)) {
    if (UNSCOPED_SETTINGS.has(key)) continue;
    const value = safeParse(readScenarioRaw(currentScenarioName, key), undefined);
    if (value === undefined) continue;
    if (COLLECTION_FIELDS[key]) next[COLLECTION_FIELDS[key]] = value;
    else settings[key] = value;
  }
  project = next;
}

/**
 * Read back the entries whose only stored copy is inside PROJECT_KEY. They
 * used to read as empty after a reload, and the next Save stored that.
 */
function readEntriesOnlyInProject(storedProject, scenario) {
  if (browserStorage || !scenario || !storedProject) return;
  const settings = storedProject.settings && typeof storedProject.settings === 'object' ? storedProject.settings : {};
  const values = Object.entries(COLLECTION_FIELDS).map(([key, field]) => [key, storedProject[field]]);
  values.push(...Object.entries(settings).filter(([key]) => isProjectSettingKey(key) && !UNSCOPED_SETTINGS.has(key)));
  for (const [key, value] of values) {
    if (value === undefined || value === null) continue;
    const serialized = JSON.stringify(value);
    if (serialized.length <= MAX_SCENARIO_ENTRY_SIZE) continue;
    // A copy under the scenario's own key is from before the entry grew.
    const storageKey = scenarioStorageKey(scenario, key);
    memoryStorage.set(storageKey, serialized);
    missingStorageKeys.delete(storageKey);
    entriesOnlyInProject.add(storageKey);
  }
}

/**
 * Another tab stored the project again. An entry it made small enough is under
 * the scenario's own key, with no storage event when that copy was unchanged.
 */
function forgetEntriesOnlyInProject(scenario) {
  const storage = getStorage();
  for (const storageKey of [...entriesOnlyInProject].filter(key => key.startsWith(`${scenario}:`))) {
    entriesOnlyInProject.delete(storageKey);
    const stored = storage ? safeGet(storage, storageKey) : null;
    if (stored === null) {
      memoryStorage.delete(storageKey);
      missingStorageKeys.add(storageKey);
    } else {
      memoryStorage.set(storageKey, stored);
    }
  }
}

/** Which scenario the stored PROJECT_KEY holds. */
function readProjectScenario() {
  const stored = readRawStorage(PROJECT_SCENARIO_KEY);
  return sanitizeScenarioName(typeof stored === 'string' ? stored : '');
}

/** Another bundle of this page may have written them since this one read the project. */
function takeEntriesOnlyInProject() {
  const prefix = `${currentScenarioName}:`;
  for (const storageKey of entriesOnlyInProject) {
    if (!storageKey.startsWith(prefix)) continue;
    const key = storageKey.slice(prefix.length);
    const value = safeParse(memoryStorage.get(storageKey), undefined);
    if (value === undefined) continue;
    if (COLLECTION_FIELDS[key]) project[COLLECTION_FIELDS[key]] = value;
    else project.settings = { ...project.settings, [key]: value };
  }
}

function warnAboutScenarioLeft(scenario) {
  const prefix = `${scenario}:`;
  if (![...entriesOnlyInProject].some(key => key.startsWith(prefix))) return;
  showStorageBanner(`Scenario "${scenario}" is too large for this browser to keep while another scenario is open. Go back to it before you reload or close this page, or export the project to a file.`);
}

// Undo/redo operates on the authoritative project object. Study readers also
// use the scenario-prefixed cache, so keep the two study entries synchronized
// after a history operation. This makes the result and its provenance sidecar
// one atomic history unit without changing any established result shape.
function syncCurrentScenarioStudyStorage(previousProject) {
  const settings = project.settings && typeof project.settings === 'object' ? project.settings : {};
  for (const key of ['studyResults', 'studyProvenance', 'studyInputRecords']) {
    const value = settings[key];
    if (sameStoredValue(value, previousProject.settings?.[key])) continue;
    writeScenarioRaw(currentScenarioName, key, value === undefined ? null : JSON.stringify(value));
  }
}

function sameStoredValue(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

// History operations update the authoritative project object directly. Keep
// the active scenario-prefixed mirrors aligned so dataStore readers observe
// the same state after undo/redo as they did before it. Only what the
// operation changed is written: the rest is stored already, possibly by
// another tab since.
function syncCurrentScenarioStorage(previousProject) {
  const before = {
    equipment: previousProject.settings?.equipment,
    panelSchedule: previousProject.settings?.panelSchedule,
    loadList: previousProject.settings?.loadList,
    cableSchedule: previousProject.cables,
    traySchedule: previousProject.trays,
    conduitSchedule: previousProject.conduits,
    ductbankSchedule: previousProject.ductbanks,
    cableTypicals: previousProject.cableTypicals,
    oneLineDiagram: previousProject.settings?.oneLineDiagram,
  };
  const values = {
    equipment: project.settings?.equipment,
    panelSchedule: project.settings?.panelSchedule,
    loadList: project.settings?.loadList,
    cableSchedule: project.cables,
    traySchedule: project.trays,
    conduitSchedule: project.conduits,
    ductbankSchedule: project.ductbanks,
    cableTypicals: project.cableTypicals,
    oneLineDiagram: project.settings?.oneLineDiagram,
  };
  for (const [key, value] of Object.entries(values)) {
    if (sameStoredValue(value, before[key])) continue;
    writeScenarioRaw(currentScenarioName, key, value === undefined ? null : JSON.stringify(value));
  }
  const previousSettings = previousProject.settings || {};
  const settingKeys = new Set([...Object.keys(previousSettings), ...Object.keys(project.settings || {})]);
  for (const key of settingKeys) {
    if (!isProjectSettingKey(key)) continue;
    const value = project.settings?.[key];
    if (key === 'session' || key === 'collapsedGroups' || key === 'units' || key === 'theme' || key in values) continue;
    if (sameStoredValue(value, previousSettings[key])) continue;
    writeScenarioRaw(currentScenarioName, key, value === undefined ? null : JSON.stringify(value));
  }
}

function readScenarioRaw(scenario, key) {
  return readRawStorage(scenarioStorageKey(scenario, key));
}

function writeScenarioRaw(scenario, key, value) {
  const storageKey = scenarioStorageKey(scenario, key);
  // With IndexedDB the entry is stored like any other: a quota refusal moves it there.
  const tooLarge = !browserStorage && typeof value === 'string' && value.length > MAX_SCENARIO_ENTRY_SIZE;
  if (tooLarge) entriesOnlyInProject.add(storageKey);
  else entriesOnlyInProject.delete(storageKey);
  return writeRawStorage(storageKey, value, tooLarge ? { skipLocalStorage: true } : undefined);
}

function getAllStorageKeys() {
  const keys = new Set();
  const storage = getStorage();
  if (storage) {
    try {
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i);
        if (key) keys.add(key);
      }
    } catch (e) {
      console.warn('project storage enumerate failed', e);
    }
  }
  for (const key of memoryStorage.keys()) keys.add(key);
  return [...keys];
}

export function getScenarioListState() {
  readScenarioList();
  return [...scenarioListCache];
}

/**
 * Take the stored scenario list. Page scripts are separate bundles, each with
 * its own copy of the list: a scenario one of them added was missing from what
 * another saved. The list of a tab that is out of date is another project's.
 */
function readScenarioList() {
  if (isWorkingCopyOutOfDate()) return;
  const stored = getStoredScenarioNames();
  if (!stored.length) return;
  scenarioListCache = ensureScenarioList(stored);
  if (!scenarioListCache.includes(currentScenarioName)) scenarioListCache.push(currentScenarioName);
}

export function setScenarioListState(list) {
  if (refuseOutOfDateWrite()) return;
  scenarioListCache = ensureScenarioList(list);
  if (!scenarioListCache.includes(currentScenarioName)) scenarioListCache.push(currentScenarioName);
  persistScenarioState();
}

/**
 * Every scenario the working copy may hold: this module's list and the stored
 * one. Page scripts are separate bundles, so a scenario added by one of them
 * can be missing from another's list.
 * @returns {string[]}
 */
export function getKnownScenarioNames() {
  return [...new Set([...scenarioListCache, ...getStoredScenarioNames()])];
}

/** The scenarios of the project now in the working copy, whichever tab opened it. */
export function getStoredScenarioNames() {
  const stored = safeParse(readRawStorage(SCENARIOS_KEY), []);
  return Array.isArray(stored) ? stored.map(sanitizeScenarioName).filter(Boolean) : [];
}

/**
 * Scenarios that still have records stored but that the open project does not
 * list: an earlier version left them behind from other projects. Their records
 * would show up in a scenario of the same name added later.
 */
export function listLeftoverScenarioNames() {
  const listed = new Set(getKnownScenarioNames());
  const names = new Set();
  for (const storageKey of getAllStorageKeys()) {
    const separator = storageKey.indexOf(':');
    const name = storageKey.slice(0, Math.max(separator, 0));
    // Older saved projects are stored the same way, under other section names.
    if (!COLLECTION_FIELDS[storageKey.slice(separator + 1)] && storageKey.slice(separator + 1) !== 'oneLineDiagram') continue;
    if (storageKey.slice(separator + 1) === 'cableTypicals') continue;
    if (sanitizeScenarioName(name) === name && name && !listed.has(name)) names.add(name);
  }
  return [...names];
}

export function registerScenario(name) {
  const normalized = sanitizeScenarioName(name);
  if (!normalized) return;
  readScenarioList();
  if (!scenarioListCache.includes(normalized)) {
    if (refuseOutOfDateWrite()) return;
    scenarioListCache.push(normalized);
    persistScenarioState();
  }
}

export function getCurrentScenarioNameState() {
  return currentScenarioName;
}

export function setCurrentScenarioNameState(name) {
  if (refuseOutOfDateWrite()) return;
  const normalized = sanitizeScenarioName(name) || 'base';
  const previousScenario = currentScenarioName;
  readScenarioList();
  currentScenarioName = normalized;
  if (!scenarioListCache.includes(normalized)) scenarioListCache.push(normalized);
  persistScenarioState();
  if (previousScenario === normalized) return;
  switchProjectHistory(previousScenario, normalized);
  loadScenarioIntoProject(previousScenario);
  warnAboutScenarioLeft(previousScenario);
}

export function readScenarioValue(key, fallback, scenario = currentScenarioName) {
  if (!isProjectStorageKey(key)) return fallback;
  const target = sanitizeScenarioName(scenario) || currentScenarioName;
  const raw = readScenarioRaw(target, key);
  if (raw === null || raw === undefined) return fallback;
  return safeParse(raw, fallback);
}

/**
 * The stored text of several entries, for a cache that must notice every change whoever made it.
 * @param {string[]} keys
 * @returns {(string | null)[]}
 */
export const readScenarioTexts = (keys, scenario = currentScenarioName) => {
  const target = sanitizeScenarioName(scenario) || currentScenarioName;
  return keys.map(key => readScenarioRaw(target, key) ?? null);
};

// Apply a scoped browser storage event to this module instance before its
// consumers are notified. Separate page bundles can initialize their own
// storage listeners in a different order.
export function refreshScenarioCacheFromStorageEvent(key, raw, scenario = currentScenarioName) {
  if (!isProjectStorageKey(key)) return;
  const target = sanitizeScenarioName(scenario) || currentScenarioName;
  const storageKey = scenarioStorageKey(target, key);
  if (raw === null || raw === undefined) {
    memoryStorage.delete(storageKey);
    missingStorageKeys.add(storageKey);
  } else {
    memoryStorage.set(storageKey, raw);
    missingStorageKeys.delete(storageKey);
  }
}

function canReplaceUnsupportedDeviceEvidence(current, next, options = {}) {
  if (options.allowUnsupportedDeviceEvidenceReplacement === true || !isDeviceEvidenceEnvelope(unpackDeviceEvidence(current))) return true;
  return JSON.stringify(current) === JSON.stringify(next);
}

export function writeScenarioValue(key, value, scenario = currentScenarioName, options = {}) {
  if (!isProjectStorageKey(key) || refuseOutOfDateWrite()) return false;
  const target = sanitizeScenarioName(scenario) || currentScenarioName;
  try {
    const serialized = JSON.stringify(value);
    const storageKey = scenarioStorageKey(target, key);
    if (readScenarioRaw(target, key) === serialized) return false;
    if (isCompactSynthesisKey(key)
        && (!canReplaceUnsupportedDeviceEvidence(readScenarioValue(key, null, target), value, options)
            || (target === currentScenarioName && !canReplaceUnsupportedDeviceEvidence(project.settings?.[key], value, options)))) {
      throw new Error('Unsupported or damaged device evidence cannot be replaced automatically.');
    }
    writeScenarioRaw(target, key, serialized);
    if (target === currentScenarioName) {
      setProjectKey(key, serialized, { captureUndo: options.captureUndo, allowUnsupportedDeviceEvidenceReplacement: options.allowUnsupportedDeviceEvidenceReplacement });
    } else {
      otherScenarioHistory.delete(target);
      // The open scenario's entry is also stored inside PROJECT_KEY and read
      // back from there (readEntriesOnlyInProject); this one is not.
      if (entriesOnlyInProject.has(storageKey)) warnAboutScenarioLeft(target);
    }
    return true;
  } catch (e) {
    console.error('scenario write failed', key, e);
    return false;
  }
}

export function writeScenarioSessionValue(key, value, scenario = currentScenarioName, options = {}) {
  if (!isProjectStorageKey(key) || refuseOutOfDateWrite()) return false;
  const target = sanitizeScenarioName(scenario) || currentScenarioName;
  try {
    const serialized = JSON.stringify(value);
    if (isCompactSynthesisKey(key)
        && (!canReplaceUnsupportedDeviceEvidence(readScenarioValue(key, null, target), value, options)
            || (target === currentScenarioName && !canReplaceUnsupportedDeviceEvidence(project.settings?.[key], value, options)))) {
      throw new Error('Unsupported or damaged device evidence cannot be replaced automatically.');
    }
    writeSessionStorage(scenarioStorageKey(target, key), serialized);
    if (target === currentScenarioName) {
      writeSessionStorage(key, serialized);
      setProjectKey(key, serialized, { skipLocalStorage: true, sessionOnly: true, allowUnsupportedDeviceEvidenceReplacement: options.allowUnsupportedDeviceEvidenceReplacement });
    }
    return true;
  } catch (error) {
    console.error('scenario session write failed', key, error);
    return false;
  }
}

export function removeScenarioValue(key, scenario = currentScenarioName, options = {}) {
  if (!isProjectStorageKey(key) || refuseOutOfDateWrite()) return;
  const target = sanitizeScenarioName(scenario) || currentScenarioName;
  if (isCompactSynthesisKey(key) && options.allowUnsupportedDeviceEvidenceDeletion !== true
      && (isDeviceEvidenceEnvelope(unpackDeviceEvidence(readScenarioValue(key, null, target)))
          || (target === currentScenarioName && isDeviceEvidenceEnvelope(unpackDeviceEvidence(project.settings?.[key]))))) {
    throw new Error('Unsupported or damaged device evidence cannot be removed automatically.');
  }
  writeScenarioRaw(target, key, null);
  if (target === currentScenarioName) {
    removeProjectKey(key, options);
  } else {
    otherScenarioHistory.delete(target);
  }
}

export function listScenarioKeysState(scenario = currentScenarioName) {
  const target = sanitizeScenarioName(scenario) || currentScenarioName;
  return listPrefixedKeys(`${target}:`).filter(isProjectStorageKey);
}

/**
 * The stored keys of a scenario that may be removed. Saved projects used to be
 * stored as `<project name>:cables`, the same form as `<scenario>:<key>`, so
 * when a not yet migrated project shares the scenario's name its sections are
 * left alone.
 */
function listRemovableScenarioKeys(scenario) {
  const keys = listScenarioKeysState(scenario);
  const holdsSavedProject = keys.some(key => SAVED_PROJECT_ONLY_SUFFIXES.has(key));
  return holdsSavedProject ? keys.filter(key => !SAVED_PROJECT_SUFFIXES.includes(key)) : keys;
}

/**
 * Remove every stored value of a scenario. Values that refuse removal (damaged
 * device evidence) are left in place.
 * @param {string} scenario
 */
export function clearScenarioStorage(scenario) {
  const target = sanitizeScenarioName(scenario);
  if (!target) return;
  for (const key of listRemovableScenarioKeys(target)) {
    try {
      removeScenarioValue(key, target);
    } catch (e) {
      console.warn('Failed to remove stale scenario value', target, key, e);
    }
  }
}

/** Make scenario `to` an exact copy of `from`, replacing whatever was stored under that name. */
export function cloneScenarioStorage(from, to, options = {}) {
  const source = sanitizeScenarioName(from) || currentScenarioName;
  const target = sanitizeScenarioName(to);
  if (!target || refuseOutOfDateWrite()) return;
  otherScenarioHistory.delete(target);
  const keys = listScenarioKeysState(source);
  const entries = keys.map(key => [key, readScenarioRaw(source, key)])
    .filter(([, raw]) => raw !== null && raw !== undefined);
  for (const evidence of entries.filter(([key]) => isCompactSynthesisKey(key))) {
    if (options.allowUnsupportedDeviceEvidenceReplacement === true) continue;
    const key = evidence[0];
    const targetRaw = readScenarioRaw(target, key);
    let sourceValue;
    let targetValue;
    try {
      sourceValue = JSON.parse(evidence[1]);
      targetValue = targetRaw === null || targetRaw === undefined ? null : JSON.parse(targetRaw);
    } catch {
      throw new Error('Unreadable device evidence cannot be cloned automatically.');
    }
    if (isDeviceEvidenceEnvelope(unpackDeviceEvidence(sourceValue))
        || !canReplaceUnsupportedDeviceEvidence(targetValue, sourceValue)
        || (target === currentScenarioName && !canReplaceUnsupportedDeviceEvidence(project.settings?.[key], sourceValue))) {
      throw new Error('Unsupported or damaged device evidence cannot be cloned automatically.');
    }
  }
  // Values only the target has belong to an earlier scenario of that name,
  // possibly in another project, and must not show up in the copy.
  const copied = new Set(entries.map(([key]) => key));
  const leftoverKeys = target === source ? [] : listRemovableScenarioKeys(target).filter(key => !copied.has(key));
  if (options.allowUnsupportedDeviceEvidenceReplacement !== true && leftoverKeys.some(key => isCompactSynthesisKey(key)
      && isDeviceEvidenceEnvelope(unpackDeviceEvidence(readScenarioValue(key, null, target))))) {
    throw new Error('Unsupported or damaged device evidence cannot be replaced automatically by a scenario copy.');
  }
  const snapshot = captureProjectTransactionSnapshot();
  // A new target is not yet in the scenario list, so the general transaction
  // snapshot may not recognize its keys. Include them explicitly for rollback.
  for (const key of [...copied, ...leftoverKeys]) {
    const storageKey = scenarioStorageKey(target, key);
    if (Object.prototype.hasOwnProperty.call(snapshot.raw, storageKey)) continue;
    const localValue = safeGet(getStorage(), storageKey);
    const sessionValue = safeGet(getSessionStorage(), storageKey);
    snapshot.raw[storageKey] = {
      value: localValue ?? sessionValue ?? memoryStorage.get(storageKey) ?? null,
      localValue,
      sessionValue,
      memoryValue: memoryStorage.get(storageKey) ?? null,
      memory: memoryStorage.has(storageKey),
      local: localValue !== null,
      session: sessionValue !== null,
    };
  }
  const hadPersistentStorage = Boolean(getStorage()) && !storageWriteBlocked;
  try {
    for (const [key, raw] of entries) {
      const written = writeScenarioRaw(target, key, raw);
      if (target !== currentScenarioName && entriesOnlyInProject.has(scenarioStorageKey(target, key))) {
        throw new Error('This scenario is too large for this browser to keep a second copy of.');
      }
      if (hadPersistentStorage && !written) throw new Error('Scenario clone could not be written to storage.');
      if (target === currentScenarioName) {
        setProjectKey(key, raw, options);
        if (hadPersistentStorage && storageWriteBlocked) throw new Error('Scenario clone could not be written to storage.');
      }
    }
    for (const key of leftoverKeys) {
      removeScenarioValue(key, target, { ...options, allowUnsupportedDeviceEvidenceDeletion: options.allowUnsupportedDeviceEvidenceReplacement });
    }
  } catch (error) {
    if (!restoreProjectTransactionSnapshot(snapshot)) {
      throw new Error('Scenario clone failed and its storage snapshot could not be fully restored.', { cause: error });
    }
    throw error;
  }
}

const SAVED_PROJECT_SUFFIXES = ['equipment', 'panels', 'loads', 'cables', 'cableTypicals', 'mccLineups', 'raceways', 'oneLine'];
const SAVED_PROJECT_PRIMARY_SUFFIXES = new Set(SAVED_PROJECT_SUFFIXES.filter(suffix => suffix !== 'equipment'));
// Sections a scenario never stores: a key with one of these belongs to a saved project.
const SAVED_PROJECT_ONLY_SUFFIXES = new Set(['panels', 'loads', 'cables', 'raceways', 'oneLine']);
const DEFAULT_SCENARIO_NAMES = new Set(['base', 'future', 'emergency']);

class SavedProjectMigrationError extends Error {
  constructor(message, cause) {
    super(message);
    this.name = 'SavedProjectMigrationError';
    if (cause) this.cause = cause;
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function cloneSavedProjectValue(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

function cloneSavedProjectRecord(record) {
  return JSON.parse(JSON.stringify(record || {}));
}

function loadSavedProjectsBlob() {
  const raw = readRawStorage(SAVED_PROJECTS_KEY);
  const parsed = parseSavedProjectsBlob(raw);
  savedProjectsCacheRaw = raw ?? null;
  return parsed;
}

function parseSavedProjectsBlob(raw) {
  if (raw === null || raw === undefined) return {};
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    throw new SavedProjectMigrationError('Saved projects could not be read because the stored data is corrupted. Clear the saved projects entry in browser storage and try again.', e);
  }
  if (!isPlainObject(parsed)) {
    throw new SavedProjectMigrationError('Saved projects could not be read because the stored data is in an unexpected format.');
  }
  return parsed;
}

function migrateLegacySavedProjects() {
  const legacyRecords = new Map();
  const suffixes = new Set(SAVED_PROJECT_SUFFIXES);
  const scenarioNames = new Set([...DEFAULT_SCENARIO_NAMES, ...scenarioListCache]);
  for (const key of getAllStorageKeys()) {
    const idx = key.indexOf(':');
    if (idx <= 0) continue;
    const suffix = key.slice(idx + 1);
    if (!suffixes.has(suffix)) continue;
    const name = key.slice(0, idx);
    if (scenarioNames.has(name)) continue;
    let entry = legacyRecords.get(name);
    if (!entry) {
      entry = { data: {}, suffixes: new Set(), keys: [] };
      legacyRecords.set(name, entry);
    }
    entry.keys.push(key);
    entry.suffixes.add(suffix);
    const raw = readRawStorage(key);
    if (raw === null || raw === undefined) continue;
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      throw new SavedProjectMigrationError(`Saved project "${name}" could not be migrated because the "${suffix}" section is corrupted. Clear the saved project from browser storage and save again.`, e);
    }
    entry.data[suffix] = parsed;
  }

  if (!legacyRecords.size) return null;

  const migrated = {};
  const keysToRemove = [];
  for (const [name, entry] of legacyRecords) {
    const hasPrimary = [...entry.suffixes].some(suffix => SAVED_PROJECT_PRIMARY_SUFFIXES.has(suffix));
    if (!hasPrimary) continue;
    if (!Object.keys(entry.data).length) continue;
    migrated[name] = cloneSavedProjectRecord(entry.data);
    keysToRemove.push(...entry.keys);
  }

  if (!Object.keys(migrated).length) return null;
  return { records: migrated, keysToRemove };
}

function persistSavedProjects() {
  if (savedProjectsError) throw savedProjectsError;
  const names = Object.keys(savedProjectsCache);
  if (!names.length) {
    if (!writeRawStorage(SAVED_PROJECTS_KEY, null)) {
      throw new SavedProjectMigrationError('Saved projects could not be written to storage.');
    }
    savedProjectsCacheRaw = null;
    return;
  }
  try {
    const serialized = JSON.stringify(savedProjectsCache);
    if (!writeRawStorage(SAVED_PROJECTS_KEY, serialized)) {
      throw new Error('Persistent storage rejected the saved project write.');
    }
    savedProjectsCacheRaw = serialized;
  } catch (e) {
    const error = e instanceof Error ? e : new Error(String(e));
    const wrapped = error instanceof SavedProjectMigrationError
      ? error
      : new SavedProjectMigrationError('Saved projects could not be written to storage.', error);
    throw wrapped;
  }
}

function ensureSavedProjectsCache() {
  if (savedProjectsLoaded) return;
  savedProjectsLoaded = true;
  savedProjectsError = null;
  migratedSavedProjects.clear();
  try {
    const existing = loadSavedProjectsBlob();
    const migration = migrateLegacySavedProjects();
    if (migration) {
      const existingNames = new Set(Object.keys(existing));
      for (const name of Object.keys(migration.records)) {
        if (!existingNames.has(name)) {
          migratedSavedProjects.add(name);
        }
      }
      savedProjectsCache = { ...migration.records, ...existing };
      const scenarioNames = new Set([...DEFAULT_SCENARIO_NAMES, ...scenarioListCache]);
      Object.keys(savedProjectsCache).forEach(name => {
        const record = savedProjectsCache[name];
        const hasSavedProjectMetadata = isPlainObject(record?.__meta);
        if (scenarioNames.has(name) && !hasSavedProjectMetadata) delete savedProjectsCache[name];
      });
      persistSavedProjects();
      for (const key of migration.keysToRemove) {
        writeRawStorage(key, null);
      }
    } else {
      savedProjectsCache = existing;
      const scenarioNames = new Set([...DEFAULT_SCENARIO_NAMES, ...scenarioListCache]);
      let removedScenarioArtifact = false;
      Object.keys(savedProjectsCache).forEach(name => {
        const record = savedProjectsCache[name];
        const hasSavedProjectMetadata = isPlainObject(record?.__meta);
        if (scenarioNames.has(name) && !hasSavedProjectMetadata) {
          delete savedProjectsCache[name];
          removedScenarioArtifact = true;
        }
      });
      if (removedScenarioArtifact) persistSavedProjects();
    }
  } catch (e) {
    const error = e instanceof Error ? e : new Error(String(e));
    savedProjectsError = error;
    savedProjectsCache = {};
    console.error('Saved project initialization failed', error);
  }
}

/**
 * Every write stores the whole saved-projects record, and other tabs write it
 * too. Before applying one project's change, re-read the stored record so a
 * project another tab saved, renamed or removed since this tab read it is not
 * undone by writing this tab's older copy back.
 */
function reloadSavedProjectsBeforeWrite() {
  const storage = getStorage();
  const stored = storage ? safeGet(storage, SAVED_PROJECTS_KEY) : null;
  const raw = stored ?? readRawStorage(SAVED_PROJECTS_KEY) ?? null;
  if (raw === savedProjectsCacheRaw) return;
  savedProjectsCache = parseSavedProjectsBlob(raw);
  savedProjectsCacheRaw = raw;
  if (raw === null) {
    memoryStorage.delete(SAVED_PROJECTS_KEY);
    missingStorageKeys.add(SAVED_PROJECTS_KEY);
  } else {
    memoryStorage.set(SAVED_PROJECTS_KEY, raw);
    missingStorageKeys.delete(SAVED_PROJECTS_KEY);
  }
}

/** Apply another tab's saved-projects write to this tab's cache. */
function refreshSavedProjectsFromStorageEvent(raw) {
  if (!savedProjectsLoaded || savedProjectsError) return;
  try {
    savedProjectsCache = parseSavedProjectsBlob(raw ?? null);
    savedProjectsCacheRaw = raw ?? null;
  } catch (e) {
    // Keep this tab's copy; the next write re-reads the stored record and
    // reports the damage instead of overwriting it.
    console.warn('Saved projects changed in another tab could not be read', e);
  }
}

export function getSavedProjectsError() {
  ensureSavedProjectsCache();
  return savedProjectsError;
}

export function listSavedProjects() {
  ensureSavedProjectsCache();
  if (savedProjectsError) return [];
  return Object.keys(savedProjectsCache).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
}

export function writeSavedProject(projectId, sections = {}, options = {}) {
  const name = typeof projectId === 'string' ? projectId.trim() : '';
  if (!name) return;
  ensureSavedProjectsCache();
  if (savedProjectsError) throw savedProjectsError;
  const entries = sections && typeof sections === 'object' ? Object.entries(sections) : [];
  if (!entries.length) return;
  reloadSavedProjectsBeforeWrite();
  const previous = isPlainObject(savedProjectsCache[name]) ? savedProjectsCache[name] : {};
  const cacheBefore = cloneSavedProjectValue(savedProjectsCache);
  const rawBefore = readRawStorage(SAVED_PROJECTS_KEY);
  const current = options.replace === true ? {} : { ...previous };
  const previousMeta = isPlainObject(previous.__meta) ? previous.__meta : {};
  for (const [key, value] of entries) {
    if (key === '__meta') continue;
    const cloned = cloneSavedProjectValue(value);
    if (cloned === undefined) {
      delete current[key];
    } else {
      current[key] = cloned;
    }
  }
  const dataKeys = Object.keys(current).filter(key => key !== '__meta');
  if (!dataKeys.length) {
    delete savedProjectsCache[name];
  } else {
    const now = new Date().toISOString();
    current.__meta = {
      createdAt: typeof previousMeta.createdAt === 'string' ? previousMeta.createdAt : now,
      updatedAt: now
    };
    savedProjectsCache[name] = current;
  }
  migratedSavedProjects.delete(name);
  try {
    persistSavedProjects();
  } catch (error) {
    savedProjectsCache = cacheBefore;
    if (rawBefore === null || rawBefore === undefined) {
      memoryStorage.delete(SAVED_PROJECTS_KEY);
      missingStorageKeys.add(SAVED_PROJECTS_KEY);
    } else {
      memoryStorage.set(SAVED_PROJECTS_KEY, rawBefore);
      missingStorageKeys.delete(SAVED_PROJECTS_KEY);
    }
    throw error;
  }
}

/** Rename a saved project with one durable cache write. */
export function renameSavedProject(oldProjectId, newProjectId, sections = null) {
  const oldName = typeof oldProjectId === 'string' ? oldProjectId.trim() : '';
  const newName = typeof newProjectId === 'string' ? newProjectId.trim() : '';
  if (!oldName || !newName || oldName === newName) return false;
  // `sections` come from the working copy, which is not this tab's project.
  if (refuseOutOfDateWrite()) throw new Error(getOutOfDateTabMessage());
  ensureSavedProjectsCache();
  if (!savedProjectsError) reloadSavedProjectsBeforeWrite();
  const original = cloneSavedProjectValue(savedProjectsCache);
  const rawBefore = readRawStorage(SAVED_PROJECTS_KEY);
  const record = sections && typeof sections === 'object' ? sections : savedProjectsCache[oldName];
  if (!record || typeof record !== 'object') return false;
  savedProjectsCache[newName] = cloneSavedProjectValue(record);
  delete savedProjectsCache[oldName];
  try {
    persistSavedProjects();
    return true;
  } catch (error) {
    savedProjectsCache = original;
    if (rawBefore === null || rawBefore === undefined) memoryStorage.delete(SAVED_PROJECTS_KEY);
    else memoryStorage.set(SAVED_PROJECTS_KEY, rawBefore);
    throw error;
  }
}

export function readSavedProject(projectId) {
  const name = typeof projectId === 'string' ? projectId.trim() : '';
  if (!name) return null;
  ensureSavedProjectsCache();
  if (savedProjectsError) throw savedProjectsError;
  const record = savedProjectsCache[name];
  if (!isPlainObject(record)) return null;
  return cloneSavedProjectRecord(record);
}

export function removeSavedProject(projectId) {
  const name = typeof projectId === 'string' ? projectId.trim() : '';
  if (!name) return;
  ensureSavedProjectsCache();
  if (savedProjectsError) throw savedProjectsError;
  reloadSavedProjectsBeforeWrite();
  if (!Object.prototype.hasOwnProperty.call(savedProjectsCache, name)) return;
  const removed = savedProjectsCache[name];
  const rawBefore = savedProjectsCacheRaw;
  // Removing a project makes the record smaller, so it is written even after
  // the browser has refused other saves for lack of room.
  const wasBlocked = storageWriteBlocked;
  storageWriteBlocked = false;
  delete savedProjectsCache[name];
  try {
    persistSavedProjects();
    migratedSavedProjects.delete(name);
  } catch (error) {
    savedProjectsCache[name] = removed;
    if (rawBefore === null) {
      memoryStorage.delete(SAVED_PROJECTS_KEY);
      missingStorageKeys.add(SAVED_PROJECTS_KEY);
    } else {
      memoryStorage.set(SAVED_PROJECTS_KEY, rawBefore);
      missingStorageKeys.delete(SAVED_PROJECTS_KEY);
    }
    throw error;
  } finally {
    // Earlier changes are still only in memory; the notice about them stands.
    storageWriteBlocked = storageWriteBlocked || wasBlocked;
  }
}

/**
 * Empty the working copy and leave it without a name, for when the open
 * project is deleted. Display preferences stay.
 */
export function clearWorkingCopy() {
  if (refuseOutOfDateWrite()) return;
  const scenarios = [...getKnownScenarioNames(), ...listLeftoverScenarioNames()];
  const { session, collapsedGroups, units, theme, onboarding } = project.settings || {};
  const kept = Object.fromEntries(Object.entries({ session: sessionWithoutRows(session), collapsedGroups, units, theme, onboarding })
    .filter(([, value]) => value !== undefined));
  // Everything written here is smaller than what it replaces, so try even
  // after the browser has refused other saves.
  storageWriteBlocked = false;
  projectSchemaLoadError = null;
  const empty = defaultProject();
  // The unnamed project is stored first: other tabs are out of date from then
  // on and cannot save what is removed below.
  setProjectState({ ...empty, settings: { ...empty.settings, ...kept } }, { captureUndo: false, allowUnsupportedDeviceEvidenceReplacement: true });
  for (const scenario of scenarios) {
    for (const key of listRemovableScenarioKeys(scenario)) {
      writeScenarioRaw(scenario, key, null);
    }
  }
  clearConduitCache();
  currentScenarioName = 'base';
  scenarioListCache = ['base'];
  persistScenarioState();
  clearProjectHistory();
  if (storageWriteBlocked) throw new Error('The browser refused to clear the open project from its storage.');
}

/**
 * @typedef {{id: string, keptAt: string, snapshot: Record<string, any>}} KeptScratch
 * Read from storage itself: another tab may have changed the list a moment ago.
 * @returns {KeptScratch[]|null} null when the stored list cannot be read, so it must not be written over.
 */
export function readKeptScratch() {
  const raw = safeGet(getStorage(), KEPT_SCRATCH_KEY);
  if (raw === null) return [];
  const list = safeParse(raw, null);
  return Array.isArray(list?.entries) ? list.entries : null;
}

/**
 * Store the list, or say that the browser refused. Unlike other writes a refusal
 * does not stop later saves: the caller keeps the work where it is.
 * @param {KeptScratch[]} entries
 * @returns {boolean}
 */
export function writeKeptScratch(entries) {
  const storage = getStorage();
  if (!storage || readKeptScratch() === null) return false;
  try {
    if (!entries.length) storage.removeItem(KEPT_SCRATCH_KEY);
    else if (storageWriteBlocked) return false;
    else storage.setItem(KEPT_SCRATCH_KEY, JSON.stringify({ entries }));
  } catch (error) {
    console.warn('Work typed with no project open could not be kept aside', error);
    return false;
  }
  memoryStorage.delete(KEPT_SCRATCH_KEY);
  missingStorageKeys.delete(KEPT_SCRATCH_KEY);
  updateStorageScanLengths();
  return true;
}

export function wasSavedProjectMigrated(projectId) {
  const name = typeof projectId === 'string' ? projectId.trim() : '';
  if (!name) return false;
  ensureSavedProjectsCache();
  if (savedProjectsError) return false;
  return migratedSavedProjects.has(name);
}


export function getThemePreference() {
  const settings = project.settings;
  const raw = settings && typeof settings === 'object' ? settings.theme : undefined;
  return normalizeThemePreference(raw) || 'system';
}

export function setThemePreference(theme) {
  const normalized = normalizeThemePreference(theme) || 'system';
  try {
    setProjectKey('theme', JSON.stringify(normalized));
  } catch (e) {
    console.warn('theme preference save failed', e);
  }
  return getThemePreference();
}

export function getSessionPreferences() {
  const session = project.settings?.session;
  if (session && typeof session === 'object') {
    return JSON.parse(JSON.stringify(session));
  }
  return {};
}

export function setSessionPreferences(next = {}) {
  const value = next && typeof next === 'object' ? next : {};
  try {
    setProjectKey('ctrSession', JSON.stringify(value));
  } catch (e) {
    console.warn('session save failed', e);
  }
  return getSessionPreferences();
}

export function updateSessionPreferences(patch) {
  const current = getSessionPreferences();
  const next = typeof patch === 'function'
    ? patch(current)
    : { ...current, ...(patch && typeof patch === 'object' ? patch : {}) };
  return setSessionPreferences(next && typeof next === 'object' ? next : {});
}

export function getConduitCache() {
  if (conduitCacheState) {
    return JSON.parse(JSON.stringify(conduitCacheState));
  }
  const raw = readRawStorage(CONDUIT_CACHE_KEY);
  const parsed = safeParse(raw, null);
  if (parsed && typeof parsed === 'object') {
    conduitCacheState = {
      ductbanks: Array.isArray(parsed.ductbanks) ? parsed.ductbanks : [],
      conduits: Array.isArray(parsed.conduits) ? parsed.conduits : []
    };
    return JSON.parse(JSON.stringify(conduitCacheState));
  }
  conduitCacheState = null;
  return null;
}

export function setConduitCache(data) {
  if (refuseOutOfDateWrite()) return getConduitCache();
  if (!data || typeof data !== 'object') {
    conduitCacheState = null;
    writeRawStorage(CONDUIT_CACHE_KEY, null);
    return null;
  }
  const normalized = {
    ductbanks: Array.isArray(data.ductbanks) ? data.ductbanks : [],
    conduits: Array.isArray(data.conduits) ? data.conduits : []
  };
  conduitCacheState = {
    ductbanks: JSON.parse(JSON.stringify(normalized.ductbanks)),
    conduits: JSON.parse(JSON.stringify(normalized.conduits))
  };
  writeRawStorage(CONDUIT_CACHE_KEY, JSON.stringify(conduitCacheState));
  try { setProjectKey('ductbankSchedule', JSON.stringify(normalized.ductbanks)); } catch {}
  try { setProjectKey('conduitSchedule', JSON.stringify(normalized.conduits)); } catch {}
  return JSON.parse(JSON.stringify(conduitCacheState));
}

export function clearConduitCache() {
  if (refuseOutOfDateWrite()) return;
  conduitCacheState = null;
  writeRawStorage(CONDUIT_CACHE_KEY, null);
}

export function getAuthContextState() {
  const provider = readRawStorage(AUTH_PROVIDER_KEY) || '';
  const csrfToken = readRawStorage(AUTH_CSRF_KEY);
  const expiresRaw = readRawStorage(AUTH_EXPIRES_KEY);
  const expiresAt = Number.parseInt(expiresRaw, 10);
  if (provider === 'supabase') {
    const accessToken = readRawStorage(AUTH_SUPABASE_ACCESS_KEY);
    const refreshToken = readRawStorage(AUTH_SUPABASE_REFRESH_KEY);
    if (!accessToken || !refreshToken || !expiresRaw) return null;
    if (!Number.isFinite(expiresAt)) {
      clearAuthContextState();
      return null;
    }
    if (Date.now() >= expiresAt) {
      clearAuthContextState();
      return null;
    }
    const user = readRawStorage(AUTH_USER_KEY);
    const userId = readRawStorage(AUTH_USER_ID_KEY);
    const email = readRawStorage(AUTH_EMAIL_KEY);
    const pendingEmail = readRawStorage(AUTH_PENDING_EMAIL_KEY);
    const role = readRawStorage(AUTH_ROLE_KEY);
    return { provider: 'supabase', accessToken, refreshToken, expiresAt, user: user || null, email: email || null, pendingEmail: pendingEmail || null, userId: userId || null, role: role || null };
  }
  // The bearer token is no longer stored client-side — it lives in the
  // HttpOnly ctr_auth cookie. Auth context is defined by having a fresh CSRF
  // secret and a non-expired session.
  if (!csrfToken || !expiresRaw) return null;
  if (!Number.isFinite(expiresAt)) {
    clearAuthContextState();
    return null;
  }
  if (Date.now() >= expiresAt) {
    clearAuthContextState();
    return null;
  }
  const user = readRawStorage(AUTH_USER_KEY);
  const email = readRawStorage(AUTH_EMAIL_KEY);
  const pendingEmail = readRawStorage(AUTH_PENDING_EMAIL_KEY);
  const role = readRawStorage(AUTH_ROLE_KEY);
  return { provider: 'server', csrfToken, expiresAt, user: user || null, email: email || null, pendingEmail: pendingEmail || null, role: role || null };
}

const SESSION_WARNING_MS = 5 * 60 * 1000; // warn 5 minutes before expiry
let _expiryWarningTimer = null;
let _expiryTimer = null;

function clearSessionTimers() {
  if (_expiryWarningTimer !== null) {
    clearTimeout(_expiryWarningTimer);
    _expiryWarningTimer = null;
  }
  if (_expiryTimer !== null) {
    clearTimeout(_expiryTimer);
    _expiryTimer = null;
  }
}

/** The expiry now stored, which another tab may have moved by refreshing the session. */
function readStoredSessionExpiry() {
  const storage = getStorage();
  const raw = storage ? safeGet(storage, AUTH_EXPIRES_KEY) : readRawStorage(AUTH_EXPIRES_KEY);
  const expiresAt = Number.parseInt(raw, 10);
  return Number.isFinite(expiresAt) ? expiresAt : null;
}

function scheduleSessionTimers(expiresAt) {
  clearSessionTimers();
  if (typeof dispatchEvent === 'undefined') return;
  const msUntilExpiry = expiresAt - Date.now();
  // setTimeout runs at once for a delay beyond about 24.8 days.
  if (msUntilExpiry <= 0 || msUntilExpiry > 0x7fffffff) return;

  const msUntilWarning = msUntilExpiry - SESSION_WARNING_MS;
  if (msUntilWarning > 0) {
    _expiryWarningTimer = setTimeout(() => {
      if (followMovedExpiry(expiresAt)) return;
      dispatchEvent(new CustomEvent('session-expiring', { detail: { expiresAt } }));
    }, msUntilWarning);
  } else {
    // Already within the warning window — fire immediately
    dispatchEvent(new CustomEvent('session-expiring', { detail: { expiresAt } }));
  }

  _expiryTimer = setTimeout(() => {
    if (followMovedExpiry(expiresAt)) return;
    clearAuthContextState();
    dispatchEvent(new CustomEvent('session-expired'));
  }, msUntilExpiry);
}

/** When another tab has renewed or ended the session, act on that instead. */
function followMovedExpiry(scheduledFor) {
  const stored = readStoredSessionExpiry();
  if (stored !== null && stored <= scheduledFor) return false;
  clearSessionTimers();
  if (stored !== null) scheduleSessionTimers(stored);
  return true;
}

/**
 * Warn before the signed-in session ends, on every page. The timers were set
 * only by the sign-in itself, whose page is left at once, so no page warned.
 * Call once the page listens for `session-expiring` and `session-expired`.
 */
export function watchSessionExpiry() {
  const auth = getAuthContextState();
  if (auth) scheduleSessionTimers(auth.expiresAt);
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  window.addEventListener('storage', event => {
    if (event.key !== AUTH_EXPIRES_KEY) return;
    const expiresAt = Number.parseInt(event.newValue, 10);
    clearSessionTimers();
    if (!Number.isFinite(expiresAt)) return;
    dispatchEvent(new CustomEvent('session-renewed', { detail: { expiresAt } }));
    scheduleSessionTimers(expiresAt);
  });
}

export function setAuthContextState({ provider = 'server', csrfToken, accessToken, refreshToken, expiresAt, user, email, pendingEmail, userId, role } = {}) {
  const expiresValue = Number(expiresAt);
  if (!Number.isFinite(expiresValue)) return;
  if (provider === 'supabase') {
    if (!accessToken || !refreshToken) return;
    writeRawStorage(AUTH_PROVIDER_KEY, 'supabase');
    writeRawStorage(AUTH_TOKEN_KEY, null);
    writeRawStorage(AUTH_CSRF_KEY, null);
    writeRawStorage(AUTH_SUPABASE_ACCESS_KEY, accessToken);
    writeRawStorage(AUTH_SUPABASE_REFRESH_KEY, refreshToken);
    writeRawStorage(AUTH_EXPIRES_KEY, String(expiresValue));
    if (user === undefined || user === null) {
      writeRawStorage(AUTH_USER_KEY, null);
    } else {
      writeRawStorage(AUTH_USER_KEY, String(user));
    }
    if (email === undefined || email === null) {
      writeRawStorage(AUTH_EMAIL_KEY, null);
    } else {
      writeRawStorage(AUTH_EMAIL_KEY, String(email));
    }
    if (pendingEmail === undefined || pendingEmail === null) {
      writeRawStorage(AUTH_PENDING_EMAIL_KEY, null);
    } else {
      writeRawStorage(AUTH_PENDING_EMAIL_KEY, String(pendingEmail));
    }
    if (userId === undefined || userId === null) {
      writeRawStorage(AUTH_USER_ID_KEY, null);
    } else {
      writeRawStorage(AUTH_USER_ID_KEY, String(userId));
    }
    if (role === undefined || role === null) {
      writeRawStorage(AUTH_ROLE_KEY, null);
    } else {
      writeRawStorage(AUTH_ROLE_KEY, String(role));
    }
    scheduleSessionTimers(expiresValue);
    return;
  }
  if (!csrfToken) return;
  // AUTH_TOKEN_KEY is intentionally cleared: the session token now lives in
  // an HttpOnly cookie and must not be readable from JS-accessible storage.
  writeRawStorage(AUTH_PROVIDER_KEY, 'server');
  writeRawStorage(AUTH_TOKEN_KEY, null);
  writeRawStorage(AUTH_CSRF_KEY, csrfToken);
  writeRawStorage(AUTH_SUPABASE_ACCESS_KEY, null);
  writeRawStorage(AUTH_SUPABASE_REFRESH_KEY, null);
  writeRawStorage(AUTH_USER_ID_KEY, null);
  writeRawStorage(AUTH_PENDING_EMAIL_KEY, null);
  writeRawStorage(AUTH_EXPIRES_KEY, String(expiresValue));
  if (user === undefined || user === null) {
    writeRawStorage(AUTH_USER_KEY, null);
  } else {
    writeRawStorage(AUTH_USER_KEY, String(user));
  }
  if (email === undefined || email === null) {
    writeRawStorage(AUTH_EMAIL_KEY, null);
  } else {
    writeRawStorage(AUTH_EMAIL_KEY, String(email));
  }
  if (pendingEmail === undefined || pendingEmail === null) {
    writeRawStorage(AUTH_PENDING_EMAIL_KEY, null);
  } else {
    writeRawStorage(AUTH_PENDING_EMAIL_KEY, String(pendingEmail));
  }
  if (role === undefined || role === null) {
    writeRawStorage(AUTH_ROLE_KEY, null);
  } else {
    writeRawStorage(AUTH_ROLE_KEY, String(role));
  }
  scheduleSessionTimers(expiresValue);
}

export function clearAuthContextState() {
  clearSessionTimers();
  writeRawStorage(AUTH_TOKEN_KEY, null);
  writeRawStorage(AUTH_CSRF_KEY, null);
  writeRawStorage(AUTH_EXPIRES_KEY, null);
  writeRawStorage(AUTH_USER_KEY, null);
  writeRawStorage(AUTH_EMAIL_KEY, null);
  writeRawStorage(AUTH_PENDING_EMAIL_KEY, null);
  writeRawStorage(AUTH_ROLE_KEY, null);
  writeRawStorage(AUTH_PROVIDER_KEY, null);
  writeRawStorage(AUTH_USER_ID_KEY, null);
  writeRawStorage(AUTH_SUPABASE_ACCESS_KEY, null);
  writeRawStorage(AUTH_SUPABASE_REFRESH_KEY, null);
}

export function getAuthRole() {
  return readRawStorage(AUTH_ROLE_KEY) || null;
}

/**
 * Read an app setting that holds a JSON object. Accepts the parsed object
 * (still in this page's memory) or its JSON text (read back from storage).
 * @param {unknown} value
 * @returns {Record<string, any> | null}
 */
export function parseAppSettingObject(value) {
  let parsed = value;
  if (typeof value === 'string') {
    try { parsed = JSON.parse(value); } catch { return null; }
  }
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? /** @type {Record<string, any>} */ (parsed) : null;
}

export function readAppSetting(key) {
  return readRawStorage(key);
}

export function writeAppSetting(key, value) {
  writeRawStorage(key, value);
}

// Earlier versions kept the GitHub token typed for One-Line sharing in plain
// text. Nothing reads it any more, so it is removed wherever the app is opened.
function forgetStoredGitHubToken() {
  [getStorage(), getSessionStorage()].forEach(storage => {
    try { storage?.removeItem('gistToken'); } catch { /* storage is out of reach, and so is the token */ }
  });
}

const PROJECT_SAVE_STATUS_PREFIX = 'ctrProjectSaveStatus:';

export function readProjectSaveStatus(projectId) {
  const name = typeof projectId === 'string' ? projectId.trim() : '';
  if (!name) return {};
  // Stored as JSON: localStorage keeps strings only, so an object written
  // directly reads back as "[object Object]" on the next page.
  const value = parseAppSettingObject(readAppSetting(`${PROJECT_SAVE_STATUS_PREFIX}${encodeURIComponent(name)}`));
  return value || {};
}

export function writeProjectSaveStatus(projectId, status = {}) {
  const name = typeof projectId === 'string' ? projectId.trim() : '';
  if (!name) return;
  const previous = readProjectSaveStatus(name);
  writeAppSetting(`${PROJECT_SAVE_STATUS_PREFIX}${encodeURIComponent(name)}`, JSON.stringify({
    ...previous,
    ...status,
    localSavedAt: status.localSavedAt ?? previous.localSavedAt ?? null,
    cloudSavedAt: status.cloudSavedAt ?? previous.cloudSavedAt ?? null,
  }));
}

export function getProjectSaveStatusPresentation(projectId, fallbackLocalAt = '') {
  const status = readProjectSaveStatus(projectId);
  let recordLocalAt = '';
  if (!fallbackLocalAt && typeof projectId === 'string' && projectId.trim()) {
    try {
      const record = readSavedProject(projectId);
      recordLocalAt = record?.__meta?.updatedAt || '';
    } catch { /* saved-project diagnostics are reported by their own callers */ }
  }
  const localAt = status.localSavedAt || fallbackLocalAt || recordLocalAt || '';
  const cloudAt = status.cloudSavedAt || '';
  const localTime = Date.parse(localAt);
  const cloudTime = Date.parse(cloudAt);
  const hasNewerLocal = Boolean(status.localSavedAt) && Boolean(localAt) && (!cloudAt || !Number.isFinite(cloudTime)
    || (Number.isFinite(localTime) && localTime > cloudTime));
  const format = value => {
    if (!value) return '';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleString();
  };
  const localLabel = format(localAt);
  const cloudLabel = format(cloudAt);
  return {
    label: hasNewerLocal
      ? `Local changes · ${localLabel}`
      : cloudLabel ? `Cloud synced · ${cloudLabel}` : localLabel ? `Saved locally · ${localLabel}` : 'Not saved yet',
    state: hasNewerLocal ? 'local' : cloudLabel ? 'saved' : localLabel ? 'local' : 'dirty',
    detail: `Last local save: ${localLabel || 'not recorded'}; last cloud save: ${cloudLabel || 'not recorded'}.`,
    localSavedAt: localAt || null,
    cloudSavedAt: cloudAt || null,
    hasNewerLocal,
  };
}

// Enumerate the full keys (optionally limited to those starting with `prefix`)
// that are visible to readAppSetting — across session, local, and in-memory
// storage. Session keys are listed first so callers that prefer the live tab's
// values encounter them ahead of persisted localStorage entries. Duplicate keys
// present in more than one storage are returned once.
export function listAppSettingKeys(prefix = '') {
  const wanted = typeof prefix === 'string' ? prefix : String(prefix ?? '');
  const keys = new Set();
  const collect = storage => {
    if (!storage) return;
    try {
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i);
        if (key && key.startsWith(wanted)) keys.add(key);
      }
    } catch (e) {
      console.warn('app setting enumerate failed', e);
    }
  };
  collect(getSessionStorage());
  collect(getStorage());
  for (const key of memoryStorage.keys()) {
    if (key.startsWith(wanted)) keys.add(key);
  }
  return [...keys];
}

function getStorage() {
  if (browserStorage) return browserStorage;
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

// IndexedDB failures arrive after the write that queued them. A failed write or read blocks further
// saves here, as a full localStorage does; the earlier saved copy is kept either way.
browserStorage?.onFailure((kind, keys) => {
  console.warn(`IndexedDB project storage ${kind} failed`, keys);
  if (kind === 'stale') {
    showStorageBanner('The last change made before this page opened had not finished saving, so the copy saved before it was loaded. Check the project and save it again.');
    return;
  }
  if (kind === 'missing') {
    showStorageBanner('Part of this project could not be found in browser storage, so it was not loaded. Import a saved copy of the project to restore it.');
    return;
  }
  storageWriteBlocked = true;
  quotaWarningShown = true;
  showStorageBanner(kind === 'read'
    ? 'Part of this project could not be read back from browser storage, so nothing is saved over it on this page. Reload to try again; changes are kept in memory only.'
    : 'Browser storage refused a save. The copy saved before it is kept; changes since are in memory only and will be lost on page reload. Export the project to keep them.');
});

/** Show a notice about what is kept in browser storage at the foot of the page. */
export function showStorageBanner(message) {
  if (typeof window === 'undefined') return;
  // Show a visible banner if no listener handles it within this tick.
  setTimeout(() => {
    if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return;
    if (document.querySelector('.ctr-quota-banner')) return;
    const banner = document.createElement('div');
    banner.className = 'ctr-quota-banner';
    banner.setAttribute('role', 'alert');
    banner.style.cssText = 'position:fixed;bottom:0;left:0;right:0;background:#c0392b;color:#fff;padding:10px 16px;z-index:9999;font-size:14px;display:flex;justify-content:space-between;align-items:center;';
    const text = document.createElement('span');
    text.textContent = `⚠ ${message}`;
    const close = document.createElement('button');
    close.textContent = '×';
    close.style.cssText = 'background:none;border:none;color:#fff;font-size:18px;cursor:pointer;margin-left:12px;';
    close.onclick = () => banner.remove();
    banner.append(text, close);
    document.body?.appendChild(banner);
  }, 0);
}

// Unlike the storage banner this one has no close button: nothing typed in the
// tab is kept until it is reloaded.
function showOutOfDateTabBanner() {
  if (typeof document === 'undefined' || typeof document.querySelector !== 'function' || typeof document.createElement !== 'function') return;
  const message = getOutOfDateTabMessage();
  const shown = document.querySelector(`.${STALE_TAB_BANNER_CLASS}`);
  if (shown) {
    const text = shown.firstChild;
    if (text && text.textContent !== message) text.textContent = message;
    return;
  }
  if (!document.body) return;
  const banner = document.createElement('div');
  banner.className = STALE_TAB_BANNER_CLASS;
  banner.setAttribute('role', 'alert');
  banner.style.cssText = 'position:fixed;bottom:0;left:0;right:0;background:#8a3b00;color:#fff;padding:12px 16px;z-index:10000;font-size:15px;display:flex;gap:16px;justify-content:space-between;align-items:center;';
  const text = document.createElement('span');
  text.textContent = message;
  const reload = document.createElement('button');
  reload.type = 'button';
  reload.textContent = 'Reload this tab';
  reload.style.cssText = 'flex:none;background:#fff;color:#8a3b00;border:none;border-radius:4px;padding:8px 14px;font-weight:600;cursor:pointer;';
  reload.addEventListener('click', () => window.location.reload());
  banner.append(text, reload);
  document.body.appendChild(banner);
}

function getSessionStorage() {
  try {
    return typeof sessionStorage !== 'undefined' ? sessionStorage : null;
  } catch {
    return null;
  }
}

function isQuotaExceeded(error) {
  if (!error || typeof error !== 'object') return false;
  const name = error.name;
  if (name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED') return true;
  if (error.code === 22 || error.code === 1014) return true;
  if (typeof DOMException !== 'undefined' && error instanceof DOMException) {
    if (error.name === 'QuotaExceededError' || error.name === 'NS_ERROR_DOM_QUOTA_REACHED') return true;
  }
  const message = typeof error.message === 'string' ? error.message : '';
  return message.toLowerCase().includes('quota') || message.toLowerCase().includes('exceeded');
}

// The rows that saved runs were worked out from. They only name what changed since a run, so a full browser without
// IndexedDB gives them up before it stops storing the project itself.
const INPUT_RECORDS_KEY = 'studyInputRecords';

/**
 * Make room in a full localStorage by dropping those rows, in every scenario of the open project.
 * @returns {boolean} whether anything was freed, so that the refused write is worth another try
 */
function dropStudyInputRecords(storage, error) {
  if (browserStorage || !isQuotaExceeded(error)) return false;
  let freed = false;
  for (const scenario of new Set([...scenarioListCache, currentScenarioName])) {
    const key = scenarioStorageKey(scenario, INPUT_RECORDS_KEY);
    if (memoryStorage.delete(key)) freed = true;
    if (safeGet(storage, key) !== null) {
      try { storage.removeItem(key); freed = true; } catch { /* nothing to gain here */ }
    }
    missingStorageKeys.add(key);
  }
  if (project.settings?.[INPUT_RECORDS_KEY]) {
    const { [INPUT_RECORDS_KEY]: _rows, ...settings } = project.settings;
    project.settings = settings;
    freed = true;
  }
  if (freed) console.warn('The list of inputs of the saved runs was dropped to make room for the project.');
  return freed;
}

function handleStorageWriteError(prefix, keyOrError, maybeError) {
  const error = maybeError ?? keyOrError;
  const args = maybeError === undefined ? [prefix, error] : [prefix, keyOrError, error];
  console.warn(...args);
  if (isQuotaExceeded(error)) {
    const key = typeof keyOrError === 'string' ? keyOrError : '';
    if (key.includes('oneLineRevisions')) {
      try {
        const storage = getStorage();
        if (storage) storage.removeItem(key);
      } catch { /* already in quota-recovery branch; removeItem failure means storage is fully unavailable */ }
      memoryStorage.delete(key);
      missingStorageKeys.add(key);
      storageWriteBlocked = false;
      quotaWarningShown = false;
      console.warn('One-line revision history cleared to free storage.');
      return;
    }
    storageWriteBlocked = true;
    if (!quotaWarningShown) {
      quotaWarningShown = true;
      console.warn('Local storage quota exceeded. Further saves will be kept in memory only for this session.');
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('ctr:storageQuotaExceeded'));
        showStorageBanner('Local storage is full. Changes are saved in memory only and will be lost on page reload. Clear browser data or export your project to free space.');
      }
    }
  }
}

const isDroppedRecord = key => !browserStorage && String(key).endsWith(`:${INPUT_RECORDS_KEY}`);

/** Store a value, and when the browser is full try once more after dropping what can be spared. */
function setItemMakingRoom(storage, key, value) {
  try {
    storage.setItem(key, value);
  } catch (error) {
    if (!dropStudyInputRecords(storage, error) || isDroppedRecord(key)) throw error;
    storage.setItem(key, value);
  }
}

function trySetStorage(storage, key, value, label = 'project save failed') {
  if (!storage || storageWriteBlocked) return false;
  try {
    setItemMakingRoom(storage, key, value);
    return true;
  } catch (e) {
    handleStorageWriteError(label, key, e);
    return false;
  }
}

function cloneProject(obj = project) {
  return JSON.parse(JSON.stringify(obj));
}

function safeGet(storage, key) {
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function safeParse(value, fallback) {
  if (value === null || value === undefined) return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function setTrackedSettings(keys) {
  trackedSettingsKeys = new Set(keys.filter(isProjectSettingKey));
  trackedSettingsKeys.delete('session');
  trackedSettingsKeys.delete('collapsedGroups');
}

function isProjectTransactionStorageKey(key) {
  return key === PROJECT_KEY
    || key === SCENARIOS_KEY
    || key === CURRENT_SCENARIO_KEY
    || key === PROJECT_SCENARIO_KEY
    || key === SAVED_PROJECTS_KEY
    || key === KEPT_SCRATCH_KEY
    || key === CONDUIT_CACHE_KEY
    || key === 'activeSampleWorkflow'
    || new Set([
      'cableSchedule', 'traySchedule', 'conduitSchedule', 'ductbankSchedule',
      'cableTypicals', 'panelSchedule', 'equipment', 'loadList', 'mccLineups',
      'oneLineDiagram', 'studyResults', 'units', 'theme'
    ]).has(key)
    || trackedSettingsKeys.has(key)
    || scenarioListCache.some(scenario => key.startsWith(`${scenario}:`));
}

// A page runs several bundles, each with its own copy of this module and of the project. The Units setting is asked
// for by every number on the page, whichever copy answers, so a copy that changes it tells the others at once.
/** @type {Set<(units: string | undefined) => void>} */
const unitTakers = globalThis[Symbol.for('cabletrayroute.projectUnits')] || new Set();
globalThis[Symbol.for('cabletrayroute.projectUnits')] = unitTakers;
let knownUnits = project.settings?.units;
/** @param {string | undefined} units */
const takeUnits = units => {
  knownUnits = units;
  if (project.settings?.units !== units) project = { ...project, settings: { ...project.settings, units } };
};
unitTakers.add(takeUnits);

function shareUnits() {
  const units = project.settings?.units;
  if (units === knownUnits) return;
  unitTakers.forEach(take => take(units));
}

function notifyChange() {
  shareUnits();
  const snapshot = unpackProjectDeviceEvidence(cloneProject());
  listeners.forEach(fn => {
    try {
      fn(snapshot);
    } catch (e) {
      console.error(e);
    }
  });
}

function syncDerivedStorage(storage, changeSet = null) {
  if (!storage || storageWriteBlocked) return;

  let writes = 0;
  let skips = 0;
  const setDerived = (key, nextValue) => {
    const previous = derivedStorageCache.get(key);
    if (previous === nextValue) {
      skips++;
      return true;
    }
    if (!trySetStorage(storage, key, nextValue)) return false;
    derivedStorageCache.set(key, nextValue);
    writes++;
    return true;
  };
  const removeDerived = key => {
    if (derivedStorageCache.get(key) === null) {
      skips++;
      return;
    }
    if (!storageWriteBlocked) {
      try { storage.removeItem(key); } catch {}
    }
    derivedStorageCache.set(key, null);
    writes++;
  };

  // The collections (cableSchedule and the other DERIVED_SYNC_KEYS) are no longer copied to bare keys;
  // PROJECT_KEY and the scenario copies hold them. See BARE_MIRROR_KEYS.

  if (hasChange(changeSet, 'settings:session')) {
    const session = project.settings?.session;
    if (session === undefined) {
      removeDerived('ctrSession');
    } else {
      if (!setDerived('ctrSession', JSON.stringify(session))) return { writes, skips };
    }
  }

  if (hasChange(changeSet, 'settings:collapsedGroups')) {
    const collapsed = project.settings?.collapsedGroups;
    if (collapsed === undefined) {
      removeDerived('collapsedGroups');
    } else {
      if (!setDerived('collapsedGroups', JSON.stringify(collapsed))) return { writes, skips };
    }
  }

  if (hasChange(changeSet, 'settings:other')) {
    const settings = project.settings && typeof project.settings === 'object' ? project.settings : {};
    const filteredKeys = Object.keys(settings).filter(k => (
      isProjectSettingKey(k)
      && k !== 'session'
      && k !== 'collapsedGroups'
      && !sessionOnlyProjectKeys.has(k)
    ));

    for (const key of trackedSettingsKeys) {
      if (isProjectSettingKey(key) && !filteredKeys.includes(key)) {
        removeDerived(key);
      }
    }
    for (const key of filteredKeys) {
      if (!BARE_MIRROR_KEYS.has(key)) continue;
      if (!setDerived(key, JSON.stringify(settings[key]))) return { writes, skips };
    }
    trackedSettingsKeys = new Set(filteredKeys);
  }

  return { writes, skips };
}

function persistProject({ notify = true, changeSet = null, mutationType = 'persist' } = {}) {
  if (refuseOutOfDateWrite()) return;
  // Another bundle on this page may have named the project; keep its name.
  if (workingCopy.tabProject !== null && (project.name || '') !== workingCopy.tabProject) {
    project.name = workingCopy.tabProject;
  }
  const startedAt = getNowMs();
  const storage = getStorage();
  let syncStats = { writes: 0, skips: 0 };
  takeEntriesOnlyInProject();
  if (storage && !storageWriteBlocked) {
    // Commit the authoritative project record first. If that write is
    // rejected (for example by quota), derived legacy keys must remain
    // untouched so the transaction can still preserve the previous copy.
    if (!projectSchemaLoadError) {
      try {
        const persistedProject = sessionOnlyProjectKeys.size ? cloneProject() : project;
        sessionOnlyProjectKeys.forEach(key => {
          if (persistedProject.settings) delete persistedProject.settings[key];
        });
        let serializedProject = JSON.stringify(persistedProject);
        // Other tabs read the project as soon as it is stored, so say first
        // which scenario it holds.
        const scenarioBefore = readProjectScenario();
        if (scenarioBefore !== currentScenarioName && !writeRawStorage(PROJECT_SCENARIO_KEY, currentScenarioName)) {
          throw new Error('The browser refused to store which scenario is open.');
        }
        try {
          try {
            storage.setItem(PROJECT_KEY, serializedProject);
          } catch (error) {
            if (!dropStudyInputRecords(storage, error)) throw error;
            if (persistedProject.settings) delete persistedProject.settings[INPUT_RECORDS_KEY];
            serializedProject = JSON.stringify(persistedProject);
            storage.setItem(PROJECT_KEY, serializedProject);
          }
        } catch (e) {
          if (scenarioBefore !== currentScenarioName) writeRawStorage(PROJECT_SCENARIO_KEY, scenarioBefore || null);
          throw e;
        }
        // Keep the shared raw cache coherent with the authoritative write.
        // Other bundles/pages may read through readRawStorage(), which prefers
        // this cache over the backend.
        memoryStorage.set(PROJECT_KEY, serializedProject);
        missingStorageKeys.delete(PROJECT_KEY);
      } catch (e) { handleStorageWriteError('project save failed', e); }
    }
    if (!storageWriteBlocked) {
      syncStats = syncDerivedStorage(storage, changeSet) || syncStats;
    }
  }
  if (notify) notifyChange();
  logMutationMetric(mutationType, startedAt, {
    derivedWrites: syncStats.writes,
    derivedSkips: syncStats.skips,
    changedScopes: changeSet ? [...changeSet] : ['*']
  });
}

function loadLegacyProject() {
  // Storage from before PROJECT_KEY keeps collections under bare keys. Newer storage keeps them only in
  // PROJECT_KEY and the scenario copies, so an unreadable PROJECT_KEY recovers them from the scenario copy.
  const scenario = readTabScenario() || readSharedScenario() || 'base';
  const collection = key => safeParse(readRawStorage(key) ?? readScenarioRaw(scenario, key), []);
  return {
    cables: collection('cableSchedule'),
    trays: collection('traySchedule'),
    conduits: collection('conduitSchedule'),
    ductbanks: collection('ductbankSchedule'),
    cableTypicals: collection('cableTypicals'),
    settings: {
      session: safeParse(readRawStorage('ctrSession'), {}),
      collapsedGroups: safeParse(readRawStorage('collapsedGroups'), {}),
      conduitFillData: safeParse(readRawStorage('conduitFillData'), null),
      trayFillData: safeParse(readRawStorage('trayFillData'), null),
      ductbankSession: safeParse(readRawStorage('ductbankSession'), {})
    }
  };
}

// Session-only values are used for per-tab coordination metadata. They survive
// reloads in the same browser tab without allowing another tab to adopt a
// newer shared local snapshot accidentally.
export function readProjectSessionValue(key, fallback = null) {
  if (!key) return fallback;
  return safeParse(readSessionStorage(key), fallback);
}

export function writeProjectSessionValue(key, value) {
  if (!key) return;
  try {
    writeSessionStorage(key, JSON.stringify(value));
  } catch (error) {
    console.warn('session value save failed', error);
  }
}

export function removeProjectSessionValue(key) {
  if (!key) return;
  const session = getSessionStorage();
  try { session?.removeItem(key); } catch {}
}

// Earlier versions also copied every collection and project setting to a bare key. Once PROJECT_KEY has
// loaded cleanly those copies are redundant, so remove them to return the space. Only keys the loaded
// project holds are touched; app settings that merely share the bare namespace are left alone.
function removeStaleBareCopies(storage) {
  if (!storage || storageWriteBlocked) return;
  const keys = [...Object.values(DERIVED_SYNC_KEYS), ...Object.keys(project.settings || {})];
  for (const key of keys) {
    if (BARE_MIRROR_KEYS.has(key) || key === 'session' || !isProjectStorageKey(key)) continue;
    if (safeGet(storage, key) === null) continue;
    try { storage.removeItem(key); } catch { continue; }
    memoryStorage.delete(key);
    missingStorageKeys.add(key);
  }
  updateStorageScanLengths();
}

function loadExistingProject() {
  const storage = getStorage();
  if (!storage) {
    project = defaultProject();
    setTrackedSettings(Object.keys(project.settings || {}));
    return;
  }
  const raw = readRawStorage(PROJECT_KEY);
  if (raw) {
    try {
      project = migrateProject(JSON.parse(raw));
      projectSchemaLoadError = null;
      setTrackedSettings(Object.keys(project.settings || {}));
      removeStaleBareCopies(storage);
      return;
    } catch (e) {
      if (e?.code === 'PROJECT_SCHEMA_INVALID' || e?.code === 'PROJECT_SCHEMA_UNSUPPORTED') {
        projectSchemaLoadError = e;
        project = defaultProject();
        setTrackedSettings(Object.keys(project.settings || {}));
        console.error('Stored project was refused and left unchanged', e);
        return;
      }
      console.warn('Failed to parse stored project', e);
    }
  }
  const legacy = loadLegacyProject();
  project = migrateProject(legacy);
  setTrackedSettings(Object.keys(project.settings || {}));
  persistProject({ notify: false });
}

function pushUndo(oldProject, { coalesceKey = '', allowCoalesce = false } = {}) {
  if (!compare) return;
  try {
    const patch = compare(project, oldProject);
    if (Array.isArray(patch) && patch.length) {
      const now = getNowMs();
      const canCoalesce = allowCoalesce
        && undoCoalesceState
        && undoCoalesceState.key === coalesceKey
        && (now - undoCoalesceState.timestamp) <= UNDO_COALESCE_WINDOW_MS
        && undoStack.length > 0;
      if (canCoalesce) {
        const mergedPatch = compare(project, undoCoalesceState.baseProject);
        if (Array.isArray(mergedPatch) && mergedPatch.length) {
          replaceLatestUndoPatch(mergedPatch);
          undoCoalesceState.timestamp = now;
        }
      } else {
        pushUndoPatch(patch);
        undoCoalesceState = {
          key: coalesceKey,
          timestamp: now,
          baseProject: oldProject
        };
      }
      clearRedoHistory();
      return;
    }
    if (!allowCoalesce) undoCoalesceState = null;
  } catch (e) {
    console.warn('undo capture failed', e);
  }
}

function ensureJsonPatch() {
  if (!jsonPatchPromise) {
    jsonPatchPromise = import(FAST_JSON_PATCH_URL).then(mod => {
      applyPatch = mod.applyPatch;
      compare = mod.compare;
      return mod;
    });
  }
  return jsonPatchPromise;
}

export async function initializeProjectStorage() {
  await ensureJsonPatch();
  const storage = getStorage();
  if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('beforeunload', () => {
      undoStack.length = 0;
      redoStack.length = 0;
      undoHistoryBytes = 0;
      redoHistoryBytes = 0;
    });
    window.addEventListener('storage', event => {
      if (!event.key) return;
      if (event.newValue === null || event.newValue === undefined) {
        memoryStorage.delete(event.key);
        missingStorageKeys.add(event.key);
      } else {
        memoryStorage.set(event.key, event.newValue);
        missingStorageKeys.delete(event.key);
      }
      // Another tab stored or removed the entry under its own key.
      entriesOnlyInProject.delete(event.key);
      if (event.key === PROJECT_KEY) {
        if (!event.newValue) return;
        try {
          project = migrateProject(JSON.parse(event.newValue));
          projectSchemaLoadError = null;
          // The other tab may be on another scenario, and its write is not a
          // step this tab can undo.
          clearProjectHistory();
          if (!isWorkingCopyOutOfDate()) {
            const projectScenario = readProjectScenario() || currentScenarioName;
            forgetEntriesOnlyInProject(projectScenario);
            readEntriesOnlyInProject(project, projectScenario);
            loadScenarioIntoProject(projectScenario === currentScenarioName ? '' : projectScenario);
          }
          setTrackedSettings(Object.keys(project.settings || {}));
          if (storage) syncDerivedStorage(storage);
          notifyChange();
        } catch (e) {
          if (e?.code === 'PROJECT_SCHEMA_INVALID' || e?.code === 'PROJECT_SCHEMA_UNSUPPORTED') {
            projectSchemaLoadError = e;
          }
          console.warn('project sync failed', e);
        }
        return;
      }
      if (event.key === SAVED_PROJECTS_KEY) {
        refreshSavedProjectsFromStorageEvent(event.newValue);
        return;
      }
      if (event.key === SCENARIOS_KEY) {
        const parsed = safeParse(event.newValue, ['base']);
        scenarioListCache = ensureScenarioList(parsed);
        if (!scenarioListCache.includes(currentScenarioName)) scenarioListCache.push(currentScenarioName);
        return;
      }
      // Another tab switching scenarios changes only the default for new
      // tabs; this tab keeps writing to the scenario it shows.
      if (event.key === CURRENT_SCENARIO_KEY) return;
      if (event.key === CONDUIT_CACHE_KEY) {
        conduitCacheState = null;
        if (event.newValue) {
          const parsed = safeParse(event.newValue, null);
          if (parsed && typeof parsed === 'object') {
            conduitCacheState = {
              ductbanks: Array.isArray(parsed.ductbanks) ? parsed.ductbanks : [],
              conduits: Array.isArray(parsed.conduits) ? parsed.conduits : []
            };
          }
        }
      }
    });
  }
  notifyChange();
}

export function getProjectState() {
  return unpackProjectDeviceEvidence(cloneProject());
}

/** The Units setting without a copy of the whole project: every number on a page asks for it. */
export const getProjectUnits = () => project.settings?.units;

/** The open project's name, also without a copy of it: each saved study is held against it. */
export const getProjectName = () => project.name;

/**
 * The project name another tab gave the shared working copy (by opening or
 * renaming a project there) since this tab opened its own, or null. While it
 * is set, the working copy no longer holds the project this tab shows and
 * writes to it are refused (see refuseOutOfDateWrite).
 * @returns {string|null}
 */
export function getProjectNameFromOtherTab() {
  return workingCopy.otherTabProject;
}

export function getProjectSchemaLoadError() {
  return projectSchemaLoadError;
}

export function setProjectState(next, options = {}) {
  if (refuseOutOfDateWrite()) return;
  if (COMPACT_SYNTHESIS_KEYS.some(key => !canReplaceUnsupportedDeviceEvidence(project.settings?.[key], next?.settings?.[key], options)
      || !canReplaceUnsupportedDeviceEvidence(readScenarioValue(key, null), next?.settings?.[key], options))) {
    throw new Error('Unsupported or damaged device evidence cannot be replaced automatically.');
  }
  const oldProject = cloneProject();
  project = packProjectDeviceEvidence(migrateProject(next || {}));
  workingCopy.tabProject = project.name || '';
  const changeSet = createChangeSet([
    'cables',
    'trays',
    'conduits',
    'ductbanks',
    'cableTypicals',
    'settings:session',
    'settings:collapsedGroups',
    'settings:other'
  ]);
  if (captureBatchedChanges(changeSet)) return;
  if (options.captureUndo !== false) {
    pushUndo(oldProject, { coalesceKey: 'setProjectState', allowCoalesce: false });
  }
  persistProject({ changeSet, mutationType: 'setProjectState' });
}

export function beginProjectMutationBatch() {
  if (projectMutationBatch) {
    projectMutationBatch.depth += 1;
    return;
  }
  projectMutationBatch = {
    depth: 1,
    oldProject: cloneProject(),
    changes: new Set(),
  };
}

export function endProjectMutationBatch() {
  if (!projectMutationBatch) return;
  projectMutationBatch.depth -= 1;
  if (projectMutationBatch.depth > 0) return;
  const batch = projectMutationBatch;
  projectMutationBatch = null;
  if (!batch.changes.size) return;
  pushUndo(batch.oldProject, { coalesceKey: 'projectMutationBatch', allowCoalesce: false });
  persistProject({ changeSet: createChangeSet([...batch.changes]), mutationType: 'projectMutationBatch' });
}

function captureBatchedChanges(changeSet) {
  if (!projectMutationBatch) return false;
  changeSet.forEach(change => projectMutationBatch.changes.add(change));
  return true;
}

export function setProjectKey(key, value, options = {}) {
  if (!key) return;
  if (!NON_EXPORTABLE_SETTING_KEYS.has(key) && refuseOutOfDateWrite()) return;
  if (key === PROJECT_KEY) {
    if (!options.skipLocalStorage) {
      const storage = getStorage();
      if (storage && !storageWriteBlocked) {
        let validated;
        try {
          validated = packProjectDeviceEvidence(migrateProject(JSON.parse(value)));
        } catch (e) { handleStorageWriteError('project save failed', e); return; }
        if (COMPACT_SYNTHESIS_KEYS.some(setting => !canReplaceUnsupportedDeviceEvidence(project.settings?.[setting], validated.settings?.[setting], options)
            || !canReplaceUnsupportedDeviceEvidence(readScenarioValue(setting, null), validated.settings?.[setting], options))) {
          throw new Error('Unsupported or damaged device evidence cannot be replaced automatically.');
        }
        try {
          storage.setItem(key, JSON.stringify(validated));
          projectSchemaLoadError = null;
        }
        catch (e) { handleStorageWriteError('project save failed', e); }
      }
    }
    return;
  }
  if (NON_EXPORTABLE_SETTING_KEYS.has(key)) {
    if (!options.skipLocalStorage) {
      const storage = getStorage();
      trySetStorage(storage, key, value);
    }
    if (project.settings && Object.prototype.hasOwnProperty.call(project.settings, key)) {
      const oldProject = cloneProject();
      delete project.settings[key];
      pushUndo(oldProject, { coalesceKey: `setProjectKey:${key}`, allowCoalesce: true });
      persistProject({ changeSet: createChangeSet(['settings:other']), mutationType: `setProjectKey:${key}:redact` });
    }
    return;
  }
  if (!isProjectStorageKey(key)) return;
  if (isCompactSynthesisKey(key) && (!canReplaceUnsupportedDeviceEvidence(project.settings?.[key], safeParse(value, null), options)
      || !canReplaceUnsupportedDeviceEvidence(readScenarioValue(key, null), safeParse(value, null), options))) {
    throw new Error('Unsupported or damaged device evidence cannot be replaced automatically.');
  }
  const shouldCaptureUndo = !projectMutationBatch
    && !options.sessionOnly
    && options.captureUndo !== false;
  const oldProject = shouldCaptureUndo ? cloneProject() : null;
  if (options.sessionOnly) sessionOnlyProjectKeys.add(key);
  else {
    sessionOnlyProjectKeys.delete(key);
    const session = getSessionStorage();
    if (session) {
      try { session.removeItem(key); } catch {}
    }
  }
  if (key === 'cableSchedule') {
    project.cables = safeParse(value, []);
  } else if (key === 'traySchedule') {
    project.trays = safeParse(value, []);
  } else if (key === 'conduitSchedule') {
    project.conduits = safeParse(value, []);
  } else if (key === 'ductbankSchedule') {
    project.ductbanks = safeParse(value, []);
  } else if (key === 'cableTypicals') {
    project.cableTypicals = safeParse(value, []);
  } else if (key === 'collapsedGroups') {
    if (!project.settings) project.settings = {};
    project.settings.collapsedGroups = safeParse(value, {});
  } else if (key === 'ctrSession') {
    if (!project.settings) project.settings = {};
    project.settings.session = safeParse(value, {});
  } else {
    if (!project.settings) project.settings = {};
    try {
      project.settings[key] = JSON.parse(value);
    } catch {
      project.settings[key] = value;
    }
  }
  const changeSet = key === 'cableSchedule'
    ? createChangeSet(['cables'])
    : key === 'traySchedule'
      ? createChangeSet(['trays'])
      : key === 'conduitSchedule'
        ? createChangeSet(['conduits'])
        : key === 'ductbankSchedule'
          ? createChangeSet(['ductbanks'])
          : key === 'cableTypicals'
            ? createChangeSet(['cableTypicals'])
            : key === 'collapsedGroups'
              ? createChangeSet(['settings:collapsedGroups'])
              : key === 'ctrSession'
                ? createChangeSet(['settings:session'])
                : createChangeSet(['settings:other']);
  if (captureBatchedChanges(changeSet)) return;
  if (shouldCaptureUndo) {
    pushUndo(oldProject, { coalesceKey: `setProjectKey:${key}`, allowCoalesce: true });
  }
  if (options.sessionOnly) {
    notifyChange();
    return;
  }
  if (!options.skipLocalStorage && BARE_MIRROR_KEYS.has(key)) {
    const storage = getStorage();
    trySetStorage(storage, key, value);
  }
  persistProject({ changeSet, mutationType: `setProjectKey:${key}` });
}

export function removeProjectKey(key, options = {}) {
  if (!key) return;
  if (key !== PROJECT_KEY && !NON_EXPORTABLE_SETTING_KEYS.has(key) && !isProjectStorageKey(key)) return;
  if (!NON_EXPORTABLE_SETTING_KEYS.has(key) && refuseOutOfDateWrite()) return;
  if (isCompactSynthesisKey(key) && options.allowUnsupportedDeviceEvidenceDeletion !== true
      && (isDeviceEvidenceEnvelope(unpackDeviceEvidence(project.settings?.[key]))
          || isDeviceEvidenceEnvelope(unpackDeviceEvidence(readScenarioValue(key, null))))) {
    throw new Error('Unsupported or damaged device evidence cannot be removed automatically.');
  }
  sessionOnlyProjectKeys.delete(key);
  const session = getSessionStorage();
  if (session) {
    try { session.removeItem(key); } catch {}
  }
  if (key === PROJECT_KEY) {
    if (!options.skipLocalStorage) {
      const storage = getStorage();
      if (storage && !storageWriteBlocked) {
        try { storage.removeItem(key); } catch {}
      }
    }
    projectSchemaLoadError = null;
    return;
  }
  const oldProject = cloneProject();
  if (key === 'cableSchedule') {
    project.cables = [];
  } else if (key === 'traySchedule') {
    project.trays = [];
  } else if (key === 'conduitSchedule') {
    project.conduits = [];
  } else if (key === 'ductbankSchedule') {
    project.ductbanks = [];
  } else if (key === 'cableTypicals') {
    project.cableTypicals = [];
  } else if (key === 'collapsedGroups') {
    if (project.settings) project.settings.collapsedGroups = {};
  } else if (key === 'ctrSession') {
    if (project.settings) project.settings.session = {};
  } else if (project.settings && Object.hasOwn(REQUIRED_SETTING_DEFAULTS, key)) {
    project.settings[key] = REQUIRED_SETTING_DEFAULTS[key]();
  } else {
    if (project.settings) delete project.settings[key];
  }
  const changeSet = key === 'cableSchedule'
    ? createChangeSet(['cables'])
    : key === 'traySchedule'
      ? createChangeSet(['trays'])
      : key === 'conduitSchedule'
        ? createChangeSet(['conduits'])
        : key === 'ductbankSchedule'
          ? createChangeSet(['ductbanks'])
          : key === 'cableTypicals'
            ? createChangeSet(['cableTypicals'])
            : key === 'collapsedGroups'
              ? createChangeSet(['settings:collapsedGroups'])
              : key === 'ctrSession'
                ? createChangeSet(['settings:session'])
                : createChangeSet(['settings:other']);
  if (captureBatchedChanges(changeSet)) return;
  pushUndo(oldProject, { coalesceKey: `removeProjectKey:${key}`, allowCoalesce: true });
  if (!options.skipLocalStorage) {
    const storage = getStorage();
    if (storage && !storageWriteBlocked) {
      try { storage.removeItem(key); } catch {}
    }
  }
  persistProject({ changeSet, mutationType: `removeProjectKey:${key}` });
}

export function undoProjectChange() {
  if (!undoStack.length || !applyPatch || refuseOutOfDateWrite()) return;
  if (COMPACT_SYNTHESIS_KEYS.some(key => isDeviceEvidenceEnvelope(unpackDeviceEvidence(readScenarioValue(key, null)))
      || isDeviceEvidenceEnvelope(unpackDeviceEvidence(project.settings?.[key])))) {
    console.warn('Undo is unavailable while a compact design record uses an unsupported or damaged encoding.');
    return;
  }
  undoCoalesceState = null;
  const patch = popUndoPatch();
  const current = cloneProject();
  const previousProject = cloneProject();
  try {
    const result = applyPatch(current, patch, true).newDocument;
    if (compare) {
      try { pushRedoPatch(compare(result, project)); }
      catch { pushRedoPatch([]); }
    } else {
      pushRedoPatch([]);
    }
    project = migrateProject(result);
    workingCopy.tabProject = project.name || '';
    syncCurrentScenarioStorage(previousProject);
    syncCurrentScenarioStudyStorage(previousProject);
    persistProject({ mutationType: 'undoProjectChange' });
  } catch (e) {
    console.warn('undo failed', e);
  }
}

export function redoProjectChange() {
  if (!redoStack.length || !applyPatch || refuseOutOfDateWrite()) return;
  if (COMPACT_SYNTHESIS_KEYS.some(key => isDeviceEvidenceEnvelope(unpackDeviceEvidence(readScenarioValue(key, null)))
      || isDeviceEvidenceEnvelope(unpackDeviceEvidence(project.settings?.[key])))) {
    console.warn('Redo is unavailable while a compact design record uses an unsupported or damaged encoding.');
    return;
  }
  undoCoalesceState = null;
  const patch = popRedoPatch();
  const current = cloneProject();
  const previousProject = cloneProject();
  try {
    const result = applyPatch(current, patch, true).newDocument;
    if (compare) {
      try { pushUndoPatch(compare(result, project)); }
      catch { pushUndoPatch([]); }
    } else {
      pushUndoPatch([]);
    }
    project = migrateProject(result);
    workingCopy.tabProject = project.name || '';
    syncCurrentScenarioStorage(previousProject);
    syncCurrentScenarioStudyStorage(previousProject);
    persistProject({ mutationType: 'redoProjectChange' });
  } catch (e) {
    console.warn('redo failed', e);
  }
}

export function canUndo() {
  return undoStack.length > 0;
}

export function canRedo() {
  return redoStack.length > 0;
}

export function getProjectStorageDiagnostics() {
  const storage = getStorage();
  return {
    undoEntries: undoStack.length,
    redoEntries: redoStack.length,
    undoBytes: undoHistoryBytes,
    redoBytes: redoHistoryBytes,
    maxUndoEntries: MAX_UNDO_HISTORY_ENTRIES,
    maxUndoBytes: MAX_UNDO_HISTORY_BYTES,
    cachedStorageEntries: memoryStorage.size,
    cachedMissingStorageEntries: missingStorageKeys.size,
    persistentStorageAvailable: Boolean(storage) && !storageWriteBlocked,
    storageWriteBlocked,
    quotaWarningShown,
    savedProjectsError: savedProjectsError?.message || '',
    indexedDb: browserStorage ? browserStorage.diagnostics() : null,
  };
}

/**
 * Resolves true once every project value moved to IndexedDB has been written, false if a write
 * failed. Without IndexedDB every write is already synchronous, so it resolves true at once.
 */
export function whenProjectStorageSettled() {
  return browserStorage ? browserStorage.flush() : Promise.resolve(true);
}

/** Capture all local/session project state for an atomic multi-key workflow. */
export function captureProjectTransactionSnapshot() {
  primeRawStorageCache(true);
  const keys = new Set([...memoryStorage.keys()].filter(isProjectTransactionStorageKey));
  const sources = { local: new Set(), session: new Set() };
  for (const [kind, storage] of Object.entries({ local: getStorage(), session: getSessionStorage() })) {
    if (!storage) continue;
    try {
      for (let index = 0; index < storage.length; index += 1) {
        const key = storage.key(index);
        if (key) {
          if (isProjectTransactionStorageKey(key)) {
            keys.add(key);
            sources[kind].add(key);
          }
        }
      }
    } catch {}
  }
  const raw = {};
  keys.forEach(key => {
    let localValue = null;
    let sessionValue = null;
    try { if (sources.local.has(key)) localValue = getStorage()?.getItem(key) ?? null; } catch {}
    try { if (sources.session.has(key)) sessionValue = getSessionStorage()?.getItem(key) ?? null; } catch {}
    const memoryPresent = memoryStorage.has(key);
    raw[key] = {
      // Keep each backend's value separately. A key can legitimately have
      // different local/session values (for example, display units), and a
      // rollback must not overwrite one backend with the other.
      value: sources.local.has(key) ? localValue : sources.session.has(key) ? sessionValue : memoryStorage.get(key),
      localValue,
      sessionValue,
      memoryValue: memoryPresent ? memoryStorage.get(key) : null,
      memory: memoryPresent,
      local: sources.local.has(key),
      session: sources.session.has(key),
    };
  });
  return {
    raw,
    workingCopyOutOfDate: isWorkingCopyOutOfDate(),
    project: cloneProject(),
    scenarioList: [...scenarioListCache],
    currentScenarioName,
    conduitCacheState: conduitCacheState ? cloneSavedProjectValue(conduitCacheState) : null,
    savedProjectsCache: cloneSavedProjectValue(savedProjectsCache),
    savedProjectsCacheRaw,
    savedProjectsLoaded,
    savedProjectsError,
    storageWriteBlocked,
    quotaWarningShown,
    migratedSavedProjects: [...migratedSavedProjects],
    undoStack: cloneSavedProjectValue(undoStack),
    redoStack: cloneSavedProjectValue(redoStack),
    undoHistoryBytes,
    redoHistoryBytes,
    undoCoalesceState: undoCoalesceState ? cloneSavedProjectValue(undoCoalesceState) : null,
    trackedSettingsKeys: [...trackedSettingsKeys],
  };
}

/** Restore a snapshot captured by captureProjectTransactionSnapshot(). */
export function restoreProjectTransactionSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return false;
  // Nothing was written if the tab was already out of date; if another tab
  // opened its project since, the snapshot would replace that project.
  if (refuseOutOfDateWrite()) return snapshot.workingCopyOutOfDate === true;
  const currentKeys = new Set([...memoryStorage.keys()].filter(isProjectTransactionStorageKey));
  for (const storage of [getStorage(), getSessionStorage()]) {
    if (!storage) continue;
    try {
      for (let index = storage.length - 1; index >= 0; index -= 1) {
        const key = storage.key(index);
        if (key && isProjectTransactionStorageKey(key)) currentKeys.add(key);
      }
    } catch {}
  }
  const raw = snapshot.raw && typeof snapshot.raw === 'object' ? snapshot.raw : {};
  let rawRestoreSucceeded = true;
  const restoreBackendValue = (storage, key, shouldExist, value) => {
    if (!storage) return !shouldExist;
    try {
      if (shouldExist && value !== null && value !== undefined) {
        if (storage.getItem(key) !== value) storage.setItem(key, value);
        return storage.getItem(key) === value;
      }
      if (storage.getItem(key) !== null) storage.removeItem(key);
      return storage.getItem(key) === null;
    } catch {
      return false;
    }
  };
  currentKeys.forEach(key => {
    if (Object.prototype.hasOwnProperty.call(raw, key)) return;
    rawRestoreSucceeded = restoreBackendValue(getStorage(), key, false, null) && rawRestoreSucceeded;
    rawRestoreSucceeded = restoreBackendValue(getSessionStorage(), key, false, null) && rawRestoreSucceeded;
    memoryStorage.delete(key);
    missingStorageKeys.delete(key);
  });
  Object.entries(raw).forEach(([key, entry]) => {
    if (!entry || typeof entry !== 'object') return;
    try {
      const local = getStorage();
      const session = getSessionStorage();
      const localValue = Object.prototype.hasOwnProperty.call(entry, 'localValue')
        ? entry.localValue
        : (entry.local ? entry.value : null);
      const sessionValue = Object.prototype.hasOwnProperty.call(entry, 'sessionValue')
        ? entry.sessionValue
        : (entry.session ? entry.value : null);
      const localRestored = restoreBackendValue(local, key, Boolean(entry.local), localValue);
      const sessionRestored = restoreBackendValue(session, key, Boolean(entry.session), sessionValue);
      rawRestoreSucceeded = localRestored && sessionRestored && rawRestoreSucceeded;
      if (!localRestored) console.warn('project transaction local restore failed', key);
      if (!sessionRestored) console.warn('project transaction session restore failed', key);
    } catch (error) {
      console.warn('project transaction restore failed', key, error);
    }
    const memoryValue = entry.memory
      ? entry.memoryValue
      : (entry.local ? entry.localValue ?? entry.value : entry.session ? entry.sessionValue ?? entry.value : entry.value);
    if (entry.memory || (!entry.local && !entry.session && entry.value !== null && entry.value !== undefined)) {
      if (memoryValue === null || memoryValue === undefined) memoryStorage.delete(key);
      else memoryStorage.set(key, memoryValue);
    } else {
      memoryStorage.delete(key);
    }
    if (entry.local || entry.session || (entry.value !== null && entry.value !== undefined)) missingStorageKeys.delete(key);
  });
  project = migrateProject(snapshot.project || {});
  trackedSettingsKeys = new Set(Array.isArray(snapshot.trackedSettingsKeys)
    ? snapshot.trackedSettingsKeys.filter(isProjectSettingKey)
    : Object.keys(project.settings || {}).filter(isProjectSettingKey));
  trackedSettingsKeys.delete('session');
  trackedSettingsKeys.delete('collapsedGroups');
  scenarioListCache = ensureScenarioList(snapshot.scenarioList);
  currentScenarioName = sanitizeScenarioName(snapshot.currentScenarioName) || scenarioListCache[0] || 'base';
  rememberTabScenario();
  conduitCacheState = snapshot.conduitCacheState ? cloneSavedProjectValue(snapshot.conduitCacheState) : null;
  savedProjectsCache = cloneSavedProjectValue(snapshot.savedProjectsCache || {});
  savedProjectsCacheRaw = typeof snapshot.savedProjectsCacheRaw === 'string' ? snapshot.savedProjectsCacheRaw : null;
  savedProjectsLoaded = Boolean(snapshot.savedProjectsLoaded);
  savedProjectsError = snapshot.savedProjectsError || null;
  migratedSavedProjects.clear();
  (snapshot.migratedSavedProjects || []).forEach(name => migratedSavedProjects.add(name));
  otherScenarioHistory.clear();
  undoStack.length = 0;
  undoStack.push(...(snapshot.undoStack || []));
  redoStack.length = 0;
  redoStack.push(...(snapshot.redoStack || []));
  undoHistoryBytes = Number(snapshot.undoHistoryBytes) || 0;
  redoHistoryBytes = Number(snapshot.redoHistoryBytes) || 0;
  undoCoalesceState = snapshot.undoCoalesceState ? cloneSavedProjectValue(snapshot.undoCoalesceState) : null;
  projectMutationBatch = null;
  workingCopy.tabProject = project.name || '';
  derivedStorageCache.clear();
  mutationCounters.clear();
  if (rawRestoreSucceeded) {
    if (typeof snapshot.storageWriteBlocked === 'boolean') storageWriteBlocked = snapshot.storageWriteBlocked;
    if (typeof snapshot.quotaWarningShown === 'boolean') quotaWarningShown = snapshot.quotaWarningShown;
  } else {
    storageWriteBlocked = true;
    quotaWarningShown = true;
  }
  updateStorageScanLengths();
  notifyChange();
  return rawRestoreSucceeded;
}

export function onProjectChange(handler) {
  if (typeof handler !== 'function') return () => {};
  listeners.add(handler);
  return () => {
    listeners.delete(handler);
  };
}

forgetStoredGitHubToken();
primeRawStorageCache();
loadExistingProject();
if (workingCopy.tabProject === null) workingCopy.tabProject = project.name || '';
loadScenarioState();
if (!projectSchemaLoadError) {
  // Storage from before PROJECT_SCENARIO_KEY holds the last scenario opened,
  // or the one before it when nothing was changed after the switch. Undo would
  // then store that scenario's records in the open one.
  const recordedScenario = readProjectScenario();
  const projectScenario = recordedScenario || readSharedScenario() || currentScenarioName;
  readEntriesOnlyInProject(project, projectScenario);
  if (projectScenario !== currentScenarioName) loadScenarioIntoProject(projectScenario);
  else if (!recordedScenario) loadScenarioIntoProject();
}
knownUnits = project.settings?.units;
watchWorkingCopy();

const api = {
  PROJECT_KEY,
  PROJECT_SCHEMA_VERSION,
  defaultProject,
  migrateProject,
  initializeProjectStorage,
  getProjectState,
  getProjectUnits,
  getProjectName,
  getProjectSchemaLoadError,
  isWorkingCopyOutOfDate,
  setProjectState,
  beginProjectMutationBatch,
  endProjectMutationBatch,
  setProjectKey,
  removeProjectKey,
  undoProjectChange,
  redoProjectChange,
  canUndo,
  canRedo,
  getProjectStorageDiagnostics,
  captureProjectTransactionSnapshot,
  restoreProjectTransactionSnapshot,
  onProjectChange,
  getScenarioListState,
  setScenarioListState,
  registerScenario,
  getCurrentScenarioNameState,
  setCurrentScenarioNameState,
  readScenarioValue,
  writeScenarioValue,
  removeScenarioValue,
  listScenarioKeysState,
  clearScenarioStorage,
  cloneScenarioStorage,
  getSavedProjectsError,
  listSavedProjects,
  writeSavedProject,
  readSavedProject,
  removeSavedProject,
  clearWorkingCopy,
  wasSavedProjectMigrated,
  getSessionPreferences,
  readProjectSessionValue,
  writeProjectSessionValue,
  removeProjectSessionValue,
  setSessionPreferences,
  updateSessionPreferences,
  getThemePreference,
  setThemePreference,
  readAppSetting,
  writeAppSetting,
  listAppSettingKeys,
  getConduitCache,
  setConduitCache,
  clearConduitCache,
  getAuthContextState,
  setAuthContextState,
  clearAuthContextState
};

if (typeof globalThis !== 'undefined') {
  globalThis.projectStorage = api;
}

export { PROJECT_KEY, PROJECT_SCHEMA_VERSION, defaultProject, migrateProject };
