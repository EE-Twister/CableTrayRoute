// @ts-check
/**
 * When two raceways have the same ID. C1 of DB-1 and C1 of DB-2 are two conduits, which the app names DB-1-C1 and
 * DB-2-C1, so they don't clash. Any other two raceways with one ID do, letter case aside: a cable that names the ID
 * could mean either.
 */
const text = value => String(value ?? '').trim();
const key = value => text(value).toLowerCase();

/** The ductbank that a conduit's row says it is in. @param {any} row @returns {string} */
export function namedDuctbank(row = {}) {
  return text([row.ductbankTag, row.ductbank_tag, row.ductbank, row.ductbank_id, row.ductbankId].find(value => text(value)));
}

/**
 * @template {{ id?: any, ductbank?: any }} T
 * @param {T[]} raceways ductbank: the name of the ductbank that holds the conduit, blank for any other raceway
 * @returns {Set<T>} the raceways whose ID another one has too
 */
export function racewaysWithRepeatedId(raceways) {
  /** @type {Map<string, T[]>} */
  const byId = new Map();
  raceways.forEach(raceway => {
    const id = key(raceway.id);
    if (id) byId.set(id, [...(byId.get(id) || []), raceway]);
  });
  const repeated = new Set();
  byId.forEach(namesakes => {
    if (namesakes.length < 2) return;
    const banks = namesakes.map(raceway => key(raceway.ductbank));
    const outside = banks.includes('');
    const counts = new Map();
    banks.forEach(bank => counts.set(bank, (counts.get(bank) || 0) + 1));
    namesakes.forEach((raceway, index) => {
      if (outside || counts.get(banks[index]) > 1) repeated.add(raceway);
    });
  });
  return repeated;
}

/**
 * Whether one of the cables names this raceway, by its ID or by the full name of a ductbank's conduit.
 * @param {Set<string>} assignedIds @param {any} id @param {any} [ductbank]
 */
export function isRacewayAssigned(assignedIds, id, ductbank = '') {
  const own = text(id);
  return Boolean(own) && (assignedIds.has(own) || Boolean(text(ductbank)) && assignedIds.has(`${text(ductbank)}-${own}`));
}
