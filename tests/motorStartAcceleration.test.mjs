// The One-Line motor start gave torque as rated torque times slip, which falls to nothing as the motor speeds
// up, so a motor with the library's load curve never reached speed (review 3, 47).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runMotorStart } from '../analysis/motorStartCalc.mjs';
import { place } from './helpers/oneLinePlacementFixture.mjs';

const run = component => runMotorStart({ oneLine: { sheets: [{ components: [component] }] } })[component.id];
const near = (actual, expected, tolerance, message) => assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: expected ${expected}, got ${actual}`);
const motor = { id: 'M', type: 'motor', hp: 100, voltage: 480, inertia: 5, thevenin_r: 0.01, thevenin_x: 0.03, load_torque_curve: '0:0 100:0' };

describe('motor acceleration', () => {
  it('matches the closed form of the Kloss curve', () => {
    // 100 hp at 1800 rpm: w = 188.496 rad/s, rated torque 74600 / 188.496 = 395.77 N.m, breakdown 200 % = 791.53 N.m.
    // Breakdown slip sb = 0.05 x (2 + sqrt(3)) = 0.186603, so standstill torque is 4 / (1/sb + sb) = 72.129 %.
    // With no load and no source impedance, from standstill to a slip of 0.01:
    // t = J w / (2 Tb) x [(1 - 0.01^2) / (2 sb) + sb x ln(1 / 0.01)] = 0.59535 x (2.67923 + 0.85934) = 2.107 s.
    near(run({ ...motor, thevenin_r: 1e-9, thevenin_x: 0, locked_rotor_torque_pct: 72.129, breakdown_torque_pct: 200 }).accelTime, 2.107, 0.015, 'seconds');
  });

  it('brings a motor with the load curve of the old library up to speed', () => {
    // 150 hp, 0.5 kg.m2, load rising to 100 % at full speed. It was always 60.01 s.
    const result = run({ ...place('motor_load', 'L'), thevenin_r: 0.02, thevenin_x: 0.08, inertia: 0.5, load_torque_curve: '0:0 100:100' });
    assert.ok(result.accelTime > 0.1 && result.accelTime < 1, `${result.accelTime} s`);
    assert.equal('reachedSpeed' in result, false);
  });

  it('uses the entered torques, and a heavier rotor takes longer in proportion', () => {
    const loaded = { ...motor, load_torque_curve: '0:0 100:100' };
    const base = run(loaded).accelTime;
    assert.ok(run({ ...loaded, props: { locked_rotor_torque_pct: 150, breakdown_torque_pct: 250 } }).accelTime < base);
    near(run({ ...loaded, inertia: 10 }).accelTime / base, 2, 0.02, 'twice the inertia');
  });

  it('says when the motor cannot reach speed', () => {
    const stalled = run({ ...motor, load_torque_curve: '0:100 100:100' });
    assert.deepEqual([stalled.accelTime, stalled.reachedSpeed], [60, false]);
    // The same load with the 125 % locked-rotor torque of the data sheet.
    assert.ok(run({ ...motor, load_torque_curve: '0:100 100:100', locked_rotor_torque_pct: 125 }).accelTime < 20);
  });

  it('holds a soft starter to its current limit and gives it the torque that goes with it', () => {
    const start = props => run({ ...motor, starter_type: 'soft_starter', ramp_time_s: 5, ...props });
    // Full-load current 74600 / (sqrt(3) x 480 x 0.9 x 0.9) = 110.8 A; 3 x that is 0.33 kA.
    assert.equal(start({ current_limit_pu: 3 }).inrushKA, 0.33);
    assert.ok(start({}).inrushKA > 0.33);
    assert.ok(start({ current_limit_pu: 3 }).accelTime > start({}).accelTime);
  });
});
