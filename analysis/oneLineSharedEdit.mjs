/**
 * Data Manager edits of a component that belongs to a schedule row.
 *
 * The tag and the voltage of such a component are the row's own: the One-Line shows them from there. So a change
 * goes to the row, and a new tag then reaches the loads, cables and symbols that name it (dataStore.setEquipment).
 */
import { readSystemVoltage } from './systemVoltage.mjs';

export const SHARED_COLLECTIONS = Object.freeze({ equipment: 'Equipment List', panels: 'Panel Schedule', loads: 'Load List' });
const VOLTAGE_FIELDS = ['voltage', 'operating_voltage', 'voltageV', 'volts', 'nominal_voltage'];

const text = value => String(value ?? '').trim();
const key = value => text(value).toLowerCase();
const rowsOf = value => (Array.isArray(value) ? value : []);
const allComponents = oneLine => rowsOf(Array.isArray(oneLine) ? oneLine : oneLine?.sheets).flatMap(sheet => rowsOf(sheet?.components));
const isOwnRow = (row, component) => Boolean(component?.entityId) && key(row?.id) === key(component.entityId);

/** The schedules that hold a row of this component. */
export function schedulesOf(component, schedules = {}) {
  return Object.keys(SHARED_COLLECTIONS).filter(name => rowsOf(schedules[name]).some(row => isOwnRow(row, component)));
}

/**
 * Which tag edits go to a schedule, which stay on the diagram and which can't be made.
 * @param {any} oneLine the One-Line as the project shows it
 * @param {{componentId: string, field: string, value: any}[]} edits
 * @param {{equipment?: any[], panels?: any[], loads?: any[]}} schedules
 */
export function planSharedTagEdits(oneLine, edits, schedules) {
  const components = new Map(allComponents(oneLine).map(component => [text(component?.id), component]));
  const taken = new Map();
  Object.keys(SHARED_COLLECTIONS).forEach(name => rowsOf(schedules[name]).forEach(row => {
    if (text(row?.tag)) taken.set(key(row.tag), key(row.id));
  }));
  const tags = [];
  const diagram = [];
  const refused = [];
  rowsOf(edits).forEach(edit => {
    const component = components.get(edit.componentId);
    if (edit.field !== 'tag' || !component || !schedulesOf(component, schedules).length) { diagram.push(edit); return; }
    const tag = text(edit.value);
    if (tag === text(component.tag)) return;
    const owner = taken.get(key(tag));
    if (!tag) {
      refused.push({ componentId: edit.componentId, message: `${text(component.tag) || edit.componentId} has a row in the ${SHARED_COLLECTIONS[schedulesOf(component, schedules)[0]]}, so its tag can't be empty.` });
    } else if (owner !== undefined && owner !== key(component.entityId)) {
      refused.push({ componentId: edit.componentId, message: `${tag} is already the tag of another row in the schedules, so ${text(component.tag) || edit.componentId} keeps its tag.` });
    } else {
      taken.set(key(tag), key(component.entityId));
      tags.push({ componentId: edit.componentId, entityId: component.entityId, tag });
    }
  });
  return { tags, diagram, refused };
}

/** The rows with new tags, or null when none of them changes. */
export function rowsWithTags(rows, tags) {
  let changed = false;
  const next = rowsOf(rows).map(row => {
    const edit = tags.find(item => isOwnRow(row, item));
    if (!edit || text(row.tag) === edit.tag) return row;
    changed = true;
    return { ...row, tag: edit.tag };
  });
  return changed ? next : null;
}

/** The rows with the voltage of their components, or null when none of them changes. */
export function rowsWithVoltage(rows, components, kv) {
  const volts = Number((kv * 1000).toPrecision(10));
  let changed = false;
  const next = rowsOf(rows).map(row => {
    if (!components.some(component => isOwnRow(row, component))) return row;
    const entered = VOLTAGE_FIELDS.filter(field => text(row[field]));
    const stale = (entered.length ? entered : ['voltage']).filter(field => {
      const read = readSystemVoltage(row[field]).volts;
      return read === null || Math.abs(read - volts) > 0.5;
    });
    if (!stale.length) return row;
    changed = true;
    return { ...row, ...Object.fromEntries(stale.map(field => [field, typeof row[field] === 'number' ? volts : String(volts)])) };
  });
  return changed ? next : null;
}
