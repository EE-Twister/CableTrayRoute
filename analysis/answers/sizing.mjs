// @ts-check
/** Answers of the cable sizing pages. Add a study here with its function beside it in this folder. */
import { registerStudyAnswers } from '../studyAnswers.mjs';
import { describeBatterySizing } from './batteryAnswer.mjs';
import { describeBusDuctSizing } from './busDuctAnswer.mjs';
import { describeGeneratorSizing } from './generatorAnswer.mjs';
import { describeVoltageDrop } from './voltageDropAnswer.mjs';

registerStudyAnswers({
  batterySizing: { describe: describeBatterySizing, page: 'battery.html' },
  busDuctSizing: { describe: describeBusDuctSizing, page: 'busdust.html' },
  generatorSizing: { describe: describeGeneratorSizing, page: 'generatorsizing.html' },
  voltageDropStudy: { describe: describeVoltageDrop, page: 'voltagedropstudy.html' },
});
