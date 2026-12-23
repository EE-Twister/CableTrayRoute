// The One-Line motor start worked out the dip as x(1 - x), one half-finished step of the voltage calculation, so it
// shrank as the supply got weaker and read 0% when the starting kVA equalled the short-circuit kVA. A starting motor is
// a fixed impedance: the voltage left is 1 / (1 + x), x being starting kVA over short-circuit kVA.
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { runMotorStart, startingDipPu } from '../analysis/motorStartCalc.mjs';

const start = motor => runMotorStart({ oneLine: { sheets: [{ components: [{ id: 'M', type: 'motor', ...motor }] }] } }).M;
const near = (actual, expected, tolerance) => assert.ok(Math.abs(actual - expected) <= tolerance, `expected ${expected}, got ${actual}`);

it('gives the dip of a published 500 hp example', () => {
  // https://www.cedengineering.com/userfiles/Introduction%20to%20Motor%20Starting%20Analysis-R1.pdf : 500 hp, 2475 kVA start on
  // 35,000 kVA, 105% before the start, 98.07% at the motor. 1 - 98.07 / 105 = 6.60%.
  near(startingDipPu(2475 / 35000) * 100, (1 - 98.07 / 105) * 100, 0.01);
  // The same through the study. At 460 V: Z = 460^2 / 35e6 = 0.0060457 ohm, and the multiple that draws 2475 kVA is
  // 2475 x 0.9 x 0.9 / (500 x 0.746) = 5.3747.
  near(start({ hp: 500, voltage: 460, pf: 0.9, efficiency: 0.9, lr_current_pu: 5.3747, thevenin_x: 0.0060457 }).voltageSagPct, 6.60, 0.01);
});

it('deepens as the supply gets weaker', () => {
  // 100 hp, 480 V, 6 x 110.8 A = 664.7 A. x = sqrt(3) x 664.7 x Z / 480, so Z = 0.41693 x ohm.
  const amps = 6 * 74600 / (Math.sqrt(3) * 480 * 0.9 * 0.9);
  const dips = [0.05, 0.1765, 0.5, 0.8, 1, 1.2].map(x => start({ hp: 100, voltage: 480, thevenin_x: x * 480 / (Math.sqrt(3) * amps) }).voltageSagPct);
  [4.76, 15.0, 33.33, 44.44, 50, 54.55].forEach((expected, index) => near(dips[index], expected, 0.02));
});

it('uses the angle between the supply and the motor when a starting power factor is entered', () => {
  // Motor 1 pu at power factor 0.32 is 0.32 + j0.9474. A supply of 0.2 pu, all resistance, gives |0.52 + j0.9474| = 1.0807,
  // so the dip is 1 - 1 / 1.0807 = 7.47%. In line it would be 0.2 / 1.2 = 16.67%.
  near(startingDipPu(0.2, { theveninR: 1, theveninX: 0, startingPowerFactor: 0.32 }) * 100, 7.47, 0.01);
  near(startingDipPu(0.2, { theveninR: 1, theveninX: 0 }) * 100, 16.67, 0.01);
  const weak = { hp: 100, voltage: 480, thevenin_r: 0.05, thevenin_x: 0.05 };
  assert.ok(start({ ...weak, starting_pf: 0.3 }).voltageSagPct < start(weak).voltageSagPct);
});

it('holds a soft starter at its current limit on a weak supply', () => {
  // 3 x 110.8 A = 332.4 A over 0.2 ohm: sqrt(3) x 332.4 x 0.2 / 480 = 23.99%. The starter keeps that current as the supply sags.
  near(start({ hp: 100, voltage: 480, thevenin_x: 0.2, starter_type: 'soft_starter', current_limit_pu: 3 }).voltageSagPct, 23.99, 0.02);
});
