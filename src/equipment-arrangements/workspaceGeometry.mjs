// @ts-check
/** Where the working space of a piece of equipment lies in the room. */
import { equipmentVolts } from '../equipmentWorkingSpace.mjs';

/** @typedef {{ x: number, y: number, w: number, h: number }} Rect */
/** @typedef {{ x: number, y: number, width: number, depth: number, facing: string, voltage?: any }} Block */

const EPS = 1e-6;

/** Whether two rectangles share area. Edges that only touch don't. @param {Rect} a @param {Rect} b */
export const overlap = (a, b) => a.x < b.x + b.w - EPS && a.x + a.w > b.x + EPS && a.y < b.y + b.h - EPS && a.y + a.h > b.y + EPS;

/**
 * Least width of the working space in feet: 30 in. (NEC 110.26(A)(2)), 3 ft over 600 V, or the width of the equipment
 * if that is more.
 *   https://www.ecmweb.com/national-electrical-code/code-basics/article/21259374/nec-requirements-for-working-clearances
 *   https://www-group.slac.stanford.edu/esh/eshmanual/references/electricalReqEquipSpace.pdf (section 2.2)
 * @param {any} voltage @param {number} faceWidth
 */
export const workingSpaceWidthFt = (voltage, faceWidth) => Math.max(faceWidth, (equipmentVolts(voltage) ?? 0) > 600 ? 3 : 2.5);

/**
 * The working space in front of a block. Where it is wider than the block it may start at either edge or lie anywhere
 * between, so it is put where nothing stands in it, as near the middle as that allows. If no place is clear it stays in
 * the middle, and the caller finds what is in the way.
 * @param {Block} eq @param {number} depth
 * @param {{ room: { width: number, depth: number }, obstacles: Rect[] }} around the other equipment and the interior walls
 * @returns {Rect}
 */
export function workingSpaceRect(eq, depth, { room, obstacles }) {
  const sideways = eq.facing === 'east' || eq.facing === 'west';
  const face = sideways ? eq.depth : eq.width;
  const start = sideways ? eq.y : eq.x;
  const width = workingSpaceWidthFt(eq.voltage, face);
  /** @param {number} at @returns {Rect} */
  const rectAt = at => {
    if (eq.facing === 'north') return { x: at, y: eq.y - depth, w: width, h: depth };
    if (eq.facing === 'east') return { x: eq.x + eq.width, y: at, w: depth, h: width };
    if (eq.facing === 'west') return { x: eq.x - depth, y: at, w: depth, h: width };
    return { x: at, y: eq.y + eq.depth, w: width, h: depth };
  };
  const [first, last] = [start + face - width, start];
  const middle = (first + last) / 2;
  const span = sideways ? room.depth : room.width;
  const edges = obstacles.flatMap(item => (sideways ? [item.y + item.h, item.y - width] : [item.x + item.w, item.x - width]));
  const clear = [middle, first, last, 0, span - width, ...edges]
    .filter(at => at >= first - EPS && at <= last + EPS && at >= -EPS && at + width <= span + EPS)
    .filter(at => !obstacles.some(item => overlap(rectAt(at), item)))
    .sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle));
  return rectAt(clear[0] ?? middle);
}
