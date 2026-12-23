/**
 * Reliability figures checked against published examples and hand sums. Rates are failures a year and repair times are
 * hours, so MTBF = 8760 / rate.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runReliability } from '../analysis/reliability.js';

const close = (actual, expected, tol, label) => assert.ok(Math.abs(actual - expected) <= tol, `${label}: ${actual} vs ${expected}`);
const item = (id, type, rate, hours, ...targets) => ({ id, type, mtbf: 8760 / rate, mttr: hours, connections: targets.map(target => ({ target })) });
const perfect = (id, type, ...targets) => item(id, type, 1e-12, 0, ...targets);
const loads = [{ id: 'L', busId: 'BUS', kw: 100 }];

describe('other equipment on the drawing', () => {
  // One utility at 1.956 failures a year and 1.32 h each: 1.956 x 1.32 = 2.582 h a year. Motors on the same bus don't feed
  // the load, so their data can't change that. Items in series add up as rate x repair time:
  // era.library.ualberta.ca/items/287c98c9-27d0-4472-8b61-e9b6f4522b12, table 3-1 (IEEE 493 data).
  const plant = motors => {
    const extra = Array.from({ length: motors }, (_, index) => item(`M${index}`, 'motor_load', 0.1, 60));
    return [item('S', 'utility_source', 1.956, 1.32, 'BUS'), perfect('BUS', 'bus', ...extra.map(motor => motor.id)), ...extra];
  };
  it('does not change the outage of a load it does not feed', () => {
    for (const motors of [0, 50, 200]) {
      close(runReliability(plant(motors), { loads }).serviceInterruptionHours, 2.5815, 0.0006, `hours with ${motors} motors`);
    }
  });

  it('adds up five items in series', () => {
    // By hand: 1.956 x 1.32 + 0.0036 x 83.11 + 0.0062 x 356.11 + 0.0027 x 4 + 0.10154 x 2 = 5.3029 h a year.
    const series = [['UTIL', 'utility_source', 1.956, 1.32], ['CB1', 'breaker', 0.0036, 83.11], ['T1', 'transformer', 0.0062, 356.11], ['CB2', 'breaker', 0.0027, 4], ['F1', 'fuse', 0.10154, 2]];
    const result = runReliability([...series.map((row, index) => item(...row, series[index + 1]?.[0] || 'BUS')), perfect('BUS', 'bus')], { loads });
    close(result.serviceInterruptionHours, 5.3029, 0.0025, 'hours');
    close(result.expectedInterruptionsPerYear, 2.07004, 1e-5, 'interruptions');
  });
});
