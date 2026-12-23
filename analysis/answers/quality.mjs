// @ts-check
/** Answers of the power quality, protection check and inverter pages. Each study gets its function in a file beside this one. */
import { registerStudyAnswers } from '../studyAnswers.mjs';
import { describeCapacitorBank } from './capacitorBankAnswer.mjs';
import { describeDcShortCircuit } from './dcShortCircuitAnswer.mjs';
import { describeDerInterconnect } from './derInterconnectAnswer.mjs';
import { describeDifferentialProtection } from './differentialAnswer.mjs';
import { describeEquipmentEvaluation } from './equipmentEvaluationAnswer.mjs';
import { describeFrequencyScan, describeHarmonicNetwork, describeHarmonicScan, describeHarmonicSources } from './harmonicsAnswer.mjs';
import { describeIbr } from './ibrAnswer.mjs';
import { describeInsulationCoordination } from './insulationCoordinationAnswer.mjs';
import { describeVoltageFlicker } from './voltageFlickerAnswer.mjs';

registerStudyAnswers({
  capacitorBank: { describe: describeCapacitorBank, page: 'capacitorbank.html' },
  dcShortCircuit: { describe: describeDcShortCircuit, page: 'dcshortcircuit.html' },
  derInterconnect: { describe: describeDerInterconnect, page: 'derinterconnect.html' },
  differentialProtection: { describe: describeDifferentialProtection, page: 'differentialprotection.html' },
  equipmentEvaluation: { describe: describeEquipmentEvaluation, page: 'equipmentevaluation.html' },
  frequencyScan: { describe: describeFrequencyScan, page: 'frequencyscan.html' },
  harmonicNetwork: { describe: describeHarmonicNetwork, page: 'harmonics.html' },
  harmonics: { describe: describeHarmonicSources, page: 'harmonics.html' },
  harmonicScan: { describe: describeHarmonicScan, page: 'harmonics.html' },
  ibr: { describe: describeIbr, page: 'ibr.html' },
  insulationCoordination: { describe: describeInsulationCoordination, page: 'insulationcoordination.html' },
  voltageFlicker: { describe: describeVoltageFlicker, page: 'voltageflicker.html' },
});
