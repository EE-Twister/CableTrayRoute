// @ts-check
/** The filters of the device picker, each with how many devices it leaves. */
import { deviceHasCurveData } from './deviceCurveData.mjs';
import { breakerUid } from './groundTripEntries.mjs';

const LIBRARY_STATUSES = [
  ['library-calculation-ready', 'Calculation Ready', 'calculation_ready'],
  ['library-source-verified', 'Source Verified', 'source_verified'],
  ['library-standards-reference', 'Standards Reference', 'standards_reference'],
  ['library-screening', 'Screening Only', 'screening'],
];

/**
 * @param {{
 *   deviceEntries: any[], deviceMap: Map<string, any>, contextRelationshipMap: Map<string, any>, getLibraryAssessment: (entry: any) => any
 * }} options
 * @returns {Array<{ id: string, label: string, count: number, status?: string, predicate: (entry: any) => boolean }>}
 */
export function deviceQuickFilters({ deviceEntries, deviceMap, contextRelationshipMap, getLibraryAssessment }) {
  const counted = (/** @type {string} */ id, /** @type {string} */ label, /** @type {(entry: any) => boolean} */ predicate, status = '') => ({
    id, label, predicate, count: deviceEntries.filter(predicate).length, ...(status ? { status } : {}),
  });
  const bundled = entry => entry.kind === 'library' && !entry.isCustom;
  // The ground-fault trip of a breaker is in its context too.
  const inContext = entry => contextRelationshipMap.has(breakerUid(entry.uid));
  return [
    { ...counted('context', 'One-Line Context', inContext), count: [...deviceMap.values()].filter(inContext).length },
    counted('oneline', 'One-Line Devices', entry => entry.kind === 'component'),
    counted('curves', 'With Curve Data', entry => deviceHasCurveData(entry.baseDevice)),
    counted('library', 'Library', entry => bundled(entry) && entry.baseDevice?.groundFault !== true),
    counted('custom', 'Custom Curves', entry => entry.isCustom === true),
    counted('gfp', 'Ground Fault', entry => entry.baseDevice?.groundFault === true),
    { ...counted('all', 'All Devices', () => true) },
    ...LIBRARY_STATUSES.map(([id, label, status]) => counted(id, label, entry => bundled(entry) && getLibraryAssessment(entry)?.status === status, status)),
  ];
}

/** The devices that hold every word, those with a curve first. @param {any[]} entries @param {string} text */
export function searchDevices(entries, text) {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const wordsOf = entry => [entry.name, entry.componentVendor, entry.baseDevice?.vendor, entry.baseDevice?.name, entry.baseDevice?.series, entry.baseDevice?.catalogNumber, entry.baseDevice?.tripUnitModel].filter(Boolean).join(' ').toLowerCase();
  const found = entries.filter(entry => { const own = wordsOf(entry); return words.every(word => own.includes(word)); });
  return [...found.filter(entry => deviceHasCurveData(entry.baseDevice)), ...found.filter(entry => !deviceHasCurveData(entry.baseDevice))];
}

const MOST_AT_START = 6;
/** What the page starts with: the project's own devices, and otherwise a device that has a curve to show. @param {any[]} entries */
export function startingDevices(entries) {
  const drawn = entries.filter(entry => entry.kind === 'component').slice(0, MOST_AT_START);
  const library = entries.filter(entry => entry.kind === 'library');
  return drawn.length ? drawn : [library.find(entry => deviceHasCurveData(entry.baseDevice)) || library[0]].filter(Boolean);
}
