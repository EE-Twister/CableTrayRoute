/**
 * The workflow diagnostics of the open project for Home. They run the design rules over every cable, and both the
 * cards (site.js) and the step strip (homeProjectState.js) draw from them after each change. They are worked out again
 * only when a stored value of the project differs, so they can't be behind, whichever script, tab or undo changed it.
 */
import { buildWorkflowCoreDiagnostics } from '../analysis/projectWorkflowCore.mjs';
import { getProjectName, listScenarioKeysState, readScenarioTexts } from '../projectStorage.js';
import { getCurrentScenario } from '../dataStore.mjs';
import { readWorkflowProject } from './workflowProject.js';

let last = { stored: [], diagnostics: null };

export function readHomeDiagnostics() {
  const names = listScenarioKeysState();
  const stored = [getCurrentScenario(), getProjectName(), window.currentProjectId, ...names, ...readScenarioTexts(names)];
  if (!last.diagnostics || stored.length !== last.stored.length || stored.some((text, index) => text !== last.stored[index])) {
    last = { stored, diagnostics: buildWorkflowCoreDiagnostics(readWorkflowProject()) };
  }
  return last.diagnostics;
}
