/** One pull typed by hand, against hand calculations, and the words and chart made from it. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildPullTable } from '../analysis/pullCards.mjs';
import { describePulls, describeTypedPull, pullBarRows } from '../analysis/answers/pullAnswers.mjs';
import { pullProfile, pullShare, typedPullCard, typedPullProblems } from '../analysis/pullProfile.mjs';
import { chartNode } from '../src/components/chartKit.mjs';
import { findLayoutProblems } from '../src/components/svgLayoutCheck.mjs';
import { tensionChart } from '../src/pull-cards/tensionChart.mjs';

const input = { weight: 2, diameter: 1, count: 1, conduitId: 4, friction: 0.35, maxTension: 1000, maxSidewall: 500, reelTension: null, direction: 'auto' };
const runs = [{ length: 100, bendDeg: 90, radius: 3 }, { length: 50 }];
const near = (actual, expected, by = 0.1) => assert.ok(Math.abs(actual - expected) <= by, `${actual} is not near ${expected}`);

describe('a typed pull', () => {
  it('gives the tension of a hand calculation from both ends', () => {
    const card = typedPullCard(input, runs);
    // From the start: 100 ft x 2 lb/ft x 0.35 = 70 lbf. The bend is 3 ft x 1.5708 = 4.712 ft long, 3.30 lbf more, and
    // multiplies by e^(0.35 x 1.5708) = 1.7329: 73.30 x 1.7329 = 127.0 lbf. The last 50 ft add 35: 162.0 lbf.
    near(card.direction_comparison.forward.max_tension_lbs, 162.0);
    near(card.direction_comparison.forward.max_sidewall_pressure, 127.0 / 3);
    // From the far end: (35 + 3.30) x 1.7329 + 70 = 136.4 lbf, so that end is better.
    near(card.direction_comparison.reverse.max_tension_lbs, 136.4);
    assert.equal(card.pull_direction, 'reverse');
    near(card.total_length_ft, 154.7);
    assert.match(describeTypedPull(card).headline, /^The highest tension is 136 lbf\. The pull is within both limits\.$/);
    assert.match(describeTypedPull(card).meaning, /Set the reel at the far end.*Pulled the other way the highest tension is 162 lbf\./);
  });

  it('takes each bend with its own angle and radius', () => {
    const card = typedPullCard({ ...input, direction: 'forward' }, [{ length: 100, bendDeg: 45, radius: 5 }]);
    // 70 + 5 x 0.7854 x 0.7 = 72.75, x e^(0.35 x 0.7854) = 1.3164: 95.77 lbf, over 5 ft: 19.2 lbf/ft.
    near(card.max_tension_lbs, 95.8);
    near(card.max_sidewall_pressure, 19.2);
  });

  it('adds the height, and takes it off on the way back', () => {
    const forward = typedPullCard({ ...input, direction: 'forward' }, [{ length: 50, rise: 30 }]);
    // sin 0.6, cos 0.8: 2 x 50 x (0.35 x 0.8 + 0.6) = 88 lbf up, 2 x 50 x (0.28 - 0.6) below 0 down, so 0.
    near(forward.max_tension_lbs, 88);
    near(forward.direction_comparison.reverse.max_tension_lbs, 0);
  });

  it('says what is missing by its field and row', () => {
    const wrong = typedPullProblems({ ...input, weight: null, count: 1.5, diameter: 5 }, [{ row: 2, length: 10, rise: 20 }, { row: 3, length: null, bendDeg: 200 }]);
    assert.deepEqual(wrong.map(item => [item.field, item.row]), [['weight', undefined], ['count', undefined], ['conduitId', undefined], ['rise', 2], ['length', 3], ['bendDeg', 3]]);
    // A blank run before a bend was taken as 0 ft: 41 lbf instead of 136 lbf, and a pass.
    assert.deepEqual(typedPullProblems(input, [{ row: 1, length: null, bendDeg: 90 }, { row: 2, length: 50 }]).map(item => [item.field, item.row]), [['length', 1]]);
    assert.deepEqual(typedPullProblems(input, [{ row: 1, length: 0, bendDeg: 90 }, { row: 2, length: 50 }]), []);
    assert.deepEqual(typedPullProblems(input, runs), []);
  });

  it('is over a limit when one of the two is', () => {
    const card = typedPullCard({ ...input, maxTension: 100 }, runs);
    assert.deepEqual([pullShare(card).status, Math.round(pullShare(card).share)], ['fail', 136]);
    assert.match(describeTypedPull(card).headline, /over the tension limit, at 136% of it/);
    const noLimits = describeTypedPull(typedPullCard({ ...input, maxTension: null, maxSidewall: null }, runs));
    assert.equal(noLimits.status, 'info', 'without limits there is no pass');
  });
});

describe('tension along the pull', () => {
  it('goes through every run and bend', () => {
    const card = typedPullCard({ ...input, direction: 'forward' }, runs);
    const profile = pullProfile(card);
    assert.deepEqual(profile.points.map(([at, tension]) => [Math.round(at * 10) / 10, Math.round(tension)]), [[0, 0], [100, 70], [104.7, 127], [154.7, 162]]);
    assert.deepEqual(profile.bends.map(bend => bend.degrees), [90]);
  });

  it('draws without words running into each other', () => {
    const many = Array.from({ length: 8 }, (_, index) => ({ length: 20 + index * 15, bendDeg: 45, radius: 3 }));
    for (const way of [runs, many, [{ length: 300 }]]) {
      for (const maxTension of [1000, 100, null]) {
        const model = tensionChart(typedPullCard({ ...input, maxTension }, way));
        for (const width of [280, 420, 760]) assert.deepEqual(findLayoutProblems(chartNode(model, { width })), [], `${way.length} runs, limit ${maxTension}, ${width} px`);
      }
    }
  });
});

describe('the pulls of a project', () => {
  const route = (cable, length, limits = {}) => ({ cable, status: 'ok', total_length: length, breakdown: [{ type: 'conduit', conduit_id: `C-${cable}`, length, start: [0, 0, 0], end: [length, 0, 0] }], pull_check: limits });
  const cables = [{ tag: 'A', from_tag: 'SWBD-1', to_tag: 'MCC-1', weight: 2 }, { tag: 'B', from_tag: 'MCC-1', to_tag: 'P-1', weight: 1, max_tension: 100, max_sidewall_pressure: 300 }, { tag: 'C' }];
  it('names the equipment, ranks by the limit and says what was not checked', () => {
    const { pulls } = buildPullTable([route('A', 100, { allowableTension: 1000, allowableSidewallPressure: 500 }), route('B', 400), route('C', 50)], cables);
    const a = pulls.find(pull => pull.cable_tags[0] === 'A');
    assert.deepEqual([a.from_tag, a.to_tag, a.routing_limits], ['SWBD-1', 'MCC-1', { tensionLbf: 1000, sidewallLbfFt: 500 }]);
    // B: 400 ft x 1 lb/ft x 0.35 = 140 lbf over its 100 lbf limit.
    const answer = describePulls(pulls, { leftOut: ['D'] });
    assert.equal(answer.status, 'fail');
    assert.equal(answer.headline, '1 of 3 pulls is over a limit.');
    assert.match(`${answer.worst.item} ${answer.worst.text}`, /Pull \d, B 140% of its tension limit/);
    assert.match(answer.coverage.text, /1 of 3 pulls was checked\. 2 were not\./);
    assert.match(answer.notes[0], /1 routed cable is in no pull: D\./);
    assert.deepEqual(answer.next.map(step => step.action), ['limits', 'routing-limits', 'weights']);
    const rows = pullBarRows(pulls);
    assert.match(rows.find(row => row.status === 'fail').label, /MCC-1 to P-1/);
    assert.equal(rows.filter(row => row.missing).length, 2);
  });
  it('is near the limit from 80%, as on the other pages', () => {
    // 400 ft x 1 lb/ft x 0.35 = 140 lbf: 88% of 160 lbf, 70% of 200 lbf.
    const at = allowableTension => buildPullTable([route('B', 400, { allowableTension, allowableSidewallPressure: 500 })], cables.map(cable => ({ ...cable, max_tension: undefined }))).pulls
      .map(pull => ({ ...pull, allowable_tension_lbs: allowableTension, allowable_sidewall_pressure: 500, max_tension_lbs: 140, tension_status: 'pass', sidewall_status: 'pass' }));
    assert.deepEqual([describePulls(at(160)).status, pullBarRows(at(160))[0].status], ['warn', 'warn']);
    assert.deepEqual([describePulls(at(200)).status, pullBarRows(at(200))[0].status], ['pass', 'pass']);
  });
  it('keeps a weight that was estimated apart', () => {
    const { pulls } = buildPullTable([route('C', 50)], [{ tag: 'C', weight_lb_ft: 1.2, weight_basis: 'estimate' }]);
    assert.equal(pulls[0].cables[0].weight_source, 'estimate');
    assert.equal(pulls[0].input_coverage_complete, false);
    assert.match(pulls[0].coverage_warnings.join(' '), /C: the cable weight is estimated from its size/);
  });
});
