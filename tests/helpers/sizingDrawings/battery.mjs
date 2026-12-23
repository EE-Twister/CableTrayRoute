import { runBatterySizingAnalysis } from '../../../analysis/batterySizing.mjs';
import { batteryBuildUp, batteryRuntimeChart, dutySectionChart } from '../../../src/sizing/batteryCharts.mjs';

const run = more => runBatterySizingAnalysis({ averageLoadKw: 50, peakLoadKw: 50, runtimeHours: 2, chemistry: 'lead-acid-agm', ambientTempC: 25, designMarginPct: 10, upsPowerFactor: 0.9, ...more });
const cold = { averageLoadKw: 250.5, peakLoadKw: 3000, runtimeHours: 8, ambientTempC: -30, designMarginPct: 50 };
const small = { averageLoadKw: 0.4, runtimeHours: 1, chemistry: 'lithium-ion' };
const duty = run({
  sizingMethod: 'manufacturer-duty-cycle', rackLayoutInputs: { dcBusVoltageV: 125, cellCapacityAh: 200 }, referenceCapacityAh: 100, temperatureCapacityFactor: 0.9, endOfLifeCapacityPct: 80,
  endVoltageVPerCell: 1.75, dischargeTableSource: 'Maker', dutyCyclePeriods: [[1, 250], [59, 80], [60, 25]].map(([durationMinutes, currentA]) => ({ durationMinutes, currentA })),
  manufacturerDischargeTable: [[1, 520], [5, 360], [15, 230], [60, 100], [120, 55]].map(([durationMinutes, ampsPerReferenceCapacity]) => ({ durationMinutes, ampsPerReferenceCapacity })),
});

export default {
  charts: {
    'why the bank is this big': batteryBuildUp(run()), 'the same for a very large load': batteryBuildUp(run(cold)), 'the same for a small one': batteryBuildUp(run(small)),
    'how long the bank runs': batteryRuntimeChart(run()), 'the same when it is too small': batteryRuntimeChart(run(cold)), 'the same for a small load': batteryRuntimeChart(run(small)), 'the same for one hour': batteryRuntimeChart(run({ runtimeHours: 1 })),
    'periods of a duty cycle': dutySectionChart(duty),
  },
};
