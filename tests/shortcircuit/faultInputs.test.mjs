// Fault-study inputs that were stored, ignored or misread: bus X/R (41), inverter fault multiple and battery
// inverters (43), minimum faults (45), prefault voltage typed in volts (125), generators with no X"d (C16),
// peak factor with more than one feed (C23) and the system frequency (LR-FREQ-DEFAULT).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { runShortCircuit } from '../../analysis/shortCircuit.mjs';
import { computeIEC60909Bus } from '../../analysis/iec60909.mjs';
import { explainFaultCurrent } from '../../analysis/faultCalculationExplanation.mjs';
import { resolveSystemFrequencyHz } from '../../analysis/systemFrequency.mjs';
import { buildLoadFlowModel } from '../../analysis/loadFlowModel.js';
import { applyPropertyFieldFromForm, normalizePropertySchema } from '../../src/one-line/propertyEditorModel.mjs';
import { runValidation } from '../../validation/rules.js';
import { close, place, placeBus, placeTransformer, placeUtility } from '../helpers/oneLinePlacementFixture.mjs';

const run = (comps, opts = {}) => runShortCircuit(structuredClone(comps), { tccSettings: null, method: 'ANSI', ...opts });
const peak = (i3, xr) => i3 * Math.SQRT2 * (1 + Math.exp(-Math.PI / xr));
const libraryBus = (id, kv, props = {}) => place('bus', id, { volts: kv * 1000, baseKV: kv, kV: kv, prefault_voltage: kv, ...props });

describe('X/R on a bus (41)', () => {
  const source = placeUtility('U', 13.8, 500, ['B'], { xr_ratio: 25 });

  it('a new bus from the library uses the solved X/R', () => {
    // I = 1.05 x 500 / (1.732 x 13.8) = 21.96 kA. X/R 25: peak 21.96 x 1.414 x (1 + e^(-pi/25)) = 58.45 kA.
    // The stored default of 10 gave 21.96 x 1.414 x (1 + e^(-pi/10)) = 53.75 kA, 8% low.
    const bus = run([source, libraryBus('B', 13.8)]).B;
    close(bus.asymXR, 25, 0.01, 'X/R');
    assert.equal(bus.asymXRBasis, 'network');
    close(bus.asymKA, 58.45, 0.03, 'peak');
    const page = readFileSync(new URL('../../oneline.js', import.meta.url), 'utf8');
    assert.doesNotMatch(page, /xr_ratio:\s*10/);
  });

  it('a 10 stored by an older version is not used, and the result says so', () => {
    const bus = run([source, libraryBus('B', 13.8, { xr_ratio: 10 })]).B;
    close(bus.asymKA, 58.45, 0.03, 'peak');
    assert.match(explainFaultCurrent(bus).join('\n'), /X\/R 10 stored on this bus is the value older versions gave every new bus/);
    const iec = run([source, libraryBus('B', 13.8, { xr_ratio: 10 })], { method: 'IEC' }).B;
    close(iec.kappa, 1.02 + 0.98 * Math.exp(-3 / 25), 1e-3, 'kappa');
  });

  it('a value somebody typed is kept, 10 included', () => {
    for (const xr of [10, 15]) {
      const bus = run([source, { ...libraryBus('B', 13.8, { xr_ratio: xr }), xr_ratio_basis: 'entered' }]).B;
      assert.equal(bus.asymXRBasis, 'entered');
      close(bus.asymKA, peak(bus.threePhaseKA, xr), 0.02, `peak at ${xr}`);
    }
    assert.equal(run([source, libraryBus('B', 13.8, { xr_ratio: 6 })]).B.asymXR, 6, 'an older entry other than 10');
  });

  it('the property dialog shows the old default as blank and marks a typed value', () => {
    const schemaFor = comp => normalizePropertySchema({
      rawSchema: [{ name: 'xr_ratio', label: 'xr ratio', type: 'text', default: '' }], targetComponent: comp,
      isMotorStudyComponent: false, isConductorSegment: false, cablePropertyMetadata: {}, getHarmonicProfileOptions: () => []
    })[0];
    const bus = libraryBus('B', 13.8, { xr_ratio: 10 });
    const field = schemaFor(bus);
    assert.equal(field.getValue(bus), '');
    assert.match(field.placeholder, /default 10 is not used/);
    applyPropertyFieldFromForm(bus, field, new Map([['xr_ratio', '10']]));
    assert.equal(run([source, bus]).B.asymXRBasis, 'entered');
    assert.equal(schemaFor(bus).getValue(bus), 10);
    applyPropertyFieldFromForm(bus, field, new Map([['xr_ratio', '']]));
    assert.equal(run([source, bus]).B.asymXRBasis, 'network');
    assert.equal(schemaFor(place('utility', 'U')).getValue, undefined, 'a utility keeps its own X/R field');
  });
});

describe('inverters (43)', () => {
  const base = [placeUtility('U', 0.48, 20, ['B']), placeBus('B', 0.48)];
  const added = (item, opts) => run([...base, item], opts).B.threePhaseKA - run(base, opts).B.threePhaseKA;

  it('uses the fault current multiple shown in the property dialog', () => {
    // 1000 kVA at 480 V = 1.2028 kA rated; x 1.2 = 1.443 kA, x 2 = 2.406 kA (always 1.323 kA at 1.1 before)
    close(added(place('pv_inverter', 'P', {}, ['B'])), 1.443, 0.011, 'library multiple 1.2');
    close(added(place('pv_inverter', 'P', { fault_current_multiple: 2 }, ['B'])), 2.406, 0.011, 'multiple 2');
    close(added(place('pv_inverter', 'P', { fault_current_multiple: '' }, ['B'])), 1.323, 0.011, 'blank stays 1.1');
  });

  it('counts the library battery inverter', () => {
    // 1650 kVA at 480 V = 1.9846 kA; x 1.2 = 2.382 kA
    close(added(place('bess_inverter', 'S', {}, ['B'])), 2.382, 0.011, 'BESS');
    close(run([place('bess_inverter', 'S', {}, ['B']), placeBus('B', 0.48)]).B.threePhaseKA, 2.38, 0.011, 'BESS alone');
  });

  it('gives the battery inverter its power in load flow, by its battery mode', () => {
    const bus = props => {
      const model = buildLoadFlowModel({ sheets: [{ components: [...base, place('bess_inverter', 'S', props, ['B'])] }] });
      const row = model.buses.find(item => item.id === 'B');
      return { gen: row.generation?.kw || 0, load: row.load?.kw || 0, warnings: model.warnings.join(' ') };
    };
    assert.equal(bus({}).gen, 1500);
    assert.equal(bus({ bess_mode: 'standby' }).gen, 0);
    assert.deepEqual([bus({ bess_mode: 'charge' }).gen, bus({ bess_mode: 'charge' }).load], [0, 1500]);
    assert.match(bus({ bess_mode: '' }).warnings, /S is taken as discharging at 1500 kW/);
  });
});

describe('minimum IEC 60909 fault (45)', () => {
  const motor = place('motor_load', 'M', { hp: 1000, volts: 480, pf: 0.88, efficiency: 95, lr_current_pu: 6 });
  const plant = [placeUtility('U', 0.48, 20, ['B']), placeBus('B', 0.48, ['M']), motor];
  const min = { method: 'IEC', cMode: 'min' };

  it('leaves out running motors', () => {
    // 20 MVA / (1.732 x 0.48 kV) = 24.06 kA from the utility alone: its impedance has the factor c in it (IEC 60909)
    const bus = run(plant, min).B;
    close(bus.threePhaseKA, 24.06, 0.01, 'minimum');
    assert.match(explainFaultCurrent(bus).join('\n'), /Motor contribution was not included: a minimum fault/);
    assert.ok(run(plant, { ...min, motorContribution: 'on' }).B.threePhaseKA > 25, 'motors can still be asked for');
    assert.ok(run(plant, { method: 'IEC', cMode: 'max' }).B.threePhaseKA > 26.5 + 4, 'the maximum keeps them');
  });

  it('leaves out inverters where another source feeds the bus, and keeps them where nothing else does', () => {
    const bess = place('bess_inverter', 'S', {}, ['B']);
    close(run([placeUtility('U', 0.48, 20, ['B']), placeBus('B', 0.48), bess], min).B.threePhaseKA, 24.06, 0.01, 'with a utility');
    close(run([placeBus('B', 0.48), bess], min).B.threePhaseKA, 2.38, 0.01, 'alone');
  });
});

describe('voltages that contradict each other (125 and 51)', () => {
  it('reads a prefault voltage typed in volts as volts, with a warning', () => {
    // 1.05 x 20 / (1.732 x 0.48) = 25.26 kA; read as 480 kV it gave a thousand times that
    for (const extra of [{ prefault_voltage: 480 }, { prefault_voltage: 480, baseKV: 480, kV: 480 }]) {
      const bus = run([placeUtility('U', 0.48, 20, ['B']), placeBus('B', 0.48, [], extra)]).B;
      close(bus.threePhaseKA, 25.26, 0.01, JSON.stringify(extra));
      assert.match(bus.warnings.join(' '), /480 was read as volts \(0\.48 kV\)/);
    }
  });

  it('still reads real kV values, and a prefault a few percent off nominal, as entered', () => {
    const high = run([placeUtility('U', 138, 5000, ['B']), placeBus('B', 138, [], { prefault_voltage: 141 })]).B;
    assert.equal(high.prefaultKV, 141);
    assert.deepEqual(high.warnings || [], []);
  });

  it('withholds the current of a bus set to the wrong voltage', () => {
    for (const extra of [{ prefault_voltage: 1.02 }, { baseKV: 13.8, kV: 13.8, prefault_voltage: 13.8 }]) {
      const bus = run([placeUtility('U', 0.48, 20, ['B']), placeBus('B', 0.48, [], extra)]).B;
      assert.equal(bus.threePhaseKA, null);
      assert.match(bus.requiredInputs.join(' '), /what feeds it is at 0\.48 kV/);
    }
    // a transformer feeds it: 943 kA before
    const fed = run([placeUtility('U', 13.8, 500, ['T']), placeTransformer('T', { kva: 1500, z: 5.75, xr: 6, primaryKV: 13.8, secondaryKV: 0.48 }, 'B'), placeBus('B', 13.8)]).B;
    assert.equal(fed.threePhaseKA, null);
  });

  it('uses the circuit voltage for a breaker placed with another rating, and says so', () => {
    // 1000 MVA at 13.8 kV: 1.05 x 1000 / (1.732 x 13.8) = 43.93 kA. The library medium-voltage breaker is stored at
    // 4.16 kV and showed 43.93 x 4.16 / 13.8 = 13.24 kA, inside its 25 kA rating. Arc flash, TCC duty and the
    // sequence of operation read the device's voltage from the same result.
    const breaker = place('mv_cb', 'K', {}, [{ target: 'B', sourcePort: 1, targetPort: 0 }]);
    const result = run([placeUtility('U', 13.8, 1000, ['K']), breaker, placeBus('B', 13.8)]);
    close(result.K.threePhaseKA, 43.93, 0.01, 'kA');
    assert.equal(result.K.prefaultKV, 13.8);
    assert.match(result.K.warnings.join(' '), /K is set to 4\.16 kV, but its circuit is at 13\.8 kV/);
    assert.equal(run([placeUtility('U', 13.8, 1000, ['K']), { ...breaker, baseKV: 15, prefault_voltage: 15 }, placeBus('B', 13.8)]).K.prefaultKV, 15, 'a rating near the system voltage is left alone');
  });
});

describe('generator with no subtransient reactance (C16)', () => {
  const generator = (extra = {}) => ({ id: 'G', tag: 'G1', type: 'generator', subtype: 'synchronous', voltage: 480, rated_kva: 1000, connections: [{ target: 'B' }], ...extra });
  const parallel = extra => [placeUtility('U', 0.48, 20, ['B']), generator(extra), placeBus('B', 0.48)];

  it('is asked for beside a utility, not left out', () => {
    // The study reported the utility's 25.26 kA alone; 1.05 x 1 / (1.732 x 0.48 x 0.15) = 8.42 kA more with 0.15 pu
    for (const method of ['ANSI', 'IEC']) {
      const bus = run(parallel(), { method }).B;
      assert.equal(bus.threePhaseKA, null, method);
      assert.match(bus.requiredInputs.join(' '), /G1: enter the generator's subtransient reactance/);
    }
    close(run(parallel({ xdpp_pu: 0.15, xr_ratio: 10 })).B.threePhaseKA, 33.68, 0.02, 'with X"d');
  });

  it('asks for the fault level of a utility drawn from the schedules (type source)', () => {
    // 100 ft of #2 at 480 V beside a utility with nothing entered used to read as an infinite supply:
    // 277 V / |0.016+j0.0045| ohm = 16.7 kA, shown as evaluated.
    const drawn = { id: 'U', type: 'source', subtype: 'utility_source', label: 'UTILITY', voltage: 480, connections: [{ target: 'P', cable: { tag: 'C1' } }] };
    const cables = [{ tag: 'C1', conductor_size: '#2 AWG', conductor_material: 'Copper', length: 100 }];
    const panel = { id: 'P', type: 'panel', subtype: 'panelboard', voltage: 480, connections: [] };
    const result = run([drawn, panel], { cables }).P;
    assert.equal(result.threePhaseKA, null);
    assert.match(result.requiredInputs.join(' '), /UTILITY: enter the utility's short-circuit capacity/);
    assert.ok(run([{ ...drawn, thevenin_mva: 20, xr_ratio: 10 }, panel], { cables }).P.threePhaseKA > 0, 'with a fault level it is worked out');
  });

  it('does not hold back a bus it cannot reach', () => {
    const comps = [placeUtility('U', 0.48, 20, ['B']), placeBus('B', 0.48), { id: 'CB', type: 'breaker', state: 'open', connections: [{ target: 'B' }] }, generator({ connections: [{ target: 'CB' }] })];
    close(run(comps).B.threePhaseKA, 25.26, 0.01, 'behind an open breaker');
  });

  it('the drawing check reads X"d under every name the study reads', () => {
    const message = extra => (runValidation([{ ...place('synchronous', 'G'), xdpp_pu: '', ...extra }], {}) || [])
      .map(issue => issue.message).find(text => /Generator missing/.test(text)) || '';
    assert.doesNotMatch(message({ xd_double_prime_pu: 0.15 }), /xdpp_pu/);
    assert.match(message({ xd_double_prime_pu: '' }), /xdpp_pu/);
  });
});

describe('IEC peak factor with more than one feed (C23)', () => {
  const add = (a, b) => ({ r: a.r + b.r, x: a.x + b.x });
  const inv = z => ({ r: z.r / (z.r ** 2 + z.x ** 2), x: -z.x / (z.r ** 2 + z.x ** 2) });
  const parallel = (a, b) => inv(add(inv(a), inv(b)));
  const kappa = rx => 1.02 + 0.98 * Math.exp(-3 * rx);
  const cable = { r: 0.01, x: 0.005 };
  const stiff = { r: 0.0005, x: 0.01 };
  const source = (id, z) => ({ id, type: 'utility_source', voltage: 0.48, thevenin_mva: 0.48 ** 2 / Math.hypot(z.r, z.x), xr_ratio: z.x / z.r, connections: [{ target: 'B' }] });
  const bus = { id: 'B', type: 'bus', voltage: 0.48, connections: [] };

  it('uses method (c): the network at 0.4 of the system frequency', () => {
    // Total: (10+j5) in parallel with (0.5+j10) mohm = (-45+j102.5)/(10.5+j15) = 3.18+j5.21 mohm, R/X 0.61, plain kappa 1.177.
    // At 0.4 f: (10+j2) in parallel with (0.5+j4) = (-3+j41)/(10.5+j6) = 1.467+j3.067 mohm, so
    // R/X = 0.478 x 0.4 = 0.191 and kappa = 1.02 + 0.98 e^(-0.574) = 1.572.
    const c = parallel({ r: cable.r, x: 0.4 * cable.x }, { r: stiff.r, x: 0.4 * stiff.x });
    const total = parallel(cable, stiff);
    const expected = kappa((c.r / c.x) * 0.4);
    const result = run([source('A', cable), source('C', stiff), bus], { method: 'IEC' }).B;
    close(expected, 1.572, 1e-3, 'hand value');
    close(result.kappa, expected, 1e-3, 'kappa');
    assert.ok(expected > kappa(total.r / total.x) * 1.1, 'the plain formula is more than 10% low here');
    close(result.ip, expected * Math.SQRT2 * result.threePhaseKA, 0.03, 'ip');
    assert.match(explainFaultCurrent(result).join('\n'), /method \(c\)/);
  });

  it('a list of sources on the bus is combined the same way', () => {
    const listed = run([{ ...bus, z1: cable, sources: [{ z1: stiff }] }], { method: 'IEC' }).B;
    const c = parallel({ r: cable.r, x: 0.4 * cable.x }, { r: stiff.r, x: 0.4 * stiff.x });
    close(listed.kappa, kappa((c.r / c.x) * 0.4), 1e-3, 'kappa');
  });

  it('a single path is unchanged, and a network that cannot be solved gets method (b)', () => {
    const single = run([source('A', cable), bus], { method: 'IEC' }).B;
    close(single.kappa, kappa(cable.r / cable.x), 1e-3, 'single path');
    const z = { r: 0.001, x: 0.003 };
    const plain = kappa(1 / 3);
    close(computeIEC60909Bus({ z1: z, z2: z, z0: z, prefaultKV: 11, meshed: true }).kappa, 1.15 * plain, 1e-3, 'x 1.15');
    const stiffZ = { r: 0.0001, x: 0.003 };
    assert.equal(computeIEC60909Bus({ z1: stiffZ, z2: stiffZ, z0: stiffZ, prefaultKV: 0.4, meshed: true }).kappa, 1.8);
    assert.equal(computeIEC60909Bus({ z1: stiffZ, z2: stiffZ, z0: stiffZ, prefaultKV: 11, meshed: true }).kappa, 2);
  });
});

describe('system frequency (LR-FREQ-DEFAULT)', () => {
  it('is one value for every fault study, under either option name', () => {
    assert.equal(resolveSystemFrequencyHz([]), 60);
    assert.equal(resolveSystemFrequencyHz([{ props: { frequency_hz: 50 } }]), 50);
    assert.equal(resolveSystemFrequencyHz([{ frequency_hz: 50 }], { freqHz: 60 }), 60);
    assert.equal(resolveSystemFrequencyHz([{ frequency_hz: 60 }], {}, { frequencyHz: 50 }), 50);
    assert.equal(resolveSystemFrequencyHz([{ type: 'motor_load', frequency_hz: 60 }, { type: 'utility_source', frequency_hz: 50 }]), 50, 'the source decides');
  });

  it('reaches the thermal equivalent current', () => {
    const ith = (hz, opts = {}) => run([placeUtility('U', 13.8, 500, ['B'], { xr_ratio: 40, frequency_hz: hz }), placeBus('B', 13.8)], { method: 'IEC', faultDurationS: 0.1, ...opts }).B.Ith;
    assert.equal(ith(50), ith('', { freqHz: 50 }));
    assert.equal(ith(60), ith('', { frequencyHz: 60 }));
    assert.equal(ith(60), ith(''), '60 Hz when nothing is entered');
    assert.ok(ith(50) > ith(60));
  });
});

it('a UPS with no rating passes on the utility behind it, and is no second source', () => {
  // 17.4 MVA at 480 V: 17.4 / (1.732 x 0.48) = 20.93 kA, times 1.05 = 21.98 kA. It gave no result at all.
  const results = runShortCircuit([
    { id: 'util', type: 'utility_source', voltage: 480, baseKV: 0.48, thevenin_mva: 17.4, xr_ratio: 6, connections: [{ target: 'ups' }] },
    { id: 'ups', type: 'ups', voltage: 480, connections: [{ target: 'panel' }] },
    { id: 'panel', type: 'panel', voltage: 480, connections: [] },
  ], {});
  ['util', 'ups', 'panel'].forEach(id => assert.equal(results[id].threePhaseKA, 21.98));
});
