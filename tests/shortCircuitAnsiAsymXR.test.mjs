import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runShortCircuit } from '../analysis/shortCircuit.mjs';

// 13.8 kV utility, 1500 kVA 5.75% transformer, 480 V bus.
const plant = (lvXR) => [
  { id: 'U', type: 'utility_source', voltage: 13.8, thevenin_mva: 500, xr_ratio: 10, connections: [{ target: 'MV' }] },
  { id: 'MV', type: 'bus', subtype: 'Bus', voltage: 13.8, connections: [{ target: 'T1', targetPort: 0 }] },
  {
    id: 'T1', type: 'transformer', kva: 1500, percent_z: 5.75, voltage_primary: 13.8, voltage_secondary: 0.48, xr_ratio: 6,
    primary_connection: 'Delta', secondary_connection: 'Wye (Grounded)', connections: [{ target: 'LV', sourcePort: 1 }]
  },
  { id: 'LV', type: 'bus', subtype: 'Bus', tag: 'LV', voltage: 0.48, ...(lvXR === undefined ? {} : { xr_ratio: lvXR }), connections: [] }
];
const halfCyclePeak = (i3, xr) => i3 * Math.SQRT2 * (1 + Math.exp(-Math.PI / xr));

describe('ANSI asymmetrical current X/R', () => {
  it('uses the solved network X/R when the bus has no xr_ratio', () => {
    const lv = runShortCircuit(plant(), {}).LV;
    const solvedXR = lv.impedanceProvenance.totalX / lv.impedanceProvenance.totalR;
    assert.equal(lv.asymXRBasis, 'network');
    assert.ok(Math.abs(lv.asymXR - solvedXR) < 0.01);
    assert.ok(Math.abs(lv.asymKA - halfCyclePeak(lv.threePhaseKA, solvedXR)) < 0.02);
    // Before the fix a missing xr_ratio meant X/R 0.01, so no DC offset: I3 x sqrt2.
    assert.ok(lv.asymKA > lv.threePhaseKA * Math.SQRT2 * 1.5);
  });

  it('keeps an entered xr_ratio as the override', () => {
    const lv = runShortCircuit(plant(6), {}).LV;
    assert.equal(lv.asymXRBasis, 'entered');
    assert.equal(lv.asymXR, 6);
    assert.ok(Math.abs(lv.asymKA - halfCyclePeak(lv.threePhaseKA, 6)) < 0.02);
  });
});
