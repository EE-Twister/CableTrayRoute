// @ts-check
/** Answers of the wind, seismic, support, load combination and overhead line pages. Each study gets its function in a file beside this one. */
import { registerStudyAnswers } from '../studyAnswers.mjs';
import { describeSagTension } from './sagTensionAnswer.mjs';
import { describeSubstationLayout } from './substationLayoutAnswer.mjs';
import { describeSeismicBracing, describeStructuralCombinations, describeSupportSpan, describeWindLoad } from '../structuralAnswers.mjs';

registerStudyAnswers({
  windLoad: { describe: describeWindLoad, page: 'windload.html' },
  seismicBracing: { describe: describeSeismicBracing, page: 'seismicBracing.html' },
  supportSpan: { describe: describeSupportSpan, page: 'supportspan.html' },
  structuralCombinations: { describe: describeStructuralCombinations, page: 'structuralcombinations.html' },
  sagTension: { describe: describeSagTension, page: 'sagtension.html' },
  substationLayout: { describe: describeSubstationLayout, page: 'substationlayout.html' },
});
