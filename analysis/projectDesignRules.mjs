import { runDRC } from './designRuleChecker.mjs';
import { designLimits } from './designLimits.mjs';
import { normalizeRouteResultState } from './routeResults.mjs';

/**
 * Run the Design Rule Checker on a project, with its saved routes, so every page and export that reports the
 * rules says the same as the Design Rule Checker page.
 * @param {{ trays?: object[], conduits?: object[], ductbanks?: object[], cables?: object[], loads?: object[], equipment?: object[], routeResults?: any, latestRouteResults?: any, designBasis?: any }} project
 * @param {object} [options] runDRC options, such as acceptedFindings
 */
export function runProjectDesignRules(project = {}, options = {}) {
  const cables = project.cables || [];
  const routeState = normalizeRouteResultState(project.routeResults || project.latestRouteResults || {}, { cables });
  return runDRC({
    trays: project.trays || [],
    conduits: project.conduits || [],
    ductbanks: project.ductbanks || [],
    cables,
    trayCableMap: routeState.trayCableMap || {},
    routedCableNames: new Set(routeState.routedCableNames),
    equipment: [...(project.loads || []), ...(project.equipment || [])],
  }, { fillLimit: Number(designLimits(project.designBasis).fillLimitPct.value) / 100, ...options });
}
