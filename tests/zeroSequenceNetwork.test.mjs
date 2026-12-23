import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runShortCircuit } from '../analysis/shortCircuit.mjs';

const utility = (extra = {}) => ({ id: 'U', type: 'utility_source', tag: 'U', voltage: 13.8, thevenin_mva: 500, xr_ratio: 10, connections: [{ target: 'MV' }], ...extra });
const mediumBus = () => ({ id: 'MV', type: 'bus', subtype: 'Bus', tag: 'MV', voltage: 13.8, connections: [{ target: 'T1', targetPort: 0 }] });
const lowBus = () => ({ id: 'LV', type: 'bus', subtype: 'Bus', tag: 'LV', voltage: 0.48, connections: [] });
const transformer = (primary, secondary, extra = {}) => ({
  id: 'T1', type: 'transformer', tag: 'T1', kva: 1500, percent_z: 5.75, voltage_primary: 13.8, voltage_secondary: 0.48, xr_ratio: 6,
  primary_connection: primary, secondary_connection: secondary, connections: [{ target: 'LV', sourcePort: 1 }], ...extra
});
const plant = (primary, secondary, extra = {}, source = {}) => [utility(source), mediumBus(), transformer(primary, secondary, extra), lowBus()];
const run = (comps, opts = {}) => runShortCircuit(structuredClone(comps), opts);

const mag = z => Math.hypot(z.r, z.x);
const add = (a, b) => ({ r: a.r + b.r, x: a.x + b.x });
const scale = (a, k) => ({ r: a.r * k, x: a.x * k });
const par = (a, b) => {
  const inv = z => { const d = z.r * z.r + z.x * z.x; return { r: z.r / d, x: -z.x / d }; };
  return inv(add(inv(a), inv(b)));
};
const zOf = entry => ({ r: entry.impedanceProvenance.totalR, x: entry.impedanceProvenance.totalX });
const close = (a, b, tolerance, label) => assert.ok(Math.abs(a - b) <= tolerance, `${label}: ${a} vs ${b}`);

/** The positive-sequence pieces of the plant, in ohms at each voltage level. */
function pieces() {
  const base = run(plant('Delta', 'Wye (Grounded)'), { zeroSequence: 'off' });
  const ratioSq = (0.48 / 13.8) ** 2;
  const zsMV = zOf(base.MV);
  const zsLV = scale(zsMV, ratioSq);
  const ztLV = { r: zOf(base.LV).r - zsLV.r, x: zOf(base.LV).x - zsLV.x };
  return { zsMV, zsLV, ztLV, ztMV: scale(ztLV, 1 / ratioSq), z1LV: zOf(base.LV), base };
}
// ANSI (below 1 kV) uses a 1.05 voltage factor; the IEC path used above 1 kV uses c = 1.1.
const phaseKV = (prefaultKV, c = 1.05) => (prefaultKV * c) / Math.sqrt(3);
const lineToGroundKA = (v, z1, z0) => (3 * v) / mag(add(add(z1, z1), z0));

describe('Zero-sequence network', () => {
  it('Dyn, solidly grounded: a secondary fault sees only the transformer, so line-to-ground exceeds three-phase', () => {
    const { z1LV, ztLV } = pieces();
    const result = run(plant('Delta', 'Wye (Grounded)'));
    const expected = lineToGroundKA(phaseKV(0.48), z1LV, ztLV);
    close(result.LV.lineToGroundKA, expected, 0.011, 'I_LG');
    assert.ok(result.LV.lineToGroundKA > result.LV.threePhaseKA, 'line-to-ground exceeds three-phase');
    assert.equal(result.LV.threePhaseKA, pieces().base.LV.threePhaseKA, 'three-phase is untouched');
    assert.equal(result.LV.impedanceProvenance.zeroSequence.open, false);
    assert.ok(result.LV.impedanceProvenance.zeroSequence.assumptions.some(message => /equal to its positive-sequence/.test(message)));
    assert.equal(result.LV.warnings, undefined, 'assumptions are not warnings, which would hide the duty verdict');
  });

  it('YNyn: the source zero-sequence impedance is in series with the transformer', () => {
    const { z1LV, zsLV, ztLV } = pieces();
    const result = run(plant('Wye (Grounded)', 'Wye (Grounded)'));
    close(result.LV.lineToGroundKA, lineToGroundKA(phaseKV(0.48), z1LV, add(zsLV, ztLV)), 0.011, 'I_LG');
  });

  it('Dd and an ungrounded secondary wye leave no zero-sequence path, and say so', () => {
    for (const [primary, secondary] of [['Delta', 'Delta'], ['Wye (Grounded)', 'Wye (Ungrounded)']]) {
      const result = run(plant(primary, secondary));
      assert.equal(result.LV.lineToGroundKA, 0, `${primary}/${secondary}`);
      assert.equal(result.LV.impedanceProvenance.zeroSequence.open, true);
      assert.equal(result.LV.threePhaseKA, pieces().base.LV.threePhaseKA, 'three-phase is untouched');
      assert.equal(result.LV.validity, 'evaluated');
    }
  });

  it('a resistance-grounded neutral limits line-to-ground current to about V / R', () => {
    const { z1LV, ztLV } = pieces();
    const result = run(plant('Delta', 'Wye (Grounded)', { neutral_grounding: { primary: 'solid', secondary: 'resistive', secondary_ohms: 0.5 } }));
    const expected = lineToGroundKA(phaseKV(0.48), z1LV, add(ztLV, { r: 1.5, x: 0 }));
    close(result.LV.lineToGroundKA, expected, 0.006, 'I_LG');
    close(result.LV.lineToGroundKA, phaseKV(0.48) / 0.5, 0.03, 'about V/R');
  });

  it('a grounded-wye primary over a delta secondary: the primary bus sees the transformer in parallel with the source', () => {
    const { z1LV, zsMV, ztMV } = pieces();
    const result = run(plant('Wye (Grounded)', 'Delta'));
    const z1MV = zOf(result.MV);
    close(result.MV.lineToGroundKA, lineToGroundKA(phaseKV(13.8, 1.1), z1MV, par(zsMV, ztMV)), 0.011, 'primary-bus I_LG');
    assert.equal(result.LV.lineToGroundKA, 0, 'the delta secondary is isolated');
    assert.ok(z1LV.r > 0);
  });

  // Zero-sequence current in one winding needs a balancing current in the other, and an ungrounded wye has no
  // return: the unit is an open circuit. Star-star with one neutral grounded, case (b) of
  // https://archive.nptel.ac.in/content/storage2/courses/108107028/module4/lecture7/lecture7.pdf
  it('a grounded wye opposite an ungrounded wye is no ground source, on either side', () => {
    const { zsMV, base } = pieces();
    const primary = run(plant('Wye (Grounded)', 'Wye (Ungrounded)'));
    // Only the utility feeds a ground fault at the primary bus. The unit used to stand in parallel with it.
    close(primary.MV.lineToGroundKA, lineToGroundKA(phaseKV(13.8, 1.1), zOf(primary.MV), zsMV), 0.011, 'primary-bus I_LG');
    assert.equal(primary.MV.lineToGroundKA, run(plant('Delta', 'Wye (Ungrounded)')).MV.lineToGroundKA);
    // On an ungrounded supply nothing feeds one at all.
    assert.equal(run(plant('Wye (Grounded)', 'Wye (Ungrounded)', {}, { grounding: 'ungrounded' })).MV.lineToGroundKA, 0);
    assert.ok(run(plant('Wye (Grounded)', 'Delta', {}, { grounding: 'ungrounded' })).MV.lineToGroundKA > 0, 'a delta still gives a path');
    const secondary = run(plant('Wye (Ungrounded)', 'Wye (Grounded)'));
    assert.equal(secondary.LV.lineToGroundKA, 0); // was the same as for a delta primary, 31.8 kA
    assert.equal(secondary.LV.impedanceProvenance.zeroSequence.open, true);
    assert.ok(secondary.LV.impedanceProvenance.zeroSequence.assumptions.some(message => /no ground path/.test(message)));
    assert.equal(secondary.LV.threePhaseKA, base.LV.threePhaseKA);
    assert.ok(run(plant('Wye (Ungrounded)', 'Zig-zag')).LV.lineToGroundKA > 0, 'a zig-zag winding balances itself');
  });

  it('a delta primary leaves the source zero-sequence impedance alone at the primary bus', () => {
    const { zsMV } = pieces();
    const result = run(plant('Delta', 'Wye (Grounded)'));
    close(result.MV.lineToGroundKA, lineToGroundKA(phaseKV(13.8, 1.1), zOf(result.MV), zsMV), 0.011, 'primary-bus I_LG');
  });

  it('keeps today\'s result when the transformer connections are not entered', () => {
    const comps = plant('Delta', 'Wye (Grounded)');
    delete comps[2].primary_connection;
    delete comps[2].secondary_connection;
    const withNetwork = run(comps);
    const without = run(comps, { zeroSequence: 'off' });
    assert.equal(withNetwork.LV.lineToGroundKA, without.LV.lineToGroundKA);
    assert.equal(withNetwork.LV.impedanceProvenance.zeroSequence.solver, 'positive-sequence-assumed');
    assert.match(withNetwork.LV.impedanceProvenance.zeroSequence.reason, /not specified/);
  });

  it('falls back, rather than guessing a ground path, for an unspecified generator neutral', () => {
    const comps = plant('Delta', 'Wye (Grounded)');
    comps[0] = { ...utility(), id: 'U', type: 'generator', rated_kva: 5000, xdpp_pu: 0.2 };
    delete comps[0].thevenin_mva;
    const result = run(comps);
    assert.match(result.LV.impedanceProvenance.zeroSequence.reason, /generator neutral grounding is not specified/);
    assert.equal(result.LV.lineToGroundKA, run(comps, { zeroSequence: 'off' }).LV.lineToGroundKA);
  });

  it('an explicit zero-sequence impedance on the bus still wins', () => {
    const comps = plant('Delta', 'Delta');
    comps[3].z0 = { r: 0.01, x: 0.05 };
    const result = run(comps);
    assert.ok(result.LV.lineToGroundKA > 0);
    assert.equal(result.LV.impedanceProvenance.zeroSequence, undefined);
  });

  it('three-wire systems with no transformer keep z0 equal to z1', () => {
    const comps = [utility(), { id: 'MV', type: 'bus', subtype: 'Bus', voltage: 13.8, connections: [] }];
    const a = run(comps);
    assert.equal(a.MV.impedanceProvenance.zeroSequence, undefined);
    assert.equal(a.MV.lineToGroundKA, run(comps, { zeroSequence: 'off' }).MV.lineToGroundKA);
  });
});
