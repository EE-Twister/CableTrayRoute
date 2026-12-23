import assert from 'node:assert/strict';
import { it } from 'node:test';
import { chartNode } from '../src/components/chartKit.mjs';
import { readSketchField, sketchNode } from '../src/components/inputSketch.mjs';
import { findLayoutProblems } from '../src/components/svgLayoutCheck.mjs';
import { calculateMotorStartCase, normalizeMotorStartInput } from '../analysis/motorStartCalc.mjs';
import { impedanceFromFault, motorStartProfile } from '../analysis/motorStartProfile.mjs';
import { buildMotorStartProjectInputs } from '../analysis/motorStartProjectInputs.mjs';
import { describeStudyAnswer } from '../analysis/studyAnswers.mjs';
import '../analysis/answers/power.mjs';
import { startChartModel, startChartNote } from '../src/motor-start/motorDetail.mjs';
import { drawMotor, motorSketchFields } from '../src/motor-start/motorSketch.mjs';
import { STARTERS } from '../src/motor-start/motorTable.mjs';
import { convert } from '../src/units/unitTable.mjs';

const widths = [280, 320, 500, 640];
const criteria = { maxVoltageSagPct: 15, maxAccelerationTimeSec: 10 };
const motor = more => calculateMotorStartCase(normalizeMotorStartInput({ id: 'm', tag: 'P-1', hp: 100, voltage: 480, pf: 0.9, efficiency: 0.9, inrushMultiple: 6, thevenin_r: 0.01, thevenin_x: 0.05, inertia: 2.107, load_torque_curve: '0:0 100:0', ...more }), criteria);

it('draws the dip and the recovery with the study’s own numbers', () => {
  // 100 hp: FLA 110.8 A, start 664.7 A over 0.05099 ohm: 1.732 x 664.7 x 0.05099 / 480 = 12.2%.
  // Running takes 110.8 / 664.7 = 1/6 of it: 2.0%.
  // The time is the study's own, stepped with no load torque.
  const profile = motorStartProfile(motor({}));
  assert.equal(profile.seconds, motor({}).accelTime);
  assert.ok(Math.abs(profile.lowestPct - 87.8) < 0.05 && Math.abs(profile.runningPct - 97.96) < 0.05 && Math.abs(profile.seconds - 1.03) < 0.01);
  assert.equal(Math.min(...profile.points.map(point => point[1])), profile.lowestPct);
  const volts = profile.points.filter(([time]) => time >= 0).slice(1).map(point => point[1]);
  assert.ok(volts.every((value, index) => index === 0 || value >= volts[index - 1] - 1e-9), 'it only recovers');
  // A drive holds its limit: 1.1 x 110.8 A gives 2.24% through its 10 s ramp.
  const drive = motorStartProfile(motor({ starter_type: 'vfd' }));
  assert.ok(Math.abs(drive.lowestPct - 97.76) < 0.05);
  assert.equal(drive.seconds, 10);
  assert.equal(motorStartProfile({}), null);
  assert.equal(motorStartProfile(motor({ inertia: 9000 })).stalled, true);
  assert.match(startChartNote({ starterType: 'wye_delta' }), /can come at the change to delta/);
});

it('turns a fault current into ohms, and lb·ft² into kg·m²', () => {
  // 480 / (1.732 x 20000) = 0.013856 ohm; at X/R 3: R = 0.013856 / 3.1623 = 0.0043818.
  assert.deepEqual(impedanceFromFault({ volts: 480, faultKA: 20, xr: 3 }), { r: 0.0043818, x: 0.013145 });
  // 0.45359237 x 0.3048² = 0.0421401
  assert.ok(Math.abs(convert(50, 'lb-ft2', 'kg-m2') - 2.10701) < 1e-5);
});

it('draws every method at every width, with nothing, usual and extreme values', () => {
  const fields = motorSketchFields('tr');
  const values = given => Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, readSketchField(key, { ...field, input: undefined, value: given[key] })]));
  const given = { volts: '480', r: '0.0067213', x: '0.026885', setting: '0.65', hp: '100', inrush: '6', inertia: '50' };
  const huge = { volts: '13800', r: '12345.6789', x: '0.000012345', setting: '123456.789', hp: '99999.9', inrush: '1234.5', inertia: '123456789' };
  for (const width of widths) {
    for (const [type] of STARTERS) {
      for (const set of [given, huge, {}]) assert.deepEqual(findLayoutProblems(sketchNode({ title: 'x', draw: drawMotor, width }, values({ ...set, starter: type }))), [], `${type} at ${width} px`);
      const model = startChartModel(motor({ starter_type: type }), criteria);
      assert.deepEqual(findLayoutProblems(chartNode(model, { width })), [], `${type} chart at ${width} px`);
    }
    assert.deepEqual(findLayoutProblems(chartNode(startChartModel(motor({ thevenin_x: 0.4, inertia: 60 }), criteria), { width })), []);
    assert.deepEqual(findLayoutProblems(chartNode(startChartModel(motor({ thevenin_x: 0.0001, thevenin_r: 0, inertia: 0.05 }), criteria), { width })), []);
  }
});

it('takes the starter from the drawing and leaves the drive out of the list', () => {
  const component = (id, type, subtype, targets = [], more = {}) => ({ id, tag: id, type, subtype, connections: targets.map(target => ({ target })), ...more });
  const build = components => buildMotorStartProjectInputs({ oneLine: { sheets: [{ components }] }, equipment: [{ tag: 'VFD-1', type: 'vfd', hp: 50 }] }).motors.map(row => [row.tag, row.starter_type || '', row.startedBy || '']);
  const motorLoad = component('M-1', 'load', 'motor_load', [], { hp: 50 });
  assert.deepEqual(build([component('VFD-1', 'motor_controller', 'vfd', ['C-1']), component('C-1', 'cable', 'cable', ['M-1']), motorLoad]), [['M-1', 'vfd', 'VFD-1']], 'through its cable');
  assert.deepEqual(build([component('SS-1', 'motor_controller', 'soft_starter', ['M-1'], { props: { initial_voltage_pu: 0.4 } }), motorLoad]), [['M-1', 'soft_starter', 'SS-1']]);
  assert.deepEqual(build([component('VFD-1', 'motor_controller', 'vfd', ['MCC-1']), component('MCC-1', 'bus', 'mcc', ['M-1']), motorLoad]).map(([tag]) => tag), ['VFD-1', 'M-1'], 'past a bus it is not that motor’s starter');
  assert.equal(build([component('VFD-9', 'motor_controller', 'vfd')])[0][0], 'VFD-9', 'a drive with no motor drawn stays');
});

it('answers for a pass, a failure, a stalled motor and motors left out', () => {
  const say = (results, more = {}) => describeStudyAnswer('motorStart', { criteria, results, ...more });
  assert.equal(say([motor({})]).status, 'warn', '12.2 of 15% is near the limit');
  assert.equal(say([motor({ thevenin_x: 0.01 })]).status, 'pass');
  const partly = say([motor({ thevenin_x: 0.01 })], { notChecked: [{ label: 'P-2', reason: 'needs inertia' }] });
  assert.equal(partly.label, 'Partly checked');
  const failing = say([motor({ thevenin_x: 0.01 }), motor({ thevenin_x: 0.2, tag: 'P-9' })]);
  assert.equal(failing.status, 'fail');
  assert.match(failing.headline, /^1 motor of 2 misses a criterion\. The deepest voltage dip is 48\.\d%, P-9 started direct on line/);
  assert.match(say([motor({ inertia: 9000 })]).measures[1].note, /does not reach speed/);
  assert.equal(say([motor({ inertia: 9000 })], { criteria: { maxVoltageSagPct: 15, maxAccelerationTimeSec: 90 } }).status, 'fail', 'a stalled motor misses a limit above 60 s too');
  const untimed = say([motor({ thevenin_x: 0.01, load_torque_curve: '' })]);
  assert.deepEqual([untimed.status, untimed.label, untimed.measures[1].valueText], ['warn', 'Partly checked', 'Not checked']);
  assert.match(untimed.headline, /pulls the voltage down by \d\.\d%\. Its time to reach speed is not worked out\.$/);
  assert.match(say([motor({ thevenin_x: 0.01, load_torque_curve: '' }), motor({ thevenin_x: 0.01 })]).headline, /^No motor misses a criterion, but the time to reach speed is not worked out for 1 motor of 2\./);
  assert.equal(describeStudyAnswer('motorStart', { m1: { voltageSagPct: 3 } }).status, 'na', 'the results saved from the One-Line have another shape');
});
