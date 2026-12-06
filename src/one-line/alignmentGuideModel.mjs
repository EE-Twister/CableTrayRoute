// @ts-check
// Alignment guides while a component is dragged: which edge or centre of a
// nearby component it lines up with, the guide lines to draw and the
// distance readout. canvasOverlayView.mjs draws them; oneline.js picks the
// components the dragged one can line up with.

/**
 * @typedef {{ left: number, top: number, right: number, bottom: number }} Bounds
 * @typedef {{ value: number, label: string }} AlignmentAnchor
 * @typedef {{ delta: number, value: number, movingAnchor: string, candidateAnchor: string }} AlignmentSnap
 * @typedef {AlignmentSnap & { min: number, max: number }} AlignmentGuide
 */

/** How close, in diagram units, two edges or centres must be to line up. */
export const ALIGNMENT_SNAP_THRESHOLD = 10;
/** How far a guide runs past the two components, in diagram units. */
const GUIDE_OVERHANG = 18;

/**
 * The left, centre and right (x) or top, middle and bottom (y) of a box.
 *
 * @param {Bounds} bounds
 * @param {'x' | 'y'} axis
 * @returns {AlignmentAnchor[]}
 */
export function alignmentAnchors(bounds, axis) {
  if (axis === 'x') {
    return [
      { value: bounds.left, label: 'left' },
      { value: (bounds.left + bounds.right) / 2, label: 'center' },
      { value: bounds.right, label: 'right' }
    ];
  }
  return [
    { value: bounds.top, label: 'top' },
    { value: (bounds.top + bounds.bottom) / 2, label: 'middle' },
    { value: bounds.bottom, label: 'bottom' }
  ];
}

/**
 * The closest pair of anchors within the threshold, or null.
 *
 * @param {Bounds} movingBounds
 * @param {Bounds} candidateBounds
 * @param {'x' | 'y'} axis
 * @returns {AlignmentSnap | null}
 */
export function findAlignmentSnap(movingBounds, candidateBounds, axis) {
  /** @type {AlignmentSnap | null} */
  let best = null;
  alignmentAnchors(movingBounds, axis).forEach(movingAnchor => {
    alignmentAnchors(candidateBounds, axis).forEach(candidateAnchor => {
      const delta = candidateAnchor.value - movingAnchor.value;
      if (Math.abs(delta) > ALIGNMENT_SNAP_THRESHOLD) return;
      if (!best || Math.abs(delta) < Math.abs(best.delta)) {
        best = {
          delta,
          value: candidateAnchor.value,
          movingAnchor: movingAnchor.label,
          candidateAnchor: candidateAnchor.label
        };
      }
    });
  });
  return best;
}

/**
 * The nearest vertical and horizontal alignment of the dragged component
 * (at its projected position) with any candidate, each guide spanning both
 * components, and the readout: where the component lands once snapped and
 * how far it has moved from where the drag started.
 *
 * @param {{ x: number, y: number }} projectedComponent
 * @param {readonly any[]} candidates
 * @param {{ x: number, y: number }} startPosition
 * @param {(component: any) => Bounds} boundsFor
 * @returns {{ vertical: AlignmentGuide | null, horizontal: AlignmentGuide | null, readout: { x: number, y: number, dx: number, dy: number } }}
 */
export function alignmentGuidesFor(projectedComponent, candidates, startPosition, boundsFor) {
  const movingBounds = boundsFor(projectedComponent);
  /** @type {AlignmentGuide | null} */
  let vertical = null;
  /** @type {AlignmentGuide | null} */
  let horizontal = null;
  for (const candidate of candidates) {
    const candidateBounds = boundsFor(candidate);
    const xMatch = findAlignmentSnap(movingBounds, candidateBounds, 'x');
    const yMatch = findAlignmentSnap(movingBounds, candidateBounds, 'y');
    if (xMatch && (!vertical || Math.abs(xMatch.delta) < Math.abs(vertical.delta))) {
      vertical = {
        ...xMatch,
        min: Math.min(movingBounds.top, candidateBounds.top) - GUIDE_OVERHANG,
        max: Math.max(movingBounds.bottom, candidateBounds.bottom) + GUIDE_OVERHANG
      };
    }
    if (yMatch && (!horizontal || Math.abs(yMatch.delta) < Math.abs(horizontal.delta))) {
      horizontal = {
        ...yMatch,
        min: Math.min(movingBounds.left, candidateBounds.left) - GUIDE_OVERHANG,
        max: Math.max(movingBounds.right, candidateBounds.right) + GUIDE_OVERHANG
      };
    }
  }
  const dx = projectedComponent.x - startPosition.x + (vertical?.delta || 0);
  const dy = projectedComponent.y - startPosition.y + (horizontal?.delta || 0);
  return {
    vertical,
    horizontal,
    readout: { x: projectedComponent.x + (vertical?.delta || 0), y: projectedComponent.y + (horizontal?.delta || 0), dx, dy }
  };
}
