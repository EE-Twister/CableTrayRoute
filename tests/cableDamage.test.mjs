/**
 * C17: one ICEA P-32-382 damage limit, by insulation type, for the TCC and Equipment Evaluation.
 *
 * Published check (Eaton Bussmann, 10 AWG copper, 75 to 150 °C): 301,994 A²s.
 * Hand: 10380² x 0.0297 x log10(384 / 309) = 107,744,400 x 0.0028029 = 301,994.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CMIL_TO_MM2, cableDamageConstant, iceaDamageConstant } from '../analysis/cableDamage.mjs';
import { evaluateEquipment } from '../analysis/equipmentEvaluation.mjs';
import { buildCableCurve } from '../analysis/tcc/equipmentOverlayModel.mjs';

const near = (actual, expected, tolerance) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} vs ${expected}`);

it('matches the published 10 AWG value', () => {
  near((iceaDamageConstant('copper', 75, 150) * 10380 * CMIL_TO_MM2) ** 2, 301994, 1);
});

it('matches hand values where the limit is higher than the one used before', () => {
  // k = sqrt(C log10((T2 + t0) / (T1 + t0))) / 0.000506707 mm² per circular mil
  // copper 90 to 250 °C:   sqrt(0.0297 x 0.174300) = 0.071949 -> 142.0 (Equipment Evaluation used 135 for XLPE)
  // aluminum 90 to 250 °C: sqrt(0.0125 x 0.177001) = 0.047037 -> 92.8 (it used 87)
  // copper 60 to 150 °C:   sqrt(0.0297 x 0.115984) = 0.058692 -> 115.8 (the TCC used 103)
  // aluminum 60 to 150 °C: sqrt(0.0125 x 0.118099) = 0.038422 -> 75.8 (the TCC used 75)
  near(iceaDamageConstant('copper', 90, 250), 142.0, 0.05);
  near(iceaDamageConstant('aluminum', 90, 250), 92.8, 0.05);
  near(iceaDamageConstant('copper', 60, 150), 115.8, 0.05);
  near(iceaDamageConstant('aluminum', 60, 150), 75.8, 0.05);
});

it('reads the final temperature from the insulation type, not from its rating', () => {
  const limits = (insulation_type, insulation_rating) => {
    const { initialC, finalC } = cableDamageConstant({ insulation_type, insulation_rating });
    return [initialC, finalC];
  };
  assert.deepEqual(limits('THHN'), [90, 150]);
  assert.deepEqual(limits('THHN/THWN-2', '90'), [90, 150]);
  assert.deepEqual(limits('THWN'), [75, 150]);
  assert.deepEqual(limits('PVC'), [75, 150]);
  assert.deepEqual(limits('TW'), [60, 150]);
  assert.deepEqual(limits('XHHW-2'), [90, 250]);
  assert.deepEqual(limits('VFD Cable XLPE'), [90, 250]);
  assert.deepEqual(limits('EPR'), [90, 250]);
  assert.deepEqual(limits('RHW'), [75, 200]);
  assert.deepEqual(limits('LSZH'), [90, 150]);
  assert.equal(cableDamageConstant({ insulation_type: 'LSZH' }).insulationAssumed, true);
  assert.equal(cableDamageConstant({ insulation_type: 'THHN' }).insulationAssumed, false);
});

it('gives both pages the same limit', () => {
  // 4/0 copper THHN at 20 kA for 0.3 s: needs 20000 x sqrt(0.3) / 92.39 = 118.6 mm² and has 107.2, so it
  // fails. With the 135 used before for every type but PVC it needed 81.1 mm² and passed.
  const props = { size_awg_kcmil: '4/0 AWG', material: 'copper', insulation_type: 'THHN' };
  const studies = { shortCircuit: { C: { threePhaseKA: 20 } }, arcFlash: { C: { clearingTime: 0.3, calculationInputs: { clearingTimeSource: 'protective-device-total-clearing-curve' } } } };
  const thermal = evaluateEquipment([{ id: 'C', type: 'cable', props }], [], studies)[0].checks.thermal;
  assert.equal(thermal.status, 'fail');
  assert.equal(thermal.minMm2, 118.6);
  const curve = buildCableCurve(props, 3).curve;
  const at200ms = curve.find(point => point.time === 0.2).current;
  near(at200ms * Math.sqrt(0.2), thermal.k * 107.2, 20);
  const unknown = evaluateEquipment([{ id: 'C', type: 'cable', props: { ...props, insulation_type: '' } }], [], studies)[0].checks.thermal;
  assert.match(unknown.note, /150 °C/);
});

describe('metal named in the size text', () => {
  it("reads '3-#2 AL' as aluminum when no material is entered", () => {
    // ICEA aluminum, thermoplastic 90 to 150 °C: sqrt(0.0125 log10(378/318)) / 5.067e-4 = 60.4
    const named = cableDamageConstant({ conductor_size: '3-#2 AL', insulation_type: 'THHN' });
    assert.equal(named.metal, 'aluminum');
    assert.equal(named.metalAssumed, false);
    assert.ok(Math.abs(named.k - 60.4) < 0.5, String(named.k));
    assert.equal(cableDamageConstant({ conductor_size: '#2', insulation_type: 'THHN' }).metalAssumed, true);
  });
});
