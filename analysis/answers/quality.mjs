// @ts-check
/** Answers of the power quality, protection check and inverter pages. Each study gets its function in a file beside this one. */
import { registerStudyAnswers } from '../studyAnswers.mjs';
import { describeCapacitorBank } from './capacitorBankAnswer.mjs';
import { describeFrequencyScan, describeHarmonicNetwork, describeHarmonicScan, describeHarmonicSources } from './harmonicsAnswer.mjs';
import { describeVoltageFlicker } from './voltageFlickerAnswer.mjs';

registerStudyAnswers({
  capacitorBank: { describe: describeCapacitorBank, page: 'capacitorbank.html' },
  frequencyScan: { describe: describeFrequencyScan, page: 'frequencyscan.html' },
  harmonicNetwork: { describe: describeHarmonicNetwork, page: 'harmonics.html' },
  harmonics: { describe: describeHarmonicSources, page: 'harmonics.html' },
  harmonicScan: { describe: describeHarmonicScan, page: 'harmonics.html' },
  voltageFlicker: { describe: describeVoltageFlicker, page: 'voltageflicker.html' },
});
