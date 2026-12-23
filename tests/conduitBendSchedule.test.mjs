/**
 * Tests for analysis/conduitBendSchedule.mjs and analysis/pullBoxSizing.mjs
 *
 * Covers: bend geometry for all four types, cumulative-degree accumulation,
 * NEC 358.26 violation detection, pull-box sizing (straight and angle),
 * runConduitBendSchedule integration, and input-validation paths.
 */
import assert from 'assert';
import {
  bendGeometry,
  cumulativeDegrees,
  nec358_24Check,
  runConduitBendSchedule,
  BEND_TYPES,
  TAKE_UP,
  bendConduitType,
  OFFSET_TABLE,
} from '../analysis/conduitBendSchedule.mjs';
import {
  straightPullMinLength,
  anglePullMinDimension,
  selectStandardBox,
  parseTradeSize,
  parseTradeSizeList,
  sizePullBox,
} from '../analysis/pullBoxSizing.mjs';
import {
  buildConduitBendVisualModel,
  buildConduitRunVisualPath,
  normalizeConduitRunLayout,
} from '../analysis/conduitBendVisualModel.mjs';

function describe(name, fn) {
  console.log(name);
  fn();
}

function it(name, fn) {
  try {
    fn();
    console.log('  ✓', name);
  } catch (err) {
    console.error('  ✗', name, err.message || err);
    process.exitCode = 1;
  }
}

// ---------------------------------------------------------------------------
describe('BEND_TYPES constant', () => {
  it('contains 90, offset, kick, saddle', () => {
    assert.ok(BEND_TYPES.includes('90'));
    assert.ok(BEND_TYPES.includes('offset'));
    assert.ok(BEND_TYPES.includes('kick'));
    assert.ok(BEND_TYPES.includes('saddle'));
  });
});

// ---------------------------------------------------------------------------
describe('bendGeometry() — 90° stub-up', () => {
  it('returns 90 degrees', () => {
    const g = bendGeometry('90', 12, { tradeSize: 1 });
    assert.strictEqual(g.degrees, 90);
  });

  it('uses correct take-up for 1" EMT', () => {
    const g = bendGeometry('90', 10, { tradeSize: 1 });
    assert.strictEqual(g.takeUp ?? g.shrink, 8, '1" EMT take-up should be 8"');
    assert.strictEqual(g.markSpacing, 2, '10" stub less 8" take-up');
  });

  it('marks the stub at its height less the take-up', () => {
    // 12" stub in 1/2" EMT: take-up 5", so the mark is 12 - 5 = 7" from the end (it showed 5").
    const g = bendGeometry('90', 12, { tradeSize: 0.5 });
    assert.strictEqual(g.markSpacing, 7);
    assert.ok(g.note.includes('mark 7"'), g.note);
  });

  it('says so when the stub is shorter than the take-up', () => {
    const g = bendGeometry('90', 6, { tradeSize: 1 });
    assert.strictEqual(g.markSpacing, 0);
    assert.match(g.note, /too short/);
  });

  // 90° deduct for rigid or IMC: 1/2 in 6, 3/4 in 8, 1 in 12 in. https://images.toolsid.com/gardner-bender/items/pdf/b-0040-guide.pdf
  it('uses the take-up of rigid conduit and IMC', () => {
    const mark = tradeSize => bendGeometry('90', 14, { tradeSize, conduitType: 'rigid' }).markSpacing;
    assert.deepStrictEqual([0.5, 0.75, 1].map(mark), [8, 6, 2], '3/4 in: 14 - 8 = 6, it was 14 - 6 = 8');
    const large = bendGeometry('90', 40, { tradeSize: 2, conduitType: 'rigid' });
    assert.deepStrictEqual([large.markSpacing, large.noTakeUp, large.degrees], [null, true, 90]);
    assert.match(large.note, /^Incomplete/);
    assert.deepStrictEqual(['RMC', 'IMC', 'Rigid', 'GRC', 'EMT', 'PVC Sch 40', 'Rigid PVC', undefined].map(bendConduitType), ['rigid', 'rigid', 'rigid', 'rigid', 'emt', 'emt', 'emt', 'emt']);
  });

  it('uses correct take-up for 2" EMT', () => {
    const g = bendGeometry('90', 20, { tradeSize: 2 });
    assert.strictEqual(g.shrink, 16);
  });

  it('sets rise to stub-up dimension', () => {
    const g = bendGeometry('90', 15, { tradeSize: 1 });
    assert.strictEqual(g.rise, 15);
  });

  it('run is 0 for a 90° bend', () => {
    const g = bendGeometry('90', 10, { tradeSize: 1 });
    assert.strictEqual(g.run, 0);
  });
});

// ---------------------------------------------------------------------------
describe('bendGeometry() — offset', () => {
  it('45° offset: multiplier ≈ 1.414', () => {
    const g = bendGeometry('offset', 6, { angle: 45 });
    assert.ok(Math.abs(g.multiplier - 1.414) < 0.01, `Expected ~1.414, got ${g.multiplier}`);
  });

  it('45° offset: mark spacing = 6 × 1.414 ≈ 8.48"', () => {
    const g = bendGeometry('offset', 6, { angle: 45 });
    assert.ok(Math.abs(g.markSpacing - 8.48) < 0.05, `Expected ~8.48, got ${g.markSpacing}`);
  });

  it('45° offset: shrink = 6 × 0.375 = 2.25"', () => {
    const g = bendGeometry('offset', 6, { angle: 45 });
    assert.ok(Math.abs(g.shrink - 2.25) < 0.02, `Expected ~2.25, got ${g.shrink}`);
  });

  it('45° offset adds 90° (two bends)', () => {
    const g = bendGeometry('offset', 6, { angle: 45 });
    assert.strictEqual(g.degrees, 90);
  });

  it('30° offset: multiplier = 2.0', () => {
    const g = bendGeometry('offset', 4, { angle: 30 });
    assert.strictEqual(g.multiplier, 2.0);
  });

  it('30° offset: shrink = 4 × 0.25 = 1.0"', () => {
    const g = bendGeometry('offset', 4, { angle: 30 });
    assert.ok(Math.abs(g.shrink - 1.0) < 0.01, `Expected 1.0, got ${g.shrink}`);
  });
});

// ---------------------------------------------------------------------------
describe('bendGeometry() — kick', () => {
  it('single 30° kick adds 30°', () => {
    const g = bendGeometry('kick', 5, { angle: 30 });
    assert.strictEqual(g.degrees, 30);
  });

  it('kick has zero shrink', () => {
    const g = bendGeometry('kick', 5, { angle: 45 });
    assert.strictEqual(g.shrink, 0);
  });

  it('45° kick: mark spacing = 5 × 1.414 ≈ 7.07"', () => {
    const g = bendGeometry('kick', 5, { angle: 45 });
    assert.ok(Math.abs(g.markSpacing - 7.07) < 0.05, `Expected ~7.07, got ${g.markSpacing}`);
  });
});

// ---------------------------------------------------------------------------
describe('bendGeometry() — 3-bend saddle', () => {
  it('saddle adds 90° (45 + 22.5 + 22.5)', () => {
    const g = bendGeometry('saddle', 4);
    assert.strictEqual(g.degrees, 90);
  });

  it('outer-to-centre spacing = 2.5 × height', () => {
    const g = bendGeometry('saddle', 6);
    assert.ok(Math.abs(g.markSpacing - 15) < 0.01, `Expected 15, got ${g.markSpacing}`);
  });

  it('total span = 5 × height', () => {
    const g = bendGeometry('saddle', 4);
    assert.ok(Math.abs(g.run - 20) < 0.01, `Expected 20, got ${g.run}`);
  });

  // Klein 51609 chart: a saddle over 6 in shrinks 1-1/8 in and a 10 in offset at 22.5° 1-7/8 in.
  // https://www.itm.com/pdfs/cache/www.itm.com/51609/manual/51609-manual.pdf
  it('shrinks 3/16 in per inch, as a 22.5° offset does', () => {
    assert.strictEqual(bendGeometry('saddle', 6).shrink, 1.13);
    assert.strictEqual(bendGeometry('offset', 10, { angle: 22.5 }).shrink, 1.88);
  });
});

// ---------------------------------------------------------------------------
describe('bendGeometry() — unknown type', () => {
  it('throws on unknown bend type', () => {
    assert.throws(() => bendGeometry('elbow', 6), /Unknown bend type/);
  });
});

// ---------------------------------------------------------------------------
describe('cumulativeDegrees()', () => {
  it('sums degrees across an array', () => {
    const bends = [{ degrees: 90 }, { degrees: 90 }, { degrees: 45 }];
    assert.strictEqual(cumulativeDegrees(bends), 225);
  });

  it('returns 0 for empty array', () => {
    assert.strictEqual(cumulativeDegrees([]), 0);
  });

  it('returns 0 for non-array', () => {
    assert.strictEqual(cumulativeDegrees(null), 0);
  });

  it('ignores undefined degrees', () => {
    const bends = [{ degrees: 90 }, {}, { degrees: 45 }];
    assert.strictEqual(cumulativeDegrees(bends), 135);
  });
});

// ---------------------------------------------------------------------------
describe('nec358_24Check()', () => {
  it('passes a run with 270°', () => {
    const result = nec358_24Check([{ label: 'Run A', bends: [{ degrees: 90 }, { degrees: 90 }, { degrees: 90 }] }]);
    assert.strictEqual(result[0].pass, true);
    assert.strictEqual(result[0].totalDegrees, 270);
  });

  it('passes exactly 360°', () => {
    const result = nec358_24Check([{ bends: [{ degrees: 180 }, { degrees: 180 }] }]);
    assert.strictEqual(result[0].pass, true);
  });

  it('fails 361°', () => {
    const result = nec358_24Check([{ bends: [{ degrees: 180 }, { degrees: 181 }] }]);
    assert.strictEqual(result[0].pass, false);
    assert.ok(result[0].message.includes('exceeds'));
  });

  it('uses segment label in result', () => {
    const result = nec358_24Check([{ label: 'MCC Room', bends: [{ degrees: 90 }] }]);
    assert.strictEqual(result[0].segmentLabel, 'MCC Room');
  });

  it('generates default label if none provided', () => {
    const result = nec358_24Check([{ bends: [] }]);
    assert.ok(result[0].segmentLabel.startsWith('Segment'));
  });

  it('returns empty array for non-array input', () => {
    assert.deepStrictEqual(nec358_24Check(null), []);
  });
});

// ---------------------------------------------------------------------------
describe('runConduitBendSchedule() integration', () => {
  it('returns empty result for no runs', () => {
    const r = runConduitBendSchedule([]);
    assert.deepStrictEqual(r.runs, []);
    assert.strictEqual(r.summary.totalRuns, 0);
  });

  it('processes a valid run with two bends', () => {
    const r = runConduitBendSchedule([{
      label: 'Run 1',
      tradeSize: 1,
      bends: [
        { type: 'offset', dimension: 6, angle: 45 },
        { type: 'kick', dimension: 3, angle: 30 },
      ],
    }]);
    assert.strictEqual(r.runs.length, 1);
    assert.strictEqual(r.runs[0].bends.length, 2);
    assert.ok(r.runs[0].totalDegrees > 0);
  });

  it('detects NEC 358.26 violation on a run with > 360°', () => {
    const r = runConduitBendSchedule([{
      label: 'Overcrowded',
      tradeSize: 1,
      bends: [
        { type: '90', dimension: 12 },
        { type: '90', dimension: 12 },
        { type: '90', dimension: 12 },
        { type: '90', dimension: 12 },
        { type: 'offset', dimension: 6, angle: 45 },
      ],
    }]);
    assert.strictEqual(r.runs[0].nec358_24Pass, false);
    assert.ok(r.violations.length > 0);
  });

  it('flags invalid bend type in violations', () => {
    const r = runConduitBendSchedule([{
      label: 'Bad',
      tradeSize: 1,
      bends: [{ type: 'loop', dimension: 5 }],
    }]);
    assert.ok(r.violations.some(v => v.message.includes('Unknown')));
  });

  it('flags invalid dimension in violations', () => {
    const r = runConduitBendSchedule([{
      label: 'Bad dim',
      tradeSize: 1,
      bends: [{ type: 'offset', dimension: -1 }],
    }]);
    assert.ok(r.violations.some(v => v.message.includes('Invalid dimension')));
  });

  it('returns correct summary counts', () => {
    const r = runConduitBendSchedule([
      { label: 'A', tradeSize: 1, bends: [{ type: 'offset', dimension: 6, angle: 45 }] },
      { label: 'B', tradeSize: 0.75, bends: [{ type: '90', dimension: 12 }] },
    ]);
    assert.strictEqual(r.summary.totalRuns, 2);
    assert.strictEqual(r.summary.totalBends, 2);
  });

  it('handles run with no bends gracefully', () => {
    const r = runConduitBendSchedule([{ label: 'Empty', tradeSize: 1, bends: [] }]);
    assert.strictEqual(r.runs[0].totalDegrees, 0);
    assert.strictEqual(r.runs[0].nec358_24Pass, true);
  });
});

// ---------------------------------------------------------------------------
describe('conduit bend visual model', () => {
  it('generates an isometric path from layout fields and bend geometry', () => {
    const inputs = [{
      label: 'Run A',
      tradeSize: 1,
      layout: {
        start: { xFt: 0, yFt: 0, zFt: 0 },
        end: { xFt: 24, yFt: 1, zFt: 0 },
        headingDeg: 0,
        endToleranceFt: 2
      },
      bends: [{
        type: 'offset',
        dimension: 12,
        angle: 30,
        layout: { stationFt: 8, plane: 'horizontal', direction: 'left' }
      }]
    }];
    const result = { ...runConduitBendSchedule(inputs), _inputs: { runs: inputs, pullBoxes: [] }, pullBoxResults: [] };
    const model = buildConduitBendVisualModel(result);
    assert.ok(model.segments.length >= 3, 'Expected straight, bend, and final path segments');
    assert.ok(model.markers.some(marker => marker.kind === 'bend'), 'Expected bend marker');
    assert.strictEqual(model.summary.bends, 1);
  });

  it('orders bend stations physically even when rows are entered out of order', () => {
    const inputs = {
      label: 'Run B',
      tradeSize: 1,
      layout: {
        start: { xFt: 0, yFt: 0, zFt: 0 },
        end: { xFt: 40, yFt: 0, zFt: 0 },
        headingDeg: 0,
        endToleranceFt: 5
      },
      bends: [
        { type: 'kick', dimension: 6, angle: 30, layout: { stationFt: 20, plane: 'horizontal', direction: 'left' } },
        { type: 'offset', dimension: 6, angle: 30, layout: { stationFt: 8, plane: 'horizontal', direction: 'right' } },
      ]
    };
    const result = runConduitBendSchedule([inputs]);
    const path = buildConduitRunVisualPath(result.runs[0], inputs, 0);
    const bendMarkers = path.markers.filter(marker => marker.kind === 'bend');
    assert.strictEqual(bendMarkers[0].id, 'run-0-bend-1');
    assert.strictEqual(bendMarkers[1].id, 'run-0-bend-0');
  });

  it('warns when modeled path misses the entered endpoint tolerance', () => {
    const input = {
      label: 'Misaligned',
      tradeSize: 1,
      layout: {
        start: { xFt: 0, yFt: 0, zFt: 0 },
        end: { xFt: 20, yFt: 5, zFt: 0 },
        headingDeg: 0,
        endToleranceFt: 1
      },
      bends: []
    };
    const result = runConduitBendSchedule([input]);
    const path = buildConduitRunVisualPath(result.runs[0], input, 0);
    assert.ok(path.warnings.some(warning => warning.includes('misses the entered end point')));
    assert.ok(path.endpointResidualFt > 1);
  });

  it('places pull-box markers from saved layout inputs', () => {
    const inputs = [{
      label: 'Run C',
      tradeSize: 1,
      layout: normalizeConduitRunLayout({}, {}, 0),
      bends: []
    }];
    const pullBoxes = [{
      label: 'PB-1',
      pullType: 'straight',
      largestTradeSize: 1,
      wallA: [1],
      wallB: [],
      position: { xFt: 6, yFt: -4, zFt: 2 }
    }];
    const result = {
      ...runConduitBendSchedule(inputs),
      pullBoxResults: pullBoxes.map(pb => sizePullBox(pb)),
      _inputs: { runs: inputs, pullBoxes }
    };
    const model = buildConduitBendVisualModel(result);
    const marker = model.markers.find(item => item.id === 'pullbox-0');
    assert.deepStrictEqual(marker.point, { xFt: 6, yFt: -4, zFt: 2 });
  });

  it('generates default visual layout for legacy studies without saving inputs', () => {
    const result = runConduitBendSchedule([{
      label: 'Legacy',
      tradeSize: 1,
      bends: [{ type: '90', dimension: 12 }]
    }]);
    const model = buildConduitBendVisualModel(result);
    assert.ok(model.segments.length > 0);
    assert.ok(model.markers.some(marker => marker.id === 'run-0-start'));
    assert.strictEqual(result._inputs, undefined);
  });
});

// ---------------------------------------------------------------------------
describe('straightPullMinLength() — NEC 314.28(A)(1)', () => {
  it('2" conduit: min length = 16"', () => {
    const { minLength } = straightPullMinLength(2);
    assert.strictEqual(minLength, 16);
  });

  it('3" conduit: min length = 24"', () => {
    const { minLength } = straightPullMinLength(3);
    assert.strictEqual(minLength, 24);
  });

  it('includes NEC reference in formula string', () => {
    const { formula } = straightPullMinLength(1);
    assert.ok(formula.includes('314.28'));
  });
});

// ---------------------------------------------------------------------------
describe('anglePullMinDimension() — NEC 314.28(A)(2)', () => {
  it('single 2" conduit on wall: 6 × 2 = 12"', () => {
    const { minDimension } = anglePullMinDimension([2]);
    assert.strictEqual(minDimension, 12);
  });

  it('2" + 1.5" + 1.5" on wall: 6×2 + 1.5 + 1.5 = 15"', () => {
    const { minDimension } = anglePullMinDimension([2, 1.5, 1.5]);
    assert.strictEqual(minDimension, 15);
  });

  it('returns 0 for empty wall', () => {
    const { minDimension } = anglePullMinDimension([]);
    assert.strictEqual(minDimension, 0);
  });

  it('formula string contains NEC reference', () => {
    const { formula } = anglePullMinDimension([2, 1]);
    assert.ok(formula.includes('314.28'));
  });
});

// ---------------------------------------------------------------------------
describe('selectStandardBox()', () => {
  it('selects smallest adequate box for 12" × 12"', () => {
    const box = selectStandardBox(12, 12);
    assert.strictEqual(box.length, 12);
    assert.strictEqual(box.width, 12);
    assert.strictEqual(box.adequate, true);
  });

  it('selects next size up when required is between standard sizes', () => {
    const box = selectStandardBox(13, 13);
    assert.ok(box.length >= 13);
    assert.ok(box.width >= 13);
    assert.strictEqual(box.adequate, true);
  });

  it('marks as not adequate when exceeding catalogue', () => {
    const box = selectStandardBox(200, 200);
    assert.strictEqual(box.adequate, false);
  });
});

// ---------------------------------------------------------------------------
describe('sizePullBox()', () => {
  it('straight pull: 2" largest → min 16", selects 16×16 or larger', () => {
    const r = sizePullBox({ label: 'PB-1', pullType: 'straight', largestTradeSize: 2 });
    assert.strictEqual(r.minLength, 16);
    assert.ok(r.standardBox.length >= 16);
  });

  it('angle pull: wall A [2, 1.5] → 6×2+1.5 = 13.5"', () => {
    const r = sizePullBox({ label: 'PB-2', pullType: 'angle', wallA: [2, 1.5], wallB: [2] });
    assert.ok(Math.abs(r.minLength - 13.5) < 0.01, `Expected 13.5, got ${r.minLength}`);
  });

  it('angle pull: wall B [2] → min width 12"', () => {
    const r = sizePullBox({ label: 'PB-3', pullType: 'angle', wallA: [2], wallB: [2] });
    assert.strictEqual(r.minWidth, 12);
  });

  // Two 2 in conduits on one wall: 6 x 2 + 2 = 14 in deep, and 12 in between the entries plus 3 in for each locknut = 18 in.
  // https://www.ecmag.com/magazine/articles/article-detail/codes-standards-pull-and-junction-box-calculations-part-v
  it('U pull: 14 x 18 in for two 2 in conduits, not 14 x 0', () => {
    const r = sizePullBox({ pullType: 'u', wallA: [2, 2], fittingWidth: 3 });
    assert.deepStrictEqual([r.minLength, r.minWidth, r.entrySpacing, r.incomplete], [14, 18, 12, undefined]);
    assert.deepStrictEqual(r.standardBox, { length: 18, width: 18, adequate: true });
  });

  it('U pull without the locknut width counts the conduits and is incomplete', () => {
    const r = sizePullBox({ pullType: 'u', wallA: [2, 2] });
    assert.deepStrictEqual([r.minLength, r.minWidth], [14, 16]);
    assert.match(r.incomplete, /locknuts/);
    assert.strictEqual(r.standardBox.width, 18, 'a 16 in box leaves no room for the locknuts');
    assert.strictEqual(sizePullBox({ pullType: 'u', wallA: [2], wallB: [2], fittingWidth: 3 }).minWidth, 18, 'one conduit listed on each wall');
    assert.throws(() => sizePullBox({ pullType: 'u', wallA: [2] }), /both conduits/);
    assert.throws(() => sizePullBox({ pullType: 'u', wallA: [2, 2], fittingWidth: 1 }), /at least the 2"/);
  });

  it('reads an angle pull saved with one wall as the U pull it was', () => {
    assert.strictEqual(sizePullBox({ pullType: 'angle', wallA: [4, 4], wallB: [] }).pullType, 'u');
    assert.strictEqual(sizePullBox({ pullType: 'angle', wallA: [], wallB: [4, 4] }).minWidth, 32);
    assert.throws(() => sizePullBox({ pullType: 'angle', wallA: [2], wallB: [] }), /both walls/);
  });

  // Example 2 of EC&M: 3 and 2 in on the left, 3 in on top: 20 x 18 in, and 18 in between the two 3 in entries.
  // https://www.ecmweb.com/national-electrical-code/code-basics/article/21234199/taking-the-mystery-out-of-sizing-pull-boxes-and-junction-boxes
  it('angle pull states the distance between entries with the same conductors', () => {
    const r = sizePullBox({ pullType: 'angle', wallA: [3, 2], wallB: [3] });
    assert.deepStrictEqual([r.minLength, r.minWidth, r.entrySpacing], [20, 18, 18]);
  });

  it('returns standardBox with adequate flag', () => {
    const r = sizePullBox({ label: 'PB-4', pullType: 'straight', largestTradeSize: 1 });
    assert.ok('adequate' in r.standardBox);
  });
});

// ---------------------------------------------------------------------------
describe('pull box review regressions', () => {
  it('parseTradeSize reads fractions and mixed numbers (parseFloat read 1-1/2 as 1)', () => {
    assert.strictEqual(parseTradeSize('1-1/2'), 1.5);
    assert.strictEqual(parseTradeSize('2 1/2'), 2.5);
    assert.strictEqual(parseTradeSize('3/4'), 0.75);
    assert.strictEqual(parseTradeSize('2"'), 2);
    assert.ok(Number.isNaN(parseTradeSize('abc')));
    assert.ok(Number.isNaN(parseTradeSize('0')));
  });

  it('parseTradeSizeList keeps 2-1/2 whole and reports unknown tokens', () => {
    assert.deepStrictEqual(parseTradeSizeList('2, 1-1/2; 3/4').sizes, [2, 1.5, 0.75]);
    assert.deepStrictEqual(parseTradeSizeList('2 1/2, 1').sizes, [2.5, 1]);
    assert.deepStrictEqual(parseTradeSizeList('2, x').invalid, ['x']);
  });

  it('a 2-1/2" + 2" wall needs 6 x 2.5 + 2 = 17" (not 6 x 2 + 1)', () => {
    assert.strictEqual(anglePullMinDimension([parseTradeSize('2-1/2'), 2]).minDimension, 17);
  });

  it('selectStandardBox defaults the width to the length when omitted', () => {
    const box = selectStandardBox(12);
    assert.strictEqual(box.adequate, true);
    assert.strictEqual(box.length, 12);
  });

  it('selectStandardBox uses a box turned on its side (24 x 30 -> 30 x 24)', () => {
    const box = selectStandardBox(24, 30);
    assert.deepStrictEqual([box.length, box.width, box.adequate], [24, 30, true]);
  });

  it('rejects empty or zero inputs instead of returning a 4 x 4 box', () => {
    assert.throws(() => sizePullBox({ pullType: 'straight', largestTradeSize: NaN }), /trade size/);
    assert.throws(() => sizePullBox({ pullType: 'angle', wallA: [], wallB: [] }), /at least one conduit/);
    assert.throws(() => sizePullBox({ pullType: 'angle', wallA: [2], wallB: [], invalidSizes: ['x'] }), /Unrecognised/);
  });
});

describe('bend schedule review regressions', () => {
  it('reports degrees from the angle actually used (60° request snaps to 45°/45° = 90°)', () => {
    const g = bendGeometry('offset', 6, { angle: 60 });
    assert.strictEqual(g.degrees, 90);
    assert.strictEqual(g.markSpacing, 8.48); // 6 x 1.414
  });
  it('a kick reports the snapped angle', () => {
    assert.strictEqual(bendGeometry('kick', 4, { angle: 28 }).degrees, 30);
  });
  it('a run with an invalid bend cannot pass NEC 358.26', () => {
    const r = runConduitBendSchedule([{ label: 'R', bends: [
      { type: '90', dimension: 12 }, { type: '90', dimension: 12 },
      { type: '90', dimension: 'abc' }, { type: '90', dimension: 12 },
    ] }]);
    assert.strictEqual(r.runs[0].totalDegrees, 270);
    assert.strictEqual(r.runs[0].nec358_24Pass, false);
    assert.match(r.runs[0].nec358_24Message, /cannot be verified/);
    assert.strictEqual(r.summary.allPass, false);
  });
});
