// Writes One-Line edits to the project schedules: only what changed on the
// diagram since it last agreed with them, so a cable resized in the Cable
// Schedule is not put back by moving a symbol.

import { captureScheduleBaseline, synchronizeCanonicalSchedules } from '../../analysis/scheduleReconcile.mjs';
import { createCableRowFinder, drawnCableKey, drawnCableTag } from '../../analysis/drawnCableSchedule.mjs';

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

  const accept = (incoming, schedules) => {
    baseline = captureScheduleBaseline(incoming, schedules);
    scenario = getScenario();
    linkCables(schedules.cables);
  };

  return {
    /** The diagram was just read from the project: it already shows the schedules' values. */
    reset() {
      accept(buildFromDiagram(), readSchedules());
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
      accept(incoming, changed ? readSchedules() : current);
      return synchronized.totals;
    }
  };
}
