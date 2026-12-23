// @ts-check
/**
 * The cables and trays typed on Optimal Route with no project open.
 *
 * That page keeps them in its own session (`ctrSession`), which no project holds. So that they are not lost when a
 * project is opened, and are in it when the work is saved as a project, they are added here to the Cable Schedule and
 * the Raceway Schedule of what is saved. Rows of built-in samples, and rows that came from the schedules, are not.
 */
import { mergeCanonicalCableRoutes } from './canonicalCableRouteMerge.mjs';

/** Marks a row that was typed or imported on the page with no project open. */
const MARK = 'typedWithoutProject';

/** @param {any} row @param {boolean} inProject @returns {any} the row, marked when no schedule holds it */
export function markTyped(row, inProject) {
  const { [MARK]: _before, ...rest } = row;
  return inProject ? rest : { ...rest, [MARK]: true };
}

/** Take the mark off rows that a schedule holds from now on, so that deleting them there is the end of them. @param {any[]} rows */
export function markScheduled(rows) {
  rows.forEach(row => { delete row[MARK]; });
}

const list = (/** @type {any} */ value) => (Array.isArray(value) ? value : []);
const key = (/** @type {any} */ value) => String(value ?? '').trim().toLowerCase();

/** @param {any} session @param {'manualTrays'|'cableList'} name */
const typedRows = (session, name) => (session?.sampleDataMode ? [] : list(session?.[name]).filter(row => row?.[MARK]));

/** The typed trays that the schedule has no tray of that name for, as the page holds them. @param {any} session @param {any[]} scheduled */
export function typedTraysBeside(session, scheduled) {
  const known = new Set(list(scheduled).map(tray => key(tray?.tray_id)));
  return typedRows(session, 'manualTrays').filter(tray => !known.has(key(tray.tray_id)));
}

/** The same for cables, which a schedule names by tag. @param {any} session @param {any[]} scheduled */
export function typedCablesBeside(session, scheduled) {
  const known = new Set(list(scheduled).map(cable => key(cable?.tag ?? cable?.name)));
  return typedRows(session, 'cableList').filter(cable => !known.has(key(cable.tag ?? cable.name)));
}

/** @param {any} tray as Optimal Route holds it @returns {any} the same tray as a row of the Raceway Schedule */
function scheduleTray(tray) {
  const { [MARK]: _mark, width, height, current_fill: fill, shape, raceway_type: _type, ...rest } = tray;
  return { ...rest, inside_width: width, tray_depth: height, ...(Number(fill) > 0 ? { current_fill: fill } : {}), ...(shape && shape !== 'STR' ? { shape } : {}) };
}

/**
 * @template {{ cables?: any, trays?: any }} T
 * @param {T} schedules a project snapshot, or its two schedules
 * @param {any} session the stored `ctrSession`
 * @returns {T} the same object when nothing was typed
 */
export function withTypedRoutingRows(schedules, session) {
  const cables = typedRows(session, 'cableList').map(cable => markTyped(cable, true));
  const trays = typedTraysBeside(session, schedules.trays).map(scheduleTray);
  if (!cables.length && !trays.length) return schedules;
  const known = new Set(list(schedules.cables));
  // The page holds an end that nobody entered as null. A schedule leaves it out.
  const allCables = mergeCanonicalCableRoutes(list(schedules.cables), cables, { originalCables: [] })
    .map(cable => (known.has(cable) ? cable : Object.fromEntries(Object.entries(cable).filter(([, value]) => value !== null))));
  return { ...schedules, cables: allCables, trays: [...list(schedules.trays), ...trays] };
}
