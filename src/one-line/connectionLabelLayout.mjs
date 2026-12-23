// @ts-check
// Where cable names go on the One-Line. A name has to stand beside its own
// line, or a reader takes the wrong cable for a circuit. So a name first tries
// every place along its own line, on both sides, clear of equipment, other
// names and other lines. Only when no such place is free does it move away, and
// then a thin dashed line leads back to the line it belongs to.
import { createBoxSpatialIndex } from './labelSpatialIndex.js';

/**
 * @typedef {{ x: number, y: number }} Point
 * @typedef {{ left: number, top: number, right: number, bottom: number }} Box
 * @typedef {{ x: number, y: number, textAnchor: 'start' | 'middle' | 'end', away?: boolean }} LabelPlace
 */

/** Gap between a line and the name beside it, in diagram units. */
export const LABEL_GAP = 11;
/** Step between two places tried along a line. */
export const LABEL_STEP = 6;
/** Farthest a name may move from its line, in diagram units. */
export const LABEL_AWAY_LIMIT = 216;
/** Clear space kept around a name. */
export const LABEL_CLEARANCE = 3;

/**
 * @param {Box} a
 * @param {Box} b
 * @param {number} [padding]
 */
export function boxesOverlap(a, b, padding = 0) {
  return !(
    a.right + padding <= b.left
    || a.left - padding >= b.right
    || a.bottom + padding <= b.top
    || a.top - padding >= b.bottom
  );
}

/** @param {Point[]} points */
export function lineSegments(points = []) {
  return points.slice(1).map((second, index) => {
    const first = points[index];
    return { first, second, length: Math.hypot(second.x - first.x, second.y - first.y) };
  }).filter(segment => Number.isFinite(segment.length) && segment.length > 0);
}

/** @param {{ first: Point, second: Point }} segment @returns {Box} */
export const segmentBox = ({ first, second }) => ({
  left: Math.min(first.x, second.x),
  right: Math.max(first.x, second.x),
  top: Math.min(first.y, second.y),
  bottom: Math.max(first.y, second.y)
});

/**
 * The box a name fills at a place.
 *
 * @param {LabelPlace} place
 * @param {{ width: number, height: number }} size
 * @returns {Box}
 */
export function labelBoxAt(place, { width, height }) {
  const left = place.textAnchor === 'start' ? place.x : place.textAnchor === 'end' ? place.x - width : place.x - width / 2;
  return { left, right: left + width, top: place.y - height / 2, bottom: place.y + height / 2 };
}

/**
 * Every place beside a line, longest stretch first and from its middle out.
 *
 * @param {Point[]} points
 * @returns {LabelPlace[]}
 */
export function placesBesideLine(points) {
  return lineSegments(points).sort((a, b) => b.length - a.length).flatMap(({ first, second, length }) => {
    const horizontal = Math.abs(second.x - first.x) >= Math.abs(second.y - first.y);
    /** @type {LabelPlace[]} */
    const places = [];
    for (let distance = 0; distance <= length / 2; distance += LABEL_STEP) {
      (distance ? [-distance, distance] : [0]).forEach(offset => {
        const ratio = 0.5 + offset / length;
        const x = first.x + (second.x - first.x) * ratio;
        const y = first.y + (second.y - first.y) * ratio;
        if (horizontal) {
          places.push({ x, y: y - LABEL_GAP, textAnchor: 'middle' }, { x, y: y + LABEL_GAP, textAnchor: 'middle' });
        } else {
          places.push({ x: x + LABEL_GAP, y, textAnchor: 'start' }, { x: x - LABEL_GAP, y, textAnchor: 'end' });
        }
      });
    }
    return places;
  });
}

/**
 * Places away from the line, nearest first. A name there needs a leader line.
 *
 * @param {LabelPlace} from
 * @returns {LabelPlace[]}
 */
export function placesAwayFromLine(from) {
  const step = LABEL_STEP * 3;
  /** @type {LabelPlace[]} */
  const places = [];
  for (let ring = 1; ring * step <= LABEL_AWAY_LIMIT; ring += 1) {
    for (let side = -ring; side <= ring; side += 1) {
      places.push(
        { x: from.x + side * step, y: from.y - ring * step, textAnchor: from.textAnchor, away: true },
        { x: from.x + side * step, y: from.y + ring * step, textAnchor: from.textAnchor, away: true },
        { x: from.x - ring * step, y: from.y + side * step, textAnchor: from.textAnchor, away: true },
        { x: from.x + ring * step, y: from.y + side * step, textAnchor: from.textAnchor, away: true }
      );
    }
  }
  return places;
}

/**
 * Finds a place for each name. Names on short lines choose first, because they
 * have the fewest places to go. The result is in the order of the input.
 *
 * @param {{
 *   labels: { points: Point[], width: number, height: number }[],
 *   lines?: Point[][],
 *   obstacles?: Box[]
 * }} input  `lines` holds every line drawn, the names' own lines too
 * @returns {(LabelPlace | null)[]}
 */
export function placeConnectionLabels({ labels, lines = [], obstacles = [] }) {
  const taken = createBoxSpatialIndex(obstacles.filter(box => Object.values(box).every(Number.isFinite)));
  const crossed = createBoxSpatialIndex();
  lines.forEach(points => lineSegments(points).forEach(segment => crossed.add(segmentBox(segment))));
  const longest = labels.map(label => Math.max(0, ...lineSegments(label.points).map(segment => segment.length)));
  /** @type {(LabelPlace | null)[]} */
  const result = labels.map(() => null);
  labels.map((_, index) => index).sort((a, b) => longest[a] - longest[b] || a - b).forEach(index => {
    const label = labels[index];
    const beside = placesBesideLine(label.points);
    if (!beside.length || !(label.width > 0)) return;
    /** @param {LabelPlace} place */
    const isFree = place => {
      const box = labelBoxAt(place, label);
      return !taken.hasOverlap(box, (a, b) => boxesOverlap(a, b, LABEL_CLEARANCE), LABEL_CLEARANCE)
        && !crossed.hasOverlap(box, (a, b) => boxesOverlap(a, b));
    };
    const place = beside.find(isFree) || placesAwayFromLine(beside[0]).find(isFree) || { ...beside[0], away: true };
    taken.add(labelBoxAt(place, label));
    result[index] = place;
  });
  return result;
}

/**
 * The dashed line from a name that had to move to the line it belongs to.
 *
 * @param {LabelPlace} place
 * @param {{ width: number, height: number }} size
 * @param {Point[]} points
 * @returns {{ from: Point, to: Point }}
 */
export function labelLeader(place, size, points) {
  const box = labelBoxAt(place, size);
  const { first, second } = lineSegments(points).sort((a, b) => b.length - a.length)[0];
  const to = { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
  return {
    from: { x: Math.min(Math.max(to.x, box.left), box.right), y: Math.min(Math.max(to.y, box.top), box.bottom) },
    to
  };
}

/**
 * Measures a drawn element in diagram units, whatever the zoom.
 *
 * @param {SVGSVGElement} svg
 * @returns {(element: Element) => Box}
 */
export function diagramMeasure(svg) {
  const matrix = typeof svg.getScreenCTM === 'function' ? svg.getScreenCTM() : null;
  const { a: scaleX = 1, d: scaleY = 1, e: originX = 0, f: originY = 0 } = matrix || {};
  return element => {
    const box = element.getBoundingClientRect();
    return {
      left: (box.left - originX) / scaleX,
      right: (box.right - originX) / scaleX,
      top: (box.top - originY) / scaleY,
      bottom: (box.bottom - originY) / scaleY
    };
  };
}

/**
 * Moves the drawn names to their places and draws the leaders. Sizes come from
 * the drawing itself, turned back into diagram units, so zoom doesn't matter.
 *
 * @param {{
 *   doc: Document, svgNS: string, svg: SVGSVGElement, surface: Element,
 *   placements: { label: SVGTextElement, points: Point[] }[],
 *   lines?: Point[][], obstacles?: Box[], obstacleElements?: Element[]
 * }} input
 */
export function layoutRenderedConnectionLabels({ doc, svgNS, svg, surface, placements, lines = placements.map(item => item.points), obstacles = [], obstacleElements = [] }) {
  const measure = diagramMeasure(svg);
  const labels = placements.map(({ label, points }) => {
    const box = measure(label);
    return { points, width: box.right - box.left, height: box.bottom - box.top };
  });
  const measured = obstacleElements.map(measure).filter(box => box.right > box.left && box.bottom > box.top);
  placeConnectionLabels({ labels, lines, obstacles: [...obstacles, ...measured] }).forEach((place, index) => {
    if (!place) return;
    const { label, points } = placements[index];
    label.setAttribute('x', String(place.x));
    label.setAttribute('y', String(place.y));
    label.setAttribute('text-anchor', place.textAnchor);
    if (!place.away) return;
    const { from, to } = labelLeader(place, labels[index], points);
    const leader = doc.createElementNS(svgNS, 'line');
    Object.entries({ x1: from.x, y1: from.y, x2: to.x, y2: to.y, stroke: label.getAttribute('fill') || 'currentColor', 'stroke-width': 1, 'stroke-dasharray': '3 3' })
      .forEach(([name, value]) => leader.setAttribute(name, String(value)));
    leader.classList.add('conn-label-leader');
    /** @type {SVGElement} */ (leader).style.pointerEvents = 'none';
    surface.insertBefore(leader, label);
  });
}
