/**
 * The project steps, as a file of its own (dist/projectSteps.js) that every page with the left rail loads once it is
 * idle. It holds the design rules, about 270 kB, which would otherwise be in the bundle of each page. It only
 * calculates: the page reads its project and hands it over, so there is no second copy of the storage.
 */
export { buildWorkflowCoreDiagnostics } from '../analysis/projectWorkflowCore.mjs';
export { buildWorkflowFlow } from '../analysis/workflowFlow.mjs';
