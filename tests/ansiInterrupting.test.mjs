import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runShortCircuit } from '../analysis/shortCircuit.mjs';

const run = (comps, opts = {}) => runShortCircuit(structuredClone(comps), opts);
const close = (a, b, tolerance, label) => assert.ok(Math.abs(a - b) <= tolerance, `${label}: ${a} vs ${b}`);
const mag = z => Math.hypot(z.r, z.x);
const inv = z => { const d = z.r * z.r + z.x * z.x; return { r: z.r / d, x: -z.x / d }; };
const par = list => inv(list.map(inv).reduce((sum, z) => ({ r: sum.r + z.r, x: sum.x + z.x }), { r: 0, x: 0 }));
const zOf = entry => ({ r: entry.impedanceProvenance.totalR, x: entry.impedanceProvenance.totalX });

/** IEC 60909 section 3.8 motor impedance (R/X 0.1 at 1 MW and above, 0.15 below it, medium voltage) times a C37.010 multiplier. */
function motorZ({ hp, kv = 4.16, multiplier = 1, xdpp = null }) {
  const kw = hp * 0.746;
  const kva = kw / (0.95 * 0.88);
  const xPu = xdpp ?? 1 / 6;
  const zMag = (kv * kv) / (kva / 1000) * xPu * multiplier;
  const rx = kw >= 1000 ? 0.1 : 0.15;
  const x = zMag / Math.sqrt(1 + rx * rx);
  return { r: rx * x, x };
}
const motor = (id, extra) => ({ id, type: 'motor_load', volts: 4160, pf: 0.88, efficiency: 95, lr_current_pu: 6, connections: [], ...extra });
const plant = (motors, extra = {}) => [
  { id: 'U', type: 'utility_source', voltage: 4160, thevenin_mva: 100, xr_ratio: 10, connections: [{ target: 'B' }], ...extra },
  { id: 'B', type: 'bus', subtype: 'Bus', voltage: 4160, connections: motors.map(item => ({ target: item.id })) },
  ...motors
];

describe('ANSI C37.010 interrupting-duty motor multipliers', () => {
  const motors = [
    motor('M1', { hp: 2000 }),               // above 1000 hp: 1.5
    motor('M2', { hp: 500, poles: 4 }),       // 250 to 1000 hp at 1800 r/min or less: 3.0
    motor('M3', { hp: 500, poles: 2 }),       // above 250 hp at 3600 r/min: 1.5
    motor('M4', { hp: 100 }),                 // 50 to 250 hp: 3.0
    motor('M5', { hp: 30 })                   // below 50 hp: neglected
  ];

  it('is E/X with each motor class at its multiplier, and a motor below 50 hp neglected', () => {
    const result = run(plant(motors), { method: 'ANSI' }).B;
    const zs = zOf(run(plant([]), { method: 'ANSI' }).B);
    const interrupting = par([zs, motorZ({ hp: 2000, multiplier: 1.5 }), motorZ({ hp: 500, multiplier: 3 }), motorZ({ hp: 500, multiplier: 1.5 }), motorZ({ hp: 100, multiplier: 3 })]);
    close(result.interruptingKA, ((4.16 * 1.05) / Math.sqrt(3)) / mag(interrupting), 0.011, 'interrupting current');
    assert.match(result.interruptingBasis, /C37\.010/);
    assert.match(result.interruptingBasis, /not applied/);
  });

  it('leaves the first-cycle current alone, with every motor at its undecayed reactance', () => {
    const result = run(plant(motors), { method: 'ANSI' }).B;
    const zs = zOf(run(plant([]), { method: 'ANSI' }).B);
    const firstCycle = par([zs, ...[2000, 500, 500, 100, 30].map(hp => motorZ({ hp }))]);
    close(result.threePhaseKA, ((4.16 * 1.05) / Math.sqrt(3)) / mag(firstCycle), 0.011, 'first-cycle current');
    assert.ok(result.interruptingKA < result.threePhaseKA);
  });

  it('gives a synchronous motor 1.5 X"d', () => {
    const sync = motor('MS', { hp: 1000, subtype: 'synchronous', xdpp_pu: 0.2 });
    const result = run(plant([sync]), { method: 'ANSI' }).B;
    const zs = zOf(run(plant([]), { method: 'ANSI' }).B);
    const expected = ((4.16 * 1.05) / Math.sqrt(3)) / mag(par([zs, motorZ({ hp: 1000, multiplier: 1.5, xdpp: 0.2 })]));
    close(result.interruptingKA, expected, 0.011, 'synchronous');
  });

  it('uses the larger current, with a stated assumption, where the speed class is not entered', () => {
    const result = run(plant([motor('MX', { hp: 500 })]), { method: 'ANSI' }).B;
    const zs = zOf(run(plant([]), { method: 'ANSI' }).B);
    close(result.interruptingKA, ((4.16 * 1.05) / Math.sqrt(3)) / mag(par([zs, motorZ({ hp: 500, multiplier: 1.5 })])), 0.011, 'no poles');
    assert.ok(result.interruptingAssumptions.some(note => /no pole count/.test(note)));
  });

  it('is only on an explicit ANSI run above 1 kV', () => {
    assert.equal(run(plant(motors)).B.interruptingKA, undefined, 'the default method at 4.16 kV is IEC');
    assert.equal(run(plant(motors), { method: 'IEC' }).B.interruptingKA, undefined);
    const lowVoltage = [
      { id: 'U', type: 'utility_source', voltage: 480, thevenin_mva: 50, xr_ratio: 10, connections: [{ target: 'B' }] },
      { id: 'B', type: 'bus', subtype: 'Bus', voltage: 480, connections: [{ target: 'M1' }] },
      { id: 'M1', type: 'motor_load', hp: 500, volts: 480, pf: 0.88, efficiency: 95, lr_current_pu: 6, connections: [] }
    ];
    assert.equal(run(lowVoltage, { method: 'ANSI' }).B.interruptingKA, undefined, 'a low-voltage bus is outside the guide');
    assert.equal(run(plant([]), { method: 'ANSI' }).B.interruptingKA, undefined, 'no motors, nothing to adjust');
    assert.equal(run(plant(motors), { method: 'ANSI', motorContribution: 'off' }).B.interruptingKA, undefined);
  });
});
