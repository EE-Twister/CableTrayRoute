// @ts-check
/** Answers of the cable sizing pages. Add a study here with its function beside it in this folder. */
import { registerStudyAnswers } from '../studyAnswers.mjs';
import { describeBatterySizing } from './batteryAnswer.mjs';
import { describeVoltageDrop } from './voltageDropAnswer.mjs';

registerStudyAnswers({
  batterySizing: { describe: describeBatterySizing, page: 'battery.html' },
  voltageDropStudy: { describe: describeVoltageDrop, page: 'voltagedropstudy.html' },
});
