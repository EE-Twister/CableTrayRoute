/** The rotor check of N-1 Contingency puts the power on the machine's own rating, as its inertia H is. */
import assert from 'node:assert/strict';
import { describe, it, beforeEach } from 'node:test';

const store = {};
global.localStorage = { getItem: key => store[key] ?? null, setItem: (key, value) => { store[key] = String(value); }, removeItem: key => { delete store[key]; } };
const { runContingency } = await import('../analysis/contingency.mjs');
const { buildLoadFlowModel } = await import('../analysis/loadFlowModel.js');
const { getOneLine, setOneLine } = await import('../dataStore.mjs');
const draw = components => setOneLine({ activeSheet: 0, sheets: [{ name: 'S1', components }] });

const twoLines = kw => ({
  buses: [{ id: 'S', busType: 'slack', baseKV: 13.8, Vm: 1, Va: 0 }, { id: 'G', label: 'GEN BUS', busType: 'PV', baseKV: 13.8, Vm: 1, Va: 0, generation: { kw, kvar: 0 } }],
  branches: [1, 2].map(index => ({ id: `L${index}`, from: 'S', to: 'G', impedance: { r: 0.01, x: 0.1 } })),
});
const check = (model, clearing, more = {}) => {
  const result = runContingency(model, { checkTransientStability: true, generatorInertiaH: 5, faultClearingTime_s: clearing, ...more });
  return { stable: result.contingencies[0].transientStability.stable, checked: result.contingencies[0].transientStability.checked, warnings: result.warnings };
};

describe('inertia and power on one base', () => {
  beforeEach(() => draw([]));

  // 5 MW on a 5 MVA machine, H 5 s, 30 degrees before a bolted fault: Pmax = 2 pu, so equal areas give
  // cos(dc) = 0.5 x (150 - 30) x pi/180 + cos 150 = 0.1812, dc = 79.6 degrees, and
  // t = sqrt(4 x 5 x 0.865 / (377 x 1)) = 0.214 s. With M = 2H/w both H and P are on the machine base:
  // archive.nptel.ac.in/content/storage2/courses/108106026/chapter2.pdf.
  it('finds the critical time of the hand calculation on any study base', () => {
    for (const baseMVA of [1, 5, 100]) {
      assert.equal(check(twoLines(5000), 0.21, { baseMVA }).stable, true, `0.21 s on ${baseMVA} MVA`);
      assert.equal(check(twoLines(5000), 0.22, { baseMVA }).stable, false, `0.22 s on ${baseMVA} MVA`);
      assert.equal(check(twoLines(5000), 0.3, { baseMVA }).stable, false, `0.3 s on ${baseMVA} MVA`);
    }
  });

  // Stevenson, example 14.1: H 3.27 on 1333 MVA is 43.55 on 100 MVA, so a machine far above the study base has more
  // inertia there, not less (tbc-python.fossee.in, Elements of Power System Analysis, chapter 14).
  it('gives a machine of any size the same time', () => {
    for (const kw of [500, 5000, 1333000]) assert.deepEqual([check(twoLines(kw), 0.21).stable, check(twoLines(kw), 0.22).stable], [true, false], `${kw} kW`);
  });

  it('says when there is no kVA rating', () => {
    assert.ok(check(twoLines(5000), 0.1).warnings.some(text => /GEN BUS has no kVA rating.*5000 kW/.test(text)));
  });
});

describe('the rating on the One-Line', () => {
  const plant = source => [
    { id: 'U', type: 'utility_source', voltage: 13800, connections: [{ target: 'B1' }] },
    { id: 'B1', type: 'bus', baseKV: 13.8, connections: [{ target: 'T1', sourcePort: 0, targetPort: 0 }] },
    { id: 'T1', type: 'transformer', subtype: 'two_winding', kva: 7500, voltage_primary: 13800, voltage_secondary: 4160, percent_z: 5.75, xr_ratio: 10, connections: [{ target: 'B2', sourcePort: 1 }] },
    { id: 'B2', type: 'bus', baseKV: 4.16, connections: [] },
    { id: 'CB', type: 'breaker', connections: [{ target: 'B2' }] },
    ...source,
  ];
  const run = (components, clearing) => { draw(components); return check(buildLoadFlowModel(getOneLine()), clearing); };
  const machine = (id, more = {}) => ({ id, type: 'generator', subtype: 'synchronous', kw: 2500, operating_kw: 2500, kva: 6250, connections: [{ target: 'CB' }], ...more });

  it('counts the kVA of a machine that runs at part load', () => {
    // 2.5 MW on 6.25 MVA is 0.4 pu: t = 0.214 x sqrt(1 / 0.4) = 0.339 s.
    const at = clearing => run(plant([machine('G1')]), clearing);
    assert.deepEqual([at(0.33).stable, at(0.345).stable, at(0.33).warnings], [true, false, []]);
  });

  it('does not lend the inertia of a machine that is not running', () => {
    // The spare has no output, so 2.5 MW still turns on 2.5 MVA: 0.214 s.
    const at = clearing => run(plant([machine('G1', { kva: 2500 }), machine('G2', { operating_kw: 0 })]), clearing);
    assert.deepEqual([at(0.21).stable, at(0.225).stable], [true, false]);
  });

  it('leaves out an inverter, which has no rotor', () => {
    const result = run(plant([{ id: 'PV1', type: 'pv_inverter', subtype: 'pv_inverter', kw: 1000, rated_kva: 1100, connections: [{ target: 'CB' }] }]), 0.5);
    assert.equal(result.checked, false);
    assert.ok(result.warnings.some(text => /inverter\. It has no rotor/.test(text)), result.warnings.join(' | '));
  });
});
