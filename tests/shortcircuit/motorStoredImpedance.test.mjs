import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runShortCircuit } from '../../analysis/shortCircuit.mjs';
import { close, place, placeBus, placeUtility } from '../helpers/oneLinePlacementFixture.mjs';

// What the property dialog stores on Apply for 500 hp, 95% efficiency, 0.88 pf, 480 V: I = 536.7 A at full
// load, |Z| = 277.1 V / 536.7 A = 0.5164 ohm, R = Z x pf = 0.4544, X = Z x sin = 0.2453.
const RUNNING = { r: 0.4544, x: 0.2453 };

// 20 MVA, X/R 10 at 480 V: |Z| = 11.52 mohm, Y = 8.638 - j86.375 S.
// Motor: 500 x 0.746 / 0.95 / 0.88 = 446.2 kVA, X" = 1/6: |Z| = 0.48^2 / 0.4462 / 6 = 86.07 mohm at R/X 0.42,
//   Y = 4.499 - j10.712 S.
// Bus: 1.05 x 480 / sqrt3 x |13.137 - j97.087| = 290.98 V x 97.97 S = 28.51 kA.
const BUS_KA = 28.51;

const plant = (motorChange, starter = null) => {
  const motor = place('motor_load', 'M', { hp: 500, poles: 4 });
  motorChange(motor);
  const utility = placeUtility('U', 0.48, 20, ['B']);
  if (!starter) return [utility, placeBus('B', 0.48, ['M']), motor];
  const controller = place(starter, 'ST', { hp: 500 }, [{ target: 'MB', sourcePort: 1, targetPort: 0 }]);
  controller.impedance = { ...RUNNING };
  return [utility, placeBus('B', 0.48, ['ST']), controller, placeBus('MB', 0.48, ['M']), motor];
};
const applied = motor => { motor.impedance = { ...RUNNING }; };

describe('a motor saved from the property dialog still feeds a fault', () => {
  for (const [name, change] of [['as placed', () => {}], ['after Apply', applied]]) {
    it(`${name}: the bus and the motor terminals`, () => {
      const result = runShortCircuit(plant(change), { method: 'ANSI' });
      close(result.B.threePhaseKA, BUS_KA, 0.011, 'bus');
      // nothing between the bus and the motor, so its terminals see the same current
      close(result.M.threePhaseKA, BUS_KA, 0.011, 'motor terminals');
    });
  }

  it('leaves a motor out of the study without putting its running impedance in the path', () => {
    const result = runShortCircuit(plant(applied), { method: 'ANSI', motorContribution: 'off' });
    // 1.05 x 480 / sqrt3 / 11.52 mohm = 25.26 kA
    close(result.M.threePhaseKA, 25.26, 0.011, 'motor terminals');
  });

  for (const starter of ['soft_starter', 'fvnr_starter', 'combination_starter']) {
    it(`does not put the running impedance of a ${starter} in the path`, () => {
      const result = runShortCircuit(plant(applied, starter), { method: 'ANSI' });
      close(result.MB.threePhaseKA, BUS_KA, 0.011, 'load side of the starter');
      close(result.B.threePhaseKA, BUS_KA, 0.011, 'bus');
      assert.equal(result.B.threePhaseKA, runShortCircuit(plant(applied, starter), { method: 'ANSI', solver: 'network' }).B.threePhaseKA);
    });
  }
});
