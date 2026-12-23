import { createProjectFromSnapshot, exportProject, getLastProjectImportError } from '../dataStore.mjs';
import {
  captureProjectTransactionSnapshot,
  getOutOfDateTabMessage,
  getProjectState,
  listSavedProjects,
  migrateProject,
  restoreProjectTransactionSnapshot,
  whenProjectStorageSettled
} from '../projectStorage.js';
import { previewCanonicalProject } from './canonicalProject.mjs';
import { openModal, showAlertModal } from './components/modal.js';
import { SHARE_LINK_PREFIX, normalizeActiveProjectName, uniqueProjectName } from './projectContext.js';
import { canonicalJSONString } from './projectFileCodec.js';
import { toProjectName } from './projectNameRule.mjs';
import {
  MAX_SHARE_LINK_LENGTH,
  decodeProjectFromUrl,
  encodeProjectForUrl,
  isStoredProjectRecord,
  readSharedProject
} from './projectShareLinkCodec.mjs';
import { confirmLeaveOpenProject } from './unsavedProjectPrompt.js';

/** The open project as a link or shared file carries it: every scenario, plus its name. */
export function buildSharedProject() {
  const project = exportProject();
  // The active scenario is the top level already; a second copy only makes
  // the link longer.
  const others = { ...project.scenarioData };
  delete others[project.meta.scenario];
  delete project.scenarioData;
  return {
    ...project,
    name: normalizeActiveProjectName(getProjectState()?.name),
    ...(Object.keys(others).length ? { scenarioData: others } : {})
  };
}

/**
 * The same project without the rows its studies ran on. They only serve to name a later change, and a link is short:
 * whether each result still matches the project is on the result's own record, which stays.
 */
export function withoutStudyInputRows(project) {
  const strip = part => {
    if (!part?.settings) return part;
    const { studyInputRecords: _rows, ...settings } = part.settings;
    return { ...part, settings };
  };
  return {
    ...strip(project),
    ...(project.scenarioData ? { scenarioData: Object.fromEntries(Object.entries(project.scenarioData).map(([name, part]) => [name, strip(part)])) } : {})
  };
}

async function showShareLinkModal(url, copied) {
  const inputId = `share-link-${Math.random().toString(36).slice(2)}`;
  await openModal({
    title: 'Share Project',
    description: copied
      ? 'Share link copied to clipboard. You can also copy it manually below.'
      : 'Clipboard access is unavailable. Copy the link below to share the project.',
    primaryText: 'Close',
    secondaryText: null,
    onSubmit: () => true,
    render(container, controls) {
      const doc = container.ownerDocument;
      const wrapper = doc.createElement('div');
      wrapper.className = 'modal-form';
      const label = doc.createElement('label');
      label.setAttribute('for', inputId);
      label.textContent = 'Share URL';
      const input = doc.createElement('input');
      input.type = 'text';
      input.id = inputId;
      input.value = url;
      input.readOnly = true;
      input.addEventListener('focus', () => input.select());
      label.appendChild(input);
      wrapper.appendChild(label);
      const note = doc.createElement('p');
      note.className = 'modal-message';
      note.id = `${inputId}-note`;
      note.textContent = `${copied ? '' : 'Select the link and use Ctrl+C (or ⌘C) to copy it. '}The link holds a copy of the project as it is now. Whoever opens it gets that copy as a separate project; later changes are not shared.`;
      input.setAttribute('aria-describedby', [controls.descriptionId, note.id].filter(Boolean).join(' '));
      wrapper.appendChild(note);
      container.appendChild(wrapper);
      controls.setInitialFocus(input);
      return input;
    }
  });
}

/** Copy a link that holds the open project, or download it when it is too large for a link. */
export async function copyShareLink() {
  // The working copy of an out-of-date tab is another tab's project.
  const outOfDate = getOutOfDateTabMessage();
  if (outOfDate) {
    await showAlertModal('Share Failed', outOfDate);
    return;
  }
  let shareUrl = '';
  try {
    const project = buildSharedProject();
    const linkTo = async shared => `${location.origin}${location.pathname}${SHARE_LINK_PREFIX}${await encodeProjectForUrl(shared)}`;
    shareUrl = await linkTo(project);
    if (shareUrl.length >= MAX_SHARE_LINK_LENGTH) shareUrl = await linkTo(withoutStudyInputRows(project));
    if (shareUrl.length < MAX_SHARE_LINK_LENGTH) {
      let copied = false;
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(shareUrl);
          copied = true;
        }
      } catch (err) {
        console.warn('Clipboard copy failed', err);
      }
      await showShareLinkModal(shareUrl, copied);
      return;
    }
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([canonicalJSONString(project)], { type: 'application/json' }));
    link.download = 'project.ctr.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 0);
    await showAlertModal('Download Ready', 'The project is too large to share as a link. A download has started instead. Send the file; it opens with Import Project.');
  } catch (e) {
    console.error('share link failed', e);
    await showAlertModal('Share Failed', 'We could not generate a share link. Please try again.');
  }
}

async function confirmOpenShared({ name, sharedName, counts, openName }) {
  const raceways = (counts.trays || 0) + (counts.conduits || 0);
  const renamed = name === sharedName ? '' : ` You already have a project named "${sharedName}", so the copy gets a new name.`;
  return await openModal({
    title: `Open shared project "${sharedName}"?`,
    description: `It holds ${counts.cables || 0} cables, ${counts.equipment || 0} equipment, ${counts.loads || 0} loads and ${raceways} trays and conduits. `
      + `It opens as a separate project named "${name}".${renamed} `
      + (openName ? `Your project "${openName}" and your other saved projects are not changed.` : 'Your saved projects are not changed.'),
    primaryText: 'Open shared project',
    secondaryText: 'Cancel',
    onSubmit: () => true
  }) === true;
}

/**
 * Open the project in a `#project=` link as a new project of its own. Nothing
 * is changed until the user agrees, and no existing project is renamed or
 * replaced: a name already in use gets a number.
 * @param {string} encoded The link after `#project=`.
 * @param {{confirmOpen?: typeof confirmOpenShared, confirmLeave?: typeof confirmLeaveOpenProject, alert?: typeof showAlertModal}} [ui]
 * @returns {Promise<{opened: boolean, projectName: string, error: string}>}
 */
export async function openShareLink(encoded, { confirmOpen = confirmOpenShared, confirmLeave = confirmLeaveOpenProject, alert = showAlertModal } = {}) {
  const refuse = async reason => {
    const error = `This share link could not be opened: ${reason}. Your own projects were not changed. Ask for a new link or a project file.`;
    await alert('Share Link Not Opened', error);
    return { opened: false, projectName: '', error };
  };
  let shared;
  try {
    shared = readSharedProject(await decodeProjectFromUrl(encoded), migrateProject);
  } catch (error) {
    console.error('load share failed', error);
    return refuse(String(error?.message || 'it does not hold a project').replace(/\.$/, ''));
  }
  const preview = previewCanonicalProject(shared.snapshot);
  if (!preview.valid) {
    console.error('load share failed', preview.errors);
    return refuse('its project data is not valid');
  }
  const openName = normalizeActiveProjectName(getProjectState()?.name);
  const sharedName = toProjectName(shared.name, 'Shared project');
  const chooseName = () => uniqueProjectName(sharedName, [...listSavedProjects(), normalizeActiveProjectName(getProjectState()?.name)]);
  const cancelled = { opened: false, projectName: '', error: '' };
  const counts = preview.scenarioCounts?.[preview.project.meta.scenario] || {};
  if (!(await confirmOpen({ name: chooseName(), sharedName, counts, openName }))) return cancelled;
  if (!(await confirmLeave('open the shared project'))) return cancelled;
  // Saving the open project, or another tab, may have used the name meanwhile.
  const projectName = chooseName();
  const transaction = captureProjectTransactionSnapshot();
  if (!createProjectFromSnapshot(projectName, shared.snapshot)) {
    return refuse(getLastProjectImportError().replace(/\.$/, '') || 'it could not be stored in this browser');
  }
  if (!(await whenProjectStorageSettled())) {
    restoreProjectTransactionSnapshot(transaction);
    return refuse('it could not be stored in this browser');
  }
  return { opened: true, projectName, error: '' };
}

/** A parsed project file in the form importProject() takes, whichever way it was shared. */
export function importableProjectFile(value) {
  if (!isStoredProjectRecord(value) && !(value?.meta && typeof value.name === 'string')) return value;
  return readSharedProject(value, migrateProject).snapshot;
}
