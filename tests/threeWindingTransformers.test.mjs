import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runShortCircuit } from '../analysis/shortCircuit.mjs';

const run = (comps, opts = {}) => runShortCircuit(structuredClone(comps), opts);
const close = (a, b, tolerance, label) => assert.ok(Math.abs(a - b) <= tolerance, `${label}: ${a} vs ${b}`);
const add = (a, b) => ({ r: a.r + b.r, x: a.x + b.x });
const scale = (a, k) => ({ r: a.r * k, x: a.x * k });
const inv = z => { const d = z.r * z.r + z.x * z.x; return { r: z.r / d, x: -z.x / d }; };
const par = (a, b) => inv(add(inv(a), inv(b)));
const zOf = entry => ({ r: entry.impedanceProvenance.totalR, x: entry.impedanceProvenance.totalX });
const mag = z => Math.hypot(z.r, z.x);

// 25/10/5 MVA, 115/13.8/4.16 kV; pairwise impedances are on the smaller winding of each pair.
const T3 = (extra = {}) => ({
  id: 'T1', type: 'transformer', subtype: 'three_winding', kva_hv: 25000, kva_lv: 10000, kva_tv: 5000,
  volts_hv: 115000, volts_lv: 13800, volts_tv: 4160, z_hv_lv_percent: 8, z_hv_tv_percent: 10, z_lv_tv_percent: 12, xr_ratio: 20,
  primary_connection: 'Delta', secondary_connection: 'Wye (Grounded)', tertiary_connection: 'Delta',
  connections: [{ target: 'LV', sourcePort: 1 }, { target: 'TV', sourcePort: 2 }], ...extra
});
const plant = (tertiary = [], transformer = {}) => [
  { id: 'U', type: 'utility_source', voltage: 115000, thevenin_mva: 5000, xr_ratio: 15, connections: [{ target: 'HV' }] },
  { id: 'HV', type: 'bus', subtype: 'Bus', voltage: 115000, connections: [{ target: 'T1', targetPort: 0 }] },
  T3(transformer),
  { id: 'LV', type: 'bus', subtype: 'Bus', voltage: 13800, connections: [] },
  { id: 'TV', type: 'bus', subtype: 'Bus', voltage: 4160, connections: tertiary },
  ...(tertiary.length ? [{ id: 'M1', type: 'motor_load', hp: 1000, volts: 4160, pf: 0.88, efficiency: 95, lr_current_pu: 6, connections: [] }] : [])
];

// star legs in percent on 25 MVA: HL = 8 x 25/10, HT = 10 x 25/5, LT = 12 x 25/5
const STAR = { h: 0.5 * (20 + 50 - 60), l: 0.5 * (20 + 60 - 50), t: 0.5 * (50 + 60 - 20) };
const ohm = (percent, kv) => {
  const z = (percent / 100) * ((kv * kv) / 25);
  const root = Math.sqrt(1 + 20 * 20);
  return { r: z / root, x: (z * 20) / root };
};

describe('Three-winding transformers', () => {
  it('a fault on one secondary sees the source plus its two star legs', () => {
    const results = run(plant(), { zeroSequence: 'off' });
    const zsLV = scale(zOf(run(plant(), { solver: 'radial', zeroSequence: 'off' }).HV), (13.8 / 115) ** 2);
    const expectedLV = add(zsLV, add(ohm(STAR.h, 13.8), ohm(STAR.l, 13.8)));
    close(zOf(results.LV).r, expectedLV.r, 1e-9, 'LV R');
    close(zOf(results.LV).x, expectedLV.x, 1e-9, 'LV X');
    const zsTV = scale(zOf(run(plant(), { solver: 'radial', zeroSequence: 'off' }).HV), (4.16 / 115) ** 2);
    const expectedTV = add(zsTV, add(ohm(STAR.h, 4.16), ohm(STAR.t, 4.16)));
    close(zOf(results.TV).x, expectedTV.x, 1e-9, 'TV X');
    assert.equal(results.LV.impedanceProvenance.solver, 'network');
    assert.equal(results.LV.requiredInputs, undefined, 'a solved three-winding bus is not withheld');
  });

  it('adds a motor on the tertiary through the star: Z_L + ((Z_s + Z_H) in parallel with (Z_T + Z_M))', () => {
    const base = run(plant(), { zeroSequence: 'off' });
    const withMotor = run(plant([{ target: 'M1' }]), { zeroSequence: 'off' });
    const zsLV = scale(zOf(run(plant(), { solver: 'radial', zeroSequence: 'off' }).HV), (13.8 / 115) ** 2);
    // motor: Z = U^2 / S x 1/LRC at 4.16 kV, R/X 0.15 (medium voltage under 1 MW), referred to 13.8 kV
    const kva = (1000 * 0.746) / (0.95 * 0.88);
    const zMag = (4.16 ** 2 / (kva / 1000)) / 6;
    const x = zMag / Math.sqrt(1 + 0.15 ** 2);
    const zMotorLV = scale({ r: 0.15 * x, x }, (13.8 / 4.16) ** 2);
    const viaTertiary = add(scale(ohm(STAR.t, 4.16), (13.8 / 4.16) ** 2), zMotorLV);
    const expected = add(ohm(STAR.l, 13.8), par(add(zsLV, ohm(STAR.h, 13.8)), viaTertiary));
    close(zOf(withMotor.LV).r, expected.r, 1e-6, 'R');
    close(zOf(withMotor.LV).x, expected.x, 1e-6, 'X');
    assert.ok(withMotor.LV.threePhaseKA > base.LV.threePhaseKA);
  });

  it('zero sequence: HV delta, LV grounded wye, TV delta gives Z_L + (Z_H in parallel with Z_T) at the LV bus', () => {
    const results = run(plant());
    const expectedZ0 = add(ohm(STAR.l, 13.8), par(ohm(STAR.h, 13.8), ohm(STAR.t, 13.8)));
    const z1 = zOf(results.LV);
    const v = (13.8 * 1.1) / Math.sqrt(3);
    close(results.LV.lineToGroundKA, (3 * v) / mag(add(add(z1, z1), expectedZ0)), 0.011, 'line-to-ground');
    assert.equal(results.LV.impedanceProvenance.zeroSequence.open, false);
  });

  it('zero sequence: the delta windings trap it, so the tertiary bus has no line-to-ground path', () => {
    assert.equal(run(plant()).TV.lineToGroundKA, 0);
  });

  it('falls back, with the reason, when a pairwise impedance is missing', () => {
    const comps = plant([], { z_lv_tv_percent: undefined });
    delete comps[2].z_lv_tv_percent;
    const results = run(comps);
    assert.equal(results.LV.impedanceProvenance.solver, undefined);
    assert.ok((results.LV.warnings || []).some(message => /three winding kVA ratings and the three pairwise impedances|three-winding/i.test(message)), JSON.stringify(results.LV.warnings));
  });
});

describe('IEC K_T on a three-winding transformer', () => {
  // K_T = 0.95 c_max / (1 + 0.6 x_T) on each winding pair's own rated power, applied to the pair before the star
  const xr = 20;
  const share = xr / Math.sqrt(1 + xr * xr);
  const kT = percent => (0.95 * 1.10) / (1 + 0.6 * (percent / 100) * share);
  const corrected = [20 * kT(8), 50 * kT(10), 60 * kT(12)];
  const STAR_K = { h: 0.5 * (corrected[0] + corrected[1] - corrected[2]), l: 0.5 * (corrected[0] + corrected[2] - corrected[1]), t: 0.5 * (corrected[1] + corrected[2] - corrected[0]) };

  it('corrects the pairs, not the star legs, on an IEC run', () => {
    const results = run(plant(), { zeroSequence: 'off', method: 'IEC' });
    const source = zOf(run(plant(), { solver: 'radial', zeroSequence: 'off', method: 'IEC' }).HV);
    const expected = add(scale(source, (13.8 / 115) ** 2), add(ohm(STAR_K.h, 13.8), ohm(STAR_K.l, 13.8)));
    close(zOf(results.LV).r, expected.r, 1e-9, 'LV R');
    close(zOf(results.LV).x, expected.x, 1e-9, 'LV X');
    const withZero = run(plant(), { method: 'IEC' });
    assert.ok(withZero.LV.impedanceProvenance.zeroSequence.assumptions.some(text => /K_T applied to each winding pair/.test(text)));
  });

  it('uses the corrected star legs where more than one winding is fed (so correcting the legs instead would differ)', () => {
    const rootXr = Math.sqrt(1 + xr * xr);
    const legPuK = percent => ({ r: percent / 100 / rootXr, x: (percent / 100 * xr) / rootXr });
    const feed = target => ({ id: 'F', type: 'utility_source', voltage: target === 'HV' ? 115000 : 13800, thevenin_mva: 5000, xr_ratio: 15, connections: [{ target }] });
    const sourceOnly = run([feed('HV'), { id: 'HV', type: 'bus', subtype: 'Bus', voltage: 115000, connections: [] }], { zeroSequence: 'off', method: 'IEC' });
    const sourcePuK = { r: (sourceOnly.HV.impedanceProvenance.totalR * 25) / (115 * 115), x: (sourceOnly.HV.impedanceProvenance.totalX * 25) / (115 * 115) };
    const comps = [
      { ...feed('HV'), id: 'U' }, { id: 'HV', type: 'bus', subtype: 'Bus', voltage: 115000, connections: [{ target: 'T1', targetPort: 0 }] },
      { ...feed('LV'), id: 'U2' }, { id: 'LV', type: 'bus', subtype: 'Bus', voltage: 13800, connections: [{ target: 'T1', targetPort: 1 }] },
      { ...T3(), connections: [{ target: 'TV', sourcePort: 2 }], primary_connection: 'Wye (Grounded)', secondary_connection: 'Wye (Grounded)', tertiary_connection: 'Wye (Grounded)' },
      { id: 'TV', type: 'bus', subtype: 'Bus', voltage: 4160, connections: [] }
    ];
    const got = run(comps, { zeroSequence: 'off', method: 'IEC' }).TV.impedanceProvenance;
    const viaH = add(sourcePuK, legPuK(STAR_K.h));
    const viaL = add(sourcePuK, legPuK(STAR_K.l));
    const expected = add(legPuK(STAR_K.t), par(viaH, viaL));
    close((got.totalX * 25) / (4.16 * 4.16), expected.x, 1e-9, 'X');
    close((got.totalR * 25) / (4.16 * 4.16), expected.r, 1e-9, 'R');
    // the same sum with each star leg scaled by its own pair's K_T would not match
    const wrong = add(legPuK(STAR.t * kT(12)), par(add(sourcePuK, legPuK(STAR.h * kT(8))), add(sourcePuK, legPuK(STAR.l * kT(8)))));
    assert.ok(Math.abs(wrong.x - expected.x) > 1e-6, `the alternatives differ by ${Math.abs(wrong.x - expected.x)}`);
  });

  it('leaves the uncorrected star on an ANSI run', () => {
    const results = run(plant(), { zeroSequence: 'off', method: 'ANSI' });
    const source = zOf(run(plant(), { solver: 'radial', zeroSequence: 'off', method: 'ANSI' }).HV);
    const expected = add(scale(source, (13.8 / 115) ** 2), add(ohm(STAR.h, 13.8), ohm(STAR.l, 13.8)));
    close(zOf(results.LV).x, expected.x, 1e-9, 'LV X');
  });
});

describe('Autotransformers and grounding transformers', () => {
  const lv = (extra = {}) => [
    { id: 'U', type: 'utility_source', voltage: 13800, thevenin_mva: 500, xr_ratio: 10, connections: [{ target: 'MV' }] },
    { id: 'MV', type: 'bus', subtype: 'Bus', voltage: 13800, connections: [{ target: 'T1', targetPort: 0 }] },
    { id: 'T1', type: 'transformer', kva: 1500, percent_z: 5.75, voltage_primary: 13800, voltage_secondary: 480, xr_ratio: 6,
      primary_connection: 'Delta', secondary_connection: 'Delta', connections: [{ target: 'LV', sourcePort: 1 }], ...extra },
    { id: 'LV', type: 'bus', subtype: 'Bus', voltage: 480, connections: [] }
  ];

  it('an autotransformer with both windings grounded passes zero sequence through, like YNyn', () => {
    const auto = run(lv({ subtype: 'auto_transformer', primary_connection: 'Wye (Grounded)', secondary_connection: 'Wye (Grounded)' }));
    const twoWinding = run(lv({ primary_connection: 'Wye (Grounded)', secondary_connection: 'Wye (Grounded)' }));
    assert.ok(auto.LV.lineToGroundKA > 0);
    assert.equal(auto.LV.lineToGroundKA, twoWinding.LV.lineToGroundKA);
    assert.ok(auto.LV.impedanceProvenance.zeroSequence.assumptions.some(note => /autotransformer/i.test(note)));
  });

  it('a grounding transformer on an otherwise ungrounded bus gives a line-to-ground path of its own impedance', () => {
    const none = run(lv());
    assert.equal(none.LV.lineToGroundKA, 0, 'delta-delta alone: no ground path');
    const comps = lv();
    comps[3].connections = [{ target: 'GT' }];
    comps.push({ id: 'GT', type: 'transformer', subtype: 'grounding_transformer', kva: 500, percent_z: 6, xr_ratio: 10, primary_connection: 'Zig-Zag', secondary_connection: 'Zig-Zag', connections: [] });
    const grounded = run(comps);
    const z1 = zOf(grounded.LV);
    const root = Math.sqrt(1 + 100);
    const z0 = (0.06 * (0.48 ** 2 / 0.5));
    const expected = (3 * (0.48 * 1.05) / Math.sqrt(3)) / mag(add(add(z1, z1), { r: z0 / root, x: (z0 * 10) / root }));
    close(grounded.LV.lineToGroundKA, expected, 0.011, 'line-to-ground');
    assert.equal(grounded.LV.threePhaseKA, none.LV.threePhaseKA, 'a grounding bank carries no positive-sequence current');
  });
});

describe('Three-winding transformer fed from any winding', () => {
  // per unit on 25 MVA; the source is 5000 MVA at X/R 15 in every case
  const pu = (entry, kv) => ({ r: (entry.impedanceProvenance.totalR * 25) / (kv * kv), x: (entry.impedanceProvenance.totalX * 25) / (kv * kv) });
  const root15 = Math.sqrt(1 + 15 * 15);
  const sourcePu = { r: 0.005 / root15, x: (0.005 * 15) / root15 };
  const root20 = Math.sqrt(1 + 20 * 20);
  const legPu = percent => ({ r: percent / 100 / root20, x: (percent / 100 * 20) / root20 });
  const utility = (id, kv, target) => ({ id, type: 'utility_source', voltage: kv * 1000, thevenin_mva: 5000, xr_ratio: 15, connections: [{ target, ...(id === 'U2' ? { targetPort: 1 } : {}) }] });
  const bus = (id, kv, connections = []) => ({ id, type: 'bus', subtype: 'Bus', voltage: kv * 1000, connections });
  const unit = connections => ({
    ...T3(), connections,
    primary_connection: 'Wye (Grounded)', secondary_connection: 'Wye (Grounded)', tertiary_connection: 'Wye (Grounded)'
  });

  it('gives the same per-unit impedance between two windings whichever one is fed (reciprocity)', () => {
    const fromHV = run([utility('U', 115, 'HV'), bus('HV', 115, [{ target: 'T1', targetPort: 0 }]), unit([{ target: 'LV', sourcePort: 1 }]), bus('LV', 13.8)], { zeroSequence: 'off' });
    const fromLV = run([utility('U', 13.8, 'LV'), bus('LV', 13.8, [{ target: 'T1', targetPort: 1 }]), unit([{ target: 'HV', sourcePort: 0 }]), bus('HV', 115)], { zeroSequence: 'off' });
    const a = pu(fromHV.LV, 13.8);
    const b = pu(fromLV.HV, 115);
    close(a.r, b.r, 1e-9, 'R');
    close(a.x, b.x, 1e-9, 'X');
    close(a.x, sourcePu.x + legPu(STAR.h).x + legPu(STAR.l).x, 1e-9, 'X equals the source plus the two star legs');
    assert.equal(fromLV.HV.impedanceProvenance.solver, 'network');
  });

  it('with sources on two windings, a fault on the third sees the two paths in parallel', () => {
    const comps = [
      utility('U', 115, 'HV'), bus('HV', 115, [{ target: 'T1', targetPort: 0 }]),
      { ...utility('U2', 13.8, 'LV'), connections: [{ target: 'LV' }] }, bus('LV', 13.8, [{ target: 'T1', targetPort: 1 }]),
      unit([{ target: 'TV', sourcePort: 2 }]), bus('TV', 4.16)
    ];
    const result = run(comps, { zeroSequence: 'off' });
    const viaH = add(sourcePu, legPu(STAR.h));
    const viaL = add(sourcePu, legPu(STAR.l));
    const expected = add(legPu(STAR.t), par(viaH, viaL));
    const got = pu(result.TV, 4.16);
    close(got.r, expected.r, 1e-9, 'R');
    close(got.x, expected.x, 1e-9, 'X');
  });
});
