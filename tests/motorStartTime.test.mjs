// The Motor Starting page took a wye-delta starter's switch time and a soft starter's ramp as the time to reach speed, so
// both passed whatever the load, and gave a direct start its rated torque all the way with no load. It now steps the motor
// up to speed as the One-Line study does, and says Incomplete where the load torque is missing.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { calculateMotorStartCase, loadTorqueState, normalizeMotorStartInput, runMotorStart } from '../analysis/motorStartCalc.mjs';

// https://www.aerovent.com/wp-content/uploads/2018/12/Application-Guide-for-Selecting-AC-Motors-Capable-of-Overcoming-Fan-Inertia-FE-1800.pdf
// Table 1: 60 hp, 1780 rpm, WR2 507.33 lb-ft2 at the motor (x 0.0421401 = 21.379 kg.m2), 177 lb-ft rated torque, 150% at
// standstill, 224% at breakdown. Fan torque goes with the square of speed to 165.2 lb-ft (93.3%) at 98.9% speed. 12.68 s by hand.
const fan = {
  id: 'FAN', type: 'motor', hp: 60, voltage: 460, pf: 0.85, efficiency: 0.9, lr_current_pu: 6, thevenin_r: 0, thevenin_x: 1e-6, inertia: 21.379, speed: 1800,
  locked_rotor_torque_pct: 150, breakdown_torque_pct: 224,
  load_torque_curve: '0:0 10:0.9 20:3.8 30:8.6 40:15.3 50:23.8 60:34.4 70:46.8 80:61.1 90:77.3 98.9:93.3'
};
const page = (more = {}, criteria = {}) => calculateMotorStartCase(normalizeMotorStartInput({ ...fan, ...more }), criteria);
const oneLine = (more = {}) => runMotorStart({ oneLine: { sheets: [{ components: [{ ...fan, ...more }] }] } }).FAN;
const STARTERS = ['dol', 'soft_starter', 'wye_delta', 'autotransformer'];

describe('time to reach speed on the Motor Starting page', () => {
  it('matches the published fan start', () => {
    const { accelTime } = page();
    assert.ok(Math.abs(accelTime - 12.68) / 12.68 < 0.03, `${accelTime} s for 12.68 s`);
  });

  it('gives the One-Line study’s time for every starter', () => {
    for (const starter_type of STARTERS) assert.equal(page({ starter_type }).accelTime, oneLine({ starter_type }).accelTime, starter_type);
  });

  it('does not pass a start on the starter’s own timer', () => {
    const wyeDelta = page({ starter_type: 'wye_delta', wye_delta_switch_time_s: 5 }, { maxAccelerationTimeSec: 10 });
    assert.ok(wyeDelta.accelTime > 15, `${wyeDelta.accelTime} s`);
    assert.deepEqual([wyeDelta.status, wyeDelta.checks.accelerationTime], ['review', false]);
    assert.ok(page({ starter_type: 'soft_starter', ramp_time_s: 10 }).accelTime > 15);
  });

  it('counts the current at the change to delta', () => {
    // In wye 1/3 of the locked-rotor current: 60 x 746 / (1.732 x 460 x 0.85 x 0.9) x 6 / 3 = 147 A.
    assert.equal(page({ starter_type: 'wye_delta', load_torque_curve: '' }).inrushKA, 0.147);
    assert.ok(page({ starter_type: 'wye_delta' }).inrushKA > 0.4);
  });

  it('is Incomplete without the load torque, and still fails on too deep a dip', () => {
    for (const starter_type of STARTERS) {
      const result = page({ starter_type, load_torque_curve: '' });
      assert.deepEqual([result.status, result.accelTime, result.checks.accelerationTime], ['incomplete', null, null], starter_type);
    }
    assert.equal(page({ load_torque_curve: '', thevenin_x: 1 }).status, 'review');
    // The dip of a wye-delta start is only half checked: the change to delta is left out.
    assert.deepEqual(STARTERS.map(starter_type => page({ starter_type, load_torque_curve: '' }).checks.voltageSag), [true, true, null, true]);
    // A drive holds the speed to its ramp.
    assert.deepEqual([page({ starter_type: 'vfd', load_torque_curve: '' }).accelTime, page({ starter_type: 'vfd', load_torque_curve: '' }).status], [10, 'pass']);
  });

  it('fails a motor that stalls, whatever time is allowed', () => {
    const stalled = page({ load_torque_curve: '0:200 100:200' }, { maxAccelerationTimeSec: 90 });
    assert.deepEqual([stalled.accelTime, stalled.reachedSpeed, stalled.status], [60, false, 'review']);
  });

  it('reads a curve, and says when it is none', () => {
    assert.deepEqual(['', null, '0:0 100:100', ['0:0', '100:100'], '0:0,100:100', 'fan', '0:0 100', '0:-5'].map(loadTorqueState),
      ['missing', 'missing', 'entered', 'entered', 'entered', 'invalid', 'invalid', 'invalid']);
    assert.match(page({ load_torque_curve: 'fan' }).errors.join(), /load torque/);
  });
});
