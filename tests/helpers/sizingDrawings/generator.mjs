import { runGeneratorSizingAnalysis } from '../../../analysis/generatorSizing.mjs';
import { generatorSizeChart } from '../../../src/sizing/generatorChart.mjs';

const run = more => generatorSizeChart(runGeneratorSizingAnalysis({ loads: [{ label: 'Plant', kw: 200, demandFactor: 1 }], motorHp: 50, ...more }));

export default {
  charts: {
    'what decides the generator': run(), 'the same without a motor': run({ motorHp: 0 }), 'the same on a high, hot site': run({ altitudeFt: 9500, ambientC: 55 }),
    'the same above the largest set': run({ loads: [{ kw: 2600, demandFactor: 1 }], motorHp: 3000 }), 'the same for a small load': run({ loads: [{ kw: 3, demandFactor: 1 }], motorHp: 0 }),
  },
};
