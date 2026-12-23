// @ts-check
/** Answers of the wind, seismic, support and load combination pages. Each study gets its function in a file beside this one. */
import { registerStudyAnswers } from '../studyAnswers.mjs';
import { describeSeismicBracing, describeStructuralCombinations, describeSupportSpan, describeWindLoad } from '../structuralAnswers.mjs';

registerStudyAnswers({
  windLoad: { describe: describeWindLoad, page: 'windload.html' },
  seismicBracing: { describe: describeSeismicBracing, page: 'seismicBracing.html' },
  supportSpan: { describe: describeSupportSpan, page: 'supportspan.html' },
  structuralCombinations: { describe: describeStructuralCombinations, page: 'structuralcombinations.html' },
});
