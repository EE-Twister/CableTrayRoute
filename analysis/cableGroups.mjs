// @ts-check
/**
 * Comparison key of a cable group. Schedules hold "Power", "power " and
 * "POWER" for one group, so every comparison goes through this.
 * @param {unknown} group
 * @returns {string} '' when no group is set
 */
export function cableGroupKey(group) {
    return String(group ?? '').trim().toUpperCase();
}
