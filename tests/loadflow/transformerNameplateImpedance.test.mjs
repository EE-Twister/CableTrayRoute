// The one-line stores a transformer's ohms on its low side. Load flow works in ohms on the high side,
// so it must take the impedance from the nameplate %Z and never read the stored ohms.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildLoadFlowModel } from '../../analysis/loadFlowModel.js';
import { runLoadFlow } from '../../analysis/loadFlow.js';
import { syncTransformerDefaults } from '../../utils/transformerProperties.js';

const near = (actual, expected, tolerance, message) => assert.ok(
  Math.abs(actual - expected) <= tolerance,
  `${message}: expected ${expected}, got ${actual}`
);

/** A transformer as the one-line saves it: nameplate fields plus the ohms the editor computes. */
function placedTransformer(fields, connections) {
  const transformer = { id: 'T', type: 'transformer', subtype: 'transformer_two_winding', label: 'T-1', impedance: { r: 0, x: 0 }, ...fields, connections };
  syncTransformerDefaults(transformer, { forceBase: true });
  return transformer;
}

function drawing({ highKV = 13.8, lowKV = 0.48, transformer, load }) {
  return {
    sheets: [{
      components: [
        { id: 'U', type: 'utility_source', subtype: 'utility_source_utility', connections: [{ target: 'HV' }] },
        { id: 'HV', type: 'bus', subtype: 'bus_Bus', baseKV: highKV, connections: [{ target: 'T', sourcePort: 0, targetPort: 0 }] },
        transformer,
        { id: 'LV', type: 'bus', subtype: 'bus_Bus', baseKV: lowKV, connections: [{ target: 'L' }] },
        { id: 'L', type: 'static_load', subtype: 'static_load_static_load', load, connections: [] }
      ]
    }]
  };
}

const solve = oneLine => {
  const model = buildLoadFlowModel(oneLine);
  const result = runLoadFlow(model, { baseMVA: 10 });
  assert.equal(result.converged, true);
  return { model, result, bus: id => result.buses.find(bus => bus.id === id) };
};

describe('transformer impedance in load flow', () => {
  it('uses %Z, not the stored low-side ohms, for a 13.8/0.48 kV unit', () => {
    const transformer = placedTransformer(
      { kva: 1500, percent_z: 5.75, xr_ratio: 6, volts_primary: 13800, volts_secondary: 480 },
      [{ target: 'LV', sourcePort: 1, targetPort: 0 }]
    );
    // What the editor stored: 0.48²/1.5 x 0.0575 = 0.00883 ohm.
    near(Math.hypot(transformer.impedance.r, transformer.impedance.x), 0.008832, 1e-6, 'stored ohms');
    const { model, result, bus } = solve(drawing({ transformer, load: { kw: 1200, kvar: 900 } }));

    // 13.8²/1.5 x 0.0575 = 7.3002 ohm; X/R 6 gives r = 7.3002/√37 = 1.2001, x = 7.2009.
    near(model.branches[0].impedance.r, 1.2001, 1e-3, 'r');
    near(model.branches[0].impedance.x, 7.2009, 1e-3, 'x');
    // On 1.5 MVA: r = 0.0575/√37 = 0.009453, x = 0.056718, P = 0.8, Q = 0.6.
    // V⁴ + (2(Pr + Qx) - 1)V² + z²(P² + Q²) = 0
    // V² = (0.916814 + √(0.916814² - 4 x 0.00330625)) / 2 = 0.913193, so V = 0.95561 (458.7 V).
    near(bus('LV').Vm, 0.95561, 1e-4, 'LV voltage');
    near(bus('LV').voltageV, 458.7, 0.1, 'LV volts');
    // Loss = I²r = (1/0.913193) x 0.009453 x 1500 kW = 15.53 kW.
    near(result.summary.totalLossKW, 15.53, 0.02, 'loss');
  });

  it('gives the same answer whether or not ohms are stored, and for either port order', () => {
    const fields = { kva: 1500, percent_z: 5.75, xr_ratio: 6, volts_primary: 13800, volts_secondary: 480 };
    const load = { kw: 1200, kvar: 900 };
    const stored = placedTransformer(fields, [{ target: 'LV', sourcePort: 1, targetPort: 0 }]);
    const blank = { ...stored, impedance: { r: 0, x: 0 } };
    const noPorts = { ...stored, connections: [{ target: 'LV' }, { target: 'HV' }] };
    const expected = solve(drawing({ transformer: stored, load })).bus('LV').Vm;
    near(solve(drawing({ transformer: blank, load })).bus('LV').Vm, expected, 1e-12, 'no stored ohms');
    near(solve(drawing({ transformer: noPorts, load })).bus('LV').Vm, expected, 1e-12, 'no ports drawn');
  });

  it('is right for a low-ratio 480/208 V unit', () => {
    const transformer = placedTransformer(
      { kva: 75, percent_z: 2.5, xr_ratio: 2, volts_primary: 480, volts_secondary: 208 },
      [{ target: 'LV', sourcePort: 1, targetPort: 0 }]
    );
    const { bus } = solve(drawing({ highKV: 0.48, lowKV: 0.208, transformer, load: { kw: 60, kvar: 45 } }));
    // r = 0.025/√5 = 0.011180, x = 0.022361, P = 0.8, Q = 0.6: Pr + Qx = 0.022361.
    // V² = (0.955279 + √(0.955279² - 4 x 0.000625)) / 2 = 0.954624, so V = 0.97705.
    near(bus('LV').Vm, 0.97705, 1e-4, 'LV voltage');
  });

  it('puts each winding pair of a three-winding unit on its own nameplate', () => {
    const transformer = placedTransformer({
      subtype: 'transformer_three_winding',
      kva_hv: 25000, kva_lv: 10000, kva_tv: 5000,
      volts_hv: 115000, volts_lv: 13800, volts_tv: 4160,
      z_hv_lv_percent: 8, z_hv_tv_percent: 10, z_lv_tv_percent: 12, xr_ratio: 10
    }, [{ target: 'HV', sourcePort: 0 }, { target: 'LV', sourcePort: 1 }, { target: 'TV', sourcePort: 2 }]);
    const oneLine = drawing({ highKV: 115, lowKV: 13.8, transformer, load: { kw: 8000, kvar: 6000 } });
    oneLine.sheets[0].components.push({ id: 'TV', type: 'bus', subtype: 'bus_Bus', baseKV: 4.16, connections: [] });
    const { model } = solve(oneLine);
    const ohms = to => { const z = model.branches.find(branch => branch.to === to).impedance; return Math.hypot(z.r, z.x); };
    // Percent is on the smaller winding: 115²/10 x 0.08 = 105.8 ohm and 115²/5 x 0.10 = 264.5 ohm.
    near(ohms('LV'), 105.8, 1e-6, 'HV-LV ohms');
    near(ohms('TV'), 264.5, 1e-6, 'HV-TV ohms');
  });

  it('keeps entered ohms on an imported transformer with no nameplate, and says so', () => {
    const transformer = { id: 'T', type: 'transformer', subtype: 'two_winding', label: 'T-1', impedance: { r: 1.2, x: 7.2 }, connections: [{ target: 'LV', sourcePort: 1 }] };
    const { model, result } = solve(drawing({ transformer, load: { kw: 100, kvar: 50 } }));
    assert.deepEqual(model.branches[0].impedance, { r: 1.2, x: 7.2 });
    assert.ok(result.warnings.some(text => /T-1 has no %Z and kVA/.test(text)));
  });
});
