import { runDRC } from './designRuleChecker.mjs';
import { designLimits } from './designLimits.mjs';
import { normalizeRouteResultState } from './routeResults.mjs';
import { savedLoadFlow } from './savedStudyValues.mjs';
import { resolveCableStudyInputs } from './voltageDropStudy.mjs';

/** @typedef {import('./designRuleChecker.mjs').CurrentOnFile} CurrentOnFile */

/**
 * The current of each cable that has none in its row, as the Cable Schedule and Voltage Drop find it: from a current
 * Load Flow or the Load List.
 * @param {any[]} cables @param {any[]} loads @param {any} loadFlow @returns {Map<any, CurrentOnFile>}
 */
function currentsOnFile(cables, loads, loadFlow) {
  return new Map(resolveCableStudyInputs(cables, loads, loadFlow).flatMap((resolved, index) => {
    const { current: source = '', feeds = 0, highestA = 0 } = resolved._voltageDropInputSource || {};
    const amps = Number(resolved.est_load);
    return ['Load Flow', 'Load List'].includes(source) && amps > 0 ? [[cables[index], { amps: Math.round(amps * 10) / 10, highestAmps: Math.max(amps, highestA), source, feeds }]] : [];
  }));
}

/**
 * Run the Design Rule Checker on a project, with its saved routes, so every page and export that reports the
 * rules says the same as the Design Rule Checker page.
 * @param {{ trays?: object[], conduits?: object[], ductbanks?: object[], cables?: object[], loads?: object[], equipment?: object[], routeResults?: any, latestRouteResults?: any, designBasis?: any, studies?: any, studyAssessments?: any }} project
 * @param {object} [options] runDRC options, such as acceptedFindings
 * The result also has `currentsUsed`: the currents of the ampacity check that no row of the Cable Schedule holds.
 */
export function runProjectDesignRules(project = {}, options = {}) {
  const cables = project.cables || [];
  const routeState = normalizeRouteResultState(project.routeResults || project.latestRouteResults || {}, { cables });
  const currents = currentsOnFile(cables, project.loads || [], savedLoadFlow(project.studies || {}, project.studyAssessments || {}).result);
  const result = runDRC({
    trays: project.trays || [],
    conduits: project.conduits || [],
    ductbanks: project.ductbanks || [],
    cables,
    trayCableMap: routeState.trayCableMap || {},
    routedCableNames: new Set(routeState.routedCableNames),
    equipment: [...(project.loads || []), ...(project.equipment || [])],
    currents,
  }, { fillLimit: Number(designLimits(project.designBasis).fillLimitPct.value) / 100, ...options });
  const looked = result.coverage.find(rule => rule.ruleId === 'DRC-03');
  const inTray = new Set([...(looked?.checkedItems || []), ...(looked?.missed || []).map(({ item }) => item)].map(item => String(item).split(' @ ')).filter(parts => parts.length > 1).map(([tag]) => tag));
  const currentsUsed = [...currents].map(([cable, current]) => ({ tag: String(cable.name ?? cable.tag), ...current })).filter(({ tag }) => inTray.has(tag));
  return { ...result, currentsUsed };
}
