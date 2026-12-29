// @ts-check
/**
 * Library devices that are no longer offered for new work, such as one whose trip curve has no source. Their records
 * stay in the library, so a project that already uses one keeps its curve and its warning.
 */

/**
 * The devices to offer in a picker: all but the withdrawn ones, which stay only where the project already uses them.
 * @template {{ id?: string, withdrawn?: unknown }} T
 * @param {T[]} devices @param {Iterable<unknown>} [usedIds]
 * @returns {T[]}
 */
export function offeredDevices(devices, usedIds = []) {
  const used = new Set(usedIds);
  return devices.filter(device => !device.withdrawn || used.has(device.id));
}

/** @param {{ id?: string, name?: string, withdrawn?: unknown }} device */
export const deviceLabel = device => `${device.name || device.id}${device.withdrawn ? ' (not offered for new work)' : ''}`;
