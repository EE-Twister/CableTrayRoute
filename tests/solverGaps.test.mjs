import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runShortCircuit } from '../analysis/shortCircuit.mjs';
import { governingFault } from '../analysis/governingFault.mjs';
import { explainFaultCurrent } from '../analysis/faultCalculationExplanation.mjs';
import { evaluateEquipment } from '../analysis/equipmentEvaluation.mjs';

const TCC = { devices: [], settings: {}, componentOverrides: {} };
const run = (comps, opts = {}) => runShortCircuit(structuredClone(comps), { tccSettings: TCC, ...opts });
const close = (a, b, tolerance, label) => assert.ok(Math.abs(a - b) <= tolerance, `${label}: ${a} vs ${b}`);
const mag = z => Math.hypot(z.r, z.x);
const zOf = entry => ({ r: entry.impedanceProvenance.totalR, x: entry.impedanceProvenance.totalX });

const utility = (id, target, extra = {}) => ({ id, type: 'utility_source', voltage: 0.48, thevenin_mva: 50, xr_ratio: 10, connections: [{ target }], ...extra });
const bus = (id, connections = []) => ({ id, type: 'bus', subtype: 'Bus', voltage: 0.48, connections });
const pv = (extra = {}) => ({ id: 'PV', type: 'pv_inverter', voltage: 0.48, rated_kva: 500, connections: [{ target: 'B' }], ...extra });
const motor = (extra = {}) => ({ id: 'M1', type: 'motor_load', hp: 300, volts: 480, pf: 0.88, efficiency: 95, lr_current_pu: 6, connections: [], ...extra });
const ratedAmps = kva => (kva * 1000) / (Math.sqrt(3) * 480);

describe('Inverter-based sources', () => {
  const base = () => [utility('U', 'B'), bus('B', [{ target: 'PV' }])];

  it('a converter on the fault bus adds exactly its limit factor times its rated current', () => {
    const off = run(base());
    const on = run([...base(), pv()]);
    close(on.B.threePhaseKA - off.B.threePhaseKA, (1.1 * ratedAmps(500)) / 1000, 0.011, 'added kA');
    assert.equal(on.B.impedanceProvenance.network.injections[0].tag, 'PV');
    const custom = run([...base(), pv({ fault_limit_factor: 1.2 })]);
    close(custom.B.threePhaseKA - off.B.threePhaseKA, (1.2 * ratedAmps(500)) / 1000, 0.011, 'added kA at 1.2 pu');
  });

  it('a converter that rides through is counted; one that trips adds nothing; solar and BESS types count too', () => {
    const off = run(base());
    assert.equal(run([...base(), pv({ ride_through: false })]).B.threePhaseKA, off.B.threePhaseKA);
    for (const type of ['solar', 'bess', 'ibr']) {
      assert.ok(run([...base(), pv({ type })]).B.threePhaseKA > off.B.threePhaseKA, type);
    }
  });

  it('divides into a fault behind a cable: J x Z_AA / (Z_AA + Z_cable)', () => {
    const cable = { r: 0.002, x: 0.001 };
    const comps = [utility('U', 'A'), bus('A', [{ target: 'B', impedance: cable }, { target: 'PV' }]), bus('B'), pv({ connections: [{ target: 'A' }] })];
    const off = run(comps.filter(item => item.id !== 'PV').map(item => (item.id === 'A' ? bus('A', [{ target: 'B', impedance: cable }]) : item)));
    const on = run(comps);
    const zA = zOf(off.A);
    const ratio = mag(zA) / mag({ r: zA.r + cable.r, x: zA.x + cable.x });
    close(on.B.threePhaseKA - off.B.threePhaseKA, ((1.1 * ratedAmps(500)) / 1000) * ratio, 0.011, 'injection reaching B');
  });

  it('gives the same answer in either order, and the legacy model is still available', () => {
    const comps = [...base(), pv()];
    assert.equal(run(comps).B.threePhaseKA, run([...comps].reverse()).B.threePhaseKA);
    assert.notEqual(run(comps, { inverterModel: 'thevenin' }).B.threePhaseKA, run(comps).B.threePhaseKA);
  });

  it('is explained as converter current added on top of the impedance calculation', () => {
    const text = explainFaultCurrent(run([...base(), pv()]).B).join('\n');
    assert.match(text, /Current-limited converters add .* \(PV /);
    // the voltage factor stays the 1.05 ANSI value: the converter current is not folded into it
    assert.match(text, /= 1\.05 x 0\.48 kV/);
  });
});

describe('Let-through with motors', () => {
  const fused = (extra = {}) => [
    utility('U', 'F', { voltage: 0.48, thevenin_mva: 500 }),
    { id: 'F', type: 'fuse', tccId: 'mersen_trs200r', connections: [{ target: 'B' }] },
    bus('B', [{ target: 'M1' }]),
    motor(extra)
  ];
  const unfused = (extra = {}) => fused(extra).map(item => (item.id === 'F' ? { ...item, tccId: undefined } : item));

  it('keeps the available current and reports the let-through separately; the fault-side motor is added back', () => {
    const withoutMotor = run(fused({ vfd: true })).B;
    assert.ok(withoutMotor.protectionLimit, 'the fuse limits the source current');
    assert.equal(withoutMotor.threePhaseKA, run(unfused({ vfd: true })).B.threePhaseKA, 'available current is not capped');
    const limit = withoutMotor.protectionLimit.limitKA;
    close(withoutMotor.letThroughKA, limit, 0.011, 'let-through without a motor');
    const withMotor = run(fused()).B;
    assert.equal(withMotor.threePhaseKA, run(unfused()).B.threePhaseKA, 'available current with the motor is not capped');
    const p = withMotor.impedanceProvenance;
    assert.ok(p.throughDeviceKA < withMotor.threePhaseKA, 'the motor current does not pass the fuse');
    close(withMotor.letThroughKA, limit + (withMotor.threePhaseKA - p.throughDeviceKA), 0.011, 'let-through total');
    assert.ok(withMotor.letThroughKA > withoutMotor.letThroughKA, 'the motor adds to the limited source current');
  });

  it('caps the motor too when it is on the source side of the device', () => {
    const comps = [
      utility('U', 'P', { thevenin_mva: 500 }),
      bus('P', [{ target: 'F' }, { target: 'M1' }]),
      { id: 'F', type: 'fuse', tccId: 'mersen_trs200r', connections: [{ target: 'B' }] },
      bus('B'),
      motor()
    ];
    const result = run(comps).B;
    close(result.letThroughKA, result.protectionLimit.limitKA, 0.011, 'the whole current passes the fuse');
    assert.ok(result.threePhaseKA > result.letThroughKA, 'the available current stays above the let-through');
  });
});

describe('A downstream fuse does not lower the available fault current (NEC 110.10, IEEE 1584 Ibf)', () => {
  // 480 V, 40 MVA, X/R 6 source -> switchboard -> Mersen TRS200R (I2t 120 000 A2s) -> panel.
  const model = tccId => [
    utility('U', 'SWBD', { thevenin_mva: 40, xr_ratio: 6 }),
    bus('SWBD', [{ target: 'F1' }]),
    { id: 'F1', type: 'fuse', ...(tccId ? { tccId } : {}), connections: [{ target: 'PNL' }] },
    bus('PNL')
  ];

  it('reports the switchboard current at the panel and the fuse let-through as a separate field', () => {
    const plain = run(model(null));
    const fused = run(model('mersen_trs200r'));
    const available = 40 / (Math.sqrt(3) * 0.48) * 1.05; // kA, 1.05 ANSI voltage factor
    close(plain.PNL.threePhaseKA, available, 0.05, 'hand-calculated available current');
    for (const key of ['threePhaseKA', 'lineToGroundKA', 'lineToLineKA', 'doubleLineGroundKA', 'asymKA']) {
      assert.equal(fused.PNL[key], plain.PNL[key], `${key} is the available current`);
    }
    close(fused.PNL.threePhaseKA, 50.52, 0.011, 'panel available current');
    // sqrt(120000 A2s / 0.008 s) = 3873 A
    close(fused.PNL.letThroughKA, Math.sqrt(120000 / 0.008) / 1000, 0.011, 'let-through');
    assert.equal(fused.PNL.protectionLimit.basis, 'i2t');
    assert.equal(fused.PNL.protectionLimit.availableKA, fused.PNL.threePhaseKA);
    const text = explainFaultCurrent(fused.PNL).join('\n');
    assert.match(text, /let through about 3\.87 kA .* information only/);
  });

  it('fails a 10 kA panel on the 50.5 kA available current, not on the 3.87 kA let-through', () => {
    const shortCircuit = run(model('mersen_trs200r'));
    const panel = { id: 'PNL', type: 'panel', props: { main_interrupting_ka: 10 } };
    const [result] = evaluateEquipment([panel], [], { shortCircuit });
    assert.equal(result.faultKA, shortCircuit.PNL.threePhaseKA);
    assert.equal(result.checks.aic.status, 'fail');
  });
});

describe('Source angles', () => {
  it('two equal sources 60 degrees apart supply cos(30) of the in-phase current', () => {
    const twin = angle => [utility('U1', 'B'), utility('U2', 'B', { angle_deg: angle }), bus('B')];
    const inPhase = run(twin(0)).B.threePhaseKA;
    const apart = run(twin(60)).B;
    close(apart.threePhaseKA, inPhase * Math.cos((30 * Math.PI) / 180), 0.02, 'reduced current');
    close(apart.impedanceProvenance.network.emfFactor, Math.cos((30 * Math.PI) / 180), 0.001, 'EMF factor');
  });

  it('leaves the result alone when no angle is entered', () => {
    const comps = [utility('U1', 'B'), utility('U2', 'B'), bus('B')];
    assert.equal(run(comps).B.impedanceProvenance.network.emfFactor, undefined);
  });
});

describe('Negative sequence', () => {
  const generator = extra => [{ id: 'G', type: 'generator', voltage: 0.48, rated_kva: 5000, xdpp_pu: 0.2, xr_ratio: 20, ...extra, connections: [{ target: 'B' }] }, bus('B')];

  it('uses a generator negative-sequence reactance in the line-to-line current', () => {
    const plain = run(generator({})).B;
    const withX2 = run(generator({ x2_pu: 0.3 })).B;
    const z1 = zOf(withX2);
    // z2 = z1 x (0.3 / 0.2) for a lone generator
    const v = (0.48 * 1.05) / Math.sqrt(3);
    close(withX2.lineToLineKA, (Math.sqrt(3) * v) / mag({ r: z1.r * 2.5, x: z1.x * 2.5 }), 0.011, 'line-to-line current');
    assert.ok(withX2.lineToLineKA < plain.lineToLineKA);
    assert.equal(withX2.threePhaseKA, plain.threePhaseKA, 'three-phase does not use negative sequence');
  });

  it('is identical to today when no negative-sequence reactance is entered', () => {
    assert.deepEqual(run(generator({})).B.lineToLineKA, run(generator({}), { solver: 'radial' }).B.lineToLineKA);
  });
});

describe('Governing fault', () => {
  it('includes the double-line-to-ground current', () => {
    assert.equal(governingFault({ threePhaseKA: 20, lineToGroundKA: 22, doubleLineGroundKA: 25 })?.kind, 'double-line-to-ground');
    assert.equal(governingFault({ threePhaseKA: 20, lineToGroundKA: 26, doubleLineGroundKA: 25 })?.kind, 'line-to-ground');
    assert.equal(governingFault({ threePhaseKA: 20, doubleLineGroundKA: 18 })?.kind, 'three-phase');
  });
});
