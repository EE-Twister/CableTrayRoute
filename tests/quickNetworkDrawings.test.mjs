/** The drawings and charts of the quick network: no words over each other or cut off, on a phone and with any numbers. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readSketchField, sketchNode } from '../src/components/inputSketch.mjs';
import { findLayoutProblems } from '../src/components/svgLayoutCheck.mjs';
import { chartNode } from '../src/components/chartKit.mjs';
import { arcSketchFields, drawArcSide, drawNetwork, networkSketchFields } from '../src/quick-network/quickSketches.mjs';
import { energyTimeChart } from '../src/quick-network/arcCharts.mjs';
import { faultWaveChart, iecCurrentsExplained } from '../src/quick-network/faultWave.mjs';
import { shareChart } from '../src/quick-network/shareChart.mjs';
import { QUICK_EXAMPLE, runQuickShortCircuit } from '../analysis/quickNetwork.mjs';
import { runQuickArcFlash } from '../analysis/quickArcFlash.mjs';

const WIDTHS = [280, 320, 500, 640];
const read = (fields, given) => Object.fromEntries(Object.entries(fields).map(([key, field]) => {
  const value = readSketchField(key, { ...field, input: undefined, read: undefined, value: given[key] });
  return [key, key.startsWith('has') ? { ...value, value: Boolean(given[key]) } : value];
}));
const words = node => (typeof node === 'string' ? node : (node?.children || []).map(words).join(' '));

const NETWORK = { known: 'supply', supplyKv: 13.8, supplyLevel: 500, supplyUnit: 'MVA', supplyXr: 10, hasTransformer: true, xfmrKva: 1500, xfmrZ: 5.75, xfmrSecondaryV: 480, hasCable: true, cableSize: '500 kcmil', cableMaterial: 'Copper', cableSets: 4, cableLengthFt: 100, motorHp: 400, ratingKa: 35, clearing: 'time', clearingTimeS: 0.2, atSupply: 22, atTransformer: 31.3, atBus: 28 };
const ARC = { workingDistanceMm: 24, gapMm: 32, electrodes: 'VCB', heightMm: 20, boundary: 70.1, boundaryText: '5.8 ft', energy: '6.7 cal/cm²' };

describe('quick network drawings', () => {
  it('draws any network without words running into each other', () => {
    const given = {
      full: NETWORK, empty: { known: 'supply', hasTransformer: true, hasCable: true }, bare: { ...NETWORK, hasTransformer: false, hasCable: false, motorHp: '' },
      known: { known: 'equipment', knownV: 480, knownKa: 30, clearing: 'device', atBus: 30 },
      huge: { ...NETWORK, supplyKv: 13800.123, supplyLevel: 123456789, xfmrKva: 1000000, cableLengthFt: 123456.789, cableSets: 48, motorHp: 1234567, atSupply: 1234.5, atTransformer: 9999.9, atBus: 9999.9 },
    };
    for (const [name, values] of Object.entries(given)) {
      for (const width of WIDTHS) assert.deepEqual(findLayoutProblems(sketchNode({ title: 'Network', draw: drawNetwork, width }, read(networkSketchFields(), values))), [], `${name} at ${width} px`);
    }
    const drawn = words(sketchNode({ title: 'Network', draw: drawNetwork, width: 320 }, read(networkSketchFields(), NETWORK)));
    for (const text of ['13.8 kV', '500 MVA', '1500 kVA', '5.75%', '4 x 500 kcmil', '100 ft', 'Motors, 400 hp running', '28 kA']) assert.ok(drawn.includes(text), text);
  });

  it('draws the arc with the worker and the boundary on their true sides', () => {
    const given = {
      usual: ARC, empty: {}, low: { ...ARC, boundary: 10, boundaryText: '0.8 ft', electrodes: 'HCB' }, far: { ...ARC, boundary: 900, boundaryText: '75 ft', electrodes: 'VCBB' },
      open: { ...ARC, electrodes: 'HOA' }, huge: { ...ARC, workingDistanceMm: 100000 },
    };
    for (const [name, values] of Object.entries(given)) {
      for (const width of WIDTHS) assert.deepEqual(findLayoutProblems(sketchNode({ title: 'Arc', draw: drawArcSide, width }, read(arcSketchFields(), values))), [], `${name} at ${width} px`);
    }
    assert.match(words(sketchNode({ title: 'Arc', draw: drawArcSide, width: 500 }, read(arcSketchFields(), given.low))), /closer than the worker/);
  });

  it('draws the fault current over time so that its peak is the ip of the study', () => {
    // At X/R 6 the peak factor is 1.02 + 0.98 e^(-3/6) = 1.614, so ip = 1.614 x √2 x I″k3.
    for (const [change, freqHz] of [[{}, 50], [{ xfmrXr: 25, supplyXr: 30, hasCable: false }, 60], [{ cableLengthFt: 1500, cableSets: 1 }, 50]]) {
      const { bus } = runQuickShortCircuit({ ...QUICK_EXAMPLE, ...change }, { method: 'IEC', freqHz, minTimeDelayS: 0.05, faultDurationS: 1, cMode: 'max' });
      const model = faultWaveChart(bus, { freqHz, minTimeDelayS: 0.05 });
      const highest = Math.max(...model.series[0].points.map(point => point[1]));
      assert.ok(Math.abs(highest / bus.ip - 1) < 0.04, `${highest} beside ip ${bus.ip}`);
      assert.ok(Math.abs(model.series[0].points[0][1]) < 1e-9 && model.series[0].points[1][1] > 0, 'the current starts at zero and rises');
      for (const width of WIDTHS) assert.deepEqual(findLayoutProblems(chartNode(model, { width })), [], `${width} px`);
    }
    assert.equal(faultWaveChart({ threePhaseKA: null }), null);
    assert.deepEqual(iecCurrentsExplained({}).map(row => row.value), ['–', '–', '–', '–']);
  });

  it('draws the charts', async () => {
    const inputs = [QUICK_EXAMPLE, { ...QUICK_EXAMPLE, hasTransformer: false, hasCable: false, supplyKv: 0.48, supplyUnit: 'kA', supplyLevel: 90 }, { ...QUICK_EXAMPLE, clearingTimeS: 0.004 }, { ...QUICK_EXAMPLE, clearingTimeS: 40 }];
    for (const input of inputs) {
      const { location } = await runQuickArcFlash(input);
      const { bus } = runQuickShortCircuit(input);
      for (const model of [energyTimeChart(location), shareChart(bus)]) {
        for (const width of WIDTHS) assert.deepEqual(findLayoutProblems(chartNode(model, { width })), [], `${model.title} at ${width} px, ${input.clearingTimeS} s`);
      }
    }
  });
});
