/**
 * Weight correction factor for several cables in one conduit, and its use in Pull Cards and pull sets.
 */
import assert from 'node:assert/strict';
import { pullWeightCorrection } from '../analysis/pullWeightCorrection.mjs';
import { buildPullCard } from '../analysis/pullCards.mjs';
import { buildPullGroupSuggestions } from '../analysis/cablePullGroups.mjs';

const close = (actual, expected, tolerance, label) => assert.ok(
  Math.abs(actual - expected) <= tolerance, `${label}: ${actual}, expected ${expected}`
);

// One cable: no correction. Four or more: 1.4.
assert.equal(pullWeightCorrection({ cableCount: 1 }).factor, 1);
assert.equal(pullWeightCorrection({ cableCount: 4 }).factor, 1.4);

// Three cables, D = 4, d = 1.25: D/d = 3.2, cradled. d/(D-d) = 1.25/2.75 = 0.45455,
// w = 1 + 4/3 x 0.20661 = 1.2755.
const cradled = pullWeightCorrection({ cableCount: 3, cableDiameterIn: 1.25, conduitInnerDiameterIn: 4 });
assert.equal(cradled.configuration, 'cradled');
close(cradled.factor, 1.2755, 1e-4, 'cradled');

// Three cables, D = 3, d = 1.25: D/d = 2.4, triangular. d/(D-d) = 0.71429, w = 1/sqrt(1 - 0.51020) = 1.4289.
const triangular = pullWeightCorrection({ cableCount: 3, cableDiameterIn: 1.25, conduitInnerDiameterIn: 3 });
assert.equal(triangular.configuration, 'triangular');
close(triangular.factor, 1.4289, 1e-4, 'triangular');

// Two cables use the triangular equation: D/d = 3, d/(D-d) = 0.5, w = 1/sqrt(0.75) = 1.1547.
close(pullWeightCorrection({ cableCount: 2, cableDiameterIn: 1, conduitInnerDiameterIn: 3 }).factor, 1.1547, 1e-4, 'two cables');

// Conduit not given: the fullest legal conduit. 3 at 40% fill: D/d = sqrt(3/0.4) = 2.7386,
// w = 1 + 4/3 x (1/1.7386)^2 = 1.4411. 2 at 31%: D/d = sqrt(2/0.31) = 2.5400, w = 1/sqrt(1 - (1/1.54)^2) = 1.3150.
close(pullWeightCorrection({ cableCount: 3 }).factor, 1.4411, 1e-4, 'three, conduit unknown');
close(pullWeightCorrection({ cableCount: 2 }).factor, 1.3150, 1e-4, 'two, conduit unknown');
assert.equal(pullWeightCorrection({ cableCount: 3 }).assumed, true);

// Three cables need D/d of at least 1 + 2/sqrt(3) = 2.155.
assert.equal(pullWeightCorrection({ cableCount: 3, cableDiameterIn: 1.25, conduitInnerDiameterIn: 2.5 }).factor, null);

// Pull card: three 2 lb/ft cables, 500 ft of level conduit, friction 0.35.
// Uncorrected: 6 x 0.35 x 500 = 1050 lbf. With w = 1.2755: 1339.3 lbf.
const pull = (step, extra = {}) => ({
  pull_number: 1, cable_type: 'Power', cable_count: 3, total_length: 500,
  cables: ['A', 'B', 'C'].map(tag => ({ tag, diameter: 1.25, weight: 2, schedule_match: true, ...extra })),
  breakdown: [{ type: 'straight', length: 500, ...step }],
});
const assumptions = { conduitInnerDiameterIn: 4 };
const inConduit = buildPullCard(pull({ conduit_id: 'C-1' }), { assumptions });
close(inConduit.max_tension_lbs, 1339.3, 0.1, 'conduit pull');
assert.equal(inConduit.weight_correction.configuration, 'cradled');

// In tray the cables lie on rollers, so there is no correction.
close(buildPullCard(pull({ tray_id: 'T-1' }), { assumptions }).max_tension_lbs, 1050, 0.1, 'tray pull');

// Bend: the factor also multiplies the capstan exponent. 500 ft, then 90 degrees at 3 ft:
// arc 4.7124 ft adds 6 x 0.35 x 1.27548 x 4.7124 = 12.62, then x e^(0.35 x 1.27548 x pi/2) = x 2.0163.
// (1339.25 + 12.62) x 2.0163 = 2725.8 lbf.
const bent = pull({ conduit_id: 'C-1', start: [0, 0, 0], end: [500, 0, 0] });
bent.breakdown.push({ type: 'straight', length: 0.0001, conduit_id: 'C-1', start: [500, 0, 0], end: [500, 0.0001, 0] });
close(buildPullCard(bent, { assumptions: { ...assumptions, pullDirection: 'forward' } }).max_tension_lbs, 2725.8, 1, 'bend');

// Cables that can't fit: no tension, and the card says why.
const tooTight = buildPullCard(pull({ conduit_id: 'C-1' }), { assumptions: { conduitInnerDiameterIn: 2.5 } });
assert.equal(tooTight.max_tension_lbs, null);
assert.match(tooTight.coverage_warnings.join(' '), /do not fit/);

// Optimal Route pull sets: two cables in conduit use 1.3150, in tray 1.
const set = type => {
  const route_segments = [{ type, start: [0, 0, 0], end: [100, 0, 0], length: 100 }];
  const cable = name => ({ name, weight: 1, diameter: 1, maxTension: 5000, maxSidewallPressure: 500, allowed_cable_group: 'P', voltage: '480' });
  const result = buildPullGroupSuggestions(
    [{ cable: 'A', route_segments }, { cable: 'B', route_segments }],
    [cable('A'), cable('B')], { incomingTensionLbf: 10 }
  );
  return [...result.suggestions, ...result.reviewGroups][0].plan.maxTension;
};
// 10 lbf in, then 2 lb/ft x 0.35 x 1.35 (static friction) x 100 ft = 94.5 lbf, times 1.3150 in conduit.
close(set('tray'), 104.5, 0.01, 'pull set in tray');
close(set('conduit'), 10 + 94.5 * 1.3150, 0.05, 'pull set in conduit');
console.log('pull weight correction: ok');
