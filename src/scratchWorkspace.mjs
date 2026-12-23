// @ts-check
/**
 * The scratch workspace: what is typed with no project open. It is the working
 * copy itself, without a name, so every page reads and writes it as it does a
 * project. Opening a project replaces the working copy, so dataStore.mjs first
 * puts the scratch work aside in a record of its own (readKeptScratch in
 * projectStorage.js), and brings it back when the project is closed.
 *
 * This module only says what such a snapshot holds. It reads no storage.
 */
import { describeRows } from './rowCounts.mjs';

/** @typedef {import('./rowCounts.mjs').RowCount} RowCount */

/** What each schedule is called in "3 cables and 2 trays". */
const SCHEDULES = [
  ['equipment', 'equipment item'], ['loads', 'load'], ['panels', 'panel'], ['cables', 'cable'],
  ['trays', 'tray'], ['conduits', 'conduit'], ['ductbanks', 'ductbank'], ['mccLineups', 'MCC lineup']
];
/** Lists and forms a person fills in that are stored as settings. Page preferences are not work. */
const OTHER_WORK = [
  'projectMeta', 'designBasis', 'cableTypicals', 'cableTemplates', 'switchingProcedures', 'transferStudySteps',
  'groundGridSoilMeasurements', 'groundGridRiskPoints', 'fieldObservations', 'procurementRegister',
  'trayHardwareCatalogCustomProducts', 'cyberComplianceAssets', 'reportSnapshots', 'lifecyclePackages',
  // Stored only once somebody types in the form.
  'cathodicProtectionDraft'
];
/** What a page fills in by itself for the first, still empty panel (getOrCreatePanel in panelSchedule.js). */
const NEW_PANEL = { branchDeviceType: 'breaker', circuitCount: 42, powerType: 'ac', phases: '3', poles: '3' };
/** Ids the app gives a row without a tag, such as "equipment-1". */
const GIVEN_ID = /^[a-z]+-\d+$/;

function holdsValue(value) {
  if (Array.isArray(value)) return value.some(holdsValue);
  if (value && typeof value === 'object') return Object.values(value).some(holdsValue);
  return value !== null && value !== undefined && value !== false && String(value).trim() !== '';
}

function isTypedRow(row) {
  if (!row || typeof row !== 'object') return false;
  return Object.entries(row).some(([key, value]) => {
    if (key.startsWith('_') || (key === 'id' && GIVEN_ID.test(String(value)))) return false;
    return holdsValue(value);
  });
}

const isNewPanel = panel => !Object.entries(panel || {}).some(([key, value]) => (
  key !== 'id' && key !== 'entityId' && NEW_PANEL[key] !== value && holdsValue(value)
));

/** @typedef {(collection: string, rows: any[]) => boolean} IsOwnWrite Whether a page filled the rows in by itself. */

function typedRows(collection, rows, isOwnWrite) {
  if (!Array.isArray(rows) || isOwnWrite(collection, rows)) return 0;
  if (collection === 'panels' && rows.length === 1 && isNewPanel(rows[0])) return 0;
  return rows.filter(isTypedRow).length;
}

const symbolsOf = oneLine => (Array.isArray(oneLine?.sheets) ? oneLine.sheets : [])
  .reduce((sum, sheet) => sum + (Array.isArray(sheet?.components) ? sheet.components.length : 0), 0);

// The page always has one room; it is work once something stands in it.
const furnishedRooms = stored => (Array.isArray(stored?.arrangements) ? stored.arrangements : [])
  .filter(arrangement => arrangement?.equipment?.length).length;

/** The bank drawn on the Ductbank page is kept as the state of that page, apart from the Raceway Schedule. */
const ductbankSections = session => ([session?.conduits, session?.cables].some(rows => Array.isArray(rows) && rows.some(isTypedRow)) ? 1 : 0);

/** The schedules of a snapshot that hold something, by collection name. @param {Record<string, any>} snapshot */
export const filledSchedules = snapshot => Object.fromEntries(SCHEDULES
  .map(([collection]) => [collection, snapshot?.[collection]])
  .filter(([collection, rows]) => typedRows(collection, rows, () => false) > 0));

/**
 * What one scenario of a snapshot holds that somebody typed, drew or worked out.
 * Blank rows and page preferences are left out.
 * @param {Record<string, any>} snapshot As exportProject() returns.
 * @param {IsOwnWrite} [isOwnWrite]
 * @returns {RowCount[]}
 */
export function countWork(snapshot, isOwnWrite = () => false) {
  const settings = snapshot?.settings || {};
  const studies = Object.keys(settings.studyResults || {}).filter(key => !key.startsWith('_')).length;
  /** @type {RowCount[]} */
  const counts = SCHEDULES.map(([collection, name]) => [typedRows(collection, snapshot?.[collection], isOwnWrite), name]);
  counts.push([symbolsOf(snapshot?.oneLine), 'One-Line symbol'], [furnishedRooms(settings.equipmentArrangements), 'room layout'], [ductbankSections(settings.ductbankSession), 'ductbank section'], [studies, 'study result']);
  if (!counts.some(([count]) => count > 0) && OTHER_WORK.some(key => holdsValue(settings[key] ?? snapshot?.[key]))) {
    counts.push([1, 'filled-in form']);
  }
  return counts.filter(([count]) => count > 0);
}

/**
 * What a snapshot holds, or null when nobody would miss it.
 * @param {Record<string, any>} snapshot
 * @param {IsOwnWrite} [isOwnWrite]
 * @returns {{counts: RowCount[], text: string}|null} `text` reads "12 cables and 3 loads".
 */
export function describeWork(snapshot, isOwnWrite) {
  const scenarios = [snapshot, ...Object.values(snapshot?.scenarioData || {})];
  const counts = scenarios.map(scenario => countWork(scenario, isOwnWrite)).find(found => found.length) || [];
  return counts.length ? { counts, text: describeRows(counts) } : null;
}
