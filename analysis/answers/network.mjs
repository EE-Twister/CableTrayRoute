// @ts-check
/** Answers of the studies that run on the One-Line network. Add a study here with its function in a file beside it. */
import { registerStudyAnswers } from '../studyAnswers.mjs';
import { describeArcFlash, describeLoadFlow, describeShortCircuit } from './networkAnswers.mjs';

registerStudyAnswers({
  loadFlow: { describe: describeLoadFlow, page: 'loadFlow.html' },
  shortCircuit: { describe: describeShortCircuit, page: 'shortCircuit.html' },
  arcFlash: { describe: describeArcFlash, page: 'arcFlash.html' },
});
