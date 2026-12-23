// A rating of "75 kW" was read as 75 hp. 75 / 0.746 = 100.54 hp, the same motor as "100 HP" to a rounding.
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { normalizeMotorStartInput, ratedHorsepower, runMotorStart } from '../analysis/motorStartCalc.mjs';

it('reads the unit of a motor rating', () => {
  for (const [rating, hp] of [['75 kW', 100.54], ['75kw', 100.54], ['1.2 MW', 1608.58], ['750 W', 1.01], ['50 HP', 50], ['1,250 hp', 1250], ['100 hp / 75 kW', 100], ['75', 75], [60, 60], ['', 0], [undefined, 0]]) {
    assert.equal(ratedHorsepower(rating), hp, `${rating}`);
  }
  assert.equal(normalizeMotorStartInput({ rating: '75 kW' }).hp, 100.54);
});

it('gives a kW-rated motor its own starting current in the One-Line study', () => {
  // 75 kW / (sqrt(3) x 480 V x 0.9 x 0.9) = 111.4 A, times 6 = 668 A. It was 499 A.
  const run = rating => runMotorStart({ oneLine: { sheets: [{ components: [{ id: 'M', type: 'motor', rating, voltage: 480, thevenin_x: 0.01 }] }] } }).M;
  assert.equal(run('75 kW').inrushKA, 0.67);
  assert.equal(run('100.54 hp').inrushKA, 0.67);
});
