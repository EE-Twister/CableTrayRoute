// @ts-check

/** @typedef {[number, string]} RowCount a number of rows and what one of them is, as in [14, 'cable'] */

/**
 * "14 cables, 6 trays and 1 conduit", leaving out what there is none of.
 * @param {RowCount[]} counts
 * @returns {string}
 */
export function describeRows(counts) {
  const parts = counts.filter(([count]) => count > 0).map(([count, name]) => `${count} ${name}${count === 1 ? '' : 's'}`);
  return parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
}
