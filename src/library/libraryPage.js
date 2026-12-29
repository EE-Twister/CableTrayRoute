// library.html: the Library Manager page. Moved out of an inline
// <script type="module"> so the page needs no inline script; bundled into
// dist/library.js by src/library.js.
import { getItem, setItem } from '../libraryStorage.mjs';
import openModal, { showAlertModal } from '../components/modal.js';
import { getAuthContextState } from '../../projectStorage.js';
import { validateLibraryPayload } from '../validation/librarySchema.mjs';
import {
  assessProtectiveDeviceLibraryEntry,
  summarizeProtectiveDeviceLibrary,
} from '../../analysis/protectiveDeviceLibrary.mjs';
import { createProtectiveDeviceCatalogLoader } from '../protectiveDevices/catalogLoader.mjs';
import { deviceLabel } from '../protectiveDevices/withdrawnDevices.mjs';
import { escapeHtml } from '../htmlSafety.mjs';
import { nameTableControls } from '../components/tableControlNames.mjs';
import { iconKeyProblem, iconRows, iconsFromRows, readComponentText, readIconText } from './libraryText.mjs';

const protectiveDeviceCatalog = createProtectiveDeviceCatalogLoader();
const PROTECTIVE_DEVICE_RENDER_LIMIT = 200;
let protectiveDevices = [];

// -------------------------------------------------------------------------
// Sync status badge
// -------------------------------------------------------------------------
function setStatus(state, label) {
  const badge = document.getElementById('sync-badge');
  badge.className = `sync-status ${state}`;
  badge.textContent = label;
}

// -------------------------------------------------------------------------
// Cloud API helpers
// -------------------------------------------------------------------------
function authState() {
  return getAuthContextState();
}

async function cloudGet() {
  const auth = authState();
  if (!auth) return null;
  const res = await fetch('/api/v1/library');
  if (res.status === 404) return { notFound: true };
  if (!res.ok) return null;
  return res.json();
}

async function cloudPut(data, baseVersion) {
  const auth = authState();
  if (!auth) return null;
  const body = baseVersion
    ? { data, baseVersion }
    : { data };
  const res = await fetch('/api/v1/library', {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      'X-Csrf-Token': auth.csrfToken,
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    if (res.status === 400) {
      const details = await res.json().catch(() => ({}));
      return details?.details?.length
        ? { validationErrors: details.details }
        : { saveError: details?.code ? details.error : '' };
    }
    if (res.status === 409) {
      const details = await res.json().catch(() => ({}));
      return {
        conflict: true,
        currentVersion: details?.currentVersion || null,
      };
    }
    const details = await res.json().catch(() => ({}));
    // An error with a code (a limit, a role) has a message that says what to do.
    return { saveError: details?.code ? details.error : '' };
  }
  return res.json();
}

function normalizeComponent(component) {
  return JSON.stringify(component ?? {});
}

function mergeLibraryForConflict(localPayload, cloudPayload) {
  const localComponents = Array.isArray(localPayload?.components) ? localPayload.components : [];
  const cloudComponents = Array.isArray(cloudPayload?.components) ? cloudPayload.components : [];
  const cloudBySubtype = new Map(
    cloudComponents
      .filter((component) => component && component.subtype)
      .map((component) => [component.subtype, component]),
  );
  const localBySubtype = new Map(
    localComponents
      .filter((component) => component && component.subtype)
      .map((component) => [component.subtype, component]),
  );
  const mergedComponents = [];
  const collisions = [];
  cloudBySubtype.forEach((cloudComponent, subtype) => {
    const localComponent = localBySubtype.get(subtype);
    if (!localComponent) {
      mergedComponents.push(cloudComponent);
      return;
    }
    if (normalizeComponent(localComponent) !== normalizeComponent(cloudComponent)) {
      collisions.push(subtype);
    }
    mergedComponents.push(localComponent);
    localBySubtype.delete(subtype);
  });
  localBySubtype.forEach((localComponent) => {
    mergedComponents.push(localComponent);
  });
  const categories = [...new Set([
    ...(Array.isArray(cloudPayload?.categories) ? cloudPayload.categories : []),
    ...(Array.isArray(localPayload?.categories) ? localPayload.categories : []),
  ])];
  const icons = {
    ...(cloudPayload?.icons && typeof cloudPayload.icons === 'object' ? cloudPayload.icons : {}),
    ...(localPayload?.icons && typeof localPayload.icons === 'object' ? localPayload.icons : {}),
  };
  return {
    payload: {
      categories,
      components: mergedComponents,
      icons,
    },
    collisions,
  };
}

async function showConflictResolutionModal(conflictSummary) {
  const { collisions = [], currentVersion } = conflictSummary || {};
  return openModal({
    title: 'Cloud Version Conflict',
    primaryText: 'Cancel',
    secondaryText: null,
    closeOnBackdrop: false,
    closeOnEscape: true,
    render(body, controller) {
      const intro = document.createElement('p');
      intro.textContent = `The cloud library changed since your last sync.${currentVersion ? ` Latest version: ${currentVersion}.` : ''}`;
      body.appendChild(intro);

      const detail = document.createElement('p');
      if (collisions.length) {
        detail.textContent = `Merge found ${collisions.length} component subtype collision(s). These entries need manual review.`;
      } else {
        detail.textContent = 'Merge can apply all changes without subtype collisions.';
      }
      body.appendChild(detail);

      if (collisions.length) {
        const collisionList = document.createElement('p');
        collisionList.textContent = `Collisions: ${collisions.join(', ')}`;
        body.appendChild(collisionList);
      }

      const buttonWrap = document.createElement('div');
      buttonWrap.className = 'modal-actions';

      const overwriteBtn = document.createElement('button');
      overwriteBtn.type = 'button';
      overwriteBtn.className = 'btn';
      overwriteBtn.textContent = 'Overwrite cloud with local edits';
      overwriteBtn.addEventListener('click', () => controller.close('overwrite'));

      const reloadBtn = document.createElement('button');
      reloadBtn.type = 'button';
      reloadBtn.className = 'btn';
      reloadBtn.textContent = 'Reload cloud version';
      reloadBtn.addEventListener('click', () => controller.close('reload'));

      const mergeBtn = document.createElement('button');
      mergeBtn.type = 'button';
      mergeBtn.className = 'btn primary-btn';
      mergeBtn.textContent = 'Merge non-conflicting changes';
      mergeBtn.addEventListener('click', () => controller.close('merge'));

      buttonWrap.append(overwriteBtn, reloadBtn, mergeBtn);
      body.appendChild(buttonWrap);
    },
  });
}

async function saveLibraryToCloudWithConflictResolution(payload, baseVersion) {
  let effectiveBaseVersion = baseVersion || undefined;
  let attempt = await cloudPut(payload, effectiveBaseVersion);
  if (!attempt?.conflict) {
    return attempt;
  }
  const latest = await cloudGet();
  if (!latest || latest.notFound) {
    return attempt;
  }
  const mergeResult = mergeLibraryForConflict(payload, latest.data || {});
  const decision = await showConflictResolutionModal({
    collisions: mergeResult.collisions,
    currentVersion: latest.version || attempt.currentVersion || null,
  });
  if (!decision) {
    return { cancelled: true };
  }
  if (decision === 'reload') {
    populateFromData(latest.data);
    _cloudVersion = latest.version || null;
    return { reloaded: true };
  }
  if (decision === 'merge') {
    attempt = await cloudPut(mergeResult.payload, latest.version || attempt.currentVersion || undefined);
    if (attempt && attempt.saveError === undefined && !attempt.validationErrors && !attempt.conflict) {
      hydrateStructuredState({
        categories: mergeResult.payload.categories,
        components: mergeResult.payload.components,
      }, mergeResult.payload.icons);
    }
    return {
      ...attempt,
      mergeCollisions: mergeResult.collisions,
    };
  }
  return cloudPut(payload, latest.version || attempt.currentVersion || undefined);
}

async function cloudShare() {
  const auth = authState();
  if (!auth) return null;
  const res = await fetch('/api/v1/library/shares', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Csrf-Token': auth.csrfToken,
    },
    body: '{}',
  });
  if (!res.ok) {
    const details = await res.json().catch(() => ({}));
    return { shareError: details?.code ? details.error : '' };
  }
  return res.json();
}

async function cloudLoadShared(token) {
  const res = await fetch(`/api/v1/library/shared/${encodeURIComponent(token)}`);
  if (!res.ok) return null;
  return res.json();
}

async function teamLibraryGet() {
  const auth = authState();
  if (!auth) return null;
  const res = await fetch('/api/v1/team-library');
  if (res.status === 404) return { notFound: true };
  if (!res.ok) return null;
  return res.json();
}

async function teamLibraryPublish(data, baseVersion, releaseNotes) {
  const auth = authState();
  if (!auth) return null;
  const res = await fetch('/api/v1/team-library', {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      'X-Csrf-Token': auth.csrfToken,
    },
    body: JSON.stringify({ data, baseVersion, releaseNotes }),
  });
  if (res.status === 409) {
    const details = await res.json().catch(() => ({}));
    return { conflict: true, currentVersion: details.currentVersion || null };
  }
  if (res.status === 400) {
    const details = await res.json().catch(() => ({}));
    return { error: details.error || 'Team library validation failed', validationErrors: details.details || [] };
  }
  if (!res.ok) return null;
  return res.json();
}

const structuredState = {
  components: [],
  categories: [],
  /** @type {import('./libraryText.mjs').IconRow[]} */
  iconRows: [],
};
/** Schema text that can't be read yet, by component. The component keeps its last good schema until it can. */
const unreadSchemas = new WeakMap();
/** Connection points that a component had as a list of places, so that clearing the box brings them back. */
const placedPorts = new WeakMap();
/** What the raw text boxes said when the lists were last filled from them, or they from the lists. */
const syncedText = { components: '', icons: '' };

function renderValidationErrors(errors) {
  const filtered = Array.isArray(errors) ? errors : [];
  const title = filtered.some((entry) => entry.severity === 'error')
    ? 'Library validation failed'
    : 'Library validation warnings';
  const list = filtered
    .map((entry) => `• [${entry.severity || 'error'}] ${entry.path || 'root'} — ${entry.message}`)
    .join('\n');
  if (!list) {
    return '';
  }
  return `${title}\n\n${list}`;
}

async function validateLibraryForPersistence(payload) {
  const validation = validateLibraryPayload(payload);
  if (!validation.errors.length) {
    return true;
  }
  const hasError = validation.errors.some((item) => item.severity !== 'warning');
  if (hasError) {
    await showAlertModal('Validation Error', renderValidationErrors(validation.errors));
    return false;
  }
  return true;
}

function parseJsonSafe(value, fallback) {
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function cloneJsonValue(value) {
  return parseJsonSafe(JSON.stringify(value), null);
}

function syncTextareasFromStructured() {
  const compArea = document.getElementById('component-text');
  const iconArea = document.getElementById('icon-text');
  compArea.value = JSON.stringify({
    categories: structuredState.categories,
    components: structuredState.components,
  }, null, 2);
  iconArea.value = JSON.stringify(iconsFromRows(structuredState.iconRows), null, 2);
  syncedText.components = compArea.value;
  syncedText.icons = iconArea.value;
  showTextProblem('');
}

function showTextProblem(problem) {
  const line = document.getElementById('library-text-problem');
  line.textContent = problem;
  line.hidden = !problem;
}

function getStructuredPayload() {
  return {
    categories: [...structuredState.categories],
    components: structuredState.components.map((component) => cloneJsonValue(component) || {}),
    icons: iconsFromRows(structuredState.iconRows),
  };
}

function renderCategoriesGrid() {
  const body = document.getElementById('categories-grid-body');
  body.innerHTML = '';
  structuredState.categories.forEach((category, index) => {
    const tr = document.createElement('tr');
    const duplicate = category && structuredState.categories.filter((value) => value === category).length > 1;
    const hint = !category ? 'Required.' : duplicate ? 'Duplicate category.' : '';
    tr.innerHTML = `
      <td>
        <input data-kind="category" data-index="${index}" value="${escapeHtml(category || '')}">
        <span class="field-hint">${escapeHtml(hint)}</span>
      </td>
      <td><button type="button" data-action="delete-category" data-index="${index}">Delete</button></td>
    `;
    body.appendChild(tr);
  });
  nameTableControls(body);
}

function renderIconsGrid() {
  const body = document.getElementById('icons-grid-body');
  body.innerHTML = '';
  structuredState.iconRows.forEach(({ key, path }, index) => {
    const keyHint = iconKeyProblem(structuredState.iconRows, index);
    const pathHint = !path ? 'Required.' : '';
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>
        <input data-kind="icon-key" data-index="${index}" value="${escapeHtml(key)}">
        <span class="field-hint">${escapeHtml(keyHint)}</span>
      </td>
      <td>
        <input data-kind="icon-path" data-index="${index}" value="${escapeHtml(path || '')}">
        <span class="field-hint">${escapeHtml(pathHint)}</span>
      </td>
      <td><button type="button" data-action="delete-icon" data-index="${index}">Delete</button></td>
    `;
    body.appendChild(tr);
  });
  nameTableControls(body);
}

function componentHint(component, field) {
  if (field === 'subtype' && !component.subtype) return 'Required.';
  if (field === 'label' && !component.label) return 'Required.';
  // A list of places is a valid way to give the connection points, so it is no error.
  if (field === 'ports' && Object.hasOwn(component, 'ports') && !Array.isArray(component.ports) && !Number.isFinite(component.ports)) return 'Must be a number.';
  if (field === 'schema' && unreadSchemas.has(component)) return 'This text can\'t be read yet. The last good version is kept until it can.';
  if (field === 'schema' && (typeof component.schema !== 'object' || component.schema === null || Array.isArray(component.schema))) {
    return 'Must be a JSON object.';
  }
  return '';
}

function renderComponentsGrid() {
  const body = document.getElementById('components-grid-body');
  body.innerHTML = '';
  structuredState.components.forEach((component, index) => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>
        <input data-kind="component-subtype" data-index="${index}" value="${escapeHtml(component.subtype || '')}">
        <span class="field-hint">${escapeHtml(componentHint(component, 'subtype'))}</span>
      </td>
      <td>
        <input data-kind="component-label" data-index="${index}" value="${escapeHtml(component.label || '')}">
        <span class="field-hint">${escapeHtml(componentHint(component, 'label'))}</span>
      </td>
      <td>
        <input data-kind="component-category" data-index="${index}" value="${escapeHtml(component.category || '')}">
        <span class="field-hint">${escapeHtml(componentHint(component, 'category'))}</span>
      </td>
      <td>
        <input data-kind="component-icon" data-index="${index}" value="${escapeHtml(component.icon || '')}">
        <span class="field-hint"></span>
      </td>
      <td>
        <input data-kind="component-ports" data-index="${index}" value="${escapeHtml(Number.isFinite(component.ports) ? component.ports : '')}"${Array.isArray(component.ports) ? ` placeholder="${component.ports.length} placed"` : ''}>
        <span class="field-hint">${escapeHtml(componentHint(component, 'ports'))}</span>
      </td>
      <td>
        <textarea data-kind="component-schema" data-index="${index}">${escapeHtml(unreadSchemas.get(component) ?? JSON.stringify(component.schema ?? {}, null, 2))}</textarea>
        <span class="field-hint">${escapeHtml(componentHint(component, 'schema'))}</span>
      </td>
      <td><button type="button" data-action="delete-component" data-index="${index}">Delete</button></td>
    `;
    body.appendChild(tr);
  });
  nameTableControls(body);
}

function updateInlineHints() {
  document.querySelectorAll('#components-grid-body tr').forEach((row, index) => {
    const component = structuredState.components[index] || {};
    const hints = row.querySelectorAll('.field-hint');
    if (hints[0]) hints[0].textContent = componentHint(component, 'subtype');
    if (hints[1]) hints[1].textContent = componentHint(component, 'label');
    if (hints[2]) hints[2].textContent = componentHint(component, 'category');
    if (hints[4]) hints[4].textContent = componentHint(component, 'ports');
    if (hints[5]) hints[5].textContent = componentHint(component, 'schema');
  });
  document.querySelectorAll('#categories-grid-body tr').forEach((row, index) => {
    const category = structuredState.categories[index];
    const duplicate = category && structuredState.categories.filter((value) => value === category).length > 1;
    const hint = !category ? 'Required.' : duplicate ? 'Duplicate category.' : '';
    const span = row.querySelector('.field-hint');
    if (span) span.textContent = hint;
  });
  document.querySelectorAll('#icons-grid-body tr').forEach((row, index) => {
    const { path } = structuredState.iconRows[index] || { path: '' };
    const hints = row.querySelectorAll('.field-hint');
    if (hints[0]) hints[0].textContent = iconKeyProblem(structuredState.iconRows, index);
    if (hints[1]) hints[1].textContent = path ? '' : 'Required.';
  });
}

function renderStructuredEditors({ keepText = false } = {}) {
  renderComponentsGrid();
  renderCategoriesGrid();
  renderIconsGrid();
  updateInlineHints();
  // Text that somebody is typing isn't written over.
  if (!keepText) syncTextareasFromStructured();
}

function hydrateStructuredState(data, iconsValue, options = {}) {
  const parsedComponents = Array.isArray(data)
    ? data
    : Array.isArray(data.components)
    ? data.components
    : [];
  const parsedCategories = Array.isArray(data.categories) ? data.categories : [];
  const parsedIcons = iconsValue
    || (data && typeof data.icons === 'object' && data.icons ? data.icons : {});
  structuredState.components = parsedComponents.map((component) => {
    const normalized = (component && typeof component === 'object' && !Array.isArray(component))
      ? cloneJsonValue(component) || {}
      : {};
    if (!Object.hasOwn(normalized, 'subtype') || normalized.subtype == null) normalized.subtype = '';
    if (!Object.hasOwn(normalized, 'label') || normalized.label == null) normalized.label = '';
    if (!Object.hasOwn(normalized, 'icon') || normalized.icon == null) normalized.icon = '';
    if (!Object.hasOwn(normalized, 'schema')
      || typeof normalized.schema !== 'object'
      || normalized.schema == null
      || Array.isArray(normalized.schema)) {
      normalized.schema = {};
    }
    return normalized;
  });
  structuredState.categories = parsedCategories.map((value) => String(value ?? ''));
  structuredState.iconRows = iconRows(parsedIcons);
  renderStructuredEditors(options);
}

/**
 * Fill the lists from the raw text. Text that can't be read leaves the lists as they were and says where it stops.
 * @returns {string} the problem, or '' when all of it was read
 */
function syncStructuredFromTextareas() {
  const compArea = document.getElementById('component-text');
  const iconArea = document.getElementById('icon-text');
  if (compArea.value === syncedText.components && iconArea.value === syncedText.icons) {
    showTextProblem('');
    return '';
  }
  const components = readComponentText(compArea.value);
  const icons = readIconText(iconArea.value);
  const problem = components.problem || icons.problem;
  showTextProblem(problem);
  if (problem) return problem;
  hydrateStructuredState(components.data, icons.data, { keepText: true });
  syncedText.components = compArea.value;
  syncedText.icons = iconArea.value;
  return '';
}

/** Everything that would be lost or stored wrongly if the library were written now. */
function readTypedLibrary() {
  const problem = syncStructuredFromTextareas()
    || (structuredState.components.some(component => unreadSchemas.has(component)) ? 'A schema in the Components Grid can\'t be read. Correct it first.' : '')
    || (structuredState.iconRows.some((_row, index) => iconKeyProblem(structuredState.iconRows, index)) ? 'Every icon needs a name of its own. Correct the marked rows of the Icons Mapping first.' : '');
  if (problem) throw new Error(problem);
  return getStructuredPayload();
}

// -------------------------------------------------------------------------
// Populate textareas from a library data object
// -------------------------------------------------------------------------
function populateFromData(data) {
  const versionInput = document.getElementById('library-version');
  hydrateStructuredState({
    categories: data.categories || [],
    components: data.components || [],
  }, data.icons || {});
  if (data.version) versionInput.value = data.version;
}

// -------------------------------------------------------------------------
// Page load
// -------------------------------------------------------------------------
let _cloudVersion = null;
let _teamLibraryVersion = null;

async function load() {
  const manufArea = document.getElementById('manufacturer-text');

  // Try cloud first
  setStatus('pending', '⟳ Syncing…');
  try {
    const result = await cloudGet();
    if (result && !result.notFound) {
      populateFromData(result.data);
      _cloudVersion = result.version;
      setStatus('synced', '☁ Synced');
    } else {
      // Fall back to localStorage / static file
      await loadFromLocal();
      if (authState()) {
        setStatus('local', '☁ Not saved yet');
      } else {
        setStatus('local', 'Local');
      }
    }
  } catch {
    await loadFromLocal();
    setStatus('offline', '⚠ Offline');
  }

  try {
    const res2 = await fetch('manufacturerLibrary.json');
    const data2 = await res2.json();
    const stored2 = getItem('manufacturerDefaults', null);
    manufArea.value = JSON.stringify(stored2 || data2, null, 2);
  } catch {
    manufArea.value = '{}';
  }
}

async function loadFromLocal() {
  const versionInput = document.getElementById('library-version');
  const currentVersion = getItem('componentLibraryVersion', '');
  versionInput.value = currentVersion || '';
  const stored = currentVersion ? getItem('componentLibrary_' + currentVersion, null) : null;
  if (stored) {
    hydrateStructuredState({
      categories: stored.categories || [],
      components: stored.components || [],
    }, stored.icons || {});
  } else {
    try {
      const res = await fetch('componentLibrary.json');
      const data = await res.json();
      hydrateStructuredState(data, {});
    } catch {
      hydrateStructuredState({ categories: [], components: [] }, {});
    }
  }
}

// -------------------------------------------------------------------------
// Save locally (and auto-sync to cloud if authenticated)
// -------------------------------------------------------------------------
async function saveComponents() {
  const versionInput = document.getElementById('library-version');
  try {
    const { categories, components, icons } = readTypedLibrary();
    const isValid = await validateLibraryForPersistence({ categories, components, icons });
    if (!isValid) return;
    const version = versionInput.value.trim() || 'user';
    setItem('componentLibraryVersion', version);
    setItem('componentLibrary_' + version, { components, categories, icons });

    // Auto-sync to cloud if authenticated
    if (authState()) {
      setStatus('pending', '⟳ Saving…');
      const saved = await saveLibraryToCloudWithConflictResolution({ categories, components, icons }, _cloudVersion || undefined);
      if (saved?.reloaded) {
        setStatus('synced', '☁ Synced');
        await showAlertModal('Cloud Version Loaded', 'Loaded the latest cloud version. Review it, then save again if needed.');
      } else if (saved && saved.saveError === undefined && !saved.validationErrors && !saved.conflict && !saved.cancelled) {
        _cloudVersion = saved.version;
        setStatus('synced', '☁ Synced');
        if (saved?.mergeCollisions?.length) {
          await showAlertModal(
            'Merged with Collisions',
            `Merged updates and kept local edits for: ${saved.mergeCollisions.join(', ')}.\nPlease review these components.`
          );
        }
      } else if (saved?.validationErrors?.length) {
        setStatus('local', '⚠ Validation failed');
        await showAlertModal('Cloud Validation Failed', renderValidationErrors(saved.validationErrors));
      } else if (saved?.cancelled) {
        setStatus('local', '⚠ Save cancelled');
      } else if (saved?.conflict) {
        setStatus('local', '⚠ Conflict unresolved');
      } else {
        setStatus('offline', '⚠ Cloud save failed');
        if (saved?.saveError) await showAlertModal('Cloud Save Failed', saved.saveError);
      }
    }

    await showAlertModal('Saved', 'Component library saved successfully.');
  } catch (error) {
    await showAlertModal('Not Ready', error?.message || 'Please check the library text and try again.');
  }
}

// -------------------------------------------------------------------------
// Download component library
// -------------------------------------------------------------------------
async function downloadComponents() {
  const versionInput = document.getElementById('library-version');
  try {
    const { categories, components, icons } = readTypedLibrary();
    const version = versionInput.value.trim() || 'user';
    const blob = new Blob([
      JSON.stringify({ version, categories, components, icons }, null, 2),
    ], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `componentLibrary_${version}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(a.href);
  } catch (error) {
    await showAlertModal('Not Ready', error?.message || 'Please check the library text and try again.');
  }
}


const IMPORT_LIMITS = {
  maxFileBytes: 10 * 1024 * 1024,
  maxCsvRows: 20000,
  maxWorkbookSheets: 10,
  maxRowsPerSheet: 20000,
  maxCellChars: 2000,
  maxComponents: 10000,
};

function assertImportFileSize(file) {
  if (file.size > IMPORT_LIMITS.maxFileBytes) {
    throw new Error('Import file is too large. Maximum size is 10 MB.');
  }
}

function assertRowCount(rows, label) {
  if (rows.length > IMPORT_LIMITS.maxRowsPerSheet) {
    throw new Error(`${label} has too many rows. Maximum is ${IMPORT_LIMITS.maxRowsPerSheet}.`);
  }
}

function clampCellValue(value) {
  const normalized = String(value ?? '').trim();
  if (normalized.length > IMPORT_LIMITS.maxCellChars) {
    throw new Error(`A cell value exceeds the maximum length of ${IMPORT_LIMITS.maxCellChars} characters.`);
  }
  return normalized;
}

function parseBoolean(value) {
  if (typeof value === 'boolean') return value;
  if (typeof value !== 'string') return false;
  const normalized = value.trim().toLowerCase();
  return normalized === 'true' || normalized === 'yes' || normalized === '1';
}

function parseCsvLine(line) {
  const values = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
        continue;
      }
      inQuotes = !inQuotes;
      continue;
    }
    if (char === ',' && !inQuotes) {
      values.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  values.push(current);
  return values;
}

function parseCsvRows(text) {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (!lines.length) return [];
  const headers = parseCsvLine(lines[0]).map((header) => clampCellValue(header));
  const dataLines = lines.slice(1);
  assertRowCount(dataLines, 'CSV import');
  return dataLines.map((line) => {
    const cols = parseCsvLine(line);
    const row = Object.create(null);
    headers.forEach((header, index) => {
      row[header] = clampCellValue(cols[index]);
    });
    return row;
  });
}

function mapWorkbookRowsToLibrary(sheets) {
  const componentsSheet = Array.isArray(sheets.Components) ? sheets.Components : [];
  const categoriesSheet = Array.isArray(sheets.Categories) ? sheets.Categories : [];
  const iconsSheet = Array.isArray(sheets.Icons) ? sheets.Icons : [];
  const portsSheet = Array.isArray(sheets.Ports) ? sheets.Ports : [];
  const schemaSheet = Array.isArray(sheets.Schema) ? sheets.Schema : [];

  const portsBySubtype = Object.create(null);
  portsSheet.forEach((row) => {
    const subtype = String(row.subtype || row.component || row.componentSubtype || '').trim();
    if (!subtype) return;
    const value = Number(row.ports ?? row.portCount ?? row.count ?? row.value);
    if (Number.isFinite(value)) portsBySubtype[subtype] = value;
  });

  const schemaBySubtype = Object.create(null);
  schemaSheet.forEach((row) => {
    const subtype = String(row.subtype || row.component || row.componentSubtype || '').trim();
    if (!subtype) return;
    if (row.schema) {
      const parsed = parseJsonSafe(row.schema, null);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        schemaBySubtype[subtype] = Object.assign(Object.create(null), parsed);
        return;
      }
    }
    const fieldName = String(row.field || row.name || '').trim();
    if (!fieldName) return;
    const target = schemaBySubtype[subtype] || Object.create(null);
    target[fieldName] = {
      label: String(row.label || fieldName),
      type: String(row.type || 'string'),
      required: parseBoolean(row.required),
    };
    schemaBySubtype[subtype] = target;
  });

  const components = componentsSheet.map((row) => {
    const subtype = String(row.subtype || row.id || '').trim();
    const ports = Number(row.ports ?? row.portCount ?? portsBySubtype[subtype]);
    const explicitSchema = parseJsonSafe(row.schema, null);
    const schema = explicitSchema && typeof explicitSchema === 'object' && !Array.isArray(explicitSchema)
      ? explicitSchema
      : (schemaBySubtype[subtype] || {});
    return {
      subtype,
      label: String(row.label || subtype || '').trim(),
      category: String(row.category || '').trim(),
      icon: String(row.icon || row.iconKey || '').trim(),
      ports: Number.isFinite(ports) ? ports : NaN,
      schema,
    };
  }).filter((component) => component.subtype);

  const categories = categoriesSheet
    .map((row) => String(row.category || row.name || row.value || '').trim())
    .filter(Boolean);
  if (!categories.length) {
    components.forEach((component) => {
      if (component.category) categories.push(component.category);
    });
  }

  const icons = Object.create(null);
  iconsSheet.forEach((row) => {
    const key = String(row.icon || row.key || '').trim();
    const path = String(row.path || row.iconPath || '').trim();
    if (key && path) icons[key] = path;
  });

  if (components.length > IMPORT_LIMITS.maxComponents) {
    throw new Error(`Import has too many components. Maximum is ${IMPORT_LIMITS.maxComponents}.`);
  }
  return {
    categories: [...new Set(categories)],
    components,
    icons,
  };
}

async function parseLibraryImportFile(file) {
  const name = file.name.toLowerCase();
  if (name.endsWith('.json')) {
    assertImportFileSize(file);
    const obj = parseJsonSafe(await file.text(), null);
    if (!obj) throw new Error('Invalid JSON file.');
    return {
      version: obj.version || '',
      payload: {
        categories: Array.isArray(obj.categories) ? obj.categories : [],
        components: Array.isArray(obj.components) ? obj.components : Array.isArray(obj) ? obj : [],
        icons: obj && typeof obj.icons === 'object' && obj.icons ? obj.icons : {},
      },
    };
  }
  if (name.endsWith('.csv')) {
    assertImportFileSize(file);
    const rows = parseCsvRows(await file.text());
    return {
      version: '',
      payload: mapWorkbookRowsToLibrary({ Components: rows }),
    };
  }
  if (name.endsWith('.xlsx') || name.endsWith('.xls')) {
    assertImportFileSize(file);
    if (!globalThis.XLSX) {
      throw new Error('Spreadsheet parser unavailable. Please import JSON or CSV instead.');
    }
    const data = new Uint8Array(await file.arrayBuffer());
    const workbook = XLSX.read(data, { type: 'array' });
    if (workbook.SheetNames.length > IMPORT_LIMITS.maxWorkbookSheets) {
      throw new Error(`Workbook has too many sheets. Maximum is ${IMPORT_LIMITS.maxWorkbookSheets}.`);
    }
    const sheets = Object.create(null);
    workbook.SheetNames.forEach((sheetName) => {
      const sheet = workbook.Sheets[sheetName];
      const rows = XLSX.utils.sheet_to_json(sheet, { defval: '' });
      assertRowCount(rows, `Sheet "${sheetName}"`);
      sheets[sheetName] = rows.map((row) => Object.fromEntries(
        Object.entries(row).map(([key, value]) => [clampCellValue(key), clampCellValue(value)]),
      ));
    });
    const payload = mapWorkbookRowsToLibrary(sheets);
    if (!payload.components.length && !payload.categories.length && !Object.keys(payload.icons).length) {
      throw new Error('Workbook does not contain supported Components, Categories, or Icons data.');
    }
    return {
      version: '',
      payload,
    };
  }
  throw new Error('Unsupported file type. Use .xlsx, .xls, .csv, or .json.');
}

function mergeLibraryPayload(currentPayload, incomingPayload) {
  const categories = [...new Set([
    ...(Array.isArray(currentPayload.categories) ? currentPayload.categories : []),
    ...(Array.isArray(incomingPayload.categories) ? incomingPayload.categories : []),
  ])];
  const componentMap = new Map();
  (Array.isArray(currentPayload.components) ? currentPayload.components : []).forEach((component) => {
    if (component?.subtype) componentMap.set(component.subtype, component);
  });
  (Array.isArray(incomingPayload.components) ? incomingPayload.components : []).forEach((component) => {
    if (component?.subtype) componentMap.set(component.subtype, component);
  });
  return {
    categories,
    components: Array.from(componentMap.values()),
    icons: {
      ...(currentPayload.icons || {}),
      ...(incomingPayload.icons || {}),
    },
  };
}

async function downloadLibraryTemplateWorkbook() {
  if (!globalThis.XLSX) {
    await showAlertModal(
      'Template Export Unavailable',
      'Spreadsheet template generation needs XLSX runtime. Use JSON or CSV import for now.'
    );
    return;
  }
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet([{
    subtype: 'MCC',
    label: 'Motor Control Center',
    category: 'equipment',
    icon: 'icons/components/MCC.svg',
    ports: 2,
    schema: '{"voltage":{"label":"Voltage","type":"number"}}',
  }]), 'Components');
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet([
    { category: 'equipment' },
    { category: 'panel' },
  ]), 'Categories');
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet([
    { icon: 'icons/components/MCC.svg', path: 'icons/components/MCC.svg' },
  ]), 'Icons');
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet([
    { subtype: 'MCC', ports: 2 },
  ]), 'Ports');
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet([
    { subtype: 'MCC', schema: '{"voltage":{"label":"Voltage","type":"number"}}' },
  ]), 'Schema');
  XLSX.writeFile(workbook, 'library-template.xlsx');
}

// -------------------------------------------------------------------------
// File upload
// -------------------------------------------------------------------------
async function handleUpload(e) {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const parsed = await parseLibraryImportFile(file);
    const importMode = document.getElementById('library-import-mode').value;
    const nextPayload = importMode === 'merge'
      ? mergeLibraryPayload(getStructuredPayload(), parsed.payload)
      : parsed.payload;
    const validation = validateLibraryPayload(nextPayload);
    const hasErrors = validation.errors.some((item) => item.severity !== 'warning');
    if (hasErrors) {
      await showAlertModal('Invalid File', renderValidationErrors(validation.errors));
      return;
    }
    if (parsed.version) document.getElementById('library-version').value = parsed.version;
    hydrateStructuredState({
      categories: nextPayload.categories,
      components: nextPayload.components,
    }, nextPayload.icons);
    setStatus('pending', '⟳ Unsaved');
  } catch (error) {
    await showAlertModal('Invalid File', error?.message || 'Please select a valid library import file.');
  }
}

// -------------------------------------------------------------------------
// Cloud: explicit Save to Cloud
// -------------------------------------------------------------------------
async function handleCloudSave() {
  if (!authState()) {
    await showAlertModal('Not logged in', 'Please log in to save your library to the cloud.');
    return;
  }
  try {
    const { categories, components, icons } = readTypedLibrary();
    const isValid = await validateLibraryForPersistence({ categories, components, icons });
    if (!isValid) return;
    setStatus('pending', '⟳ Saving…');
    const saved = await saveLibraryToCloudWithConflictResolution({ categories, components, icons }, _cloudVersion || undefined);
    if (saved?.reloaded) {
      setStatus('synced', '☁ Synced');
      await showAlertModal('Cloud Version Loaded', 'Loaded the latest cloud version. Review it, then save again if needed.');
    } else if (saved && saved.saveError === undefined && !saved.validationErrors && !saved.conflict && !saved.cancelled) {
      _cloudVersion = saved.version;
      setStatus('synced', '☁ Synced');
      if (saved?.mergeCollisions?.length) {
        await showAlertModal(
          'Saved with Merge Collisions',
          `Saved merged data. Manual review is still needed for: ${saved.mergeCollisions.join(', ')}.`
        );
      } else {
        await showAlertModal('Saved to Cloud', 'Library saved to your cloud account.');
      }
    } else if (saved?.validationErrors?.length) {
      setStatus('local', '⚠ Validation failed');
      await showAlertModal('Cloud Validation Failed', renderValidationErrors(saved.validationErrors));
    } else if (saved?.cancelled) {
      setStatus('local', '⚠ Save cancelled');
    } else if (saved?.conflict) {
      setStatus('local', '⚠ Conflict unresolved');
      await showAlertModal('Conflict Unresolved', 'The cloud library changed and no resolution was applied.');
    } else {
      setStatus('offline', '⚠ Cloud save failed');
      await showAlertModal('Cloud Save Failed', saved?.saveError || 'Could not save to cloud. Check your connection or log in again.');
    }
  } catch (error) {
    await showAlertModal('Not Ready', error?.message || 'Please check the library text and try again.');
  }
}

// -------------------------------------------------------------------------
// Cloud: Load from Cloud
// -------------------------------------------------------------------------
async function handleCloudLoad() {
  if (!authState()) {
    await showAlertModal('Not logged in', 'Please log in to load your library from the cloud.');
    return;
  }
  setStatus('pending', '⟳ Loading…');
  try {
    const result = await cloudGet();
    if (!result || result.notFound) {
      setStatus('local', '☁ Not saved yet');
      await showAlertModal('No Cloud Library', 'No library has been saved to your cloud account yet.');
      return;
    }
    populateFromData(result.data);
    _cloudVersion = result.version;
    setStatus('synced', '☁ Synced');
    await showAlertModal('Loaded from Cloud', 'Library loaded from your cloud account.');
  } catch {
    setStatus('offline', '⚠ Offline');
    await showAlertModal('Load Failed', 'Could not load from cloud. Check your connection.');
  }
}

// -------------------------------------------------------------------------
// Cloud: Share Library
// -------------------------------------------------------------------------
async function handleCloudShare() {
  if (!authState()) {
    await showAlertModal('Not logged in', 'Please log in to share your library.');
    return;
  }
  try {
    const share = await cloudShare();
    if (!share?.token) {
      await showAlertModal('Share Failed', share?.shareError || 'Could not create a share link. Make sure your library is saved to the cloud first.');
      return;
    }
    const url = `${location.origin}/library.html?share=${encodeURIComponent(share.token)}`;
    const expires = new Date(share.expiresAt).toLocaleDateString();
    await showAlertModal(
      'Library Share Link',
      `Share this URL with your team (expires ${expires}):\n\n${url}`
    );
  } catch {
    await showAlertModal('Share Failed', 'An error occurred creating the share link.');
  }
}

// -------------------------------------------------------------------------
// Cloud: Load Shared Library
// -------------------------------------------------------------------------
async function handleCloudImport() {
  const input = prompt('Paste the share token or share URL:');
  if (!input) return;
  // Accept full URL or raw token
  let token = input.trim();
  try {
    const u = new URL(token);
    token = u.searchParams.get('share') || token;
  } catch {
    // not a URL — treat as raw token
  }
  setStatus('pending', '⟳ Loading shared…');
  try {
    const result = await cloudLoadShared(token);
    if (!result) {
      setStatus('local', '⚠ Not found');
      await showAlertModal('Not Found', 'The share link is invalid, expired, or revoked.');
      return;
    }
    populateFromData(result.data);
    _cloudVersion = null; // read-only; do not overwrite the sharer's version
    setStatus('local', 'Shared library');
    await showAlertModal('Library Loaded', 'Loaded the shared library. Use "Save to Cloud" or "Save" to keep it.');
  } catch {
    setStatus('offline', '⚠ Offline');
    await showAlertModal('Load Failed', 'Could not load the shared library. Check your connection.');
  }
}

function setTeamLibraryStatus(message) {
  document.getElementById('team-library-status').textContent = message || '';
}

function configureTeamLibraryControls() {
  const canPublish = authState()?.role === 'admin';
  document.getElementById('team-publish-btn').hidden = !canPublish;
  setTeamLibraryStatus(canPublish
    ? 'Admins can publish an immutable, approved team release. All signed-in users can load the latest release.'
    : 'Load the latest approved organization library. Only administrators can publish releases.');
}

async function requestTeamReleaseNotes() {
  let input = null;
  return openModal({
    title: 'Publish Team Library Release',
    description: 'Publishing creates an immutable organization-wide release. Include a concise approval or change note for the audit trail.',
    primaryText: 'Publish Release',
    secondaryText: 'Cancel',
    initialFocusSelector: '#team-release-notes',
    render(body) {
      const label = document.createElement('label');
      label.htmlFor = 'team-release-notes';
      label.textContent = 'Release notes (optional, 500 characters maximum)';
      input = document.createElement('textarea');
      input.id = 'team-release-notes';
      input.maxLength = 500;
      input.rows = 5;
      input.style.width = '100%';
      label.appendChild(input);
      body.appendChild(label);
    },
    onSubmit() {
      return { releaseNotes: input?.value.trim() || '' };
    },
  });
}

async function handleTeamLoad() {
  if (!authState()) {
    await showAlertModal('Not logged in', 'Please log in to load your organization library.');
    return;
  }
  setStatus('pending', '⟳ Loading team release…');
  try {
    const release = await teamLibraryGet();
    if (!release || release.notFound) {
      setStatus('local', 'Local');
      await showAlertModal('No Team Library', 'No approved organization library has been published yet.');
      return;
    }
    populateFromData(release.data);
    _teamLibraryVersion = release.version;
    setStatus('local', 'Team release loaded');
    const publishedOn = new Date(release.publishedAt).toLocaleString();
    setTeamLibraryStatus(`Loaded team release ${release.version} published by ${release.publishedBy} on ${publishedOn}.`);
    await showAlertModal('Team Library Loaded', 'The approved team library is now in the editor. Save it to your personal cloud library if you need a private copy.');
  } catch {
    setStatus('offline', '⚠ Team library unavailable');
    await showAlertModal('Load Failed', 'Could not load the team library. Check your connection and try again.');
  }
}

async function handleTeamPublish() {
  if (authState()?.role !== 'admin') {
    await showAlertModal('Administrator Required', 'Only administrators can publish an organization library release.');
    return;
  }
  try {
    const payload = readTypedLibrary();
    if (!await validateLibraryForPersistence(payload)) return;
    const releaseRequest = await requestTeamReleaseNotes();
    if (!releaseRequest) return;
    const current = await teamLibraryGet();
    const published = await teamLibraryPublish(payload, current?.version || _teamLibraryVersion || undefined, releaseRequest.releaseNotes);
    if (published?.conflict) {
      await showAlertModal('Team Release Changed', `Another release was published first${published.currentVersion ? ` (${published.currentVersion})` : ''}. Load it, review your edits, and publish again.`);
      return;
    }
    if (published?.validationErrors?.length) {
      await showAlertModal('Team Release Validation Failed', renderValidationErrors(published.validationErrors));
      return;
    }
    if (!published) {
      await showAlertModal('Publish Failed', 'Could not publish the team library release. Check your connection and try again.');
      return;
    }
    _teamLibraryVersion = published.version;
    setTeamLibraryStatus(`Team release ${published.version} ${published.unchanged ? 'was reviewed without changes' : 'published'}${published.releaseNotes ? `: ${published.releaseNotes}` : '.'}`);
    await showAlertModal(
      published.unchanged ? 'Team Release Unchanged' : 'Team Release Published',
      published.unchanged ? 'The approved library already matches these contents.' : 'The new approved library release is available to every signed-in user.',
    );
  } catch (error) {
    await showAlertModal('Not Ready', error?.message || 'Please check the library text and try again.');
  }
}

// -------------------------------------------------------------------------
// Auto-load shared library if ?share=<token> is in the URL
// -------------------------------------------------------------------------
async function maybeLoadShareFromUrl() {
  const params = new URLSearchParams(location.search);
  const shareToken = params.get('share');
  if (!shareToken) return false;
  setStatus('pending', '⟳ Loading shared…');
  try {
    const result = await cloudLoadShared(shareToken);
    if (!result) {
      setStatus('local', '⚠ Expired link');
      await showAlertModal('Expired Link', 'This share link is invalid, expired, or revoked.');
      return false;
    }
    populateFromData(result.data);
    _cloudVersion = null;
    setStatus('local', 'Shared library');
    return true;
  } catch {
    setStatus('offline', '⚠ Offline');
    return false;
  }
}

// -------------------------------------------------------------------------
// Manufacturer library helpers (unchanged)
// -------------------------------------------------------------------------
async function save(id, key) {
  const area = document.getElementById(id);
  try {
    const json = JSON.parse(area.value);
    setItem(key, json);
    await showAlertModal('Saved', 'Library saved successfully.');
  } catch {
    await showAlertModal('Invalid JSON', 'Please check your JSON syntax and try again.');
  }
}

function download(id, filename) {
  const area = document.getElementById(id);
  const blob = new Blob([area.value], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(a.href);
}

// -------------------------------------------------------------------------
// Governed protective-device inventory (read-only bundled TCC library)
// -------------------------------------------------------------------------
function appendInventoryCell(row, value, className = '') {
  const cell = document.createElement('td');
  if (className) cell.className = className;
  cell.textContent = value || '—';
  row.appendChild(cell);
  return cell;
}

function protectiveDeviceSearchText(entry) {
  return [entry.name, entry.vendor, entry.series, entry.catalogNumber, entry.tripUnitModel, entry.type]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

async function openProtectiveDeviceInventoryDetails(metadata) {
  const entry = await protectiveDeviceCatalog.loadDevice(metadata.id);
  if (!entry) {
    await showAlertModal('Device Unavailable', 'The selected protective-device record could not be loaded.');
    return;
  }
  const assessment = assessProtectiveDeviceLibraryEntry(entry);
  const curveCount = Array.isArray(entry.curve)
    ? entry.curve.length
    : Object.values(entry.curveProfiles || {}).reduce((count, profile) => (
      count + (Array.isArray(profile?.curve) ? profile.curve.length : 0)
    ), 0);
  await openModal({
    title: entry.name || entry.id,
    description: 'Full curve and rating data loaded on demand from the protective-device catalog.',
    primaryText: 'Close',
    secondaryText: null,
    render(body) {
      const details = document.createElement('dl');
      [
        ['Manufacturer', entry.vendor || entry.manufacturer],
        ['Catalog / trip unit', entry.catalogNumber || entry.tripUnitModel],
        ['Type', entry.type],
        ['Voltage class', entry.voltageClass],
        ['Evidence status', assessment.label],
        ['Curve points', String(curveCount)],
        ['Interrupt rating', Number.isFinite(entry.interruptRating) ? `${entry.interruptRating} kA` : ''],
      ].forEach(([term, value]) => {
        if (!value) return;
        const dt = document.createElement('dt');
        const dd = document.createElement('dd');
        dt.textContent = term;
        dd.textContent = value;
        details.append(dt, dd);
      });
      body.appendChild(details);
    },
  });
}

function renderProtectiveDeviceInventory() {
  const statusFilter = document.getElementById('protective-library-status-filter').value;
  const search = document.getElementById('protective-library-search').value.trim().toLowerCase();
  const body = document.getElementById('protective-library-body');
  const empty = document.getElementById('protective-library-empty');
  const summary = document.getElementById('protective-library-summary');
  const counts = summarizeProtectiveDeviceLibrary(protectiveDevices);
  const matchingRows = protectiveDevices
    .map(entry => ({ entry, assessment: assessProtectiveDeviceLibraryEntry(entry) }))
    .filter(({ entry, assessment }) => (
      (statusFilter === 'all' || assessment.status === statusFilter)
      && (!search || protectiveDeviceSearchText(entry).includes(search))
    ))
    .sort((left, right) => (
      String(left.entry.vendor || '').localeCompare(String(right.entry.vendor || ''))
      || String(left.entry.name || '').localeCompare(String(right.entry.name || ''))
    ));
  const rows = matchingRows.slice(0, PROTECTIVE_DEVICE_RENDER_LIMIT);

  const totalLabel = `${counts.total} bundled device${counts.total === 1 ? '' : 's'}`;
  const visibleLabel = matchingRows.length > PROTECTIVE_DEVICE_RENDER_LIMIT
    ? ` Showing the first ${PROTECTIVE_DEVICE_RENDER_LIMIT} of ${matchingRows.length} matches; refine the filters to see a specific device.`
    : ` Showing ${matchingRows.length} matching device${matchingRows.length === 1 ? '' : 's'}.`;
  summary.textContent = `${totalLabel}: ${counts.calculation_ready} calculation-ready, ${counts.source_verified} source-verified pending peer review, ${counts.standards_reference} standards-reference, and ${counts.screening} screening-only.${visibleLabel}`;

  const fragment = document.createDocumentFragment();
  rows.forEach(({ entry, assessment }) => {
    const row = document.createElement('tr');
    const nameCell = document.createElement('td');
    const detailButton = document.createElement('button');
    detailButton.type = 'button';
    detailButton.className = 'protective-library-device-button';
    detailButton.textContent = deviceLabel(entry);
    detailButton.addEventListener('click', () => openProtectiveDeviceInventoryDetails(entry));
    nameCell.appendChild(detailButton);
    row.appendChild(nameCell);
    appendInventoryCell(row, entry.vendor);
    appendInventoryCell(row, entry.type);
    appendInventoryCell(row, entry.catalogNumber || entry.tripUnitModel);
    const statusCell = document.createElement('td');
    const badge = document.createElement('span');
    badge.className = `protective-library-status protective-library-status-${assessment.status}`;
    badge.textContent = assessment.label;
    statusCell.appendChild(badge);
    row.appendChild(statusCell);
    fragment.appendChild(row);
  });
  body.replaceChildren(fragment);
  empty.hidden = matchingRows.length > 0;
}

// -------------------------------------------------------------------------
// Wire up events
// -------------------------------------------------------------------------
document.getElementById('component-save').addEventListener('click', saveComponents);
document.getElementById('component-download').addEventListener('click', downloadComponents);
document.getElementById('library-download-template').addEventListener('click', downloadLibraryTemplateWorkbook);
document.getElementById('library-upload').addEventListener('change', handleUpload);
document.getElementById('manufacturer-save').addEventListener('click', () => save('manufacturer-text', 'manufacturerDefaults'));
document.getElementById('manufacturer-download').addEventListener('click', () => download('manufacturer-text', 'manufacturerLibrary.json'));
document.getElementById('protective-library-status-filter').addEventListener('change', renderProtectiveDeviceInventory);
document.getElementById('protective-library-search').addEventListener('input', renderProtectiveDeviceInventory);
document.getElementById('cloud-save-btn').addEventListener('click', handleCloudSave);
document.getElementById('cloud-load-btn').addEventListener('click', handleCloudLoad);
document.getElementById('cloud-share-btn').addEventListener('click', handleCloudShare);
document.getElementById('cloud-import-btn').addEventListener('click', handleCloudImport);
document.getElementById('team-load-btn').addEventListener('click', handleTeamLoad);
document.getElementById('team-publish-btn').addEventListener('click', handleTeamPublish);
['component-text', 'icon-text'].forEach(id => document.getElementById(id).addEventListener('input', () => {
  syncStructuredFromTextareas();
  setStatus('pending', '⟳ Unsaved');
}));
document.getElementById('add-component-row').addEventListener('click', () => {
  structuredState.components.push({
    subtype: '',
    label: '',
    icon: '',
    schema: {},
  });
  renderStructuredEditors();
  setStatus('pending', '⟳ Unsaved');
});
document.getElementById('add-category-row').addEventListener('click', () => {
  structuredState.categories.push('');
  renderStructuredEditors();
  setStatus('pending', '⟳ Unsaved');
});
document.getElementById('add-icon-row').addEventListener('click', () => {
  let number = structuredState.iconRows.length + 1;
  while (structuredState.iconRows.some(row => row.key === `new-icon-${number}`)) number += 1;
  structuredState.iconRows.push({ key: `new-icon-${number}`, path: '' });
  renderStructuredEditors();
  setStatus('pending', '⟳ Unsaved');
});

document.getElementById('structured-library-editor').addEventListener('input', (event) => {
  const target = event.target;
  if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)) return;
  const index = Number(target.dataset.index);
  const kind = target.dataset.kind;
  if (kind === 'category') {
    structuredState.categories[index] = target.value.trim();
  }
  if (kind === 'component-subtype') structuredState.components[index].subtype = target.value.trim();
  if (kind === 'component-label') structuredState.components[index].label = target.value.trim();
  if (kind === 'component-category') {
    const category = target.value.trim();
    if (category) {
      structuredState.components[index].category = category;
    } else {
      delete structuredState.components[index].category;
    }
  }
  if (kind === 'component-icon') structuredState.components[index].icon = target.value.trim();
  if (kind === 'component-ports') {
    const value = target.value.trim();
    const component = structuredState.components[index];
    if (Array.isArray(component.ports)) placedPorts.set(component, component.ports);
    if (value === '') {
      if (placedPorts.has(component)) component.ports = placedPorts.get(component);
      else delete component.ports;
    } else {
      const parsed = Number(value);
      component.ports = Number.isFinite(parsed) ? parsed : value;
    }
  }
  if (kind === 'component-schema') {
    const parsed = parseJsonSafe(target.value, null);
    const component = structuredState.components[index];
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      component.schema = parsed;
      unreadSchemas.delete(component);
    } else {
      unreadSchemas.set(component, target.value);
    }
  }
  // The row stays the same row while its name is typed, so no other icon is touched.
  if (kind === 'icon-key') structuredState.iconRows[index].key = target.value.trim();
  if (kind === 'icon-path') structuredState.iconRows[index].path = target.value.trim();
  syncTextareasFromStructured();
  updateInlineHints();
  setStatus('pending', '⟳ Unsaved');
});

document.getElementById('structured-library-editor').addEventListener('click', (event) => {
  const target = event.target;
  if (!(target instanceof HTMLButtonElement)) return;
  const index = Number(target.dataset.index);
  const action = target.dataset.action;
  if (action === 'delete-component') structuredState.components.splice(index, 1);
  if (action === 'delete-category') structuredState.categories.splice(index, 1);
  if (action === 'delete-icon') structuredState.iconRows.splice(index, 1);
  if (action) {
    renderStructuredEditors();
    setStatus('pending', '⟳ Unsaved');
  }
});

// Configure authorization-dependent actions before network/catalog work so
// the controls do not wait behind the protective-device inventory.
configureTeamLibraryControls();

// Initial load: check URL for share token, otherwise normal load. Not awaited at
// module top level: in the bundle that would hold up the shared page shell.
// A failure surfaces as an unhandled rejection, which error reporting captures.
async function initialLoad() {
  const sharedLoaded = await maybeLoadShareFromUrl();
  if (!sharedLoaded) {
    await load();
  }
  protectiveDevices = await protectiveDeviceCatalog.loadIndex();
  renderProtectiveDeviceInventory();
}
initialLoad();
