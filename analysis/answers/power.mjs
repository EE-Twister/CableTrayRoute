// @ts-check
/** Answers of the power system studies that aren't in network.mjs, such as harmonics, motor starting and stability. Each study gets its function in a file beside this one. */
import { registerStudyAnswers } from '../studyAnswers.mjs';
import { describeContingency } from './contingencyAnswer.mjs';
import { describeDispatch } from './dispatchAnswer.mjs';
import { describeProbabilistic, describeQuasiDynamic } from './loadVariationAnswers.mjs';
import { describeMotorStart } from './motorStartAnswer.mjs';
import { describeReliability } from './reliabilityAnswer.mjs';
import { describeTransientStability } from './transientStabilityAnswer.mjs';
import { describeVoltageStability } from './voltageStabilityAnswer.mjs';

registerStudyAnswers({
  contingency: { describe: describeContingency, page: 'contingency.html' },
  quasiDynamic: { describe: describeQuasiDynamic, page: 'quasidynamic.html' },
  probabilisticLoadFlow: { describe: describeProbabilistic, page: 'probabilisticloadflow.html' },
  voltageStability: { describe: describeVoltageStability, page: 'voltagestability.html' },
  transientStability: { describe: describeTransientStability, page: 'transientstability.html' },
  optimalPowerFlow: { describe: describeDispatch, page: 'optimalpowerflow.html' },
  reliability: { describe: describeReliability, page: 'reliability.html' },
  motorStart: { describe: describeMotorStart, page: 'motorStart.html' },
});
