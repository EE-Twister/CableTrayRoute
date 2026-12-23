// @ts-check
/**
 * Cuts long tray runs into pieces that can be shipped. The pieces of a run together hold the
 * same sections, supports, joints and expansion fittings as the whole run.
 */

const number = value => Number.parseFloat(value) || 0;

/** The longest piece that can be shipped: whole sections, or the limit itself where one section is longer. @param {number} limitFt @param {number} sectionFt */
export function pieceLength(limitFt, sectionFt) {
  const whole = Math.floor(limitFt / sectionFt + 1e-9) * sectionFt;
  return whole > 0 ? whole : limitFt;
}

/** How many supports a run needs, one at each end and one at each spacing. @param {number} lengthFt @param {number} spacingFt */
export const supportCount = (lengthFt, spacingFt) => Math.max(2, Math.ceil(lengthFt / spacingFt - 1e-9) + 1);

/**
 * @param {any[]} trays Raceway Schedule rows.
 * @param {{ maxShippingLengthFt: number, sectionLengthFt: number, supportSpacingFt: number, expansionFittingIntervalFt: number }} limits
 * @returns {any[]} Rows with `spool_piece`: what the piece takes from its run.
 */
export function splitTraysForShipping(trays, { maxShippingLengthFt, sectionLengthFt, supportSpacingFt, expansionFittingIntervalFt }) {
  const longest = pieceLength(maxShippingLengthFt, sectionLengthFt);
  return trays.flatMap(tray => {
    const id = String(tray.tray_id || tray.id || '');
    const start = ['x', 'y', 'z'].map(axis => number(tray[`start_${axis}`]));
    const end = ['x', 'y', 'z'].map(axis => number(tray[`end_${axis}`]));
    const length = Math.hypot(...end.map((value, axis) => value - start[axis]));
    const count = length <= maxShippingLengthFt + 1e-6 ? 1 : Math.ceil(length / longest - 1e-6);
    const supports = supportCount(length, supportSpacingFt);
    const fittingsTo = distance => (expansionFittingIntervalFt > 0 ? Math.floor(distance / expansionFittingIntervalFt + 1e-9) : 0);
    // Supports stand at every spacing from the start; the last one stands at the end of the run.
    const supportsBefore = distance => Math.min(supports - 1, Math.ceil(distance / spacingOf(length, supports, supportSpacingFt) - 1e-9));
    return Array.from({ length: count }, (_, index) => {
      const from = index * longest;
      const to = Math.min(length, from + longest);
      const last = index === count - 1;
      const at = distance => start.map((value, axis) => (length > 0 ? value + ((end[axis] - value) * distance) / length : value));
      const [a, b] = [at(from), at(last ? length : to)];
      return {
        ...tray,
        ...(count > 1 ? {
          tray_id: `${id} (${index + 1} of ${count})`,
          start_x: a[0], start_y: a[1], start_z: a[2],
          end_x: b[0], end_y: b[1], end_z: b[2],
        } : {}),
        spool_piece: {
          run: id,
          index,
          count,
          supports: last ? supports - supportsBefore(from) : supportsBefore(to) - supportsBefore(from),
          expansionFittings: fittingsTo(last ? length : to) - fittingsTo(from),
        },
      };
    });
  });
}

/** A run shorter than one spacing has its two supports at its ends. */
const spacingOf = (length, supports, spacing) => (supports === 2 && length > 0 ? Math.max(length, spacing) : spacing);

/** Joints made in the field: the end of a piece whose next piece is on another spool. @param {any[]} trays */
export function fieldJoints(trays) {
  const here = new Set(trays.filter(tray => tray.spool_piece).map(tray => `${tray.spool_piece.run}|${tray.spool_piece.index}`));
  return trays.filter(({ spool_piece: piece }) => piece && piece.index < piece.count - 1 && !here.has(`${piece.run}|${piece.index + 1}`)).length;
}
