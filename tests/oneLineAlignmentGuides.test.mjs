import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ALIGNMENT_SNAP_THRESHOLD,
  alignmentAnchors,
  alignmentGuidesFor,
  findAlignmentSnap
} from '../src/one-line/alignmentGuideModel.mjs';

const box = (left, top, width = 40, height = 20) => ({ left, top, right: left + width, bottom: top + height });
const boundsFor = comp => box(comp.x, comp.y, comp.w ?? 40, comp.h ?? 20);

describe('One-Line alignment guides', () => {
  it('offers the edges and centre on each axis', () => {
    assert.deepEqual(alignmentAnchors(box(10, 20), 'x').map(a => [a.label, a.value]), [['left', 10], ['center', 30], ['right', 50]]);
    assert.deepEqual(alignmentAnchors(box(10, 20), 'y').map(a => [a.label, a.value]), [['top', 20], ['middle', 30], ['bottom', 40]]);
  });

  it('snaps to the closest anchor pair within the threshold', () => {
    const snap = findAlignmentSnap(box(103, 0), box(100, 200), 'x');
    assert.deepEqual(snap, { delta: -3, value: 100, movingAnchor: 'left', candidateAnchor: 'left' });
    // The candidate's right edge is at 140: one unit past the threshold does not snap.
    assert.equal(findAlignmentSnap(box(140 + ALIGNMENT_SNAP_THRESHOLD + 1, 0), box(100, 200), 'x'), null);
    assert.deepEqual(findAlignmentSnap(box(140 + ALIGNMENT_SNAP_THRESHOLD, 0), box(100, 200), 'x'), { delta: -ALIGNMENT_SNAP_THRESHOLD, value: 140, movingAnchor: 'left', candidateAnchor: 'right' });
  });

  it('builds both guides across the two components and the readout', () => {
    const moving = { x: 104, y: 302 };
    const candidates = [{ x: 100, y: 100 }, { x: 400, y: 300 }];
    const guides = alignmentGuidesFor(moving, candidates, { x: 50, y: 290 }, boundsFor);
    assert.deepEqual(guides.vertical, { delta: -4, value: 100, movingAnchor: 'left', candidateAnchor: 'left', min: 82, max: 340 });
    assert.deepEqual(guides.horizontal, { delta: -2, value: 300, movingAnchor: 'top', candidateAnchor: 'top', min: 86, max: 458 });
    assert.deepEqual(guides.readout, { x: 100, y: 300, dx: 50, dy: 10 });
  });

  it('keeps the nearest match when several candidates line up', () => {
    const guides = alignmentGuidesFor({ x: 105, y: 0 }, [{ x: 100, y: 500 }, { x: 103, y: 900 }], { x: 105, y: 0 }, boundsFor);
    assert.equal(guides.vertical.value, 103);
    assert.equal(guides.horizontal, null);
    assert.deepEqual(guides.readout, { x: 103, y: 0, dx: -2, dy: 0 });
  });
});
