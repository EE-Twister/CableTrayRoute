// @ts-check
/**
 * One reading of the Cable Schedule and Raceway Schedule fields that quantity take-offs need.
 *
 * The Cable Schedule page edits `length`, `parallel_count`, `from_tag` and `to_tag`. Imported and older
 * records carry other names for the same thing, sometimes beside the edited one, so the edited field is
 * always read first and the others only fill a gap.
 */
import { racewayRunLength } from '../src/routing/racewayGeometry.mjs';


const LENGTH_FIELDS = ['length', 'length_ft', 'lengthFt', 'route_length', 'cable_length', 'total_length'];
const RUN_FIELDS = [
  'parallel_count', 'parallelCount', 'parallel_runs', 'parallelRuns', 'parallel_sets', 'parallelSets',
  'parallel', 'quantity', 'qty',
];
const FEET_PER_METER = 1 / 0.3048;

/** @param {any} record @param {string[]} fields @returns {number|null} first positive number among the fields */
function firstPositive(record, fields) {
  for (const field of fields) {
    const value = Number.parseFloat(record?.[field]);
    if (Number.isFinite(value) && value > 0) return value;
  }
  return null;
}

/** @param {any} record @param {string[]} fields @returns {string} first non-empty text among the fields */
function firstText(record, fields) {
  for (const field of fields) {
    const text = String(record?.[field] ?? '').trim();
    if (text) return text;
  }
  return '';
}

/** Length of one run of a scheduled cable in feet, or 0 when the schedule has none. @param {any} cable */
export function cableLengthFt(cable) {
  const length = firstPositive(cable, ['length']);
  if (length && /^m(et(er|re)s?)?$/i.test(String(cable.length_unit ?? cable.lengthUnit ?? '').trim())) {
    return length * FEET_PER_METER;
  }
  return firstPositive(cable, LENGTH_FIELDS) ?? 0;
}

/** Number of identical parallel runs of a scheduled cable, at least 1. @param {any} cable */
export function cableRunCount(cable) {
  return Math.max(1, Math.trunc(firstPositive(cable, RUN_FIELDS) ?? 1));
}

/** @param {any} cable @returns {string} tag of the equipment the cable starts at */
export function cableFrom(cable) {
  return firstText(cable, ['from_tag', 'from', 'from_location', 'source', 'origin']);
}

/** @param {any} cable @returns {string} tag of the equipment the cable ends at */
export function cableTo(cable) {
  return firstText(cable, ['to_tag', 'to', 'to_location', 'destination']);
}

/** @param {any} value @returns {number[]|null} */
function point(value) {
  if (!Array.isArray(value) || value.length < 3) return null;
  const xyz = value.slice(0, 3).map(coordinate => (coordinate === '' || coordinate == null ? NaN : Number(coordinate)));
  return xyz.every(Number.isFinite) ? xyz : null;
}

/** Length of a tray, conduit or ductbank in feet: its own length, else along its path, else the distance between its ends. @param {any} raceway */
export function racewayLengthFt(raceway) {
  const stated = firstPositive(raceway, ['length_ft', 'lengthFt', 'length']);
  if (stated) return stated;
  const start = point(raceway?.start) || point([raceway?.start_x, raceway?.start_y, raceway?.start_z]);
  const end = point(raceway?.end) || point([raceway?.end_x, raceway?.end_y, raceway?.end_z]);
  return start && end ? racewayRunLength(raceway.path, start, end) : 0;
}

/**
 * Standard conductor name for a size written the way schedules write it: '#12 AWG', '12', '1/0 AWG',
 * '#1/0', '500 MCM', '3-#4 CU'. Returns '12 AWG', '1/0' or '500 kcmil', or '' when it isn't one.
 * @param {unknown} size
 */
export function standardConductorSize(size) {
  const text = String(size ?? '').trim().toUpperCase()
    .replace(/^\d+\s*C?\s*[-X]\s*(?=#|\d)/, '') // leading conductor count: '3-#4', '3C-#4'
    .replace(/\b(CU|AL|COPPER|ALUMINUM|ALUMINIUM)\b/g, '')
    .replace(/#/g, '')
    .trim();
  const aught = text.match(/(\d)\s*\/\s*0/);
  if (aught) return `${aught[1]}/0`;
  const kcmil = text.match(/(\d+)\s*(KCMIL|MCM|KCM)\b/);
  if (kcmil) return `${kcmil[1]} kcmil`;
  const awg = text.match(/^(\d{1,2})(?:\s*AWG\b|$)/);
  return awg ? `${Number(awg[1])} AWG` : '';
}

/** Conductor area in mm² of a size in AWG or kcmil, or null when the text isn't one. @param {unknown} size */
export function conductorAreaMm2(size) {
  const standard = standardConductorSize(size);
  if (!standard) return null;
  if (standard.endsWith('kcmil')) return Number.parseFloat(standard) * 0.506707;
  // AWG: diameter 0.127 mm × 92^((36 − n) / 39); 1/0 is n = 0, 2/0 is −1, and so on.
  const gauge = standard.endsWith('/0') ? 1 - Number(standard[0]) : Number.parseFloat(standard);
  return (Math.PI / 4) * (0.127 * 92 ** ((36 - gauge) / 39)) ** 2;
}
