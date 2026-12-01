// @ts-check
// The One-Line "Arrange source to load" layout: topology levels from the
// sources down, the level grid, and the bus-centric layout that hangs
// upstream equipment above the busiest bus and feeders below it. Nothing
// here touches the DOM; oneline.js supplies the symbol geometry through
// the place / placeBus callbacks and re-routes connections afterwards.

/**
 * @typedef {{ target: string }} LayoutConnection
 * @typedef {{
 *   id: string,
 *   x?: number,
 *   y?: number,
 *   width?: number,
 *   height?: number,
 *   connections?: LayoutConnection[]
 * } & Record<string, any>} LayoutComponent
 */

/** Spacing for the level grid and the bus-centric layout. */
export const AUTO_LAYOUT = Object.freeze({
  grid: Object.freeze({ x: 180, columnStep: 190, y: 120, rowStep: 140, unconnectedPerLevel: 4 }),
  bus: Object.freeze({
    x: 140,
    topY: 72,
    levelSpacing: 118,
    branchSpacing: 150,
    minBranches: 2,
    minWidth: 360,
    padding: 80,
    defaultHeight: 20,
    childSpacing: 100,
    overflowGap: 170,
    overflowColumns: 3
  }),
  defaultWidth: 80,
  defaultHeight: 40
});

/**
 * Whether any component in the list connects to the given id.
 *
 * @param {readonly LayoutComponent[]} items
 * @param {string} id
 */
function hasInbound(items, id) {
  return items.some(other => (other.connections || []).some(conn => conn.target === id));
}

/**
 * Each component's level below the sources: sources and components with no
 * inbound connection are level 0, and each connection pushes its target at
 * least one level below its source. Loops stop deepening once a level would
 * exceed the longest possible path. Components the walk never reaches are
 * stacked four to a level by list order.
 *
 * @param {readonly LayoutComponent[]} items
 * @param {(comp: LayoutComponent) => boolean} isSourceComponent
 * @returns {Map<string, number>}
 */
export function buildTopologyLevels(items, isSourceComponent) {
  const scope = new Set(items.map(comp => comp.id));
  const byId = new Map(items.map(comp => [comp.id, comp]));
  /** @type {Map<string, number>} */
  const level = new Map();
  const maxLevel = items.length;
  const seeds = items.filter(comp => isSourceComponent(comp) || !hasInbound(items, comp.id));
  const queue = seeds.map(comp => {
    level.set(comp.id, 0);
    return comp.id;
  });
  while (queue.length) {
    const id = /** @type {string} */ (queue.shift());
    const current = byId.get(id);
    const currentLevel = level.get(id) || 0;
    (current?.connections || []).forEach(conn => {
      if (!scope.has(conn.target)) return;
      const nextLevel = currentLevel + 1;
      // A path through n components is at most n - 1 levels long; deeper
      // means a loop (a tie breaker back to its bus), which would never end.
      if (nextLevel >= maxLevel) return;
      if (!level.has(conn.target) || nextLevel > /** @type {number} */ (level.get(conn.target))) {
        level.set(conn.target, nextLevel);
        queue.push(conn.target);
      }
    });
  }
  items.forEach((comp, idx) => {
    if (!level.has(comp.id)) level.set(comp.id, Math.floor(idx / AUTO_LAYOUT.grid.unconnectedPerLevel));
  });
  return level;
}

/**
 * @param {(comp: LayoutComponent) => string} sortKey
 * @returns {(a: LayoutComponent, b: LayoutComponent) => number}
 */
export function compareBySortKey(sortKey) {
  return (a, b) => sortKey(a).localeCompare(sortKey(b));
}

/**
 * Components grouped by level, levels in order, each level sorted by tag.
 *
 * @param {readonly LayoutComponent[]} targets
 * @param {ReadonlyMap<string, number>} level
 * @param {(comp: LayoutComponent) => string} sortKey
 * @returns {LayoutComponent[][]}
 */
export function levelGroups(targets, level, sortKey) {
  /** @type {Map<number, LayoutComponent[]>} */
  const groups = new Map();
  targets.forEach(comp => {
    const rank = level.get(comp.id) || 0;
    if (!groups.has(rank)) groups.set(rank, []);
    /** @type {LayoutComponent[]} */ (groups.get(rank)).push(comp);
  });
  return [...groups.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, group]) => group.sort(compareBySortKey(sortKey)));
}

/**
 * Top-left of the idx-th component on a grid level.
 *
 * @param {number} rank
 * @param {number} idx
 */
export function gridSlot(rank, idx) {
  const { x, columnStep, y, rowStep } = AUTO_LAYOUT.grid;
  return { x: x + idx * columnStep, y: y + rank * rowStep };
}

/**
 * The bus with the most connections inside the arranged set (first one on a tie).
 *
 * @param {readonly LayoutComponent[]} buses
 * @param {readonly LayoutComponent[]} targets
 * @returns {LayoutComponent | null}
 */
export function chooseMainBus(buses, targets) {
  const ids = new Set(targets.map(comp => comp.id));
  /** @param {LayoutComponent} bus */
  const degree = bus => {
    const outbound = (bus.connections || []).filter(conn => ids.has(conn.target)).length;
    const inbound = targets.filter(comp => (comp.connections || []).some(conn => conn.target === bus.id)).length;
    return outbound + inbound;
  };
  return [...buses].sort((a, b) => degree(b) - degree(a))[0] || null;
}

/**
 * Bus width for the larger of its upstream and downstream branch counts.
 *
 * @param {number} upstreamCount
 * @param {number} downstreamCount
 */
export function busWidthFor(upstreamCount, downstreamCount) {
  const { branchSpacing, minBranches, minWidth, padding } = AUTO_LAYOUT.bus;
  const branchCount = Math.max(downstreamCount, upstreamCount, minBranches);
  return Math.max(minWidth, branchCount * branchSpacing + padding);
}

/**
 * Center x of the idx-th of count branches spread evenly along the bus.
 *
 * @param {number} busX
 * @param {number} busWidth
 * @param {number} idx
 * @param {number} count
 */
export function branchCenterX(busX, busWidth, idx, count) {
  return busX + busWidth * ((idx + 1) / (count + 1));
}

/**
 * Horizontal offsets for children fanned out under one parent.
 *
 * @param {number} count
 */
export function childOffsets(count) {
  const { childSpacing } = AUTO_LAYOUT.bus;
  const spread = Math.max(1, count - 1) * childSpacing;
  return Array.from({ length: count }, (_, idx) => (count === 1 ? 0 : idx * childSpacing - spread / 2));
}

/**
 * Center and top of the idx-th component the bus-centric layout could not
 * reach, three across to the right of the bus.
 *
 * @param {number} busX
 * @param {number} busWidth
 * @param {number} busY
 * @param {number} idx
 */
export function overflowSlot(busX, busWidth, busY, idx) {
  const { overflowGap, overflowColumns, branchSpacing, levelSpacing } = AUTO_LAYOUT.bus;
  return {
    centerX: busX + busWidth + overflowGap + (idx % overflowColumns) * branchSpacing,
    y: busY + Math.floor(idx / overflowColumns) * levelSpacing
  };
}

/**
 * Lay the arranged components out around their busiest bus: sources and
 * other feeders above it, its direct loads below it, their downstream
 * equipment fanned out level by level, and anything left over to the right.
 * Returns false when there is no bus to center on.
 *
 * @param {readonly LayoutComponent[]} targets
 * @param {{
 *   isBusComponent: (comp: LayoutComponent) => boolean,
 *   isSourceComponent: (comp: LayoutComponent) => boolean,
 *   sortKey: (comp: LayoutComponent) => string,
 *   placeBus: (bus: LayoutComponent, box: { x: number, y: number, width: number }) => void,
 *   place: (comp: LayoutComponent, left: number, top: number) => void
 * }} deps
 */
export function applyBusCentricLayout(targets, { isBusComponent, isSourceComponent, sortKey, placeBus, place }) {
  const buses = targets.filter(comp => isBusComponent(comp));
  if (!buses.length) return false;
  const byId = new Map(targets.map(comp => [comp.id, comp]));
  const mainBus = chooseMainBus(buses, targets);
  if (!mainBus) return false;
  const { x: busX, topY, levelSpacing } = AUTO_LAYOUT.bus;
  const { defaultWidth, defaultHeight } = AUTO_LAYOUT;
  const busY = topY + levelSpacing;
  const byTag = compareBySortKey(sortKey);
  const busChildren = /** @type {LayoutComponent[]} */ ((mainBus.connections || [])
    .map(conn => byId.get(conn.target))
    .filter(comp => comp && !isBusComponent(comp)));
  const upstream = targets
    .filter(comp => comp !== mainBus && (comp.connections || []).some(conn => conn.target === mainBus.id))
    .sort((a, b) => Number(isSourceComponent(b)) - Number(isSourceComponent(a)) || byTag(a, b));
  const busWidth = busWidthFor(upstream.length, busChildren.length);
  placeBus(mainBus, { x: busX, y: busY, width: busWidth });
  const positioned = new Set([mainBus.id]);
  /**
   * @param {LayoutComponent} comp
   * @param {number} centerX
   * @param {number} y
   */
  const placeAtCenter = (comp, centerX, y) => {
    place(comp, centerX - ((Number(comp.width) || defaultWidth) / 2), y);
    positioned.add(comp.id);
  };
  upstream.forEach((comp, idx) => {
    placeAtCenter(comp, branchCenterX(busX, busWidth, idx, upstream.length), topY - (Number(comp.height) || defaultHeight));
  });
  busChildren.forEach((comp, idx) => {
    placeAtCenter(comp, branchCenterX(busX, busWidth, idx, busChildren.length), busY + levelSpacing);
  });
  /** @type {Map<string, LayoutComponent[]>} */
  const outgoingBySource = new Map();
  targets.forEach(comp => {
    (comp.connections || []).forEach(conn => {
      const target = byId.get(conn.target);
      if (!target || target === mainBus || isBusComponent(target)) return;
      if (!outgoingBySource.has(comp.id)) outgoingBySource.set(comp.id, []);
      /** @type {LayoutComponent[]} */ (outgoingBySource.get(comp.id)).push(target);
    });
  });
  for (let depth = 0; depth < targets.length; depth++) {
    let moved = false;
    targets.forEach(parent => {
      if (!positioned.has(parent.id)) return;
      const children = (outgoingBySource.get(parent.id) || []).filter(child => !positioned.has(child.id));
      if (!children.length) return;
      const parentCenterX = Number(parent.x) + (Number(parent.width) || defaultWidth) / 2;
      const childTop = Number(parent.y) + (Number(parent.height) || defaultHeight) + levelSpacing;
      const offsets = childOffsets(children.length);
      children.forEach((child, idx) => {
        placeAtCenter(child, parentCenterX + offsets[idx], childTop);
        moved = true;
      });
    });
    if (!moved) break;
  }
  targets
    .filter(comp => !positioned.has(comp.id))
    .sort(byTag)
    .forEach((comp, idx) => {
      const slot = overflowSlot(busX, busWidth, busY, idx);
      placeAtCenter(comp, slot.centerX, slot.y);
    });
  return true;
}

/** @param {number} count */
export function arrangedMessage(count) {
  return `Arranged ${count} item${count === 1 ? '' : 's'} from source to load`;
}
