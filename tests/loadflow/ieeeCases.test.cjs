const assert = require('assert');

function describe(name, fn){
  console.log(name); fn();
}
function it(name, fn){
  try { fn(); console.log('  \u2713', name); }
  catch(err){ console.log('  \u2717', name); console.error(err); process.exitCode = 1; }
}

const store = {};
global.localStorage = {
  getItem: key => (key in store ? store[key] : null),
  setItem: (key, value) => { store[key] = value; },
  removeItem: key => { delete store[key]; }
};

function caseToDiagram(data){
  const components = data.buses.map(b => {
    const comp = {
      id: b.id.toString(),
      busType: b.type,
      baseKV: b.baseKV,
      Vm: b.Vm,
      Va: b.Va,
      connections: []
    };
    if (b.Pd || b.Qd) comp.load = { kw: (b.Pd || 0) * 1000, kvar: (b.Qd || 0) * 1000 };
    if (b.Pg || b.Qg) comp.generation = { kw: (b.Pg || 0) * 1000, kvar: (b.Qg || 0) * 1000 };
    if (b.Bs) comp.shunt = { b: b.Bs / (b.baseKV * b.baseKV) };
    return comp;
  });
  data.branches.forEach(br => {
    const from = components.find(c => c.id === br.from.toString());
    if (!from) return;
    const baseKV = from.baseKV || 1;
    const baseZ = (baseKV * baseKV) / data.baseMVA;
    const baseY = data.baseMVA / (baseKV * baseKV);
    const conn = { target: br.to.toString(), impedance: { r: br.r * baseZ, x: br.x * baseZ } };
    if (br.b && br.b !== 0) conn.shunt = { from: { b: br.b / 2 * baseY }, to: { b: br.b / 2 * baseY } };
    if (br.ratio && br.ratio !== 1) conn.tap = { ratio: br.ratio, angle: br.angle || 0 };
    from.connections.push(conn);
  });
  return [{ name: 'case', components }];
}

(async () => {
  const { setOneLine } = await import('../../dataStore.mjs');
  const { runLoadFlow } = await import('../../analysis/loadFlow.js');
  const { buildModel } = await import('../../studies/loadFlow.js');
  const case14 = require('./IEEE14.json');
  const case57 = require('./IEEE57.json');

  describe('IEEE load flow benchmarks', () => {
    it('solves IEEE 14-bus case', () => {
      setOneLine({ activeSheet: 0, sheets: caseToDiagram(case14) });
      const res = runLoadFlow({ baseMVA: case14.baseMVA, radialOptimization: false, maxIterations: 50 });
      assert.strictEqual(res.converged, true);
      assert(Number.isFinite(res.maxMismatch) && res.maxMismatch < 1e-6);
      assert.strictEqual(res.buses.length, case14.buses.length);
      for (const [id, expected] of Object.entries(case14.expected)) {
        const bus = res.buses.find(row => row.id === id);
        assert(bus, `Missing bus ${id}`);
        assert(Math.abs(bus.Vm - expected.Vm) < 1e-4, `Vm mismatch at ${id}`);
        assert(Math.abs(bus.Va - expected.Va) < 1e-3, `Va mismatch at ${id}`);
      }
    });

    it('loads IEEE 57-bus placeholder', () => {
      setOneLine({ activeSheet: 0, sheets: caseToDiagram(case57) });
      const res = runLoadFlow({ baseMVA: case57.baseMVA });
      assert(Array.isArray(res.buses || res));
    });

    it('keeps only bus components when subtype keys include metadata prefixes', () => {
      setOneLine({
        activeSheet: 0,
        sheets: [{
          name: 'meta',
          components: [
            {
              id: 'bus-1',
              type: 'bus',
              subtype: 'bus_Bus',
              busType: 'slack',
              baseKV: 13.8,
              Vm: 1,
              Va: 0,
              connections: [
                { target: 'motor-1', impedance: { r: 0.01, x: 0.05 } }
              ]
            },
            {
              id: 'motor-1',
              type: 'motor_load',
              subtype: 'motor_load',
              load: { kw: 75, kvar: 40 }
            }
          ]
        }]
      });
      const res = runLoadFlow();
      const buses = Array.isArray(res?.buses) ? res.buses : res;
      assert(Array.isArray(buses));
      // The motor is not a bus. The 0.01 + j0.05 ohm on its wire gives it terminals of its own.
      assert.deepStrictEqual(buses.map(bus => bus.id), ['bus-1', 'motor-1~terminals']);
      assert.deepStrictEqual(buses[1].terminalOf, ['motor-1']);
    });

    it('creates impedance links when buses are joined by non-bus equipment', () => {
      setOneLine({
        activeSheet: 0,
        sheets: [{
          name: 'links',
          components: [
            {
              id: 'bus-a',
              type: 'bus',
              subtype: 'Bus',
              busType: 'slack',
              baseKV: 13.8,
              Vm: 1,
              Va: 0
            },
            {
              id: 'cable-1',
              type: 'feeder',
              subtype: 'feeder',
              connections: [
                { target: 'bus-a' },
                { target: 'bus-b' }
              ],
              impedance: { r: 0.05, x: 0.15 }
            },
            {
              id: 'bus-b',
              type: 'bus',
              subtype: 'Bus',
              busType: 'PQ',
              baseKV: 13.8,
              Vm: 1,
              Va: 0,
              load: { kw: 500, kvar: 200 }
            }
          ]
        }]
      });
      const model = buildModel();
      const res = runLoadFlow(model, { baseMVA: 100 });
      const buses = Array.isArray(res?.buses) ? res.buses : res;
      const loadBus = buses.find(b => b.id === 'bus-b');
      assert(loadBus);
      assert(loadBus.Vm < 1);
      assert(Math.abs(loadBus.Va) > 0);
      const lines = res.lines || [];
      const flow = lines.find(l => l.from === 'bus-a' && l.to === 'bus-b');
      assert(flow);
      assert(Math.abs(flow.P) > 0);
    });

    it('sums nested phase loads when solving a balanced study', () => {
      setOneLine({
        activeSheet: 0,
        sheets: [{
          name: 'phases',
          components: [
            {
              id: 'bus-source',
              type: 'bus',
              subtype: 'Bus',
              busType: 'slack',
              baseKV: 13.8,
              Vm: 1,
              Va: 0
            },
            {
              id: 'bus-load',
              type: 'bus',
              subtype: 'Bus',
              busType: 'PQ',
              baseKV: 13.8,
              Vm: 1,
              Va: 0,
              load: {
                a: { kw: 4000, kvar: 1200 },
                b: { kw: 4000, kvar: 1200 },
                c: { kw: 4000, kvar: 1200 }
              }
            },
            {
              id: 'cable-ph',
              type: 'feeder',
              subtype: 'feeder',
              connections: [
                { target: 'bus-source' },
                { target: 'bus-load' }
              ],
              impedance: { r: 0.2, x: 0.4 }
            }
          ]
        }]
      });
      const res = runLoadFlow({ baseMVA: 10 });
      const buses = Array.isArray(res?.buses) ? res.buses : res;
      const loadBus = buses.find(b => b.id === 'bus-load');
      assert(loadBus);
      assert(loadBus.Vm < 1);
      const lines = res.lines || [];
      const flow = lines.find(l => l.from === 'bus-source' && l.to === 'bus-load');
      assert(flow);
      assert(Math.abs(flow.P) > 0);
    });
  });
})();
