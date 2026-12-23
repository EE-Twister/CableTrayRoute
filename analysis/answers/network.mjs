// @ts-check
/** Answers of the studies that run on the One-Line network. Add a study here with its function in a file beside it. */
import { registerStudyAnswers } from '../studyAnswers.mjs';
import { describeArcFlash, describeIec60909, describeLoadFlow, describeShortCircuit } from './networkAnswers.mjs';

registerStudyAnswers({
  loadFlow: { describe: describeLoadFlow, page: 'loadFlow.html' },
  shortCircuit: { describe: describeShortCircuit, page: 'shortCircuit.html' },
  iec60909: { describe: describeIec60909, page: 'iec60909.html' },
  arcFlash: { describe: describeArcFlash, page: 'arcFlash.html' },
});
