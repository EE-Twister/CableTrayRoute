// The one-line gives every new symbol an impedance of 0 + j0. On a cable with a length and ohms per
// 1000 ft that zero means "not entered", not a cable without impedance.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildLoadFlowModel } from '../../analysis/loadFlowModel.js';
import { runLoadFlow } from '../../analysis/loadFlow.js';

const near = (actual, expected, tolerance, message) => assert.ok(
  Math.abs(actual - expected) <= tolerance,
  `${message}: expected ${expected}, got ${actual}`
);

function solve(cable, load = { kw: 300, kvar: 100 }) {
  const model = buildLoadFlowModel({
    sheets: [{
      components: [
        { id: 'U', type: 'utility_source', connections: [{ target: 'A' }] },
        { id: 'A', type: 'bus', subtype: 'bus_Bus', baseKV: 0.48, connections: [{ target: 'C' }] },
        { id: 'C', type: 'cable', subtype: 'cable_cable', label: 'C-1', impedance: { r: 0, x: 0 }, ...cable, connections: [{ target: 'B', impedance: { r: 0, x: 0 } }] },
        { id: 'B', type: 'bus', subtype: 'bus_Bus', baseKV: 0.48, connections: [{ target: 'L' }] },
        { id: 'L', type: 'static_load', load, connections: [] }
      ]
    }]
  });
  const result = runLoadFlow(model, { baseMVA: 1 });
  assert.equal(result.converged, true);
  return { model, result, z: model.branches[0].impedance, vm: result.buses.find(bus => bus.id === 'B').Vm };
}

describe('one-line cable impedance in load flow', () => {
  it('works out the drop from length and ohms per 1000 ft', () => {
    const { result, z, vm } = solve({ length_ft: 500, r_ohm_per_kft: 0.05, x_ohm_per_kft: 0.04 });
    assert.deepEqual(z, { r: 0.025, x: 0.02 });
    // PR + QX = 300 kW x 0.025 + 100 kvar x 0.020 = 9500 V²; Z²S² = (0.025² + 0.02²) x (3e5² + 1e5²) = 1.025e8 V⁴.
    // V² = (V0² - 2 x 9500 + √((V0² - 19000)² - 4 x 1.025e8)) / 2 with V0 = 480
    //    = (211400 + √(4.468996e10 - 4.1e8)) / 2 = 210914, so V = 459.25 V = 0.95678 pu: a 4.3 % drop.
    near(vm, 0.95678, 5e-5, 'far-end voltage');
    assert.equal(result.warnings.some(text => /ideal tie/.test(text)), false);
  });

  it('divides by the parallel sets and scales with length', () => {
    const cable = { length_ft: 1000, r_ohm_per_kft: 0.0216, x_ohm_per_kft: 0.015 };
    assert.deepEqual(solve(cable).z, { r: 0.0216, x: 0.015 });
    const four = solve({ ...cable, parallel_sets: 4 }).z;
    near(four.r, 0.0054, 1e-12, 'r of 4 sets');
    near(four.x, 0.00375, 1e-12, 'x of 4 sets');
  });

  it('reads metric length and ohms per km the same way', () => {
    const { z } = solve({ length_m: 200, r_ohm_per_km: 0.16, x_ohm_per_km: 0.08 });
    near(z.r, 0.032, 1e-12, 'r');
    near(z.x, 0.016, 1e-12, 'x');
  });

  it('keeps an impedance that was entered, however small', () => {
    const length = { length_ft: 500, r_ohm_per_kft: 0.05, x_ohm_per_kft: 0.04 };
    assert.deepEqual(solve({ ...length, impedance: { r: 0.01, x: 0.02 } }).z, { r: 0.01, x: 0.02 });
    assert.deepEqual(solve({ impedance: { r: 1e-10, x: 0 } }).z, { r: 1e-10, x: 0 });
  });

  it('still treats a cable with no length or ohms as a tie, with the warning', () => {
    const { result, vm } = solve({});
    near(vm, 1, 1e-12, 'no drop');
    assert.ok(result.warnings.some(text => /Zero-impedance cable .* ideal tie/.test(text)));
  });

  it('works from the size when the ohms are still the library values, and says so when typed ohms do not fit it', () => {
    const cable = { length_ft: 500, material: 'copper', r_ohm_per_kft: 0.0216, x_ohm_per_kft: 0.015 };
    // Table 9, copper in PVC: #2 AWG 0.19 + j0.045 and 500 kcmil 0.027 + j0.039 ohm per 1000 ft.
    const two = solve({ ...cable, size_awg_kcmil: '#2 AWG' });
    near(two.z.r, 0.095, 1e-12, 'r of #2');
    near(two.z.x, 0.0225, 1e-12, 'x of #2');
    assert.equal(two.result.warnings.some(text => /Table 9/.test(text)), false);
    const typed = solve({ ...cable, size_awg_kcmil: '#2 AWG', r_ohm_per_kft: 0.05 });
    assert.deepEqual(typed.z, { r: 0.025, x: 0.0075 });
    assert.ok(typed.result.warnings.some(text => /C-1 is #2 AWG but carries 0\.05 .* about 0\.19/.test(text)));
  });
});
