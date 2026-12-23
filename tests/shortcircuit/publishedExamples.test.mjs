// Published short-circuit examples, entered the way they are drawn.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { runShortCircuit } from '../../analysis/shortCircuit.mjs';

const part = (id, type, fields) => ({ id, type, ...fields });
/** Each wire is [target, sourcePort, targetPort]. */
const wires = (...list) => list.map(([target, sourcePort, targetPort]) => ({ target, ...(sourcePort === undefined ? {} : { sourcePort }), ...(targetPort === undefined ? {} : { targetPort }) }));
const bus = (id, kv, ...to) => part(id, 'bus', { subtype: 'Bus', baseKV: kv, kV: kv, prefault_voltage: kv, connections: wires(...to) });
const utility = (id, kv, mva, to) => part(id, 'utility_source', { subtype: 'utility', baseKV: kv, volts: kv * 1000, thevenin_mva: mva, xr_ratio: 10, connections: wires([to, 0, 0]) });
const line = (id, r, x, to) => part(id, 'cable', { subtype: 'cable', impedance: { r, x }, connections: wires([to]) });
const twoWinding = (id, kva, z, primary, secondary, to, xr = 8) => part(id, 'transformer', {
  subtype: 'two_winding', kva, percent_z: z, volts_primary: primary, volts_secondary: secondary, xr_ratio: xr, connections: wires([to, 1, 0])
});
const cable = (id, size, feet, sets, raceway, to) => part(id, 'cable', {
  subtype: 'cable', conductor_size: size, conductor_material: 'Copper', raceway_material: raceway, length_ft: feet, parallel_count: sets, connections: wires([to])
});
const run = (components, options = {}) => runShortCircuit(components, { tccSettings: null, ...options });
const near = (actual, expected, percent, message) => assert.ok(Math.abs(actual / expected - 1) * 100 <= percent, `${message}: ${actual} against ${expected}`);

// IEC TR 60909-4, Example 4: two network feeders, two power stations, three-winding transformers rated
// 400/120/30 kV on 380 and 110 kV networks, a generator and three motors. Inputs and results as given in
// pandapower's test of the example (https://github.com/e2nIEE/pandapower/blob/develop/test/shortcircuit/test_iec60909_4.py);
// ETAP publishes the same results (https://etap.com/products/quality-assurance/qa-verification-validation-cases).
function iecExample4() {
  const threeWinding = (id, kv, kva, percent, xr, ...to) => part(id, 'transformer', {
    subtype: 'three_winding', volts_hv: kv[0] * 1000, volts_lv: kv[1] * 1000, volts_tv: kv[2] * 1000,
    kva_hv: kva[0], kva_lv: kva[1], kva_tv: kva[2],
    z_hv_lv_percent: percent[0], z_hv_tv_percent: percent[1], z_lv_tv_percent: percent[2], xr_ratio: xr, connections: wires(...to)
  });
  const generator = (id, kv, mva, x, r, pf, to) => part(id, 'generator', {
    subtype: 'synchronous', rated_kv: kv, volts: kv * 1000, baseKV: kv, rated_mva: mva, xdpp_pu: x, pf, xr_ratio: (x * kv * kv / mva) / r, connections: wires([to, 0, 0])
  });
  const motor = (id, kw, pf, efficiency, start, poles) => part(id, 'motor_load', { subtype: 'motor_load', volts: 10000, baseKV: 10, kw, pf, efficiency, lr_current_pu: start, poles });
  const level = (kv, ka) => Math.sqrt(3) * kv * ka;
  return [
    utility('Q1', 380, level(380, 38), 'B1'), utility('Q2', 110, level(110, 16), 'B5'),
    bus('B1', 380, ['T3', 0, 0], ['T4', 0, 0]),
    threeWinding('T3', [400, 120, 30], [350000, 350000, 50000], [21, 10, 7], 80.8, ['B2', 1, 0]),
    threeWinding('T4', [400, 120, 30], [350000, 350000, 50000], [21, 10, 7], 80.8, ['B2', 1, 0], ['B8', 2, 0]),
    bus('B2', 110, ['L1'], ['L3a'], ['L3b']), line('L1', 2.4, 7.8, 'B3'), line('L3a', 0.6, 1.95, 'B5'), line('L3b', 0.6, 1.95, 'B5'),
    bus('B3', 110, ['L2']), line('L2', 1.2, 3.9, 'B4'), bus('B4', 110),
    bus('B5', 110, ['L4'], ['L5'], ['T5', 0, 0], ['T6', 0, 0]), line('L4', 0.96, 3.88, 'B3'), line('L5', 1.8, 5.79, 'B4'),
    threeWinding('T5', [115, 10.5, 10.5], [31500, 31500, 31500], [12, 12, 12], 23.98, ['B6', 1, 0]),
    threeWinding('T6', [115, 10.5, 10.5], [31500, 31500, 31500], [12, 12, 12], 23.98, ['B6', 1, 0]),
    bus('B6', 10, ['L6'], ['G3']), { ...generator('G3', 10.5, 10, 0.1, 0.018, 0.8, 'B6'), connections: [] },
    line('L6', 0.082, 0.086, 'B7'), bus('B7', 10, ['M1'], ['M2'], ['M3']), bus('B8', 30),
    generator('G1', 21, 150, 0.14, 0.002, 0.85, 'TS1'), twoWinding('TS1', 150000, 16, 21000, 115000, 'B4', 31.98),
    generator('G2', 10.5, 100, 0.16, 0.005, 0.9, 'TS2'), twoWinding('TS2', 100000, 12, 10500, 120000, 'B3', 23.98),
    motor('M1', 5000, 0.88, 0.975, 5, 4), motor('M2', 2000, 0.89, 0.968, 5.2, 2), motor('M3', 2000, 0.89, 0.968, 5.2, 2)
  ];
}

describe('IEC TR 60909-4, Example 4', () => {
  const published = {
    B1: [40.6447, 100.568], B2: [31.7831, 80.608], B3: [19.673, 45.811], B4: [16.2277, 36.843],
    B5: [33.1894, 83.403], B6: [37.5629, 98.143], B7: [25.5895, 51.69], B8: [13.5778, 36.923]
  };
  const results = run(iecExample4(), { method: 'IEC', frequencyHz: 50 });

  // The power stations take K_G and K_T here, not the standard's one factor K_S for the unit: 1.2 % at B3.
  for (const [id, [initial, peak]] of Object.entries(published)) {
    it(`${id}: initial and peak current within 1.3 %`, () => {
      near(results[id].threePhaseKA, initial, 1.3, 'I"k');
      near(results[id].ip, peak, 1.3, 'ip');
      assert.doesNotMatch(`${results[id].warnings || ''}`, /Solved radially/);
    });
  }
});

describe('transformers rated away from the network voltage', () => {
  const plant = second => [
    utility('U', 13.8, 500, 'MV'), bus('MV', 13.8, ['T1', 0, 0], ['T2', 0, 0]),
    twoWinding('T1', 1500, 5.75, 13800, 480, 'LV'), twoWinding('T2', 1500, 5.75, second, 480, 'LV'), bus('LV', 0.48)
  ];

  it('two in parallel both feed the fault', () => {
    const alike = run(plant(13800), { method: 'ANSI' }).LV.threePhaseKA;
    near(alike, 59.67, 0.1, 'alike');
    for (const primary of [13200, 12470, 14400]) {
      const { LV } = run(plant(primary), { method: 'ANSI' });
      near(LV.threePhaseKA, alike, 1.2, `${primary} V`);
      assert.doesNotMatch(`${LV.warnings || ''}`, /Solved radially/);
    }
  });

  it('gives a tree the same result as the radial walk, and shares that add to one', () => {
    const tree = [utility('U', 13.8, 500, 'MV'), bus('MV', 13.8, ['T1', 0, 0]), twoWinding('T1', 1500, 5.75, 13200, 480, 'LV'), bus('LV', 0.48, ['C']), line('C', 0.002, 0.003, 'E'), bus('E', 0.48)];
    const walked = run(tree, { method: 'ANSI', solver: 'radial' });
    const solved = run(tree, { method: 'ANSI', solver: 'network' });
    for (const id of ['MV', 'LV', 'E']) assert.equal(solved[id].threePhaseKA, walked[id].threePhaseKA, id);
  });

  it('keeps the motors', () => {
    const motor = part('M', 'motor_load', { subtype: 'motor_load', volts: 460, baseKV: 0.48, hp: 600, pf: 0.85, efficiency: 0.93, lr_current_pu: 6 });
    const plantWith = primary => run([utility('U', 13.8, 500, 'MV'), bus('MV', 13.8, ['T1', 0, 0]), twoWinding('T1', 1500, 5.75, primary, 480, 'LV'), bus('LV', 0.48, ['M']), motor], { method: 'ANSI' }).LV.threePhaseKA;
    near(plantWith(13200), plantWith(13800), 1, '13.2 kV unit on 13.8 kV');
  });

  it('still refuses a voltage that can only be a mistake', () => {
    assert.match(run(plant(4160), { method: 'ANSI' }).LV.requiredInputs.join(' '), /winding rated 4\.16 kV where the network is at 13\.8 kV/);
  });
});

describe('IEC 60909 maximum current', () => {
  it('a fault at the utility is what the utility states (Z_Q = c Un² / S)', () => {
    const { B } = run([utility('U', 13.8, 500, 'B'), bus('B', 13.8)], { method: 'IEC' });
    near(B.threePhaseKA, 500 / (Math.sqrt(3) * 13.8), 0.1, 'I"k');
  });

  it('takes a Table 9 cable at 20 °C, and an ANSI minimum keeps 75 °C', () => {
    // #6 copper in steel, 150 ft: NEC Table 9 gives 0.49 ohm per 1000 ft at 75 °C, so 0.0735 ohm; at 20 °C
    // 0.0735 / (1 + 0.004 x 55) = 0.06025 ohm (IEC 60909-0: R = R20 (1 + 0.004 (T - 20))).
    // The minimum is at the end of the fault, 250 °C for this insulation: 0.06025 x (1 + 0.004 x 230) = 0.1157 ohm.
    const plant = [utility('U', 13.8, 500, 'MV'), bus('MV', 13.8, ['T', 0, 0]), twoWinding('T', 1000, 5.75, 13800, 480, 'LV'), bus('LV', 0.48, ['C']), cable('C', '#6 AWG', 150, 1, 'steel', 'E'), bus('E', 0.48)];
    const conductor = options => run(plant, options).E.impedanceProvenance.segments.find(segment => segment.tag === 'C');
    near(conductor({ method: 'IEC' }).rOhm, 0.06025, 0.1, 'IEC maximum');
    near(conductor({ method: 'IEC', cMode: 'min' }).rOhm, 0.1157, 0.1, 'IEC minimum');
    near(conductor({ method: 'ANSI' }).rOhm, 0.06025, 0.1, 'ANSI maximum');
    near(conductor({ method: 'ANSI', cMode: 'min' }).rOhm, 0.0735, 0.1, 'ANSI minimum');
  });
});

// Schneider Electric Cahier technique 158, section 2.4: 20 kV network, 2 km line, two 1000 kVA transformers,
// 410 V busbars and two cable links. The publication takes the voltage without a factor, so v_factor is 1.
describe('Schneider Cahier technique 158, impedance method', () => {
  it('matches the four fault points without motors', () => {
    const flat = (id, kv, ...to) => ({ ...bus(id, kv, ...to), v_factor: 1 });
    const results = run([
      { ...utility('U', 20, 500, 'OHL'), xr_ratio: 4.9 }, line('OHL', 0.72, 0.8, 'A'), flat('A', 20, ['T1', 0, 0], ['T2', 0, 0]),
      twoWinding('T1', 1000, 5, 20000, 410, 'BB', 5), twoWinding('T2', 1000, 5, 20000, 410, 'BB', 5),
      line('BB', 0.0002, 0.00165, 'B'), flat('B', 0.41, ['L1']), line('L1', 0.0024, 0.01215, 'C'), flat('C', 0.41, ['L2']), line('L2', 0.0192, 0.0027, 'D'), flat('D', 0.41)
    ], { method: 'ANSI' });
    near(results.A.threePhaseKA, 6.415, 0.8, 'A');
    near(results.B.threePhaseKA, 35.758, 0.8, 'B');
    near(results.C.threePhaseKA, 12.459, 0.8, 'C');
    near(results.D.threePhaseKA, 7.534, 0.8, 'D');
  });
});
