// @ts-check
/** Answers of the battery, generator, bus duct, grounding and other equipment and site studies. Each study gets its function in a file beside this one. */
import { registerStudyAnswers } from '../studyAnswers.mjs';
import { describeBessHazard } from './bessHazardAnswer.mjs';
import { describeCathodicProtection } from './cathodicAnswer.mjs';
import { describeCyberCompliance } from './cyberAnswer.mjs';
import { describeDissimilarMetals } from './dissimilarMetalsAnswer.mjs';
import { describeGroundGrid } from './groundGridAnswer.mjs';
import { describeHazArea } from './hazAreaAnswer.mjs';
import { describeLightning } from './lightningAnswer.mjs';
import { describeLighting } from './lightingAnswer.mjs';

registerStudyAnswers({
  cathodicProtection: { describe: describeCathodicProtection, page: 'cathodicprotection.html' },
  cyberCompliance: { describe: describeCyberCompliance, page: 'cybercompliance.html' },
  dissimilarMetals: { describe: describeDissimilarMetals, page: 'dissimilarmetals.html' },
  groundGrid: { describe: describeGroundGrid, page: 'groundgrid.html' },
  hazAreaClassification: { describe: describeHazArea, page: 'hazareaclassification.html' },
  lightningProtection: { describe: describeLightning, page: 'lightningprotection.html' },
  lighting: { describe: describeLighting, page: 'lighting.html' },
  bessHazard: { describe: describeBessHazard, page: 'bessHazard.html' },
});
