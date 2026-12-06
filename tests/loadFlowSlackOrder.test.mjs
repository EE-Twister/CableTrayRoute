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
