// @ts-check
/**
 * The length that the Cable Schedule shows: the one that the studies use, in feet.
 *
 * A cable from a sample, a file or an older project can hold its length as text ("95 ft"), in another unit or
 * under another name. A number box shows such a value as blank. Showing it changes nothing that is stored.
 */
import { cableLengthFt } from '../../utils/cableLength.mjs';

const text = (/** @type {any} */ value) => String(value ?? '').trim();

/** @param {any} cable @returns {string|number} the length in feet, '' when there is none */
export function shownCableLength(cable) {
  const used = cableLengthFt(cable);
  const stored = Number(text(cable?.length) || NaN);
  if (Number.isFinite(stored) && (stored === used || !used)) return cable.length;
  return used > 0 ? Number(used.toFixed(4)) : '';
}

/** Where the shown length comes from, when that isn't the number stored as the length. @param {any} cable */
export function shownCableLengthNote(cable) {
  const shown = shownCableLength(cable);
  if (shown === '' || Number(text(cable?.length) || NaN) === Number(shown)) return '';
  return text(cable?.length) ? `Stored as "${text(cable.length)}". The studies use ${shown} ft.`
    : `Taken from another length stored with this cable. The studies use ${shown} ft.`;
}
