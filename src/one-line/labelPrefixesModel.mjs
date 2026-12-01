// @ts-check
// The One-Line Label Prefixes dialog's rules: which subtypes it lists and how
// the edited prefixes are read back. labelPrefixesView.mjs renders it;
// oneline.js owns the stored prefixes and the default prefix for a subtype.

/**
 * Every subtype that has component metadata or a saved prefix, sorted
 * case-insensitively.
 *
 * @param {Iterable<string>} metaSubtypes
 * @param {Iterable<string>} prefixSubtypes
 * @returns {string[]}
 */
export function listPrefixSubtypes(metaSubtypes, prefixSubtypes) {
  const all = new Set([...metaSubtypes, ...prefixSubtypes]);
  return [...all]
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
}

/**
 * The prefixes to save from the dialog's [subtype, value] pairs. A blank
 * value is dropped so that subtype falls back to its default prefix.
 *
 * @param {Iterable<[string | undefined, string | null | undefined]>} entries
 * @returns {Record<string, string>}
 */
export function readPrefixEntries(entries) {
  /** @type {Record<string, string>} */
  const updated = {};
  for (const [subtype, value] of entries) {
    if (!subtype) continue;
    if (value !== null && value !== undefined && value !== '') updated[subtype] = value;
  }
  return updated;
}
