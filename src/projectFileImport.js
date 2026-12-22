import { getLastProjectImportError, importProject, saveProject, scratch } from '../dataStore.mjs';
import { getProjectState, listSavedProjects, setProjectState } from '../projectStorage.js';
import { importedProjectName, recoverActiveProjectName } from './projectContext.js';

/**
 * Import a parsed `.ctr.json` project into the open project, or into a new
 * project named after the file when none is open.
 *
 * The destination is named before importing, and the previous context is
 * restored if the import fails.
 * A successful import is saved as the project's saved version: the reload
 * that follows re-opens that version, which used to discard the import.
 *
 * @param {object} projectData Parsed project file.
 * @param {{fileName?: string, hashName?: string}} [options]
 * @returns {{ok: boolean, projectName: string, createdProject: boolean, error: string}}
 */
export function importProjectFileData(projectData, { fileName = '', hashName = '' } = {}) {
  const previousProjectState = getProjectState();
  const previousProjectId = typeof window !== 'undefined' ? window.currentProjectId : undefined;
  const activeName = recoverActiveProjectName({
    hashName,
    currentProjectId: previousProjectId,
    readStoredProjectName: () => previousProjectState?.name || ''
  });
  const projectName = activeName || importedProjectName(fileName, listSavedProjects());
  const createdProject = !activeName;
  const setActiveProject = id => {
    if (typeof window !== 'undefined') window.currentProjectId = id;
  };
  // What was typed with no project open is not part of the file.
  const takeScratchBack = scratch.putAside();
  if (!takeScratchBack) {
    return { ok: false, projectName, createdProject, error: 'What you typed with no project open could not be kept aside, because this browser has no room for it. Save it as a project first.' };
  }
  if (createdProject) {
    setProjectState({ ...previousProjectState, name: projectName });
    setActiveProject(projectName);
  }
  let ok = false;
  let imported = false;
  let error = '';
  try {
    imported = importProject(projectData) === true;
    ok = imported;
    if (!ok) error = getLastProjectImportError() || 'Import canceled or invalid project data.';
    else if (!saveProject(projectName)) {
      ok = false;
      error = 'The project was imported but could not be saved in this browser.';
    }
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }
  if (!ok && createdProject) {
    setProjectState(previousProjectState);
    setActiveProject(previousProjectId);
  }
  // A refused import left the working copy as it was. After any other failure the kept copy is the only one.
  if (!imported) takeScratchBack();
  return { ok, projectName, createdProject, error };
}
