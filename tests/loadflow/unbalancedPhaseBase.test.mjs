// An A/B/C study solves one phase at a time. Each phase carries a third of the three-phase base, so a
// balanced load must give the same volts, amps, losses and loading as the balanced study.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runLoadFlow } from '../../analysis/loadFlow.js';
import { resolveCableStudyInputs } from '../../analysis/voltageDropStudy.mjs';

const near = (actual, expected, tolerance, message) => assert.ok(
  Math.abs(actual - expected) <= tolerance,
  `${message}: expected ${expected}, got ${actual}`
);

const feeder = (load, branch = {}) => ({
  buses: [
    { id: 'S', busType: 'slack', baseKV: 0.48 },
    { id: 'L', busType: 'PQ', baseKV: 0.48, load }
  ],
  branches: [{ id: 'F', type: 'cable', from: 'S', to: 'L', impedance: { r: 0.02, x: 0.02 }, rating: 400, ...branch }]
});
const row = (result, list, phase, id) => result[list].find(item => item.phase === phase && (item.id === id));

describe('A/B/C load flow', () => {
  for (const baseMVA of [1, 100]) {
    it(`matches the balanced study for a balanced load on a ${baseMVA} MVA base`, () => {
      const model = feeder({ kw: 300, kvar: 100 });
      const balanced = runLoadFlow(model, { baseMVA, balanced: true });
      const phases = runLoadFlow(model, { baseMVA, balanced: false });
      assert.equal(phases.converged, true);
      // V² = (V0² - 2(PR + QX) + √((V0² - 2(PR + QX))² - 4Z²S²)) / 2, with V0 = 480,
      // PR + QX = 8000 and Z²S² = 0.0008 x 1e11 = 8e7: V = 462.63 V = 0.96381 pu.
      // I = 316.23 kVA / (√3 x 0.46263 kV) = 394.6 A.
      for (const phase of ['A', 'B', 'C']) {
        near(row(phases, 'buses', phase, 'L').Vm, 0.96381, 1e-5, `${phase} voltage`);
        near(row(phases, 'lines', phase, 'F').amps, 394.6, 0.1, `${phase} amps`);
        near(row(phases, 'lines', phase, 'F').loadingPct, 98.7, 0.1, `${phase} cable loading`);
        near(row(phases, 'buses', phase, 'L').Pd, 100, 1e-9, `${phase} load`);
      }
      const lossKW = Object.values(phases.losses).reduce((sum, loss) => sum + loss.P, 0);
      near(lossKW, balanced.losses.P, 1e-3, 'three phases of loss');
      // 3I²R = 3 x 394.6² x 0.02 = 9.34 kW.
      near(lossKW, 9.34, 0.01, 'loss');
    });
  }

  it('gives a single-phase load its own line-to-neutral current', () => {
    const result = runLoadFlow(feeder({ A: { kw: 100, kvar: 0 }, B: { kw: 0, kvar: 0 }, C: { kw: 0, kvar: 0 } }), { baseMVA: 1, balanced: false });
    // From 277.13 V: V² = (76800 - 4000 + √(72800² - 4 x 0.0008 x 1e10)) / 2, V = 269.61 V = 0.97287 pu,
    // I = 100 kW / 269.61 V = 370.9 A (360.8 A at nominal voltage).
    near(row(result, 'buses', 'A', 'L').Vm, 0.97287, 1e-5, 'A voltage');
    near(row(result, 'lines', 'A', 'F').amps, 370.9, 0.1, 'A amps');
    assert.equal(row(result, 'buses', 'B', 'L').Vm, 1);
    near(row(result, 'lines', 'B', 'F').amps, 0, 1e-6, 'B amps');
  });

  it('loads a transformer phase against a third of its nameplate', () => {
    const model = feeder({ kw: 300, kvar: 0 }, { type: 'transformer', ratingKva: 500, impedance: { r: 0.0002, x: 0.001 } });
    const balanced = runLoadFlow(model, { baseMVA: 1, balanced: true }).lines[0].loadingPct;
    near(balanced, 60, 0.3, '300 kW on 500 kVA');
    near(row(runLoadFlow(model, { baseMVA: 1, balanced: false }), 'lines', 'A', 'F').loadingPct, balanced, 1e-3, 'phase A');
  });

  it('feeds the voltage drop study the full line current', () => {
    const cable = { tag: 'C-1', to_tag: 'L', operating_voltage: 480, phases: 3, length: 100 };
    const current = (load, options) => resolveCableStudyInputs([cable], [], runLoadFlow(feeder(load), { baseMVA: 1, ...options }))[0].est_load;
    // 316.23 kVA at 480 V is 380.4 A in either study; 100 kW on phase A alone is 360.8 A.
    near(current({ kw: 300, kvar: 100 }, { balanced: true }), 380.4, 0.1, 'balanced');
    near(current({ kw: 300, kvar: 100 }, { balanced: false }), 380.4, 0.1, 'A/B/C');
    near(current({ A: { kw: 100, kvar: 0 }, B: { kw: 0, kvar: 0 }, C: { kw: 0, kvar: 0 } }, { balanced: false }), 360.8, 0.1, 'phase A only');
  });
});
