/**
 * Tests for analysis/clashDetect.mjs
 *
 * Verifies clash detection for cable tray segments:
 *   - Hard clashes (overlapping bounding boxes)
 *   - Soft clashes (within clearance distance)
 *   - No clash for well-separated trays
 *   - Self-comparison exclusion (same tray_id)
 *   - overallSeverity helper
 */
import assert from 'assert';
import { detectClashes, overallSeverity, CLASH_SEVERITY } from '../analysis/clashDetect.mjs';
import { generateProjectReport, renderReportHTML } from '../analysis/projectReport.mjs';
import { getSampleTrays } from '../src/routing/routingSamples.mjs';

function describe(name, fn) { console.log(name); fn(); }
function it(name, fn) {
  try { fn(); console.log('  \u2713', name); }
  catch (err) { console.error('  \u2717', name, err.message || err); process.exitCode = 1; }
}

// Convenience tray builder
function tray(id, sx, sy, sz, ex, ey, ez, opts = {}) {
  return {
    tray_id: id,
    start_x: sx, start_y: sy, start_z: sz,
    end_x: ex,   end_y: ey,   end_z: ez,
    inside_width: opts.inside_width ?? 12, // inches
    tray_depth:   opts.tray_depth   ?? 4,  // inches
  };
}

// ---------------------------------------------------------------------------
describe('detectClashes — empty / no input', () => {
  it('returns empty results for no trays', () => {
    const r = detectClashes([]);
    assert.deepStrictEqual(r.clashes, []);
    assert.strictEqual(r.stats.totalTrays, 0);
  });

  it('returns empty results for single tray', () => {
    const r = detectClashes([tray('T1', 0,0,10, 20,0,10)]);
    assert.deepStrictEqual(r.clashes, []);
    assert.strictEqual(r.stats.pairs, 0);
  });
});

// ---------------------------------------------------------------------------
describe('detectClashes — hard clash', () => {
  it('detects direct Z-stack overlap as hard clash', () => {
    // Two identical-position trays, different IDs
    const t1 = tray('T1', 0,0,10, 20,0,10);
    const t2 = tray('T2', 0,0,10, 20,0,10); // exact same position → hard clash
    const r = detectClashes([t1, t2]);
    assert.ok(r.clashes.length > 0, 'expected at least one clash');
    assert.strictEqual(r.clashes[0].severity, CLASH_SEVERITY.HARD);
    assert.strictEqual(r.stats.hardClashes, 1);
  });

  it('detects crossing trays in XY plane as hard clash', () => {
    // T1 runs along X; T2 runs along Y crossing at (10,0,10)
    const t1 = tray('T1', 0, 0, 10, 20, 0, 10);
    const t2 = tray('T2', 10,-5, 10, 10, 5, 10);
    const r = detectClashes([t1, t2]);
    assert.ok(r.stats.hardClashes > 0);
  });
});

// ---------------------------------------------------------------------------
describe('detectClashes — soft clash', () => {
  it('detects gap within clearance as soft clash', () => {
    // T1 AABB top = z + depth/12 = 10 + 4/12 ≈ 10.333 ft
    // T2 bottom = 10.4 ft → gap ≈ 0.067 ft < 0.25 ft default clearance
    const t1 = tray('T1', 0, 0, 10,  20, 0, 10);
    const t2 = tray('T2', 0, 0, 10.4, 20, 0, 10.4);
    const r = detectClashes([t1, t2]);
    const softClashes = r.clashes.filter(c => c.severity === CLASH_SEVERITY.SOFT);
    assert.ok(softClashes.length > 0, 'expected a soft clash');
  });
});

// ---------------------------------------------------------------------------
describe('detectClashes — no clash', () => {
  it('no clash for well-separated parallel trays', () => {
    const t1 = tray('T1',  0, 0, 10, 20, 0, 10);
    const t2 = tray('T2',  0, 5, 10, 20, 5, 10); // 5 ft apart in Y
    const r = detectClashes([t1, t2]);
    assert.strictEqual(r.clashes.length, 0);
  });

  it('same tray_id is excluded from clash check', () => {
    const t1 = tray('SAME', 0, 0, 10, 20, 0, 10);
    const t2 = tray('SAME', 0, 0, 10, 20, 0, 10); // identical id → skip
    const r = detectClashes([t1, t2]);
    assert.strictEqual(r.clashes.length, 0);
  });
});

// ---------------------------------------------------------------------------
describe('overallSeverity', () => {
  it('returns "fail" when any hard clash exists', () => {
    const clashes = [{ severity: 'soft' }, { severity: 'hard' }];
    assert.strictEqual(overallSeverity(clashes), 'fail');
  });

  it('returns "warning" when only soft clashes', () => {
    const clashes = [{ severity: 'soft' }];
    assert.strictEqual(overallSeverity(clashes), 'warning');
  });

  it('returns "pass" for empty list', () => {
    assert.strictEqual(overallSeverity([]), 'pass');
  });
});

// Every elbow, tee and splice was a hard clash: 33 in the 27-tray sample. A tray
// is a box ½ width either side of its run and its depth above it.
const pair = (a, b, options) => detectClashes([a, b], options).clashes.map(c => [c.severity, c.minGapFt]);

describe('detectClashes — trays that join', () => {
  it('finds no clash in the 27-tray sample, whose trays all meet end to end or at a tee', () => {
    const { clashes, stats } = detectClashes(getSampleTrays());
    assert.strictEqual(stats.totalTrays, 27);
    assert.deepStrictEqual(clashes, []);
    assert.ok(stats.joints >= 27, 'the joins are counted');
  });

  it('accepts a splice, an elbow, a riser and a tee onto another tray', () => {
    const trunk = tray('A', 0, 0, 10, 20, 0, 10, { inside_width: 24 });
    assert.deepStrictEqual(pair(trunk, tray('SPLICE', 20, 0, 10, 40, 0, 10)), []);
    assert.deepStrictEqual(pair(trunk, tray('ELBOW', 20, 0, 10, 20, 15, 10, { inside_width: 36 })), []);
    assert.deepStrictEqual(pair(trunk, tray('RISER', 20, 0, 10, 20, 0, 30)), []);
    assert.deepStrictEqual(pair(trunk, tray('TEE', 8, 15, 10, 8, 0, 10)), []);
    // Drawn to the edge of the 24 in tray instead of its center line.
    assert.deepStrictEqual(pair(trunk, tray('EDGE', 8, 15, 10, 8, 1, 10)), []);
    assert.deepStrictEqual(pair(trunk, tray('BEND-45', 20, 0, 10, 30, 10, 10)), []);
    assert.deepStrictEqual(pair(trunk, tray('WYE-45', 0, 0, 10, 10, 10, 10)), []);
  });

  it('still reports two trays that share an end and then overlap', () => {
    const a = tray('A', 0, 0, 10, 20, 0, 10);
    // Same start, both along X: 12 in wide, 4 in deep. Lifting one by its 0.333 ft depth clears them.
    assert.deepStrictEqual(pair(a, tray('SAME-WAY', 0, 0, 10, 15, 0, 10)), [['hard', -0.333]]);
    // Doubling back on a splice by 5 ft.
    assert.deepStrictEqual(pair(a, tray('BACK', 20, 0, 10, 15, 0, 10)), [['hard', -0.333]]);
    // 10 degrees apart: still inside each other several feet from the joint.
    assert.strictEqual(pair(a, tray('NARROW', 0, 0, 10, 20, 3.5, 10))[0][0], 'hard');
  });

  it('still reports a joined tray that comes back to cross the other one', () => {
    // B leaves A's start, runs along y = 5 and crosses A at x = 12.
    const b = { ...tray('B', 0, 0, 10, 12, -5, 10), path: [[0, 0, 10], [0, 5, 10], [12, 5, 10], [12, -5, 10]] };
    // 12 in by 12 in in plan and 0.333 ft deep: the depth is the shortest way out.
    assert.deepStrictEqual(pair(tray('A', 0, 0, 10, 20, 0, 10), b), [['hard', -0.333]]);
  });

  it('does not take a tray ending above another one for a joint', () => {
    // 0.2 ft above a tray 0.333 ft deep: 0.133 ft into it.
    assert.deepStrictEqual(pair(tray('A', 0, 0, 10, 20, 0, 10), tray('B', 8, 15, 10.2, 8, 0, 10.2)), [['hard', -0.133]]);
  });
});

describe('detectClashes — 3-D distance', () => {
  it('measures the gap across both directions, not along the smallest one', () => {
    // 0.2 ft apart sideways and 0.2 ft in height: sqrt(0.04 + 0.04) = 0.283 ft, over the 0.25 ft clearance.
    const a = tray('A', 0, 0, 10, 20, 0, 10);
    const b = tray('B', 0, 1.2, 10 + 4 / 12 + 0.2, 20, 1.2, 10 + 4 / 12 + 0.2);
    assert.deepStrictEqual(pair(a, b), []);
    assert.deepStrictEqual(pair(a, b, { clearanceFt: 0.3 }), [['soft', 0.283]]);
  });

  it('does not flag trays 100 ft apart at the same height', () => {
    // The old gap was the smallest of the separations: 0.1 ft in height, whatever the distance in plan.
    const b = tray('B', 0, 100, 10 + 4 / 12 + 0.1, 20, 100, 10 + 4 / 12 + 0.1);
    assert.deepStrictEqual(pair(tray('A', 0, 0, 10, 20, 0, 10), b), []);
  });

  it('gives a diagonal tray only the room it takes', () => {
    // A runs from (0,0) to (20,20); B passes the corner of its square, 7.07 ft or more away.
    const a = tray('A', 0, 0, 10, 20, 20, 10);
    assert.deepStrictEqual(pair(a, tray('B', 12, 2, 10, 20, 2, 10)), []);
    // Parallel, center lines 1.5 ft apart: 1.5 - 0.5 - 0.5 = 0.5 ft.
    const shift = 1.5 / Math.SQRT2;
    const c = tray('C', shift, -shift, 10, 20 + shift, 20 - shift, 10);
    assert.deepStrictEqual(pair(a, c, { clearanceFt: 0.6 }), [['soft', 0.5]]);
  });
});

describe('detectClashes — what cannot be checked', () => {
  it('lists trays without end points instead of putting them all at 0, 0, 0', () => {
    const r = detectClashes([{ tray_id: 'NEW-1' }, { tray_id: 'NEW-2', start_x: '', end_x: 4 }, tray('A', 0, 0, 0, 5, 0, 0)]);
    assert.deepStrictEqual(r.clashes, []);
    assert.deepStrictEqual(r.stats.notChecked, ['NEW-1', 'NEW-2']);
  });

  it('names them in the printed Project Report too', () => {
    const html = renderReportHTML(generateProjectReport({ trays: [{ tray_id: 'NEW<1>' }, tray('A', 0, 0, 0, 5, 0, 0)] }));
    assert.match(html, /not checked, no start and end point: NEW&lt;1&gt;</);
  });

  it('reads trays sized with width and height', () => {
    // 36 in wide each: half widths 1.5 + 1.5 = 3 ft, center lines 2 ft apart; 4 in deep is the shortest way out.
    const wide = (id, y) => ({ ...tray(id, 0, y, 10, 20, y, 10), inside_width: undefined, tray_depth: undefined, width: 36, height: 4 });
    assert.deepStrictEqual(pair(wide('A', 0), wide('B', 2)), [['hard', -0.333]]);
  });
});

describe('the place of a clash and assumed sizes', () => {
  it('gives the crossing point, and the middle of the stretch two parallel trays share', () => {
    const crossing = detectClashes([tray('A', 0, 0, 10, 100, 0, 10), tray('B', 40, -20, 10, 40, 20, 10)]).clashes[0];
    // Both runs are the bottom; the box is 4 in deep, so its middle is 2 in higher.
    assert.deepStrictEqual(crossing.at, [40, 0, 10.17]);
    const parallel = detectClashes([tray('A', 0, 0, 10, 100, 0, 10), tray('B', 20, 1.1, 10, 40, 1.1, 10)]).clashes[0];
    assert.deepStrictEqual(parallel.at, [30, 0.55, 10.17]);
  });
  it('places trays that cross on a slant where they cross', () => {
    const [x, y] = detectClashes([tray('A', 0, 0, 0, 100, 100, 0), tray('B', 0, 100, 0, 100, 0, 0)]).clashes[0].at;
    assert.deepStrictEqual([x, y], [50, 50]);
  });
  it('names trays without a width or a depth', () => {
    const bare = { ...tray('A', 0, 0, 0, 5, 0, 0), inside_width: '', tray_depth: undefined };
    assert.deepStrictEqual(detectClashes([bare, tray('B', 0, 9, 0, 5, 9, 0)]).stats.assumedSize, [{ tray: 'A', missing: 'width and depth' }]);
  });
});
