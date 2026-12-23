// @ts-check
// Which way current flows in each wire of the drawing.
//
// The short-circuit study follows one chain of components from a bus back to its source, and reads a wire as
// running from the supply to the load. A wire drawn the other way (from the board up to its transformer) used to
// end that chain early or send it into a load. The direction can be read from the drawing itself: where nothing
// beyond a wire has a source, current can only flow away from the sources. This module finds those wires and
// turns the ones drawn the other way round, so the study gives the same result whichever end a wire was started
// from. Wires inside a loop, or between two sources, have no one direction and are left as drawn.

/** On a turned wire: true. The cable resolver needs to know which end the wire was started from. */
export const DRAWN_THE_OTHER_WAY = Symbol('drawn the other way');
/** On a component one of whose wires was turned: its wires as drawn. */
export const CONNECTIONS_AS_DRAWN = Symbol('connections as drawn');

/** @typedef {{ a: number, b: number, owner: any, connection: any, turn: boolean }} Wire */

/**
 * Marks the wires that lead to a part of the network with no source in it. Such a part is a tree, so it is
 * taken off end by end; what is left holds the sources and every loop.
 *
 * @param {number} count
 * @param {Wire[]} wires
 * @param {boolean[]} source
 */
function markWiresOffTheSources(count, wires, source) {
  const at = Array.from({ length: count }, () => /** @type {Wire[]} */ ([]));
  wires.forEach(wire => { at[wire.a].push(wire); at[wire.b].push(wire); });
  const fed = [...source];
  const reach = source.flatMap((is, i) => (is ? [i] : []));
  while (reach.length) {
    const i = /** @type {number} */ (reach.pop());
    at[i].forEach(({ a, b }) => {
      const next = a === i ? b : a;
      if (!fed[next]) { fed[next] = true; reach.push(next); }
    });
  }
  const left = at.map(list => list.length);
  const removed = new Set();
  const ends = left.flatMap((degree, i) => (degree === 1 ? [i] : []));
  while (ends.length) {
    const i = /** @type {number} */ (ends.pop());
    if (left[i] !== 1 || source[i] || !fed[i]) continue;
    const wire = /** @type {Wire} */ (at[i].find(item => !removed.has(item)));
    removed.add(wire);
    // Current runs into `i`, the end with nothing but loads beyond it.
    if (wire.a === i) wire.turn = true;
    const other = wire.a === i ? wire.b : wire.a;
    left[i] -= 1;
    left[other] -= 1;
    if (left[other] === 1) ends.push(other);
  }
}

/**
 * The same drawing with every wire that has one possible direction drawn from the supply to the load. A drawing
 * with no such wire the wrong way round is returned as it is. The input is not changed.
 *
 * @param {any[]} comps
 * @param {{ isSource: (comp: any) => boolean, isOpen: (comp: any) => boolean }} adapter
 * @returns {any[]}
 */
export function drawFromTheSources(comps, { isSource, isOpen }) {
  /** @type {Map<string, number>} */
  const index = new Map();
  comps.forEach(comp => { if (comp?.id && !index.has(comp.id)) index.set(comp.id, index.size); });
  /** @type {Wire[]} */
  const wires = [];
  const source = new Array(index.size).fill(false);
  const open = new Array(index.size).fill(false);
  comps.forEach(comp => {
    const a = index.get(comp?.id);
    if (a === undefined) return;
    if (isOpen(comp)) open[a] = true;
    else if (isSource(comp)) source[a] = true;
    (Array.isArray(comp.connections) ? comp.connections : []).forEach((/** @type {any} */ connection) => {
      const b = index.get(connection?.target);
      if (b !== undefined && b !== a) wires.push({ a, b, owner: comp, connection, turn: false });
    });
  });
  // The drawing as a whole first, then with the open devices taken out, which settles both sides of an open tie.
  markWiresOffTheSources(index.size, wires, source);
  markWiresOffTheSources(index.size, wires.filter(wire => !open[wire.a] && !open[wire.b]), source);

  /** @type {Set<any>} */
  const turned = new Set();
  /** @type {Map<number, any[]>} */
  const gained = new Map();
  wires.filter(wire => wire.turn).forEach(({ a, b, owner, connection }) => {
    turned.add(connection);
    const { sourcePort, targetPort, ...rest } = connection;
    gained.set(b, [...(gained.get(b) || []), {
      ...rest,
      target: owner.id,
      ...(targetPort === undefined ? {} : { sourcePort: targetPort }),
      ...(sourcePort === undefined ? {} : { targetPort: sourcePort }),
      [DRAWN_THE_OTHER_WAY]: true
    }]);
    if (!gained.has(a)) gained.set(a, []);
  });
  if (!turned.size) return comps;
  const written = new Set();
  return comps.map(comp => {
    const i = index.get(comp?.id);
    const added = i === undefined ? undefined : gained.get(i);
    if (!added) return comp;
    const first = !written.has(i);
    written.add(i);
    const connections = Array.isArray(comp.connections) ? comp.connections : [];
    return {
      ...comp,
      connections: [...connections.filter((/** @type {any} */ connection) => !turned.has(connection)), ...(first ? added : [])],
      [CONNECTIONS_AS_DRAWN]: connections
    };
  });
}
