// @ts-check
// Where an IFC element stands. Its shape is drawn from its own placement, which
// is relative to the storey's, and so on up to the site.

/** @typedef {[number, number, number]} Point */
/** @typedef {{ origin: Point, x: Point, y: Point, z: Point }} Frame */

/** @type {Frame} */
const WORLD = { origin: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };

/** @param {Point} a @param {Point} b */
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** @param {Point} a @param {Point} b @returns {Point} */
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** @param {Point} a @returns {Point | null} */
const unit = a => { const length = Math.sqrt(dot(a, a)); return length > 1e-9 ? [a[0] / length, a[1] / length, a[2] / length] : null; };
/** @param {Frame} frame @param {Point} v @returns {Point} */
const turn = (frame, v) => /** @type {Point} */ ([0, 1, 2].map(i => frame.x[i] * v[0] + frame.y[i] * v[1] + frame.z[i] * v[2]));

/**
 * @param {string} text the IFC file
 * @param {Map<string, number[]>} points IFCCARTESIANPOINT by entity id
 * @returns {(entityBody: string, point: number[]) => number[]} a point of an
 *   element's shape, moved to where the element's placement puts it
 */
export function createIfcPlacementResolver(text, points) {
  /** @param {string} type @returns {Map<string, string[]>} */
  const collect = type => new Map([...text.matchAll(new RegExp(`#(\\d+)\\s*=\\s*${type}\\(([^;]*)\\);`, 'gi'))]
    .map(([, id, body]) => [id, body.split(',').map(value => value.trim().replace(/^#/, ''))]));
  const axes = collect('IFCAXIS2PLACEMENT3D');
  const placements = collect('IFCLOCALPLACEMENT');
  /** @type {Map<string, Point>} */
  const directions = new Map([...text.matchAll(/#(\d+)\s*=\s*IFCDIRECTION\(\(([^)]*)\)\)/gi)]
    .map(([, id, body]) => [id, /** @type {Point} */ ([...body.split(',').map(Number), 0, 0].slice(0, 3))]));
  /** @type {Map<string, Frame>} */
  const frames = new Map();

  /** @param {string} id @param {number} [depth] @returns {Frame} */
  const frameOf = (id, depth = 0) => {
    const placement = placements.get(id);
    if (!placement || depth > 50) return WORLD;
    const known = frames.get(id);
    if (known) return known;
    const parent = frameOf(placement[0], depth + 1);
    const [location, axis, ref] = axes.get(placement[1]) || [];
    const z = unit(directions.get(axis) || WORLD.z) || WORLD.z;
    const wanted = directions.get(ref) || WORLD.x;
    const along = dot(wanted, z);
    const x = unit([wanted[0] - along * z[0], wanted[1] - along * z[1], wanted[2] - along * z[2]]) || unit(cross(WORLD.y, z)) || WORLD.x;
    const shift = turn(parent, /** @type {Point} */ (points.get(location) || WORLD.origin));
    /** @type {Frame} */
    const frame = {
      origin: [parent.origin[0] + shift[0], parent.origin[1] + shift[1], parent.origin[2] + shift[2]],
      x: turn(parent, x), y: turn(parent, cross(z, x)), z: turn(parent, z)
    };
    frames.set(id, frame);
    return frame;
  };

  return (entityBody, point) => {
    const id = (entityBody.match(/#(\d+)/g) || []).map(ref => ref.slice(1)).find(ref => placements.has(ref));
    if (!id) return point;
    const frame = frameOf(id);
    return turn(frame, /** @type {Point} */ ([point[0] || 0, point[1] || 0, point[2] || 0]))
      .map((value, i) => +(value + frame.origin[i]).toFixed(6));
  };
}
