// @ts-check
/** The height of a tray from its coordinates in the Raceway Schedule, for the pages that ask how high it hangs. */

/** @param {unknown} value */
const number = value => { const read = parseFloat(`${value ?? ''}`); return Number.isFinite(read) ? read : null; };

/** The higher end of a tray, in feet, or null when it has no elevation. Wind and earthquake both grow with height. @param {any} tray */
export function scheduleHeightFt(tray) {
  const ends = [number(tray?.start_z), number(tray?.end_z)].filter(value => value !== null);
  return ends.length ? Math.max(.../** @type {number[]} */ (ends)) : null;
}
