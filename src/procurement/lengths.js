// @ts-check
/** Where the lengths of a cable order come from: the routes, the Cable Schedule, or typed here. */
import { cableLengthFt } from '../../utils/cableLength.mjs';

/** @typedef {{ name: string, lengthFt: number, quantity: number, size: string }} TypedCut */

/** Rows of the Cable Schedule that have a length, shaped like route results. @param {any[]} cables */
export const scheduleLengths = cables => (cables || []).flatMap(cable => {
  const tag = String(cable?.tag ?? cable?.name ?? cable?.cable_tag ?? '').trim();
  const length = cableLengthFt(cable);
  return tag && length > 0 ? [{ cable: tag, total_length: length, parallel_count: cable.parallel_count, assumed: Number(cable.length_assumed_ft) > 0 && Number(cable.length_assumed_ft) === length }] : [];
});

/** Typed cuts as route results and cables, so that the same calculation runs on them. @param {TypedCut[]} cuts */
export function typedOrder(cuts) {
  const usable = cuts.filter(cut => cut.lengthFt > 0);
  const names = new Map();
  return usable.map((cut, index) => {
    const wanted = cut.name.trim() || `Cut ${index + 1}`;
    const count = (names.get(wanted) || 0) + 1;
    names.set(wanted, count);
    const tag = count > 1 ? `${wanted} (${count})` : wanted;
    const quantity = Math.max(1, Math.round(cut.quantity) || 1);
    return { route: { cable: tag, total_length: cut.lengthFt, parallel_count: quantity }, cable: { tag, conductor_size: cut.size.trim(), parallel_count: quantity } };
  });
}
