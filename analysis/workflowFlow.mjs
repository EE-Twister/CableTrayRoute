// @ts-check
/**
 * The project as a flow: how much of each step is done, and where the data stops. Read from the diagnostics that also
 * give the next step and the "5 of 8" count, so the three never disagree.
 */
import { countOf } from './answerModel.mjs';

/** @typedef {'done' | 'partly' | 'empty'} FlowState */
/** @typedef {{ key: string, label: string, href: string, done: number, total: number, count: string, state: FlowState, stateText: string, detail: string, next: boolean }} FlowStep */

const STATE_TEXT = { done: 'Done', partly: 'Needs work', empty: 'Not started' };

/**
 * @param {any} diagnostics from buildWorkflowCoreDiagnostics
 * @param {{ studyRuns?: { run: number, needAttention: number, names?: string[] } | null }} [more] how many studies have a result, and how many of those aren't current, with their names
 * @returns {FlowStep[]}
 */
export function buildWorkflowFlow(diagnostics, { studyRuns = null } = {}) {
  const { health, cables, equipment, workflowSteps } = diagnostics;
  const status = key => workflowSteps.find(step => step.key === key) || { complete: false, hint: '' };
  const tagged = Math.max(0, health.equipment - (equipment?.missingTags || 0));
  const run = studyRuns ? studyRuns.run : health.studies;
  /** @type {Array<[string, string, string, number, number, string]>} key, name, page, done, total, what is counted */
  const steps = [
    ['equipmentList', 'Equipment', 'equipmentlist.html', tagged, health.equipment, 'items'],
    ['loadList', 'Loads', 'loadlist.html', health.completeLoads, health.loads, 'loads'],
    ['oneLineDiagram', 'One-Line', 'oneline.html', Math.max(0, health.oneLineComponents - health.oneLineIssues), health.oneLineComponents, 'symbols'],
    ['cableSchedule', 'Cables', 'cableschedule.html', health.scheduleReady, health.cableRows, 'cables'],
    ['racewaySchedule', 'Raceways', 'racewayschedule.html', Math.max(0, health.raceways - health.racewayIssues), health.raceways, 'raceways'],
    ['fillRouting', 'Routing', 'optimalRoute.html', Math.min(health.routeResults, health.cableRows), health.cableRows, 'cables routed'],
    ['studies', 'Studies', 'workflowdashboard.html#studies-summary', Math.max(0, run - (studyRuns?.needAttention || 0)), run, 'studies current'],
    ['deliverables', 'Deliverables', 'projectreport.html', health.deliverables, health.deliverables, 'saved'],
  ];
  const nextId = diagnostics.nextAction?.id;
  return steps.map(([key, label, href, done, total, unit]) => {
    const { complete, hint } = status(key);
    const started = key === 'fillRouting' ? done > 0 || cables?.routingReady > 0 : total > 0;
    const state = /** @type {FlowState} */ (complete ? 'done' : started ? 'partly' : 'empty');
    const counted = !total ? 'None yet' : done < total ? `${done} of ${total} ${unit}` : unit === 'saved' || / /.test(unit) ? `${total} ${unit}` : countOf(total, unit);
    // The names belong to the count beside them: both are of the same pages.
    const detail = key === 'studies' && studyRuns?.names?.length ? `Out of date, not complete or not confirmed: ${studyRuns.names.join(', ')}.` : hint || '';
    return { key, label, href, done, total, count: counted, state, stateText: STATE_TEXT[state], detail: state === 'done' ? '' : detail, next: key === nextId };
  });
}
