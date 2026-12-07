// N-1 contingency can only report an overloaded branch when the load flow reports how loaded each
// branch is. It did not, so the overload check never fired.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const store = { 'base:oneLine': JSON.stringify({ sheets: [{ name: 'S1', components: [] }] }) };
global.localStorage = {
  getItem: key => (key in store ? store[key] : null),
  setItem: (key, value) => { store[key] = value; },
  removeItem: key => { delete store[key]; }
};

const { runLoadFlow } = await import('../analysis/loadFlow.js');
const { runContingency } = await import('../analysis/contingency.mjs');
const { buildLoadFlowModel } = await import('../analysis/loadFlowModel.js');

const cable = (id, rating) => ({ target: 'B', impedance: { r: 0.002, x: 0.001 }, rating, componentId: id, componentType: 'cable' });
const parallelCables = (rating) => ({
  buses: [
    { id: 'A', baseKV: 0.48, connections: [cable('C1', rating), cable('C2', rating)] },
    { id: 'B', baseKV: 0.48, load: { kw: 300, kvar: 0 }, connections: [] }
  ],
  branches: []
});

describe('branch loading in the load flow result', () => {
  it('reports a cable as a percentage of its ampacity', () => {
    const result = runLoadFlow(parallelCables(250), { baseMVA: 1, balanced: true });
    const line = result.lines.find(l => l.componentId === 'C1');
    assert.ok(Number.isFinite(line.loadingPct), 'loadingPct is present');
    const expected = (Math.max(line.fromCurrentA, line.toCurrentA) / 250) * 100;
    assert.ok(Math.abs(line.loadingPct - expected) < 1e-6);
    assert.ok(line.loadingPct > 60 && line.loadingPct < 85, `each cable carries about half: ${line.loadingPct}`);
  });

  it('leaves loading out when the branch has no usable rating', () => {
    const result = runLoadFlow(parallelCables(undefined), { baseMVA: 1, balanced: true });
    assert.equal(result.lines.find(l => l.componentId === 'C1').loadingPct, undefined);
  });
});

describe('N-1 contingency overloads', () => {
  it('flags the surviving parallel cable when its partner is lost', () => {
    const result = runContingency(parallelCables(250), { baseMVA: 1 });
    assert.equal(result.baseCase.violations?.length ?? 0, 0, 'both cables carry the load in the base case');
    const lossOfC1 = result.contingencies.find(c => c.branchId === 'C1');
    const overload = lossOfC1.violations.find(v => v.type === 'overload');
    assert.ok(overload, 'losing C1 overloads C2');
    assert.ok(overload.magnitude > 100);
    assert.equal(lossOfC1.critical, true);
  });

  it('does not flag it when the surviving cable can carry the whole load', () => {
    const result = runContingency(parallelCables(600), { baseMVA: 1 });
    assert.equal(result.contingencies.find(c => c.branchId === 'C1').violations.some(v => v.type === 'overload'), false);
  });

  it('flags the surviving transformer when its parallel twin is lost', () => {
    const wire = (target, sourcePort = 0, targetPort = 0) => ({ target, sourcePort, targetPort });
    const xf = id => ({ id, type: 'transformer', subtype: 'two_winding', kva: 500, voltage_primary: 4160, voltage_secondary: 480, percent_z: 5.75, xr_ratio: 6, connections: [wire('B1', 1, 0)] });
    const list = [
      { id: 'U', type: 'utility_source', voltage: 4160, thevenin_mva: 50, xr_ratio: 10, connections: [wire('B0')] },
      { id: 'B0', type: 'bus', subtype: 'Bus', voltage: 4160, connections: [wire('X1', 3, 0), wire('X2', 3, 0)] },
      xf('X1'), xf('X2'),
      { id: 'B1', type: 'bus', subtype: 'Bus', voltage: 480, connections: [wire('LD')] },
      { id: 'LD', type: 'load', subtype: 'load', voltage: 480, kw: 560, kvar: 100, connections: [] }
    ];
    const model = buildLoadFlowModel({ activeSheet: 0, sheets: [{ name: 'Sheet 1', components: list }] });
    const result = runContingency(model, { baseMVA: 1 });
    const lossOfX1 = result.contingencies.find(c => c.branchId === 'X1');
    assert.ok(lossOfX1, 'X1 is enumerated as a branch');
    assert.ok(lossOfX1.violations.some(v => v.type === 'overload'), 'X2 is overloaded without X1');
    assert.equal(result.baseCase.violations?.some(v => v.type === 'overload') ?? false, false);
  });
});
