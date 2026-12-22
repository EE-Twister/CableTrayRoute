// @ts-check
// Which Equipment, Panel or Load List row belongs to which One-Line symbol.
//
// A row the diagram made keeps the symbol's id in `ref`. A label is not an
// identity: two motors can both be called M-1, and matching on the label alone
// put both on one row, where the second overwrote the first.

/** @typedef {Record<string, any>} Row */

/** @param {unknown} value */
const token = value => String(value ?? '').trim().toLowerCase();

const LINK_KEYS = /** @type {const} */ (['equipment', 'panel', 'load']);

/**
 * The rows a person linked this symbol to by hand (or Auto-Build did). Several
 * symbols may be linked to one row on purpose.
 * @param {any} component
 * @returns {string[]}
 */
export function explicitScheduleLinks(component) {
  return [...new Set([
    ...LINK_KEYS.map(key => component?.scheduleLinks?.[key]),
    ...LINK_KEYS.map(key => component?.[`${key}Ref`])
  ].map(value => String(value ?? '').trim()).filter(Boolean))];
}

/**
 * @param {readonly Row[]} rows
 * @param {readonly string[]} fields
 */
function indexRows(rows, fields) {
  /** @type {Map<string, number[]>} */
  const byToken = new Map();
  rows.forEach((row, index) => {
    new Set(fields.map(field => token(row?.[field])).filter(Boolean)).forEach(value => {
      const found = byToken.get(value);
      if (found) found.push(index); else byToken.set(value, [index]);
    });
  });
  return byToken;
}

/**
 * Give each record read from the diagram its own row: the row it is linked to
 * by hand, the row made for that symbol, the row its stored entity names, and
 * only then a row with its label that no other symbol has.
 *
 * Records carry `ref` (the symbol's id), `id`, `tag`, `entityId` and
 * `scheduleLink` (see `explicitScheduleLinks`).
 *
 * @param {readonly Row[]} rows
 * @param {readonly Row[]} records
 * @param {{ identityFields?: readonly string[], linkField?: string }} [options]
 * @returns {number[]} for each record its row, or -1
 */
export function assignScheduleRows(rows, records, { identityFields = ['ref', 'id', 'tag'], linkField = 'entityId' } = {}) {
  const byIdentity = indexRows(rows, identityFields);
  const byRef = indexRows(rows, ['ref']);
  const result = records.map(() => -1);
  /** @type {Set<number>} */
  const taken = new Set();
  /** @type {(index: Map<string, number[]>, valuesOf: (record: Row) => unknown[], shared?: boolean) => void} */
  const pass = (index, valuesOf, shared = false) => records.forEach((record, position) => {
    if (result[position] >= 0) return;
    for (const value of valuesOf(record)) {
      const row = (index.get(token(value)) || []).find(candidate => shared || !taken.has(candidate));
      if (token(value) && row !== undefined) {
        result[position] = row;
        taken.add(row);
        return;
      }
    }
  });
  pass(byIdentity, record => (Array.isArray(record.scheduleLink) ? record.scheduleLink : []), true);
  pass(byRef, record => [record.ref]);
  pass(byIdentity, record => [linkField ? record[linkField] : '']);
  pass(byIdentity, record => [record.id, record.ref]);
  pass(byIdentity, record => identityFields.map(field => record[field]));
  return result;
}

/**
 * Labels that several symbols use for rows of their own.
 * @param {readonly Row[]} records
 * @param {readonly number[]} assigned from `assignScheduleRows`
 * @returns {{ tag: string, count: number, refs: string[] }[]}
 */
export function duplicateLabels(records, assigned) {
  /** @type {Map<string, { tag: string, rows: Set<unknown>, refs: string[] }>} */
  const labels = new Map();
  records.forEach((record, index) => {
    const key = token(record?.tag);
    if (!key) return;
    const entry = labels.get(key) || { tag: String(record.tag).trim(), rows: new Set(), refs: [] };
    if (record.ref && entry.refs.includes(String(record.ref))) return; // one symbol, listed twice
    entry.rows.add(assigned[index] >= 0 ? assigned[index] : record);
    entry.refs.push(String(record.ref ?? ''));
    labels.set(key, entry);
  });
  return [...labels.values()].filter(entry => entry.rows.size > 1).map(({ tag, rows, refs }) => ({ tag, count: rows.size, refs }));
}

/**
 * For reading the diagram back: which entity ids a symbol may take. A row made
 * for one symbol (`ref`) is not another symbol's, whatever their labels.
 *
 * @param {readonly any[]} components every symbol on every sheet
 * @param {readonly Row[]} rows normalized equipment, panel and load rows
 */
export function createEntityOwnership(components, rows) {
  /** @type {Map<string, any>} */
  const byId = new Map();
  components.forEach(component => { if (component?.id) byId.set(token(component.id), component); });
  /** @type {Map<string, Set<string>>} entity id -> the symbols its rows were made for */
  const owners = new Map();
  /** @type {Map<string, string>} symbol id -> entity id */
  const own = new Map();
  /** @type {Map<string, string[]>} label -> entity ids */
  const byTag = new Map();
  rows.forEach(row => {
    if (!row?.id) return;
    if (token(row.tag)) byTag.set(token(row.tag), [...(byTag.get(token(row.tag)) || []), row.id]);
    const symbol = byId.get(token(row.ref));
    if (!symbol) return;
    // `ref` can also be a reference someone typed that happens to equal a symbol's id.
    const sameThing = token(symbol.entityId) === token(row.id)
      || [symbol.tag, symbol.props?.tag, symbol.label, symbol.ref].some(value => token(value) && token(value) === token(row.tag));
    if (!sameThing) return;
    owners.set(row.id, (owners.get(row.id) || new Set()).add(token(symbol.id)));
    if (!own.has(token(symbol.id))) own.set(token(symbol.id), row.id);
  });
  /** @param {any} component @param {string} entityId */
  const mayTake = (component, entityId) => {
    const holders = owners.get(entityId);
    return !holders || holders.has(token(component.id));
  };
  return {
    /**
     * @param {any} component
     * @param {string} entityId what its links or its label resolved to
     * @returns {string}
     */
    entityFor(component, entityId) {
      if (!entityId || explicitScheduleLinks(component).length || mayTake(component, entityId)) return entityId;
      return own.get(token(component.id))
        || (byTag.get(token(component.tag)) || []).find(candidate => mayTake(component, candidate))
        || '';
    }
  };
}
