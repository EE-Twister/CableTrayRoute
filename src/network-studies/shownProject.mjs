/**
 * What the network studies show of the project beside their result: how much of the Load List is drawn, and which symbol a
 * bus has. None of it goes into a calculation, so it is left out of analysis/studyInputFields.mjs (see studyInputScope.test.mjs).
 */
import { getCables, getLoads, getOneLine } from '../../dataStore.mjs';
import { studyCoverage } from '../../analysis/studyCoverage.mjs';

export const drawnComponents = () => (getOneLine()?.sheets ?? []).flatMap(sheet => sheet.components ?? []);

/** The share of the Load List that a network study carries, or null when the list is empty. */
export function loadCoverage(studyKey, result = null) {
  return studyCoverage(studyKey, { loads: getLoads() || [], cables: getCables() || [], components: drawnComponents() }, result).find(row => row.what === 'load') || null;
}
