/**
 * The conduits of a project, each one once.
 *
 * A ductbank holds its own conduits, and the project's conduit list holds the others. Earlier versions put a
 * ductbank's conduits in the list as well, so a stored project can hold two copies of one conduit. A list row is
 * a copy when a ductbank has a conduit with the same ID and the row names that ductbank, or names none and agrees
 * with it on type, trade size and both ends. Any other row with a repeated ID is a real duplicate and stays.
 */
import { conduitRecordId } from './ductbankConduitAssignment.mjs';

const text = value => String(value ?? '').trim();
const key = value => text(value).toLowerCase();
const rows = value => (Array.isArray(value) ? value.filter(row => row && typeof row === 'object') : []);
const PARENT_FIELDS = ['ductbankTag', 'ductbank_tag', 'ductbank_id', 'ductbankId', 'ductbank', 'parent_id'];

const PLACE_FIELDS = ['type', 'trade_size', 'start_x', 'start_y', 'start_z', 'end_x', 'end_y', 'end_z'];

const ductbankNames = ductbank => ['tag', 'ductbank_id', 'ductbankId', 'id'].map(field => key(ductbank[field])).filter(Boolean);

/** The ductbank conduit that each list row repeats, by `parent:id`. */
function heldConduits(ductbanks) {
  const held = new Map();
  rows(ductbanks).forEach(ductbank => rows(ductbank.conduits).forEach(conduit => {
    const id = key(conduitRecordId(conduit));
    if (id) ductbankNames(ductbank).forEach(name => held.set(`${name}:${id}`, conduit));
  }));
  return held;
}

/** The same type and size between the same two points. A blank on either side proves nothing. */
function inTheSamePlace(first, second) {
  return PLACE_FIELDS.every(field => {
    const [a, b] = [key(first[field]), key(second[field])];
    return a !== '' && b !== '' && (a === b || Number(a) === Number(b));
  });
}

function originalOf(conduit, held) {
  const id = key(conduitRecordId(conduit));
  if (PARENT_FIELDS.some(field => key(conduit[field]))) {
    return PARENT_FIELDS.map(field => held.get(`${key(conduit[field])}:${id}`)).find(Boolean) || null;
  }
  const namesakes = new Set([...held].filter(([name]) => id && name.endsWith(`:${id}`)).map(([, original]) => original));
  return [...namesakes].find(original => key(conduitRecordId(original)) === id && inTheSamePlace(conduit, original)) || null;
}

/**
 * The ductbank and the conduit in it that a row of the conduit list repeats, or null when the row stands alone.
 * @param {object} conduit
 * @param {object[]} ductbanks
 * @returns {{ ductbank: any, conduit: any } | null}
 */
export function repeatedDuctbankConduit(conduit, ductbanks = []) {
  const original = originalOf(conduit, heldConduits(ductbanks));
  const ductbank = original && rows(ductbanks).find(bank => rows(bank.conduits).includes(original));
  return ductbank ? { ductbank, conduit: original } : null;
}

/**
 * The rows of the conduit list that no ductbank holds already.
 * @param {object[]} conduits
 * @param {object[]} ductbanks
 * @returns {object[]}
 */
export function conduitsOutsideDuctbanks(conduits = [], ductbanks = []) {
  const held = heldConduits(ductbanks);
  return rows(conduits).filter(conduit => !originalOf(conduit, held));
}

/**
 * Every conduit once: the ductbanks' own, then the rest of the list. Where a conduit is stored twice the
 * ductbank's values count, and the list fills only what the ductbank leaves blank.
 * @param {{ conduits?: object[], ductbanks?: object[] }} [project]
 * @returns {object[]}
 */
export function listEveryConduit({ conduits = [], ductbanks = [] } = {}) {
  const held = heldConduits(ductbanks);
  const copies = new Map();
  const others = rows(conduits).filter(conduit => {
    const original = originalOf(conduit, held);
    if (original) copies.set(original, { ...conduit, ...copies.get(original) });
    return !original;
  });
  const inDuctbanks = rows(ductbanks).flatMap(ductbank => rows(ductbank.conduits).map(conduit => {
    const entered = Object.fromEntries(Object.entries(conduit).filter(([, value]) => text(value) !== ''));
    return { ...conduit, ...copies.get(conduit), ...entered, ductbankTag: text(ductbank.tag || ductbank.ductbank_id || ductbank.id) || conduit.ductbankTag };
  }));
  return [...inDuctbanks, ...others];
}

/** What cables and routes call a conduit: short names such as "C1", and full ones such as "DB-1-C1". All in lower case. */
function namesOf(conduit, ductbank) {
  const short = ['conduit_id', 'conduitId', 'id', 'tag', 'tray_id'].map(field => key(conduit[field])).filter(Boolean);
  const id = key(conduitRecordId(conduit));
  const parents = [...(ductbank ? ductbankNames(ductbank) : []), ...PARENT_FIELDS.map(field => key(conduit[field]))].filter(Boolean);
  return { short, full: id ? [...new Set(parents.map(parent => `${parent}-${id}`))] : [] };
}

/**
 * Where a cable lies among the conduits and ductbanks, from the raceways it names.
 *
 * Conduits are numbered per ductbank, so "C1" alone can fit several. Then `conduit` is null and `inConduit` still true:
 * the cable lies in a conduit, and nobody can tell which.
 * @param {string[]} racewayIds
 * @param {{ conduits?: object[], ductbanks?: object[] }} project
 * @returns {{ conduit: any, ductbank: any, inConduit: boolean, ductbankPlace: string[] }} `ductbankPlace` is every name
 *   that puts another cable in the same ductbank
 */
export function locateConduit(racewayIds, { conduits = [], ductbanks = [] } = {}) {
  const wanted = new Set(racewayIds.map(key).filter(Boolean));
  const isWanted = names => names.some(name => wanted.has(name));
  const entries = [
    ...rows(ductbanks).flatMap(ductbank => rows(ductbank.conduits).map(conduit => ({ conduit, ductbank, ...namesOf(conduit, ductbank) }))),
    ...conduitsOutsideDuctbanks(conduits, ductbanks).map(conduit => ({ conduit, ductbank: null, ...namesOf(conduit, null) })),
  ];
  const short = entries.filter(entry => isWanted(entry.short));
  const only = list => (list.length === 1 ? list[0] : null);
  const beside = short.filter(entry => entry.ductbank && isWanted(ductbankNames(entry.ductbank)));
  const found = entries.find(entry => isWanted(entry.full)) || only(short) || only(beside) || only(short.filter(entry => entry.ductbank));
  const ductbank = found?.ductbank || rows(ductbanks).find(bank => isWanted(ductbankNames(bank))) || null;
  const times = new Map();
  entries.filter(entry => entry.ductbank).forEach(entry => new Set(entry.short).forEach(name => times.set(name, (times.get(name) || 0) + 1)));
  const own = entries.filter(entry => ductbank && entry.ductbank === ductbank);
  return {
    conduit: found?.conduit || null,
    ductbank,
    inConduit: Boolean(found || short.length || ductbank),
    ductbankPlace: ductbank ? [...new Set([...ductbankNames(ductbank), ...own.flatMap(entry => [...entry.full, ...entry.short.filter(name => times.get(name) === 1)])])] : [],
  };
}

/** Every name a route or a cable can use for a conduit of the project, short or full, in lower case.
 * @param {{ conduits?: object[], ductbanks?: object[] }} [project]
 * @returns {Set<string>} */
export function everyConduitName({ conduits = [], ductbanks = [] } = {}) {
  const names = [
    ...rows(ductbanks).flatMap(ductbank => rows(ductbank.conduits).map(conduit => namesOf(conduit, ductbank))),
    ...rows(conduits).map(conduit => namesOf(conduit, null)),
  ];
  return new Set(names.flatMap(({ short, full }) => [...short, ...full]));
}
