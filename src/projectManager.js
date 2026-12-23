import { saveProject as dsSaveProject, loadProject as dsLoadProject, createNewProject as dsCreateNewProject, closeProject as dsCloseProject, getLastProjectImportError, saveScratchAsProject, scratch, exportProject, getStudies, importProject, deleteLocalProject, storeUnsavedStudies } from '../dataStore.mjs';
import { PROJECT_TEMPLATES } from './projectTemplates.js';
import {
  getProjectState,
  setProjectState,
  listSavedProjects as listSavedProjectsStorage,
  getAuthContextState,
  setAuthContextState,
  clearAuthContextState,
  getSavedProjectsError,
  writeSavedProject,
  renameSavedProject,
  readSavedProject,
  readProjectSessionValue,
  writeProjectSessionValue,
  removeProjectSessionValue,
  readAppSetting,
  writeAppSetting,
  readProjectSaveStatus,
  parseAppSettingObject,
  writeProjectSaveStatus,
  getProjectSaveStatusPresentation,
  captureProjectTransactionSnapshot,
  claimWorkingCopy,
  restoreProjectTransactionSnapshot,
  getOutOfDateTabMessage,
  getProjectNameFromOtherTab,
  watchSessionExpiry,
  whenProjectStorageSettled
} from '../projectStorage.js';
import { openModal, showAlertModal, ensureFieldAssistiveText } from './components/modal.js';
import { projectNameFromHash, resolveActiveProjectName } from './projectContext.js';
import { createImportableProjectSnapshot, isVersionedProjectSnapshot, resolveEmptyProjectPrompt, summarizeSavedProjectRecord } from './projectSnapshot.js';
import { mountProfileControl, signOutCurrentUser, updateAuthSessionControls } from './authProfileControl.js';
import {
  createAuthContextFromSupabaseSession,
  isSupabaseAuthContext,
  supabaseDeleteProject,
  supabaseListProjects,
  supabaseListProjectSummaries,
  supabaseLoadProjectRecord,
  supabaseRefreshSession,
  supabaseSaveProject
} from './supabaseBackend.js';
import { escapeHtml } from './htmlSafety.mjs';
import { describeProjectNameProblem } from './projectNameRule.mjs';
import { confirmLeaveOpenProject } from './unsavedProjectPrompt.js';
import { copyUnsavedStudies, restoreUnsavedStudies } from './unsavedStudies.mjs';
import { stashPageInputs } from './pageInputCarryOver.mjs';
import { STUDY_ROUTE_METADATA } from './components/studyLifecycleMetadata.js';

// Server revisions live beside the local snapshot they describe. Keeping the
// account with the token prevents a token from one signed-in user being reused
// after an account switch or by a different local project snapshot.
const SERVER_SYNC_METADATA_KEY = '__serverSync';
const SERVER_REVISION_SESSION_PREFIX = 'ctrServerRevision:';
const SERVER_REVISION_DEVICE_PREFIX = 'ctrServerRevisionDevice:';

function authAccountKey(auth) {
  return String(auth?.userId || auth?.user || auth?.email || '').trim();
}

function serverRevisionSessionKey(name, auth) {
  const account = authAccountKey(auth);
  return `${SERVER_REVISION_SESSION_PREFIX}${encodeURIComponent(account)}:${encodeURIComponent(name)}`;
}

function serverRevisionDeviceKey(name, auth) {
  const account = authAccountKey(auth);
  return `${SERVER_REVISION_DEVICE_PREFIX}${encodeURIComponent(account)}:${encodeURIComponent(name)}`;
}

function readServerRevision(name, auth) {
  const account = authAccountKey(auth);
  if (!account) return '';
  const key = serverRevisionSessionKey(name, auth);
  const matches = sync => sync?.account === account && sync?.project === name
    && typeof sync.version === 'string' && sync.version;
  const sync = readProjectSessionValue(key, null);
  if (matches(sync)) return sync.version;
  // The tab's copy is gone after a browser restart. The device copy keeps the
  // revision this device last synced, so a save after a restart is still
  // conditional instead of being refused as an unknown base.
  let stored = null;
  try { stored = parseAppSettingObject(readAppSetting(serverRevisionDeviceKey(name, auth))); } catch { stored = null; }
  return matches(stored) ? stored.version : '';
}

function persistServerRevision(name, auth, version) {
  const account = authAccountKey(auth);
  const key = serverRevisionSessionKey(name, auth);
  if (!account || typeof version !== 'string' || !version) {
    removeProjectSessionValue(key);
    if (account) {
      try { writeAppSetting(serverRevisionDeviceKey(name, auth), null); } catch (e) { console.warn('Server revision clear failed', e); }
    }
    return;
  }
  const sync = { account, project: name, version };
  writeProjectSessionValue(key, sync);
  try { writeAppSetting(serverRevisionDeviceKey(name, auth), JSON.stringify(sync)); } catch (e) { console.warn('Server revision save failed', e); }
  const record = readSavedProject(name);
  if (!record) return;
  writeSavedProject(name, {
    [SERVER_SYNC_METADATA_KEY]: { account, version }
  });
}

function listProjects() {
  return listSavedProjectsStorage();
}

function sortProjectNames(names) {
  return [...new Set(names.filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
}

async function listAvailableProjects() {
  const localProjects = listProjects();
  const auth = getAuthContext();
  if (!isSupabaseAuthContext(auth)) return localProjects;
  try {
    const cloudProjects = await supabaseListProjects(auth);
    return sortProjectNames([...localProjects, ...cloudProjects]);
  } catch (err) {
    console.warn('[projectManager] Supabase project list failed:', err?.message || err);
    return localProjects;
  }
}

function dispatchProjectSyncStatus({ label, state = 'local', detail = '' } = {}) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('ctr:project-sync-status', {
    detail: {
      label: label || 'Local',
      state,
      detail
    }
  }));
}

function mergeProjectSummaries(localSummaries, cloudSummaries) {
  const byName = new Map();
  const merge = summary => {
    const name = normalizeProjectName(summary?.name);
    if (!name) return;
    const existing = byName.get(name) || {
      name,
      source: '',
      sources: [],
      createdAt: null,
      updatedAt: null,
      counts: {
        equipment: 0,
        loads: 0,
        cables: 0,
        raceways: 0,
        oneLineComponents: 0
      }
    };
    const sources = new Set([...(existing.sources || []), ...(summary.sources || [summary.source]).filter(Boolean)]);
    const nextUpdated = summary.updatedAt || existing.updatedAt;
    const existingTime = existing.updatedAt ? Date.parse(existing.updatedAt) : 0;
    const nextTime = nextUpdated ? Date.parse(nextUpdated) : 0;
    byName.set(name, {
      ...existing,
      ...summary,
      name,
      sources: [...sources],
      source: sources.has('local') && sources.has('cloud') ? 'local+cloud' : [...sources][0] || 'local',
      createdAt: existing.createdAt || summary.createdAt || null,
      updatedAt: nextTime >= existingTime ? nextUpdated : existing.updatedAt,
      counts: {
        ...existing.counts,
        ...(summary.counts || {})
      }
    });
  };
  localSummaries.forEach(merge);
  cloudSummaries.forEach(merge);
  return [...byName.values()].sort((a, b) => {
    const aTime = a.updatedAt ? Date.parse(a.updatedAt) : 0;
    const bTime = b.updatedAt ? Date.parse(b.updatedAt) : 0;
    if (aTime !== bTime) return bTime - aTime;
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });
}

async function listProjectSummaries() {
  const localSummaries = listProjects().map(name => summarizeSavedProjectRecord(name, readSavedProject(name) || {}));
  const auth = getAuthContext();
  if (!isSupabaseAuthContext(auth)) return localSummaries;
  try {
    const cloudSummaries = await supabaseListProjectSummaries(auth);
    return mergeProjectSummaries(localSummaries, cloudSummaries);
  } catch (err) {
    console.warn('[projectManager] Supabase project summaries failed:', err?.message || err);
    return localSummaries;
  }
}

function normalizeProjectName(name) {
  return typeof name === 'string' ? name.trim() : '';
}

function currentProjectName() {
  const hashName = normalizeProjectName(currentProject());
  let storedProjectName = '';
  try {
    storedProjectName = normalizeProjectName(getProjectState()?.name);
  } catch (e) {
    console.warn('Failed to read active project name', e);
  }
  return resolveActiveProjectName(
    hashName,
    typeof window !== 'undefined' ? window.currentProjectId : '',
    storedProjectName
  );
}

function loadLocalProjectWithoutEnvelopeMetadata(name) {
  const record = readSavedProject(name);
  if (!record || !isVersionedProjectSnapshot(record)) return false;
  const snapshot = createImportableProjectSnapshot(record);
  if (!snapshot) return false;
  const releaseWorkingCopy = claimWorkingCopy();
  const takeScratchBack = scratch.putAside();
  const imported = Boolean(takeScratchBack) && importProject(snapshot);
  if (!imported) {
    takeScratchBack?.();
    releaseWorkingCopy();
  }
  if (imported) {
    applyProjectStateName(name);
    if (typeof window !== 'undefined') window.currentProjectId = name;
  }
  return imported;
}



function applyProjectStateName(name) {
  const trimmed = normalizeProjectName(name);
  if (!trimmed) return '';
  try {
    const state = getProjectState();
    if ((state.name || '') !== trimmed) {
      state.name = trimmed;
      setProjectState(state);
    }
  } catch (e) {
    // Non-critical: name will re-sync on next load — no user action needed
    console.warn('Project state update failed', e);
  }
  return trimmed;
}

function clearAuthContext() {
  clearAuthContextState();
  updateAuthSessionControls();
}

function formatProjectDate(value) {
  if (!value) return 'Not saved yet';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Not saved yet';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  });
}

function formatProjectSource(summary) {
  const sources = new Set(summary?.sources || [summary?.source].filter(Boolean));
  if (sources.has('local') && sources.has('cloud')) return 'Local + cloud';
  if (sources.has('cloud')) return 'Cloud';
  return 'Local';
}

function getAuthContext() {
  return getAuthContextState();
}

function validateProjectName(name, existingNames, { allowExisting = true, currentName = '' } = {}) {
  const trimmed = name.trim();
  const problem = describeProjectNameProblem(trimmed);
  if (problem) return problem;
  const lower = trimmed.toLowerCase();
  const currentLower = currentName.trim().toLowerCase();
  if (!allowExisting && existingNames.some(n => n.toLowerCase() === lower && n.toLowerCase() !== currentLower)) {
    return 'A project with that name already exists. Choose a different name or use Load Project.';
  }
  return '';
}

function currentProject() {
  return projectNameFromHash();
}

function setProjectHash(name) {
  location.hash = encodeURIComponent(name);
  globalThis.applyProjectHash?.();
}

async function promptProjectName({
  title,
  confirmLabel,
  message,
  initialValue = '',
  allowExisting = true,
  currentName = ''
} = {}) {
  if (typeof document === 'undefined') return '';
  const existing = listProjects();
  const inputId = `project-name-${Math.random().toString(36).slice(2)}`;
  let input;
  let inputAssistive;
  const result = await openModal({
    title: title || 'Project Name',
    description: message || (allowExisting ? 'Enter a project name. Existing projects with the same name will be overwritten.' : 'Enter a unique name for the project.'),
    primaryText: confirmLabel || 'Save',
    onSubmit() {
      const value = input.value.trim();
      const validation = validateProjectName(value, existing, { allowExisting, currentName });
      if (validation) {
        inputAssistive.setError(validation);
        input.focus();
        return false;
      }
      inputAssistive.setError('');
      return value;
    },
    render(container, controls) {
      const doc = container.ownerDocument;
      const form = doc.createElement('form');
      form.className = 'modal-form';
      const label = doc.createElement('label');
      label.setAttribute('for', inputId);
      label.textContent = 'Project name';
      input = doc.createElement('input');
      input.type = 'text';
      input.id = inputId;
      input.name = 'projectName';
      input.required = true;
      input.value = initialValue;
      input.autocomplete = 'off';
      input.spellcheck = false;
      if (controls.descriptionId) {
        input.setAttribute('aria-describedby', controls.descriptionId);
      }
      input.addEventListener('input', () => {
        const value = input.value.trim();
        const validation = validateProjectName(value, existing, { allowExisting, currentName });
        inputAssistive.setError(validation);
        controls.setPrimaryDisabled(!value);
      });
      input.addEventListener('change', () => {
        const value = input.value.trim();
        const validation = validateProjectName(value, existing, { allowExisting, currentName });
        inputAssistive.setError(validation);
      });
      label.appendChild(input);
      form.appendChild(label);
      inputAssistive = ensureFieldAssistiveText(input, {
        helperText: allowExisting
          ? 'Use a clear project name. Existing names will overwrite on save.'
          : 'Use a unique project name. Example: Building A - Phase 2.',
        errorClass: 'modal-error'
      });
      controls.registerForm(form);
      controls.setPrimaryDisabled(!initialValue.trim());
      controls.setInitialFocus(input);
      container.appendChild(form);
      return input;
    }
  });
  return typeof result === 'string' ? result.trim() : '';
}

async function promptLoadProject(projects) {
  if (typeof document === 'undefined') return projects[0] || '';
  if (!projects.length) {
    await showAlertModal('No Saved Projects', 'There are no saved projects to load yet. Save a project first.');
    return '';
  }
  let selected = projects[0] || '';
  const selectId = `project-select-${Math.random().toString(36).slice(2)}`;
  const result = await openModal({
    title: 'Load Project',
    description: 'Select a saved project to load.',
    primaryText: 'Load',
    onSubmit() {
      if (!selected) return false;
      return selected;
    },
    render(container, controls) {
      const doc = container.ownerDocument;
      const form = doc.createElement('form');
      form.className = 'modal-form';
      const label = doc.createElement('label');
      label.setAttribute('for', selectId);
      label.textContent = 'Saved projects';
      const select = doc.createElement('select');
      select.id = selectId;
      select.name = 'projectName';
      select.size = Math.min(6, Math.max(3, projects.length));
      select.className = 'modal-select';
      projects.forEach(name => {
        const option = doc.createElement('option');
        option.value = name;
        option.textContent = name;
        select.appendChild(option);
      });
      if (controls.descriptionId) {
        select.setAttribute('aria-describedby', controls.descriptionId);
      }
      select.value = selected;
      select.addEventListener('change', () => {
        selected = select.value;
        controls.setPrimaryDisabled(!selected);
      });
      select.addEventListener('dblclick', () => {
        if (select.value && controls.primaryBtn) {
          controls.primaryBtn.click();
        }
      });
      label.appendChild(select);
      form.appendChild(label);
      controls.registerForm(form);
      controls.setPrimaryDisabled(!selected);
      controls.setInitialFocus(select);
      container.appendChild(form);
      return select;
    }
  });
  return typeof result === 'string' ? result : '';
}

async function selectProjectTemplate() {
  // The selection lives outside render() so the modal's onSubmit option can
  // return it. Resolves to a PROJECT_TEMPLATES entry, or null for Blank/Skip.
  let chosen = null;
  return openModal({
    title: 'Choose a Project Template',
    primaryText: 'Use Template',
    secondaryText: 'Skip',
    defaultWidth: 'wide',
    onSubmit: () => chosen,
    render(body, controller) {
      controller.setPrimaryDisabled(true);

      const grid = document.createElement('div');
      grid.className = 'template-grid';

      const allOptions = [
        { id: 'blank', name: 'Blank', icon: '📄', description: 'Start with an empty project.' },
        ...PROJECT_TEMPLATES
      ];

      allOptions.forEach(tpl => {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'template-card';
        card.dataset.templateId = tpl.id;
        card.innerHTML = `
          <span class="template-card__icon" aria-hidden="true">${tpl.icon}</span>
          <span class="template-card__name">${tpl.name}</span>
          <span class="template-card__desc">${tpl.description}</span>
        `;
        card.addEventListener('click', () => {
          grid.querySelectorAll('.template-card').forEach(c => c.classList.remove('selected'));
          card.classList.add('selected');
          chosen = tpl.id === 'blank' ? null : PROJECT_TEMPLATES.find(t => t.id === tpl.id);
          controller.setPrimaryDisabled(false);
        });
        card.addEventListener('dblclick', () => {
          controller.close(chosen);
        });
        grid.appendChild(card);
      });

      body.appendChild(grid);
    }
  });
}

/**
 * A new project replaces the working copy. When something was typed with no
 * project open, ask whether it belongs in the new one.
 * @param {string} typed What there is, as in "12 cables and 3 loads".
 * @returns {Promise<'take'|'empty'|'cancel'>}
 */
async function askAboutScratchInNewProject(typed) {
  /** @type {'take'|'empty'|'cancel'} */
  let answer = 'cancel';
  await openModal({
    title: 'Start with what you typed?',
    description: `You typed ${typed} with no project open. Put them in the new project, or start empty. If you start empty, they stay in this browser and come back when you close the project.`,
    primaryText: 'Put them in',
    secondaryText: 'Cancel',
    onSubmit() {
      answer = 'take';
      return true;
    },
    render(container, controls) {
      const empty = container.ownerDocument.createElement('button');
      empty.type = 'button';
      empty.className = 'btn secondary-btn';
      empty.textContent = 'Start empty';
      empty.addEventListener('click', () => {
        answer = 'empty';
        controls.close(true);
      });
      controls.primaryBtn.before(empty);
      return controls.primaryBtn;
    }
  });
  return answer;
}

/**
 * Give what was typed with no project open a name, where it is: the page keeps
 * its rows, its results and what is typed in its fields.
 * @returns {Promise<string>} The project's name, or '' when it was cancelled or could not be stored.
 */
async function nameScratchWorkspace() {
  const name = normalizeProjectName(await promptProjectName({
    title: 'Save as a project',
    confirmLabel: 'Save',
    allowExisting: false,
    message: 'Everything you typed with no project open goes into this new project.'
  }));
  // Another tab may have opened a project while the dialog was open.
  if (!name || await reportOutOfDateTab('')) return '';
  const transaction = captureProjectTransactionSnapshot();
  const unsaved = copyUnsavedStudies();
  const saved = saveScratchAsProject(name, unsaved);
  if (saved && await whenProjectStorageSettled()) return name;
  if (saved) {
    restoreProjectTransactionSnapshot(transaction);
    window.currentProjectId = 'default';
    restoreUnsavedStudies(unsaved);
  }
  const reason = saved ? 'This browser could not store it.' : getLastProjectImportError();
  await showAlertModal('Project Not Saved', `${reason} What you typed is still here, not in a project.`.trim());
  return '';
}

/**
 * Save work kept from before a project was opened as a project of its own. The open project stays open.
 * @param {string} id From scratch.list().
 * @returns {Promise<string>} The new project's name, or ''.
 */
async function saveKeptScratch(id) {
  const name = normalizeProjectName(await promptProjectName({
    title: 'Save as a project',
    confirmLabel: 'Save',
    allowExisting: false,
    message: 'What you typed with no project open becomes a project of its own. The open project does not change.'
  }));
  if (!name) return '';
  if (!scratch.saveAs(id, name) || !(await whenProjectStorageSettled())) {
    await showAlertModal('Project Not Saved', 'This browser could not store it. What you typed is still kept in this browser.');
    return '';
  }
  writeProjectSaveStatus(name, { localSavedAt: new Date().toISOString() });
  return name;
}

async function closeProject() {
  const name = currentProjectName();
  if (!name || await reportOutOfDateTab('')) return false;
  if (!(await confirmLeaveOpenProject('close it'))) return false;
  if (!dsCloseProject()) {
    await showAlertModal('Project Not Closed', `Project "${name}" is still open. This browser could not store the change.`);
    return false;
  }
  await whenProjectStorageSettled();
  // The page still names the project in its address and shows its rows.
  history.replaceState(null, '', `${location.pathname}${location.search}`);
  location.reload();
  return true;
}

async function newProject() {
  const typed = scratch.describe();
  if (typed) {
    const answer = await askAboutScratchInNewProject(typed.text);
    if (answer === 'take') return saveProject({ skipManual: true });
    if (answer !== 'empty') return false;
  }
  if (!(await confirmLeaveOpenProject('create a new project'))) return false;
  const name = await promptProjectName({
    title: 'Create New Project',
    confirmLabel: 'Create',
    allowExisting: false,
    message: 'Choose a unique name for the new project.'
  });
  const trimmed = normalizeProjectName(name);
  if (!trimmed) return false;

  const template = await selectProjectTemplate();

  // Start from an empty project, not the open one renamed: the new project
  // must not inherit the open project's studies, settings or scenarios.
  const starter = template?.sections || {};
  const created = dsCreateNewProject(trimmed, {
    cables: starter.cables,
    trays: starter.raceways?.trays,
    conduits: starter.raceways?.conduits,
    ductbanks: starter.raceways?.ductbanks
  });
  if (!created) {
    await showAlertModal('Project Error', 'Failed to create new project storage. Please try again or reload the page.');
    return false;
  }
  setProjectHash(trimmed);
  location.reload();
  return true;
}

function renameProject(name) {
  // The rename stores the working copy, which another tab may have replaced.
  const outOfDate = getOutOfDateTabMessage();
  if (outOfDate) throw new Error(outOfDate);
  const trimmed = normalizeProjectName(name);
  if (!trimmed) throw new Error('Project name is required.');
  const current = currentProjectName();
  const existing = listProjects();
  const validation = validateProjectName(trimmed, existing, { allowExisting: false, currentName: current });
  if (validation) throw new Error(validation);
  if (!current) {
    // What was typed with no project open becomes a project under this name.
    if (!saveScratchAsProject(trimmed, copyUnsavedStudies())) throw new Error(getLastProjectImportError() || 'It could not be stored in this browser.');
    setProjectHash(trimmed);
    return trimmed;
  }
  if (trimmed !== current) {
    try {
      const record = exportProject();
      renameSavedProject(current, trimmed, record);
      // Keep the old cloud name until the renamed snapshot has been uploaded
      // successfully by the normal save flow. Deleting first would make a
      // reconnect or failed upload lose the only recoverable cloud copy.
    } catch (e) {
      console.error('Project rename persistence failed', e);
      throw e;
    }
  }
  setProjectHash(trimmed);
  applyProjectStateName(trimmed);
  return trimmed;
}

/**
 * Why the self-hosted server refused a request, in words the user can act on.
 * Ends the session here only when the server has ended it: a role that may
 * not save used to sign the user out.
 * @param {{status: number, json: () => Promise<any>}} res
 * @param {string} [name] The project the request was for.
 * @returns {Promise<string>}
 */
async function explainServerRefusal(res, name = '') {
  const body = await res.json().catch(() => ({}));
  const reason = typeof body?.error === 'string' ? body.error.trim() : '';
  if (res.status === 401 || (res.status === 403 && /csrf/i.test(reason))) {
    clearAuthContext();
    return 'You are no longer signed in. Sign in again.';
  }
  if (res.status === 403 && /^insufficient permissions\.?$/i.test(reason)) {
    return "Your account's role can view projects on this server but not change them. Ask an administrator to change your role.";
  }
  if (res.status === 400 && /^invalid project name\.?$/i.test(reason)) {
    return `The server cannot store a project named "${name}". ${describeProjectNameProblem(name) || 'Rename the project and save again.'}`;
  }
  if (reason) return reason;
  if (res.status === 413) return 'The project is larger than the server accepts.';
  if (res.status === 429) return 'The server received too many requests. Try again in a few minutes.';
  return `The server answered with error ${res.status}.`;
}

/** A request that got no usable answer. */
function describeRequestFailure(error) {
  // fetch() reports a failed connection as a TypeError.
  return error?.message && !(error instanceof TypeError) ? error.message : 'The server could not be reached.';
}

async function serverSaveProject(name, { baseVersion = '' } = {}) {
  const auth = getAuthContext();
  if (!auth) {
    return { attempted: false, ok: false };
  }
  if (isSupabaseAuthContext(auth)) {
    const result = await supabaseSaveProject(auth, name, exportProject(), { baseUpdatedAt: baseVersion });
    if (result?.conflict) {
      return {
        attempted: true,
        ok: false,
        conflict: true,
        currentVersion: result.currentUpdatedAt || null,
      };
    }
    persistServerRevision(name, auth, result?.updatedAt || '');
    return { attempted: true, ok: true, conflict: false };
  }
  const payload = {
    data: exportProject(),
    baseVersion: baseVersion || undefined,
  };
  const res = await fetch(`/projects/${encodeURIComponent(name)}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRF-Token': auth.csrfToken
    },
    body: JSON.stringify(payload)
  });
  if (res.status === 409) {
    const conflict = await res.json().catch(() => ({}));
    return {
      attempted: true,
      ok: false,
      conflict: true,
      currentVersion: conflict.currentVersion || null,
    };
  }
  if (res.ok) {
    const result = await res.json().catch(() => ({}));
    if (result.version) persistServerRevision(name, auth, result.version);
    return { attempted: true, ok: true, conflict: false };
  }
  return { attempted: true, ok: false, conflict: false, error: await explainServerRefusal(res, name) };
}

function captureActiveProject() {
  let stateName = '';
  try { stateName = getProjectState()?.name || ''; } catch (e) { console.warn('Failed to read active project name', e); }
  return {
    hash: typeof location !== 'undefined' ? location.hash : '',
    stateName,
    currentProjectId: typeof window !== 'undefined' ? window.currentProjectId : undefined
  };
}

/**
 * Put back the project name, id and (optionally) URL hash an open changed
 * before its import failed, so the next Save does not write the still-loaded
 * project under the name that failed to open.
 */
function restoreActiveProject(previous, { hash = true } = {}) {
  if (!previous) return;
  try {
    const state = getProjectState();
    if ((state.name || '') !== previous.stateName) {
      state.name = previous.stateName;
      setProjectState(state);
    }
  } catch (e) {
    console.warn('Project state restore failed', e);
  }
  if (typeof window !== 'undefined') window.currentProjectId = previous.currentProjectId;
  if (hash && typeof location !== 'undefined' && location.hash !== previous.hash) {
    location.hash = previous.hash;
    globalThis.applyProjectHash?.();
  }
}

function latestTime(...values) {
  const times = values
    .map(value => (typeof value === 'string' && value ? Date.parse(value) : Number.NaN))
    .filter(Number.isFinite);
  return times.length ? Math.max(...times) : Number.NaN;
}

/**
 * A short fingerprint of a saved project record's contents, leaving out its
 * save and sync metadata (the `__`-prefixed keys), so a copy that was saved again without changes (for example
 * by a page saving on load) still matches the copy that was last synced.
 * @param {string} name
 * @returns {string}
 */
function savedRecordFingerprint(name) {
  let record = null;
  try { record = readSavedProject(name); } catch { record = null; }
  if (!record || typeof record !== 'object') return '';
  const contents = Object.fromEntries(Object.entries(record).filter(([key]) => !key.startsWith('__')));
  const text = stableStringify(contents);
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${text.length}:${hash.toString(16)}`;
}

/** @param {unknown} value */
function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableStringify(/** @type {any} */ (value)[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/**
 * Report whether this device's saved copy of `name` holds changes the cloud
 * or server copy does not have: it was saved locally after its last sync
 * (for example "saved locally, server sync failed"), or, with no sync
 * recorded, it is newer than the cloud copy. Returns null when opening the
 * cloud copy loses nothing.
 * @param {string} name
 * @param {string} [cloudUpdatedAt]
 * @returns {{ localSavedAt: string } | null}
 */
function describeUnsyncedLocalCopy(name, cloudUpdatedAt = '') {
  let record = null;
  try { record = readSavedProject(name); } catch { record = null; }
  if (!record) return null;
  const status = readProjectSaveStatus(name);
  // The saved copy is exactly what was last synced: opening the cloud copy
  // loses nothing, however often the copy was re-saved since.
  if (status.cloudFingerprint && status.cloudFingerprint === savedRecordFingerprint(name)) return null;
  const localTime = latestTime(status.localSavedAt, record.__meta?.updatedAt);
  const localSavedAt = Number.isFinite(localTime) ? new Date(localTime).toISOString() : '';
  const syncedTime = latestTime(status.cloudSavedAt);
  if (Number.isFinite(syncedTime)) {
    return Number.isFinite(localTime) && localTime > syncedTime ? { localSavedAt } : null;
  }
  const cloudTime = latestTime(cloudUpdatedAt);
  if (Number.isFinite(cloudTime) && Number.isFinite(localTime) && localTime <= cloudTime) return null;
  return { localSavedAt };
}

async function confirmReplaceLocalCopy({ name, localSavedAt, cloudUpdatedAt, source }) {
  const cloudLabel = cloudUpdatedAt ? ` (saved ${formatProjectDate(cloudUpdatedAt)})` : '';
  const result = await openModal({
    title: `Replace this device's copy of "${name}"?`,
    message: `This device has changes to "${name}" saved ${formatProjectDate(localSavedAt)} that are not in the ${source} copy${cloudLabel}. `
      + `Use the ${source} copy and discard this device's changes, or keep this device's copy. `
      + `If you keep it, your next Save replaces the ${source} copy.`,
    primaryText: `Use ${source} copy`,
    secondaryText: "Keep this device's copy",
    onSubmit: () => true
  });
  return result === true;
}

/**
 * Open a project from the signed-in account's cloud (Supabase) or server.
 * Asks before the cloud copy replaces a local copy with unsynced changes.
 * @returns {Promise<boolean|undefined>} true once a copy is open.
 */
async function serverLoadProject(name, { confirmReplaceLocal = confirmReplaceLocalCopy } = {}) {
  const auth = getAuthContext();
  if (!auth) return false;
  let data;
  let version = '';
  let cloudUpdatedAt = '';
  let source = 'server';
  if (isSupabaseAuthContext(auth)) {
    const record = await supabaseLoadProjectRecord(auth, name);
    if (!record) return false;
    ({ data } = record);
    version = record.updatedAt || '';
    cloudUpdatedAt = version;
    source = 'cloud';
  } else {
    const res = await fetch(`/projects/${encodeURIComponent(name)}`, {
      headers: {
        'X-CSRF-Token': auth.csrfToken
      }
    });
    if (!res.ok) {
      const reason = await explainServerRefusal(res, name);
      if (res.status !== 404) console.warn(`[projectManager] "${name}" was not opened from the server: ${reason}`);
      return false;
    }
    const payload = await res.json();
    ({ data } = payload);
    version = typeof payload.version === 'string' ? payload.version : '';
    cloudUpdatedAt = typeof payload.updatedAt === 'string' ? payload.updatedAt : '';
  }
  const unsynced = describeUnsyncedLocalCopy(name, cloudUpdatedAt);
  if (unsynced) {
    // When the cloud copy is still the version this device last synced, the
    // local copy is that version plus this device's changes: keeping it loses
    // nothing on either side, so there is nothing to ask.
    const base = readServerRevision(name, auth);
    const cloudUnchanged = Boolean(base && version && base === version);
    const useCloud = cloudUnchanged ? false : await confirmReplaceLocal({ name, source, cloudUpdatedAt, ...unsynced });
    if (!useCloud) {
      // Keep this device's copy. Its base becomes the cloud version the user
      // was shown, so the next Save replaces exactly that version and still
      // reports a conflict if the cloud copy changes again.
      const keptLocal = dsLoadProject(name) || loadLocalProjectWithoutEnvelopeMetadata(name);
      if (keptLocal) persistServerRevision(name, auth, version);
      return keptLocal;
    }
  }
  // importProject needs the target project named first; put the previous
  // name back if the import is refused (for example a newer schema).
  const releaseWorkingCopy = claimWorkingCopy();
  const takeScratchBack = scratch.putAside();
  if (!takeScratchBack) {
    releaseWorkingCopy();
    return false;
  }
  const previous = captureActiveProject();
  applyProjectStateName(name);
  if (typeof window !== 'undefined') window.currentProjectId = name;
  const imported = importProject(data, { sameProject: normalizeProjectName(previous.stateName) === name });
  if (!imported) {
    restoreActiveProject(previous, { hash: false });
    takeScratchBack();
    releaseWorkingCopy();
    return false;
  }
  // The local snapshot and its revision are committed together so a reload
  // or navigation retains the optimistic-concurrency base.
  const localSaved = dsSaveProject(name);
  if (!localSaved) {
    const message = `Project "${name}" could not be saved locally. Your previous saved copy was preserved.`;
    dispatchProjectSyncStatus({ label: 'Save failed', state: 'error', detail: message });
    await showAlertModal('Save Failed', message);
    return;
  }
  persistServerRevision(name, auth, version);
  const syncedAt = new Date().toISOString();
  writeProjectSaveStatus(name, { localSavedAt: syncedAt, cloudSavedAt: syncedAt, cloudFingerprint: savedRecordFingerprint(name) });
  return true;
}

/** Tell the user why nothing was saved or renamed in a tab that is out of date. */
async function reportOutOfDateTab(name) {
  const message = getOutOfDateTabMessage();
  if (!message) return false;
  await showAlertModal('Save Failed', `${message}${name ? ` Your saved copy of "${name}" was not changed.` : ''}`);
  return true;
}

async function saveProject(options = {}) {
  const { skipManual = false } = options || {};
  // Before the backup file is written: it would get the other tab's project.
  if (await reportOutOfDateTab(currentProjectName())) return;
  let name = currentProjectName();
  // The backup file is for a project; work without one gets its name first.
  if (!skipManual && name) {
    const manualSaver = globalThis.manualSaveProject;
    if (typeof manualSaver === 'function') {
      let manualResult;
      try {
        manualResult = await manualSaver();
      } catch (err) {
        console.error(err);
        manualResult = null;
      }
      if (manualResult === false) {
        return;
      }
    }
  }
  if (!name) name = await nameScratchWorkspace();
  if (!name) return;
  // Another tab may have opened a project while the dialogs above were open.
  if (await reportOutOfDateTab(name)) return;
  setProjectHash(name);
  applyProjectStateName(name);
  // Save locally and attempt server sync if logged in
  const auth = getAuthContext();
  const baseVersion = readServerRevision(name, auth);
  const localSaved = dsSaveProject(name);
  if (!localSaved) {
    const message = `Project "${name}" could not be saved locally. Your previous saved copy was preserved.`;
    dispatchProjectSyncStatus({ label: 'Save failed', state: 'error', detail: message });
    await showAlertModal('Save Failed', message);
    return;
  }
  const storageError = getSavedProjectsError();
  let serverResult = { attempted: false, ok: false };
  let serverError = null;
  try {
    serverResult = await serverSaveProject(name, { baseVersion });
  } catch (e) {
    console.error(e);
    serverError = e;
  }
  const { attempted, ok, conflict } = serverResult;
  if (storageError) {
    const baseMessage = storageError.message || 'Saved projects could not be updated. Clear saved data in Settings and try again.';
    let detail;
    if (!attempted) {
      detail = 'The project was saved locally, but not uploaded to the server.';
    } else if (ok) {
      detail = 'The project was uploaded to the server, but the local copy could not be updated.';
    } else {
      detail = 'The project was not uploaded to the server.';
    }
    await showAlertModal('Save Failed', `${baseMessage} ${detail}`.trim());
    return;
  }
  let message;
  if (conflict) {
    writeProjectSaveStatus(name, { localSavedAt: new Date().toISOString() });
    const syncTarget = isSupabaseAuthContext(auth) ? 'cloud' : 'server';
    message = `Project "${name}" was saved locally, but the ${syncTarget} copy was changed elsewhere and was not overwritten. Open the project again to choose which copy to keep.`;
    dispatchProjectSyncStatus({
      ...getProjectSaveStatusPresentation(name),
      state: 'error',
      detail: `${message} ${getProjectSaveStatusPresentation(name).detail}`
    });
    await showAlertModal('Server Save Conflict', message);
    return;
  }
  if (serverError || (attempted && !ok)) {
    message = `Project "${name}" saved locally. Server sync failed. ${serverResult.error || describeRequestFailure(serverError)}`;
    const savedAt = new Date().toISOString();
    writeProjectSaveStatus(name, { localSavedAt: savedAt });
    dispatchProjectSyncStatus({
      ...getProjectSaveStatusPresentation(name),
      state: 'error',
      detail: `${message} ${getProjectSaveStatusPresentation(name).detail}`
    });
  } else if (!attempted) {
    message = `Project "${name}" saved locally.`;
    const savedAt = new Date().toISOString();
    writeProjectSaveStatus(name, { localSavedAt: savedAt });
    dispatchProjectSyncStatus({
      ...getProjectSaveStatusPresentation(name),
      detail: `${message} ${getProjectSaveStatusPresentation(name).detail}`
    });
  } else {
    message = `Project "${name}" successfully saved.`;
    const savedAt = new Date().toISOString();
    writeProjectSaveStatus(name, { localSavedAt: savedAt, cloudSavedAt: savedAt, cloudFingerprint: savedRecordFingerprint(name) });
    // The cloud chip reports server sync on its own; the local chip carries
    // the saved-at time.
    dispatchProjectSyncStatus({
      label: 'Synced',
      state: 'saved',
      detail: `${message} ${getProjectSaveStatusPresentation(name).detail}`
    });
  }
  await showAlertModal('Project Saved', message);
  return true;
}

/** How the unsaved-changes question describes opening `name`. */
function openingAction(name) {
  return name === currentProjectName() ? 'reload its saved version' : `open "${name}"`;
}

async function loadProject() {
  const projects = await listAvailableProjects();
  const storageError = getSavedProjectsError();
  if (storageError) {
    const message = storageError.message || 'Saved projects could not be read. Clear saved data in Settings and try again.';
    await showAlertModal('Saved Projects Unavailable', message);
    return;
  }
  const name = await promptLoadProject(projects);
  if (!name) return;
  if (!(await confirmLeaveOpenProject(openingAction(name)))) return;
  const previous = captureActiveProject();
  setProjectHash(name);
  let loaded = false;
  try { loaded = await serverLoadProject(name); } catch (e) { console.error(e); }
  if (!loaded) {
    persistServerRevision(name, getAuthContext(), '');
    let stored = dsLoadProject(name);
    // A synced local snapshot is a storage envelope. If an older loader sees
    // its __serverSync metadata as project data, retry with the interchange
    // payload after stripping envelope keys so offline recovery still works.
    if (!stored) stored = loadLocalProjectWithoutEnvelopeMetadata(name);
    const postLoadError = getSavedProjectsError();
    if (postLoadError) {
      const message = postLoadError.message || 'Saved projects could not be read. Clear saved data in Settings and try again.';
      restoreActiveProject(previous);
      await showAlertModal('Saved Project Migration Failed', message);
      return;
    }
    loaded = stored;
  }
  if (!loaded) {
    restoreActiveProject(previous);
    await showAlertModal('Project Not Found', `Project "${name}" could not be loaded from local storage.`);
    return;
  }
  applyProjectStateName(name);
  location.reload();
}

/**
 * Ask which project a result worked out with no project open goes into.
 * @param {string[]} existing Projects the user can add it to.
 * @param {string} [typed] What else was typed with no project open, as in "3 cables". A new project gets it too.
 * @returns {Promise<{name: string, isNew: boolean}|null>} null when cancelled.
 */
async function promptResultProject(existing, typed = '') {
  let choice = null;
  let readChoice = () => null;
  await openModal({
    title: 'Save to a project',
    description: `The result and what you entered are saved in the project, and it opens on this page.${typed
      ? ` A new project also gets the ${typed} you typed with no project open. If you choose a project you have, they stay in this browser.` : ''}`,
    primaryText: 'Save',
    onSubmit() {
      choice = readChoice();
      return choice !== null;
    },
    render(container, controls) {
      const doc = container.ownerDocument;
      const form = doc.createElement('form');
      form.className = 'modal-form';
      const field = (labelText, control, id) => {
        const label = doc.createElement('label');
        label.setAttribute('for', id);
        label.textContent = labelText;
        control.id = id;
        label.appendChild(control);
        return label;
      };
      const nameInput = doc.createElement('input');
      nameInput.type = 'text';
      nameInput.name = 'projectName';
      nameInput.autocomplete = 'off';
      nameInput.spellcheck = false;
      const nameLabel = field(existing.length ? 'New project name' : 'Project name', nameInput, 'save-result-new-name');
      const select = doc.createElement('select');
      select.name = 'existingProject';
      existing.forEach(name => {
        const option = doc.createElement('option');
        option.value = name;
        option.textContent = name;
        select.appendChild(option);
      });
      const selectLabel = field('Project', select, 'save-result-existing');
      let target = null;
      if (existing.length) {
        target = doc.createElement('select');
        target.name = 'saveTarget';
        [['new', 'A new project'], ['existing', 'A project I already have']].forEach(([value, text]) => {
          const option = doc.createElement('option');
          option.value = value;
          option.textContent = text;
          target.appendChild(option);
        });
        form.appendChild(field('Save in', target, 'save-result-target'));
        form.appendChild(selectLabel);
      }
      form.appendChild(nameLabel);
      container.appendChild(form);
      const assistive = ensureFieldAssistiveText(nameInput, {
        helperText: 'Example: Building A - Phase 2.',
        errorClass: 'modal-error'
      });
      const isNew = () => !target || target.value === 'new';
      const nameProblem = () => validateProjectName(nameInput.value, existing, { allowExisting: false });
      const refresh = () => {
        nameLabel.style.display = isNew() ? '' : 'none';
        selectLabel.style.display = isNew() ? 'none' : '';
        controls.setPrimaryDisabled(isNew() && !nameInput.value.trim());
      };
      target?.addEventListener('change', refresh);
      nameInput.addEventListener('input', () => {
        assistive?.setError(nameInput.value.trim() ? nameProblem() : '');
        refresh();
      });
      readChoice = () => {
        if (!isNew()) return select.value ? { name: select.value, isNew: false } : null;
        const problem = nameProblem();
        assistive?.setError(problem);
        if (problem) {
          nameInput.focus();
          return null;
        }
        return { name: nameInput.value.trim(), isNew: true };
      };
      controls.registerForm(form);
      controls.setInitialFocus(target || nameInput);
      refresh();
      return target || nameInput;
    }
  });
  return choice;
}

/** Names of the unsaved studies `saved` already holds a different result for. */
function replacedStudyNames(saved, unsaved) {
  return Object.keys(unsaved)
    .filter(studyKey => saved?.[studyKey] !== undefined && JSON.stringify(saved[studyKey]) !== JSON.stringify(unsaved[studyKey]))
    .map(studyKey => STUDY_ROUTE_METADATA.find(route => route.resultKeys.includes(studyKey))?.label || studyKey)
    .filter((label, index, labels) => labels.indexOf(label) === index);
}

async function confirmReplaceResults(projectName, studyNames) {
  if (!studyNames.length) return true;
  const list = studyNames.join(' and ');
  const answer = await openModal({
    title: `Replace the saved ${list} result?`,
    description: `Project "${projectName}" already has a saved ${list} result. Saving puts the result from this page in its place.`,
    primaryText: 'Replace',
    onSubmit: () => true
  });
  return answer === true;
}

/** Put the saved copy of `name`, from the account or this browser, in the working copy. */
async function openSavedCopy(name) {
  let loaded = false;
  try { loaded = await serverLoadProject(name); } catch (e) { console.error(e); }
  if (!loaded) {
    persistServerRevision(name, getAuthContext(), '');
    loaded = dsLoadProject(name) || loadLocalProjectWithoutEnvelopeMetadata(name);
  }
  if (loaded) applyProjectStateName(name);
  return loaded === true;
}

/**
 * Save the results this page worked out with no project open. The project is
 * opened, given the results and saved in one step, and only then does the page
 * reload in it, so a cancel or a failure on the way changes nothing.
 * @param {{page: string, fields: object[]}} pageInputs What the user typed, to fill in again after the reload.
 * @param {{chooseProject?: typeof promptResultProject, confirmReplace?: typeof confirmReplaceResults}} [prompts]
 * @returns {Promise<boolean>} Whether the results were saved.
 */
async function saveUnsavedStudies(pageInputs, { chooseProject = promptResultProject, confirmReplace = confirmReplaceResults } = {}) {
  const unsaved = copyUnsavedStudies();
  const studyKeys = Object.keys(unsaved.studies);
  if (!studyKeys.length) return false;
  const typed = scratch.describe();
  const choice = await chooseProject(sortProjectNames(await listAvailableProjects()), typed?.text);
  if (!choice) return false;
  const { name, isNew } = choice;
  let replaceConfirmed = false;
  if (!isNew) {
    const names = replacedStudyNames(readSavedProject(name)?.settings?.studyResults, unsaved.studies);
    if (!(await confirmReplace(name, names))) return false;
    replaceConfirmed = names.length > 0;
  }
  const takesScratch = isNew && typed !== null;
  if (!takesScratch && !(await confirmLeaveOpenProject(isNew ? 'create a new project' : openingAction(name)))) return false;

  const unitsInUse = () => getProjectState()?.settings?.units || 'imperial';
  const typedUnits = unitsInUse();
  const previousProjectId = window.currentProjectId;
  const transaction = captureProjectTransactionSnapshot();
  const releaseWorkingCopy = claimWorkingCopy();
  const putBack = () => {
    restoreProjectTransactionSnapshot(transaction);
    releaseWorkingCopy();
    window.currentProjectId = previousProjectId;
    restoreUnsavedStudies(unsaved);
  };
  let problem = '';
  try {
    // The rows typed with no project open are what the result was worked out from.
    const opened = takesScratch ? saveScratchAsProject(name) : isNew ? dsCreateNewProject(name) : await openSavedCopy(name);
    if (!opened) problem = `Project "${name}" could not be ${isNew ? 'created' : 'opened'}.`;
    // The account's copy can hold a result this browser's copy does not.
    else if (!takesScratch && !replaceConfirmed && !(await confirmReplace(name, replacedStudyNames(getStudies(), unsaved.studies)))) {
      putBack();
      return false;
    } else {
      // A new project starts in feet and inches, whatever the numbers were typed in.
      if (isNew && unitsInUse() !== typedUnits) {
        const state = getProjectState();
        setProjectState({ ...state, settings: { ...state.settings, units: typedUnits } }, { captureUndo: false });
      }
      if (!storeUnsavedStudies(unsaved) || !dsSaveProject(name)) problem = `The result could not be stored in project "${name}".`;
    }
  } catch (error) {
    console.error('Saving the result to a project failed', error);
    problem = `The result could not be stored in project "${name}".`;
  }
  if (problem) {
    putBack();
    await showAlertModal('Result Not Saved', `${problem} The result is still on this page.`);
    return false;
  }
  writeProjectSaveStatus(name, { localSavedAt: new Date().toISOString() });
  // In a project with the other units the page converts its saved inputs itself.
  const fields = unitsInUse() === typedUnits ? pageInputs.fields : [];
  stashPageInputs({ ...pageInputs, fields, project: name, studyKeys });
  setProjectHash(name);
  location.reload();
  return true;
}

async function openProjectByName(name) {
  const trimmed = normalizeProjectName(name);
  if (!trimmed) return false;
  if (!(await confirmLeaveOpenProject(openingAction(trimmed)))) return false;
  const previous = captureActiveProject();
  setProjectHash(trimmed);
  let loaded = false;
  try { loaded = await serverLoadProject(trimmed); } catch (e) { console.error(e); }
  if (!loaded) {
    persistServerRevision(trimmed, getAuthContext(), '');
    loaded = dsLoadProject(trimmed);
    if (!loaded) loaded = loadLocalProjectWithoutEnvelopeMetadata(trimmed);
  }
  if (!loaded) {
    restoreActiveProject(previous);
    await showAlertModal('Project Not Found', `Project "${trimmed}" could not be loaded from your saved projects.`);
    return false;
  }
  applyProjectStateName(trimmed);
  location.reload();
  return true;
}

async function deleteProject(name) {
  const trimmed = normalizeProjectName(name);
  if (!trimmed) return false;
  if (normalizeProjectName(getProjectNameFromOtherTab()) === trimmed) {
    await showAlertModal('Delete Failed', `Project "${trimmed}" is open in another tab. Reload this tab, then delete it.`);
    return false;
  }
  const isOpen = normalizeProjectName(getProjectState()?.name) === trimmed;
  const confirmed = typeof window === 'undefined' || typeof window.confirm !== 'function'
    ? true
    : window.confirm(isOpen
      ? `Delete "${trimmed}"? It is the project you have open, so it also closes and its data is cleared from this browser. This cannot be undone.`
      : `Delete "${trimmed}" from your saved projects? This cannot be undone.`);
  if (!confirmed) return false;
  let cloudFailed = false;
  try {
    if (!deleteLocalProject(trimmed)) throw new Error('It is open in another tab.');
    if (!(await whenProjectStorageSettled())) {
      await showAlertModal('Delete Failed', `Project "${trimmed}" was not deleted. This browser could not store the change.`);
      // This page no longer shows what is stored.
      location.reload();
      return false;
    }
  } catch (err) {
    await showAlertModal('Delete Failed', `Project "${trimmed}" was not deleted. ${err?.message || ''}`.trim());
    return false;
  }
  const auth = getAuthContext();
  // The local snapshot is already gone, so its per-account revision token is
  // no longer valid regardless of whether the cloud delete is available.
  persistServerRevision(trimmed, auth, '');
  if (isSupabaseAuthContext(auth)) {
    try {
      await supabaseDeleteProject(auth, trimmed);
    } catch (err) {
      cloudFailed = true;
      console.warn('[projectManager] Supabase project delete failed:', err?.message || err);
    }
  }
  await showAlertModal(
    cloudFailed ? 'Local Project Deleted' : 'Project Deleted',
    cloudFailed
      ? `Project "${trimmed}" was deleted locally, but cloud deletion failed. Try again after reconnecting.`
      : `Project "${trimmed}" was deleted.`
  );
  if (isOpen) {
    // The page still names the project in its address and may show its rows.
    history.replaceState(null, '', `${location.pathname}${location.search}`);
    location.reload();
  }
  return true;
}

function currentProjectSummary() {
  const state = getProjectState();
  const settings = state.settings && typeof state.settings === 'object' ? state.settings : {};
  const { name, counts } = summarizeSavedProjectRecord(
    currentProjectName() || normalizeProjectName(state.name) || 'Untitled Project',
    {
      equipment: settings.equipment,
      loads: settings.loadList,
      cables: state.cables,
      trays: state.trays,
      conduits: state.conduits,
      ductbanks: state.ductbanks,
      oneLine: settings.oneLineDiagram
    }
  );
  return { name, counts };
}

function renderProjectEmptyState(container) {
  const current = currentProjectSummary();
  const prompt = resolveEmptyProjectPrompt(current.counts, { typedWithoutProject: scratch.describe() !== null });
  container.dataset.emptyKind = prompt.kind;
  container.innerHTML = `
    <div class="project-workspace-empty">
      <div>
        <span class="project-workspace-eyebrow">${escapeHtml(prompt.eyebrow)}</span>
        <h3>${escapeHtml(prompt.title)}</h3>
        <p>${escapeHtml(prompt.detail)}</p>
      </div>
      <div class="project-workspace-actions">
        ${prompt.actions.map(item => item.href
          ? `<a class="btn" href="${escapeHtml(item.href)}">${escapeHtml(item.label)}</a>`
          : `<button type="button" class="btn${item.primary ? ' primary-btn' : ''}" data-project-action="${escapeHtml(item.action)}">${escapeHtml(item.label)}</button>`).join('')}
      </div>
      <dl class="project-workspace-current">
        <div><dt>Current workspace</dt><dd>${escapeHtml(current.name)}</dd></div>
        <div><dt>Records</dt><dd>${escapeHtml(current.counts.equipment + current.counts.loads + current.counts.cables)}</dd></div>
        <div><dt>Raceways</dt><dd>${escapeHtml(current.counts.raceways)}</dd></div>
      </dl>
    </div>
  `;
}

function renderProjectRows(container, summaries) {
  const current = currentProjectName();
  container.innerHTML = `
    <div class="project-workspace-list" role="list">
      ${summaries.map(summary => {
        const counts = summary.counts || {};
        const isCurrent = current && summary.name === current;
        return `
          <article class="project-workspace-row${isCurrent ? ' is-current' : ''}" role="listitem">
            <div class="project-workspace-row__main">
              <strong>${escapeHtml(summary.name)}</strong>
              <span>${escapeHtml(formatProjectSource(summary))} - ${escapeHtml(formatProjectDate(summary.updatedAt))}</span>
            </div>
            <div class="project-workspace-row__metrics" aria-label="Project record counts">
              <span>${escapeHtml(counts.equipment || 0)} equipment</span>
              <span>${escapeHtml(counts.loads || 0)} loads</span>
              <span>${escapeHtml(counts.cables || 0)} cables</span>
              <span>${escapeHtml(counts.raceways || 0)} raceways</span>
            </div>
            <div class="project-workspace-row__actions">
              <button type="button" class="btn btn-sm" data-project-open="${escapeHtml(summary.name)}">${isCurrent ? 'Reload' : 'Open'}</button>
              ${isCurrent ? '<button type="button" class="btn btn-sm" data-project-close>Close</button>' : ''}
              <button type="button" class="btn btn-sm btn-danger" data-project-delete="${escapeHtml(summary.name)}">Delete</button>
            </div>
          </article>
        `;
      }).join('')}
    </div>
  `;
}

async function refreshProjectWorkspace(container) {
  container.setAttribute('aria-busy', 'true');
  try {
    const summaries = await listProjectSummaries();
    if (!summaries.length) {
      renderProjectEmptyState(container);
    } else {
      delete container.dataset.emptyKind;
      renderProjectRows(container, summaries);
    }
  } catch (err) {
    console.error(err);
    container.innerHTML = '<p class="text-muted">Saved projects could not be loaded. Try again after reconnecting.</p>';
  } finally {
    container.setAttribute('aria-busy', 'false');
  }
}

function mountProjectWorkspace() {
  const containers = document.querySelectorAll('[data-project-workspace]');
  if (!containers.length) return;
  if (!document.body.dataset.projectGlobalActionsMounted) {
    document.body.dataset.projectGlobalActionsMounted = 'true';
    document.addEventListener('click', event => {
      const target = event.target instanceof Element ? event.target : null;
      const actionButton = target?.closest('[data-project-action]');
      if (!actionButton) return;
      if (actionButton.closest('[data-project-workspace]')) return;
      const action = actionButton.getAttribute('data-project-action');
      if (action === 'new') newProject().catch(console.error);
      if (action === 'load') loadProject().catch(console.error);
      if (action === 'save') {
        saveProject()
          .then(() => {
            document.querySelectorAll('[data-project-workspace]').forEach(container => {
              refreshProjectWorkspace(container).catch(console.error);
            });
          })
          .catch(console.error);
      }
    });
  }
  containers.forEach(container => {
    if (container.dataset.projectWorkspaceMounted === 'true') return;
    container.dataset.projectWorkspaceMounted = 'true';
    container.addEventListener('click', event => {
      const target = event.target instanceof Element ? event.target : null;
      const openButton = target?.closest('[data-project-open]');
      const deleteButton = target?.closest('[data-project-delete]');
      if (target?.closest('[data-project-close]')) {
        closeProject().catch(console.error);
        return;
      }
      const actionButton = target?.closest('[data-project-action]');
      if (openButton) {
        openProjectByName(openButton.getAttribute('data-project-open')).catch(console.error);
        return;
      }
      if (deleteButton) {
        deleteProject(deleteButton.getAttribute('data-project-delete'))
          .then(changed => {
            if (changed) refreshProjectWorkspace(container).catch(console.error);
          })
          .catch(console.error);
        return;
      }
      const action = actionButton?.getAttribute('data-project-action');
      if (action === 'new') newProject().catch(console.error);
      if (action === 'load') loadProject().catch(console.error);
      if (action === 'save') saveProject().then(() => refreshProjectWorkspace(container)).catch(console.error);
    });
    refreshProjectWorkspace(container).catch(console.error);
  });
}



async function requestSnapshotList(projectName) {
  const auth = getAuthContext();
  if (!auth) throw new Error('Login required to manage snapshots.');
  const res = await fetch(`/projects/${encodeURIComponent(projectName)}/snapshots`, {
    headers: {
      'X-CSRF-Token': auth.csrfToken
    }
  });
  if (!res.ok) throw new Error(`Could not load snapshots. ${await explainServerRefusal(res, projectName)}`);
  const payload = await res.json();
  return Array.isArray(payload.snapshots) ? payload.snapshots : [];
}

async function createSnapshot(projectName, mode) {
  const auth = getAuthContext();
  if (!auth) throw new Error('Login required to create share links.');
  const res = await fetch(`/projects/${encodeURIComponent(projectName)}/snapshots`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRF-Token': auth.csrfToken
    },
    body: JSON.stringify({ mode })
  });
  if (!res.ok) throw new Error(`Could not create share link. ${await explainServerRefusal(res, projectName)}`);
  return res.json();
}

async function revokeSnapshot(projectName, snapshotId) {
  const auth = getAuthContext();
  if (!auth) throw new Error('Login required to revoke share links.');
  const res = await fetch(`/projects/${encodeURIComponent(projectName)}/snapshots/${encodeURIComponent(snapshotId)}`, {
    method: 'DELETE',
    headers: {
      'X-CSRF-Token': auth.csrfToken
    }
  });
  if (!res.ok) throw new Error(`Could not revoke share link. ${await explainServerRefusal(res, projectName)}`);
}

function renderSnapshotRows(container, snapshots, projectName, refresh) {
  container.innerHTML = '';
  if (!snapshots.length) {
    const empty = document.createElement('p');
    empty.textContent = 'No active share links for this project.';
    container.appendChild(empty);
    return;
  }
  snapshots.forEach(snapshot => {
    const row = document.createElement('div');
    row.className = 'snapshot-row';
    const status = snapshot.revokedAt ? 'Revoked' : snapshot.expired ? 'Expired' : 'Active';
    const modeStrong = document.createElement('strong');
    modeStrong.textContent = snapshot.mode === 'edit' ? 'Editable' : 'Read-only';
    row.appendChild(modeStrong);
    row.appendChild(document.createTextNode(` · ${status}`));
    row.appendChild(document.createElement('br'));
    const dateSmall = document.createElement('small');
    dateSmall.textContent = `Created ${new Date(snapshot.createdAt).toLocaleString()} · Expires ${new Date(snapshot.expiresAt).toLocaleString()}`;
    row.appendChild(dateSmall);
    if (!snapshot.revokedAt) {
      const revokeButton = document.createElement('button');
      revokeButton.className = 'btn';
      revokeButton.type = 'button';
      revokeButton.textContent = 'Revoke';
      revokeButton.addEventListener('click', async () => {
        try {
          await revokeSnapshot(projectName, snapshot.id);
          await refresh();
        } catch (err) {
          await showAlertModal('Revocation Failed', err.message || 'Unable to revoke link.');
        }
      });
      row.appendChild(document.createElement('br'));
      row.appendChild(revokeButton);
    }
    container.appendChild(row);
  });
}

async function openShareModal() {
  const projectName = currentProjectName();
  if (!projectName) {
    await showAlertModal('Save Required', 'Save the project before creating a share link.');
    return;
  }
  if (!getAuthContext()) {
    await showAlertModal('Login Required', 'Login to create and manage share links.');
    return;
  }
  if (isSupabaseAuthContext(getAuthContext())) {
    await showAlertModal('Share Links Unavailable', 'Share links currently require the Express collaboration server. Supabase-hosted projects can still be saved and loaded from your account.');
    return;
  }

  let listContainer;
  let infoText;

  async function refresh() {
    const snapshots = await requestSnapshotList(projectName);
    renderSnapshotRows(listContainer, snapshots, projectName, refresh);
  }

  await openModal({
    title: 'Share Project Snapshot',
    description: 'Create read-only or editable links, then revoke links you no longer want active.',
    primaryText: 'Close',
    render(container) {
      const controls = document.createElement('div');
      controls.className = 'modal-form';

      const readOnlyBtn = document.createElement('button');
      readOnlyBtn.type = 'button';
      readOnlyBtn.className = 'btn';
      readOnlyBtn.textContent = 'Create Read-only Link';
      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'btn';
      editBtn.textContent = 'Create Editable Link';

      infoText = document.createElement('p');
      infoText.textContent = 'Read-only links show the project as it is now. Editable links show and change the live project. Links end after an hour by default, and when you change your password.';

      listContainer = document.createElement('div');
      listContainer.className = 'snapshot-list';
      listContainer.textContent = 'Loading links...';

      const handleCreate = async mode => {
        try {
          const snapshot = await createSnapshot(projectName, mode);
          const link = snapshot.url || `${location.origin}/oneline.html?snapshotToken=${snapshot.token}`;
          await navigator.clipboard.writeText(link);
          infoText.textContent = `${mode === 'edit' ? 'Editable' : 'Read-only'} link copied. Expires ${new Date(snapshot.expiresAt).toLocaleString()}.`;
          await refresh();
        } catch (err) {
          await showAlertModal('Share Failed', err.message || 'Unable to create link.');
        }
      };

      readOnlyBtn.addEventListener('click', () => { handleCreate('read').catch(console.error); });
      editBtn.addEventListener('click', () => { handleCreate('edit').catch(console.error); });

      controls.append(readOnlyBtn, editBtn, infoText, listContainer);
      container.appendChild(controls);
      refresh().catch(async err => {
        listContainer.textContent = 'Could not load links.';
        await showAlertModal('Share Failed', err.message || 'Unable to load links.');
      });
    }
  });
}

function mountShareControls() {
  const header = document.querySelector('.page-header');
  if (!header || document.getElementById('project-share-btn')) return;
  const btn = document.createElement('button');
  btn.id = 'project-share-btn';
  btn.type = 'button';
  btn.className = 'btn';
  btn.textContent = 'Share Project';
  btn.addEventListener('click', () => {
    openShareModal().catch(console.error);
  });
  header.appendChild(btn);
}

function showSessionBanner(message, actions) {
  let banner = document.getElementById('session-expiry-banner');
  if (!banner) {
    banner = document.createElement('div');
    banner.id = 'session-expiry-banner';
    banner.className = 'session-expiry-banner';
    banner.setAttribute('role', 'alert');
    banner.setAttribute('aria-live', 'assertive');
    document.body.prepend(banner);
  }
  banner.innerHTML = '';
  const text = document.createElement('span');
  text.className = 'session-expiry-banner__text';
  text.textContent = message;
  banner.appendChild(text);
  for (const { label, onClick } of actions) {
    const btn = document.createElement('button');
    btn.textContent = label;
    btn.className = 'session-expiry-banner__btn';
    btn.addEventListener('click', onClick);
    banner.appendChild(btn);
  }
}

function dismissSessionBanner() {
  document.getElementById('session-expiry-banner')?.remove();
}

async function refreshSession() {
  const auth = getAuthContext();
  if (!auth) return false;
  if (isSupabaseAuthContext(auth)) {
    try {
      const session = await supabaseRefreshSession(auth);
      setAuthContextState(createAuthContextFromSupabaseSession(session));
      updateAuthSessionControls();
      return true;
    } catch (err) {
      console.warn('[projectManager] Supabase session refresh failed:', err.message || err);
      return false;
    }
  }
  try {
    const res = await fetch('/session/refresh', {
      method: 'POST',
      headers: {
        'X-CSRF-Token': auth.csrfToken
      }
    });
    if (!res.ok) return false;
    const { csrfToken, expiresAt } = await res.json();
    setAuthContextState({ csrfToken, expiresAt, user: auth.user, role: auth.role });
    updateAuthSessionControls();
    return true;
  } catch (err) {
    console.warn('[projectManager] Auth token refresh failed:', err.message || err);
    return false;
  }
}

function initProjectManagerControls() {
  const wireButton = (id, handler) => {
    const btn = document.getElementById(id);
    if (!btn || btn.dataset.projectManagerWired === 'true') return;
    btn.dataset.projectManagerWired = 'true';
    btn.addEventListener('click', () => { handler().catch(console.error); });
  };

  wireButton('new-project-btn', newProject);
  wireButton('save-project-btn', saveProject);
  wireButton('load-project-btn', loadProject);
  mountShareControls();
  mountProfileControl();
  mountProjectWorkspace();
  const activeName = currentProjectName();
  dispatchProjectSyncStatus(getProjectSaveStatusPresentation(activeName));

  // Add login/logout button
  const menu = document.getElementById('settings-menu');
  if (menu && !document.getElementById('auth-session-btn')) {
    const btn = document.createElement('button');
    btn.id = 'auth-session-btn';
    updateAuthSessionControls();
    btn.addEventListener('click', signOutCurrentUser);
    menu.appendChild(btn);
  }
  updateAuthSessionControls();

  if (!window.__projectManagerSessionListenersWired) {
    window.__projectManagerSessionListenersWired = true;
    window.addEventListener('session-expiring', event => {
      const minutes = Math.max(1, Math.round((event.detail.expiresAt - Date.now()) / 60000));
      showSessionBanner(`Your session expires in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}. Changes saved after that stay in this browser only until you sign in again.`, [
        {
          label: 'Stay Logged In',
          onClick: async () => {
            const ok = await refreshSession();
            if (ok) {
              dismissSessionBanner();
            } else {
              showSessionBanner('Could not refresh session. Please save your work and log in again.', [
                { label: 'Go to Login', onClick: () => { location.href = 'login.html'; } },
                { label: 'Dismiss', onClick: dismissSessionBanner }
              ]);
            }
          }
        },
        { label: 'Dismiss', onClick: dismissSessionBanner }
      ]);
    });

    window.addEventListener('session-expired', () => {
      showSessionBanner('Your session has expired. Server sync is paused until you log in again.', [
        { label: 'Log In', onClick: () => { location.href = 'login.html'; } },
        { label: 'Dismiss', onClick: dismissSessionBanner }
      ]);
    });
    window.addEventListener('session-renewed', dismissSessionBanner);
    watchSessionExpiry();
  }
}

if (typeof window !== 'undefined') {
  window.projectManager = {
    listProjects,
    listProjectSummaries,
    newProject,
    renameProject,
    saveUnsavedStudies,
    saveProject,
    loadProject,
    openProjectByName,
    closeProject,
    saveKeptScratch,
    deleteProject,
    refreshProjectWorkspace: () => {
      document.querySelectorAll('[data-project-workspace]').forEach(container => {
        refreshProjectWorkspace(container).catch(console.error);
      });
    }
  };
  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', initProjectManagerControls, { once: true });
  } else {
    initProjectManagerControls();
  }
}

// Exposed for unit tests of the cloud open/save conflict handling.
export { serverLoadProject, saveProject, openProjectByName, closeProject, newProject, saveKeptScratch, saveUnsavedStudies };
