// @ts-check
// Case- and accent-insensitive text ordering for sorted lists.
//
// `a.localeCompare(b, undefined, { sensitivity: 'base' })` builds collation
// state on every call; sorting the protective-device library that way took
// about 400 ms of TCC startup on a 4x-throttled CPU. The spec defines
// localeCompare with locales and options in terms of Intl.Collator, so one
// shared collator with the same options gives the same order.

const baseCollator = new Intl.Collator(undefined, { sensitivity: 'base' });

/**
 * Same result as `String(a).localeCompare(String(b), undefined, { sensitivity: 'base' })`.
 * @param {unknown} a
 * @param {unknown} b
 * @returns {number}
 */
export function compareTextBase(a, b) {
  return baseCollator.compare(String(a), String(b));
}
