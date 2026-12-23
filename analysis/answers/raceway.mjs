// @ts-check
/** Answers of the raceway, fill and routing pages. Each study gets its function in a file beside this one. */
import { registerStudyAnswers } from '../studyAnswers.mjs';
import { describeConduitBendSchedule } from './conduitBendAnswer.mjs';

registerStudyAnswers({
  conduitBendSchedule: { describe: describeConduitBendSchedule, page: 'conduitbend.html' },
});
