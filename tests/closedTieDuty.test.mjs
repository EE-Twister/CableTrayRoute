import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildClosedTieDuty, isNormallyOpenTie } from '../analysis/closedTieDuty.mjs';
import { buildStudyAlerts } from '../src/one-line/studyAlertsModel.mjs';
import { runShortCircuit } from '../analysis/shortCircuit.mjs';
import { buildExampleProject, buildEquipmentListFile } from '../scripts/exampleTwoUtilityPlant.mjs';

const parts = (ratingA = 30, ratingB = 65) => [
  { id: 'BA', type: 'bus', tag: 'BUS-A', interrupt_rating_ka: ratingA, connections: [{ target: 'TIE' }] },
  { id: 'TIE', type: 'breaker', tag: 'TIE', props: { state: 'open', normally_open: true }, connections: [{ target: 'BB' }] },
  { id: 'BB', type: 'bus', tag: 'BUS-B', interrupt_rating_ka: ratingB, connections: [] },
  { id: 'CB', type: 'breaker', tag: 'CB-A', interrupt_rating_ka: 25, connections: [] }
];
const results = { shortCircuit: { BA: { threePhaseKA: 20 }, BB: { threePhaseKA: 18 } } };

describe('Closed-tie fault duty', () => {
  it('recognises a normally-open breaker', () => {
    assert.equal(isNormallyOpenTie(parts()[1]), true);
    assert.equal(isNormallyOpenTie(parts()[3]), false);
  });
  it('adds both sides and flags equipment rated below the total', () => {
    const [duty] = buildClosedTieDuty(parts(), results.shortCircuit);
    assert.equal(duty.closedKA, 38);
    assert.deepEqual(duty.overDuty.map(item => item.tag), ['BUS-A']);
  });
  it('reports nothing when every rating covers the closed-tie total', () => {
    const [duty] = buildClosedTieDuty(parts(65, 65), results.shortCircuit);
    assert.deepEqual(duty.overDuty, []);
  });
  it('skips a tie without two studied buses', () => {
    assert.deepEqual(buildClosedTieDuty(parts(), { BA: { threePhaseKA: 20 } }), []);
  });
  it('appears in the study alerts', () => {
    const alerts = buildStudyAlerts(parts(), results).filter(alert => alert.kind === 'closedTie');
    assert.equal(alerts.length, 1);
    assert.match(alerts[0].message, /TIE closed/);
  });

  const provenance = (r, x, kv = 0.48) => ({ totalR: r, totalX: x, faultBusVoltageKV: kv, segments: [] });
  const withProvenance = () => ({
    BA: { threePhaseKA: 0.48 / (Math.sqrt(3) * Math.hypot(0.002, 0.01)), impedanceProvenance: provenance(0.002, 0.01) },
    BB: { threePhaseKA: 0.48 / (Math.sqrt(3) * Math.hypot(0.004, 0.02)), impedanceProvenance: provenance(0.004, 0.02) }
  });

  it('solves the closed tie as a network when impedance data is present', () => {
    const results = withProvenance();
    const [duty] = buildClosedTieDuty(parts(), results);
    assert.equal(duty.method, 'network');
    const sum = results.BA.threePhaseKA + results.BB.threePhaseKA;
    duty.sides.forEach(side => assert.ok(side.closedKA > side.openKA && side.closedKA <= sum + 1e-9));
    // each side sees its own closed-tie current, not one shared total
    assert.notEqual(duty.sides[0].closedKA, duty.sides[1].closedKA);
  });

  it('lets the tie impedance reduce the closed current', () => {
    const bolted = buildClosedTieDuty(parts(), withProvenance())[0].sides[0].closedKA;
    const components = parts();
    components[1].props.tie_r_ohm = 0.01;
    components[1].props.tie_x_ohm = 0.05;
    const limited = buildClosedTieDuty(components, withProvenance())[0].sides[0].closedKA;
    assert.ok(limited < bolted);
  });

  it('falls back to the sum when a side has no impedance data', () => {
    const results = withProvenance();
    delete results.BB.impedanceProvenance;
    assert.equal(buildClosedTieDuty(parts(), results)[0].method, 'sum');
  });

  it('closes the tie in the generated two-utility example', async () => {
    const example = await buildExampleProject(buildEquipmentListFile());
    const components = example.project.oneLine.sheets[0].components;
    const results = runShortCircuit(structuredClone(components), { cables: example.project.cables || [] });
    const duties = buildClosedTieDuty(components, results);
    const duty = duties.find(item => item.tieId === 'TIE-AB');
    assert.ok(duty, 'TIE-AB is studied');
    assert.equal(duty.method, 'network');
    const [a, b] = duty.sides;
    assert.ok(a.closedKA > a.openKA && b.closedKA > b.openKA);
    assert.ok(a.closedKA < a.openKA + b.openKA + 1e-9);
  });

  it('proposes a medium-voltage rating for medium-voltage gear', () => {
    // Two 13.8 kV buses rated 31.5 kA, about 19 kA each, X/R 15: about 38 kA with the tie closed.
    const side = kA => {
      const z = 13.8 / (Math.sqrt(3) * kA);
      return { threePhaseKA: kA, prefaultKV: 13.8, impedanceProvenance: provenance(z / Math.hypot(1, 15), 15 * z / Math.hypot(1, 15), 13.8) };
    };
    const components = [
      { id: 'A', type: 'bus', tag: 'SWGR-A', interrupting_rating_ka: 31.5, connections: [{ target: 'TIE' }] },
      { id: 'TIE', type: 'breaker', tag: 'TIE', props: { normally_open: true }, connections: [{ target: 'B' }] },
      { id: 'B', type: 'bus', tag: 'SWGR-B', interrupting_rating_ka: 31.5, connections: [] }
    ];
    const alerts = buildStudyAlerts(components, { shortCircuit: { A: side(19), B: side(19) } }).filter(alert => alert.kind === 'closedTie');
    assert.equal(alerts.length, 2);
    // 40 kA from the C37.06 series, not 42 kA from the low-voltage series.
    alerts.forEach(alert => assert.equal(alert.fix?.to, 40));
  });

  it('keeps the low-voltage series for low-voltage gear', () => {
    const results = withProvenance();
    const alert = buildStudyAlerts(parts(), { shortCircuit: results }).find(item => item.kind === 'closedTie' && item.tag === 'BUS-A');
    assert.ok(alert?.fix && [10, 14, 18, 22, 25, 30, 35, 42, 50, 65, 100, 150, 200].includes(alert.fix.to));
  });
});
