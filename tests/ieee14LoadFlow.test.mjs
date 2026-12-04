import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runLoadFlow } from '../analysis/loadFlow.js';
import { runBenchmark } from '../analysis/benchmarkRunner.mjs';
import { BENCHMARKS } from '../analysis/benchmarkLibrary.mjs';
import { IEEE14_BASE_MVA, IEEE14_REFERENCE, ieee14SolverInput } from '../analysis/benchmarks/ieee14Case.mjs';

const solve = () => runLoadFlow(ieee14SolverInput(), { baseMVA: IEEE14_BASE_MVA, maxIterations: 50, radialOptimization: false });

describe('IEEE 14-bus load flow', () => {
  it('converges in a handful of Newton iterations', () => {
    const result = solve();
    assert.equal(result.converged, true);
    assert.ok(result.iterations <= 8, `iterations: ${result.iterations}`);
  });

  it('matches the published voltage and angle at every bus', () => {
    const result = solve();
    for (const reference of IEEE14_REFERENCE) {
      const bus = result.buses.find(item => item.id === reference.bus);
      assert.ok(Math.abs(bus.Vm - reference.vm) <= 0.002, `${reference.bus} Vm ${bus.Vm} vs ${reference.vm}`);
      assert.ok(Math.abs(bus.Va - reference.va) <= 0.05, `${reference.bus} Va ${bus.Va} vs ${reference.va}`);
    }
  });

  it('holds the PV buses at their setpoints', () => {
    const result = solve();
    const setpoints = { B2: 1.045, B3: 1.01, B6: 1.07, B8: 1.09 };
    for (const [id, vm] of Object.entries(setpoints)) {
      assert.ok(Math.abs(result.buses.find(item => item.id === id).Vm - vm) < 1e-6, id);
    }
  });

  it('balances: slack generation covers the load plus the losses', () => {
    const result = solve();
    const slack = result.buses.find(item => item.id === 'B1').Pg / 1000;
    assert.ok(Math.abs(slack - 232.4) < 0.1);
    const totalLoadMw = result.summary.totalLoadKW / 1000;
    assert.ok(Math.abs(totalLoadMw - 259) < 1e-9);
    assert.ok(Math.abs(result.summary.totalGenKW / 1000 - totalLoadMw - result.summary.totalLossKW / 1000) < 1e-6);
  });

  it('is registered in the Trust Center library and passes', () => {
    const benchmark = BENCHMARKS.find(item => item.id === 'LFLOW-IEEE14');
    assert.ok(benchmark);
    const result = runBenchmark(benchmark);
    assert.ok(result.checks.every(check => check.pass), JSON.stringify(result.checks));
  });
});
