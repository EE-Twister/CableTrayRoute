// @ts-check
import { cableRacewayPlaces } from './racewayAssignments.mjs';
import { parseConductorSize } from '../utils/conductorSize.mjs';
import { cableGroupKey } from './cableGroups.mjs';
import {
  cableAreaIn2,
  extractRacewayIds,
  parsePositiveNumber,
  physicalCableCount,
} from './conduitFill.mjs';

/**
 * Edition-pinned NFPA 70 (NEC) 2023 cable-tray fill screening.
 *
 * Scope is intentionally limited to:
 * - multiconductor cables rated 2000 V or less in ladder, ventilated-trough/
 *   wire-mesh, and solid-bottom trays under 392.22(A)(1) through (A)(4);
 * - multiconductor cables rated 2000 V or less in ventilated channel and solid
 *   channel trays under 392.22(A)(5) and (A)(6) (one cable vs. more than one);
 * - cables rated over 2000 V (single- and multiconductor) in ladder,
 *   ventilated-trough/wire-mesh, and solid-bottom trays under 392.22(C): the
 *   sum of cable diameters may not exceed the tray width, in a single layer.
 * Single-conductor arrangements rated 2000 V or less, cables over 2000 V in
 * channel trays, trays that mix cables over 2000 V with lower-rated or unrated
 * cables, ampacity spacing, and installation-specific exceptions are reported
 * as outside this evaluator rather than converted to a numeric pass. A cable
 * without a readable voltage rating is evaluated as rated 2000 V or less.
 */

export const NEC_2023_TRAY_FILL_BASIS = Object.freeze({
  standard: 'NFPA 70 (NEC)',
  edition: '2023',
  article: '392.22(A)',
  table: 'Table 392.22(A)(1)',
  intendedUse: 'Selected Article 392 multiconductor cable-fill screening; qualified review and the adopted code remain required.',
  sourceUrl: 'https://docinfofiles.nfpa.org/files/AboutTheCodes/70/70_A2022_NEC_P08_FD_PIReport_rev_1008.pdf',
});

/** Cable voltage rating above which 392.22(C) replaces the 392.22(A) rules. */
export const TRAY_FILL_MV_THRESHOLD_V = 2000;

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

const CHANNEL_TABLES = Object.freeze({
  'ventilated-channel': Object.freeze({ table: 'Table 392.22(A)(5)', clause: '392.22(A)(5)', rows: TABLE_392_22_A5 }),
  'solid-channel': Object.freeze({ table: 'Table 392.22(A)(6)', clause: '392.22(A)(6)', rows: TABLE_392_22_A6 }),
});

const VOLTAGE_RATING_FIELDS = [
  'cable_rating',
  'voltage_rating',
  'rated_voltage',
  'cable_voltage_rating',
  'voltageRating',
  'ratedVoltage',
  'voltageRatingV',
];

const CONDUCTOR_COUNT_FIELDS = [
  'conductors',
  'conductor_count',
  'conductorCount',
  'conductors_per_cable',
  'conductorsPerCable',
  'count',
  'cores',
  'core_count',
];

const CONDUCTOR_SIZE_FIELDS = [
  'conductor_size',
  'conductorSize',
  'cable_size',
  'wire_size',
  'size',
];

function text(value) {
  return String(value ?? '').trim();
}

function firstValue(record, fields) {
  for (const field of fields) {
    const value = record?.[field];
    if (value !== undefined && value !== null && text(value)) return value;
  }
  return '';
}

function trayId(tray = {}) {
  return text(tray.tray_id || tray.trayId || tray.id || tray.tag || tray.name);
}

function cableId(cable = {}) {
  return text(cable.tag || cable.name || cable.cable_id || cable.cableId || cable.id) || 'Unnamed cable';
}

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
  const normalized = text(value).toLowerCase().replace(/[_-]+/g, ' ');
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

/**
 * Cable insulation voltage rating in volts from cable_rating / voltage_rating
 * (or an alias), or null when absent or unreadable. Accepts numbers (volts)
 * and text such as "600V", "5 kV", "15kV", or "0.6/1kV" (the higher value of
 * a Uo/U pair governs).
 * @returns {number|null}
 */
export function cableVoltageRatingV(cable = {}) {
  for (const field of VOLTAGE_RATING_FIELDS) {
    const raw = cable?.[field];
    if (typeof raw === 'number') {
      if (Number.isFinite(raw) && raw > 0) return raw;
      continue;
    }
    if (typeof raw !== 'string' || !raw.trim()) continue;
    const match = raw.trim().toLowerCase()
      .match(/(\d+(?:\.\d+)?|\.\d+)(?:\s*\/\s*(\d+(?:\.\d+)?|\.\d+))?\s*(kv|v|vac|volts?)?\b/);
    if (!match) continue;
    const value = Math.max(Number(match[1]), match[2] ? Number(match[2]) : 0);
    const volts = match[3] === 'kv' ? value * 1000 : value;
    if (Number.isFinite(volts) && volts > 0) return volts;
  }
  return null;
}

/**
 * NEC table and column a result was read from, such as
 * "Table 392.22(A)(5) Column 2", or '' when no table column applies.
 * @param {import('../types/project').TrayFillResult} [result]
 */
export function trayFillTableReference(result = {}) {
  if (!result?.tableColumn) return '';
  return `${result.table || NEC_2023_TRAY_FILL_BASIS.table} Column ${result.tableColumn}`;
}

export function cableConductorCount(cable = {}) {
  const raw = firstValue(cable, CONDUCTOR_COUNT_FIELDS);
  const count = Number.parseInt(String(raw).match(/\d+/)?.[0] || '', 10);
  if (Number.isInteger(count) && count > 0) return count;
  // '3-#1/0 CU' names the count in the size.
  return parseConductorSize(cableConductorSize(cable)).conductors;
}

export function cableConductorSize(cable = {}) {
  return text(firstValue(cable, CONDUCTOR_SIZE_FIELDS));
}

export function isFourOOrLarger(sizeValue) {
  const { circularMils } = parseConductorSize(sizeValue);
  return circularMils ? circularMils >= 211600 : null;
}

function normalizedCableType(cable = {}) {
  return text(cable.cable_type ?? cable.cableType ?? cable.type).toLowerCase();
}

function isControlOrSignal(cable = {}) {
  const type = normalizedCableType(cable);
  return /control|signal|instrument|communication|data|fiber/.test(type);
}

function makeIssue(code, severity, message, cable = '') {
  return { code, severity, message, cable };
}

function utilization(used, allowable) {
  return allowable > 0 ? used / allowable * 100 : null;
}

/**
 * @param {{missingInputs: string[], [key: string]: any}} base
 * @param {{arrangement: string, clause: string, table?: string|null, tableColumn: number|null, used: Object<string, number>, allowable: Object<string, number>, ratios: number[], issues?: any[]}} evaluation
 */
function finishResult(base, {
  arrangement,
  clause,
  table = null,
  tableColumn,
  used,
  allowable,
  ratios,
  issues = [],
}) {
  const utilizationPercent = ratios.length ? Math.max(...ratios) * 100 : 0;
  const failed = ratios.some(ratio => ratio > 1 + 1e-9);
  const status = failed ? 'fail' : 'pass';
  return {
    ...base,
    status,
    evaluable: true,
    arrangement,
    clause,
    table: tableColumn ? (table || NEC_2023_TRAY_FILL_BASIS.table) : null,
    tableColumn,
    used,
    allowable,
    utilizationPercent,
    marginPercent: 100 - utilizationPercent,
    issues,
  };
}

/**
 * 392.22(A)(5) / (A)(6): multiconductor cables of any type, rated 2000 V or
 * less, in a ventilated or solid channel tray. One cable is limited by Column 1;
 * more than one by the sum of areas against Column 2.
 * @param {any} base
 * @param {any[]} normalizedCables
 * @param {string} construction
 * @param {number|null} widthIn
 */
function evaluateChannelTray(base, normalizedCables, construction, widthIn) {
  const channel = CHANNEL_TABLES[construction];
  const cableCount = base.cableCount;
  const allowableAreaIn2 = channelTrayAllowableArea(widthIn, construction, cableCount);
  if (!allowableAreaIn2) {
    const listed = Object.keys(channel.rows).join(', ');
    return {
      ...base,
      status: 'incomplete',
      evaluable: false,
      arrangement: 'channel-multiconductor',
      clause: channel.clause,
      tableColumn: null,
      used: {},
      allowable: {},
      utilizationPercent: null,
      marginPercent: null,
      missingInputs: [...base.missingInputs, `listed ${channel.table} channel width (received ${widthIn} in)`],
      issues: [makeIssue(
        'TRAY-FILL-UNLISTED-WIDTH',
        'warning',
        `${widthIn} in is not a ${channel.table} channel width (${listed} in). Verify the exact listed channel width or governing manufacturer/AHJ basis; interpolation is not performed.`
      )],
    };
  }
  const cableAreaIn2 = normalizedCables.reduce((sum, cable) => sum + (cable.totalAreaIn2 ?? 0), 0);
  return finishResult(base, {
    arrangement: cableCount === 1 ? 'channel-one-cable' : 'channel-multiple-cables',
    clause: `${channel.clause}(${cableCount === 1 ? 'a' : 'b'})`,
    table: channel.table,
    tableColumn: cableCount === 1 ? 1 : 2,
    used: { cableAreaIn2 },
    allowable: { cableAreaIn2: allowableAreaIn2 },
    ratios: [cableAreaIn2 / allowableAreaIn2],
  });
}

/**
 * 392.22(C): cables rated over 2000 V. The sum of the diameters of all single-
 * and multiconductor cables may not exceed the tray width, in a single layer.
 * Applied to ladder/ventilated-trough and solid-bottom trays only; channel
 * trays and trays that also carry lower-rated or unrated cables get no pass.
 * @param {any} base
 * @param {any[]} normalizedCables
 * @param {any[]} overMv
 * @param {string} construction
 * @param {number|null} widthIn
 */
function evaluateOver2000V(base, normalizedCables, overMv, construction, widthIn) {
  const screening = (arrangement, clause, code, message) => ({
    ...base,
    status: 'screening',
    evaluable: false,
    arrangement,
    clause,
    tableColumn: null,
    used: {
      cableDiameterIn: normalizedCables.reduce((sum, cable) => sum + (cable.diameterIn ?? 0) * cable.quantity, 0),
    },
    allowable: {},
    utilizationPercent: null,
    marginPercent: null,
    issues: [makeIssue(code, 'warning', message)],
  });

  const lowerRated = normalizedCables.filter(cable => !((cable.voltageRatingV ?? 0) > TRAY_FILL_MV_THRESHOLD_V));
  if (lowerRated.length) {
    return screening(
      'mixed-voltage-ratings',
      '392.20(B)',
      'TRAY-FILL-MIXED-VOLTAGE',
      `Cables rated over 2000 V (${overMv.map(cable => cable.id).join(', ')}) share this tray section with cables rated 2000 V or less or with no voltage rating (${lowerRated.map(cable => cable.id).join(', ')}). 392.22(C) and the 392.22(A) tables each cover one voltage class, and 392.20(B) limits mixing classes without a fixed barrier or Type MC construction; separate them into barrier compartments or confirm the ratings. No selected Article 392 pass is reported.`
    );
  }
  if (isChannelTrayConstruction(construction)) {
    return screening(
      'over-2000V-channel',
      '392.22(C)',
      'TRAY-FILL-MV-CHANNEL-OUT-OF-SCOPE',
      `Cables rated over 2000 V in a channel tray are outside this evaluator; the 392.22(A)(5)/(A)(6) channel tables cover cables rated 2000 V or less. No selected Article 392 pass is reported. Affected: ${overMv.map(cable => cable.id).join(', ')}.`
    );
  }

  const cableDiameterIn = normalizedCables.reduce((sum, cable) => sum + (cable.diameterIn ?? 0) * cable.quantity, 0);
  const widthLimitIn = widthIn ?? 0;
  return finishResult(base, {
    arrangement: 'over-2000V-single-layer',
    clause: '392.22(C)',
    tableColumn: null,
    used: { cableDiameterIn },
    allowable: { cableDiameterIn: widthLimitIn },
    ratios: [cableDiameterIn / widthLimitIn],
    issues: [makeIssue(
      'TRAY-FILL-MV-SINGLE-LAYER',
      'info',
      '392.22(C) also requires cables rated over 2000 V to lie in a single layer. Where single conductors are triplexed, quadruplexed, or bound in circuit groups, the sum counts each single conductor\'s diameter; enter those conductors individually rather than as one assembly diameter.'
    )],
  });
}

/**
 * Evaluate one tray cross-section using selected NEC 2023 Article 392 rules.
 * Areas and diameters are in square inches and inches respectively.
 */
/**
 * @param {import('../types/project').Tray} [tray]
 * @param {import('../types/project').Cable[]} [cables]
 * @returns {import('../types/project').TrayFillResult}
 */
export function evaluateTrayFill(tray = {}, cables = []) {
  const construction = normalizeTrayConstruction(
    tray.tray_type ?? tray.trayType ?? tray.construction ?? tray.type
  );
  const widthIn = trayInsideWidthIn(tray);
  const depthIn = trayUsableDepthIn(tray);
  const rows = Array.isArray(cables) ? cables.filter(cable => cable && typeof cable === 'object') : [];
  /** @type {any[]} */
  const issues = [];
  const missingInputs = [];
  const normalizedCables = [];

  if (!construction) missingInputs.push('tray construction (ladder/ventilated trough/wire-mesh, solid-bottom, ventilated channel, or solid channel)');
  if (!widthIn) missingInputs.push('tray inside width');
  if (!rows.length) missingInputs.push('assigned cables');

  for (const cable of rows) {
    const id = cableId(cable);
    const conductorCount = cableConductorCount(cable);
    const areaPerCableIn2 = cableAreaIn2(cable);
    const quantity = physicalCableCount(cable);
    const size = cableConductorSize(cable);
    const fourOOrLarger = isFourOOrLarger(size);

    if (!conductorCount) missingInputs.push(`${id}: conductor count`);
    if (!areaPerCableIn2) missingInputs.push(`${id}: cable outside diameter or cross-sectional area`);
    // The 4/0 boundary only matters for the 392.22(A)(1)/(A)(3) area tables;
    // channel tables and 392.22(C) do not split by conductor size.
    const sizeMatters = !isChannelTrayConstruction(construction)
      && !((cableVoltageRatingV(cable) ?? 0) > TRAY_FILL_MV_THRESHOLD_V);
    if (sizeMatters && conductorCount && conductorCount > 1 && fourOOrLarger === null && !isControlOrSignal(cable)) {
      missingInputs.push(`${id}: recognizable conductor size`);
    }

    normalizedCables.push({
      source: cable,
      id,
      conductorCount,
      areaPerCableIn2,
      totalAreaIn2: areaPerCableIn2 ? areaPerCableIn2 * quantity : null,
      diameterIn: areaPerCableIn2 ? 2 * Math.sqrt(areaPerCableIn2 / Math.PI) : null,
      quantity,
      size,
      fourOOrLarger,
      controlOrSignal: isControlOrSignal(cable),
      voltageRatingV: cableVoltageRatingV(cable),
    });
  }

  const base = {
    trayId: trayId(tray),
    basis: NEC_2023_TRAY_FILL_BASIS,
    construction,
    widthIn,
    depthIn,
    cableCount: normalizedCables.reduce((sum, cable) => sum + cable.quantity, 0),
    missingInputs: [...new Set(missingInputs)],
  };

  if (base.missingInputs.length) {
    return {
      ...base,
      status: 'incomplete',
      evaluable: false,
      arrangement: 'unresolved',
      clause: NEC_2023_TRAY_FILL_BASIS.article,
      tableColumn: null,
      used: {},
      allowable: {},
      utilizationPercent: null,
      marginPercent: null,
      issues: [makeIssue(
        'TRAY-FILL-MISSING-INPUT',
        'warning',
        `Article 392 fill cannot be evaluated: ${base.missingInputs.join('; ')}.`
      )],
    };
  }

  const overMv = normalizedCables.filter(cable => (cable.voltageRatingV ?? 0) > TRAY_FILL_MV_THRESHOLD_V);
  if (overMv.length) return evaluateOver2000V(base, normalizedCables, overMv, construction, widthIn);

  const singleConductors = normalizedCables.filter(cable => cable.conductorCount === 1);
  if (singleConductors.length) {
    return {
      ...base,
      status: 'screening',
      evaluable: false,
      arrangement: 'contains-single-conductor-cables',
      clause: '392.22(B)',
      tableColumn: null,
      used: {
        cableAreaIn2: normalizedCables.reduce((sum, cable) => sum + (cable.totalAreaIn2 ?? 0), 0),
      },
      allowable: {},
      utilizationPercent: null,
      marginPercent: null,
      issues: [makeIssue(
        'TRAY-FILL-SINGLE-CONDUCTOR-OUT-OF-SCOPE',
        'warning',
        `Single-conductor cable arrangement requires the applicable 392.22(B) size, grouping, and tray-construction rule; no selected Article 392 pass is reported. Affected: ${singleConductors.map(cable => cable.id).join(', ')}.`
      )],
    };
  }

  if (isChannelTrayConstruction(construction)) return evaluateChannelTray(base, normalizedCables, construction, widthIn);

  const allControlSignal = normalizedCables.every(cable => cable.controlOrSignal);
  if (allControlSignal) {
    if (!depthIn) {
      return {
        ...base,
        status: 'incomplete',
        evaluable: false,
        arrangement: 'control-signal-only',
        clause: construction === 'solid' ? '392.22(A)(4)' : '392.22(A)(2)',
        tableColumn: null,
        used: {},
        allowable: {},
        utilizationPercent: null,
        marginPercent: null,
        missingInputs: [...base.missingInputs, 'tray usable inside depth'],
        issues: [makeIssue('TRAY-FILL-MISSING-DEPTH', 'warning', 'Control/signal-only fill requires tray usable inside depth.')],
      };
    }
    const depthBasisIn = Math.min(depthIn, 6);
    const limitFraction = construction === 'solid' ? 0.40 : 0.50;
    const cableAreaIn2 = normalizedCables.reduce((sum, cable) => sum + (cable.totalAreaIn2 ?? 0), 0);
    const allowableAreaIn2 = (widthIn ?? 0) * depthBasisIn * limitFraction;
    return finishResult(base, {
      arrangement: 'control-signal-only',
      clause: construction === 'solid' ? '392.22(A)(4)' : '392.22(A)(2)',
      tableColumn: null,
      used: { cableAreaIn2, depthBasisIn },
      allowable: { cableAreaIn2: allowableAreaIn2, limitPercent: limitFraction * 100 },
      ratios: [cableAreaIn2 / allowableAreaIn2],
      issues,
    });
  }

  const tableAreaIn2 = table39222AllowableArea(widthIn, construction);
  if (!tableAreaIn2) {
    return {
      ...base,
      status: 'incomplete',
      evaluable: false,
      arrangement: 'multiconductor-power-or-mixed',
      clause: construction === 'solid' ? '392.22(A)(3)' : '392.22(A)(1)',
      tableColumn: null,
      used: {},
      allowable: {},
      utilizationPercent: null,
      marginPercent: null,
      missingInputs: [...base.missingInputs, `listed Table 392.22(A)(1) tray width (received ${widthIn} in)`],
      issues: [makeIssue(
        'TRAY-FILL-UNLISTED-WIDTH',
        'warning',
        `${widthIn} in is not represented in the edition-pinned lookup. Verify the exact listed tray width or governing manufacturer/AHJ basis; interpolation is not performed.`
      )],
    };
  }

  const large = normalizedCables.filter(cable => cable.fourOOrLarger);
  const small = normalizedCables.filter(cable => !cable.fourOOrLarger);
  const largeDiameterIn = large.reduce((sum, cable) => sum + (cable.diameterIn ?? 0) * cable.quantity, 0);
  const smallCableAreaIn2 = small.reduce((sum, cable) => sum + (cable.totalAreaIn2 ?? 0), 0);
  const largeDiameterLimitIn = (widthIn ?? 0) * (construction === 'solid' ? 0.90 : 1.00);
  const clauseRoot = construction === 'solid' ? '392.22(A)(3)' : '392.22(A)(1)';

  if (large.length && !small.length) {
    return finishResult(base, {
      arrangement: 'all-4/0-or-larger',
      clause: `${clauseRoot}(a)`,
      tableColumn: null,
      used: { largeCableDiameterIn: largeDiameterIn },
      allowable: { largeCableDiameterIn: largeDiameterLimitIn },
      ratios: [largeDiameterIn / largeDiameterLimitIn],
      issues,
    });
  }

  if (!large.length) {
    return finishResult(base, {
      arrangement: 'all-smaller-than-4/0',
      clause: `${clauseRoot}(b)`,
      tableColumn: construction === 'solid' ? 3 : 1,
      used: { smallCableAreaIn2 },
      allowable: { smallCableAreaIn2: tableAreaIn2 },
      ratios: [smallCableAreaIn2 / tableAreaIn2],
      issues,
    });
  }

  const diameterPenalty = construction === 'solid' ? largeDiameterIn : 1.2 * largeDiameterIn;
  const allowableSmallAreaIn2 = Math.max(0, tableAreaIn2 - diameterPenalty);
  return finishResult(base, {
    arrangement: 'mixed-4/0-boundary',
    clause: `${clauseRoot}(c)`,
    tableColumn: construction === 'solid' ? 4 : 2,
    used: { largeCableDiameterIn: largeDiameterIn, smallCableAreaIn2 },
    allowable: {
      largeCableDiameterIn: largeDiameterLimitIn,
      smallCableAreaIn2: allowableSmallAreaIn2,
      baseTableAreaIn2: tableAreaIn2,
      diameterPenaltyIn2: diameterPenalty,
    },
    ratios: [
      largeDiameterIn / largeDiameterLimitIn,
      allowableSmallAreaIn2 > 0 ? smallCableAreaIn2 / allowableSmallAreaIn2 : Infinity,
    ],
    issues,
  });
}

export function summarizeTrayFillResult(result = {}) {
  if (result.status === 'pass') {
    return `${result.utilizationPercent.toFixed(1)}% of the selected ${result.clause} allowance; ${result.marginPercent.toFixed(1)}% margin.`;
  }
  if (result.status === 'fail') {
    return `${result.utilizationPercent.toFixed(1)}% of the selected ${result.clause} allowance; exceeds by ${Math.abs(result.marginPercent).toFixed(1)}%.`;
  }
  return result.issues?.[0]?.message || 'Tray fill evidence is incomplete.';
}

/**
 * Cables that lie in a tray: assigned in the Cable Schedule (route_preference, raceway or raceway_ids), or put
 * there by Optimal Route. Without the routes, an auto-routed project had empty trays in every structural check.
 */
export function cablesAssignedToTray(tray = {}, cables = []) {
  const id = trayId(tray).toLowerCase();
  if (!id) return [];
  return (Array.isArray(cables) ? cables : []).filter(cable => {
    const assigned = [
      ...extractRacewayIds(cable),
      ...String(cable?.route_preference ?? '').split(/[,;|>\n]+/).map(value => value.trim()).filter(Boolean),
    ];
    return cableRacewayPlaces(cable, assigned).ids.some(place => place.toLowerCase() === id);
  });
}

/** Number of physical compartments (barrier-separated slots) in a tray record. */
export function traySlotCount(tray = {}) {
  const parsed = Number.parseInt(String(tray.num_slots ?? tray.numSlots ?? ''), 10);
  return Number.isInteger(parsed) && parsed > 1 ? parsed : 1;
}

/** Slot index -> label map from a tray's `slot_groups` (object, JSON text, or Map). */
export function traySlotGroups(tray = {}, numSlots = traySlotCount(tray)) {
  let raw = tray.slot_groups ?? tray.slotGroups ?? null;
  if (typeof raw === 'string') {
    try { raw = JSON.parse(raw); } catch { raw = null; }
  }
  const entries = raw instanceof Map
    ? [...raw.entries()]
    : (raw && typeof raw === 'object' && !Array.isArray(raw) ? Object.entries(raw) : []);
  const labels = new Map();
  entries.forEach(([slotKey, group]) => {
    const index = Number.parseInt(String(slotKey), 10);
    const label = text(group);
    if (Number.isInteger(index) && index >= 0 && index < numSlots && label && !labels.has(index)) labels.set(index, label);
  });
  return labels;
}

function parseSlotIndex(value) {
  if (value === undefined || value === null || value === '') return null;
  const parsed = Number.parseInt(String(value), 10);
  return Number.isInteger(parsed) ? parsed : null;
}

/**
 * Zero-based compartment for a cable in a multi-compartment tray, or null when
 * it cannot be resolved. Resolution order: an explicit slot index; the cable's
 * group matched against the tray's slot_groups labels; then the cable zone,
 * which the Tray Fill page uses as the one-based compartment number.
 */
export function resolveCableCompartment(cable = {}, numSlots = 1, slotGroups = new Map()) {
  if (numSlots <= 1) return 0;
  const inRange = index => (Number.isInteger(index) && index >= 0 && index < numSlots ? index : null);
  const explicit = inRange(parseSlotIndex(cable.slot_index ?? cable.slotIndex ?? cable.tray_slot));
  if (explicit !== null) return explicit;
  const group = cableGroupKey(cable.allowed_cable_group ?? cable.cable_group);
  if (group) {
    for (const [index, label] of slotGroups) {
      if (cableGroupKey(label) === group) return index;
    }
  }
  const zone = parseSlotIndex(cable.zone ?? cable.cable_zone);
  return zone === null ? null : inRange(zone - 1);
}

/**
 * Evaluate a tray with NEC 392.22(A), splitting barrier-separated compartments
 * (`num_slots` > 1) into equal-width sections and reporting the governing
 * compartment. Single-compartment trays return evaluateTrayFill() unchanged.
 * Cables that cannot be placed in a compartment make the result incomplete —
 * a whole-tray average is never substituted.
 */
/**
 * @param {import('../types/project').Tray} [tray]
 * @param {import('../types/project').Cable[]} [cables]
 * @returns {import('../types/project').TrayFillResult}
 */
export function evaluateTrayFillWithCompartments(tray = {}, cables = []) {
  const numSlots = traySlotCount(tray);
  if (numSlots <= 1) return evaluateTrayFill(tray, cables);

  const rows = Array.isArray(cables) ? cables.filter(cable => cable && typeof cable === 'object') : [];
  const slotGroups = traySlotGroups(tray, numSlots);
  const fullWidthIn = trayInsideWidthIn(tray);
  const compartmentWidthIn = fullWidthIn ? fullWidthIn / numSlots : null;
  const byCompartment = Array.from({ length: numSlots }, () => /** @type {any[]} */ ([]));
  const unresolved = [];
  rows.forEach(cable => {
    const index = resolveCableCompartment(cable, numSlots, slotGroups);
    if (index === null) unresolved.push(cableId(cable));
    else byCompartment[index].push(cable);
  });

  const compartments = byCompartment
    .map((compartmentCables, index) => {
      if (!compartmentCables.length) return null;
      const label = slotGroups.get(index) || `Compartment ${index + 1}`;
      const result = evaluateTrayFill({
        ...tray,
        tray_id: `${trayId(tray)} (${label})`,
        inside_width: compartmentWidthIn,
        width: compartmentWidthIn,
        num_slots: 1,
      }, compartmentCables);
      return { index, label, widthIn: compartmentWidthIn, cableCount: compartmentCables.length, result };
    })
    .filter(entry => entry !== null);

  const failing = compartments.filter(entry => entry.result.status === 'fail');
  const incomplete = compartments.filter(entry => entry.result.evaluable !== true);
  const evaluated = compartments.filter(entry => entry.result.evaluable === true);
  const byUtilization = (a, b) => (b.result.utilizationPercent ?? -1) - (a.result.utilizationPercent ?? -1);
  const governing = (failing.length ? failing : evaluated).slice().sort(byUtilization)[0] || compartments[0] || null;
  const shared = {
    trayId: trayId(tray),
    widthIn: fullWidthIn,
    compartmented: true,
    compartmentCount: numSlots,
    compartments,
    unresolvedCables: unresolved,
    governingCompartment: governing ? governing.label : null,
  };

  if (!rows.length || unresolved.length || (!failing.length && incomplete.length)) {
    const issues = [];
    if (!rows.length) {
      issues.push(makeIssue('TRAY-FILL-MISSING-INPUT', 'warning', 'Article 392 fill cannot be evaluated: assigned cables.'));
    }
    if (unresolved.length) {
      issues.push(makeIssue(
        'TRAY-FILL-UNASSIGNED-COMPARTMENT',
        'warning',
        `Compartmented tray fill is incomplete: ${unresolved.length} cable(s) are not assigned to one of the ${numSlots} compartments (${unresolved.join(', ')}). Set the cable zone, slot index, or a cable group matching the tray's slot groups.`
      ));
    }
    incomplete.forEach(entry => {
      (entry.result.issues || []).forEach(issue => issues.push({ ...issue, message: `${entry.label}: ${issue.message}` }));
    });
    // Same base fields evaluateTrayFill() returns, so consumers never see a thinner shape.
    const base = {
      trayId: trayId(tray),
      basis: NEC_2023_TRAY_FILL_BASIS,
      construction: normalizeTrayConstruction(tray.tray_type ?? tray.trayType ?? tray.construction ?? tray.type),
      depthIn: trayUsableDepthIn(tray),
      cableCount: rows.reduce((sum, cable) => sum + physicalCableCount(cable), 0),
      arrangement: 'unresolved',
      clause: NEC_2023_TRAY_FILL_BASIS.article,
      tableColumn: null,
      used: {},
      allowable: {},
    };
    const missingInputs = [
      ...(!rows.length ? ['assigned cables'] : []),
      ...unresolved.map(id => `${id}: compartment assignment`),
      ...incomplete.flatMap(entry => (entry.result.missingInputs || []).map(input => `${entry.label}: ${input}`)),
    ];
    return {
      ...base,
      ...(governing ? governing.result : {}),
      ...shared,
      status: 'incomplete',
      evaluable: false,
      utilizationPercent: null,
      marginPercent: null,
      missingInputs: [...new Set(missingInputs)],
      issues,
    };
  }

  return {
    ...governing?.result,
    ...shared,
    issues: compartments.flatMap(entry => (entry.result.issues || []).map(issue => ({ ...issue, message: `${entry.label}: ${issue.message}` }))),
  };
}

/**
 * Evaluate every tray against its assigned cables with the NEC 392.22(A) method,
 * per compartment for barrier-separated trays.
 * @returns {Array<{ tray: object, assigned: object[], result: object }>}
 */
export function evaluateProjectTrayFill(trays = [], cables = []) {
  return (Array.isArray(trays) ? trays : []).map(tray => {
    const assigned = cablesAssignedToTray(tray, cables);
    return { tray, assigned, result: evaluateTrayFillWithCompartments(tray, assigned) };
  });
}
