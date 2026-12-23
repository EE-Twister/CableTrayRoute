// The one-line motor-start study reported the full-voltage locked-rotor current as the inrush for every
// starter, and accelerated a reduced-voltage start with full-voltage torque.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runMotorStart } from '../analysis/motorStartCalc.mjs';

// Uncoupled: no load torque at any speed. A blank one would be missing.
const motor = { id: 'M', type: 'motor', hp: 100, voltage: 480, inertia: 5, thevenin_r: 0.01, thevenin_x: 0.03, load_torque_curve: '0:0 100:0' };
const start = (props = {}) => runMotorStart({ oneLine: { sheets: [{ components: [{ ...motor, ...props }] }] } }).M;
const dol = start();

describe('reduced-voltage starts in the one-line motor-start study', () => {
  it('starts direct-on-line at the full locked-rotor current', () => {
    assert.deepEqual(dol, { inrushKA: 0.66, voltageSagPct: 7.05, accelTime: 2.28, starterType: 'dol' });
  });

  it('reports the autotransformer line current as tap² of locked-rotor current', () => {
    const result = start({ starter_type: 'autotransformer', autotransformer_tap: 0.65 });
    assert.equal(result.inrushKA, Number((0.66 * 0.65 * 0.65).toFixed(2)));
    assert.ok(result.voltageSagPct < dol.voltageSagPct);
  });

  it('reports a soft-start inrush below locked-rotor current', () => {
    const result = start({ starter_type: 'soft_starter', initial_voltage_pu: 0.3, ramp_time_s: 10 });
    assert.ok(result.inrushKA < dol.inrushKA, `${result.inrushKA} < ${dol.inrushKA}`);
    assert.ok(result.inrushKA >= Number((dol.inrushKA * 0.3).toFixed(2)));
  });

  it('includes the wye-to-delta transition current in the wye-delta inrush', () => {
    const result = start({ starter_type: 'wye_delta', wye_delta_switch_time_s: 2 });
    assert.ok(result.inrushKA >= Number((dol.inrushKA / 3).toFixed(2)));
    assert.ok(result.inrushKA <= dol.inrushKA);
  });

  it('accelerates more slowly with the reduced starting torque', () => {
    assert.ok(start({ starter_type: 'autotransformer', autotransformer_tap: 0.65 }).accelTime > dol.accelTime);
    assert.ok(start({ starter_type: 'soft_starter', initial_voltage_pu: 0.3, ramp_time_s: 10 }).accelTime > dol.accelTime);
    assert.ok(start({ starter_type: 'wye_delta', wye_delta_switch_time_s: 30 }).accelTime > dol.accelTime);
  });

  it('never sags more than direct-on-line, even against a breakaway load the reduced torque cannot turn', () => {
    const breakaway = { load_torque_curve: '0:40 10:20 100:60' };
    const full = start(breakaway);
    for (const props of [
      { starter_type: 'soft_starter', initial_voltage_pu: 0.3, ramp_time_s: 10 },
      { starter_type: 'autotransformer', autotransformer_tap: 0.5 },
      { starter_type: 'wye_delta', wye_delta_switch_time_s: 5 }
    ]) {
      const result = start({ ...breakaway, ...props });
      assert.ok(result.voltageSagPct <= full.voltageSagPct, `${props.starter_type}: ${result.voltageSagPct} <= ${full.voltageSagPct}`);
      assert.ok(result.inrushKA <= full.inrushKA, `${props.starter_type}: ${result.inrushKA} <= ${full.inrushKA}`);
    }
  });
});
