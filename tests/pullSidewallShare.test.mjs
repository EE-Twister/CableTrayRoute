import assert from 'node:assert/strict';
import { buildPullCard } from '../analysis/pullCards.mjs';
import { cablesAlike, pullWeightCorrection, sidewallPressureShare } from '../analysis/pullWeightCorrection.mjs';

const close = (actual, expected, tolerance, label) => assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} should be ${expected}`);

// Pressure on the worst cable, by arrangement: one T/R, two and triangular wT/2R, cradled (3w-2)T/3R, four or more wT/2R.
// https://www.polywater.com/en/knowledge-hub/coefficient-in-cable-pulling-part-4/
const share = (configuration, factor, alike = true) => sidewallPressureShare({ configuration, factor }, alike).share;
assert.equal(share('single', 1), 1);
close(share('two-cable', 1.32), 0.66, 1e-9, 'two cables');
close(share('triangular', 1.5), 0.75, 1e-9, 'triangle');
close(share('cradled', 1.25), 1.75 / 3, 1e-9, 'cradled');
close(share('complex', 1.4), 0.7, 1e-9, 'four cables');
// No published formula: the whole tension on one cable.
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
