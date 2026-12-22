// @ts-check
/**
 * What a cable's raceway assignment, manual path and saved route call a
 * raceway, and how those follow when the raceway is renamed or are listed
 * before it is deleted.
 *
 * A conduit inside a ductbank is numbered per ductbank, so C1 can exist in
 * several of them. Cables name it "DB-1-C1", or "C1" where only one has it.
 */

/** @typedef {Record<string, any>} Row */
/** @typedef {{ kind: 'tray' | 'conduit' | 'ductbank', id: string, parent?: string }} RacewayName */
/** @typedef {{ key: unknown, name: RacewayName }} NamedRow */
/** @typedef {{ from: RacewayName, to: RacewayName }} RacewayRename */

/** @param {unknown} value */
const text = value => String(value ?? '').trim();
/** @param {unknown} value */
const token = value => text(value).toLowerCase();

const LIST_FIELDS = ['raceway_ids', 'racewayIds'];
const ID_FIELDS = ['raceway_id', 'racewayId', 'raceway', 'tray_id', 'trayId', 'conduit_id', 'conduitId', 'conduit', 'ductbank_id', 'ductbankId', 'route_preference'];
const PARENT_FIELDS = ['ductbankTag', 'ductbank_tag', 'ductbank_id', 'ductbankId'];
const COORDINATES = /^[-\d.\s,;]+$/;

/** @param {RacewayName} name */
const fullName = ({ id, parent }) => (parent ? `${parent}-${text(id)}` : text(id));

/** @param {RacewayName} left @param {RacewayName} right */
const sameName = (left, right) => token(left.id) === token(right.id) && token(left.parent) === token(right.parent);

/**
 * @param {Iterable<string>} values
 * @returns {Map<string, number>}
 */
function count(values) {
  const counts = new Map();
  for (const value of values) if (value) counts.set(value, (counts.get(value) || 0) + 1);
  return counts;
}

/** A ductbank and a raceway in it can share a name. @param {RacewayName} name */
const identity = name => `${name.kind === 'ductbank' ? 'ductbank' : 'raceway'}:${token(fullName(name))}`;

/** How many raceways each name in a cable can mean. @param {RacewayName[]} names */
const countUses = names => count(names.flatMap(name => [...new Set([token(fullName(name)), token(name.id)])]));

/**
 * Follow the raceway ids the user edits. Cables keep the last settled name of
 * a raceway: a blank or repeated id is left waiting until it is unique, so the
 * cables of two raceways are never merged on the way from T-1 to T-12.
 *
 * @param {NamedRow[]} rows raceways now on the schedule; `key` identifies a row across renames
 */
export function createRacewayNameTracker(rows) {
  /** @type {Map<unknown, RacewayName>} */
  let settled = new Map(rows.map(row => [row.key, row.name]));
  return {
    /** Names the cables still use, also for the ids waiting to be settled. */
    get names() { return [...settled.values()]; },

    /** Take in raceways added since, before one of them is renamed. @param {NamedRow[]} current */
    observe(current) {
      current.forEach(({ key, name }) => { if (!settled.has(key)) settled.set(key, name); });
    },

    /**
     * @param {NamedRow[]} current
     * @returns {RacewayRename[]} the renames cables have to follow
     */
    settle(current) {
      const shown = count(current.map(row => identity(row.name)));
      const usedBefore = count(current.flatMap(row => settled.get(row.key) || []).map(identity));
      const repeated = (/** @type {RacewayName} */ name) => (shown.get(identity(name)) || 0) > 1;
      const next = new Map();
      /** @type {RacewayRename[]} */
      const renames = [];
      current.forEach(({ key, name }) => {
        const before = settled.get(key);
        if (!before || sameName(before, name)) {
          next.set(key, name);
          return;
        }
        const parentRepeated = Boolean(name.parent) && repeated({ kind: 'ductbank', id: String(name.parent) });
        if (!text(name.id) || repeated(name) || parentRepeated) {
          next.set(key, before);
          return;
        }
        next.set(key, name);
        // Two raceways had this id: which one a cable meant is not known.
        const shared = (usedBefore.get(identity(before)) || 0) > 1;
        if (text(before.id) && !shared) renames.push({ from: before, to: name });
      });
      settled = next;
      return renames;
    }
  };
}

/**
 * @param {RacewayRename[]} renames
 * @param {RacewayName[]} previousNames every raceway's name before the renames
 */
function renameLookup(renames, previousNames) {
  const uses = countUses(previousNames);
  /** @type {Map<string, string>} */
  const byName = new Map();
  renames.forEach(({ from, to }) => {
    byName.set(token(fullName(from)), fullName(to));
    // "C1" alone follows only where one raceway goes by it.
    if (from.parent && uses.get(token(from.id)) === 1) byName.set(token(from.id), text(to.id));
  });
  return {
    /** @param {unknown} value */
    of: value => byName.get(token(value)),
    /** @param {unknown} value */
    knows: value => uses.has(token(value)),
    /** @param {unknown} parent @param {unknown} id */
    conduit: (parent, id) => renames.find(({ from }) => from.kind === 'conduit' && token(from.parent) === token(parent) && token(from.id) === token(id))?.to,
    /** @param {unknown} parent */
    ductbank: parent => renames.find(({ from }) => from.kind === 'ductbank' && token(from.id) === token(parent))?.to
  };
}

/** @typedef {ReturnType<typeof renameLookup>} Lookup */

/**
 * Trays of a manual path as the router reads it: "T1 > T2", or "T1 T2".
 * @param {string} path
 * @param {(value: unknown) => boolean} known
 * @returns {string[]} empty for a path of waypoints
 */
function manualPathIds(path, known) {
  const byArrow = path.split('>').map(text).filter(Boolean);
  const bySpace = path.split(/[>\s]+/).filter(Boolean);
  if (byArrow.length && byArrow.every(known)) return byArrow;
  if (bySpace.length && bySpace.every(known)) return bySpace;
  if (!path.includes('>') && COORDINATES.test(path) && /[,;]/.test(path)) return [];
  return path.includes('>') ? byArrow : bySpace;
}

/** @param {string} path @param {Lookup} lookup */
function renameManualPath(path, lookup) {
  const ids = manualPathIds(path, lookup.knows);
  if (!ids.some(id => lookup.of(id))) return path;
  const next = ids.map(id => lookup.of(id) ?? id);
  return next.join(path.includes('>') || next.some(id => /\s/.test(id)) ? ' > ' : ' ');
}

/** @param {any} value an id, or a list as an array or separated text @param {Lookup} lookup @returns {any} */
function renameAssignment(value, lookup) {
  if (Array.isArray(value)) return value.map(item => renameAssignment(item, lookup));
  if (typeof value !== 'string' && typeof value !== 'number') return value;
  const whole = lookup.of(value);
  if (whole !== undefined) return whole;
  if (typeof value === 'number' || (COORDINATES.test(value) && /;/.test(value))) return value;
  return value.split(/([,;|>])/).map(part => {
    const renamed = lookup.of(part);
    return renamed === undefined ? part : part.replace(text(part), () => renamed);
  }).join('');
}

/** @param {Row} segment @param {Lookup} lookup @returns {Row} */
function renameSegment(segment, lookup) {
  if (!segment || typeof segment !== 'object' || segment.type === 'field') return segment;
  const parentField = PARENT_FIELDS.find(field => text(segment[field]));
  const parent = parentField ? segment[parentField] : '';
  const next = { ...segment };
  const conduit = segment.conduit_id !== undefined && lookup.conduit(parent, segment.conduit_id);
  if (conduit) next.conduit_id = text(conduit.id);
  ['tray_id', 'trayId', 'raceway_id', 'racewayId', 'conduitId'].forEach(field => {
    const renamed = lookup.of(segment[field]);
    if (renamed !== undefined) next[field] = renamed;
  });
  PARENT_FIELDS.forEach(field => {
    const ductbank = text(segment[field]) && lookup.ductbank(segment[field]);
    if (ductbank) next[field] = text(ductbank.id);
  });
  return next;
}

/**
 * Carry renames into the cables. Every name is matched once against the names
 * before the change, so two raceways can exchange ids.
 *
 * @param {Row[]} cables
 * @param {RacewayRename[]} renames
 * @param {RacewayName[]} previousNames
 * @returns {{ cables: Row[], changed: number }} `changed` counts the cables
 */
export function renameCableRaceways(cables, renames, previousNames) {
  const rows = Array.isArray(cables) ? cables : [];
  if (!renames.length) return { cables: rows, changed: 0 };
  const lookup = renameLookup(renames, previousNames);
  let changed = 0;
  const next = rows.map(cable => {
    if (!cable || typeof cable !== 'object') return cable;
    /** @type {Row} */
    const renamed = { ...cable };
    [...LIST_FIELDS, ...ID_FIELDS].forEach(field => {
      if (cable[field] !== undefined && cable[field] !== null) renamed[field] = renameAssignment(cable[field], lookup);
    });
    ['manual_path', 'manualPath'].forEach(field => {
      if (typeof cable[field] === 'string') renamed[field] = renameManualPath(cable[field], lookup);
    });
    ['route_segments', 'routeSegments'].forEach(field => {
      if (Array.isArray(cable[field])) renamed[field] = cable[field].map((/** @type {Row} */ segment) => renameSegment(segment, lookup));
    });
    if (JSON.stringify(renamed) === JSON.stringify(cable)) return cable;
    changed += 1;
    return renamed;
  });
  return { cables: next, changed };
}

/**
 * Where a cable uses one of the raceways: its assignment, manual path or saved route.
 * @param {Row} cable
 * @param {RacewayName[]} names the raceways asked about
 * @param {RacewayName[]} allNames every raceway on the schedule
 * @returns {Array<{ name: RacewayName, field: 'raceway_ids' | 'manual_path' | 'route_segments' }>}
 */
export function cableRacewayUses(cable, names, allNames) {
  const uses = countUses(allNames);
  const known = (/** @type {unknown} */ value) => uses.has(token(value));
  const assigned = [...LIST_FIELDS, ...ID_FIELDS].flatMap(field => {
    const value = cable?.[field];
    if (value === undefined || value === null || typeof value === 'object' && !Array.isArray(value)) return [];
    return (Array.isArray(value) ? value : [value, ...String(value).split(/[,;|>]/)]).map(token);
  }).filter(Boolean);
  const path = manualPathIds(text(cable?.manual_path ?? cable?.manualPath), known).map(token);
  const segments = [cable?.route_segments, cable?.routeSegments].flatMap(list => (Array.isArray(list) ? list : []))
    .filter(segment => segment && segment.type !== 'field');
  /** @type {ReturnType<typeof cableRacewayUses>} */
  const found = [];
  names.forEach(name => {
    const aliases = [token(fullName(name)), ...(name.parent && uses.get(token(name.id)) === 1 ? [token(name.id)] : [])];
    const onRoute = segments.some(segment => {
      const parent = PARENT_FIELDS.map(field => segment[field]).find(text) || '';
      if (name.kind === 'ductbank') return token(parent) === token(name.id);
      if (name.kind === 'conduit' && text(segment.conduit_id)) return token(parent) === token(name.parent) && token(segment.conduit_id) === token(name.id);
      return aliases.includes(token(segment.tray_id ?? segment.raceway_id));
    });
    if (assigned.some(value => aliases.includes(value))) found.push({ name, field: 'raceway_ids' });
    else if (path.some(value => aliases.includes(value))) found.push({ name, field: 'manual_path' });
    else if (onRoute) found.push({ name, field: 'route_segments' });
  });
  return found;
}

/**
 * The names of the project's raceways, each once.
 * @param {{ trays?: Row[], conduits?: Row[], ductbanks?: Row[] }} schedules
 * @returns {RacewayName[]}
 */
export function listRacewayNames({ trays = [], conduits = [], ductbanks = [] } = {}) {
  /** @type {Map<string, RacewayName>} */
  const names = new Map();
  /** @param {RacewayName} name */
  const add = name => {
    const key = `${name.kind}:${token(name.parent)}:${token(name.id)}`;
    if (text(name.id) && !names.has(key)) names.set(key, name);
  };
  const conduitName = (/** @type {Row} */ row, parent = '') => add({ kind: 'conduit', id: text(row?.conduit_id || row?.id || row?.tag), parent: text(parent || row?.ductbankTag || row?.ductbank_id) });
  trays.forEach(tray => add({ kind: 'tray', id: text(tray?.tray_id || tray?.id || tray?.tag) }));
  ductbanks.forEach(bank => {
    const tag = text(bank?.tag || bank?.ductbank_id || bank?.id);
    add({ kind: 'ductbank', id: tag });
    (Array.isArray(bank?.conduits) ? bank.conduits : []).forEach((/** @type {Row} */ conduit) => conduitName(conduit, tag));
  });
  conduits.forEach(conduit => conduitName(conduit));
  return [...names.values()];
}

/** @param {RacewayName} name */
export const racewayLabel = name => (name.kind === 'ductbank' ? `ductbank ${text(name.id)}` : fullName(name));
