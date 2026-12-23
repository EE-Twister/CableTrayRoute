/** Stores Data Manager edits: on the diagram, and in the schedule rows its components belong to. */
import { getEquipment, getLoads, getOneLine, getPanels, setEquipment, setLoads, setOneLine, setPanels } from '../dataStore.mjs';
import { applyOneLineDataImport } from '../analysis/oneLineDataManager.mjs';
import { hasOwnRating } from '../analysis/oneLineComponentRatings.mjs';
import { SHARED_COLLECTIONS, planSharedTagEdits, rowsWithTags, rowsWithVoltage, schedulesOf } from '../analysis/oneLineSharedEdit.mjs';

const readSchedules = () => ({ equipment: getEquipment(), panels: getPanels(), loads: getLoads() });
const store = {
  equipment: rows => setEquipment(rows),
  panels: rows => setPanels(rows),
  loads: rows => setLoads(rows, { preserveShape: true }),
};
const componentsOf = model => (model?.sheets || []).flatMap(sheet => sheet?.components || []);

/**
 * @param {{componentId: string, field: string, value: any}[]} edits
 * @returns {{changed: number, schedules: string[], refused: {componentId: string, message: string}[]}}
 *   `schedules` names the schedules that changed as well
 */
export function saveOneLineDataEdits(edits) {
  const model = getOneLine();
  const schedules = readSchedules();
  const { tags, diagram, refused } = planSharedTagEdits(model, edits, schedules);
  const result = applyOneLineDataImport(model, diagram);
  if (!result.changed && !tags.length) return { changed: 0, schedules: [], refused };
  // Also with only a tag edit, so that the earlier state is in the revisions.
  setOneLine(result.oneLine);
  const touched = new Set();
  const byId = new Map(componentsOf(model).map(component => [component.id, component]));
  const voltages = diagram.filter(edit => edit.field === 'voltageKv' && Number(edit.value) > 0);
  Object.keys(SHARED_COLLECTIONS).forEach(name => {
    // Read again each time: a new equipment tag has already gone to the load row of the same item.
    let rows = readSchedules()[name];
    let changed = false;
    const keep = next => { if (next) { rows = next; changed = true; } };
    keep(rowsWithTags(rows, tags));
    voltages.forEach(edit => {
      const component = byId.get(edit.componentId);
      // The rating of a breaker is not the voltage of its row, which is that of the system.
      if (component && !hasOwnRating(component) && result.applied.has(`${edit.componentId}:voltageKv`)) keep(rowsWithVoltage(rows, [component], Number(edit.value)));
    });
    if (changed) { store[name](rows); touched.add(SHARED_COLLECTIONS[name]); }
  });
  tags.forEach(edit => schedulesOf(edit, schedules).forEach(name => touched.add(SHARED_COLLECTIONS[name])));
  return { changed: result.changed + tags.length, schedules: [...touched], refused };
}
