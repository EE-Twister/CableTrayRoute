// @ts-check
/** Answers of the power system studies that aren't in network.mjs, such as harmonics, motor starting and stability. Each study gets its function in a file beside this one. */
import { registerStudyAnswers } from '../studyAnswers.mjs';
import { describeMotorStart } from './motorStartAnswer.mjs';

registerStudyAnswers({
  motorStart: { describe: describeMotorStart, page: 'motorStart.html' },
});
