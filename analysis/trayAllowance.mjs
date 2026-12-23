// @ts-check
/**
 * The cable areas of NEC (NFPA 70) 2023 Table 392.22(A), and how a tray's width, depth and construction are read. On its
 * own so that a page can ask what a tray may hold without the whole evaluator of trayFill.mjs.
 */
import { parsePositiveNumber } from '../utils/positiveNumber.mjs';

const TABLE_392_22_A1 = Object.freeze({
  2: Object.freeze({ ladder: 2.5, solid: 2.0 }),
  4: Object.freeze({ ladder: 4.5, solid: 3.5 }),
  6: Object.freeze({ ladder: 7.0, solid: 5.5 }),
  8: Object.freeze({ ladder: 9.5, solid: 7.0 }),
  9: Object.freeze({ ladder: 10.5, solid: 8.0 }),
  12: Object.freeze({ ladder: 14.0, solid: 11.0 }),
  16: Object.freeze({ ladder: 18.5, solid: 14.5 }),
  18: Object.freeze({ ladder: 21.0, solid: 16.5 }),
  20: Object.freeze({ ladder: 23.5, solid: 18.5 }),
  24: Object.freeze({ ladder: 28.0, solid: 22.0 }),
  30: Object.freeze({ ladder: 35.0, solid: 27.5 }),
  36: Object.freeze({ ladder: 42.0, solid: 33.0 }),
});

// Table 392.22(A)(5) ventilated channel and Table 392.22(A)(6) solid channel:
// inside width (in) -> Column 1 (one multiconductor cable, in²) and Column 2
// (more than one multiconductor cable, sum of areas, in²).
const TABLE_392_22_A5 = Object.freeze({
  3: Object.freeze({ one: 2.3, multiple: 1.3 }),
  4: Object.freeze({ one: 4.5, multiple: 2.5 }),
  6: Object.freeze({ one: 7.0, multiple: 3.8 }),
});

const TABLE_392_22_A6 = Object.freeze({
  2: Object.freeze({ one: 1.3, multiple: 0.8 }),
  3: Object.freeze({ one: 2.0, multiple: 1.1 }),
  4: Object.freeze({ one: 3.7, multiple: 2.1 }),
  6: Object.freeze({ one: 5.5, multiple: 3.2 }),
});

export const CHANNEL_TABLES = Object.freeze({
  'ventilated-channel': Object.freeze({ table: 'Table 392.22(A)(5)', clause: '392.22(A)(5)', rows: TABLE_392_22_A5 }),
  'solid-channel': Object.freeze({ table: 'Table 392.22(A)(6)', clause: '392.22(A)(6)', rows: TABLE_392_22_A6 }),
});

/**
 * Classify a tray type or construction label as 'ladder' (ladder, ventilated
 * trough, wire mesh, basket), 'solid' (solid bottom), 'ventilated-channel',
 * 'solid-channel', or '' when it is missing or ambiguous. Channel is checked
 * first so "Ventilated Channel" is never read as a ventilated-trough tray; a
 * label naming both trough and channel, or channel without ventilated/solid,
 * is ambiguous and returns ''.
 * @param {unknown} value
 * @returns {'' | 'ladder' | 'solid' | 'ventilated-channel' | 'solid-channel'}
 */
export function normalizeTrayConstruction(value) {
  const normalized = String(value ?? '').trim().toLowerCase().replace(/[_-]+/g, ' ');
  if (!normalized) return '';
  if (normalized.includes('channel')) {
    if (normalized.includes('trough') || normalized.includes('ladder')) return '';
    if (normalized.includes('solid')) return 'solid-channel';
    if (normalized.includes('ventilat')) return 'ventilated-channel';
    return '';
  }
  if (normalized.includes('solid')) return 'solid';
  if (
    normalized.includes('ladder')
    || normalized.includes('ventilat')
    || normalized.includes('wire mesh')
    || normalized.includes('basket')
  ) return 'ladder';
  return '';
}

/** @param {string} construction */
export function isChannelTrayConstruction(construction) {
  return construction === 'ventilated-channel' || construction === 'solid-channel';
}

/** @param {any} record @param {string[]} fields @returns {number|null} */
function firstPositive(record, fields) {
  for (const field of fields) {
    const value = parsePositiveNumber(record?.[field]);
    if (value) return value;
  }
  return null;
}

/**
 * Inside width in inches. The Raceway Schedule edits `inside_width`; `width` is an older copy that stays behind,
 * so it only fills in where the edited field is blank. The depth is read the same way.
 */
export function trayInsideWidthIn(tray = {}) {
  return firstPositive(tray, ['inside_width', 'insideWidth', 'width']);
}

export function trayUsableDepthIn(tray = {}) {
  return firstPositive(tray, ['usable_inside_depth', 'usableInsideDepth', 'tray_depth', 'load_depth', 'height', 'depth']);
}

/**
 * Table 392.22(A)(1) allowable area (Column 1 ladder or Column 3 solid bottom)
 * for a listed width, or null. Channel trays use channelTrayAllowableArea().
 * @returns {number|null}
 */
export function table39222AllowableArea(widthIn, construction) {
  const width = parsePositiveNumber(widthIn);
  const normalizedConstruction = normalizeTrayConstruction(construction);
  if (!width || (normalizedConstruction !== 'ladder' && normalizedConstruction !== 'solid')) return null;
  const exactWidth = Object.keys(TABLE_392_22_A1)
    .map(Number)
    .find(candidate => Math.abs(candidate - width) <= 0.01);
  if (exactWidth === undefined) return null;
  return TABLE_392_22_A1[exactWidth][normalizedConstruction];
}

/**
 * Table 392.22(A)(5) (ventilated channel) or Table 392.22(A)(6) (solid
 * channel) allowable area for a listed width: Column 1 for one multiconductor
 * cable, Column 2 for more than one. Null for an unlisted width or a
 * construction that is not a channel tray.
 * @param {unknown} widthIn
 * @param {unknown} construction
 * @param {number} cableCount Physical multiconductor cables in the channel.
 * @returns {number|null}
 */
export function channelTrayAllowableArea(widthIn, construction, cableCount) {
  const width = parsePositiveNumber(widthIn);
  const channel = CHANNEL_TABLES[normalizeTrayConstruction(construction)];
  if (!width || !channel || !(cableCount > 0)) return null;
  const exactWidth = Object.keys(channel.rows)
    .map(Number)
    .find(candidate => Math.abs(candidate - width) <= 0.01);
  if (exactWidth === undefined) return null;
  return cableCount === 1 ? channel.rows[exactWidth].one : channel.rows[exactWidth].multiple;
}

/** Widths that a table lists, smallest first. @param {Record<string, any>} rows */
const listedWidths = rows => Object.keys(rows).map(Number).sort((a, b) => a - b);

/**
 * The NEC area that Optimal Route may plan a tray to before it knows which cables go in: the multiconductor area of Table
 * 392.22(A)(1), or of (A)(5) and (A)(6) for a channel tray with more than one cable. A tray without a construction counts
 * as ladder. A width between two rows of the table takes the lower row. Cables of 4/0 and larger and single conductors
 * have rules of their own, by width, which evaluateTrayFill() applies once the cables are known.
 * @param {any} tray a tray of the Raceway Schedule or of the router
 * @returns {number|null} null for a tray narrower than the table begins
 */
export function trayPlanningAllowance(tray) {
  const width = trayInsideWidthIn(tray || {});
  const construction = normalizeTrayConstruction(tray?.tray_type ?? tray?.trayType ?? tray?.construction ?? tray?.type) || 'ladder';
  const channel = CHANNEL_TABLES[construction];
  const listed = width ? listedWidths(channel ? channel.rows : TABLE_392_22_A1).filter(candidate => candidate <= width + 0.01).pop() : undefined;
  if (listed === undefined) return null;
  return channel ? channelTrayAllowableArea(listed, construction, 2) : table39222AllowableArea(listed, construction);
}
