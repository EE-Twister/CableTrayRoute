// Load flow must not depend on the order the drawing lists its components in. The first bus used to
// become a second slack bus whenever it was not the source's bus, holding it at 1.0 pu.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildLoadFlowModel } from '../analysis/loadFlowModel.js';
import { runLoadFlow } from '../analysis/loadFlow.js';

const wire = (target, sourcePort = 0, targetPort = 0) => ({ target, sourcePort, targetPort });
const parts = {
  U: { id: 'U', type: 'utility_source', voltage: 4160, thevenin_mva: 50, xr_ratio: 10, connections: [wire('B0')] },
  B0: { id: 'B0', type: 'bus', subtype: 'Bus', voltage: 4160, connections: [wire('XF', 3, 0)] },
  XF: { id: 'XF', type: 'transformer', subtype: 'two_winding', kva: 500, voltage_primary: 4160, voltage_secondary: 480, percent_z: 5.75, xr_ratio: 6, connections: [wire('B1', 1, 0)] },
  B1: { id: 'B1', type: 'bus', subtype: 'Bus', voltage: 480, connections: [wire('LD')] },
  LD: { id: 'LD', type: 'load', subtype: 'load', voltage: 480, kw: 300, kvar: 150, connections: [] }
};
const voltages = order => {
  const oneLine = { activeSheet: 0, sheets: [{ name: 'Sheet 1', components: order.map(id => structuredClone(parts[id])) }] };
  const result = runLoadFlow(buildLoadFlowModel(oneLine), { baseMVA: 1, balanced: true });
  return Object.fromEntries(result.buses.map(bus => [bus.id, Number(bus.Vm.toFixed(6))]));
};

describe('load flow slack bus', () => {
  it('gives the same voltages whichever bus the drawing lists first', () => {
    const sourceFirst = voltages(['U', 'B0', 'XF', 'B1', 'LD']);
    assert.ok(sourceFirst.B1 < 0.99, 'the load sags its bus');
    assert.deepEqual(voltages(['B1', 'LD', 'U', 'B0', 'XF']), sourceFirst);
    assert.deepEqual(voltages(['LD', 'XF', 'B1', 'B0', 'U']), sourceFirst);
  });

  it('still takes the first bus as the source when no bus is the slack', () => {
    const model = {
      buses: [
        { id: 'A', baseKV: 0.48, connections: [{ target: 'B', impedance: { r: 0.01, x: 0.02 } }] },
        { id: 'B', baseKV: 0.48, load: { kw: 50, kvar: 20 }, connections: [] }
      ],
      branches: []
    };
    const result = runLoadFlow(model, { baseMVA: 1, balanced: true });
    const vm = Object.fromEntries(result.buses.map(bus => [bus.id, bus.Vm]));
    assert.equal(vm.A, 1);
    assert.ok(vm.B < 1);
  });
});

const flatOneLine = (list) => ({ activeSheet: 0, sheets: [{ name: 'Sheet 1', components: list.map(part => structuredClone(part)) }] });
const solve = (list, options = {}) => runLoadFlow(buildLoadFlowModel(flatOneLine(list)), { baseMVA: 1, balanced: true, ...options });
const byId = result => Object.fromEntries(result.buses.map(bus => [bus.id, Number(bus.Vm.toFixed(5))]));

describe('load flow reference bus choice', () => {
  const withInverter = [
    parts.U, { ...parts.B0, connections: [wire('XF', 3, 0)] }, parts.XF,
    { ...parts.B1, connections: [wire('LD'), wire('PVI')] }, parts.LD,
    { id: 'PVI', type: 'pv_inverter', subtype: 'pv_inverter', voltage: 480, kw: 50, connections: [] }
  ];
  const named = ids => ids.map(id => withInverter.find(part => part.id === id));

  it('uses the utility as the reference when an inverter is drawn before it', () => {
    const utilityFirst = solve(named(['U', 'B0', 'XF', 'B1', 'LD', 'PVI']));
    const inverterFirst = solve(named(['PVI', 'B1', 'LD', 'XF', 'B0', 'U']));
    assert.equal(utilityFirst.buses.find(bus => bus.id === 'B0').type, 'slack');
    assert.deepEqual(byId(inverterFirst), byId(utilityFirst));
    assert.equal(inverterFirst.buses.find(bus => bus.id === 'B1').type, 'PQ');
  });

  it('gives each separately fed service its own reference, in any drawing order', () => {
    const service = tag => [
      { ...parts.U, id: 'U' + tag, connections: [wire('B0' + tag)] },
      { ...parts.B0, id: 'B0' + tag, connections: [wire('XF' + tag, 3, 0)] },
      { ...parts.XF, id: 'XF' + tag, connections: [wire('B1' + tag, 1, 0)] },
      { ...parts.B1, id: 'B1' + tag, connections: [wire('LD' + tag)] },
      { ...parts.LD, id: 'LD' + tag, connections: [] }
    ];
    const a = service('A');
    const b = service('B');
    const both = solve([...a, ...b]);
    const apart = byId(both);
    // Each utility holds its own bus, a little under 1.0 pu behind its 50 MVA.
    assert.deepEqual(both.buses.filter(bus => bus.type === 'slack').map(bus => bus.id), ['B0A', 'B0B']);
    assert.ok(apart.B1A < 0.99 && apart.B0A > 0.99 && apart.B0A < 1 && apart.B0B === apart.B0A);
    const result = solve([...b.slice(1), ...a, b[0]]);
    assert.equal(result.converged, true);
    assert.deepEqual(byId(result), apart);
  });

  it('reports an unsourced section as de-energized, so the rest still solves', () => {
    const spare = [
      { id: 'SP', type: 'bus', subtype: 'Bus', voltage: 480, connections: [wire('SPL')] },
      { id: 'SPL', type: 'load', subtype: 'load', voltage: 480, kw: 10, kvar: 5, connections: [] }
    ];
    const result = solve([...spare, parts.U, parts.B0, parts.XF, parts.B1, parts.LD]);
    assert.equal(result.converged, true);
    assert.ok(result.warnings.some(text => /De-energized, no closed path from a source: SP \(10\.0 kW not served\)/.test(text)));
    const spareBus = result.buses.find(bus => bus.id === 'SP');
    assert.equal(spareBus.status, 'de-energized');
    assert.equal('Vm' in spareBus, false);
    const fed = { ...result, buses: result.buses.filter(bus => bus.id !== 'SP') };
    assert.deepEqual(byId(fed), byId(solve([parts.U, parts.B0, parts.XF, parts.B1, parts.LD])));
  });

  it('solves an unbalanced run when a breaker records its phase count as a number', () => {
    const breaker = { id: 'BRK', type: 'breaker', subtype: 'breaker', voltage: 480, phases: 3, connections: [wire('B2')] };
    const list = [
      parts.U, parts.B0, parts.XF,
      { ...parts.B1, connections: [wire('BRK')] }, breaker,
      { id: 'B2', type: 'bus', subtype: 'Bus', voltage: 480, connections: [wire('LD')] }, parts.LD
    ];
    const result = solve(list, { balanced: false });
    assert.equal(result.converged, true);
    assert.ok(result.buses.some(bus => bus.id === 'B2' && bus.Vm < 1));
  });
});
