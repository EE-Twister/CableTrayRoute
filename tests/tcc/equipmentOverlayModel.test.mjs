import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  DEFAULT_INRUSH_DURATION,
  buildCableCurve,
  buildMotorStartingCurve,
  buildTransformerDamageCurve,
  collectMotorOperatingData,
  computeTransformerInrush,
  inferVoltage,
  parseVoltageFieldValue,
  resolveMotorThermalLimit,
  resolveTransformerOperatingPoint
} from '../../analysis/tcc/equipmentOverlayModel.mjs';

const nearlyEqual = (actual, expected, tolerance = 1e-9) => {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `expected ${actual} to be within ${tolerance} of ${expected}`
  );
};

const transformer = {
  type: 'transformer',
  phases: 3,
  kva_hv: 1000,
  volts_hv: 12470,
  kva_lv: 1000,
  volts_lv: 480
};

const lvFullLoadAmps = 1000000 / (Math.sqrt(3) * 480);

console.log('TCC equipment overlay model');

{
  const operating = resolveTransformerOperatingPoint(transformer, 480, 3);
  assert.ok(operating);
  assert.equal(operating.side, 'LV');
  assert.equal(operating.volts, 480);
  assert.equal(operating.phases, 3);
  nearlyEqual(operating.fla, lvFullLoadAmps);

  const inrush = computeTransformerInrush(transformer, 480, 3);
  assert.ok(inrush);
  nearlyEqual(inrush.current, lvFullLoadAmps * 12);
  assert.equal(inrush.duration, DEFAULT_INRUSH_DURATION);
  assert.equal(inrush.multipleEstimated, true);
  assert.equal(inrush.durationEstimated, true);
  console.log('  ✓ selects the referenced transformer side and preserves default inrush semantics');
}

{
  // 1000 kVA, no impedance or connection entered: the thermal points of C57.109 only, and it says so.
  const damage = buildTransformerDamageCurve(transformer, 480, 3);
  assert.deepEqual(damage.curve.map(point => point.time), [2, 10, 30, 60, 300, 1800]);
  nearlyEqual(damage.curve[0].current, lvFullLoadAmps * 25);
  nearlyEqual(damage.curve.at(-1).current, lvFullLoadAmps * 2);
  assert.equal(damage.estimated, true);
  assert.match(damage.basis, /Category II.*percent Z/);

  // SKM example: 1000 kVA, 4160 V delta to wye grounded, liquid, 6%: 139 A full load, primary-side points
  // 161, 242, 383, 508, 911 A (2, 3, 4.75, 6.3, 11.3 x 139 x 0.58; here 0.577). Mechanical limit from
  // 0.7 / 0.06 = 11.67 x at 4.08 s to 1 / 0.06 = 16.67 x at 2 s.
  // https://skm.com/applicationguides11.html
  const example = buildTransformerDamageCurve({ type: 'transformer', kva: 1000, volts_primary: 4160, volts_secondary: 480, percent_z: 6, cooling: 'ONAN', vector_group: 'Dyn11', kva_primary: 1000, kva_secondary: 1000 }, 4160, 3);
  const fla = 1000000 / (Math.sqrt(3) * 4160);
  nearlyEqual(fla, 138.8, 0.05);
  const at = time => example.curve.filter(point => Math.abs(point.time - time) < 0.005).map(point => point.current);
  [[1800, 161], [300, 242], [60, 383], [30, 508], [10, 911]].forEach(([time, amps]) => nearlyEqual(at(time)[0], amps, amps * 0.007));
  nearlyEqual(at(4.08)[0], fla * 0.57735 * 11.6667, 0.1);
  nearlyEqual(example.curve[0].current, fla * 0.57735 * 16.6667, 0.1);
  assert.equal(example.curve[0].time, 2);
  assert.match(example.basis, /58%/);
  // Resistance grounded: no shift.
  const hrg = buildTransformerDamageCurve({ kva_primary: 1000, volts_primary: 4160, percent_z: 6, primary_connection: 'Delta', secondary_connection: 'Wye (Grounded)', neutral_grounding: { secondary: 'high resistance' } }, 4160, 3);
  nearlyEqual(hrg.curve.at(-1).current, fla * 2, 0.01);
  console.log('  ✓ transformer damage curve follows C57.109 category, impedance and connection');
}

{
  const cable = buildCableCurve({
    conductors: '3 x #2 AWG',
    parallel_count: 2,
    conductor_material: 'copper',
    insulation_type: 'XHHW-2',
    insulation_rating: 90,
    ampacity: 230
  }, 3);
  assert.ok(cable);
  assert.equal(cable.curve.length, 13);
  assert.equal(cable.conductorsPerPhase, 1);
  assert.equal(cable.parallel, 2);
  assert.equal(cable.ampacity, 230);
  assert.equal(cable.materialEstimated, false);
  assert.equal(cable.insulationEstimated, false);

  const oneSecondPoint = cable.curve.find(point => point.time === 1);
  const independentlyCalculatedCurrent = Math.sqrt(0.0297 * Math.log10(484 / 324)) * 66360 * 2; // ICEA P-32-382, 90 to 250 °C, two #2 AWG: 9,550 A
  nearlyEqual(oneSecondPoint.current, independentlyCalculatedCurrent, 1e-6);
  nearlyEqual(oneSecondPoint.current, 9550, 1);
  cable.curve.forEach((point, index) => {
    if (!index) return;
    assert.ok(point.current < cable.curve[index - 1].current);
  });
  console.log('  ✓ preserves the cable I²t curve units and parallel-conductor scaling');
}

{
  const motor = {
    phases: 3,
    voltage: 480,
    hp: 100,
    power_factor: 0.85,
    efficiency: 90,
    locked_rotor_multiple: 6,
    starting_time_s: 5,
    stall_time_s: 10,
    service_factor: 1.15
  };
  const base = collectMotorOperatingData(motor, 480, 3);
  assert.ok(base);
  const expectedFla = (100 * 746) / (Math.sqrt(3) * 480 * 0.85 * 0.9);
  nearlyEqual(base.fla, expectedFla);
  nearlyEqual(base.lockedRotor, expectedFla * 6);
  assert.equal(base.startTime, 5);

  const startCurve = buildMotorStartingCurve({
    fla: base.fla,
    lockedRotor: base.lockedRotor,
    startTime: base.startTime
  });
  [1, 5, 5.005, 5.5055].forEach((expected, index) => {
    nearlyEqual(startCurve[index].time, expected, 1e-12);
  });
  assert.deepEqual(startCurve.map(point => point.current), [base.lockedRotor, base.lockedRotor, base.fla, base.fla]);

  const thermal = resolveMotorThermalLimit(motor, 480, 3, base);
  assert.ok(thermal);
  nearlyEqual(thermal.continuousCurrent, expectedFla * 1.15);
  assert.equal(thermal.stallTime, 10);
  thermal.curve.forEach((point, index) => {
    if (!index) return;
    assert.ok(point.time > thermal.curve[index - 1].time);
    assert.ok(point.current <= thermal.curve[index - 1].current);
  });
  console.log('  ✓ preserves motor FLA, starting, and thermal-limit calculations');
}

{
  assert.equal(parseVoltageFieldValue(13.8, 'baseKV'), 13800);
  assert.equal(parseVoltageFieldValue('13.8 kV', 'baseKV'), 13800);
  assert.equal(parseVoltageFieldValue('480 V', 'baseKV'), 480);
  assert.equal(inferVoltage({ props: { baseKV: '13.8 kV' } }), 13800);
  assert.equal(resolveTransformerOperatingPoint({}, 480, 3), null);
  assert.equal(buildCableCurve({ conductor_size: 'unknown' }), null);
  assert.equal(collectMotorOperatingData({ voltage: 480 }, 480, 3), null);
  console.log('  ✓ preserves unit parsing and withholds incomplete overlay results');
}

{
  // ICEA P-32-382 with A in circular mils, 4/0 AWG = 211,600:
  //   XLPE, 90 to 250 °C: copper sqrt(0.0297 log10(484/324)) = 0.071952 x 211600 = 15,225 A for 1 s;
  //                       aluminum sqrt(0.0125 log10(478/318)) = 0.047037 x 211600 = 9,953 A
  //   THWN, 75 to 150 °C: copper sqrt(0.0297 log10(384/309)) = 0.052942 x 211600 = 11,203 A (was 12,653)
  //                       aluminum sqrt(0.0125 log10(378/303)) = 0.034648 x 211600 = 7,332 A (was 9,328)
  //   THHN, 90 to 150 °C: copper sqrt(0.0297 log10(384/324)) = 0.046814 x 211600 = 9,906 A (was 15,333)
  const at1s = cable => buildCableCurve({ conductor_size: '4/0 AWG', ...cable }, 3).curve.find(point => point.time === 1).current;
  nearlyEqual(at1s({ conductor_material: 'copper', insulation_type: 'XLPE' }), 15225, 1);
  nearlyEqual(at1s({ conductor_material: 'aluminum', insulation_type: 'XHHW-2' }), 9953, 1);
  nearlyEqual(at1s({ conductor_material: 'copper', insulation_type: 'THWN', insulation_rating: 75 }), 11203, 1);
  nearlyEqual(at1s({ conductor_material: 'aluminum', insulation_type: 'THWN', insulation_rating: 75 }), 7332, 1);
  nearlyEqual(at1s({ conductor_material: 'copper', insulation_type: 'THHN', insulation_rating: 90 }), 9906, 1);
  const unknown = buildCableCurve({ conductor_size: '4/0 AWG', insulation_rating: 90 }, 3);
  assert.equal(unknown.insulationEstimated, true, 'a temperature rating alone does not say what the insulation is');
  nearlyEqual(unknown.curve.find(point => point.time === 1).current, 9906, 1);
  assert.match(unknown.damageBasis, /thermoplastic assumed/);
  console.log('  ✓ cable damage curve follows ICEA P-32-382 by insulation type');
}

{
  const source = await readFile(new URL('../../analysis/tcc/equipmentOverlayModel.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /\b(?:document|window|HTMLElement|HTMLCanvasElement|d3)\b/);
  console.log('  ✓ remains independent of browser and chart APIs');
}

{
  // Two phases is single-phase line to line: 25 kVA at 240 V is 104.2 A, not 25000 / (root3 x 240) = 60.1 A.
  const transformer = resolveTransformerOperatingPoint({ type: 'transformer', kva: 25, volts_secondary: 240, phases: 'A,B' });
  nearlyEqual(transformer.fla, 25000 / 240, 1e-6);
  const byPower = collectMotorOperatingData({ kw: 10, voltage: 240, pf: 1, efficiency: 1, phases: 2 }, 240);
  nearlyEqual(byPower.fla, 10000 / 240, 1e-6);
  const byHorsepower = collectMotorOperatingData({ hp: 5, voltage: 240, pf: 1, efficiency: 1, phases: 'A,B' }, 240);
  nearlyEqual(byHorsepower.fla, 5 * 746 / 240, 1e-6);
  const threePhase = resolveTransformerOperatingPoint({ type: 'transformer', kva: 25, volts_secondary: 240, phases: 3 });
  nearlyEqual(threePhase.fla, 25000 / (Math.sqrt(3) * 240), 1e-6);
  console.log('  ✓ two-phase equipment uses single-phase full-load current');
}
