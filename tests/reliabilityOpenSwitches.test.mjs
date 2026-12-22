// Item 44: Reliability reads the library Utility as the supply, in any drawing order, and open switches.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runReliability } from '../analysis/reliability.js';
import { place } from './helpers/oneLinePlacementFixture.mjs';

const rated = (item, mtbf = 10000, mttr = 10) => ({ ...item, mtbf, mttr });
// Two services with a tie between the buses: U1 - A - load, U2 - B, A - TIE - B.
const plant = tie => [
  rated(place('utility', 'U1', {}, ['A'])),
  rated(place('utility', 'U2', {}, ['B'])),
  rated(place('bus', 'A', {}, ['LA', 'TIE'])),
  rated(place('bus', 'B', {}, ['LB'])),
  rated({ ...place('lv_cb', 'TIE', {}, ['B']), ...tie }),
  rated(place('motor_load', 'LA')),
  rated(place('motor_load', 'LB'))
];
const loads = [{ id: 'LA', kw: 100 }, { id: 'LB', kw: 100 }];
const run = (components, options = {}) => runReliability(structuredClone(components), { loads, ...options });

describe('Reliability and switch positions', () => {
  it('gives the same answer in any drawing order, with the library Utility as the supply', () => {
    const forward = run(plant({}));
    const reverse = run([...plant({})].reverse());
    assert.equal(forward.supplyIncluded, true);
    assert.equal(reverse.serviceInterruptionHours.toFixed(9), forward.serviceInterruptionHours.toFixed(9));
    assert.deepEqual([...reverse.n1Failures].sort(), [...forward.n1Failures].sort());
  });

  it('an open tie does not back a bus up', () => {
    // Closed tie: losing one utility interrupts nothing. Open tie: each utility outage drops its own side.
    // Each device: unavailability 10/10010 = 0.000999, 8.75 h a year. Open: utility and bus in series, 17.5 h
    // for each load; closed: the bus alone, 8.75 h (plus second-order pairs of well under 0.1 h).
    const closed = run(plant({}));
    assert.ok(Math.abs(closed.serviceInterruptionHours - 8.75) < 0.12, `${closed.serviceInterruptionHours}`);
    for (const tie of [{ state: 'open' }, { normally_open: true }]) {
      const open = run(plant(tie));
      assert.ok(Math.abs(open.serviceInterruptionHours - 17.5) < 0.2, `${open.serviceInterruptionHours}`);
      assert.ok(!open.n1Impacts.some(impact => impact.failed.includes('TIE')), 'an open device interrupts nothing');
    }
    assert.ok(Math.abs(run(plant({ normally_open: true, state: 'closed' })).serviceInterruptionHours - closed.serviceInterruptionHours) < 1e-9);
  });

  it('leaves out a load that is already off, and says so', () => {
    const comps = plant({ state: 'open' }).filter(item => item.id !== 'U2');
    const result = run(comps);
    assert.deepEqual(result.servicePoints.map(point => point.id), ['LA']);
    assert.match(result.warnings.join(' '), /no closed path reaches a supply: LB/);
    assert.ok(!result.n1Failures.includes('B'), 'a dead bus is no single point of failure');
  });

  it('a bus behind an open switch does not become its own supply on a drawing with no utility', () => {
    const comps = plant({ state: 'open' }).filter(item => !item.id.startsWith('U'));
    const result = run(comps);
    assert.deepEqual(result.servicePoints.map(point => point.id), ['LA']);
  });
});
