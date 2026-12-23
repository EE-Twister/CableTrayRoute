import { runHeatTraceSizingAnalysis } from '../../../analysis/heatTraceSizing.mjs';
import { heatChart } from '../../../src/sizing/heatTraceView.mjs';

const run = more => heatChart(runHeatTraceSizingAnalysis({
  pipeNps: 1, insulationThicknessIn: 1, insulationType: 'mineralWool', lineLengthFt: 200, pipeMaterial: 'carbonSteel', environment: 'outdoor-sheltered', ambientTempC: -10, windSpeedMph: 5,
  maintainTempC: 40, voltageV: 240, heatTraceCableType: 'constantWattage', traceRunCount: 1, maxCircuitLengthFt: 300, safetyMarginPct: 15, ...more,
}));
export default {
  charts: {
    'heat lost and installed': run(),
    'heat trace that is too weak': run({ pipeNps: 12, insulationThicknessIn: 0.25, ambientTempC: -60, maintainTempC: 250, lineLengthFt: 5000 }),
    'cable not checked': run({ heatTraceCableType: 'selfRegulating' }),
    'no margin': run({ safetyMarginPct: 0, lineLengthFt: 1 }),
  },
};
