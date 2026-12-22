/**
 * What passes between a room layout (Equipment Arrangements) and the Equipment List.
 *
 * A block's x and y are feet from the corner of its own room, and are saved with the layout. X and Y in the
 * Equipment List are plant coordinates, which Auto-Build measures cable lengths from. The two never mix.
 */

const round2 = value => Math.round(Number(value) * 100) / 100;
const SIZE_FIELDS = ['width', 'depth', 'height', 'baseElevation'];
const TEXT_FIELDS = ['lineup', 'facing'];

/**
 * The Equipment List fields that a layout action changed. Position is never one of them.
 *
 * @param {object} block   the block after the action
 * @param {object} before  the block before it, or the block as read from the list when it was just placed
 * @returns {object} patch for the list record; empty when there is nothing to write
 */
export function equipmentListPatch(block, before) {
  const patch = {};
  for (const field of SIZE_FIELDS) {
    if (Number.isFinite(Number(block[field])) && round2(block[field]) !== round2(before?.[field])) patch[field] = String(round2(block[field]));
  }
  for (const field of TEXT_FIELDS) {
    if (String(block[field] || '') !== String(before?.[field] || '')) patch[field] = String(block[field] || '');
  }
  return patch;
}

/**
 * Placed equipment whose plant coordinates may be a copy of its room position. The page used to write the room
 * position over X and Y in the Equipment List. The earlier coordinates were not kept, so this only points the
 * items out.
 *
 * `same`: X and Y equal the block's room position, rounded as the page wrote it.
 * `inside`: X and Y fall inside the room's own dimensions, as they would if the block was moved back later.
 *
 * @returns {Array<{tag: string, arrangement: string, x: number, y: number, match: 'same'|'inside'}>}
 */
export function possiblyOverwrittenCoordinates(arrangements = [], equipmentList = []) {
  const found = new Map();
  const listByTag = new Map(equipmentList.filter(item => item?.tag).map(item => [item.tag, item]));
  for (const arrangement of arrangements) {
    for (const block of arrangement?.equipment || []) {
      const item = block?.listTag ? listByTag.get(block.listTag) : null;
      if (!item || item.x == null || item.y == null || String(item.x).trim() === '' || String(item.y).trim() === '') continue;
      const x = Number(item.x);
      const y = Number(item.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      const same = round2(x) === round2(block.x) && round2(y) === round2(block.y);
      const inside = x >= 0 && y >= 0 && x <= Number(arrangement.room?.width) && y <= Number(arrangement.room?.depth);
      if (!same && !inside) continue;
      if (same || !found.has(item.tag)) {
        found.set(item.tag, { tag: item.tag, arrangement: arrangement.name || '', x, y, match: same ? 'same' : 'inside' });
      }
    }
  }
  return [...found.values()];
}
