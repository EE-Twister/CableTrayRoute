// @ts-check

/**
 * Same result as Number.isFinite(value) for every input, but declared as a
 * type guard so checked modules can use the value as a number afterwards.
 *
 * @param {unknown} value
 * @returns {value is number}
 */
export function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}
