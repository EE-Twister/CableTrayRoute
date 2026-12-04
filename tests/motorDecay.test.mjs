import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { motorBreakingCurrent, muFactor, qFactor } from '../analysis/iec60909.mjs';
import { runShortCircuit } from '../analysis/shortCircuit.mjs';

const close = (a, b, tolerance, label) => assert.ok(Math.abs(a - b) <= tolerance, `${label}: ${a} vs ${b}`);

describe('IEC 60909 q factor for asynchronous motors', () => {
  it('follows q = c + 0.12 ln m at the tabulated delays, limited to 1', () => {
    const m = 0.5;
    close(qFactor(m, 0.02), 1.03 + 0.12 * Math.log(m), 1e-12, '0.02 s');
    close(qFactor(m, 0.05), 0.79 + 0.12 * Math.log(m), 1e-12, '0.05 s');
    close(qFactor(m, 0.1), 0.57 + 0.12 * Math.log(m), 1e-12, '0.10 s');
    close(qFactor(m, 0.25), 0.26 + 0.12 * Math.log(m), 1e-12, '0.25 s');
    close(qFactor(m, 0.5), 0.26 + 0.12 * Math.log(m), 1e-12, 'held beyond 0.25 s');
    assert.equal(qFactor(2, 0.02), 1, 'limited to 1');
  });

  it('interpolates between delays', () => {
    close(qFactor(0.5, 0.075), (qFactor(0.5, 0.05) + qFactor(0.5, 0.1)) / 2, 1e-12, 'midpoint');
  });

  it('gives a motor breaking current of mu x q x I"kM, never above its initial current', () => {
    const result = motorBreakingCurrent({ ikMotorKA: 1.2, ratedCurrentKA: 0.2, powerPerPolePairMW: 0.075, minTimeDelayS: 0.05 });
    close(result.ratio, 6, 1e-12, 'I"kM / I_rM');
    close(result.mu, muFactor(6, 0.05), 1e-12, 'mu');
    close(result.q, 0.79 + 0.12 * Math.log(0.075), 1e-12, 'q');
    close(result.ibKA, result.mu * result.q * 1.2, 1e-12, 'I_bM');
    assert.ok(result.ibKA < 1.2);
  });
});

describe('Motor decay in the study', () => {
  const plant = (motor = {}) => [
    { id: 'U', type: 'utility_source', voltage: 0.48, thevenin_mva: 50, xr_ratio: 10, connections: [{ target: 'B' }] },
    { id: 'B', type: 'bus', subtype: 'Bus', voltage: 0.48, connections: [{ target: 'M1' }] },
    { id: 'M1', type: 'motor_load', hp: 500, volts: 480, pf: 0.88, efficiency: 95, lr_current_pu: 6, connections: [], ...motor }
  ];
  const run = (comps, opts = {}) => runShortCircuit(structuredClone(comps), { method: 'IEC', ...opts });

  it('lowers only the breaking current, and only for a motor with a known pole count', () => {
    const noPoles = run(plant()).B;
    const withPoles = run(plant({ poles: 4 })).B;
    assert.equal(withPoles.threePhaseKA, noPoles.threePhaseKA, 'the initial current is untouched');
    assert.ok(withPoles.Ib < noPoles.Ib, 'the breaking current decays');
    assert.equal(withPoles.motorBreaking.decayedMotors, 1);
    // Independent hand calculation. A motor feeding a bolted fault at its own bus supplies
    // c Un / (sqrt 3 |Z_M|), with Z_M = U_rM^2 / S_rM / LRC (IEC 60909-0 section 3.8).
    const kw = 500 * 0.746;
    const kva = kw / (0.95 * 0.88);
    const zM = (0.48 ** 2 / (kva / 1000)) / 6;
    const ikM = (withPoles.cFactor * 0.48) / Math.sqrt(3) / zM;
    const ratedKA = kva / (Math.sqrt(3) * 0.48);
    const expected = ikM - muFactor(ikM / ratedKA, 0.05) * qFactor(kw / 1000 / 2, 0.05) * ikM;
    close(withPoles.motorBreaking.reductionKA, expected, 0.05, 'Ib reduction');
    close(withPoles.Ib, noPoles.Ib - withPoles.motorBreaking.reductionKA, 0.011, 'Ib = Ib0 - reduction');
  });

  it('is not applied without pole data, or when motors are off', () => {
    assert.equal(run(plant()).B.motorBreaking, undefined);
    assert.equal(run(plant({ poles: 0 })).B.motorBreaking, undefined);
    assert.equal(run(plant({ poles: 4 }), { motorContribution: 'off' }).B.motorBreaking, undefined);
  });

  it('accepts pole pairs, and a longer minimum delay decays more', () => {
    const quick = run(plant({ pole_pairs: 2 }), { minTimeDelayS: 0.02 }).B;
    const slow = run(plant({ pole_pairs: 2 }), { minTimeDelayS: 0.25 }).B;
    assert.ok(slow.Ib < quick.Ib);
  });

  it('leaves the ANSI path alone', () => {
    const ansi = runShortCircuit(structuredClone(plant({ poles: 4 })), { method: 'ANSI' }).B;
    assert.equal(ansi.motorBreaking, undefined);
  });
});
