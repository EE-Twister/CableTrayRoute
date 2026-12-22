// @ts-check
// A generator's rating and subtransient reactance. The component library stores each under several names
// (rated_mva, kva and mva; xdpp_pu and xd_double_prime_pu), and older projects hold a mix in which only the
// field that was edited is right. The short-circuit study and the property dialog both read them here.

/** @type {ReadonlyArray<readonly [string, number]>} field name and its units per MVA */
export const GENERATOR_RATING_FIELDS = Object.freeze([['rated_mva', 1], ['rated_kva', 1000], ['kva', 1000], ['mva', 1]]);
export const SUBTRANSIENT_REACTANCE_FIELDS = Object.freeze(['xdpp_pu', 'xd_double_prime_pu', 'reactance_pu']);

// What componentLibrary.json gives a new generator. A field still at this value beside one that is not was
// left behind when the other was edited.
const LIBRARY_VALUES = Object.freeze({
  synchronous: { mva: 2.5, xdppPu: 0.2 },
  asynchronous: { mva: 1.875, xdppPu: 0.25 }
});

/** @param {number} a @param {number} b */
const same = (a, b) => Math.abs(a - b) <= 0.005 * Math.max(a, b);

/**
 * @param {Array<{ name: string, value: number }>} entries
 * @param {number | undefined} libraryValue
 * @param {(...values: number[]) => number} worst which of two edited values gives the larger fault current
 * @returns {{ value: number | null, conflict: string | null }}
 */
function pickEntered(entries, libraryValue, worst) {
  if (!entries.length) return { value: null, conflict: null };
  const edited = libraryValue === undefined ? entries : entries.filter(entry => !same(entry.value, libraryValue));
  const candidates = edited.length ? edited : entries;
  const value = worst(...candidates.map(entry => entry.value));
  const disagree = candidates.some(entry => !same(entry.value, value));
  return { value, conflict: disagree ? candidates.map(entry => `${entry.name} ${Number(entry.value.toPrecision(6))}`).join(', ') : null };
}

/**
 * @param {(name: string) => number | null} read a field as a number, null when blank
 * @param {string} [subtype] synchronous or asynchronous
 * @returns {{ mva: number | null, xdppPu: number | null, notes: string[] }} null where nothing was entered
 */
export function resolveGeneratorRating(read, subtype = '') {
  const library = /** @type {Record<string, { mva: number, xdppPu: number }>} */ (LIBRARY_VALUES)[String(subtype).trim().toLowerCase()];
  /** @param {string} name @param {number} perUnit */
  const entry = (name, perUnit) => ({ name, value: Number(read(name) ?? NaN) / perUnit });
  /** @param {{ value: number }} item */
  const positive = item => Number.isFinite(item.value) && item.value > 0;
  const rating = pickEntered(GENERATOR_RATING_FIELDS.map(([name, perMVA]) => entry(name, perMVA)).filter(positive), library?.mva, Math.max);
  const reactance = pickEntered(SUBTRANSIENT_REACTANCE_FIELDS.map(name => entry(name, 1)).filter(positive), library?.xdppPu, Math.min);
  const notes = [];
  if (rating.conflict) notes.push(`the generator ratings do not agree (${rating.conflict}, all in MVA); the largest was used.`);
  if (reactance.conflict) notes.push(`the generator subtransient reactances do not agree (${reactance.conflict}); the smallest was used.`);
  return { mva: rating.value, xdppPu: reactance.value, notes };
}

/** Three-phase fault MVA at the generator terminals. @param {{ mva: number | null, xdppPu: number | null }} rating */
export function generatorFaultMVA({ mva, xdppPu }) {
  return mva && xdppPu ? mva / xdppPu : null;
}
