// @ts-check
// The One-Line tree layout used by Auto Arrange when a diagram has more than one
// bus: each source sits at the top, every component hangs beneath the one that
// feeds it, and a bus is drawn as a wide bar spanning the columns of what it
// feeds, so a service entrance, its panels and their loads read as the usual
// one-line tree. Nothing here touches the DOM; oneline.js supplies the placement
// callbacks and re-routes connections afterwards.

/**
 * @typedef {{
 *   id: string,
 *   x?: number,
 *   y?: number,
 *   width?: number,
 *   height?: number,
 *   connections?: { target: string }[]
 * } & Record<string, any>} TreeComponent
 */

export const TREE_LAYOUT = Object.freeze({
  startX: 140,
  topY: 80,
  columnGap: 70,
  rowGap: 110,
  rootGap: 140,
  minSlotWidth: 110,
  busPadding: 50,
  minBusWidth: 160,
  defaultWidth: 80,
  defaultHeight: 40,
  busHeight: 20
});

/** @param {readonly TreeComponent[]} targets @param {(comp: TreeComponent) => boolean} isBusComponent */
export function shouldUseTreeLayout(targets, isBusComponent) {
  return targets.filter(comp => isBusComponent(comp)).length >= 2;
}

/**
 * @typedef {{ comp: TreeComponent, depth: number, children: TreeNode[], width: number, centerX: number, bus: boolean }} TreeNode
 */

/**
 * Lay the components out as a tree below their sources.
 *
 * @param {readonly TreeComponent[]} targets
 * @param {{
 *   isBusComponent: (comp: TreeComponent) => boolean,
 *   isSourceComponent: (comp: TreeComponent) => boolean,
 *   sortKey: (comp: TreeComponent) => string,
 *   placeBus: (bus: TreeComponent, box: { x: number, y: number, width: number }) => void,
 *   place: (comp: TreeComponent, left: number, top: number) => void
 * }} deps
 * @returns {boolean} false when there is nothing to arrange
 */
export function applyTreeLayout(targets, { isBusComponent, isSourceComponent, sortKey, placeBus, place }) {
  if (!targets.length) return false;
  const L = TREE_LAYOUT;
  const byId = new Map(targets.map(comp => [comp.id, comp]));
  const byTag = (/** @type {TreeComponent} */ a, /** @type {TreeComponent} */ b) =>
    sortKey(a).localeCompare(sortKey(b), undefined, { numeric: true });
  const inbound = new Set();
  targets.forEach(comp => (comp.connections || []).forEach(conn => { if (byId.has(conn.target) && conn.target !== comp.id) inbound.add(conn.target); }));
  const roots = targets
    // A source with nothing to feed is a leaf, not a root, however it was classified.
    .filter(comp => (isSourceComponent(comp) && (comp.connections || []).length > 0) || !inbound.has(comp.id))
    .sort((a, b) => Number(isSourceComponent(b)) - Number(isSourceComponent(a)) || byTag(a, b));

  /** @type {Map<string, TreeNode>} */
  const nodes = new Map();
  /** @param {TreeComponent} comp @param {number} depth */
  const makeNode = (comp, depth) => {
    /** @type {TreeNode} */
    const node = { comp, depth, children: [], width: 0, centerX: 0, bus: isBusComponent(comp) };
    nodes.set(comp.id, node);
    return node;
  };
  const rootNodes = roots.map(comp => makeNode(comp, 0));
  // Breadth-first so a component hangs from its nearest feeder; ties back to
  // an already-placed component stay as drawn connections, not tree edges.
  const queue = [...rootNodes];
  while (queue.length) {
    const node = /** @type {TreeNode} */ (queue.shift());
    const children = (node.comp.connections || [])
      .map(conn => byId.get(conn.target))
      .filter(/** @returns {child is TreeComponent} */ child => Boolean(child) && !nodes.has(/** @type {TreeComponent} */ (child).id))
      .sort(byTag);
    children.forEach(child => {
      if (nodes.has(child.id)) return;
      const childNode = makeNode(child, node.depth + 1);
      node.children.push(childNode);
      queue.push(childNode);
    });
  }
  // Anything the walk never reached (a loop with no source) becomes its own root.
  targets.filter(comp => !nodes.has(comp.id)).sort(byTag).forEach(comp => {
    const node = makeNode(comp, 0);
    rootNodes.push(node);
    const stack = [node];
    while (stack.length) {
      const current = /** @type {TreeNode} */ (stack.pop());
      (current.comp.connections || []).forEach(conn => {
        const child = byId.get(conn.target);
        if (!child || nodes.has(child.id)) return;
        const childNode = makeNode(child, current.depth + 1);
        current.children.push(childNode);
        stack.push(childNode);
      });
    }
  });

  /** @param {TreeComponent} comp */
  const widthOf = comp => Number(comp.width) > 0 ? Number(comp.width) : L.defaultWidth;
  /** @param {TreeComponent} comp @param {boolean} bus */
  const heightOf = (comp, bus) => Number(comp.height) > 0 ? Number(comp.height) : (bus ? L.busHeight : L.defaultHeight);

  /** @param {TreeNode} node @returns {number} */
  const measure = node => {
    const own = node.bus ? L.minBusWidth : Math.max(widthOf(node.comp) + L.columnGap, L.minSlotWidth);
    const childTotal = node.children.reduce((sum, child) => sum + measure(child), 0);
    node.width = Math.max(own, childTotal);
    return node.width;
  };
  /** @param {TreeNode} node @param {number} left */
  const assign = (node, left) => {
    if (!node.children.length) {
      node.centerX = left + node.width / 2;
      return;
    }
    const childTotal = node.children.reduce((sum, child) => sum + child.width, 0);
    let cursor = left + (node.width - childTotal) / 2;
    node.children.forEach(child => {
      assign(child, cursor);
      cursor += child.width;
    });
    const first = node.children[0].centerX;
    const last = node.children[node.children.length - 1].centerX;
    node.centerX = (first + last) / 2;
  };

  let cursorX = L.startX;
  rootNodes.forEach(root => {
    measure(root);
    assign(root, cursorX);
    cursorX += root.width + L.rootGap;
  });

  /** @type {Map<number, number>} */
  const rowHeight = new Map();
  nodes.forEach(node => rowHeight.set(node.depth, Math.max(rowHeight.get(node.depth) || 0, heightOf(node.comp, node.bus))));
  /** @type {number[]} */
  const rowTop = [];
  const depths = [...rowHeight.keys()].sort((a, b) => a - b);
  depths.forEach((depth, idx) => {
    rowTop[depth] = idx === 0 ? L.topY : rowTop[depths[idx - 1]] + /** @type {number} */ (rowHeight.get(depths[idx - 1])) + L.rowGap;
  });

  nodes.forEach(node => {
    const top = rowTop[node.depth];
    if (node.bus) {
      const first = node.children.length ? node.children[0].centerX : node.centerX;
      const last = node.children.length ? node.children[node.children.length - 1].centerX : node.centerX;
      const span = Math.max(L.minBusWidth, last - first + 2 * L.busPadding);
      placeBus(node.comp, { x: node.centerX - span / 2, y: top, width: span });
    } else {
      place(node.comp, node.centerX - widthOf(node.comp) / 2, top);
    }
  });
  return true;
}
