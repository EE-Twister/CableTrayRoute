// @ts-check
// A device's tag stands centered under it (over it for a bus), which is where
// the line to the next device runs. A tag that its line would cross moves to
// the side of that line. A tag that a person has placed stays where it is.
import { boxesOverlap, diagramMeasure, lineSegments, segmentBox, LABEL_GAP } from './connectionLabelLayout.mjs';

/** Clear space between a tag and the line it stands beside. */
const TAG_GAP = LABEL_GAP - 4;

/** @typedef {import('./connectionLabelLayout.mjs').Box} Box */
/** @typedef {import('./connectionLabelLayout.mjs').Point} Point */

/** @param {Box} box @param {number} dx @returns {Box} */
const shifted = (box, dx) => ({ ...box, left: box.left + dx, right: box.right + dx });

/**
 * How far each tag moves sideways, 0 where nothing crosses it or no side is free.
 *
 * @param {{ tags: Box[], lines?: Point[][], obstacles?: Box[] }} input
 * @returns {number[]}
 */
export function tagShifts({ tags, lines = [], obstacles = [] }) {
  const segments = lines.flatMap(points => lineSegments(points).map(segmentBox));
  const placed = [...tags];
  return tags.map((tag, index) => {
    /** @param {Box} box */
    const crossing = box => segments.filter(segment => boxesOverlap(box, segment));
    const crossed = crossing(tag);
    if (!crossed.length) return 0;
    const shift = crossed
      .flatMap(line => [line.right + TAG_GAP - tag.left, line.left - TAG_GAP - tag.right])
      .sort((a, b) => Math.abs(a) - Math.abs(b) || b - a)
      .find(dx => {
        const box = shifted(tag, dx);
        return !crossing(box).length
          && !obstacles.some(other => boxesOverlap(box, other))
          && !placed.some((other, place) => place !== index && boxesOverlap(box, other));
      }) || 0;
    placed[index] = shifted(tag, shift);
    return shift;
  });
}

/**
 * Moves the drawn tags off the lines. Call it before the cable names look for their places.
 *
 * @param {{ svg: SVGSVGElement, offsetOf: (id: string) => { x?: number, y?: number } | undefined, lines: Point[][], boxes: Box[] }} input
 *   offsetOf gives how far a person has moved the tag of a device
 */
export function moveTagsOffLines({ svg, offsetOf, lines, boxes }) {
  const measure = diagramMeasure(svg);
  /** @param {string} id */
  const isPlaced = id => Boolean(Number(offsetOf(id)?.x) || Number(offsetOf(id)?.y));
  const tags = Array.from(svg.querySelectorAll('.component-label'));
  const others = Array.from(svg.querySelectorAll('.transformer-port-label, .component-attribute, .component-datablock'));
  /** @param {Box} box */
  const isDrawn = box => box.right > box.left && box.bottom > box.top;
  const items = tags.map(element => ({ element, box: measure(element), fixed: isPlaced(/** @type {HTMLElement} */ (element).dataset.id || '') })).filter(item => isDrawn(item.box));
  const free = items.filter(item => !item.fixed);
  const obstacles = [...boxes, ...items.filter(item => item.fixed).map(item => item.box), ...others.map(measure).filter(isDrawn)];
  tagShifts({ tags: free.map(item => item.box), lines, obstacles }).forEach((dx, index) => {
    if (dx) free[index].element.setAttribute('x', String(Number(free[index].element.getAttribute('x')) + dx));
  });
}
