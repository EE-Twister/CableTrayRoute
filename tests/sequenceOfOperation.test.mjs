import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildSequenceOfOperation, genericBreakerCurve, upstreamPath } from '../analysis/sequenceOfOperation.mjs';
import { formatOperatingTime } from '../src/one-line/sequenceOfOperationView.mjs';
import { normalizeRightRailTab } from '../src/one-line/rightRailPropertiesModel.mjs';

const comp = (id, type, targets = [], extra = {}) => ({ id, type, tag: id, connections: targets.map(target => ({ target })), ...extra });
const isSource = c => c.type === 'utility_source';
const isProtective = c => c.type === 'breaker' || c.type === 'fuse';

// SRC -> MAIN -> BUS -> FEED -> PANEL -> BR -> LOAD
const plant = () => [
  comp('SRC', 'utility_source', ['MAIN']),
  comp('MAIN', 'breaker', ['BUS']),
  comp('BUS', 'bus', ['FEED']),
  comp('FEED', 'breaker', ['PANEL']),
  comp('PANEL', 'bus', ['BR']),
  comp('BR', 'breaker', ['LOAD']),
  comp('LOAD', 'load')
];
const device = (name, points) => ({ name, curve: points.map(([current, time]) => ({ current, time })) });
// time falls as current rises; larger devices wait longer
const small = device('Branch 50A', [[60, 100], [500, 0.05], [1000, 0.02]]);
const medium = device('Feeder 200A', [[220, 100], [2000, 0.4], [8000, 0.15]]);
const large = device('Main 800A', [[900, 100], [4000, 0.6], [20000, 0.3]]);
const devices = { BR: small, FEED: medium, MAIN: large };
const resolveDevice = c => devices[c.id] || null;
const run = (extra = {}) => buildSequenceOfOperation({ components: plant(), faultId: 'LOAD', faultCurrentA: 6000, isSource, isProtective, resolveDevice, ...extra });

describe('Sequence of operation', () => {
  it('finds the chain from the fault out to the source, nearest first', () => {
    const { path, sourceId } = upstreamPath(plant(), 'LOAD', { isSource });
    assert.equal(sourceId, 'SRC');
    assert.deepEqual(path.map(c => c.id), ['BR', 'PANEL', 'FEED', 'BUS', 'MAIN', 'SRC']);
  });

  it('orders the devices by operating time, nearest to the fault first when selective', () => {
    const result = run();
    assert.equal(result.firstToOperate, 'BR');
    assert.deepEqual(result.rows.map(row => [row.tag, row.order]), [['BR', 1], ['FEED', 2], ['MAIN', 3]]);
    assert.equal(result.selective, true);
    assert.equal(result.clearingTimeSec, result.rows[0].timeSec);
    assert.deepEqual(result.issues, []);
  });

  it('flags an upstream device that does not wait long enough', () => {
    const tight = { ...devices, FEED: device('Feeder fast', [[220, 100], [2000, 0.06], [8000, 0.04]]) };
    const result = run({ resolveDevice: c => tight[c.id] || null });
    assert.equal(result.selective, false);
    assert.ok(result.issues.some(text => text.includes('FEED') && text.includes('selective')), result.issues.join(' | '));
    assert.equal(result.rows.find(row => row.tag === 'FEED').selective, false);
  });

  it('reports a device below its curve as not operating and an upstream device as clearing', () => {
    const result = run({ faultCurrentA: 150 });
    assert.equal(result.rows.find(row => row.tag === 'BR').status, 'operates');
    assert.equal(result.rows.find(row => row.tag === 'FEED').status, 'below-pickup');
    assert.equal(result.firstToOperate, 'BR');
    const low = run({ faultCurrentA: 50 });
    assert.equal(low.firstToOperate, null);
    assert.ok(low.issues.some(text => text.includes('No device on this path operates')));
  });

  it('reports devices without a curve instead of assuming one', () => {
    const result = run({ resolveDevice: c => (c.id === 'MAIN' ? null : devices[c.id] || null) });
    assert.equal(result.rows.find(row => row.tag === 'MAIN').status, 'no-device');
    assert.ok(result.issues.some(text => text.includes('MAIN') && text.includes('no curve')));
    assert.equal(result.firstToOperate, 'BR');
  });

  it('does not pass through an open tie and says when no source is reachable', () => {
    const items = plant();
    items.find(c => c.id === 'MAIN').props = { state: 'open' };
    const result = buildSequenceOfOperation({ components: items, faultId: 'LOAD', faultCurrentA: 6000, isSource, isProtective, resolveDevice });
    assert.equal(result.sourceId, null);
    assert.ok(result.issues[0].includes('No closed path'));
  });

  it('asks for a fault current when there is none', () => {
    const result = run({ faultCurrentA: 0 });
    assert.ok(result.issues[0].includes('short circuit'));
    assert.deepEqual(result.rows, []);
  });

  it('formats operating times and knows the Sequence tab', () => {
    assert.equal(formatOperatingTime(0.0052), '5.2 ms');
    assert.equal(formatOperatingTime(0.25), '0.250 s');
    assert.equal(formatOperatingTime(42.37), '42.4 s');
    assert.equal(formatOperatingTime(null), '-');
    assert.equal(normalizeRightRailTab('sequence'), 'sequence');
  });

  it('uses a labelled generic curve for a rated breaker with no catalog curve', () => {
    const ratings = { BR: 100, FEED: 400, MAIN: 1200 };
    const result = run({ resolveDevice: () => null, resolveRating: c => ratings[c.id] });
    assert.deepEqual(result.rows.map(row => [row.tag, row.status, row.generic]), [['BR', 'operates', true], ['FEED', 'operates', true], ['MAIN', 'operates', true]]);
    assert.ok(result.issues.some(issue => /generic curve/.test(issue)));
    assert.equal(result.firstToOperate, 'BR');
    assert.deepEqual(genericBreakerCurve(100)[0], { current: 135, time: 3600 });
  });

  it('prefers a manufacturer curve over the generic one and skips unrated devices', () => {
    const result = run({ resolveRating: () => 100 });
    assert.ok(result.rows.every(row => !row.generic));
    const none = run({ resolveDevice: () => null, resolveRating: () => null });
    assert.ok(none.rows.every(row => row.status === 'no-device'));
  });

  // Item 39. A 30 kA fault at 480 V is 30000 x 480 / 13800 = 1043.5 A through the 13.8 kV fuse. On the
  // log-log line from (1000 A, 0.33 s) to (2000 A, 0.05 s) that is 0.33 x 1.0435^(-2.722) = 0.294 s, where
  // the 30 kA read straight off the curve is past its end (0.016 s).
  describe('across a transformer', () => {
    const sub = () => [
      comp('SRC', 'utility_source', ['FU']),
      comp('FU', 'fuse', ['T1']),
      comp('T1', 'transformer', ['MAIN']),
      comp('MAIN', 'breaker', ['BUS']),
      comp('BUS', 'bus', [])
    ];
    const curves = {
      FU: device('65E', [[130, 300], [1000, 0.33], [2000, 0.05], [10000, 0.016]]),
      MAIN: device('Main 1600A', [[1700, 100], [10000, 0.05], [50000, 0.05]])
    };
    const volts = { FU: 13800, T1: 480, MAIN: 480, BUS: 480 };
    const study = (voltages, faultId = 'BUS') => buildSequenceOfOperation({
      components: sub(), faultId, faultCurrentA: 30000, isSource, isProtective, resolveDevice: c => curves[c.id] || null, voltageOf: c => voltages[c.id] ?? null
    });

    it('times the primary fuse at the current referred to its voltage', () => {
      const result = study(volts);
      const fuse = result.rows.find(row => row.tag === 'FU');
      assert.ok(Math.abs(fuse.currentA - 1043.48) < 0.01, `${fuse.currentA}`);
      assert.ok(Math.abs(fuse.timeSec - 0.294) < 0.001, `${fuse.timeSec}`);
      assert.match(fuse.note, /1043 A at 13\.8 kV/);
      assert.equal(result.firstToOperate, 'MAIN');
      assert.equal(result.selective, true);
    });

    it('does not guess when a voltage is missing', () => {
      const { FU: _missing, ...partial } = volts;
      const result = study(partial);
      assert.equal(result.rows.find(row => row.tag === 'FU').status, 'no-voltage');
      assert.ok(result.issues.some(text => text.includes('FU') && text.includes('voltage')));
      assert.equal(result.rows.find(row => row.tag === 'MAIN').status, 'operates', 'the same side of the transformer needs no voltage');
    });
  });
});
