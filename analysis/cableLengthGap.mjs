// @ts-check
/** When the length of a cable in the Cable Schedule and the length of its route are two different answers. */
import { cableLengthFt } from '../utils/cableLength.mjs';

export const LENGTH_MISMATCH_TOLERANCE_FT = 5;
export const LENGTH_MISMATCH_TOLERANCE_FRACTION = 0.1;

/** More than 5 ft and more than 10% of the schedule length apart. @param {number | null} routedFt @param {number | null} scheduledFt */
export const lengthsDisagree = (routedFt, scheduledFt) => Number(routedFt) > 0 && Number(scheduledFt) > 0
  && Math.abs(Number(routedFt) - Number(scheduledFt)) > Math.max(LENGTH_MISMATCH_TOLERANCE_FT, LENGTH_MISMATCH_TOLERANCE_FRACTION * Number(scheduledFt));

/** @param {any} value */
const key = value => String(value ?? '').trim().toLowerCase();

/**
 * The cables whose route and schedule lengths disagree, the largest gap first.
 * @param {any[]} routes rows with `cable` and `total_length` @param {any[]} cables rows of the Cable Schedule
 * @returns {{ tag: string, routedFt: number, scheduledFt: number }[]}
 */
export function lengthGaps(routes, cables) {
  const scheduled = new Map((cables || []).map(cable => [key(cable?.tag ?? cable?.name ?? cable?.cable_tag), cableLengthFt(cable)]));
  return (routes || []).flatMap(route => {
    const routedFt = Number.parseFloat(route?.total_length ?? route?.length);
    const scheduledFt = Number(scheduled.get(key(route?.cable ?? route?.cable_tag ?? route?.tag)));
    return lengthsDisagree(routedFt, scheduledFt) ? [{ tag: String(route.cable ?? route.cable_tag ?? route.tag), routedFt, scheduledFt }] : [];
  }).sort((a, b) => Math.abs(b.routedFt - b.scheduledFt) - Math.abs(a.routedFt - a.scheduledFt));
}
