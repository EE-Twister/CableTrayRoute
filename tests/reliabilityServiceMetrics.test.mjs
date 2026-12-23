import assert from 'assert';
import { runReliability } from '../analysis/reliability.js';

const reliability = { mtbf: 10000, mttr: 8 };

{
  const result = runReliability([
    { id: 'SOURCE', type: 'source', ...reliability, connections: [{ target: 'BRK' }] },
    { id: 'BRK', type: 'breaker', ...reliability, connections: [{ target: 'SOURCE' }, { target: 'LOAD-BUS' }] },
    { id: 'LOAD-BUS', type: 'bus', ...reliability, connections: [{ target: 'BRK' }] },
  ], {
    loads: [{ id: 'LOAD-1', source: 'LOAD-BUS', kw: 100, critical: true }],
    inputSource: 'Project reliability basis',
    inputDate: '2026-07-30',
  });

  assert.strictEqual(result.ready, true);
  assert.strictEqual(result.servicePoints.length, 1);
  assert.strictEqual(result.n1Impacts[0].impactedKw, 100);
  assert.ok(result.eensKwh > 0);
  assert.ok(result.criticalLoadEensKwh > 0);
  assert.ok(result.serviceInterruptionHours > 0);
  assert.ok(result.expectedInterruptionsPerYear > 0);
  assert.strictEqual(result.governedCount, result.analyzedCount);
  assert.strictEqual(result.sourceCoveragePct, 100);
}

{
  const result = runReliability([
    { id: 'SOURCE', type: 'source', ...reliability, connections: [{ target: 'A' }, { target: 'B' }] },
    { id: 'A', type: 'breaker', ...reliability, connections: [{ target: 'SOURCE' }, { target: 'LOAD-BUS' }] },
    { id: 'B', type: 'breaker', ...reliability, connections: [{ target: 'SOURCE' }, { target: 'LOAD-BUS' }] },
    { id: 'LOAD-BUS', type: 'bus', ...reliability, connections: [{ target: 'A' }, { target: 'B' }] },
  ], {
    loads: [{ id: 'LOAD-2', source: 'LOAD-BUS', kw: 50 }],
  });

  assert.deepStrictEqual(result.n1Failures, []);
  assert.ok(result.n2Failures.includes('A + B'));
  assert.strictEqual(result.n2Impacts.length, 1);
  assert.deepStrictEqual(result.n2Impacts[0].impacted, ['LOAD-2']);
  assert.ok(result.n2Impacts[0].probability > 0);
}

{
  const result = runReliability([
    { id: 'SOURCE', type: 'source', ...reliability, connections: [{ target: 'BRK' }] },
    { id: 'BRK', type: 'breaker', ...reliability, connections: [{ target: 'SOURCE' }, { target: 'LOAD-BUS' }] },
    { id: 'LOAD-BUS', type: 'bus', ...reliability, connections: [{ target: 'BRK' }] },
  ]);
  assert.strictEqual(result.governedCount, 0);
  assert.ok(result.warnings.some(warning => warning.includes('no source and date')));
}

console.log('reliability service metric tests passed');

// A load at the end of a line needs no failure data, and without any kW each load counts the same.
{
  const chain = [
    { id: 'UTIL', type: 'utility_source', mtbf: 8760, mttr: 5, connections: [{ target: 'BUS' }] },
    { id: 'BUS', type: 'bus', mtbf: 1e9, mttr: 1, connections: [{ target: 'M1' }] },
    { id: 'M1', type: 'motor_load', connections: [] },
  ];
  const result = runReliability(chain, { loads: [{ id: 'M1', tag: 'M1' }] });
  assert.equal(result.ready, true);
  assert.equal(result.eligibleCount, 2);
  // 5 hours out in every 8,765.
  assert.ok(Math.abs(result.serviceInterruptionHours - 8760 * 5 / 8765) < 0.001, 'not 0 hours for want of a kW');
  assert.equal(runReliability([...chain.slice(0, 2), { ...chain[2], connections: [{ target: 'BUS-2' }] }, { id: 'BUS-2', type: 'bus', mtbf: 1e6, mttr: 1, connections: [] }]).ready, false, 'one that feeds something does');
}
