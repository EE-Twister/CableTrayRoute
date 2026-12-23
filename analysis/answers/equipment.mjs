// @ts-check
/** Answers of the battery, generator, bus duct, grounding and other equipment and site studies. Each study gets its function in a file beside this one. */
import { registerStudyAnswers } from '../studyAnswers.mjs';
import { describeBessHazard } from './bessHazardAnswer.mjs';

registerStudyAnswers({
  bessHazard: { describe: describeBessHazard, page: 'bessHazard.html' },
});
