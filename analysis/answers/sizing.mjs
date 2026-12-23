// @ts-check
/** Answers of the cable sizing pages. Add a study here with its function beside it in this folder. */
import { registerStudyAnswers } from '../studyAnswers.mjs';
import { describeVoltageDrop } from './voltageDropAnswer.mjs';

registerStudyAnswers({
  voltageDropStudy: { describe: describeVoltageDrop, page: 'voltagedropstudy.html' },
});
