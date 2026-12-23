// Capacitors, reactors, transformers rated away from the bus voltage, motor symbols, very small loads and
// line-to-line loads, on drawings as the One-Line stores them.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { place, placeBus, placeTransformer, placeUtility } from '../helpers/oneLinePlacementFixture.mjs';
// The utilities here have no fault level, so they hold their bus at 1.0 pu; gridAndGenerators.test.mjs has the ones that do.

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const { buildLoadFlowModel } = await import('../../analysis/loadFlowModel.js');
const { runLoadFlow } = await import('../../analysis/loadFlow.js');
const { buildVoltageStabilityProjectInputs } = await import('../../analysis/advancedStudyProjectInputs.mjs');

const near = (actual, expected, tolerance, message) => assert.ok(Math.abs(actual - expected) <= tolerance, `${message}: expected ${expected}, got ${actual}`);
const wire = (target, sourcePort = 0, targetPort = 0) => ({ target, sourcePort, targetPort });
const load = (id, kw, kvar, props = {}) => place('static_load', id, { load: { kw, kvar }, ...props });
const drawing = components => ({ sheets: [{ name: 'S', components }] });
function solve(components, options = {}) {
  const model = buildLoadFlowModel(drawing(components));
  const result = runLoadFlow(model, { maxIterations: 60, ...options });
  assert.equal(result.converged, true);
  return { model, result, bus: (id, phase) => result.buses.find(bus => (bus.id === id || bus.label === id) && bus.phase === phase) };
}
const says = (result, pattern) => result.warnings.some(text => pattern.test(text));

describe('capacitor and reactor symbols', () => {
  // Chapman, Electric Machinery and Power System Fundamentals, problem 2-23, solved at
  // https://www.site.uottawa.ca/~rhabash/ELG3311P223.pdf. Its per-unit loads are 1.681 + j1.261 and -j3.5.
  const chapman = closed => {
    let v = 1;
    let solved;
    // The load is an impedance, so its kW and kvar are worked out again at the solved voltage.
    for (let step = 0; step < 40; step += 1) {
      const y = (v * v * 1000) / (1.681 ** 2 + 1.261 ** 2);
      solved = solve([
        placeUtility('G', 0.48, null, [wire('B1')]),
        placeBus('B1', 0.48, [wire('T1', 1, 0)]),
        placeTransformer('T1', { kva: 1000, z: Math.hypot(1, 4), xr: 4, primaryKV: 0.48, secondaryKV: 13.8 }, 'LINE'),
        place('cable', 'LINE', { length_ft: 1000, r_ohm_per_kft: 1.5, x_ohm_per_kft: 10 }, [wire('T2', 1, 0)]),
        placeTransformer('T2', { kva: 500, z: Math.hypot(2, 8.5), xr: 4.25, primaryKV: 13.8, secondaryKV: 0.48 }, 'B2'),
        placeBus('B2', 0.48, [wire('L'), wire('SW', 1, 0)]),
        load('L', 1.681 * y, 1.261 * y),
        place('single_throw', 'SW', { state: closed ? 'closed' : 'open' }, [wire('CAP', 1, 0)]),
        place('shunt_capacitor_bank', 'CAP', { rated_kvar: 1000 / 3.5, rated_kv: 0.48 })
      ]);
      v = solved.bus('B2').Vm;
    }
    const source = solved.result.sources.find(item => item.id === 'B1');
    return { volts: v * 480, kw: source.Pg, kvar: source.Qg, lineLoss: solved.result.losses.branches.find(item => item.componentId === 'LINE').P, ...solved };
  };

  it('matches the published problem with the capacitor switched on and off', () => {
    const open = chapman(false);
    near(open.volts, 436, 0.5, 'load volts, open');
    near(open.kw, 325, 0.5, 'generator kW, open');
    near(open.kvar, 285, 0.5, 'generator kvar, open');
    near(open.lineLoss, 1.47, 0.01, 'line loss, open');
    const closed = chapman(true);
    near(closed.volts, 468, 1, 'load volts, closed');
    near(closed.kw, 369, 0.5, 'generator kW, closed');
    near(closed.kvar, 36, 0.5, 'generator kvar, closed');
    near(closed.lineLoss, 1.08, 0.01, 'line loss, closed');
    // Its kvar follow V²: 285.7 x 0.974².
    near(closed.bus('B2').shuntKvar, (1000 / 3.5) * closed.bus('B2').Vm ** 2, 1e-6, 'capacitor kvar');
    near(closed.result.summary.totalShuntKVAR, closed.bus('B2').shuntKvar, 1e-9, 'total');
  });

  const onBus = (extra, busWires, options) => solve([
    placeUtility('U', 13.8, null, [wire('HV')]), placeBus('HV', 13.8, [wire('T', 1, 0)]),
    placeTransformer('T', { kva: 1500, z: 5.75, xr: 8, primaryKV: 13.8, secondaryKV: 0.48 }, 'LV'),
    placeBus('LV', 0.48, [wire('L'), ...busWires]), load('L', 1000, 619.7), ...extra
  ], options);
  const shunt = (subtype, props = {}) => place(subtype, 'SH', { rated_kvar: 300, rated_kv: 0.48, ...props });

  it('counts a bank behind a cable at the end of the cable, and one with no wire not at all', () => {
    const behind = onBus([place('cable', 'C', { length_ft: 50 }, [wire('SH', 1, 0)]), shunt('shunt_capacitor_bank')], [wire('C')]);
    const at = behind.bus('SH terminals');
    near(at.shuntKvar, 300 * at.Vm ** 2, 1e-6, 'kvar at the terminals');
    assert.ok(at.Vm > behind.bus('LV').Vm, 'the voltage rises along the cable');
    assert.equal(onBus([shunt('shunt_capacitor_bank')], []).result.summary.totalShuntKVAR, undefined);
  });

  it('takes a reactor as kvar drawn, and leaves one wired through as a series device', () => {
    const plain = onBus([], []).bus('LV').Vm;
    const reactor = onBus([shunt('reactor')], [wire('SH')]);
    assert.ok(reactor.bus('LV').Vm < plain);
    near(reactor.bus('LV').shuntKvar, -300 * reactor.bus('LV').Vm ** 2, 1e-6, 'reactor kvar');
    const series = onBus([{ ...shunt('reactor'), impedance: { r: 0, x: 0.01 }, connections: [wire('B3')] }, placeBus('B3', 0.48, [wire('L3')]), load('L3', 50, 0)], [wire('SH')]);
    assert.equal(series.result.summary.totalShuntKVAR, undefined);
    near(series.model.branches.find(branch => branch.id === 'SH').impedance.x, 0.01, 1e-12, 'series ohms');
    assert.ok(says(series.result, /^Wired on two sides, so taken as in series and their kvar not counted: SH\./));
  });

  it('gives kvar by the square of the voltage it is rated for, and questions an impossible rating', () => {
    const derated = onBus([shunt('shunt_capacitor_bank', { rated_kv: 0.6 })], [wire('SH')]);
    near(derated.bus('LV').shuntKvar, 192 * derated.bus('LV').Vm ** 2, 1e-6, '600 V bank on 480 V');
    assert.ok(says(derated.result, /SH is rated 300 kvar at 0\.6 kV, which is 192 kvar at 0\.48 kV\./));
    const wrong = onBus([shunt('shunt_capacitor_bank', { rated_kv: 13.8 })], [wire('SH')]);
    near(wrong.bus('LV').shuntKvar, 300 * wrong.bus('LV').Vm ** 2, 1e-6, 'taken at the bus voltage');
    assert.ok(says(wrong.result, /SH is rated 13\.8 kV but is on a 0\.48 kV bus\./));
  });

  it('counts a load record on the symbol once', () => {
    const both = onBus([shunt('shunt_capacitor_bank', { load: { kw: 0, kvar: -300 } })], [wire('SH')]);
    near(both.bus('LV').Qd, 319.7, 1e-9, 'bus kvar');
    assert.equal(both.result.summary.totalShuntKVAR, undefined);
  });

  it('gives an A/B/C study of a balanced bank the balanced answer, and puts an assigned bank on its phases', () => {
    const balanced = onBus([shunt('shunt_capacitor_bank')], [wire('SH')]).bus('LV');
    const phases = onBus([shunt('shunt_capacitor_bank')], [wire('SH')], { balanced: false });
    ['A', 'B', 'C'].forEach(phase => {
      near(phases.bus('LV', phase).Vm, balanced.Vm, 1e-8, `phase ${phase}`);
      near(phases.bus('LV', phase).shuntKvar, balanced.shuntKvar / 3, 1e-5, `kvar on ${phase}`);
    });
    const single = onBus([shunt('shunt_capacitor_bank', { phase_assignment: 'B' })], [wire('SH')], { balanced: false });
    near(single.bus('LV', 'B').shuntKvar, 300 * single.bus('LV', 'B').Vm ** 2, 1e-5, 'all on B');
    assert.equal(single.bus('LV', 'A').shuntKvar, undefined);
    // On A + B it is jQ/V_LL² between the lines: half the kvar on each, and ±Q/(2√3) of kW handed from one to the other.
    const pair = buildLoadFlowModel(drawing([placeUtility('U', 0.48, null, [wire('B')]), placeBus('B', 0.48, [wire('SH')]), shunt('shunt_capacitor_bank', { phase_assignment: 'A + B' })]))
      .buses.find(bus => bus.id === 'B').shunt.phases;
    const unit = 300 / 1000 / 0.48 ** 2;
    near(pair.A.b, 1.5 * unit, 1e-12, 'b on A');
    near(pair.B.b, 1.5 * unit, 1e-12, 'b on B');
    near(pair.A.g, -(Math.sqrt(3) / 2) * unit, 1e-12, 'g on A');
    near(pair.B.g, (Math.sqrt(3) / 2) * unit, 1e-12, 'g on B');
    near(pair.C.b, 0, 1e-15, 'C');
  });

  it('says what the Voltage Stability page leaves out', () => {
    const oneLine = drawing([placeUtility('U', 13.8, null, [wire('HV')]), placeBus('HV', 13.8, [wire('T', 1, 0)]),
      placeTransformer('T', { kva: 1500, z: 5.75, xr: 8, primaryKV: 13.2, secondaryKV: 0.48 }, 'LV'), placeBus('LV', 0.48, [wire('SH')]), shunt('shunt_capacitor_bank')]);
    const { warnings } = buildVoltageStabilityProjectInputs(oneLine);
    assert.ok(warnings.some(text => /no capacitors or reactors, so those at LV are left out/.test(text)));
    assert.ok(warnings.some(text => /no transformer taps, so T is taken at the ratio of the bus voltages/.test(text)));
  });
});

describe('transformers rated away from the bus voltages', () => {
  it('matches a published 2400/2640 V autotransformer on a 2.4 kV system', () => {
    // Kersting, Distribution System Modeling and Analysis, examples 7.1 and 7.2, as taught at
    // https://wzy.ece.iastate.edu/Courses/EE455/08%20EE455%20Modeling%20Voltage%20Regulators.pdf: 825 kVA at 0.9 power
    // factor and 2640 V needs 2406.0 V and 345.06 A at the source. Series impedance 0.01222 + j0.0235 ohm on the
    // 2640 V side, shunt admittance (1.92 - j8.52) x 10⁻⁴ S. The book solves one phase, which in per unit is the same.
    const zPercent = (100 * Math.hypot(0.01222, 0.0235)) / (2640 ** 2 / 825000);
    const { result, model, bus } = solve([
      placeUtility('U', 2.4, null, [wire('S')]),
      placeBus('S', 2.4, [wire('T', 1, 0)], { Vm: 2406.0 / 2400 }),
      place('auto_transformer', 'T', {
        kva: 825, percent_z: zPercent, xr_ratio: 0.0235 / 0.01222, volts_primary: 2400, volts_secondary: 2640,
        coreLossKw: (1.92e-4 * 2400 ** 2) / 1000, magnetizingKvar: (8.52e-4 * 2400 ** 2) / 1000
      }, [wire('R', 1, 0)]),
      placeBus('R', 2.4, [wire('L')]),
      load('L', 825 * 0.9, 825 * Math.sqrt(1 - 0.81))
    ]);
    near(bus('R').voltageV, 2640, 0.2, 'load volts');
    const line = result.lines.find(item => item.id === 'T');
    near(Math.hypot(line.P, line.Q) / 2.406, 345.06, 0.05, 'source amps');
    near(model.branches[0].tap, 2400 / 2640, 1e-12, 'tap');
    assert.ok(says(result, /Transformer T is rated 2\.4\/2\.64 kV but joins buses of 2\.4 and 2\.4 kV\. The study used the rated ratio of 0\.909 in place of 1\.000, which raises the voltage at R by 10\.0%\.$/));
  });

  it('shares the load of two parallel units with unequal ratios', () => {
    // Stevenson, Elements of Power System Analysis, example 8.3 (Grainger and Stevenson use it again). The inputs are at
    // https://tbc-python.fossee.in/convert-notebook/Elements_of_Power_System_Analysis_by_W.D._Stevenson,_Jr./ChapterNo08_1.ipynb
    // Its code leaves out the j of the impedances, so the answer is worked out here. Load 0.8 + j0.6 at V2 = 1, both
    // units j0.1, Tb stepping up 1.05 more. Adding the two currents: 2.05 V1 = 2 + j0.1 (0.8 - j0.6), V1 = 1.00488 + j0.03902.
    // Ia = (V1 - 1)/j0.1 = 0.3902 - j0.0488 and Ib = (1.05 V1 - 1)/j0.1 = 0.4098 - j0.5512.
    const { result, bus } = solve([
      placeUtility('U', 13.8, null, [wire('HV')]),
      placeBus('HV', 13.8, [wire('TA', 1, 0), wire('TB', 1, 0)], { Vm: Math.hypot(2.06 / 2.05, 0.08 / 2.05) }),
      placeTransformer('TA', { kva: 1000, z: 10, xr: 1e6, primaryKV: 13.8, secondaryKV: 0.48 }, 'LV'),
      // j0.1 on 480 V is 10 % x (480/504)² on this unit's own 504 V.
      placeTransformer('TB', { kva: 1000, z: 10 / 1.05 ** 2, xr: 1e6, primaryKV: 13.8, secondaryKV: 0.504 }, 'LV'),
      placeBus('LV', 0.48, [wire('L')]), load('L', 800, 600)
    ]);
    near(bus('LV').Vm, 1, 1e-6, 'V2');
    const through = id => { const line = result.lines.find(item => item.id === id); return [-line.toPowerKW / 1000, -line.toPowerKvar / 1000]; };
    near(through('TA')[0], 0.3902, 1e-4, 'P of Ta');
    near(through('TA')[1], 0.0488, 1e-4, 'Q of Ta');
    near(through('TB')[0], 0.4098, 1e-4, 'P of Tb');
    near(through('TB')[1], 0.5512, 1e-4, 'Q of Tb');
  });

  // 13.8/0.48 kV on a 13.2 kV bus. On 480 V: E = 480 x 13.2/13.8 = 459.13 V behind 5.75 % of 0.48²/1.5 ohm.
  // With e = 0.956522, z = 0.0575, X/R 8, P = 1/1.5 and Q = 0.6197/1.5: V⁴ + (2(Pr + Qx) - e²)V² + z²(P² + Q²) = 0.
  const r = 0.0575 / Math.sqrt(65);
  const [p, q] = [1000 / 1500, 619.7 / 1500];
  const half = (2 * (p * r + q * r * 8) - (13.2 / 13.8) ** 2) / 2;
  const handVolts = 480 * Math.sqrt(-half + Math.sqrt(half ** 2 - 0.0575 ** 2 * (p * p + q * q)));

  const nameplate = { kva: 1500, z: 5.75, xr: 8 };
  it('is right whichever way round the unit is drawn', () => {
    near(handVolts, 444.1, 0.05, 'hand solution');
    const feed = [placeUtility('U', 13.2, null, [wire('HV')])];
    const lv = [placeBus('LV', 0.48, [wire('L')]), load('L', 1000, 619.7)];
    const down = [...feed, placeBus('HV', 13.2, [wire('T', 1, 0)]), placeTransformer('T', { ...nameplate, primaryKV: 13.8, secondaryKV: 0.48 }, 'LV'), ...lv];
    // The same unit entered as a 0.48/13.8 kV step-up, its primary on the 480 V bus.
    const up = [...feed, placeBus('HV', 13.2), { ...placeTransformer('T', { ...nameplate, primaryKV: 0.48, secondaryKV: 13.8 }), connections: [wire('LV', 0), wire('HV', 1)] }, ...lv];
    // Entered as 13.8/0.48 kV, with its primary port wired to the 480 V bus.
    const swapped = [...feed, placeBus('HV', 13.2), { ...placeTransformer('T', { ...nameplate, primaryKV: 13.8, secondaryKV: 0.48 }), connections: [wire('LV', 0), wire('HV', 1)] }, ...lv];
    // With no bus on the low side, its terminals get a node of their own.
    const direct = [...feed, placeBus('HV', 13.2, [wire('T', 1, 0)]), placeTransformer('T', { ...nameplate, primaryKV: 13.8, secondaryKV: 0.48 }, 'L'), load('L', 1000, 619.7)];
    [[down, 'LV'], [up, 'LV'], [swapped, 'LV'], [direct, 'L terminals']].forEach(([components, at], index) => near(solve(components).bus(at).voltageV, handVolts, 0.01, `drawing ${index + 1}`));
  });

  it('multiplies an entered tap by the rated ratio, and keeps a phase shift', () => {
    const net = props => [placeUtility('U', 13.8, null, [wire('HV')]), placeBus('HV', 13.8, [wire('T', 1, 0)]),
      placeTransformer('T', { ...nameplate, primaryKV: 13.2, secondaryKV: 0.48 }, 'LV', props), placeBus('LV', 0.48)];
    const both = solve(net({ tap: 0.975 }));
    near(both.bus('LV').Vm, 13.8 / 13.2 / 0.975, 1e-9, 'no-load voltage');
    assert.ok(says(both.result, /by 4\.5%\. Its tap setting comes on top of that\.$/));
    assert.deepEqual(solve(net({ tap: { ratio: 1 }, phaseShiftDeg: -30 })).model.branches[0].tap, { ratio: 13.2 / 13.8, angle: 30 });
  });

  it('gives each winding of a three-winding unit its own ratio', () => {
    const { bus } = solve([placeUtility('U', 13.2, null, [wire('HV')]), placeBus('HV', 13.2, [wire('T', 1, 0)]),
      place('three_winding', 'T', { kva_hv: 5000, kva_lv: 3000, kva_tv: 2000, volts_hv: 13800, volts_lv: 4160, volts_tv: 480 }, [wire('LV', 1), wire('TV', 2)]),
      placeBus('LV', 4, [], {}), placeBus('TV', 0.48)]);
    near(bus('LV').voltageV, 4160 * (13.2 / 13.8), 0.01, 'LV');
    near(bus('TV').voltageV, 480 * (13.2 / 13.8), 0.01, 'TV');
  });

  it('keeps the bus ratio for a rating more than 20 % away, and says so', () => {
    const net = secondaryKV => solve([placeUtility('U', 13.8, null, [wire('HV')]), placeBus('HV', 13.8, [wire('T', 1, 0)]),
      placeTransformer('T', { ...nameplate, primaryKV: 13.8, secondaryKV }, 'LV'), placeBus('LV', 0.48, [wire('L')]), load('L', 1000, 619.7)]);
    const wrong = net(0.6);
    near(wrong.bus('LV').Vm, net(0.48).bus('LV').Vm, 1e-12, 'voltage');
    assert.ok(says(wrong.result, /T is rated 13\.8\/0\.6 kV but joins buses of 13\.8 and 0\.48 kV\. That is more than 20% apart, so the study used the ratio of the buses\./));
    assert.ok(!says(net(0.48).result, /is rated/), 'nothing to say about a matching unit');
  });
});

describe('loads that used to count as nothing', () => {
  const onBus = (...components) => solve([placeUtility('U', 0.48, null, [wire('B')]), placeBus('B', 0.48, components.map(comp => wire(comp.id))), ...components]);
  const motor = (props = {}) => {
    const values = { rated_hp: 100, rated_kw: 74.6, rated_voltage_kv: 0.48, full_load_efficiency_pct: 95, full_load_pf: 0.9, ...props };
    return { id: 'M', type: 'motor', subtype: 'motor', label: 'M', ...values, props: values, connections: [] };
  };

  it('counts the Motor symbol at the electrical input of its rated hp', () => {
    // The same rule as Motor Load: 100 hp x 0.746 / 0.95 = 78.53 kW, and at 0.9 power factor 38.03 kvar.
    const { bus } = onBus(motor());
    near(bus('B').Pd, 78.526, 1e-3, 'kW');
    near(bus('B').Qd, 38.032, 1e-3, 'kvar');
    near(onBus(motor({ rated_hp: '', rated_kw: 75 })).bus('B').Pd, 75 / 0.95, 1e-9, 'a motor with only a kW rating');
    near(onBus({ ...motor(), load: { kw: 40, kvar: 20 } }).bus('B').Pd, 40, 1e-9, 'its load record comes first');
  });

  it('names equipment whose rating is not counted, and loads with none', () => {
    const { result } = onBus(place('mcc', 'MCC-1', { kw: 200 }), { id: 'X', type: 'load', subtype: 'load', label: 'X-1', connections: [] }, load('Z', 0, 0));
    assert.ok(says(result, /^The 200 kW entered on MCC-1 is not in the study\./));
    assert.ok(says(result, /^Counted as 0 kW, with no kW, kVA or hp entered: X-1\.$/));
  });

  it('solves a network of very small loads on the default 100 MVA base', () => {
    // 760 W on a 1 kVA 480/120 V unit of 4 %, X/R 1: r = x = 0.028284, V⁴ + (2Pr - 1)V² + z²P² = 0.
    const lamps = Array.from({ length: 8 }, (_, index) => load(`L${index}`, 0.095, 0));
    const { bus, result } = solve([placeUtility('U', 0.48, null, [wire('B')]), placeBus('B', 0.48, [wire('T', 1, 0)]),
      placeTransformer('T', { kva: 1, z: 4, xr: 1, primaryKV: 0.48, secondaryKV: 0.12 }, 'P'), placeBus('P', 0.12, lamps.map(comp => wire(comp.id))), ...lamps]);
    const b = 1 - 2 * 0.76 * 0.04 / Math.SQRT2;
    near(bus('P').voltageV, 120 * Math.sqrt((b + Math.sqrt(b * b - 4 * (0.04 * 0.76) ** 2)) / 2), 1e-4, 'panel volts');
    near(result.lines.find(line => line.id === 'T').P, 0.760 + result.losses.P, 1e-4, 'kW through the unit');
    assert.ok(result.maxMismatchKW < 1e-4);
  });
});

describe('loads between two phases', () => {
  // I = |S| / V_LL in both lines, at any power factor. One phase sees S/√3 at -30°, the other S/√3 at +30°.
  const cases = [['A + B', 'A', 'B', 'C'], ['B + C', 'B', 'C', 'A'], ['A + C', 'C', 'A', 'B']];
  it('draws the line-to-line current in both lines and keeps the total', () => {
    cases.forEach(([phase_assignment, leading, lagging, idle]) => {
      const { result, bus } = solve([placeUtility('U', 0.48, null, [wire('S')]), placeBus('S', 0.48, [wire('C')]),
        place('cable', 'C', { length_ft: 1, r_ohm_per_kft: 0.001, x_ohm_per_kft: 0.001 }, [wire('L', 1, 0)]), load('L', 60, 20, { phase_assignment })], { balanced: false });
      const amps = phase => result.lines.find(line => line.phase === phase && line.id === 'C').fromCurrentA;
      [leading, lagging].forEach(phase => near(amps(phase), Math.hypot(60, 20) / 0.48, 0.01, `${phase_assignment} on ${phase}`));
      near(amps(idle), 0, 1e-9, 'third phase');
      const at = phase => bus('L terminals', phase);
      near(at(leading).Pd, 60 / 2 + 20 / (2 * Math.sqrt(3)), 1e-9, 'leading kW');
      near(at(leading).Qd, 20 / 2 - 60 / (2 * Math.sqrt(3)), 1e-9, 'leading kvar');
      near(at(leading).Pd + at(lagging).Pd, 60, 1e-9, 'total kW');
      near(at(leading).Qd + at(lagging).Qd, 20, 1e-9, 'total kvar');
    });
  });
});
