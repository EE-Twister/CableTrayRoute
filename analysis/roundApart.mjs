// @ts-check
/**
 * Rounding a value beside its limit. 65.003 kA against 65 kA, both to two decimals, reads "65 exceeds 65". Here
 * decimals are added until the two numbers stand in the same order as the real ones.
 */

/** @param {number} value @param {number} digits */
const rounded = (value, digits) => Number(value.toFixed(digits));

const MOST_DIGITS = 6;

/**
 * How many decimals tell the two apart, or `digits` when they are equal, or differ by less than anybody can read.
 * @param {number} value @param {number} limit @param {number} digits the decimals the page would use
 */
export function digitsApart(value, limit, digits) {
  const order = Math.sign(value - limit);
  if (!order || !Number.isFinite(order)) return digits;
  for (let more = digits; more <= MOST_DIGITS; more += 1) if (Math.sign(rounded(value, more) - rounded(limit, more)) === order) return more;
  return digits;
}

/** The value and its limit as numbers for a result or a table. @param {number} value @param {number} limit @param {number} [digits] @returns {[number, number]} */
export function roundApart(value, limit, digits = 2) {
  const enough = digitsApart(value, limit, digits);
  return [rounded(value, enough), rounded(limit, enough)];
}
