/** Home, with a project open: where it stands step by step, and its headline numbers. Loaded after the page has drawn. */
import { getOneLine, getStudies, getStudyAssessments } from '../dataStore.mjs';
import { onProjectChange } from '../projectStorage.js';
import { buildWorkflowCoreDiagnostics } from '../analysis/projectWorkflowCore.mjs';
import { buildWorkflowFlow } from '../analysis/workflowFlow.mjs';
import { symbolsOf } from '../analysis/answeredCases.mjs';
import { projectHeadlines } from '../analysis/projectHeadlines.mjs';
import { workflowFlowHtml } from './components/workflowFlow.mjs';
import { escapeText, statusBadgeHtml } from './components/resultViz.mjs';
import { countDashboardStudies, listDashboardStudies } from './dashboardStudies.mjs';
import { readProjectValues } from './projectValues.js';
import { readWorkflowProject } from './workflowProject.js';
import { getStudyCaseList } from './studyCaseStore.mjs';

const STATUS_WORDS = { pass: 'Within the limit', warn: 'Needs a look', fail: 'Over the limit', info: 'For information', na: 'Not checked' };

const headlineHtml = ({ label, value, status, note, href }) => `<li class="home-headline home-headline--${status}">
  <a href="${escapeText(href)}">${escapeText(label)}</a>
  <strong>${escapeText(value)}</strong>
  ${status === 'info' ? '' : statusBadgeHtml(status, STATUS_WORDS[status])}
  <small>${escapeText(note)}</small>
</li>`;

function render() {
  const flow = document.getElementById('home-flow');
  const headlines = document.getElementById('home-headlines');
  if (!flow || !headlines) return;
  const diagnostics = buildWorkflowCoreDiagnostics(readWorkflowProject());
  flow.innerHTML = workflowFlowHtml(buildWorkflowFlow(diagnostics, { studyRuns: countDashboardStudies(listDashboardStudies()) }));
  headlines.innerHTML = projectHeadlines({
    studies: getStudies(), assessments: getStudyAssessments(), trayFill: diagnostics.trayFill, plant: readProjectValues().plant(),
    components: symbolsOf(getOneLine()),
    activeCases: Object.fromEntries(['voltageDropStudy', 'shortCircuit', 'arcFlash'].map(studyKey => {
      const cases = getStudyCaseList(studyKey);
      return [studyKey, { name: cases.find(entry => entry.active)?.name || '', count: cases.length }];
    }))
  }).map(headlineHtml).join('');
}

let queued = 0;
/** Draws now, and again a moment after the project changes. */
export function showHomeProjectState() {
  render();
  onProjectChange(() => { clearTimeout(queued); queued = setTimeout(render, 150); });
}
