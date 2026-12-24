/** How far each project step is, for the left rail: the same count as on Home and the Dashboard. */
import { getProjectName, listScenarioKeysState, onProjectChange, readScenarioTexts } from '../projectStorage.js';
import { getCurrentScenario } from '../dataStore.mjs';
import { countDashboardStudies, readStudyStates } from './dashboardStudyStates.mjs';
import { readWorkflowProject } from './workflowProject.js';

/** Home counts the steps for its own cards, so there the rail draws from the same count. */
const HOME_FLOW = 'ctr:home-flow';
export function tellRail(host, steps) {
  host.projectFlow = steps;
  document.dispatchEvent(new CustomEvent(HOME_FLOW, { detail: steps }));
}

const readStored = () => {
  const names = listScenarioKeysState();
  return [getCurrentScenario(), getProjectName(), window.currentProjectId, ...names, ...readScenarioTexts(names)];
};

/** Draws now, and again once a change of the project has settled. @param {(flow: import('../analysis/workflowFlow.mjs').FlowStep[]) => void} draw */
export async function showRailState(draw) {
  const home = document.getElementById('home-flow');
  if (home) {
    if (home.projectFlow) draw(home.projectFlow);
    document.addEventListener(HOME_FLOW, event => draw(event.detail));
    return;
  }
  const { buildWorkflowCoreDiagnostics, buildWorkflowFlow } = await import(new URL('dist/projectSteps.js', document.baseURI).href);
  let last = [];
  const refresh = () => {
    const stored = readStored();
    if (last.length === stored.length && stored.every((text, index) => text === last[index])) return;
    last = stored;
    draw(buildWorkflowFlow(buildWorkflowCoreDiagnostics(readWorkflowProject()), { studyRuns: countDashboardStudies(readStudyStates()) }));
  };
  refresh();
  let queued = 0;
  onProjectChange(() => {
    clearTimeout(queued);
    queued = setTimeout(refresh, 1200);
  });
}
