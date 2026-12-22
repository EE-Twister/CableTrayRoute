// @ts-check
// One undo step of the Cable Schedule. A step holds only the rows and fields it
// changed, not a copy of the whole schedule, so undoing it leaves alone the
// cables another tab, another user or the One-Line added or changed since.

/** @typedef {Record<string, any>} Row */
/** @typedef {{ id: string, before: Row | null, after: Row | null, fields: string[], beforeIds: string[], afterIds: string[] }} RowChange */

const same = (/** @type {any} */ a, /** @type {any} */ b) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** @param {Row[]} rows @returns {Map<string, { row: Row, index: number }>} */
function rowsById(rows) {
  const byId = new Map();
  rows.forEach((row, index) => {
    if (row?.id && !byId.has(row.id)) byId.set(row.id, { row, index });
  });
  return byId;
}

/** Ids above a row, nearest first, so a row put back finds its old place. */
const idsAbove = (/** @type {Row[]} */ rows, /** @type {number} */ index) => rows.slice(Math.max(0, index - 20), index).reverse().map(row => row?.id).filter(Boolean);

/**
 * @param {Row[]} rows the cables now stored
 * @param {RowChange[]} changes
 * @param {'before' | 'after'} target the side of the step to go to
 * @returns {Row[]}
 */
function applyChanges(rows, changes, target) {
  const from = target === 'before' ? 'after' : 'before';
  const next = [...rows];
  const wanted = new Map(changes.map(change => [change.id, change]));
  const kept = next.flatMap(row => {
    const change = wanted.get(row?.id);
    if (!change) return [row];
    const goal = change[target];
    const known = change[from];
    if (!goal) return [];
    if (!known) return [row];
    const restored = { ...row };
    change.fields.forEach(field => {
      // Changed again elsewhere since this step: that value is not ours to undo.
      if (!same(row[field], known[field])) return;
      if (field in goal) restored[field] = goal[field];
      else delete restored[field];
    });
    return [restored];
  });
  const present = new Set(kept.map(row => row?.id));
  changes.forEach(change => {
    const goal = change[target];
    if (!goal || change[from] || present.has(change.id)) return;
    const above = target === 'before' ? change.beforeIds : change.afterIds;
    const neighbour = above.find(id => present.has(id));
    const index = neighbour ? kept.findIndex(row => row?.id === neighbour) + 1 : above.length ? kept.length : 0;
    kept.splice(index, 0, { ...goal });
    present.add(change.id);
  });
  return kept;
}

/**
 * Compare the stored cables before and after a commit.
 *
 * @param {Row[]} beforeRows
 * @param {Row[]} afterRows
 * @returns {{ undo: (rows: Row[]) => Row[], redo: (rows: Row[]) => Row[] } | null} null when no row changed
 */
export function createScheduleUndoStep(beforeRows, afterRows) {
  const before = rowsById(beforeRows);
  const after = rowsById(afterRows);
  /** @type {RowChange[]} */
  const changes = [];
  new Set([...before.keys(), ...after.keys()]).forEach(id => {
    const was = before.get(id);
    const is = after.get(id);
    const fields = was && is
      ? [...new Set([...Object.keys(was.row), ...Object.keys(is.row)])].filter(field => !same(was.row[field], is.row[field]))
      : [];
    if (was && is && !fields.length) return;
    changes.push({
      id,
      before: was?.row || null,
      after: is?.row || null,
      fields,
      beforeIds: was && !is ? idsAbove(beforeRows, was.index) : [],
      afterIds: is && !was ? idsAbove(afterRows, is.index) : []
    });
  });
  if (!changes.length) return null;
  return {
    undo: rows => applyChanges(rows, changes, 'before'),
    redo: rows => applyChanges(rows, changes, 'after')
  };
}

/**
 * Stores what the Cable Schedule table shows and keeps its undo steps. `rows`
 * are the cables as stored after the last commit, restore or outside change.
 *
 * @param {{
 *   table: { getData: () => Row[], setData: (rows: Row[]) => void, rowRecords: Map<string, Row> },
 *   read: () => Row[],
 *   write: (rows: Row[]) => void,
 *   merge: (visible: Row[], stored: Row[]) => Row[]
 * }} deps
 */
export function createScheduleHistory({ table, read, write, merge }) {
  let rows = read();
  // The stored cables at the last undo step. A later save from this page, such
  // as the one that ends a delete, belongs to the step still to be recorded.
  let base = rows;
  let writing = false;

  const store = (/** @type {Row[]} */ next) => {
    writing = true;
    try {
      write(next);
    } finally {
      writing = false;
    }
    return read();
  };

  const restore = (/** @type {(rows: Row[]) => Row[]} */ change) => {
    rows = store(change(read()));
    base = rows;
    table.setData(rows);
    return rows;
  };

  return {
    get rows() { return rows; },
    /** True while this page writes, so its change event is not taken as someone else's. */
    get writing() { return writing; },

    /**
     * Store the table. Returns the undo step, or null when nothing changed.
     */
    commit() {
      const merged = merge(table.getData(), rows);
      const stored = store(merged);
      const byId = new Map(stored.map(row => [row.id, row]));
      // The table keeps fields with no column of its own. Refresh them, so a
      // link this save changed is not written back by the next one.
      rows = merged.map(row => {
        const record = byId.get(row.id);
        if (!record) return row;
        if (table.rowRecords.has(row.id)) table.rowRecords.set(row.id, { ...record });
        return record;
      });
      const step = createScheduleUndoStep(base, stored);
      base = stored;
      return step && { undo: () => restore(step.undo), redo: () => restore(step.redo) };
    },

    /**
     * The stored cables were replaced and the table shows them. `outside` is
     * false for a save by this page's own table.
     *
     * @param {Row[]} next
     * @param {{ outside: boolean }} options
     */
    replaced(next, { outside }) {
      rows = next;
      if (outside) base = read();
    }
  };
}
