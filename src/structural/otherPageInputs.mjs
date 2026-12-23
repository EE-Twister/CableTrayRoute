/** What the other structural pages of the project already hold, each with where it is from (analysis/structuralProjectInputs.mjs). */
import { getStudies, getStudyAssessments, hasNamedProjectContext } from '../../dataStore.mjs';
import { structuralInputsFromProject } from '../../analysis/structuralProjectInputs.mjs';

/** @param {string} ownStudy the study of this page, whose own values don't count */
export function otherPageInputs(ownStudy) {
  if (!hasNamedProjectContext()) return {};
  const { [ownStudy]: _own, ...studies } = getStudies() || {};
  return structuralInputsFromProject({ studies, assessments: getStudyAssessments() });
}
