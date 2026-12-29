/**
 * Unit tests for tccAutoCoord.mjs
 * Run with: node tests/tcc/tccAutoCoord.test.mjs
 */

import assert from 'assert';
import { readFile } from 'fs/promises';
import { scaleCurve } from '../../analysis/tccUtils.js';
import {
  interpolateTime,
  evaluateOperatingTime,
  checkCoordination,
  describeCoordinationResult,
  dialOverrideKey,
  findCoordinatingTimeDial,
  greedyCoordinate,
  generateFaultCurrents
} from '../../analysis/tccAutoCoord.mjs';
import {
  createDirectedConnectionMap,
  addDirectedConnection,
  collectAdjacentDeviceUids,
  collectAdjacentDeviceRelationships,
  collectNearestDirectionalDeviceUids
} from '../../analysis/tccContext.mjs';

function describe(name, fn) { console.log(name); fn(); }
function it(name, fn) {
  try { fn(); console.log('  \u2713', name); }
  catch (err) { console.log('  \u2717', name); console.error(err); process.exitCode = 1; }
}

const rawDevices = JSON.parse(await readFile('data/protectiveDevices.json', 'utf8'));
const breaker = JSON.parse(await readFile('tests/fixtures/adjustableBreaker.json', 'utf8'));
const ge = rawDevices.find(d => d.id === 'ge_multilin_750');

assert(ge, 'ge_multilin_750 device must exist in protectiveDevices.json');

describe('TCC one-line context selection', () => {
  it('selects nearest upstream and downstream protective device uids', () => {
    const flow = createDirectedConnectionMap(['UTIL', 'MAIN', 'XFMR', 'FEEDER', 'MOTOR']);
    addDirectedConnection(flow, 'UTIL', 'MAIN');
    addDirectedConnection(flow, 'MAIN', 'XFMR');
    addDirectedConnection(flow, 'XFMR', 'FEEDER');
    addDirectedConnection(flow, 'FEEDER', 'MOTOR');

    const devices = new Map([
      ['UTIL', 'component:UTIL'],
      ['MAIN', 'component:MAIN'],
      ['FEEDER', 'component:FEEDER']
    ]);

    assert.deepStrictEqual(
      [...collectAdjacentDeviceUids('XFMR', flow, devices, 4)],
      ['component:MAIN', 'component:FEEDER']
    );
    assert.deepStrictEqual(
      [...collectAdjacentDeviceRelationships('XFMR', flow, devices, 4)],
      [
        ['component:MAIN', 'upstream'],
        ['component:FEEDER', 'downstream']
      ]
    );
  });

  it('stops at the nearest protective device in each direction', () => {
    const flow = createDirectedConnectionMap(['UTILITY', 'RELAY', 'MAIN', 'XFMR', 'FEEDER', 'LOAD']);
    addDirectedConnection(flow, 'UTILITY', 'RELAY');
    addDirectedConnection(flow, 'RELAY', 'MAIN');
    addDirectedConnection(flow, 'MAIN', 'XFMR');
    addDirectedConnection(flow, 'XFMR', 'FEEDER');
    addDirectedConnection(flow, 'FEEDER', 'LOAD');

    const devices = new Map([
      ['UTILITY', 'component:UTILITY'],
      ['RELAY', 'component:RELAY'],
      ['MAIN', 'component:MAIN'],
      ['FEEDER', 'component:FEEDER']
    ]);

    assert.deepStrictEqual(
      [...collectNearestDirectionalDeviceUids('MAIN', flow, devices, 'upstream', 4)],
      ['component:RELAY']
    );
    assert.deepStrictEqual(
      [...collectNearestDirectionalDeviceUids('MAIN', flow, devices, 'downstream', 4)],
      ['component:FEEDER']
    );
  });
});

// ──────────────────────────────────────────────────────────────────────────────
describe('interpolateTime', () => {
  const curve = [
    { current: 100, time: 10 },
    { current: 1000, time: 1 }
  ];

  it('returns MIN_TIME for empty curve', () => {
    assert.strictEqual(interpolateTime([], 500), 1e-4);
  });

  it('returns MIN_TIME for null/undefined input', () => {
    assert.strictEqual(interpolateTime(null, 500), 1e-4);
    assert.strictEqual(interpolateTime(undefined, 500), 1e-4);
  });

  it('returns MIN_TIME for non-positive current', () => {
    assert.strictEqual(interpolateTime(curve, 0), 1e-4);
    assert.strictEqual(interpolateTime(curve, -10), 1e-4);
    assert.strictEqual(interpolateTime(curve, NaN), 1e-4);
  });

  it('returns first point time at exactly the first current', () => {
    assert.strictEqual(interpolateTime(curve, 100), 10);
  });

  it('returns null (no trip) below the curve minimum current instead of the first point time', () => {
    assert.strictEqual(interpolateTime(curve, 50), null);
    assert.strictEqual(interpolateTime(curve, 99), null);
  });

  it('holds the last point time for current > last current (no extrapolation)', () => {
    assert.strictEqual(interpolateTime(curve, 2000), 1);
    assert.strictEqual(interpolateTime(curve, 1000), 1);
  });

  it('interpolates in log-log space at geometric midpoint', () => {
    // Geometric midpoint of [100, 1000] is sqrt(100*1000) = 316.23
    // Log-log interpolated time = exp((log(10) + log(1)) / 2) = sqrt(10) ≈ 3.162
    const mid = Math.sqrt(100 * 1000);
    const t = interpolateTime(curve, mid);
    const expected = Math.sqrt(10);
    assert(Math.abs(t - expected) < 0.001, `Expected ~${expected.toFixed(3)}, got ${t.toFixed(3)}`);
  });

  it('handles single-point curve', () => {
    const single = [{ current: 500, time: 5 }];
    assert.strictEqual(interpolateTime(single, 100), null);
    assert.strictEqual(interpolateTime(single, 500), 5);
    assert.strictEqual(interpolateTime(single, 1000), 5);
  });

  it('result is finite and positive at and above the curve minimum current', () => {
    for (const I of [100, 300, 1000, 5000]) {
      const t = interpolateTime(curve, I);
      assert(Number.isFinite(t) && t > 0, `Expected positive finite at I=${I}, got ${t}`);
    }
  });
});

// ──────────────────────────────────────────────────────────────────────────────
describe('evaluateOperatingTime', () => {
  const curve = [
    { current: 100, time: 10 },
    { current: 1000, time: 1 }
  ];

  it('reports no-trip with a null time below the curve minimum current (pickup)', () => {
    const result = evaluateOperatingTime(curve, 50);
    assert.strictEqual(result.status, 'no-trip');
    assert.strictEqual(result.time, null);
  });

  it('leaves in-range times unchanged', () => {
    assert.deepStrictEqual(
      [100, Math.sqrt(100 * 1000), 1000].map(I => evaluateOperatingTime(curve, I).time),
      [100, Math.sqrt(100 * 1000), 1000].map(I => interpolateTime(curve, I))
    );
    const mid = evaluateOperatingTime(curve, Math.sqrt(100 * 1000));
    assert.strictEqual(mid.status, 'operates');
    assert(Math.abs(mid.time - Math.sqrt(10)) < 1e-9);
  });

  it('does not hold or extrapolate a time above the curve maximum current', () => {
    const result = evaluateOperatingTime(curve, 2000);
    assert.strictEqual(result.status, 'above-domain');
    assert.strictEqual(result.time, null);
  });

  it('reports no-curve for an empty curve instead of MIN_TIME', () => {
    assert.strictEqual(evaluateOperatingTime([], 500).status, 'no-curve');
    assert.strictEqual(evaluateOperatingTime([], 500).time, null);
  });

  it('applies the requested boundary at a vertical (duplicate-current) segment', () => {
    const vertical = [
      { current: 100, time: 10 },
      { current: 500, time: 2 },
      { current: 500, time: 0.05 },
      { current: 1000, time: 0.05 }
    ];
    assert.strictEqual(evaluateOperatingTime(vertical, 500, { boundary: 'lower' }).time, 0.05);
    assert.strictEqual(evaluateOperatingTime(vertical, 500, { boundary: 'upper' }).time, 2);
  });

  it('ignores the scaleCurve end-of-curve drop at the instantaneous ceiling on min and max curves', () => {
    const scaled = scaleCurve(breaker, { pickup: 160 });
    const ceiling = scaled.minCurve.at(-1).current;
    for (const curve of [scaled.minCurve, scaled.maxCurve]) {
      const atCeiling = evaluateOperatingTime(curve, ceiling, { boundary: 'lower' });
      assert.strictEqual(atCeiling.status, 'operates');
      assert(atCeiling.time > 1e-3, `Expected the instantaneous clearing time, got ${atCeiling.time}`);
    }
  });

  it('holds the instantaneous plateau time above the ceiling only when told the instantaneous ceiling', () => {
    const scaled = scaleCurve(ge, { pickup: 600 });
    const ceiling = scaled.settings.instantaneousMax;
    assert.strictEqual(scaled.minCurve.at(-1).current, ceiling);
    const plateau = evaluateOperatingTime(scaled.minCurve, ceiling, { boundary: 'lower' }).time;
    const held = evaluateOperatingTime(scaled.minCurve, 10000, { boundary: 'lower', instantaneousCeilingA: ceiling });
    assert.strictEqual(held.status, 'operates');
    assert.strictEqual(held.heldInstantaneous, true);
    assert.strictEqual(held.time, plateau);
    assert(held.time > 1e-3, `Expected the instantaneous time, got ${held.time}`);
    assert.strictEqual(evaluateOperatingTime(scaled.minCurve, 10000, { boundary: 'lower' }).status, 'above-domain');
  });

  it('does not hold a sloping inverse-time tail above its range', () => {
    const iec = rawDevices.find(d => d.id === 'iec_ni_relay');
    const scaled = scaleCurve(iec, {});
    const top = scaled.minCurve.at(-1).current;
    const result = evaluateOperatingTime(scaled.minCurve, top * 2, {
      boundary: 'lower',
      instantaneousCeilingA: scaled.settings.instantaneousMax
    });
    assert.strictEqual(result.status, 'above-domain');
    assert.strictEqual(result.time, null);
  });
});

// ──────────────────────────────────────────────────────────────────────────────
describe('generateFaultCurrents', () => {
  it('returns the requested number of points', () => {
    const pts = generateFaultCurrents(100, 10000, 20);
    assert.strictEqual(pts.length, 20);
  });

  it('first point is approximately minCurrentA', () => {
    const pts = generateFaultCurrents(100, 10000, 20);
    assert(Math.abs(pts[0] - 100) < 1e-6, `Expected ~100, got ${pts[0]}`);
  });

  it('last point is approximately maxCurrentA', () => {
    const pts = generateFaultCurrents(100, 10000, 20);
    assert(Math.abs(pts[pts.length - 1] - 10000) < 1e-6, `Expected ~10000, got ${pts[pts.length - 1]}`);
  });

  it('points are monotonically increasing', () => {
    const pts = generateFaultCurrents(1, 100000, 50);
    for (let i = 1; i < pts.length; i += 1) {
      assert(pts[i] > pts[i - 1], `Not monotonically increasing at index ${i}`);
    }
  });

  it('returns 2 points as minimum', () => {
    const pts = generateFaultCurrents(100, 10000, 1);
    assert(pts.length >= 2);
  });

  it('all points are positive and finite', () => {
    const pts = generateFaultCurrents(50, 50000, 30);
    pts.forEach(p => assert(Number.isFinite(p) && p > 0));
  });
});

// ──────────────────────────────────────────────────────────────────────────────
describe('checkCoordination', () => {
  const faultCurrents = generateFaultCurrents(100, 1000, 20); // below instantaneous threshold

  // Disable instantaneous so both devices operate on long-time inverse curves only.
  // This avoids the expected engineering constraint that two devices with instantaneous
  // at the same pickup threshold cannot be selectively coordinated above that current.
  const downstream = scaleCurve(breaker, { pickup: 160, time: 0.1, instantaneous: 0 });
  const upstreamOk = scaleCurve(breaker, { pickup: 160, time: 3.0, instantaneous: 0 });
  // Same settings as downstream — no coordination margin possible
  const upstreamBad = scaleCurve(breaker, { pickup: 160, time: 0.1, instantaneous: 0 });

  it('reports coordinated=true when upstream is significantly slower', () => {
    const result = checkCoordination(upstreamOk, downstream, faultCurrents, 0.3);
    assert.strictEqual(result.coordinated, true, 'Expected coordinated with 20× time ratio');
  });

  it('reports coordinated=false when upstream and downstream have same settings', () => {
    const result = checkCoordination(upstreamBad, downstream, faultCurrents, 0.3);
    assert.strictEqual(result.coordinated, false, 'Identical curves should not be coordinated');
  });

  it('violations have required fields', () => {
    const result = checkCoordination(upstreamBad, downstream, faultCurrents, 0.3);
    assert(result.violations.length > 0, 'Expected violations');
    const v = result.violations[0];
    assert('current' in v, 'Missing field: current');
    assert('upstreamMinTime' in v, 'Missing field: upstreamMinTime');
    assert('downstreamMaxTime' in v, 'Missing field: downstreamMaxTime');
    assert('gap' in v, 'Missing field: gap');
  });

  it('gap is less than margin when violation occurs', () => {
    const margin = 0.3;
    const result = checkCoordination(upstreamBad, downstream, faultCurrents, margin);
    result.violations.forEach(v => {
      assert(v.gap < margin, `Expected gap < ${margin}, got ${v.gap}`);
    });
  });

  it('returns empty violations when coordinated', () => {
    const result = checkCoordination(upstreamOk, downstream, faultCurrents, 0.3);
    assert.strictEqual(result.violations.length, 0);
  });

  it('handles margin=0 (all positive gaps pass)', () => {
    const result = checkCoordination(upstreamOk, downstream, faultCurrents, 0);
    assert.strictEqual(result.coordinated, true);
  });

  it('handles very large margin (forces violations)', () => {
    const result = checkCoordination(upstreamOk, downstream, faultCurrents, 1000);
    assert.strictEqual(result.coordinated, false);
  });

  it('handles invalid/missing inputs gracefully', () => {
    const result = checkCoordination(null, null, faultCurrents, 0.3);
    assert.strictEqual(typeof result.coordinated, 'boolean');
    assert(Array.isArray(result.violations));
  });

  it('treats an upstream device below its pickup as selective, like the CTI report', () => {
    const lowUpstream = scaleCurve(breaker, { pickup: 400, time: 3.0, instantaneous: 0 });
    const lowDownstream = scaleCurve(breaker, { pickup: 100, time: 0.1, instantaneous: 0 });
    const result = checkCoordination(lowUpstream, lowDownstream, [200], 0.3);
    assert.strictEqual(result.unevaluated.length, 0);
    assert.strictEqual(result.violations.length, 0);
    assert.strictEqual(result.coordinated, true);
  });

  it('does not claim coordination above either published curve domain', () => {
    const result = checkCoordination(upstreamOk, downstream, [2000], 0.3);
    assert.strictEqual(result.coordinated, false);
    assert.strictEqual(result.violations.length, 0);
    assert.strictEqual(result.unevaluated.length, 1);
    assert.strictEqual(result.unevaluated[0].upstreamStatus, 'above-domain');
    assert.strictEqual(result.unevaluated[0].downstreamStatus, 'above-domain');
  });

  it('does not claim coordination when every sample is below downstream pickup', () => {
    const result = checkCoordination(upstreamOk, downstream, [50, 100], 0.3);
    assert.strictEqual(result.coordinated, false);
    assert.strictEqual(result.comparisonCount, 0);
    assert.strictEqual(result.violations.length, 0);
  });
});

// ──────────────────────────────────────────────────────────────────────────────
describe('findCoordinatingTimeDial', () => {
  // Disable instantaneous to test long-time inverse curve coordination only
  // Without a list of settings the dial is searched for between 0.05 and 10.
  const freeDial = device => ({ ...device, settingOptions: undefined });
  const downstream = scaleCurve(breaker, { pickup: 160, time: 0.2, instantaneous: 0 });
  const faultCurrents = generateFaultCurrents(100, 700, 50); // stay below inst threshold (800A)

  it('finds a valid time dial for a coordinatable pair', () => {
    const r = findCoordinatingTimeDial(freeDial(breaker), { pickup: 160 }, downstream, faultCurrents, 0.3);
    assert.strictEqual(r.found, true, 'Should find a coordinating dial');
    assert(r.timeDial >= 0.05, `timeDial ${r.timeDial} below minimum`);
    assert(r.timeDial <= 10.0, `timeDial ${r.timeDial} above maximum`);
  });

  it('applying the returned dial achieves coordination', () => {
    const r = findCoordinatingTimeDial(freeDial(breaker), { pickup: 160 }, downstream, faultCurrents, 0.3);
    if (!r.found) return; // skip if not found (upstream check)
    const reScaled = scaleCurve(breaker, { pickup: 160, time: r.timeDial });
    const reCheck = checkCoordination(reScaled, downstream, faultCurrents, 0.3);
    assert.strictEqual(reCheck.coordinated, true, 'Re-check must confirm coordination');
  });

  it('uses longTimeDelay dial key for long-time devices when override already exists', () => {
    const longTimeDownstream = scaleCurve(ge, { pickup: 150, longTimeDelay: 0.2, instantaneous: 0, shortTimePickup: 0 });
    const longTimeFaultCurrents = generateFaultCurrents(100, 700, 50);
    const r = findCoordinatingTimeDial(
      freeDial(ge),
      { pickup: 150, longTimeDelay: 0.15, instantaneous: 0, shortTimePickup: 0 },
      longTimeDownstream,
      longTimeFaultCurrents,
      0.3
    );
    assert.strictEqual(r.found, true, 'Should find a coordinating dial for long-time relay');
    assert(Math.abs((r.scaledResult.settings?.longTimeDelay ?? 0) - r.timeDial) < 1e-6);
  });

  it('scaledResult has settings.time equal to timeDial', () => {
    const r = findCoordinatingTimeDial(freeDial(breaker), { pickup: 160 }, downstream, faultCurrents, 0.3);
    assert(r.scaledResult, 'scaledResult must be set');
    assert(
      Math.abs((r.scaledResult.settings?.time ?? 0) - r.timeDial) < 1e-6 ||
      r.scaledResult.settings?.longTimeDelay !== undefined,
      'scaledResult.settings.time should reflect the dial used'
    );
  });

  it('smaller margin produces a smaller or equal time dial', () => {
    const r1 = findCoordinatingTimeDial(freeDial(breaker), { pickup: 160 }, downstream, faultCurrents, 0.1);
    const r2 = findCoordinatingTimeDial(freeDial(breaker), { pickup: 160 }, downstream, faultCurrents, 0.5);
    if (r1.found && r2.found) {
      assert(r1.timeDial <= r2.timeDial + 1e-6, `Smaller margin should give smaller or equal dial: ${r1.timeDial} vs ${r2.timeDial}`);
    }
  });

  it('preserves pickup override in scaledResult', () => {
    const r = findCoordinatingTimeDial(freeDial(breaker), { pickup: 200 }, downstream, faultCurrents, 0.3);
    if (!r.found) return;
    // The curve should be scaled by pickup 200 not 160
    assert(r.scaledResult.settings?.pickup === 200 ||
           r.scaledResult.settings?.longTimePickup === 200, 'Pickup should be preserved');
  });

  it('always returns an object with required fields', () => {
    const r = findCoordinatingTimeDial(breaker, { pickup: 160, instantaneous: 0 }, downstream, faultCurrents, 0.3);
    assert('found' in r, 'found field must be present');
    assert('timeDial' in r, 'timeDial field must be present');
    assert('scaledResult' in r, 'scaledResult field must be present');
    assert('violations' in r, 'violations field must be present');
    assert(typeof r.found === 'boolean', 'found must be boolean');
    assert(typeof r.timeDial === 'number', 'timeDial must be number');
  });
});

// ──────────────────────────────────────────────────────────────────────────────
describe('greedyCoordinate', () => {
  // Use instantaneous:0 so devices operate on long-time inverse curves only
  const entries = [
    { id: 'load-breaker',   device: breaker, overrides: { pickup: 160, time: 0.1, instantaneous: 0 } },
    { id: 'feeder-breaker', device: breaker, overrides: { pickup: 160, time: 0.5, instantaneous: 0 } },
    { id: 'main-relay',     device: ge,  overrides: { pickup: 600, time: 1.0 } }
  ];

  it('returns one result per device entry', () => {
    const { results } = greedyCoordinate(entries, 50000, { margin: 0.3 });
    assert.strictEqual(results.length, entries.length);
  });

  it('first result has found=true (fixed reference device)', () => {
    const { results } = greedyCoordinate(entries, 50000, { margin: 0.3 });
    assert.strictEqual(results[0].found, true);
  });

  it('each result has required fields', () => {
    const { results } = greedyCoordinate(entries, 50000, { margin: 0.3 });
    results.forEach((r, i) => {
      assert('id' in r, `Result ${i} missing id`);
      assert('found' in r, `Result ${i} missing found`);
      assert('timeDial' in r, `Result ${i} missing timeDial`);
      assert('scaledResult' in r, `Result ${i} missing scaledResult`);
      assert('violations' in r, `Result ${i} missing violations`);
    });
  });

  it('returns allCoordinated as boolean', () => {
    const twoEntries = [
      { id: 'downstream', device: breaker, overrides: { pickup: 160, time: 0.1, instantaneous: 0 } },
      { id: 'upstream',   device: breaker, overrides: { pickup: 160, time: 5.0, instantaneous: 0 } }
    ];
    const { allCoordinated } = greedyCoordinate(twoEntries, 1000, { margin: 0.3 });
    assert(typeof allCoordinated === 'boolean');
  });

  it('works with exactly 2 devices', () => {
    const twoEntries = [
      { id: 'load',   device: breaker, overrides: { pickup: 160, time: 0.1, instantaneous: 0 } },
      { id: 'source', device: breaker, overrides: { pickup: 160, time: 0.5, instantaneous: 0 } }
    ];
    const { results } = greedyCoordinate(twoEntries, 1000, { margin: 0.3 });
    assert.strictEqual(results.length, 2);
  });

  it('returns 1 result for a single device (trivial)', () => {
    const single = [{ id: 'solo', device: breaker, overrides: { pickup: 160, time: 0.5, instantaneous: 0 } }];
    const { results, allCoordinated } = greedyCoordinate(single, 1000, { margin: 0.3 });
    assert.strictEqual(results.length, 1);
    assert(typeof allCoordinated === 'boolean');
  });

  it('returns empty results for empty input', () => {
    const { results } = greedyCoordinate([], 20000, { margin: 0.3 });
    assert.strictEqual(results.length, 0);
  });

  it('applied time dials pass re-check for each successive pair', () => {
    const twoEntries = [
      { id: 'downstream', device: breaker, overrides: { pickup: 160, time: 0.1, instantaneous: 0 } },
      { id: 'upstream',   device: breaker, overrides: { pickup: 160, time: 0.2, instantaneous: 0 } }
    ];
    const { results } = greedyCoordinate(twoEntries, 1000, { margin: 0.3 });
    const faultCurrents = generateFaultCurrents(100, 700, 50);
    for (let i = 1; i < results.length; i += 1) {
      if (!results[i].found) continue;
      const upScaled = results[i].scaledResult;
      const dnScaled = results[i - 1].scaledResult;
      const check = checkCoordination(upScaled, dnScaled, faultCurrents, 0.3);
      assert.strictEqual(check.coordinated, true,
        `Pair (${results[i - 1].id}, ${results[i].id}) must be coordinated after greedy pass`);
    }
  });
});

describe('devices without a time setting', () => {
  // S&C TCC 153-2, as recorded in the library: an SMU-20 fuse has one curve per rating and nothing to set.
  const byId = id => rawDevices.find(d => d.id === id);
  const pair = [{ id: '65E', device: byId('sc_smu20_65e_standard_14kv') }, { id: '100E', device: byId('sc_smu20_100e_standard_14kv') }];

  it('checks a fuse as it stands and never stretches its curve', () => {
    const { results, allCoordinated } = greedyCoordinate(pair, 3000, { margin: 0.1 });
    assert.strictEqual(allCoordinated, false);
    assert.strictEqual(results[1].found, false);
    assert.strictEqual(results[1].timeDial, null);
    assert.deepStrictEqual(results[1].scaledResult.minCurve, scaleCurve(pair[1].device, {}).minCurve);
    assert.ok(results[1].violations.length > 0);
    assert.match(describeCoordinationResult(results[1]), /no time setting to change, and its curve does not meet the margin/);
  });

  it('accepts a fuse that meets the margin by itself', () => {
    // Up to 1.3 kA the 100E starts to melt 0.043 s or more after the 65E has cleared.
    const { results } = greedyCoordinate(pair, 1000, { margin: 0.04 });
    assert.strictEqual(results[1].found, true, JSON.stringify(results[1].violations.slice(0, 2)));
    assert.strictEqual(results[1].timeDial, null);
    assert.match(describeCoordinationResult(results[1]), /meets the margin as it stands/);
  });

  it('turns only a setting that the device lists', () => {
    assert.strictEqual(dialOverrideKey({ type: 'breaker', settings: { pickup: 100 } }), null);
    assert.strictEqual(dialOverrideKey({ type: 'breaker', settings: { longTimePickup: 100, longTimeDelay: 4 } }), 'longTimeDelay');
    assert.strictEqual(dialOverrideKey({ type: 'breaker', settings: { delay: 0.2 } }), 'delay');
    assert.strictEqual(dialOverrideKey({ type: 'fuse', settings: { time: 1 } }), null);
    assert.strictEqual(dialOverrideKey(breaker), 'time');
    assert.strictEqual(dialOverrideKey(byId('iec_ni_relay')), 'tms');
  });
});

describe('devices with a list of time settings', () => {
  // IEC 60255-151 times, t = TMS × K / ((I / Is)^E - 1), constants in the NPAG chapter C1:
  // https://www.se.com/ww/en/tools/npag-online-re14y/pdf/C1-Overcurrent_Protection_for_Phase_and_Earthfaults.pdf
  const byId = id => rawDevices.find(d => d.id === id);
  const recheck = (entry, r, down, faultA) => checkCoordination(r.scaledResult, down, generateFaultCurrents(down.curve[0].current, faultA, 50), 0.3);

  it('takes the next higher setting, not the nearest one', () => {
    // NI 400 A over NI 100 A at TMS 0.1 and 1900 A. Downstream: 0.1 × 0.14 / (19^0.02 - 1) = 0.2308 s, 0.2424 s with
    // its +5%. Upstream: 0.14 / (4.75^0.02 - 1) = 4.423 s per TMS, 4.202 s with its -5%.
    // TMS >= (0.2424 + 0.3) / 4.202 = 0.129. The relay offers 0.1 and 0.2, and 0.1 leaves 0.178 s.
    const ni = byId('iec_ni_relay');
    const entries = [{ id: 'R1', device: ni, overrides: { tms: 0.1, pickup: 100 } }, { id: 'R2', device: ni, overrides: { pickup: 400 } }];
    const { results, allCoordinated } = greedyCoordinate(entries, 1900, { margin: 0.3 });
    assert.strictEqual(allCoordinated, true);
    assert.strictEqual(results[1].timeDial, 0.2);
    assert.strictEqual(results[1].scaledResult.settings.tms, 0.2);
    assert.strictEqual(recheck(entries[1], results[1], results[0].scaledResult, 1900).coordinated, true);
    assert.strictEqual(describeCoordinationResult(results[1]), 'time dial set to 0.200');
  });

  it('says so when even the highest setting is too low', () => {
    // EI 200 A over VI 100 A at TMS 1.5 and 1900 A: 1.5 × 13.5 / 18 × 1.05 + 0.3 = 1.481 s is needed, and the upstream
    // relay gives 80 / (9.5² - 1) × 0.95 = 0.8515 s per TMS, so TMS 1.74. Its highest setting is 1.5.
    const entries = [{ id: 'R1', device: byId('iec_vi_relay'), overrides: { tms: 1.5, pickup: 100 } }, { id: 'R2', device: byId('iec_ei_relay'), overrides: { pickup: 200 } }];
    const { results, allCoordinated } = greedyCoordinate(entries, 1900, { margin: 0.3 });
    assert.strictEqual(allCoordinated, false);
    assert.strictEqual(results[1].found, false);
    assert.strictEqual(results[1].timeDial, 1.5);
    assert.ok(Math.abs(Math.min(...results[1].violations.map(v => v.gap)) - 0.096) < 0.001);
    assert.match(describeCoordinationResult(results[1]), /cannot achieve coordination, even at time dial 1.500, the highest/);
  });

  it('rounds a free dial up to what the settings panel shows', () => {
    const ni = { ...byId('iec_ni_relay'), settingOptions: undefined };
    const { results } = greedyCoordinate([{ id: 'R1', device: ni, overrides: { tms: 0.1, pickup: 100 } }, { id: 'R2', device: ni, overrides: { pickup: 400 } }], 1900, { margin: 0.3 });
    assert.ok(results[1].timeDial >= 0.129 && results[1].timeDial <= 0.131, String(results[1].timeDial));
    assert.strictEqual(results[1].timeDial, Number(results[1].timeDial.toFixed(3)));
  });
});

console.log('\nAll tccAutoCoord tests completed.');
