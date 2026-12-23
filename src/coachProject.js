/** The project data that the Design Coach page and the dashboard hand to the coach, read in one place. */
import {
  getCables, getConduits, getDesignBasis, getDrcAcceptedFindings, getDuctbanks, getEquipment, getItem, getLoads, getOneLine, getStudies,
  getStudyAssessments, getTrays,
} from '../dataStore.mjs';
import { getLatestRouteResults } from './savedRoutes.js';

export const oneLineComponents = () => (getOneLine()?.sheets ?? []).flatMap(sheet => sheet.components ?? []);

/** @param {object[]} deviceCatalog the protective devices that the one-line refers to, for their ratings */
export function readCoachProject(deviceCatalog = []) {
  return {
    cables: getCables() || [],
    trays: getTrays() || [],
    conduits: getConduits() || [],
    ductbanks: getDuctbanks() || [],
    loads: getLoads() || [],
    equipment: getEquipment() || [],
    components: oneLineComponents(),
    routeResults: getLatestRouteResults(),
    studies: getStudies() || {},
    studyAssessments: getStudyAssessments() || {},
    designBasis: getDesignBasis(),
    acceptedFindings: getDrcAcceptedFindings(),
    deviceCatalog,
  };
}
