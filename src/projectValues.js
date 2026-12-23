/**
 * The open project's values, each with where it comes from, for a page to fill and tag its fields.
 *
 *   const values = readProjectValues();
 *   linkFieldsToProject({ fields: { 'load-current': values.cable(picked).currentA } });
 *
 * Read again after the project changes; one reader is a picture of the project at that moment.
 */
import {
  getCables, getConduits, getDesignBasis, getDuctbanks, getEquipment, getLoads, getOneLine, getStudies, getStudyAssessments, getTrays,
} from '../dataStore.mjs';
import { createProjectValues } from '../analysis/projectValues.mjs';

/** The project's records as createProjectValues() and the coverage readers take them. */
export function readValueProject() {
  return {
    cables: getCables() || [],
    trays: getTrays() || [],
    conduits: getConduits() || [],
    ductbanks: getDuctbanks() || [],
    loads: getLoads() || [],
    equipment: getEquipment() || [],
    components: (getOneLine()?.sheets ?? []).flatMap(sheet => sheet.components ?? []),
    studies: getStudies() || {},
    studyAssessments: getStudyAssessments() || {},
    designBasis: getDesignBasis(),
  };
}

export const readProjectValues = () => createProjectValues(readValueProject());
