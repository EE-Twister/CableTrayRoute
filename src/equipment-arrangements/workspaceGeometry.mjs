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

/** The clear way a person needs, in feet: 24 in., the entrance width NEC 110.26(C)(2) names for large equipment. */
export const WAY_FT = 2;

/**
 * Which working spaces a person can't walk to. A 24 in. square is moved through the room between the equipment and the
 * interior walls. It has to get from inside the space to an egress door. Where no egress door is drawn, it has to get to
 * open floor, 3 ft clear on one side of the space. Working spaces may overlap, so they are not in the way.
 * @param {{ width: number, depth: number, doorways: { wall: string, position: number, width: number, isEgress?: boolean }[] }} room
 * @param {Rect[]} obstacles all the equipment and the interior walls
 * @param {{ id: string, rect: Rect }[]} spaces
 * @returns {Set<string>} the ids of the spaces without a way in
 */
export function spacesWithoutWay(room, obstacles, spaces) {
  const [right, bottom] = [room.width - WAY_FT, room.depth - WAY_FT];
  // From here on a rectangle holds the places of one corner of the square, so the square itself becomes a point.
  const blocked = obstacles.map(item => ({ x: item.x - WAY_FT, y: item.y - WAY_FT, w: item.w + WAY_FT, h: item.h + WAY_FT }));
  const starts = spaces.map(({ rect }) => ({ x: rect.x, y: rect.y, w: rect.w - WAY_FT, h: rect.h - WAY_FT }));
  const doors = room.doorways.filter(door => door.isEgress);
  const doorways = doors.filter(door => door.width >= WAY_FT - EPS).map(door => (door.wall === 'north' || door.wall === 'south'
    ? { x: door.position, y: door.wall === 'north' ? 0 : bottom, w: door.width - WAY_FT, h: 0 }
    : { x: door.wall === 'west' ? 0 : right, y: door.position, w: 0, h: door.width - WAY_FT }));
  const all = [...blocked, ...starts, ...doorways];
  /** The values where something begins or ends. @param {number} end @param {number[]} values */
  const cuts = (end, values) => [0, end, ...values].filter(value => value >= -EPS && value <= end + EPS).sort((a, b) => a - b)
    .filter((value, index, list) => !index || value - list[index - 1] > EPS);
  const xs = cuts(right, all.flatMap(item => [item.x, item.x + item.w]));
  const ys = cuts(bottom, all.flatMap(item => [item.y, item.y + item.h]));
  if (!xs.length || !ys.length) return new Set(spaces.map(space => space.id));

  // The floor is cut into cells: every second column is one of the values above, and the ones between are the gaps.
  const [columns, rows] = [xs.length * 2 - 1, ys.length * 2 - 1];
  /** First and last column or row from low to high. @param {number[]} list @param {number} low @param {number} high @param {boolean} edges */
  const range = (list, low, high, edges) => {
    let from = 0;
    while (from < list.length && (edges ? list[from] < low - 2 * EPS : list[from] <= low + 2 * EPS)) from += 1;
    let to = list.length - 1;
    while (to >= 0 && (edges ? list[to] > high + 2 * EPS : list[to] >= high - 2 * EPS)) to -= 1;
    if (edges) return [from * 2, to * 2];
    return [Math.max(0, from * 2 - 1), Math.min(list.length * 2 - 2, to * 2 + 1)];
  };
  /** Cells of a rectangle, its edges included or not. @param {Rect} rect @param {boolean} edges @returns {number[]} */
  const cellsOf = (rect, edges) => {
    const [left, last] = range(xs, rect.x, rect.x + rect.w, edges);
    const [top, low] = range(ys, rect.y, rect.y + rect.h, edges);
    const cells = [];
    for (let row = top; row <= low; row += 1) for (let column = left; column <= last; column += 1) cells.push(row * columns + column);
    return cells;
  };

  // 0 is free, -1 is taken, and a number above 0 names the connected floor a cell is part of.
  const floor = new Int32Array(columns * rows);
  blocked.filter(item => item.x < right && item.x + item.w > 0 && item.y < bottom && item.y + item.h > 0)
    .forEach(item => cellsOf(item, false).forEach(cell => { floor[cell] = -1; }));
  /** How far each connected floor reaches: west, east, north, south. @type {number[][]} */
  const reach = [[]];
  for (let first = 0; first < floor.length; first += 1) {
    if (floor[first]) continue;
    const name = reach.length;
    const far = [columns, 0, rows, 0];
    floor[first] = name;
    for (const queue = [first]; queue.length;) {
      const cell = /** @type {number} */ (queue.pop());
      const column = cell % columns;
      const row = (cell - column) / columns;
      far[0] = Math.min(far[0], column);
      far[1] = Math.max(far[1], column);
      far[2] = Math.min(far[2], row);
      far[3] = Math.max(far[3], row);
      [column > 0 ? cell - 1 : -1, column < columns - 1 ? cell + 1 : -1, cell - columns, cell + columns].forEach(next => {
        if (next < 0 || next >= floor.length || floor[next]) return;
        floor[next] = name;
        queue.push(next);
      });
    }
    // The edge of free floor is always free itself, so these are columns and rows of a value, not of a gap.
    reach.push([xs[Math.floor(far[0] / 2)], xs[Math.ceil(far[1] / 2)], ys[Math.floor(far[2] / 2)], ys[Math.ceil(far[3] / 2)]]);
  }
  /** @param {Rect[]} rects */
  const floorsOf = rects => new Set(rects.flatMap(rect => cellsOf(rect, true)).map(cell => floor[cell]).filter(name => name > 0));
  const atDoors = floorsOf(doorways);
  return new Set(spaces.filter(({ rect }, index) => ![...floorsOf([starts[index]])].some(name => {
    if (doors.length) return atDoors.has(name);
    const [west, east, north, south] = reach[name];
    return west <= rect.x - 3 + EPS || east >= rect.x + rect.w + 1 - EPS || north <= rect.y - 3 + EPS || south >= rect.y + rect.h + 1 - EPS;
  })).map(space => space.id));
}
