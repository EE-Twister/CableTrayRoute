// Writes One-Line edits to the project schedules: only what changed on the
// diagram since it last agreed with them, so a cable resized in the Cable
// Schedule is not put back by moving a symbol.

import { captureScheduleBaseline, synchronizeCanonicalSchedules } from '../../analysis/scheduleReconcile.mjs';
import { assignScheduleRows, duplicateLabels } from '../../analysis/scheduleRowOwners.mjs';
import { createOrphanRowTracker, settleOrphanRows } from './orphanScheduleRows.mjs';
import { createCableRowFinder, drawnCableKey, drawnCableTag } from '../../analysis/drawnCableSchedule.mjs';

/** What each collection calls one of its records. */
const SYMBOL_COLLECTIONS = Object.freeze({ equipment: 'piece of equipment', panels: 'panel', loads: 'load' });

/** Every cable symbol and every wire with a tagged cable: the object holding the link, its key and its tag. */
function drawnCables(sheets) {
  return (sheets || []).flatMap(sheet => (sheet?.components || []).flatMap(component => [
    ...(component?.type === 'cable' ? [{ holder: component, key: drawnCableKey(component), tag: drawnCableTag(component) }] : []),
    ...(Array.isArray(component?.connections) ? component.connections : [])
      .filter(wire => wire?.cable?.tag)
      .map(wire => ({ holder: wire, key: drawnCableKey(component, wire), tag: String(wire.cable.tag).trim() }))
  ]));
}

/**
 * @param {object} deps
 * @param {() => object[]} deps.getSheets the editor's live sheets
 * @param {() => object} deps.buildFromDiagram schedule rows implied by the diagram
 * @param {() => object} deps.readSchedules equipment, panels, loads and cables as stored
 * @param {(collections: object) => void} deps.writeSchedules
 * @param {() => string} deps.getScenario
 */
export function createScheduleSync({ getSheets, buildFromDiagram, readSchedules, writeSchedules, getScenario }) {
  let baseline = null;
  let scenario = null;
  let duplicates = [];
  const orphans = createOrphanRowTracker();

  // The link lets a drawn cable follow a new tag given in the Cable Schedule.
  const linkCables = cables => {
    const findRow = createCableRowFinder(cables);
    drawnCables(getSheets()).forEach(({ holder, tag }) => {
      const row = findRow(holder, tag);
      if (!row?.id || holder.circuitId === row.id) return;
      holder.circuitId = row.id;
      delete holder.orphanedCircuitId;
    });
  };

  const accept = (incoming, schedules, options) => {
    orphans.update(incoming, schedules, options);
    baseline = captureScheduleBaseline(incoming, schedules, options?.restart ? null : baseline);
    scenario = getScenario();
    linkCables(schedules.cables);
    duplicates = Object.entries(SYMBOL_COLLECTIONS).flatMap(([collection, name]) => {
      const records = incoming[collection] || [];
      return duplicateLabels(records, assignScheduleRows(schedules[collection] || [], records)).map(item => ({ ...item, name }));
    });
  };

  return {
    /** The diagram was just read from the project: it already shows the schedules' values. */
    reset() {
      accept(buildFromDiagram(), readSchedules(), { restart: true });
    },
    /** Rows whose symbol was deleted or undone; see orphanScheduleRows.mjs. */
    orphanRows: () => orphans.rows(readSchedules()),
    /** Remove the chosen rows and keep the others as ordinary schedule rows. */
    settleOrphanRows(rows, removeKeys) {
      writeSchedules(settleOrphanRows(readSchedules(), rows, removeKeys));
      orphans.forget(rows.map(row => row.key));
      accept(buildFromDiagram(), readSchedules());
    },
    /**
     * Validation issues for symbols that share a label: each has its own row,
     * but cables, panels and studies that go by label cannot tell them apart.
     * @param {object[]} components the symbols to report on
     */
    duplicateLabelIssues(components) {
      const reported = new Set();
      return duplicates.flatMap(({ tag, count, refs, name }) => components.filter(comp => refs.includes(String(comp.id)) && !reported.has(comp.id)).map(comp => {
        reported.add(comp.id);
        return {
          component: comp.id,
          code: 'duplicate-label',
          message: `${count} symbols are labelled "${tag}", and each has its own schedule row. Give this ${name} its own label, or link the symbols to one row if they are the same ${name}.`
        };
      }));
    },
    /** Before the diagram is stored: a cable given another tag no longer belongs to its old row. */
    unlinkRetagged() {
      if (!baseline) return;
      const known = new Map(baseline.cables.map(({ record }) => [record.diagramKey, String(record.tag || '').trim().toLowerCase()]));
      drawnCables(getSheets()).forEach(({ holder, key, tag }) => {
        if (!known.has(key) || known.get(key) === tag.toLowerCase()) return;
        delete holder.circuitId;
        delete holder.orphanedCircuitId;
      });
    },
    synchronize() {
      const incoming = buildFromDiagram();
      const current = readSchedules();
      // An import can switch the scenario; its schedules have not seen this diagram.
      const known = scenario === getScenario() ? baseline : null;
      const synchronized = synchronizeCanonicalSchedules(current, incoming, { baseline: known || {} });
      const changed = synchronized.totals.creates + synchronized.totals.updates > 0;
      if (changed) writeSchedules(synchronized.collections);
      accept(incoming, changed ? readSchedules() : current, { restart: !known });
      return synchronized.totals;
    }
  };
}
