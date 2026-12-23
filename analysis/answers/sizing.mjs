// @ts-check
/** Answers of the cable sizing pages. Add a study here with its function beside it in this folder. */
import { registerStudyAnswers } from '../studyAnswers.mjs';
import { describeBatterySizing } from './batteryAnswer.mjs';
import { describeBusDuctSizing } from './busDuctAnswer.mjs';
import { describeDemandSchedule } from './demandAnswer.mjs';
import { describeGeneratorSizing } from './generatorAnswer.mjs';
import { describeIec60287 } from './cableRatingAnswer.mjs';
import { describeHeatTrace, describeHeatTraceBranches } from './heatTraceAnswer.mjs';
import { describeSustainability } from './sustainabilityAnswer.mjs';
import { describeCableThermalEnvironment } from './thermalEnvAnswer.mjs';
import { describeVoltageDrop } from './voltageDropAnswer.mjs';

registerStudyAnswers({
  batterySizing: { describe: describeBatterySizing, page: 'battery.html' },
  busDuctSizing: { describe: describeBusDuctSizing, page: 'busdust.html' },
  demandSchedule: { describe: describeDemandSchedule, page: 'demandschedule.html' },
  generatorSizing: { describe: describeGeneratorSizing, page: 'generatorsizing.html' },
  heatTraceSizing: { describe: describeHeatTrace, page: 'heattracesizing.html' },
  heatTraceSizingCircuits: { describe: describeHeatTraceBranches, page: 'heattracesizing.html' },
  iec60287: { describe: describeIec60287, page: 'iec60287.html' },
  cableThermalEnvironment: { describe: describeCableThermalEnvironment, page: 'cablethermalenv.html' },
  sustainabilityFootprint: { describe: describeSustainability, page: 'sustainability.html' },
  voltageDropStudy: { describe: describeVoltageDrop, page: 'voltagedropstudy.html' },
});
