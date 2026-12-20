import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyBusBaseKV,
  applyCableResultToConnection,
  componentsAreLinked,
  createConnectionBuilder,
  hasForwardConnection
} from '../src/one-line/connectionBuilderModel.mjs';

const meta = {
  bus: { type: 'bus', width: 200, height: 20 },
  breaker: { type: 'breaker' },
  transformer: { type: 'transformer' }
};

function makeDiagram(components, { cables = [], grid = { enabled: false, size: 20 } } = {}) {
  const raceways = [];
  let nextId = 1;
  const normalizePortIndex = port => {
    const idx = Number(port);
    return Number.isFinite(idx) ? idx : 0;
  };
  const builder = createConnectionBuilder({
    getComponents: () => components,
    getComponentMeta: () => meta,
    getGrid: () => grid,
    getCables: () => cables,
    getComponentTag: comp => comp?.tag || '',
    isBusComponent: comp => comp?.type === 'bus',
    resolveComponentCategory: comp => comp?.category || '',
    resolveComponentMeta: comp => meta[comp?.subtype] || {},
    resolveConnectionVoltageVolts: comp => (Number.isFinite(comp?.volts) ? comp.volts : null),
    normalizePortIndex,
    portInUse: (component, portIndex, skipConn = null) => {
      const idx = normalizePortIndex(portIndex);
      if ((component.connections || []).some(conn => conn !== skipConn && normalizePortIndex(conn.sourcePort) === idx)) return true;
      return components.some(comp => (comp.connections || []).some(conn => conn !== skipConn && conn.target === component.id && normalizePortIndex(conn.targetPort) === idx));
    },
    portPosition: (comp, idx) => {
      const port = (comp.ports || [])[idx] || { x: 0, y: 0 };
      return { x: comp.x + port.x, y: comp.y + port.y };
    },
    addComponent: ({ subtype, type, x, y }) => {
      const bus = { id: `new${nextId++}`, subtype, type, x, y, width: 200, height: 20, ports: [{ x: 100, y: 0 }, { x: 100, y: 20 }], connections: [] };
      components.push(bus);
      return bus;
    },
    addRaceway: record => raceways.push(record)
  });
  return { builder, raceways };
}

const twoPort = (id, x, y, extra = {}) => ({ id, subtype: 'breaker', type: 'breaker', x, y, ports: [{ x: 0, y: 0 }, { x: 0, y: 60 }], connections: [], ...extra });

describe('One-Line connection builder: cables and links', () => {
  it('copies a chosen cable onto a connection', () => {
    const conn = { impedance: { r: 9, x: 9 } };
    assert.equal(applyCableResultToConnection(conn, { cable: { tag: 'C1', impedance: { r: 1, x: 2 } }, phases: 'a,b', conductors: 2 }), true);
    assert.deepEqual(conn, { cable: { tag: 'C1', impedance: { r: 1, x: 2 }, phases: ['A', 'B'] }, phases: ['A', 'B'], conductors: 2, impedance: { r: 1, x: 2 } });
    applyCableResultToConnection(conn, { cable: { tag: 'C2', phases: 3 }, conductors: 3, impedance: { r: 5, x: 6 } });
    assert.deepEqual(conn.impedance, { r: 5, x: 6 });
    assert.deepEqual(conn.phases, ['A', 'B', 'C']);
    applyCableResultToConnection(conn, { cable: { tag: 'C3' }, conductors: 1 });
    assert.equal('impedance' in conn, false, 'no impedance anywhere removes it');
    assert.equal(applyCableResultToConnection(conn, {}), false);
    assert.equal(applyCableResultToConnection(null, { cable: {} }), false);
  });

  it('tells whether two components are linked', () => {
    const a = { id: 'a', connections: [{ target: 'b' }] };
    const b = { id: 'b' };
    assert.equal(componentsAreLinked(a, b), true);
    assert.equal(componentsAreLinked(b, a), true);
    assert.equal(hasForwardConnection(a, b), true);
    assert.equal(hasForwardConnection(b, a), false);
    assert.equal(componentsAreLinked(a, null), false);
  });

  it('sets a bus voltage in every field the studies read', () => {
    const bus = { props: null };
    applyBusBaseKV(bus, 0.4800001);
    assert.deepEqual(bus, { props: { baseKV: 0.48, kV: 0.48, volts: 480, prefault_voltage: 0.48 }, baseKV: 0.48, kV: 0.48, kv: 0.48, prefault_voltage: 0.48, voltage: 0.48, volts: 480 });
    const untouched = {};
    applyBusBaseKV(untouched, 0);
    applyBusBaseKV(untouched, Number.NaN);
    assert.deepEqual(untouched, {});
  });

  it('tags a provisional cable uniquely with the source phases', () => {
    const src = twoPort('s', 0, 0, { tag: 'MCC 1', phases: ['A', 'B', 'C'] });
    const load = twoPort('l', 0, 100, { tag: 'P-1', connections: [{ target: 'x', cable: { tag: 'CBL-MCC-1-P-1' } }] });
    const { builder } = makeDiagram([src, load], { cables: [{ tag: 'CBL-MCC-1-P-1-2' }] });
    const result = builder.createProvisionalCableResult(src, load);
    assert.equal(result.cable.tag, 'CBL-MCC-1-P-1-3');
    assert.deepEqual(result.cable.phases, ['A', 'B', 'C']);
    assert.equal(result.cable.provisional, true);
    assert.deepEqual([result.cable.from_tag, result.cable.to_tag, result.conductors], ['MCC 1', 'P-1', 3]);
    assert.deepEqual(result.impedance, { r: 0, x: 0 });
    const bare = builder.createProvisionalCableResult({ id: 'a' }, { id: 'b', phases: 'A' });
    assert.equal(bare.cable.tag, 'CBL-a-b');
    assert.deepEqual(bare.phases, ['A']);
    assert.equal(bare.conductors, 1);
  });
});

describe('One-Line connection builder: connecting', () => {
  it('links two ports directly, once, and records the raceway', () => {
    const a = twoPort('a', 0, 0, { tag: 'A' });
    const b = twoPort('b', 0, 100, { tag: 'B' });
    const { builder, raceways } = makeDiagram([a, b]);
    assert.equal(builder.ensureDirectConnection(a, b, 1, '0'), true);
    assert.deepEqual(a.connections, [{ target: 'b', sourcePort: 1, targetPort: 0, cable: null, phases: [], conductors: 0, impedance: { r: 0, x: 0 }, rating: null }]);
    assert.deepEqual(raceways, [{ conduit_id: 'A-B', from_tag: 'A', to_tag: 'B' }]);
    assert.equal(builder.ensureDirectConnection(a, b, 1, 0), false, 'already linked on those ports');
    a.connections[0].mid = 5;
    a.connections[0].dir = 'h';
    assert.equal(builder.ensureDirectConnection(a, b, 0, 1), true, 'moves the existing link to new ports');
    assert.deepEqual([a.connections[0].sourcePort, a.connections[0].targetPort, 'mid' in a.connections[0], 'dir' in a.connections[0]], [0, 1, false, false]);
    const c = twoPort('c', 0, 200);
    assert.equal(builder.ensureDirectConnection(c, b, 0, 1), false, 'the target port is taken');
  });

  it('routes a link through a bus both ends already share', () => {
    const bus = { id: 'bus', subtype: 'bus', type: 'bus', x: 0, y: 100, ports: [{ x: 0, y: 0 }, { x: 100, y: 0 }], connections: [] };
    const a = twoPort('a', 0, 0, { connections: [{ target: 'bus', sourcePort: 1, targetPort: 0 }] });
    const b = twoPort('b', 100, 150);
    bus.connections.push({ target: 'b', sourcePort: 1, targetPort: 0 });
    const { builder } = makeDiagram([a, b, bus]);
    assert.equal(builder.findSharedBusBetween(a, b), bus);
    assert.equal(builder.ensureConnection(a, b, 1, 0), false, 'already connected through the bus');
    assert.equal(a.connections.length, 1);
  });

  it('puts a new bus at the voltage of either end between two impedance devices', () => {
    const t1 = { id: 't1', subtype: 'transformer', type: 'transformer', category: 'transformers', impedance: { r: 1, x: 5 }, volts: 13800, x: 0, y: 0, ports: [{ x: 0, y: 0 }, { x: 0, y: 60 }], connections: [] };
    const t2 = { id: 't2', subtype: 'transformer', type: 'transformer', category: 'transformers', impedance: { r: 1, x: 5 }, x: 0, y: 200, ports: [{ x: 0, y: 0 }, { x: 0, y: 60 }], connections: [] };
    const components = [t1, t2];
    const { builder } = makeDiagram(components);
    assert.equal(builder.isImpedanceDevice(t1), true);
    assert.equal(builder.ensureConnection(t1, t2, 1, 0), true);
    const bus = components[2];
    assert.deepEqual([bus.type, bus.x, bus.y, bus.baseKV], ['bus', -100, 120, 13.8]);
    assert.deepEqual(t1.connections.map(conn => [conn.target, conn.sourcePort, conn.targetPort]), [[bus.id, 1, 0]]);
    assert.deepEqual(bus.connections.map(conn => [conn.target, conn.sourcePort, conn.targetPort]), [['t2', 1, 0]]);
    assert.equal(builder.inferBusBaseKV(t2, 0, t1, 1), 13.8, 'from whichever end has a voltage');
  });

  it('links both devices to the new bus when their ports meet', () => {
    // Auto-attach moves a dropped device so its port sits on the other device's port.
    // Both links used to ask for the bus port nearest that point, so the second one failed.
    const upper = { id: 'upper', subtype: 'transformer', type: 'transformer', category: 'transformers', impedance: { r: 1, x: 5 }, x: 0, y: 0, ports: [{ x: 0, y: 0 }, { x: 0, y: 60 }], connections: [] };
    const lower = { id: 'lower', subtype: 'transformer', type: 'transformer', category: 'transformers', impedance: { r: 1, x: 5 }, x: 0, y: 60, ports: [{ x: 0, y: 0 }, { x: 0, y: 60 }], connections: [] };
    const components = [upper, lower];
    const { builder } = makeDiagram(components);
    assert.equal(builder.ensureConnection(lower, upper, 0, 1), true);
    const bus = components[2];
    assert.deepEqual(lower.connections.map(conn => [conn.target, conn.sourcePort, conn.targetPort]), [[bus.id, 0, 0]]);
    assert.deepEqual(bus.connections.map(conn => [conn.target, conn.sourcePort, conn.targetPort]), [['upper', 1, 1]]);
  });

  it('makes no bus when one of the two ports is already taken', () => {
    const mk = (id, y) => ({ id, subtype: 'transformer', type: 'transformer', category: 'transformers', impedance: { r: 1, x: 5 }, x: 0, y, ports: [{ x: 0, y: 0 }, { x: 0, y: 60 }], connections: [] });
    const t1 = mk('t1', 0);
    const t2 = mk('t2', 200);
    const other = mk('other', -300);
    other.connections.push({ target: 't1', sourcePort: 1, targetPort: 1 });
    const components = [t1, t2, other];
    const { builder } = makeDiagram(components);
    assert.equal(builder.ensureConnection(t1, t2, 1, 0), false, 'the taken port refuses the link');
    assert.equal(components.length, 3, 'no bus is left holding only one device');
    assert.deepEqual(t2.connections, []);
    assert.equal(builder.ensureConnection(t1, t2, 0, 0), true, 'a free port still gets its bus');
    assert.equal(components.length, 4);
  });

  it('snaps a new bus to the grid when the grid is on', () => {
    const t1 = { id: 't1', subtype: 'transformer', type: 'transformer', category: 'transformers', impedance: { r: 1, x: 5 }, x: 0, y: 0, ports: [{ x: 0, y: 0 }, { x: 7, y: 61 }], connections: [] };
    const t2 = { id: 't2', subtype: 'transformer', type: 'transformer', category: 'transformers', impedance: { r: 1, x: 5 }, x: 0, y: 203, ports: [{ x: 0, y: 0 }, { x: 0, y: 60 }], connections: [] };
    const components = [t1, t2];
    const { builder } = makeDiagram(components, { grid: { enabled: true, size: 20 } });
    builder.ensureConnection(t1, t2, 1, 0);
    assert.deepEqual([components[2].x, components[2].y], [-100, 120]);
  });

  it('attaches a dropped component to the nearest port within half a grid step', () => {
    const fixed = twoPort('fixed', 0, 0);
    const moved = twoPort('moved', 5, 68);
    const far = twoPort('far', 500, 500);
    const { builder } = makeDiagram([fixed, moved, far]);
    assert.equal(builder.autoAttachComponent(moved), true);
    assert.deepEqual([moved.x, moved.y], [0, 60]);
    assert.equal(moved.connections[0].target, 'fixed');
    assert.equal(builder.autoAttachComponent(far), false, 'nothing within reach');
    assert.equal(builder.autoAttachComponent(far, new Set([fixed, moved])), false);
  });

  it('does not move a dropped component onto a port that is already wired', () => {
    const fixed = twoPort('fixed', 0, 0);
    const far = twoPort('far', 500, 500);
    fixed.connections.push({ target: 'far', sourcePort: 1, targetPort: 0 });
    const moved = twoPort('moved', 5, 68);
    const { builder } = makeDiagram([fixed, moved, far]);
    assert.equal(builder.autoAttachComponent(moved), false, 'the only port in reach is taken');
    assert.deepEqual([moved.x, moved.y], [5, 68], 'the component stays where it was dropped');
    assert.deepEqual(moved.connections, []);
  });

  it('still re-seats a component on the port it is already connected to', () => {
    const fixed = twoPort('fixed', 0, 0);
    const moved = twoPort('moved', 0, 60);
    fixed.connections.push({ target: 'moved', sourcePort: 1, targetPort: 0 });
    moved.x = 4;
    moved.y = 63;
    const { builder } = makeDiagram([fixed, moved]);
    assert.equal(builder.autoAttachComponent(moved), true);
    assert.deepEqual([moved.x, moved.y], [0, 60]);
    assert.equal(fixed.connections.length, 1, 'no second link is made');
  });

  it('snaps a dropped device onto the nearest free bus port', () => {
    const bus = { id: 'bus', subtype: 'bus', type: 'bus', x: 0, y: 100, ports: [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 80, y: 0 }], connections: [] };
    const device = twoPort('dev', 38, 20);
    const { builder } = makeDiagram([bus, device]);
    assert.equal(builder.nearestPortIndexForPoint(bus, { x: 41, y: 90 }), 1);
    assert.equal(builder.snapToNearestBus(device), true);
    assert.deepEqual(device.connections.map(conn => [conn.target, conn.sourcePort, conn.targetPort]), [['bus', 1, 1]]);
    assert.equal(builder.nearestPortIndexForPoint(bus, { x: 41, y: 90 }), 2, 'a taken port is passed over');
    assert.equal(builder.snapToNearestBus(bus), false, 'a bus does not snap to a bus');
    assert.equal(builder.snapToNearestBus(twoPort('away', 400, 0)), false);
  });
});
