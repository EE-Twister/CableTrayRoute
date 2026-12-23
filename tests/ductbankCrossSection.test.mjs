import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  cableKeyEntries,
  conduitInnerRadius,
  crossSectionContext,
  crossSectionLayout,
  fillColor,
  heatSourceBox,
  packCircles
} from '../src/ductbank-route/crossSectionModel.mjs';
import { heatColor, heatRange } from '../src/ductbank-route/heatMapView.mjs';
import { describeHottestCable } from '../src/ductbank-route/resultView.mjs';

const conduits = [
  { conduit_id: 'C1', conduit_type: 'PVC Sch 40', trade_size: '4', x: 0, y: 0 },
  { conduit_id: 'C2', conduit_type: 'PVC Sch 40', trade_size: '4', x: 8, y: 0 }
];
const diameter = 2 * conduitInnerRadius(conduits[0]);
const noPads = { top: 0, bottom: 0, right: 0 };

describe('ductbank cross-section layout', () => {
  it('draws shallow cover to scale and compresses deep cover', () => {
    const shallow = crossSectionContext({ depth: '4', showContext: true });
    assert.equal(shallow.ductTopY - shallow.gradeY, 160);
    assert.equal(shallow.coverCompressed, false);
    const deep = crossSectionContext({ depth: '36', showContext: true });
    assert.equal(deep.ductTopY - deep.gradeY, 220);
    assert.equal(deep.coverCompressed, true);
    const plain = crossSectionContext({ depth: '36', showContext: false });
    assert.deepEqual([plain.gradeY, plain.originX, plain.ductTopY, plain.coverCompressed], [0, 20, 20, false]);
  });

  it('fits the bank, its clear space and any heat source beside it', () => {
    const context = crossSectionContext({ depth: 0, showContext: false });
    const bank = crossSectionLayout({ conduits, heatSources: [], pads: { top: 5, bottom: 1, right: 2 }, context, showFill: false });
    assert.ok(Math.abs(bank.ductWidth - (8 + diameter + 2)) < 1e-9);
    assert.ok(Math.abs(bank.ductHeight - (diameter + 1)) < 1e-9);
    const source = { shape: 'Circle', width: 2, height: 6, x: 30, y: 10 };
    const wide = crossSectionLayout({ conduits, heatSources: [source], pads: noPads, context, showFill: true });
    assert.equal(wide.width, 36 * 40 + 20 + 20 + 80);
    assert.equal(wide.height, 16 * 40 + 20 + 20 + 60);
    assert.ok(Math.abs(wide.ductWidth - (8 + diameter)) < 1e-9, 'a heat source does not widen the bank');
  });

  it('reads a circle as its larger dimension, and blanks as zero', () => {
    assert.deepEqual(heatSourceBox({ shape: 'Circle', width: '2', height: '6', x: '', y: 1 }), { round: true, x: 0, y: 1, width: 6, height: 6 });
    assert.deepEqual(heatSourceBox({ shape: 'Square', width: '2', height: '6' }), { round: false, x: 0, y: 0, width: 2, height: 6 });
  });
});

describe('ductbank cables in the drawing', () => {
  it('numbers each cable once, in conduit order', () => {
    const fill = {
      C1: { fillPct: 1, cables: [{ tag: 'B', diameter: '1.5' }, { tag: '', diameter: 1 }] },
      C2: { fillPct: 1, cables: [{ tag: 'A', diameter: '' }, { tag: 'B', diameter: 1 }] }
    };
    assert.deepEqual(cableKeyEntries(conduits, fill), [
      { marker: 1, tag: 'B', diameter: 1.5, conduitId: 'C1' },
      { marker: 2, tag: 'A', diameter: 0, conduitId: 'C2' }
    ]);
  });

  it('colours fill against the limit for the number of cables', () => {
    const fill = (count, fillPct) => ({ fillPct, cables: Array.from({ length: count }, () => ({})) });
    assert.deepEqual([fill(1, 50), fill(2, 32), fill(3, 32), fill(3, 33)].map(fillColor), ['yellow', 'red', 'green', 'yellow']);
    assert.equal(fillColor(undefined), 'green');
  });

  it('keeps cables inside the conduit and apart, largest at the bottom', () => {
    const input = [{ tag: 'S', r: 0.3 }, { tag: 'L', r: 0.8 }, { tag: 'M', r: 0.5 }];
    const placed = packCircles(input, 2);
    assert.deepEqual(placed.map(p => p.tag), ['L', 'M', 'S']);
    assert.deepEqual(input.map(c => c.tag), ['S', 'L', 'M'], 'the input order is kept');
    placed.forEach((p, i) => {
      assert.ok(Math.hypot(p.x, p.y) <= 2 - p.r + 1e-9);
      placed.slice(0, i).forEach(q => assert.ok(Math.hypot(p.x - q.x, p.y - q.y) >= p.r + q.r - 1e-9));
    });
  });
});

describe('ductbank heat map', () => {
  it('runs from violet to yellow and holds at the ends', () => {
    assert.deepEqual(heatColor(0), [68, 1, 84]);
    assert.deepEqual(heatColor(1), [253, 231, 37]);
    assert.deepEqual(heatColor(2), heatColor(1));
  });

  it('finds the hottest cell below grade only', () => {
    const range = heatRange([[90, 90], [20, 30], [25, 40]], { ambient: 20, width: 200, height: 300, startY: 100 });
    assert.deepEqual(range, { minT: 20, maxT: 40, maxX: 150, maxY: 250 });
  });

  it('names the cable closest to its own limit, not the warmest one', () => {
    const cables = [{ tag: 'A', conduit: 'C1', tempC: 80, ratingC: 90 }, { tag: 'B', conduit: 'C2', tempC: 74, ratingC: 75 }, { tag: 'C', tempC: NaN, ratingC: 90 }];
    const result = describeHottestCable(cables);
    assert.equal(result.over, false);
    assert.match(result.text, /closest to its limit is B in C2: its conductor reaches 165°F, and its insulation allows 167°F/);
    assert.equal(describeHottestCable([cables[2]]), null);
  });

  it('says a cable is too hot, even by a fraction of a degree', () => {
    const result = describeHottestCable([{ tag: 'A', conduit: 'C1', tempC: 90.1, ratingC: 90 }]);
    assert.equal(result.over, true);
    assert.match(result.text, /One cable is too hot\. The conductor of A in C1 reaches 194\.2°F, and its insulation allows 194°F/);
  });
});
