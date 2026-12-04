import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runShortCircuit } from '../analysis/shortCircuit.mjs';
import { explainFaultCurrent } from '../analysis/faultCalculationExplanation.mjs';

const mag = z => Math.hypot(z.r, z.x);
const par = (a, b) => {
  const inv = z => { const d = z.r * z.r + z.x * z.x; return { r: z.r / d, x: -z.x / d }; };
  const y = { r: inv(a).r + inv(b).r, x: inv(a).x + inv(b).x };
  return inv(y);
};
const zOf = entry => ({ r: entry.impedanceProvenance.totalR, x: entry.impedanceProvenance.totalX });
const close = (a, b, tolerance, label) => assert.ok(Math.abs(a - b) <= tolerance, `${label}: ${a} vs ${b}`);
const run = (comps, opts = {}) => runShortCircuit(structuredClone(comps), opts);
// ANSI voltage factor 1.05 below 1 kV
const ansiKA = (kv, z) => (kv * 1.05) / Math.sqrt(3) / mag(z);

/** IEC 60909-0 section 3.8: Z_M = U_rM^2 / S_rM x (1/LRC), R/X = 0.42 at low voltage. */
function motorZ({ hp, volts, pf, efficiency, lrc }) {
  const kva = (hp * 0.746) / ((efficiency / 100) * pf);
  const zMag = ((volts / 1000) ** 2 / (kva / 1000)) * (1 / lrc);
  const x = zMag / Math.sqrt(1 + 0.42 ** 2);
  return { r: 0.42 * x, x };
}
const MOTOR = { hp: 200, volts: 460, pf: 0.88, efficiency: 95, lrc: 6 };
const motor = (extra = {}) => ({ id: 'M1', type: 'motor_load', tag: 'M1', hp: 200, volts: 460, pf: 0.88, efficiency: 95, lr_current_pu: 6, connections: [], ...extra });
const source = () => ({ id: 'U', type: 'utility_source', voltage: 0.48, thevenin_mva: 50, xr_ratio: 10, connections: [{ target: 'B' }] });
const bus = connections => ({ id: 'B', type: 'bus', subtype: 'Bus', voltage: 0.48, connections });
const plant = (extra = {}, link = {}) => [source(), bus([{ target: 'M1', ...link }]), motor(extra)];

describe('Motor contribution', () => {
  it('adds the motor in parallel with the source on the source bus (a 460 V motor on a 480 V bus)', () => {
    const off = run(plant(), { motorContribution: 'off' });
    const on = run(plant());
    const zs = zOf(off.B);
    const expected = ansiKA(0.48, par(zs, motorZ(MOTOR)));
    close(on.B.threePhaseKA, expected, 0.011, 'bus current with motor');
    assert.ok(on.B.threePhaseKA > off.B.threePhaseKA);
    close(on.B.impedanceProvenance.network.motors.sharePct / 100, 1 - off.B.threePhaseKA / on.B.threePhaseKA, 0.03, 'motor share of the total');
    assert.equal(on.B.impedanceProvenance.segments.length, off.B.impedanceProvenance.segments.length, 'the source path is still explained');
  });

  it('puts the motor behind its feeder cable', () => {
    const cable = { r: 0.002, x: 0.001 };
    const off = run(plant({}, { impedance: cable }), { motorContribution: 'off' });
    const on = run(plant({}, { impedance: cable }));
    const expected = ansiKA(0.48, par(zOf(off.B), { r: motorZ(MOTOR).r + cable.r, x: motorZ(MOTOR).x + cable.x }));
    close(on.B.threePhaseKA, expected, 0.011, 'bus current');
  });

  it('feeds a medium-voltage fault through the transformer', () => {
    const comps = [
      { id: 'U', type: 'utility_source', voltage: 13.8, thevenin_mva: 500, xr_ratio: 10, connections: [{ target: 'MV' }] },
      { id: 'MV', type: 'bus', subtype: 'Bus', voltage: 13.8, connections: [{ target: 'T1', targetPort: 0 }] },
      { id: 'T1', type: 'transformer', kva: 1500, percent_z: 5.75, voltage_primary: 13.8, voltage_secondary: 0.48, xr_ratio: 6, connections: [{ target: 'LV', sourcePort: 1 }] },
      { id: 'LV', type: 'bus', subtype: 'Bus', voltage: 0.48, connections: [{ target: 'M1' }] },
      motor({ hp: 400, volts: 480 })
    ];
    const off = run(comps, { motorContribution: 'off', zeroSequence: 'off' });
    const on = run(comps, { zeroSequence: 'off' });
    const zm = motorZ({ hp: 400, volts: 480, pf: 0.88, efficiency: 95, lrc: 6 });
    const zT = { r: zOf(off.LV).r - zOf(off.MV).r * (0.48 / 13.8) ** 2, x: zOf(off.LV).x - zOf(off.MV).x * (0.48 / 13.8) ** 2 };
    const ratioSq = (13.8 / 0.48) ** 2;
    const viaTransformer = { r: (zT.r + zm.r) * ratioSq, x: (zT.x + zm.x) * ratioSq };
    // IEC path above 1 kV: c = 1.1
    const expected = (13.8 * 1.1) / Math.sqrt(3) / mag(par(zOf(off.MV), viaTransformer));
    close(on.MV.threePhaseKA, expected, 0.011, 'MV bus current');
    assert.ok(on.MV.threePhaseKA > off.MV.threePhaseKA);
  });

  it('leaves out a motor on a drive, one that is off, and one behind an open breaker', () => {
    const off = run(plant(), { motorContribution: 'off' });
    for (const extra of [{ vfd: true }, { starting: 'VFD' }, { props: { state: 'off' } }]) {
      assert.equal(run(plant(extra)).B.threePhaseKA, off.B.threePhaseKA, JSON.stringify(extra));
    }
    const behindOpen = [source(), bus([{ target: 'CB' }]), { id: 'CB', type: 'breaker', props: { state: 'open' }, connections: [{ target: 'M1' }] }, motor()];
    assert.equal(run(behindOpen).B.threePhaseKA, run(behindOpen, { motorContribution: 'off' }).B.threePhaseKA);
  });

  it('does not energise a motor-only island behind an open main', () => {
    const comps = [source(), { id: 'MAIN', type: 'breaker', props: { state: 'open' }, connections: [{ target: 'B' }] }, bus([{ target: 'M1' }]), motor()];
    comps[0].connections = [{ target: 'MAIN' }];
    const on = run(comps);
    assert.equal(on.B.impedanceProvenance.network, undefined, 'solved radially, no motor network');
  });

  it('can be switched off, and a drawing without motors is untouched', () => {
    const noMotors = [source(), bus([])];
    assert.equal(run(noMotors).B.impedanceProvenance.solver, undefined);
    assert.equal(run(plant(), { motorContribution: 'off' }).B.impedanceProvenance.solver, undefined);
  });

  it('leaves the zero-sequence impedance alone', () => {
    const comps = [
      { id: 'U', type: 'utility_source', voltage: 13.8, thevenin_mva: 500, xr_ratio: 10, connections: [{ target: 'MV' }] },
      { id: 'MV', type: 'bus', subtype: 'Bus', voltage: 13.8, connections: [{ target: 'T1', targetPort: 0 }] },
      { id: 'T1', type: 'transformer', kva: 1500, percent_z: 5.75, voltage_primary: 13.8, voltage_secondary: 0.48, xr_ratio: 6,
        primary_connection: 'Delta', secondary_connection: 'Wye (Grounded)', connections: [{ target: 'LV', sourcePort: 1 }] },
      { id: 'LV', type: 'bus', subtype: 'Bus', voltage: 0.48, connections: [{ target: 'M1' }] },
      motor({ volts: 480 })
    ];
    const off = run(comps, { motorContribution: 'off' });
    const on = run(comps);
    // z0 at LV is the transformer alone in both runs; only z1 and z2 move with the motor
    const z1On = zOf(on.LV);
    const z1Off = zOf(off.LV);
    const zT = { r: z1Off.r - zOf(off.MV).r * (0.48 / 13.8) ** 2, x: z1Off.x - zOf(off.MV).x * (0.48 / 13.8) ** 2 };
    const expected = (3 * 0.48 * 1.05) / Math.sqrt(3) / mag({ r: 2 * z1On.r + zT.r, x: 2 * z1On.x + zT.x });
    close(on.LV.lineToGroundKA, expected, 0.011, 'line-to-ground');
  });

  it('shows the motors in the calculation', () => {
    const on = run(plant());
    const text = explainFaultCurrent(on.B, { ratingKA: 65 }).join('\n');
    assert.match(text, /Source path alone/);
    assert.match(text, /with running motors in parallel/);
    assert.match(text, /1 running motor supply about/);
    assert.match(text, /Assumed: Motor contribution assumes/);
  });
});
