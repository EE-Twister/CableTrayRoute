/**
 * LR-XFMR-DAMAGE: transformer damage curve by C57.109 category and percent Z.
 * LR C9-PHASE-SHIFT: delta-wye 0.58 and 0.87 shifts.
 * Published values: https://skm.com/applicationguides11.html and applicationguides23.html.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { transformerDamageCategory, transformerDamageNameplate, transformerDamagePoints, transformerSourcePercentZ } from '../../analysis/tcc/transformerDamageModel.mjs';
import { deltaWyeCountToSource, isDeltaWye, primaryDamageShift, transformerConnections } from '../../analysis/tcc/transformerPhaseShift.mjs';
import { checkCoordination, greedyCoordinate } from '../../analysis/tccAutoCoord.mjs';
import { buildCTIRows } from '../../reports/coordinationReport.mjs';
import { runShortCircuit } from '../../analysis/shortCircuit.mjs';
import { buildTransformerDamageCurve } from '../../analysis/tcc/equipmentOverlayModel.mjs';
import { placeBus, placeTransformer, placeUtility } from '../helpers/oneLinePlacementFixture.mjs';

const near = (actual, expected, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} vs ${expected}`);

describe('damage categories', () => {
  it('follow the kVA limits', () => {
    assert.deepEqual([500, 501, 5000, 5001, 30000, 30001].map(kva => transformerDamageCategory(kva)), ['I', 'II', 'II', 'III', 'III', 'IV']);
    assert.deepEqual([500, 1667, 1668, 10001].map(kva => transformerDamageCategory(kva, 1)), ['I', 'II', 'III', 'IV']);
  });

  it('add the mechanical limit from 70% or 50% of the largest through-fault', () => {
    // Category II at 5.75%: from 0.7 / 0.0575 = 12.17 x at 2 / 0.7² = 4.08 s to 17.39 x at 2 s.
    const two = transformerDamagePoints({ kva: 1500, percentZ: 5.75 }).points;
    near(two.at(-2).multiple, 12.1739, 1e-4);
    near(two.at(-2).time, 4.0816, 1e-4);
    near(two.at(-1).multiple, 17.3913, 1e-4);
    assert.equal(two.at(-1).time, 2);
    // Category III at 8%: from 6.25 x at 2 / 0.5² = 8 s to 12.5 x at 2 s.
    const three = transformerDamagePoints({ kva: 10000, percentZ: 8 }).points;
    assert.deepEqual(three.at(-2), { multiple: 6.25, time: 8 });
    assert.deepEqual(three.at(-1), { multiple: 12.5, time: 2 });
    // Infrequent faults keep the thermal limit: 1250 / 12.5² would be 8 s; the C57.109 line gives 8.2 s.
    const thermal = transformerDamagePoints({ kva: 10000, percentZ: 8, frequentFaults: false }).points;
    assert.equal(thermal.at(-1).multiple, 12.5);
    near(thermal.at(-1).time, 8.14, 0.05);
    // Category I at 2%: I²t = 1250 to 50 x, 0.5 s.
    assert.deepEqual(transformerDamagePoints({ kva: 300, percentZ: 2 }).points.at(-1), { multiple: 50, time: 0.5 });
  });

  // The largest through-fault of Categories III and IV is limited by the transformer plus the system:
  // https://selinc.com/api/download/3193/?lang=en, and Imax = 1/(XS + XT) above 5 MVA in the Siemens PTI paper
  // https://assets.new.siemens.com/siemens/assets/api/uuid:1ee58faa-74d0-45ad-946b-e82898acf77d/AdvancedProtectionAssessmentDamageCurvesWhitePaperAugust2024_original.pdf
  it('includes the source impedance above 5 MVA', () => {
    // 7% + 1%: 1 / 0.08 = 12.5 x at 2 s, and half of it, 6.25 x, at 2 / 0.5² = 8 s.
    const large = transformerDamagePoints({ kva: 30000, percentZ: 7, sourcePercentZ: 1 });
    assert.deepEqual(large.points.slice(-2).map(point => [point.multiple, Number(point.time.toFixed(6))]), [[6.25, 8], [12.5, 2]]);
    assert.match(large.note, /with 1% source impedance/);
    assert.equal(large.sourceMissing, false);
    const alone = transformerDamagePoints({ kva: 30000, percentZ: 7 });
    near(alone.points.at(-1).multiple, 14.2857, 1e-4);
    assert.match(alone.note, /source impedance is not included/);
    assert.equal(alone.sourceMissing, true);
    // Category II uses the transformer alone.
    const small = transformerDamagePoints({ kva: 5000, percentZ: 5, sourcePercentZ: 1 });
    assert.equal(small.points.at(-1).multiple, 20);
    assert.doesNotMatch(small.note, /source/);
  });

  it('takes the source impedance from Short Circuit', () => {
    // 30 MVA on a 3000 MVA source: 30 / 3000 = 1%, whichever method and voltage factor the study used.
    const rating = { kva: 30000, z: 7, xr: 20, primaryKV: 230, secondaryKV: 34.5 };
    const drawing = [placeUtility('U', 230, 3000, ['HV']), placeBus('HV', 230, ['T']), placeTransformer('T', rating, 'LV'), placeBus('LV', 34.5)];
    for (const method of ['ANSI', 'IEC']) {
      const study = runShortCircuit(drawing, { method });
      near(transformerSourcePercentZ(study.T, 30000), 1, 0.002);
      const curve = buildTransformerDamageCurve(drawing[2], 230000, 3, study.T);
      // the placed unit is delta-wye with a solidly grounded wye, so its primary device carries 1/sqrt(3)
      near(Math.max(...curve.curve.map(point => point.current)) / curve.fla, 12.5 / Math.sqrt(3), 0.005);
      assert.equal(curve.estimated, false);
    }
    assert.equal(transformerSourcePercentZ(undefined, 30000), null);
    // A three-winding unit fed at its tertiary: 3000 MVA there, against 260 MVA through the unit at the secondary.
    const side = (name, prefaultKV, mva) => ({ side: name, prefaultKV, threePhaseKA: 1.05 * mva / (Math.sqrt(3) * prefaultKV) });
    const windings = [side('primary', 230, 300), side('secondary', 34.5, 260), side('tertiary', 13.8, 3000)];
    near(transformerSourcePercentZ({ reportedSide: 'primary', windings }, 30000), 1, 1e-9);
    const alone = buildTransformerDamageCurve(drawing[2], 230000, 3);
    assert.equal(alone.estimated, true);
    assert.match(alone.basis, /source impedance is not included/);
  });

  it('keeps the mechanical limit of Category IV for infrequent faults', () => {
    // SEL: above 30 MVA "the curve represents both the frequent and the infrequent fault occurrences". The Siemens
    // PTI paper applies the fault count up to 30 MVA only, and SKM guide 11 table 5 has one heading for both.
    const curve = transformerDamagePoints({ kva: 50000, percentZ: 8, frequentFaults: false });
    assert.deepEqual(curve.points.slice(-2), [{ multiple: 6.25, time: 8 }, { multiple: 12.5, time: 2 }]);
    assert.equal(curve.mechanical, true);
    assert.match(curve.note, /frequent and infrequent/);
  });

  it('knows dry type and asks for the impedance', () => {
    assert.equal(transformerDamageNameplate({ cooling: 'ONAN' }, 'LV', [13800, 480]).dry, false);
    assert.equal(transformerDamageNameplate({ insulation_medium: 'Dry type' }, 'LV', [13800, 480]).dry, true);
    assert.equal(transformerDamageNameplate({ props: { cooling: 'AN' } }, 'LV', [13800, 480]).dry, true);
    assert.equal(transformerDamageNameplate({}, 'LV', [480, 208]).dry, true);
    assert.deepEqual(transformerDamagePoints({ kva: 75, percentZ: 4, dry: true }).points, [{ multiple: 3.5, time: 100 }, { multiple: 11.2, time: 10 }, { multiple: 25, time: 2 }]);
    assert.match(transformerDamagePoints({ kva: 2500 }).note, /enter the impedance/);
  });
});

describe('phase shift', () => {
  it('reads the connections, or the vector group', () => {
    assert.deepEqual(transformerConnections({ props: { vector_group: 'Dyn11' } }), { primary: 'delta', secondary: 'wye-grounded' });
    assert.deepEqual(transformerConnections({ vector_group: 'YNd1' }), { primary: 'wye-grounded', secondary: 'delta' });
    assert.equal(isDeltaWye({ primary_connection: 'Delta', secondary_connection: 'Wye (Grounded)' }), true);
    assert.equal(isDeltaWye({ primary_connection: 'Wye (Grounded)', secondary_connection: 'Wye (Grounded)' }), false);
    near(primaryDamageShift({ vector_group: 'Dyn11' }).factor, 0.57735, 1e-5);
    near(primaryDamageShift({ vector_group: 'Dd0' }).factor, 0.866, 1e-3);
    assert.equal(primaryDamageShift({ primary_connection: 'Delta', secondary_connection: 'Wye (Ungrounded)' }).factor, 1);
    assert.equal(primaryDamageShift({}).factor, 1);
  });

  it('counts the delta-wye transformers above a device', () => {
    const parts = { SRC: {}, FU: {}, T1: { type: 'transformer', vector_group: 'Dyn11' }, CB: {}, T2: { type: 'transformer', vector_group: 'Dyn1' }, CB2: {} };
    const up = { CB2: ['T2'], T2: ['CB'], CB: ['T1'], T1: ['FU'], FU: ['SRC'], SRC: [] };
    const flow = { get: id => ({ upstream: up[id] }) };
    assert.deepEqual(['FU', 'CB', 'CB2'].map(id => deltaWyeCountToSource(id, flow, key => parts[key])), [0, 1, 2]);
  });

  // Straight log-log curves with t = k / I²: a primary device at 1.155 times the secondary current is
  // 1.333 times faster. At 10 kA three-phase the primary takes 0.65 s and the secondary 0.3 s: a 0.35 s
  // gap. Line-to-line, the secondary carries 8.66 kA and takes 0.3 / 0.75 = 0.4 s, so the gap is 0.25 s.
  const inverse = (name, timeAt10kA) => ({ name, minCurve: [1000, 100000].map(current => ({ current, time: timeAt10kA * (10000 / current) ** 2 })), get maxCurve() { return this.minCurve; } });
  const primary = { ...inverse('Primary', 0.65), deltaWyeCount: 0 };
  const secondary = { ...inverse('Secondary', 0.3), deltaWyeCount: 1 };
  primary.minCurve = inverse('Primary', 0.65).minCurve;
  secondary.maxCurve = inverse('Secondary', 0.3).minCurve;

  it('checks a line-to-line fault across a delta-wye transformer', () => {
    assert.equal(checkCoordination({ ...primary, deltaWyeCount: 1 }, secondary, [10000], 0.3).coordinated, true, 'same side: three-phase only');
    const result = checkCoordination(primary, secondary, [10000], 0.3);
    assert.equal(result.coordinated, false);
    const [violation] = result.violations;
    assert.equal(violation.faultType, 'line-to-line');
    assert.equal(violation.current, 10000);
    near(violation.downstreamCurrent, 8660.25, 0.01);
    near(violation.gap, 0.25, 1e-6);
  });

  it('passes the shift through Auto-Coordinate and the CTI report', () => {
    const relay = (id, pickup, deltaWyeCount) => ({ id, device: { id, name: id, type: 'relay', iec60255: true, curveFamily: 'NI', settings: { pickup, tms: 0.1 } }, overrides: {}, deltaWyeCount });
    const chain = [relay('Secondary', 1000, 1), relay('Primary', 1500, 0)];
    const same = greedyCoordinate(chain.map(entry => ({ ...entry, deltaWyeCount: 0 })), 20000);
    const across = greedyCoordinate(chain, 20000);
    assert.equal(across.results[1].found, true);
    assert.ok(across.results[1].timeDial > same.results[1].timeDial, `${across.results[1].timeDial} > ${same.results[1].timeDial}`);
    const rows = buildCTIRows(chain, across, 20000);
    const lineToLine = rows.filter(row => /line-to-line/.test(row['Test Current (A)']));
    assert.equal(lineToLine.length, 5);
    assert.ok(rows.every(row => row['Pass/Fail'] !== 'FAIL'), rows.map(row => row['Pass/Fail']).join());
    assert.equal(buildCTIRows(chain, same, 20000).length, 5);
  });
});
