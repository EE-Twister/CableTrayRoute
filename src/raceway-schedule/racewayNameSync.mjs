/**
 * Keeps the cables pointing at their raceways while ids are edited on the
 * Raceway Schedule. An id is carried once its cell is left, not per keystroke.
 */
import { createRacewayNameTracker, racewayLabel } from '../../analysis/racewayReferences.mjs';

const text = value => String(value ?? '').trim();
const same = (left, right) => text(left).toLowerCase() === text(right).toLowerCase();

/**
 * @param {{
 *   trayTable: object, conduitTable: object,
 *   getDuctbanks: () => object[], saveDuctbanks: () => void,
 *   renameInCables: (renames: object[], previousNames: object[]) => number,
 *   onRenamed: (change: { renames: object[], cables: number }) => void
 * }} deps
 */
export function createRacewayNameSync({ trayTable, conduitTable, getDuctbanks, saveDuctbanks, renameInCables, onRenamed }) {
  function currentRows() {
    const tableRows = (table, kind, field) => Array.from(table.tbody.rows).map(tr => ({
      key: `${kind}:${tr.dataset.rowId}`,
      name: { kind, id: text(table.getRowData(tr)[field]) }
    }));
    // A ductbank and its conduits are edited in place, so the record is the key.
    const ductbanks = getDuctbanks().flatMap(bank => [
      { key: bank, name: { kind: 'ductbank', id: text(bank.tag) } },
      ...(bank.conduits || []).map(conduit => ({ key: conduit, name: { kind: 'conduit', id: text(conduit.conduit_id), parent: text(bank.tag) } }))
    ]);
    return [...tableRows(trayTable, 'tray', 'tray_id'), ...tableRows(conduitTable, 'conduit', 'conduit_id'), ...ductbanks];
  }

  let tracker = createRacewayNameTracker(currentRows());

  // Records can repeat the old id in a second field, which other pages read first.
  function renameSecondIds(renames, rows) {
    let ductbanksChanged = false;
    renames.forEach(({ from, to }) => {
      const { key } = rows.find(row => row.name.kind === to.kind && same(row.name.id, to.id) && same(row.name.parent, to.parent)) || {};
      if (typeof key === 'string') {
        const tr = Array.from(conduitTable.tbody.rows).find(row => `conduit:${row.dataset.rowId}` === key);
        if (tr && same(conduitTable.getRowData(tr).tray_id, from.id)) conduitTable.updateRowRecord(tr, { tray_id: to.id });
        return;
      }
      const [field, before, after] = to.kind === 'ductbank' ? ['ductbank_id', from.id, to.id] : ['tray_id', racewayLabel(from), racewayLabel(to)];
      if (!key || !text(key[field]) || !same(key[field], before)) return;
      key[field] = after;
      ductbanksChanged = true;
    });
    if (ductbanksChanged) saveDuctbanks();
  }

  return {
    /** The tables were filled again: start from the names they show now. */
    reset() { tracker = createRacewayNameTracker(currentRows()); },

    /** Call before an id is edited, so a row added since is known by its id. */
    observe() { tracker.observe(currentRows()); },

    /** Call when an id has been entered. @returns {number} cables changed */
    settle() {
      const rows = currentRows();
      const previousNames = tracker.names;
      const renames = tracker.settle(rows);
      if (!renames.length) return 0;
      renameSecondIds(renames, rows);
      const cables = renameInCables(renames, previousNames);
      onRenamed({ renames, cables });
      return cables;
    },

    /** The names of table rows, for the deletion review. */
    namesOf(kind, records) {
      const field = kind === 'tray' ? 'tray_id' : 'conduit_id';
      return records.map(record => ({ kind, id: text(record[field]) })).filter(name => name.id);
    }
  };
}
