// @ts-check
/** Answers of the power quality, protection check and inverter pages. Each study gets its function in a file beside this one. */
import { registerStudyAnswers } from '../studyAnswers.mjs';
import { describeCapacitorBank } from './capacitorBankAnswer.mjs';

registerStudyAnswers({
  capacitorBank: { describe: describeCapacitorBank, page: 'capacitorbank.html' },
});
