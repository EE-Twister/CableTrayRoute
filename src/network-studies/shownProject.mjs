/**
 * What the network studies show of the project beside their result: how much of the Load List is drawn, and which symbol a
 * bus has. None of it goes into a calculation, so it is left out of analysis/studyInputFields.mjs (see studyInputScope.test.mjs).
 */
import { getCables, getLoads, getOneLine } from '../../dataStore.mjs';
import { answerWithLoad, studyCoverage } from '../../analysis/studyCoverage.mjs';

export const drawnComponents = () => (getOneLine()?.sheets ?? []).flatMap(sheet => sheet.components ?? []);

/** The share of the Load List that a network study carries, or null when the list is empty. */
export function loadCoverage(studyKey, result = null) {
  return studyCoverage(studyKey, { loads: getLoads() || [], cables: getCables() || [], components: drawnComponents() }, result).find(row => row.what === 'load') || null;
}

/** @param {any} load of a bus, whole or by phase */
const kwOf = load => Number(load?.kw) || Object.values(load?.phases ?? {}).reduce((sum, part) => sum + (Number(part?.kw) || 0), 0);

/** The network before a run, in the shape that loadCoverage() reads of a result. @param {any} model */
export const loadsOfModel = model => ({ buses: (model?.buses ?? []).map(bus => ({ id: bus.id, terminalOf: bus.terminalOf, deEnergized: bus.deEnergized, feedNotModelled: bus.feedNotModelled, Pd: kwOf(bus.load) })) });

/** The answer of a network study with the share of the Load List that it carries. @param {string} studyKey @param {any} answer @param {any} result */
export const withLoadShare = (studyKey, answer, result) => answerWithLoad(studyKey, answer, result, { loads: getLoads() || [], components: drawnComponents() });
