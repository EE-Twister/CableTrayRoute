/**
 * A wire may be drawn from either end. The study follows one chain of wires back to the source, and a wire drawn
 * from the board up to its transformer used to end that chain or lead it into a load: the board then had no
 * result, or the wrong one.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const store = {};
global.localStorage = {
  getItem: key => (key in store ? store[key] : null),
  setItem: (key, value) => { store[key] = value; },
  removeItem: key => { delete store[key]; }
};
const { runShortCircuit } = await import('../../analysis/shortCircuit.mjs');
const { drawFromTheSources } = await import('../../analysis/feedDirection.mjs');
const { MAX_NETWORK_NODES } = await import('../../analysis/shortCircuitNetwork.mjs');

const run = (comps, options = {}) => runShortCircuit(structuredClone(comps), { method: 'ANSI', tccSettings: null, ...options });
const FIELDS = ['threePhaseKA', 'lineToGroundKA', 'lineToLineKA', 'doubleLineGroundKA', 'asymKA', 'ip', 'Ib', 'Ith', 'prefaultKV', 'calculationStatus'];
const figures = result => Object.fromEntries(Object.entries(result).map(([id, item]) => [id, FIELDS.map(field => item[field])]));

/** The same drawing with the chosen wires started from the other end. */
function turn(comps, chosen = () => true) {
  const copy = structuredClone(comps);
  const byId = new Map(copy.map(comp => [comp.id, comp]));
  const moves = [];
  copy.forEach(comp => {
    comp.connections = (comp.connections || []).filter(connection => {
      if (!chosen(comp.id, connection.target)) return true;
      moves.push([comp.id, connection]);
      return false;
    });
  });
  moves.forEach(([from, { target, sourcePort, targetPort, ...rest }]) => byId.get(target).connections.push({
    ...rest, target: from, ...(targetPort === undefined ? {} : { sourcePort: targetPort }), ...(sourcePort === undefined ? {} : { targetPort: sourcePort })
  }));
  return copy;
}

const utility = targets => ({ id: 'U', type: 'utility_source', voltage: 13800, thevenin_mva: 500, xr_ratio: 10, connections: targets });
const unit = (id, target, extra = {}) => ({
  id, type: 'transformer', subtype: 'two_winding', kva: 1500, percent_z: 5.75, xr_ratio: 6, volts_primary: 13800, volts_secondary: 480,
  primary_connection: 'Delta', secondary_connection: 'Wye (Grounded)', connections: target ? [{ target, sourcePort: 1 }] : [], ...extra
});
const bus = (id, voltage, connections = []) => ({ id, type: 'bus', subtype: 'Bus', voltage, connections });
const plant = [
  utility([{ target: 'MV' }]),
  bus('MV', 13800, [{ target: 'T', targetPort: 0 }]),
  unit('T', 'LV'),
  bus('LV', 480, [{ target: 'P' }]),
  { id: 'P', type: 'panel', voltage: 480, connections: [] }
];

// Hand calculation in ohms at 480 V: source 0.48^2 / 500 at X/R 10, transformer 0.0575 x 0.48^2 / 1.5 at X/R 6,
// V = 1.05 x 480 / sqrt(3).
const split = (ohms, xr) => ({ r: ohms / Math.hypot(1, xr), x: (ohms * xr) / Math.hypot(1, xr) });
const zSource = split(0.48 ** 2 / 500, 10);
const zUnit = split((0.0575 * 0.48 ** 2) / 1.5, 6);
const board = (1.05 * 0.48) / Math.sqrt(3) / Math.hypot(zSource.r + zUnit.r, zSource.x + zUnit.x); // 31.32 kA

describe('Wires drawn from the load up to the supply', () => {
  it('gives a board wired up to its transformer the current of the hand calculation', () => {
    const up = turn(plant, (from, to) => from === 'T' && to === 'LV');
    assert.deepEqual(up.find(comp => comp.id === 'LV').connections.map(({ target }) => target), ['P', 'T']);
    const result = run(up); // the board and its panel had no result
    assert.ok(Math.abs(result.LV.threePhaseKA - board) < 0.006, `${result.LV.threePhaseKA} vs ${board}`);
    assert.equal(result.LV.threePhaseKA, 31.32);
    assert.equal(result.P.threePhaseKA, 31.32);
    assert.deepEqual(result.LV.impedanceProvenance.segments.map(({ type }) => type), ['source', 'transformer']);
  });

  it('counts the utility behind a transformer wired up to the medium-voltage bus', () => {
    const result = run(turn(plant, from => from === 'MV'));
    assert.equal(result.LV.threePhaseKA, 31.32); // was 32.95: the utility was left out
    assert.equal(run(turn(plant)).U.threePhaseKA, 21.96); // was 1.09, through the transformer
  });

  it('gives the same results whichever end each wire was drawn from, ANSI and IEC', () => {
    const wires = plant.flatMap(comp => comp.connections.map(({ target }) => `${comp.id}>${target}`));
    for (const method of ['ANSI', 'IEC']) {
      const expected = figures(run(plant, { method }));
      for (let mask = 1; mask < 2 ** wires.length; mask += 1) {
        const drawn = turn(plant, (from, to) => Boolean(mask & (2 ** wires.indexOf(`${from}>${to}`))));
        for (const order of [drawn, [...drawn].reverse()]) assert.deepEqual(figures(run(order, { method })), expected, `${method} ${mask}`);
      }
    }
  });

  it('agrees with the network solver on random drawings', () => {
    let seed = 7;
    const random = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
    for (let n = 0; n < 60; n += 1) {
      const comps = [utility([])];
      const feeds = [{ comp: comps[0], kv: 13.8 }];
      while (comps.length < 14) {
        const feed = feeds[Math.floor(random() * feeds.length)];
        const id = `C${comps.length}`;
        const wire = { target: id, ...(feed.port === undefined ? {} : { sourcePort: feed.port }) };
        const low = feed.kv > 1 ? 0.48 : 0.208;
        const kind = random();
        const comp = kind < 0.35 ? unit(id, null, { kva: 300 + Math.floor(random() * 1200), volts_primary: feed.kv * 1000, volts_secondary: low * 1000 })
          : kind < 0.75 ? bus(id, feed.kv * 1000) : { id, type: kind < 0.9 ? 'breaker' : 'panel', voltage: feed.kv * 1000, connections: [] };
        if (kind < 0.35) wire.targetPort = 0;
        else wire.impedance = { r: 0.002 * random(), x: 0.002 * random() };
        feed.comp.connections.push(wire);
        comps.push(comp);
        feeds.push(kind < 0.35 ? { comp, kv: low, port: 1 } : { comp, kv: feed.kv });
      }
      assert.equal(drawFromTheSources(comps, { isSource: comp => comp.id === 'U', isOpen: () => false }), comps, 'a drawing from the supply down is left alone');
      const expected = figures(run(comps));
      const turned = turn(comps, () => random() < 0.5);
      assert.deepEqual(figures(run(turned)), expected, `drawing ${n}`);
      const network = run(turned, { solver: 'network' });
      for (const id of Object.keys(expected)) assert.ok(Math.abs(network[id].threePhaseKA - expected[id][0]) < 0.011, `drawing ${n} ${id}`);
    }
  });

  it('counts a cable drawn up to its supply once, with the data on it and on its wire', () => {
    const chooser = { tag: 'C-1', conductor_size: '#4/0 AWG', conductor_material: 'Copper', length_ft: 300, impedance: { r: 0.018, x: 0.0123 } };
    const down = [...plant.slice(0, 3), bus('LV', 480, [{ target: 'C' }]),
      { id: 'C', type: 'cable', tag: 'C-1', cable: chooser, connections: [{ target: 'E', cable: chooser, impedance: chooser.impedance }] }, bus('E', 480)];
    const up = turn(down).map(comp => (comp.id === 'E' ? { ...comp, connections: [{ target: 'C' }] }
      : comp.id === 'C' ? { ...comp, connections: [{ target: 'LV', cable: chooser, impedance: chooser.impedance }] } : comp));
    const expected = run(down);
    assert.ok(expected.E.threePhaseKA < 15);
    assert.deepEqual(figures(run(up)), figures(expected));
  });

  it('finds the Cable Schedule row of a turned wire, whichever way its ends are named', () => {
    const row = (from, to) => ({ tag: 'F-1', from, to, conductor_size: '#4/0 AWG', conductor_material: 'Copper', raceway_material: 'PVC', length_ft: 300 });
    const expected = run(plant, { cables: [row('LV', 'P')] }).P.threePhaseKA;
    assert.ok(expected < 15);
    const up = turn(plant, from => from === 'LV');
    assert.equal(run(up, { cables: [row('LV', 'P')] }).P.threePhaseKA, expected);
    assert.equal(run(up, { cables: [row('P', 'LV')] }).P.threePhaseKA, expected);
  });

  it('settles both sides of an open tie and leaves a loop as drawn', () => {
    const tie = { id: 'K', type: 'breaker', state: 'open', connections: [{ target: 'B' }] };
    const two = [utility([{ target: 'MV' }]), bus('MV', 13800, [{ target: 'T1', targetPort: 0 }, { target: 'T2', targetPort: 0 }]), unit('T1', 'A'), unit('T2', 'B'),
      bus('A', 480, [{ target: 'K' }]), tie, bus('B', 480, [{ target: 'P' }]), { id: 'P', type: 'panel', connections: [] }];
    const result = run(turn(two, from => from !== 'K'));
    for (const id of ['A', 'B', 'P']) assert.equal(result[id].threePhaseKA, 31.32, id);
    const adapter = { isSource: comp => comp.type === 'utility_source', isOpen: () => false };
    const closed = two.slice(0, -1).map(comp => (comp.id === 'B' ? bus('B', 480) : comp));
    const loop = turn(closed, from => from !== 'U');
    assert.equal(drawFromTheSources(loop, adapter), loop);
  });

  it('works on a drawing too large for the network solver', () => {
    const count = MAX_NETWORK_NODES + 100;
    const chain = [utility([{ target: 'B0' }]), ...Array.from({ length: count }, (_, i) => bus(`B${i}`, 13800))];
    for (let i = 1; i < count; i += 1) chain[1 + Math.floor((i - 1) / 4)].connections.push({ target: `B${i}`, impedance: { r: 0.05, x: 0.05 } });
    const last = `B${count - 1}`;
    assert.equal(run(turn(chain))[last].threePhaseKA, run(chain)[last].threePhaseKA);
  });
});
