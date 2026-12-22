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

/**
 * Whether a divided tray holds slot groups that cannot be read, such as the
 * "[object Object]" older versions wrote over them on any Raceway Schedule
 * edit. What the slots were for is then unknown, not "any group".
 * @param {{num_slots?: unknown, slot_groups?: unknown} | null | undefined} tray
 * @returns {boolean}
 */
export function hasUnreadableSlotGroups(tray) {
    const raw = tray?.slot_groups;
    if (typeof raw !== 'string' || !raw.trim() || !(Number.parseInt(String(tray?.num_slots), 10) > 1)) return false;
    try {
        const parsed = JSON.parse(raw);
        return !parsed || typeof parsed !== 'object';
    } catch {
        return true;
    }
}

/**
 * @param {Array<{tray_id?: unknown, num_slots?: unknown, slot_groups?: unknown}>} trays
 * @returns {string[]} a note naming the divided trays whose slot groups cannot be read
 */
export function describeUnreadableSlotGroups(trays) {
    const ids = trays.filter(hasUnreadableSlotGroups).map(tray => tray.tray_id);
    return ids.length ? [`The slot groups of ${ids.join(', ')} cannot be read, so cables are not routed there. Enter them again on the Raceway Schedule.`] : [];
}
