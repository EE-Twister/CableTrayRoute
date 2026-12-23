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

describe('two that back each other up', () => {
  it('counts the interruptions when both are out, as published', () => {
    // Two circuits, 1 failure a year and 1168 repairs a year (7.5 h): ARTS 2005, table 2 row 1, prints 0.0017
    // interruptions a year and 0.01 h (ewh.ieee.org/cmte/pes/rrpa/RRPA_files/ARTS-2005.pdf).
    // By hand: 1 x 1 x (7.5 + 7.5) / 8760 = 0.001712 a year, 7.5 x 7.5 / 15 = 3.75 h each, 0.00642 h a year.
    const result = runReliability([perfect('S', 'utility_source', 'C1', 'C2'), item('C1', 'transformer', 1, 7.5, 'BUS'), item('C2', 'transformer', 1, 7.5, 'BUS'), perfect('BUS', 'bus')], { loads });
    close(result.expectedInterruptionsPerYear, 0.001712, 1e-6, 'interruptions');
    close(result.serviceInterruptionHours, 0.00642, 2e-5, 'hours');
    close(result.averageInterruptionDurationHours, 3.75, 0.01, 'hours each time');
    assert.deepEqual(result.warnings.filter(text => /high side/.test(text)), []);
  });

  it('adds them to the single failures', () => {
    // One item in series with two in parallel, all 0.05 a year and 10 h: 0.05 + 0.05 x 0.05 x 20 / 8760 = 0.0500057 a year
    // (people.engr.tamu.edu/c-singh/coursenotes/module_4-1.pdf).
    const result = runReliability([perfect('S', 'utility_source', 'A'), item('A', 'transformer', 0.05, 10, 'J'), perfect('J', 'bus', 'B', 'C'), item('B', 'transformer', 0.05, 10, 'BUS'), item('C', 'transformer', 0.05, 10, 'BUS'), perfect('BUS', 'bus')], { loads });
    close(result.expectedInterruptionsPerYear, 0.0500057, 1e-7, 'interruptions');
    close(result.servicePoints[0].interruptionFrequencyPerYear, 0.0500057, 1e-7, 'interruptions of the load');
  });

  it('gives the pair the same hours as rate x duration when the two repairs differ', () => {
    // Utility 2 a year for 1 h, generator 0.5 a year for 40 h: 2 x 0.5 x 41 / 8760 = 0.004680 a year,
    // 1 x 40 / 41 = 0.9756 h each, 0.004566 h a year.
    const result = runReliability([item('U', 'utility_source', 2, 1, 'BUS'), item('G', 'generator', 0.5, 40, 'BUS'), perfect('BUS', 'bus')], { loads });
    close(result.expectedInterruptionsPerYear, 0.00468, 1e-6, 'interruptions');
    close(result.serviceInterruptionHours, 0.004566, 2e-5, 'hours');
    close(result.averageInterruptionDurationHours, 0.9756, 0.004, 'hours each time');
  });

  it('says that the count is high when repairs are long', () => {
    const slow = id => ({ ...item(id, 'generator', 1, 1, 'BUS'), tag: id, mtbf: 1000, mttr: 200 });
    const result = runReliability([slow('G1'), slow('G2'), perfect('BUS', 'bus')], { loads });
    assert.ok(result.warnings.some(text => /on the high side.*10% of the time: G1, G2/.test(text)), result.warnings.join(' | '));
  });
});

describe('averages over the loads', () => {
  // 100 kW critical, out 0.1 times a year for 10 h, and 100 kW normal, out once a year for 1 h. By kW: 0.55 a year and
  // 1.0 h a year, so 1.818 h each time. The average duration is SAIDI / SAIFI with the same weights in both, as in
  // Comillas IIT-13-185A, table 7 (5.6 / 0.535 = 10.467): iit.comillas.edu/documentacion/revista.
  const plant = [perfect('S', 'utility_source', 'T1', 'T2'), item('T1', 'transformer', 0.1, 10, 'A'), item('T2', 'transformer', 1, 1, 'B'), perfect('A', 'bus'), perfect('B', 'bus')];
  const result = runReliability(plant, { loads: [{ id: 'LA', busId: 'A', kw: 100, critical: true }, { id: 'LB', busId: 'B', kw: 100 }] });

  it('weighs the interruptions, the hours and the availability alike', () => {
    close(result.expectedInterruptionsPerYear, 0.55, 1e-9, 'interruptions');
    close(result.serviceInterruptionHours, 1, 0.0003, 'hours');
    close(result.averageInterruptionDurationHours, 1.818, 0.001, 'hours each time');
    close(result.serviceAvailability, 1 - result.serviceInterruptionHours / 8760, 1e-12, 'availability');
  });

  it('still keeps the energy of the critical loads apart', () => {
    close(result.criticalLoadEensKwh, 100, 0.05, 'critical EENS');
    close(result.eensKwh, 200, 0.05, 'EENS');
  });

  it('counts each load the same when none has a kW', () => {
    const bare = runReliability(plant, { loads: [{ id: 'LA', busId: 'A' }, { id: 'LB', busId: 'B' }] });
    close(bare.expectedInterruptionsPerYear, 0.55, 1e-9, 'interruptions');
    close(bare.averageInterruptionDurationHours, 1.818, 0.001, 'hours each time');
  });
});
