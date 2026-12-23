import { exportProject, getProjectSaveState, saveProject, saveScratchAsProject, scratch } from '../dataStore.mjs';
import { getAuthContextState, getProjectNameFromOtherTab, listSavedProjects, whenProjectStorageSettled, writeProjectSaveStatus } from '../projectStorage.js';
import { normalizeActiveProjectName, uniqueProjectName } from './projectContext.js';
import { openModal, showAlertModal } from './components/modal.js';

const COLLECTIONS = ['equipment', 'panels', 'loads', 'cables', 'trays', 'conduits', 'ductbanks', 'mccLineups'];

function holdsRecords(project) {
  return COLLECTIONS.some(key => project[key]?.length)
    || (project.oneLine?.sheets || []).some(sheet => sheet?.components?.length);
}

/**
 * The work that opening another project would drop: this browser keeps one
 * working copy, and opening a project replaces it.
 * @returns {{projectName: string, inOtherTab: boolean}|null} null when nothing
 *   would be lost. `projectName` is '' for a workspace never named.
 */
export function describeUnsavedWork() {
  // In a tab that is out of date the working copy is the other tab's project.
  const otherTabProject = getProjectNameFromOtherTab();
  const inOtherTab = otherTabProject !== null;
  const { state, projectName } = getProjectSaveState(inOtherTab ? otherTabProject : undefined);
  const holder = inOtherTab ? normalizeActiveProjectName(otherTabProject) : projectName;
  if (holder) return state === 'unsaved' ? { projectName: holder, inOtherTab } : null;
  const project = exportProject();
  const scenarios = [project, ...Object.values(project.scenarioData || {})];
  return scenarios.some(holdsRecords) ? { projectName: '', inOtherTab } : null;
}

/** Whether what was typed with no project open can wait in this browser while a project is open. */
async function canKeepScratchAside() {
  const takeBack = scratch.putAside();
  if (!takeBack) return false;
  const stored = await whenProjectStorageSettled();
  takeBack();
  return stored;
}

function describeUnsavedScratch(typed, action, saveName) {
  return `This browser has no room to keep what you typed with no project open (${typed}) while a project is open. `
    + `If you ${action} without saving, it is lost. Save keeps it as the project "${saveName}".`;
}

/** @returns {Promise<'save'|'discard'|'cancel'>} */
async function askAboutUnsavedWork({ projectName, inOtherTab, typed = '' }, action, saveName) {
  const subject = projectName ? `Project "${projectName}"` : 'This workspace';
  const where = inOtherTab ? ' It is open in another tab.' : '';
  const saving = projectName ? 'Save keeps them in this browser.' : `Save keeps it in this browser as "${saveName}".`;
  const cloud = getAuthContextState() ? ' It does not update the copy on your account; use Save Project for that.' : '';
  let answer = 'cancel';
  await openModal({
    title: 'Save your changes first?',
    description: typed ? describeUnsavedScratch(typed, action, saveName) : `${subject} has changes that are not saved.${where} If you ${action} without saving, they are lost. ${saving}${cloud}`,
    primaryText: 'Save and continue',
    secondaryText: 'Cancel',
    onSubmit() {
      answer = 'save';
      return true;
    },
    render(container, controls) {
      const discard = container.ownerDocument.createElement('button');
      discard.type = 'button';
      discard.className = 'btn btn-danger';
      discard.dataset.unsavedChoice = 'discard';
      discard.textContent = 'Discard changes';
      discard.addEventListener('click', () => {
        answer = 'discard';
        controls.close(true);
      });
      controls.primaryBtn.before(discard);
      return controls.primaryBtn;
    }
  });
  return /** @type {'save'|'discard'|'cancel'} */ (answer);
}

/**
 * Call before anything that replaces the open project. Asks to save, discard
 * or cancel when the open project has unsaved changes, and saves it when told to.
 * Work typed with no project open is not asked about: dataStore.mjs keeps it
 * aside. Only when this browser has no room for that is it asked about too.
 * @param {string} action What the user is about to do, as in "open another project".
 * @param {{ask?: typeof askAboutUnsavedWork}} [options]
 * @returns {Promise<boolean>} Whether to go ahead. False means nothing may be replaced.
 */
export async function confirmLeaveOpenProject(action, { ask = askAboutUnsavedWork } = {}) {
  scratch.allowDiscard(false);
  const typed = scratch.describe();
  if (typed && await canKeepScratchAside()) return true;
  const work = typed ? { projectName: '', inOtherTab: false, typed: typed.text } : describeUnsavedWork();
  if (!work) return true;
  const saveName = work.projectName || uniqueProjectName('Untitled project', listSavedProjects());
  const answer = await ask(work, action, saveName);
  if (answer === 'discard') {
    if (typed) scratch.allowDiscard();
    return true;
  }
  if (answer !== 'save') return false;
  if (!(typed ? saveScratchAsProject(saveName) : saveProject(saveName))) {
    await showAlertModal('Save Failed', `${work.projectName ? `Project "${saveName}"` : 'This workspace'} could not be saved in this browser, so nothing was opened and your changes are still here. Export the project to a file to keep a copy.`);
    return false;
  }
  writeProjectSaveStatus(saveName, { localSavedAt: new Date().toISOString() });
  return true;
}
