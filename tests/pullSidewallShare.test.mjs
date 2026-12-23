import assert from 'node:assert/strict';
import { buildPullGroupSuggestions } from '../analysis/cablePullGroups.mjs';
import { buildPullCard } from '../analysis/pullCards.mjs';
import { cablesAlike, pullWeightCorrection, sidewallPressureShare } from '../analysis/pullWeightCorrection.mjs';

const close = (actual, expected, tolerance, label) => assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} should be ${expected}`);

// Pressure on the worst cable, by arrangement: one T/R, two and triangular wT/2R, cradled (3w-2)T/3R.
// https://www.polywater.com/en/knowledge-hub/coefficient-in-cable-pulling-part-4/
const share = (configuration, factor, alike = true) => sidewallPressureShare({ configuration, factor }, alike).share;
assert.equal(share('single', 1), 1);
close(share('two-cable', 1.32), 0.66, 1e-9, 'two cables');
close(share('triangular', 1.5), 0.75, 1e-9, 'triangle');
close(share('cradled', 1.25), 1.75 / 3, 1e-9, 'cradled');
// A wide conduit, D/d = 5: cradled w = 1 + 4/3 x (1/4)^2 = 1.0833 and (3w - 2)/3 = 0.417, but in a triangle w = 1 / sqrt(1 - 1/16)
// = 1.0328 and w/2 = 0.516. Nothing keeps the cables out of the triangle, so the larger one counts.
close(sidewallPressureShare(pullWeightCorrection({ cableCount: 3, cableDiameterIn: 1, conduitInnerDiameterIn: 5 }), true).share, 0.516, 0.001, 'wide conduit');
// No formula, or one source only (four or more cables): the whole tension on one cable.
assert.equal(share('complex', 1.4), 1);
assert.equal(share('cradled', 1.25, false), 1);
assert.equal(share('tray', 1), 1);
assert.equal(cablesAlike([1, 1.1]), true);
assert.equal(cablesAlike([1, 1.2]), false);
assert.equal(cablesAlike([1, null]), false);

// Three 1/C 4/0 AWG copper THHN, 0.626 in, in 2 in EMT, 2.067 in inside (inputs of the example in the Southwire
// Power Cable Installation Guide, bend radius 2.91 ft). w = 1 + 4/3 (0.626 / 1.441)^2 = 1.2516, share = (3w - 2)/3 = 0.5850.
// The same guide's limit is 500 lbf/ft. With 948 lbf leaving the bend: 0.5850 x 948 / 2.91 = 190.6 lbf/ft, not 325.8.
const correction = pullWeightCorrection({ cableCount: 3, cableDiameterIn: 0.626, conduitInnerDiameterIn: 2.067 });
close(sidewallPressureShare(correction, true).share * 948 / 2.91, 190.6, 0.1, 'Southwire example');

const steps = (first, second) => [
  { ...first, length: 400, start: [0, 0, 0], end: [400, 0, 0] },
  { ...second, length: 50, start: [400, 0, 0], end: [400, 50, 0] },
];
const card = (route, diameters = [0.626, 0.626, 0.626]) => buildPullCard({
  pull_number: 1, cable_type: 'Power', cable_count: 3, total_length: 450, breakdown: route, route_segments: route, pull_checks: [],
  cables: diameters.map((diameter, index) => ({ tag: `C${index}`, diameter, weight: 0.711, allowable_tension_lbf: 1692.8, allowable_sidewall_pressure_lbf_ft: 500, schedule_match: true })),
}, { assumptions: { coeffFriction: 0.4, conduitInnerDiameterIn: 2.067, bendRadiusFt: 2.91, pullDirection: 'forward' } });
const overRadius = result => result.tension_trace.find(step => step.type === 'bend').tensionOut / 2.91;
const conduit = card(steps({ conduit_id: 'C1' }, { conduit_id: 'C2' }));
close(conduit.max_sidewall_pressure, 0.585 * overRadius(conduit), 0.3, 'pull card in conduit');
assert.match(conduit.sidewall_share.note, /three cradled cables, 0\.58 here|three cradled cables, 0\.59 here/);
// A bend that touches a tray, and cables that are not alike, keep the whole tension on one cable.
const mixed = card(steps({ conduit_id: 'C1' }, { tray_id: 'T1' }));
close(mixed.max_sidewall_pressure, overRadius(mixed), 0.1, 'conduit to tray');
const unlike = card(steps({ conduit_id: 'C1' }, { conduit_id: 'C2' }), [0.626, 0.626, 0.4]);
close(unlike.max_sidewall_pressure, overRadius(unlike), 0.1, 'unlike cables');
console.log('sidewall pressure of several cables: ok');

// Optimal Route pull sets: 500 lbf/ft is the limit of one cable, and it was multiplied by three for a set of three.
// Three cables in the fullest conduit NEC allows: w = 1.441, share = (3 x 1.441 - 2)/3 = 0.774,
// so the set may reach T/R = 500 / 0.774 = 646 lbf/ft, not 1,500.
const set = (type, count, sizes = [], conductors = '1') => {
  const route_segments = [
    { type, start: [0, 0, 0], end: [300, 0, 0], length: 300 },
    { type, start: [300, 0, 0], end: [300, 20, 0], length: 20 },
  ];
  const cables = Array.from({ length: count }, (_, index) => ({ name: `S${index}`, conductors, weight: 0.711, diameter: sizes[index] || 0.626, maxTension: 1692.8, maxSidewallPressure: 500, allowed_cable_group: 'P', voltage: '480' }));
  const result = buildPullGroupSuggestions(cables.map(item => ({ cable: item.name, route_segments })), cables, {
    coeffFriction: 0.5, defaultBendRadiusFt: 3, pullerCapacityLbf: 1e5, ropeCapacityLbf: 1e5, gripCapacityLbf: 1e5,
    anchorageCapacityLbf: 1e5, sheaveCapacityLbf: 1e5, maxPullLengthFt: 1000, incomingTensionLbf: 100, pullDirection: 'forward',
  });
  return [...result.suggestions, ...result.reviewGroups][0];
};
const three = set('conduit', 3);
close(three.plan.allowableSidewallPressure, 500, 1e-9, 'limit of one cable');
close(three.plan.assumptions.sidewallShare.share, 0.774, 0.001, 'cradled share of the fullest conduit');
// Straight: 100 + 2.133 lb/ft x 0.5 x 1.35 (static friction) x 1.441 x 300 ft = 722 lbf. Bend: the arc of 4.712 ft adds
// 2.133 x 0.7206 x 4.712 = 7.2, then x e^(0.7206 x pi/2) = x 3.102: 2,263 lbf. T/R = 754, on the worst cable 0.774 x 754 = 584.
close(three.plan.continuousPull.maxSidewallPressure, 584, 1, 'three cables in conduit');
assert.equal(three.plan.continuousPull.pass, false, '754 lbf/ft used to pass against 1,500');
assert.match(three.reasons.join(' '), /three cradled cables/);
// In tray: 100 + 431.9 = 531.9, + 2.133 x 0.5 x 4.712 = 5.0, x e^(0.5 x pi/2) = x 2.193: 1,177.7 lbf over 3 ft, all of it.
close(set('tray', 3).plan.continuousPull.maxSidewallPressure, 392.6, 0.2, 'three cables in tray');
// Cables that are not alike: the whole tension on one cable.
assert.equal(set('conduit', 3, [0.626, 0.626, 1]).plan.assumptions.sidewallShare.share, 1);
console.log('sidewall pressure of pull sets: ok');

// Tension limit of a set. T = 0.008 x n x CMA, less 20% for more than three conductors (Cerrowire, USA Wire & Cable and
// Priority Wire, addresses in pullWeightCorrection.mjs). 4/0 AWG copper: 0.008 x 211,600 = 1,692.8 lbf for one cable.
const limitOf = group => group.plan.cableAllowableTension;
close(limitOf(set('conduit', 3)), 5078.4, 0.01, 'three conductors: 3 x 1,692.8');
close(limitOf(set('conduit', 4)), 5416.96, 0.01, 'four conductors: 0.8 x 4 x 1,692.8, it was 6,771');
close(limitOf(set('conduit', 2, [], '3/C')), 0.8 * 2 * 1692.8, 0.01, 'two cables of three conductors are six conductors');
assert.match(set('tray', 4).reasons.join(' '), /20% below/);
close(limitOf(set('conduit', 2, [], '')), 0.8 * 2 * 1692.8, 0.01, 'a missing conductor count takes the lower limit');
console.log('tension limit of pull sets: ok');
