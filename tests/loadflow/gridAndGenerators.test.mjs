// A utility feeds its bus through the impedance of its fault level, and a generator runs at the kW entered for it.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildLoadFlowModel } from '../../analysis/loadFlowModel.js';
import { runLoadFlow, voltageBehindImpedance } from '../../analysis/loadFlow.js';
import { renderLoadFlowResultsHtml } from '../../analysis/loadFlowResultsRenderer.js';
import { place, placeBus, placeTransformer, placeUtility } from '../helpers/oneLinePlacementFixture.mjs';

const load = (id, kw, kvar) => ({ id, type: 'static_load', subtype: 'static_load', kw, kvar, connections: [] });
const solve = (components, options = {}) => {
  const model = buildLoadFlowModel({ sheets: [{ components }] });
  const result = runLoadFlow(model, { baseMVA: 1, ...options });
  return { model, result, bus: id => result.buses.find(bus => bus.id === id) };
};
const near = (actual, expected, tolerance, label) => assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: expected ${expected}, got ${actual}`);

describe('a utility behind its fault level', () => {
  const plant = (mva, props = {}) => [placeUtility('U', 0.48, mva, ['B'], props), placeBus('B', 0.48, ['L']), load('L', 100, 50)];

  it('gives the voltage of the hand calculation', () => {
    // 50 MVA, X/R 10, on 1 MVA: Z = 0.02 pu, R = 0.00199007, X = 0.0199007. Load 0.1 + j0.05 pu.
    // V² = h + √(h² - |Z|²|S|²) with h = 1/2 - (P R + Q X) = 0.49880596, so V² = 0.9976069 and V = 0.998803.
    near(solve(plant(50)).bus('B').Vm, 0.998803, 1e-6, 'pu');
    near(voltageBehindImpedance(1, { re: 0.00199007, im: 0.0199007 }, { re: 0.1, im: 0.05 }), 0.998803, 1e-6, 'by the formula');
  });

  it('is the same network as one with that impedance drawn as a branch', () => {
    // 0.48² / 50 = 0.004608 ohm at X/R 10, ahead of a held bus, with a transformer and its own losses behind it.
    const r = 0.004608 / Math.sqrt(101);
    const behind = target => [placeBus('MV', 0.48, ['T']), placeTransformer('T', { kva: 500, z: 5, xr: 5, primaryKV: 0.48, secondaryKV: 0.208 }, 'LV'), placeBus('LV', 0.208, ['L']), load('L', 300, 150), ...target];
    const level = solve(behind([placeUtility('U', 0.48, 50, ['MV'])]));
    const drawn = solve(behind([placeUtility('U', 0.48, null, ['S']), placeBus('S', 0.48, ['Z']), { id: 'Z', type: 'cable', impedance: { r, x: 10 * r }, connections: [{ target: 'MV' }] }]));
    for (const id of ['MV', 'LV']) near(level.bus(id).Vm, drawn.bus(id).Vm, 1e-7, id);
    assert.ok(level.result.converged);
    // The loss in the utility's own network isn't the plant's.
    assert.ok(level.result.summary.totalLossKW < drawn.result.summary.totalLossKW);
  });

  it('holds 1.0 pu with no fault level entered, or where a bus is set as the slack', () => {
    assert.equal(solve(plant(null)).bus('B').Vm, 1);
    assert.equal(solve([plant(50)[0], { ...placeBus('B', 0.48, ['L']), busType: 'slack' }, load('L', 100, 50)]).bus('B').Vm, 1);
  });

  it('counts only what comes through the utility, not what an inverter on its bus makes', () => {
    const inverter = place('pv_inverter', 'PV', { kva: 100, mva: 0.1, rated_kva: 100, rated_kw: 100, volt_var_enabled: false }, ['B']);
    const { bus, result } = solve([placeUtility('U', 0.48, 50, ['B']), placeBus('B', 0.48, ['L']), load('L', 100, 0), inverter]);
    near(bus('B').Vm, 1, 1e-6, 'nothing is drawn from the utility');
    assert.equal(result.converged, true);
  });

  it('puts two utilities on one bus in parallel, and solves each phase', () => {
    const two = solve([placeUtility('U1', 0.48, 25, ['B']), placeUtility('U2', 0.48, 25, ['B']), placeBus('B', 0.48, ['L']), load('L', 100, 50)]);
    near(two.bus('B').Vm, 0.998803, 1e-6, 'two of 25 MVA are one of 50');
    const phases = solve(plant(50), { balanced: false }).result.buses;
    assert.equal(phases.length, 3);
    phases.forEach(row => near(row.Vm, 0.998803, 1e-6, `phase ${row.phase}`));
  });

  it('says when the load is more than the utility can deliver', () => {
    const { result } = solve([placeUtility('U', 0.48, 0.2, ['B']), placeBus('B', 0.48, ['L']), load('L', 100, 100)]);
    assert.equal(result.converged, false);
    assert.match(result.warnings.join(' '), /U can't deliver this load at the 0\.2 MVA fault level entered/);
  });

  it('says on the page how the source was taken, and what an A/B/C study leaves out', () => {
    const words = options => renderLoadFlowResultsHtml(solve(plant(50), options).result);
    assert.match(words(), /B reads 0\.9988 pu\. U is taken as 1\.00 pu with no load, behind its fault level of 50 MVA\./);
    assert.doesNotMatch(words(), /solved one by one/);
    assert.match(words({ balanced: false }), /Phases A, B and C are solved one by one.*3\.8% high/);
  });
});

describe('a generator', () => {
  const plant = props => [placeUtility('U', 0.48, null, ['A']), placeBus('A', 0.48, ['C']), { id: 'C', type: 'cable', impedance: { r: 0.01, x: 0.01 }, connections: [{ target: 'B' }] },
    placeBus('B', 0.48, ['L']), load('L', 200, 0), place('synchronous', 'G', props, ['B'])];

  it('gives the network its operating kW, and none until that is entered', () => {
    const running = solve(plant({ operating_kw: 150 }));
    assert.ok(running.bus('A').Pg > 49 && running.bus('A').Pg < 52, `${running.bus('A').Pg} kW from the utility`);
    assert.deepEqual(running.result.warnings, []);
    const blank = solve(plant({}));
    assert.ok(blank.bus('A').Pg > 200);
    assert.match(blank.result.warnings.join(' '), /No operating kW is entered for G, so it is taken as not running/);
    const standby = solve(plant({ operating_kw: 0 }));
    assert.equal(standby.bus('B').Vm, blank.bus('B').Vm);
    assert.deepEqual(standby.result.warnings, [], '0 is an answer');
  });

  it('supplies whatever the loads take where it is the only source', () => {
    const { result, bus } = solve([place('synchronous', 'G', {}, ['B']), placeBus('B', 0.48, ['L']), load('L', 200, 0)]);
    assert.equal(result.converged, true);
    near(bus('B').Pg, 200, 1e-6, 'kW');
    assert.equal(bus('B').Vm, 1, 'its regulator holds the voltage');
    assert.deepEqual(result.warnings, []);
  });
});
