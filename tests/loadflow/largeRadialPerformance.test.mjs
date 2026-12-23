import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { describe, it } from 'node:test';

const storage = new Map();
globalThis.localStorage = {
  getItem(key) {
    return storage.has(key) ? storage.get(key) : null;
  },
  setItem(key, value) {
    storage.set(key, String(value));
  },
  removeItem(key) {
    storage.delete(key);
  }
};

const { setOneLine } = await import('../../dataStore.mjs');
const { runLoadFlow } = await import('../../analysis/loadFlow.js');

function buildRadialBuses(count) {
  const buses = [{
    id: 'UTILITY',
    type: 'bus',
    subtype: 'Bus',
    busType: 'slack',
    baseKV: 13.8,
    Vm: 1,
    Va: 0,
    connections: []
  }];
  for (let index = 0; index < count; index++) {
    const id = `BUS-${index + 1}`;
    buses[0].connections.push({
      target: id,
      impedance: { r: 0.003 + (index % 5) * 0.0001, x: 0.012 }
    });
    buses.push({
      id,
      type: 'bus',
      subtype: 'Bus',
      busType: 'PQ',
      baseKV: 13.8,
      Vm: 1,
      Va: 0,
      load: { kw: 40 + index % 20, kvar: 12 + index % 8 },
      connections: []
    });
  }
  return buses;
}

function buildLargeOneLine(count) {
  const buses = buildRadialBuses(count);
  const components = [...buses];
  for (let index = 0; index < count; index++) {
    const busId = `BUS-${index + 1}`;
    components.push({
      id: `MTR-${index + 1}`,
      type: 'motor',
      subtype: 'Motor',
      load: { kw: 25 + index % 10, kvar: 8 + index % 5 },
      connections: [{ target: busId }]
    });
    components.push({
      id: `LOAD-${index + 1}`,
      type: 'load',
      subtype: 'Load',
      load: { kw: 15 + index % 10, kvar: 4 + index % 5 },
      connections: [{ target: busId }]
    });
  }
  return { activeSheet: 0, sheets: [{ name: 'Large radial utility system', components }] };
}

describe('large radial load-flow performance', () => {
  it('matches the Newton-Raphson solution on a supported radial network', () => {
    const model = { buses: buildRadialBuses(260) };
    const optimized = runLoadFlow(model, { baseMVA: 100 });
    const reference = runLoadFlow(model, { baseMVA: 100, radialOptimization: false });

    assert.equal(optimized.converged, true);
    assert.equal(reference.converged, true);
    assert.equal(optimized.solver, 'radial-backward-forward-sweep');
    assert.equal(reference.solver, 'newton-raphson');
    optimized.buses.forEach((bus, index) => {
      assert.ok(Math.abs(bus.Vm - reference.buses[index].Vm) < 1e-7, `${bus.id} voltage magnitude differs`);
      assert.ok(Math.abs(bus.Va - reference.buses[index].Va) < 1e-5, `${bus.id} voltage angle differs`);
    });
    assert.ok(Math.abs(optimized.losses.P - reference.losses.P) < 0.01);
    assert.ok(Math.abs(optimized.losses.Q - reference.losses.Q) < 0.01);
  });

  it('matches the Newton-Raphson solution with taps on either end of a branch, and with shunts', () => {
    const buses = buildRadialBuses(260);
    const byId = new Map(buses.map(bus => [bus.id, bus]));
    // Three steps deep, with the tap at the end near the source, at the far end, and with an angle.
    buses[0].connections = buses[0].connections.filter(conn => !['BUS-2', 'BUS-3', 'BUS-4'].includes(conn.target));
    buses[0].connections[0].tap = { ratio: 1.045, angle: 0 };
    byId.get('BUS-2').connections.push({ target: 'BUS-1', impedance: { r: 0.4, x: 1.9 }, tap: { ratio: 0.96, angle: 0 } });
    byId.get('BUS-2').connections.push({ target: 'BUS-3', impedance: { r: 0.3, x: 1.2 }, tap: { ratio: 1.02, angle: -30 } });
    byId.get('BUS-4').connections.push({ target: 'BUS-3', impedance: { r: 0.3, x: 1.2 }, tap: 1.03 });
    byId.get('BUS-3').shunt = { g: 0, b: 0.6 / 13.8 ** 2 };
    byId.get('BUS-9').shunt = { g: 0.001, b: -0.4 / 13.8 ** 2 };
    const swept = runLoadFlow({ buses }, { baseMVA: 100 });
    const reference = runLoadFlow({ buses }, { baseMVA: 100, radialOptimization: false });
    assert.equal(swept.converged, true);
    assert.equal(reference.converged, true);
    assert.equal(swept.solver, 'radial-backward-forward-sweep');
    assert.equal(reference.solver, 'newton-raphson');
    swept.buses.forEach((bus, index) => {
      assert.ok(Math.abs(bus.Vm - reference.buses[index].Vm) < 1e-7, `${bus.id} voltage magnitude differs`);
      // Newton-Raphson can end whole turns away on a 30° shift.
      const turns = (bus.Va - reference.buses[index].Va) / 360;
      assert.ok(Math.abs(turns - Math.round(turns)) < 1e-7, `${bus.id} voltage angle differs`);
      assert.ok(Math.abs(bus.Qg - reference.buses[index].Qg) < 0.01, `${bus.id} kvar differ`);
    });
    assert.ok(Math.abs(swept.losses.P - reference.losses.P) < 0.001);
    assert.ok(Math.abs(swept.losses.Q - reference.losses.Q) < 0.001);
  });

  it('retains Newton-Raphson when a large network includes a loop', () => {
    const buses = buildRadialBuses(250);
    buses[1].connections.push({ target: 'BUS-2', impedance: { r: 0.01, x: 0.02 } });
    const result = runLoadFlow({ buses }, { baseMVA: 100 });

    assert.equal(result.converged, true);
    assert.equal(result.solver, 'newton-raphson');
  });

  it('solves 1,001 buses and 2,000 attached devices within 2 seconds', () => {
    setOneLine(buildLargeOneLine(1000));
    const started = performance.now();
    const result = runLoadFlow({ baseMVA: 100 });
    const durationMs = performance.now() - started;

    assert.equal(result.converged, true);
    assert.equal(result.buses.length, 1001);
    assert.equal(result.solver, 'radial-backward-forward-sweep');
    assert.ok(durationMs < 2000, `Expected < 2000 ms, measured ${durationMs.toFixed(1)} ms`);
  });
});
