// @ts-check
/** Answers of the power quality, protection check and inverter pages. Each study gets its function in a file beside this one. */
import { registerStudyAnswers } from '../studyAnswers.mjs';
import { describeCapacitorBank } from './capacitorBankAnswer.mjs';
import { describeVoltageFlicker } from './voltageFlickerAnswer.mjs';

registerStudyAnswers({
  capacitorBank: { describe: describeCapacitorBank, page: 'capacitorbank.html' },
  voltageFlicker: { describe: describeVoltageFlicker, page: 'voltageflicker.html' },
});
