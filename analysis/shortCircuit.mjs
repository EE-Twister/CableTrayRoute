// @ts-check
import { getOneLine, getItem, getCables } from '../dataStore.mjs';
import { scaleCurve } from './tccUtils.js';
import { isFiniteNumber } from '../utils/finiteNumber.mjs';

/** @typedef {{ cMode?: string, lvTolerancePct?: number }} IecCorrections */
/** @typedef {{ resolve: (connection: any, upstream: any, downstream: any) => any, segment: (comp: any) => any }} CableResolver */
import { resolveCtForComponent } from './ctMetadata.mjs';
import { resolvePtVtForComponent } from './ptVtMetadata.mjs';
import { calculateTransformerImpedance } from '../utils/transformerImpedance.js';
import { resolveGeneratorRating } from '../utils/generatorRating.mjs';
import { computeImpedanceFromPerKm, lengthToKilometers } from '../utils/cableImpedance.js';
import { table9Impedance } from '../src/necTable9.mjs';
import {
  computeIEC60909Bus,
  computeDoubleLineGroundCurrents,
  motorBreakingCurrent,
  cFactor as iecCFactor,
  generatorCorrectionKG,
  transformerCorrectionKT,
  xrFromImpedance
} from './iec60909.mjs';
import { ibrFaultContribution, IBR_DEFAULTS } from './ibrModeling.mjs';
import { solveShortCircuitNetwork } from './shortCircuitNetwork.mjs';
import { createFaultCurrentSplit } from './faultCurrentSplit.mjs';
import { explicitSwitchState, isSwitchOpen } from './switchState.mjs';
import { solveZeroSequenceNetwork } from './zeroSequenceNetwork.mjs';
import { joinSheetLinks } from './sheetLinkJoin.mjs';
import { splitAtWindings, windingResult } from './transformerFaultSides.mjs';

// Basic complex math utilities
function add(a, b) {
  return { r: (a.r || 0) + (b.r || 0), x: (a.x || 0) + (b.x || 0) };
}
function mag(z) {
  return Math.sqrt((z.r || 0) ** 2 + (z.x || 0) ** 2) || 1e-6;
}
function mult(a, b) {
  return { r: a.r * b.r - a.x * b.x, x: a.r * b.x + a.x * b.r };
}
function div(a, b) {
  const denom = (b.r || 0) ** 2 + (b.x || 0) ** 2 || 1e-6;
  return { r: (a.r * b.r + a.x * b.x) / denom, x: (a.x * b.r - a.r * b.x) / denom };
}
function parallel(a, b) {
  return div(mult(a, b), add(a, b));
}

function toImpedance(value) {
  if (!value || typeof value !== 'object') return { r: 0, x: 0 };
  const r = Number(value.r);
  const x = Number(value.x);
  return {
    r: isFiniteNumber(r) ? r : 0,
    x: isFiniteNumber(x) ? x : 0
  };
}

function deriveLinearSegmentImpedance(comp) {
  if (!comp || typeof comp !== 'object') return null;
  const containers = [comp, comp.props, comp.props?.cable, comp.parameters, comp.cable].filter(v => v && typeof v === 'object');
  let lengthFt = null;
  let lengthForPerKm = null;
  let lengthUnit = null;
  let rPerKft = null;
  let xPerKft = null;
  let rPerKm = null;
  let xPerKm = null;
  for (const container of containers) {
    if (lengthFt === null) {
      const val = Number(container.length_ft ?? container.lengthFt);
      if (isFiniteNumber(val) && val > 0) lengthFt = val;
    }
    if (lengthForPerKm === null) {
      const ft = Number(container.length_ft ?? container.lengthFt);
      const meters = Number(container.length_m ?? container.lengthMeters);
      const km = Number(container.length_km ?? container.lengthKilometers);
      const generic = Number(container.length);
      if (isFiniteNumber(km) && km > 0) {
        lengthForPerKm = km;
        lengthUnit = 'km';
      } else if (isFiniteNumber(meters) && meters > 0) {
        lengthForPerKm = meters;
        lengthUnit = 'm';
      } else if (isFiniteNumber(ft) && ft > 0) {
        lengthForPerKm = ft;
        lengthUnit = 'ft';
      } else if (isFiniteNumber(generic) && generic > 0) {
        lengthForPerKm = generic;
        lengthUnit = container.length_unit || container.lengthUnit || container.unit || 'ft';
      }
    }
    if (rPerKft === null) {
      const val = Number(container.r_ohm_per_kft);
      if (isFiniteNumber(val) && val >= 0) rPerKft = val;
    }
    if (xPerKft === null) {
      const val = Number(container.x_ohm_per_kft);
      if (isFiniteNumber(val) && val >= 0) xPerKft = val;
    }
    if (rPerKm === null) {
      const val = Number(container.r_ohm_per_km ?? container.resistance_per_km);
      if (isFiniteNumber(val) && val >= 0) rPerKm = val;
    }
    if (xPerKm === null) {
      const val = Number(container.x_ohm_per_km ?? container.reactance_per_km);
      if (isFiniteNumber(val) && val >= 0) xPerKm = val;
    }
  }
  if (isFiniteNumber(lengthFt) && isFiniteNumber(rPerKft) && isFiniteNumber(xPerKft)) {
    return {
      r: (rPerKft * lengthFt) / 1000,
      x: (xPerKft * lengthFt) / 1000
    };
  }
  if (isFiniteNumber(lengthForPerKm) && (isFiniteNumber(rPerKm) || isFiniteNumber(xPerKm))) {
    const derived = computeImpedanceFromPerKm({
      resistancePerKm: rPerKm,
      reactancePerKm: xPerKm,
      length: lengthForPerKm,
      unit: lengthUnit
    });
    if (derived) {
      return {
        r: isFiniteNumber(Number(derived.r)) ? Number(derived.r) : 0,
        x: isFiniteNumber(Number(derived.x)) ? Number(derived.x) : 0
      };
    }
  }
  return null;
}

/** Ohms stored on a record as a total, zero when there are none. */
function storedImpedance(comp) {
  const directCandidates = [
    comp?.impedance,
    comp?.seriesImpedance,
    comp?.cable?.impedance,
    comp?.cable,
    comp?.props?.impedance,
    comp?.parameters?.impedance
  ];
  for (const candidate of directCandidates) {
    if (!candidate || typeof candidate !== 'object') continue;
    const normalized = toImpedance(candidate);
    if (Math.abs(normalized.r) > 0 || Math.abs(normalized.x) > 0) return normalized;
  }
  return { r: 0, x: 0 };
}

function extractComponentImpedance(comp) {
  const stored = storedImpedance(comp);
  if (hasImpedance(stored)) return stored;
  return toImpedance(deriveLinearSegmentImpedance(comp));
}

/** Drawn conductors: their impedance comes from the cable resolver, not from one field. @param {any} comp */
function isConductorSegment(comp) {
  return [comp?.type, comp?.subtype].some(value => ['cable', 'busway', 'feeder'].includes(`${value || ''}`.trim().toLowerCase()));
}

/**
 * Motors, their starters and drives, and anything else with a horsepower: the property dialog fills their
 * `impedance` with the full-load running impedance.
 * @param {any} comp
 */
function storesRunningImpedance(comp) {
  const type = `${comp?.type || ''}`.trim().toLowerCase();
  const subtype = `${comp?.subtype || ''}`.trim().toLowerCase();
  return ['motor_load', 'motor', 'motor_controller', 'motor_starter'].includes(type)
    || ['motor_load', 'motor', 'vfd', 'soft_starter'].includes(subtype)
    || subtype.includes('starter')
    || Boolean(parseNumeric(pickValue(comp, 'hp') ?? pickValue(comp, 'horsepower')));
}

/**
 * The impedance a component puts in series with the current that flows through it.
 *
 * The One-Line writes a transformer's %Z into its `impedance` field in ohms at the secondary voltage. The
 * winding impedance is already worked out from %Z, so that stored copy is never a second series element.
 * A motor's stored value is what it draws at full load, not something between its terminals and the bus.
 * @param {any} comp
 * @param {CableResolver|null} cableResolver
 */
function seriesOwnImpedance(comp, cableResolver) {
  if (comp?.type === 'transformer' || storesRunningImpedance(comp)) return { r: 0, x: 0 };
  if (cableResolver && isConductorSegment(comp)) return toImpedance(cableResolver.segment(comp).impedance);
  return extractComponentImpedance(comp);
}

function parseNumeric(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'number') {
    return isFiniteNumber(value) ? value : null;
  }
  if (typeof value === 'string') {
    const match = value.replace(/[,\s]+/g, ' ').match(/[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?/);
    if (!match) return null;
    const num = Number.parseFloat(match[0]);
    return isFiniteNumber(num) ? num : null;
  }
  return null;
}

/**
 * Fields whose names say they hold kilovolts (kV, baseKV, rated_kv, kv_primary,
 * output_voltage_kv, prefault_voltage ...). Every other voltage field (volts,
 * voltage, volts_primary, primary_voltage ...) holds volts.
 * @param {string | undefined} key
 */
function isKVField(key) {
  if (!key) return false;
  return /kv/i.test(key) || key === 'prefault_voltage' || key === 'source_voltage_base';
}

/**
 * Convert a stored voltage to kV.
 *
 * With a field name, the name decides the unit: kV fields are taken as kV up to
 * 1,500 (no AC system runs above 1,200 kV, so a larger number is volts typed into a
 * kV field), and volts fields are divided by 1,000 except values of 100 or less, which
 * older projects stored in kV. Without a field name the old guess is kept: above 100 is
 * volts. A string with an explicit "kV" unit is always kV.
 *
 * @param {unknown} value
 * @param {string} [key] the field the value came from
 */
function toKV(value, key) {
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    // Cheap pre-check avoids running the backtracking-prone regex on long
    // non-kV strings (e.g. a 5000-digit label), which is a DoS vector.
    if (normalized.includes('kv')) {
      const kvMatch = normalized.match(/([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)\s*k\s*v\b/);
      if (kvMatch) {
        const num = Number.parseFloat(kvMatch[1]);
        return isFiniteNumber(num) ? num : null;
      }
    }
  }
  const num = parseNumeric(value);
  if (num === null) return null;
  if (key && isKVField(key)) return num > 1500 ? num / 1000 : num;
  return num > 100 ? num / 1000 : num;
}

/**
 * The first of `keys` on the component that parses as a voltage, converted to kV by
 * that field's own unit.
 * @param {any} comp
 * @param {string[]} keys
 */
function pickKV(comp, keys) {
  for (const key of keys) {
    const value = pickValue(comp, key);
    if (value === undefined || value === null || value === '') continue;
    const kv = toKV(value, key);
    if (kv !== null) return kv;
  }
  return null;
}

function pickValue(comp, key) {
  if (!key) return undefined;
  if (comp && Object.prototype.hasOwnProperty.call(comp, key)) return comp[key];
  if (comp?.props && typeof comp.props === 'object' && Object.prototype.hasOwnProperty.call(comp.props, key)) {
    return comp.props[key];
  }
  return undefined;
}

const isNodeRuntime = typeof process !== 'undefined' && Boolean(process.versions?.node);
let nodeProtectiveDeviceCatalog = [];
if (isNodeRuntime) {
  const calculationCatalogPath = '../data/' + 'protectiveDeviceCalculations.mjs';
  const calculationCatalogModule = await import(calculationCatalogPath);
  nodeProtectiveDeviceCatalog = Array.isArray(calculationCatalogModule.default)
    ? calculationCatalogModule.default
    : [];
}

function hasNonFiniteImpedance(value) {
  if (!value || typeof value !== 'object') return false;
  const hasCoordinate = Object.prototype.hasOwnProperty.call(value, 'r')
    || Object.prototype.hasOwnProperty.call(value, 'x');
  if (!hasCoordinate) return false;
  const coordinateIsNumeric = coordinate => coordinate !== null
    && coordinate !== undefined
    && coordinate !== ''
    && typeof coordinate !== 'boolean'
    && isFiniteNumber(Number(coordinate));
  return !coordinateIsNumeric(value.r) || !coordinateIsNumeric(value.x);
}

function hasInvalidImpedanceField(record, key) {
  if (!record || typeof record !== 'object' || !Object.prototype.hasOwnProperty.call(record, key)) return false;
  const value = record[key];
  return !value || typeof value !== 'object'
    || !Object.prototype.hasOwnProperty.call(value, 'r')
    || !Object.prototype.hasOwnProperty.call(value, 'x')
    || hasNonFiniteImpedance(value);
}

export const defaultProtectiveDeviceCatalog = nodeProtectiveDeviceCatalog;
const DEFAULT_TCC_SETTINGS = { devices: [], settings: {}, componentOverrides: {} };
const DEFAULT_LET_THROUGH_WINDOW = 0.008;

const fallbackTypes = new Set(['motor_load', 'static_load', 'load', 'panel', 'equipment', 'bus', 'cable', 'busway', 'mcc']);
const protectionTypes = new Set(['breaker', 'fuse', 'recloser', 'relay', 'contactor', 'switch', 'protective_device']);
const upstreamCandidateTypes = new Set([
  'transformer',
  'panel',
  'equipment',
  'bus',
  'utility_source',
  'generator',
  'pv_inverter',
  'ups',
  'mcc',
  'feeder'
]);

const transformerVoltageKeyMap = {
  two_winding: ['volts_primary', 'volts_secondary'],
  auto_transformer: ['volts_primary', 'volts_secondary'],
  grounding_transformer: ['volts_primary', 'volts_secondary'],
  three_winding: ['volts_hv', 'volts_lv', 'volts_tv']
};

const transformerKvaKeyMap = {
  two_winding: ['kva', 'kva'],
  auto_transformer: ['kva', 'kva'],
  grounding_transformer: ['kva', 'kva'],
  three_winding: ['kva_hv', 'kva_lv', 'kva_tv']
};

const transformerPercentKeyMap = {
  two_winding: ['percent_z', 'percent_z'],
  auto_transformer: ['percent_z', 'percent_z'],
  grounding_transformer: ['percent_z', 'percent_z'],
  three_winding: ['z_hv_lv_percent', 'z_hv_lv_percent', 'z_hv_tv_percent']
};

function normalizePortIndex(port) {
  const idx = Number(port);
  return isFiniteNumber(idx) ? idx : 0;
}

function isSourceComponent(comp) {
  const type = `${comp?.type || ''}`.trim().toLowerCase();
  const subtype = `${comp?.subtype || ''}`.trim().toLowerCase();
  return ['utility_source', 'generator', 'pv_inverter', 'ups'].includes(type)
    || ['utility_source', 'generator', 'pv_inverter', 'ups'].includes(subtype);
}

function hasImpedance(value) {
  const impedance = toImpedance(value);
  return Math.abs(impedance.r) >= 1e-9 || Math.abs(impedance.x) >= 1e-9;
}

function normalizedIdentity(value) {
  return `${value ?? ''}`.trim().toLowerCase();
}

function firstIdentity(record, fields) {
  for (const field of fields) {
    const value = record?.[field];
    if (`${value ?? ''}`.trim()) return `${value}`.trim();
  }
  return '';
}

function componentIdentity(component) {
  return firstIdentity(component, ['equipmentRef', 'loadRef', 'panelRef', 'ref', 'label', 'tag', 'name', 'id'])
    || firstIdentity(component?.props, ['tag', 'name', 'id']);
}

function cableIdentity(cable) {
  return firstIdentity(cable, ['tag', 'cable_tag', 'cableTag', 'cable_id', 'cableId', 'name', 'id']);
}

function cableEndpoint(cable, side) {
  const fields = side === 'from'
    ? ['from_tag', 'fromTag', 'from', 'source', 'source_tag', 'sourceTag']
    : ['to_tag', 'toTag', 'to', 'destination', 'destination_tag', 'destinationTag'];
  return firstIdentity(cable, fields);
}

function positiveNumber(value) {
  const number = Number(value);
  return isFiniteNumber(number) && number > 0 ? number : null;
}

const SIZE_FIELDS = ['conductor_size', 'conductorSize', 'size_awg_kcmil', 'size'];
const MATERIAL_FIELDS = ['conductor_material', 'conductorMaterial', 'material'];
const RACEWAY_FIELDS = ['conduit_material', 'conduitMaterial', 'raceway_material', 'racewayMaterial', 'conduit_type'];
const PARALLEL_FIELDS = ['parallel_count', 'parallel_runs', 'parallel_sets', 'parallelSets', 'parallels', 'parallel'];

/** @param {any} record @param {string[]} fields @returns {number | null} */
function firstPositive(record, fields) {
  for (const field of fields) {
    const value = positiveNumber(record?.[field]);
    if (value) return value;
  }
  return null;
}

/** Length of one cable record in feet; a plain `length` is feet unless the record names a unit. */
function cableLengthFt(record) {
  const feet = firstPositive(record, ['length_ft', 'lengthFt']);
  if (feet) return feet;
  const km = firstPositive(record, ['length_km', 'lengthKilometers'])
    ?? lengthToKilometers(firstPositive(record, ['length_m', 'lengthMeters']), 'm')
    ?? lengthToKilometers(positiveNumber(record?.length), record?.length_unit || record?.lengthUnit || record?.unit || 'ft');
  return km ? km / 0.0003048 : null;
}

/**
 * The cable chooser stores its ohm-per-km values times the length as a total. That copy goes stale when the
 * length changes, and older ones took feet for inches, so a total in the same R to X proportion as the
 * per-length values is that product and not a separate entry.
 */
function isStoredProduct(stored, perLength) {
  const cross = Math.abs(stored.r * perLength.x - stored.x * perLength.r);
  return cross <= 0.01 * mag(stored) * mag(perLength);
}

/**
 * Impedance of one cable record: ohms entered as a total, else ohms per length, else NEC Table 9 by size and
 * material. Per-length and Table 9 values are for one set, so parallel sets divide them.
 * @param {any} cable
 * @param {string} [where] where the inputs are entered, for the messages
 */
function scheduledCableImpedance(cable, where = 'in the Cable Schedule') {
  const tag = cableIdentity(cable) || 'Cable Schedule row';
  const parallelCount = firstPositive(cable, PARALLEL_FIELDS) || 1;
  const lengthFt = cableLengthFt(cable);
  const stored = storedImpedance(cable);
  const oneSet = toImpedance(deriveLinearSegmentImpedance(cable));
  if (hasImpedance(stored) && !(hasImpedance(oneSet) && isStoredProduct(stored, oneSet))) {
    return {
      impedance: stored,
      method: 'schedule-explicit',
      requiredInputs: [],
      assumptions: parallelCount > 1 ? [`${tag}: the entered R and X are taken as the total for all ${parallelCount} parallel sets.`] : [],
      parallelCount
    };
  }
  if (hasImpedance(oneSet)) {
    return {
      impedance: scaleImpedance(oneSet, 1 / parallelCount),
      method: 'ohms-per-length',
      requiredInputs: [],
      assumptions: [],
      lengthFt,
      parallelCount
    };
  }

  const size = firstIdentity(cable, SIZE_FIELDS);
  const material = firstIdentity(cable, MATERIAL_FIELDS);
  const racewayMaterial = firstIdentity(cable, RACEWAY_FIELDS);
  const requiredInputs = [];
  const assumptions = [];

  if (!size) requiredInputs.push(`${tag}: provide conductor size ${where}.`);
  if (!material) requiredInputs.push(`${tag}: provide conductor material ${where}.`);
  if (!lengthFt) requiredInputs.push(`${tag}: provide a positive cable length ${where}.`);
  if (!racewayMaterial) assumptions.push(`${tag}: raceway material is missing; NEC Table 9 nonmagnetic-raceway values were used.`);
  if (requiredInputs.length) {
    return { impedance: null, method: 'schedule-incomplete', requiredInputs, assumptions };
  }

  const perMeter = table9Impedance(size, material, racewayMaterial);
  if (!perMeter) {
    return {
      impedance: null,
      method: 'schedule-unsupported',
      requiredInputs: [`${tag}: conductor size/material is not available in the NEC Table 9 impedance library.`],
      assumptions
    };
  }
  // A missing length returned schedule-incomplete above.
  const lengthMeters = /** @type {number} */ (lengthFt) * 0.3048;
  return {
    impedance: {
      r: (perMeter.R * lengthMeters) / parallelCount,
      x: (perMeter.X * lengthMeters) / parallelCount
    },
    method: 'nec-table-9',
    requiredInputs,
    assumptions,
    lengthFt,
    parallelCount,
    size,
    material,
    racewayMaterial: racewayMaterial || 'Nonmagnetic (assumed)'
  };
}

// Ohms per 1000 ft componentLibrary.json gives a new cable symbol, for its default 500 kcmil. The field does
// not follow the size, so while it still holds these values the conductor size decides.
const LIBRARY_CABLE_OHMS_PER_KFT = Object.freeze({ r: 0.0216, x: 0.015 });

/** @param {any} source */
const withoutBlanks = source => (source && typeof source === 'object'
  ? Object.fromEntries(Object.entries(source).filter(([, value]) => value !== undefined && value !== null && value !== ''))
  : {});

/** @param {any} comp */
const outboundConnection = comp => (comp?.connections || []).find(connection => connection?.target) || null;

/**
 * True when the chooser record's length is the length of the line on the drawing, which the One-Line fills
 * in where nobody typed one.
 */
const hasDrawnLineLength = comp => !comp?.cable?.manual_length && positiveNumber(outboundConnection(comp)?.length) !== null;

/**
 * A drawn cable, busway or feeder as one cable record: what the cable chooser stored on it, then the
 * symbol's own properties. The outgoing connection holds a copy of the chooser's data and only fills gaps.
 */
function drawnCableRecord(comp) {
  const outbound = outboundConnection(comp);
  const chooser = { ...withoutBlanks(outbound?.cable), ...withoutBlanks(comp?.props?.cable), ...withoutBlanks(comp?.cable) };
  const symbol = { ...withoutBlanks(comp?.props), ...withoutBlanks(comp) };
  const size = firstIdentity(chooser, SIZE_FIELDS) || firstIdentity(symbol, SIZE_FIELDS);
  const chooserPerKm = chooser.resistance_per_km ?? chooser.r_ohm_per_km;
  const libraryOhms = Number(symbol.r_ohm_per_kft) === LIBRARY_CABLE_OHMS_PER_KFT.r
    && Number(symbol.x_ohm_per_kft) === LIBRARY_CABLE_OHMS_PER_KFT.x;
  const perLength = chooserPerKm !== undefined || (size && libraryOhms)
    ? { r_ohm_per_km: chooserPerKm ?? symbol.r_ohm_per_km, x_ohm_per_km: chooser.reactance_per_km ?? chooser.x_ohm_per_km ?? symbol.x_ohm_per_km }
    : { r_ohm_per_kft: symbol.r_ohm_per_kft, x_ohm_per_kft: symbol.x_ohm_per_kft, r_ohm_per_km: symbol.r_ohm_per_km ?? symbol.resistance_per_km, x_ohm_per_km: symbol.x_ohm_per_km ?? symbol.reactance_per_km };
  const stored = [storedImpedance(comp), storedImpedance(outbound?.cable), toImpedance(outbound?.impedance)].find(hasImpedance);
  const chooserLength = cableLengthFt(chooser);
  const symbolLength = cableLengthFt({ ...symbol, length: typeof symbol.length === 'object' ? null : symbol.length });
  return withoutBlanks({
    tag: chooser.tag || componentIdentity(comp),
    conductor_size: size,
    conductor_material: firstIdentity(chooser, MATERIAL_FIELDS) || firstIdentity(symbol, MATERIAL_FIELDS),
    raceway_material: firstIdentity(chooser, RACEWAY_FIELDS) || firstIdentity(symbol, RACEWAY_FIELDS),
    length_ft: (hasDrawnLineLength(comp) ? null : chooserLength) ?? symbolLength ?? chooserLength,
    parallel_count: firstPositive(chooser, PARALLEL_FIELDS) ?? firstPositive(symbol, PARALLEL_FIELDS),
    ...perLength,
    impedance: stored
  });
}

/** The conductor details a resolved cable reports with its ohms. */
function segmentDetails(derived) {
  return {
    ...(derived.lengthFt ? { lengthFt: Number(derived.lengthFt.toFixed(3)) } : {}),
    ...(derived.parallelCount ? { parallelCount: derived.parallelCount } : {}),
    ...(derived.size ? { conductorSize: derived.size } : {}),
    ...(derived.material ? { conductorMaterial: derived.material } : {}),
    ...(derived.racewayMaterial ? { racewayMaterial: derived.racewayMaterial } : {})
  };
}

/** @param {any} comp */
const isCableOrBusway = comp => [comp?.type, comp?.subtype].some(value => ['cable', 'busway'].includes(`${value || ''}`.trim().toLowerCase()));

function createCableScheduleResolver(cables = []) {
  const schedule = Array.isArray(cables) ? cables.filter(cable => cable && typeof cable === 'object') : [];
  const byIdentity = new Map();
  schedule.forEach(cable => {
    const identity = normalizedIdentity(cableIdentity(cable));
    if (identity && !byIdentity.has(identity)) byIdentity.set(identity, cable);
  });
  // The One-Line's Cable Record list may link by the row's id, so index those after every tag.
  schedule.forEach(cable => {
    ['ref', 'id', 'cable_id', 'cableId', 'circuitId'].forEach(field => {
      const identity = normalizedIdentity(cable[field]);
      if (identity && !byIdentity.has(identity)) byIdentity.set(identity, cable);
    });
  });

  /** The row a drawn conductor is linked to, or the row the One-Line keeps for it under the same tag. */
  function rowForSegment(comp) {
    const link = firstIdentity(comp?.scheduleLinks, ['cable']) || firstIdentity(comp, ['cableRef', 'cable_ref']);
    if (link) return { link, row: byIdentity.get(normalizedIdentity(link)) || null };
    for (const tag of [comp?.cable?.tag, outboundConnection(comp)?.cable?.tag, comp?.label, comp?.tag, comp?.props?.tag, comp?.id]) {
      const row = byIdentity.get(normalizedIdentity(tag));
      if (row) return { link: '', row };
    }
    return { link: '', row: null };
  }

  /** The row with its gaps filled from the drawing, for a row that mirrors the drawn cable. */
  function mirroredRecord(comp, row, drawn) {
    const drawnLineLength = !row.manual_length && hasDrawnLineLength(comp) && Number(row.length) === Number(comp.cable?.length);
    const fromRow = withoutBlanks({
      conductor_material: firstIdentity(row, MATERIAL_FIELDS),
      raceway_material: firstIdentity(row, RACEWAY_FIELDS),
      length_ft: drawnLineLength ? null : cableLengthFt(row),
      parallel_count: firstPositive(row, PARALLEL_FIELDS)
    });
    const rowNamesConductor = firstIdentity(row, SIZE_FIELDS) || hasImpedance(storedImpedance(row))
      || ['resistance_per_km', 'r_ohm_per_km', 'r_ohm_per_kft'].some(field => positiveNumber(row[field]));
    if (!rowNamesConductor) return { ...drawn, ...fromRow };
    const { conductor_material, raceway_material, length_ft, parallel_count } = drawn;
    return { ...row, ...withoutBlanks({ conductor_material, raceway_material, length_ft, parallel_count }), ...fromRow };
  }

  const segmentCache = new Map();
  /**
   * Impedance of a drawn cable, busway or feeder: its linked Cable Record, else what was entered on it.
   * @param {any} comp
   */
  function segment(comp) {
    if (segmentCache.has(comp)) return segmentCache.get(comp);
    const drawn = drawnCableRecord(comp);
    const { link, row } = rowForSegment(comp);
    const record = !row ? drawn
      : link ? { ...row, parallel_count: firstPositive(row, PARALLEL_FIELDS) ?? drawn.parallel_count }
        : mirroredRecord(comp, row, drawn);
    const derived = scheduledCableImpedance(record, row ? 'in the Cable Schedule' : 'on the One-Line cable or its Cable Schedule row');
    const tag = cableIdentity(row) || drawn.tag || 'One-Line cable';
    const feeder = !row && !isCableOrBusway(comp);
    // The cable symbol has no raceway field, so that assumption is stated in the segment, not as a warning.
    const assumptions = row ? derived.assumptions : derived.assumptions.filter(message => !message.includes('raceway material is missing'));
    const requiredInputs = feeder && !derived.impedance ? [] : [...derived.requiredInputs];
    if (link && !row) requiredInputs.unshift(`${link}: add the referenced cable to the Cable Schedule or correct the Cable Record link on ${componentIdentity(comp)}.`);
    const result = {
      tag,
      impedance: derived.impedance,
      assumptions,
      requiredInputs,
      segment: derived.impedance ? {
        type: 'cable',
        tag,
        source: row ? 'Cable Schedule' : 'One-Line cable data',
        method: !row && derived.method === 'schedule-explicit' ? 'component-impedance' : derived.method,
        rOhm: derived.impedance.r,
        xOhm: derived.impedance.x,
        ...segmentDetails(derived)
      } : null
    };
    segmentCache.set(comp, result);
    return result;
  }

  const NOTHING = { impedance: { r: 0, x: 0 }, segment: null, assumptions: [], requiredInputs: [] };
  /**
   * True when a connection's cable is the drawn conductor at one of its ends, which is already counted there.
   */
  function repeatsDrawnCable(identity, upstream, downstream) {
    const wanted = normalizedIdentity(identity);
    return Boolean(wanted) && [upstream, downstream].some(comp => isConductorSegment(comp)
      && [segment(comp).tag, comp.cable?.tag, comp.label, comp.id].some(tag => normalizedIdentity(tag) === wanted));
  }

  function endpointMatches(upstream, downstream) {
    const from = normalizedIdentity(componentIdentity(upstream));
    const to = normalizedIdentity(componentIdentity(downstream));
    if (!from || !to) return [];
    return schedule.filter(cable => {
      const cableFrom = normalizedIdentity(cableEndpoint(cable, 'from'));
      const cableTo = normalizedIdentity(cableEndpoint(cable, 'to'));
      return cableFrom === from && cableTo === to;
    });
  }

  function resolve(connection, upstream, downstream) {
    // The chooser writes a drawn cable's data to its outgoing connection as well.
    if (isCableOrBusway(upstream)) return NOTHING;
    const inlineCable = connection?.cable && typeof connection.cable === 'object' ? connection.cable : null;
    const requestedIdentity = firstIdentity(connection, ['cableRef', 'cable_ref', 'cableTag', 'cable_tag', 'cableId', 'cable_id'])
      || cableIdentity(inlineCable);
    let scheduledCable = requestedIdentity ? byIdentity.get(normalizedIdentity(requestedIdentity)) : null;
    let matches = [];
    if (!scheduledCable) {
      matches = endpointMatches(upstream, downstream);
      if (matches.length === 1) scheduledCable = matches[0];
    }

    if (matches.length > 1 && !requestedIdentity) {
      return {
        impedance: null,
        segment: null,
        assumptions: [],
        requiredInputs: [`Multiple Cable Schedule rows connect ${componentIdentity(upstream)} to ${componentIdentity(downstream)}; link the intended cable tag on the One-Line.`]
      };
    }

    if (repeatsDrawnCable(cableIdentity(scheduledCable) || requestedIdentity, upstream, downstream)) return NOTHING;

    if (scheduledCable) {
      const derived = scheduledCableImpedance(scheduledCable);
      const tag = cableIdentity(scheduledCable) || requestedIdentity || 'Unidentified cable';
      return {
        impedance: derived.impedance,
        assumptions: derived.assumptions,
        requiredInputs: derived.requiredInputs,
        segment: {
          type: 'cable',
          tag,
          from: cableEndpoint(scheduledCable, 'from') || componentIdentity(upstream),
          to: cableEndpoint(scheduledCable, 'to') || componentIdentity(downstream),
          source: 'Cable Schedule',
          method: derived.method,
          rOhm: Number(derived.impedance?.r || 0),
          xOhm: Number(derived.impedance?.x || 0),
          ...segmentDetails(derived)
        }
      };
    }

    const hasCableIntent = Boolean(requestedIdentity || inlineCable);
    if (hasCableIntent) {
      const inlineDerived = inlineCable ? scheduledCableImpedance(inlineCable) : null;
      const missingLink = requestedIdentity
        ? `${requestedIdentity}: add the referenced cable to the Cable Schedule or correct the One-Line cable link.`
        : `Link the cable from ${componentIdentity(upstream)} to ${componentIdentity(downstream)} to a Cable Schedule row.`;
      return {
        impedance: inlineDerived?.impedance || null,
        assumptions: inlineDerived?.impedance
          ? [`${requestedIdentity || 'One-Line cable'}: using duplicated One-Line cable data because no canonical Cable Schedule row was found.`, ...(inlineDerived.assumptions || [])]
          : (inlineDerived?.assumptions || []),
        requiredInputs: [missingLink, ...(inlineDerived?.requiredInputs || [])],
        segment: inlineDerived?.impedance ? {
          type: 'cable',
          tag: requestedIdentity || 'One-Line cable',
          from: componentIdentity(upstream),
          to: componentIdentity(downstream),
          source: 'One-Line fallback',
          method: inlineDerived.method,
          rOhm: inlineDerived.impedance.r,
          xOhm: inlineDerived.impedance.x
        } : null
      };
    }

    if (hasImpedance(connection?.impedance)) {
      const impedance = toImpedance(connection.impedance);
      return {
        impedance,
        assumptions: [],
        requiredInputs: [],
        segment: {
          type: 'connection',
          tag: `${componentIdentity(upstream)} → ${componentIdentity(downstream)}`,
          from: componentIdentity(upstream),
          to: componentIdentity(downstream),
          source: 'One-Line',
          method: 'explicit',
          rOhm: impedance.r,
          xOhm: impedance.x
        }
      };
    }

    return { impedance: null, segment: null, assumptions: [], requiredInputs: [] };
  }

  return { resolve, segment };
}

function getUpsStudyMetadata(comp) {
  if (!comp || typeof comp !== 'object') return null;
  const type = `${comp.type || ''}`.trim().toLowerCase();
  const subtype = `${comp.subtype || ''}`.trim().toLowerCase();
  if (type !== 'ups' && subtype !== 'ups') return null;
  /** @type {(key: string, fallback?: number|null) => number|null} */
  const readNumber = (key, fallback = null) => {
    const num = parseNumeric(pickValue(comp, key));
    return num === null ? fallback : num;
  };
  const readString = key => `${pickValue(comp, key) ?? ''}`.trim();
  return {
    tag: readString('tag'),
    topology: readString('topology'),
    operating_mode: readString('operating_mode') || 'normal',
    rated_kva: readNumber('rated_kva', readNumber('kva', 0)),
    input_voltage_kv: readNumber('input_voltage_kv', readNumber('kV', readNumber('baseKV'))),
    output_voltage_kv: readNumber('output_voltage_kv', readNumber('kV', readNumber('baseKV'))),
    efficiency_pct: readNumber('efficiency_pct'),
    battery_runtime_min: readNumber('battery_runtime_min'),
    battery_dc_v: readNumber('battery_dc_v'),
    static_bypass_supported: Boolean(pickValue(comp, 'static_bypass_supported')),
    mode_normal_enabled: Boolean(pickValue(comp, 'mode_normal_enabled')),
    mode_battery_enabled: Boolean(pickValue(comp, 'mode_battery_enabled')),
    mode_bypass_enabled: Boolean(pickValue(comp, 'mode_bypass_enabled')),
    runtime_normal_min: readNumber('runtime_normal_min', 0),
    runtime_battery_min: readNumber('runtime_battery_min', readNumber('battery_runtime_min', 0)),
    runtime_bypass_min: readNumber('runtime_bypass_min', 0)
  };
}

function resolveUpsForComponent(component, components = [], componentMap = new Map()) {
  if (!component) return null;
  const direct = getUpsStudyMetadata(component);
  if (direct) return direct;
  const incoming = [];
  components.forEach(source => {
    if (!source || !Array.isArray(source.connections)) return;
    source.connections.forEach(conn => {
      const target = typeof conn === 'string' ? conn : conn?.target;
      if (target === component.id) incoming.push(source);
    });
  });
  for (const candidate of incoming) {
    const metadata = getUpsStudyMetadata(candidate);
    if (metadata) return metadata;
  }
  const connList = Array.isArray(component.connections) ? component.connections : [];
  for (const conn of connList) {
    const target = typeof conn === 'string' ? conn : conn?.target;
    if (!target) continue;
    const metadata = getUpsStudyMetadata(componentMap.get(target));
    if (metadata) return metadata;
  }
  return null;
}

function getIBRStudyMetadata(comp) {
  if (!comp || typeof comp !== 'object') return null;
  const type = String(comp.type || '').toLowerCase();
  const subtype = String(comp.subtype || '').toLowerCase();
  const isIBR = (
    type === 'pv_inverter' || subtype === 'pv_inverter' ||
    type === 'solar' || subtype === 'solar' ||
    type === 'bess' || subtype === 'bess' ||
    type === 'pv' || subtype === 'pv' ||
    type === 'ibr' || subtype === 'ibr'
  );
  if (!isIBR) return null;
  const read = (...keys) => {
    for (const k of keys) {
      const v = parseNumeric(pickValue(comp, k));
      if (v !== null && v > 0) return v;
    }
    return null;
  };
  const sRated_kVA = read('rated_kva', 'kva', 'kVA', 's_rated_kva') || 0;
  const fromVoltage = pickKV(comp, ['voltage']);
  const fromVolts = pickKV(comp, ['volts']);
  const vLL_kV = (
    (fromVoltage !== null && fromVoltage > 0 ? fromVoltage : null) ??
    (fromVolts !== null && fromVolts > 0 ? fromVolts : null) ??
    read('rated_kv', 'baseKV')
  ) || 0;
  const limitFactor = read('fault_limit_factor') || IBR_DEFAULTS.faultCurrentLimitFactor;
  const rideThrough = comp.ride_through !== false && comp.rideThrough !== false;
  if (!sRated_kVA || !vLL_kV) return null;
  try {
    const result = ibrFaultContribution({ sRated_kVA, vLL_kV, limitFactor, rideThrough });
    return { sRated_kVA, vLL_kV, limitFactor, rideThrough, ...result };
  } catch (_) {
    return null;
  }
}

/**
 * A current-limited converter for the fault study: an inverter-based resource, or a UPS whose
 * `fault_limit_factor` was entered (a UPS with no factor has no fault-current rating, so it stays a
 * Thevenin source). A tripped converter has a zero fault current.
 *
 * @param {any} comp
 * @returns {{ Ifault_A: number, tripped: boolean } | null}
 */
function getConverterMetadata(comp) {
  const resource = getIBRStudyMetadata(comp);
  if (resource) return { Ifault_A: resource.Ifault_A, tripped: Boolean(resource.tripped) };
  const type = `${comp?.type || ''}`.trim().toLowerCase();
  const subtype = `${comp?.subtype || ''}`.trim().toLowerCase();
  if (type !== 'ups' && subtype !== 'ups') return null;
  const limitFactor = parseNumeric(pickValue(comp, 'fault_limit_factor'));
  if (!limitFactor || limitFactor <= 0) return null;
  const kva = parseNumeric(pickValue(comp, 'rated_kva') ?? pickValue(comp, 'kva'));
  const kv = pickKV(comp, ['output_voltage_kv', 'voltage', 'volts', 'kV', 'baseKV']);
  if (!kva || kva <= 0 || !kv || kv <= 0) return null;
  const rideThrough = comp.ride_through !== false && comp.rideThrough !== false;
  try {
    const result = ibrFaultContribution({ sRated_kVA: kva, vLL_kV: kv, limitFactor, rideThrough });
    return { Ifault_A: result.Ifault_A, tripped: Boolean(result.tripped) };
  } catch (_) {
    return null;
  }
}

function resolveIBRForComponent(component, components = [], componentMap = new Map()) {
  if (!component) return null;
  const direct = getIBRStudyMetadata(component);
  if (direct) return direct;
  const incoming = [];
  components.forEach(source => {
    if (!source || !Array.isArray(source.connections)) return;
    source.connections.forEach(conn => {
      const target = typeof conn === 'string' ? conn : conn?.target;
      if (target === component.id) incoming.push(source);
    });
  });
  for (const candidate of incoming) {
    const metadata = getIBRStudyMetadata(candidate);
    if (metadata) return metadata;
  }
  const connList = Array.isArray(component.connections) ? component.connections : [];
  for (const conn of connList) {
    const target = typeof conn === 'string' ? conn : conn?.target;
    if (!target) continue;
    const metadata = getIBRStudyMetadata(componentMap.get(target));
    if (metadata) return metadata;
  }
  return null;
}

function isProtectionComponent(comp) {
  if (!comp || typeof comp !== 'object') return false;
  if (comp.category === 'protection') return true;
  const type = typeof comp.type === 'string' ? comp.type.toLowerCase() : '';
  if (protectionTypes.has(type)) return true;
  const subtype = typeof comp.subtype === 'string' ? comp.subtype.toLowerCase() : '';
  if (protectionTypes.has(subtype)) return true;
  const matchers = ['breaker', 'fuse', 'recloser', 'relay', 'contactor', 'switch'];
  if (matchers.some(token => type.includes(token) || subtype.includes(token))) return true;
  return false;
}

function getNumericFromKeys(comp, keys) {
  if (!Array.isArray(keys)) return null;
  const seen = new Set();
  for (const key of keys) {
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const val = pickValue(comp, key);
    const num = parseNumeric(val);
    if (num !== null) return num;
  }
  return null;
}

function transformerVoltageKeys(xfmr, portIndex) {
  const subtypeKeys = transformerVoltageKeyMap[xfmr?.subtype] || [];
  const kvFallbacks = portIndex === 0
    ? ['kv_primary', 'kv_hv']
    : portIndex === 1
      ? ['kv_secondary', 'kv_lv']
      : ['kv_tertiary', 'kv_tv', 'kv_lv'];
  const fallbackKeys = portIndex === 0
    ? ['volts_primary', 'voltage_primary', 'primary_voltage', 'volts_hv', 'voltage_hv', 'voltage']
    : portIndex === 1
      ? ['volts_secondary', 'voltage_secondary', 'secondary_voltage', 'volts_lv', 'voltage_lv', 'voltage']
      : ['volts_tv', 'volts_tertiary', 'tertiary_voltage', 'volts_lv', 'voltage_lv', 'voltage'];
  return [...new Set([subtypeKeys[portIndex], ...kvFallbacks, ...fallbackKeys, 'baseKV', 'prefault_voltage'].filter(Boolean))];
}

/**
 * The winding voltage of a transformer port in kV, converted by the unit of the field it
 * came from.
 * @param {any} xfmr
 * @param {number | null} portIndex
 */
function getTransformerKVForPort(xfmr, portIndex) {
  return pickKV(xfmr, transformerVoltageKeys(xfmr, portIndex));
}

function getTransformerVoltageForPort(xfmr, portIndex) {
  return getNumericFromKeys(xfmr, transformerVoltageKeys(xfmr, portIndex));
}

function getTransformerKvaForPort(xfmr, portIndex) {
  const subtypeKeys = transformerKvaKeyMap[xfmr?.subtype] || [];
  const kvaFallbacks = [
    subtypeKeys[portIndex],
    portIndex === 0 ? 'kva_primary' : portIndex === 1 ? 'kva_secondary' : 'kva_tertiary',
    portIndex === 0 ? 'kva_hv' : portIndex === 1 ? 'kva_lv' : 'kva_tv',
    'kva_hv_lv',
    'kva_hv_tv',
    'kva_lv_tv',
    'rated_kva',
    'kva'
  ];
  const kva = getNumericFromKeys(xfmr, kvaFallbacks);
  if (kva !== null) return kva;
  const mvaFallbacks = [
    portIndex === 0 ? 'mva_primary' : portIndex === 1 ? 'mva_secondary' : 'mva_tertiary',
    'mva_hv',
    'mva_lv',
    'mva'
  ];
  const mva = getNumericFromKeys(xfmr, mvaFallbacks);
  return mva !== null ? mva * 1000 : null;
}

function getTransformerPercentForPort(xfmr, portIndex) {
  const subtypeKeys = transformerPercentKeyMap[xfmr?.subtype] || [];
  const percentFallbacks = [
    subtypeKeys[portIndex],
    portIndex === 0 ? 'percent_primary' : portIndex === 1 ? 'percent_secondary' : 'percent_tertiary',
    portIndex === 0 ? 'z_hv_lv_percent' : portIndex === 1 ? 'z_hv_lv_percent' : 'z_lv_tv_percent',
    portIndex === 2 ? 'z_hv_tv_percent' : null,
    'impedance_percent',
    'z_percent',
    'percent_z'
  ];
  return getNumericFromKeys(xfmr, percentFallbacks);
}

// ---------------------------------------------------------------------------
// IEC 60909-0:2016 impedance correction context
// ---------------------------------------------------------------------------

/**
 * Builds the correction context for a run. K_T (§6.3.3) and K_G (§6.6.1) are
 * IEC-specific, so they are only applied when the caller explicitly asked for
 * the IEC method — never on an ANSI/IEEE run, and never on an auto-selected
 * per-bus method, where mixing corrected and uncorrected impedances into one
 * shared cascade cache would make results depend on bus iteration order.
 */
function createIecCorrectionContext(opts = {}) {
  const requested = String(opts.method || '').toUpperCase();
  if (requested !== 'IEC') return null;
  return {
    cMode: opts.cMode || 'max',
    lvTolerancePct: opts.lvTolerancePct ?? 10
  };
}

function scaleImpedance(z, k) {
  if (!isFiniteNumber(k) || k <= 0) return z;
  return { r: (z.r || 0) * k, x: (z.x || 0) * k };
}

/** Refer an impedance between transformer voltage sides in ohms. */
function referImpedanceByVoltage(z, fromKV, toKV) {
  const from = Number(fromKV);
  const to = Number(toKV);
  if (!isFiniteNumber(from) || from <= 0 || !isFiniteNumber(to) || to <= 0) return z;
  return scaleImpedance(z, (to / from) ** 2);
}

function transformerConnectionPorts(xfmr, connection, reversed) {
  const transformerPort = normalizePortIndex(reversed ? connection?.targetPort : connection?.sourcePort);
  const subtype = `${xfmr?.subtype || ''}`.trim().toLowerCase();
  const twoWinding = !subtype || ['two_winding', 'auto_transformer', 'grounding_transformer'].includes(subtype);
  const oppositePort = twoWinding ? (transformerPort === 0 ? 1 : 0) : null;
  return {
    transformerPort,
    upstreamVoltageKV: oppositePort === null ? null : getTransformerKVForPort(xfmr, oppositePort),
    currentVoltageKV: getTransformerKVForPort(xfmr, transformerPort)
  };
}

/**
 * @param {any} xfmr
 * @param {any} portIndex
 * @param {IecCorrections|null} [corrections] IEC 60909 impedance corrections; null for ANSI
 */
function getTransformerImpedance(xfmr, portIndex, corrections = null) {
  if (!xfmr || xfmr.type !== 'transformer') return { r: 0, x: 0 };
  const percent = getTransformerPercentForPort(xfmr, portIndex);
  const kva = getTransformerKvaForPort(xfmr, portIndex);
  const voltage = getTransformerVoltageForPort(xfmr, portIndex);
  const kv = voltage === null ? pickKV(xfmr, ['voltage', 'baseKV']) : getTransformerKVForPort(xfmr, portIndex);
  const xr = parseNumeric(pickValue(xfmr, 'xr_ratio') ?? pickValue(xfmr, 'xr'));
  const impedance = calculateTransformerImpedance({ kva, percentZ: percent, voltageKV: kv, xrRatio: xr });
  if (impedance && isFiniteNumber(impedance.r) && isFiniteNumber(impedance.x)) {
    if (!corrections) return impedance;
    // Z_TK = K_T × Z_T (IEC 60909-0:2016 §6.3.3). K_T needs x_T per unit on the
    // transformer's own rating, so convert the ohmic reactance back onto that base.
    const mva = isFiniteNumber(kva) && kva > 0 ? kva / 1000 : null;
    if (!mva || !isFiniteNumber(kv) || kv <= 0) return impedance;
    const zBase = (kv * kv) / mva;
    if (!isFiniteNumber(zBase) || zBase <= 0) return impedance;
    const xTPu = Math.abs(impedance.x) / zBase;
    const cMax = iecCFactor(kv, 'max', corrections.lvTolerancePct);
    return scaleImpedance(impedance, transformerCorrectionKT(xTPu, cMax));
  }
  const direct = pickValue(xfmr, 'transformer_impedance');
  const fallback = toImpedance(direct);
  if (Math.abs(fallback.r) > 0 || Math.abs(fallback.x) > 0) return fallback;
  // With no %Z or kVA the stored ohms are the only impedance there is. They are at the transformer's
  // base voltage (its secondary, unless a base was entered), so refer them to this winding.
  const stored = extractComponentImpedance(xfmr);
  if (!hasImpedance(stored)) return { r: 0, x: 0 };
  return referImpedanceByVoltage(stored, pickKV(xfmr, ['baseKV', 'kV', 'kv', 'prefault_voltage']) ?? getTransformerKVForPort(xfmr, 1), kv);
}

/** @param {any} comp @returns {{ mva: number | null, xdppPu: number | null, notes: string[] }} */
function getGeneratorRating(comp) {
  return resolveGeneratorRating(name => parseNumeric(pickValue(comp, name)), comp?.subtype);
}

/**
 * @param {any} comp
 * @param {IecCorrections|null} [corrections] IEC 60909 impedance corrections; null for ANSI
 * @param {boolean} [negative] negative sequence: a generator with `x2_pu` uses it in place of X"d
 */
function getSourceImpedance(comp, corrections = null, negative = false) {
  // A generator is its rating behind X"d. Its thevenin_mva is a value the One-Line fills in, and older
  // projects keep the one for the rating the symbol was placed with.
  const generator = comp?.type === 'generator' ? getGeneratorRating(comp) : null;
  const mva = generator?.mva ?? parseNumeric(
    pickValue(comp, 'thevenin_mva')
    ?? pickValue(comp, 'mva')
    ?? pickValue(comp, 'rated_mva')
  );
  const kva = parseNumeric(pickValue(comp, 'rated_kva') ?? pickValue(comp, 'kva'));
  const mvaBase = mva || (kva ? kva / 1000 : null);
  const kv = pickKV(comp, ['voltage', 'volts', 'baseKV', 'rated_kv']);
  if (!mvaBase || !kv) return { r: 0, x: 0 };
  let zMag = (kv * kv) / mvaBase;
  if (generator) {
    const xdpp = generator.xdppPu;
    // Without X"d there is no fault current to report; 1 pu would be a guess.
    if (!xdpp) return { r: 0, x: 0 };
    const x2 = negative ? parseNumeric(pickValue(comp, 'x2_pu')) : null;
    zMag *= x2 && x2 > 0 ? x2 : xdpp;
    // Z_GK = K_G × Z_G (IEC 60909-0:2016 §6.6.1). K_G is defined for
    // synchronous machines; induction (asynchronous) generators have their own
    // treatment in the standard and are left uncorrected here.
    if (corrections && comp.subtype !== 'asynchronous') {
      const kG = generatorCorrectionKG({
        unKV: kv,
        urgKV: pickKV(comp, ['rated_kv', 'volts']) || kv,
        xdppPu: xdpp,
        ratedPF: parseNumeric(pickValue(comp, 'pf') ?? pickValue(comp, 'full_load_pf')),
        cMax: iecCFactor(kv, 'max', corrections.lvTolerancePct)
      });
      if (kG !== null) zMag *= kG;
    }
  }
  const xr = parseNumeric(pickValue(comp, 'xr_ratio'));
  if (xr && Math.abs(xr) > 0.01) {
    const r = zMag / Math.sqrt(1 + xr * xr);
    return { r, x: r * xr };
  }
  const r = zMag * 0.1;
  const x = Math.sqrt(Math.max(zMag * zMag - r * r, 0)) || zMag;
  return { r, x };
}

function findParentInfo(comp, comps, compMap, visited) {
  if (!comp?.id) return null;
  const direct = comps.find(candidate =>
    candidate?.id !== comp.id && (candidate.connections || []).some(conn => conn?.target === comp.id)
  );
  if (direct) {
    const connection = (direct.connections || []).find(conn => conn?.target === comp.id) || null;
    return { component: direct, connection, reversed: false };
  }
  if (!fallbackTypes.has(comp.type)) return null;
  for (const conn of comp.connections || []) {
    const target = compMap.get(conn?.target);
    if (!target || visited.has(target.id)) continue;
    if (!upstreamCandidateTypes.has(target.type) && target.type !== 'transformer') continue;
    return { component: target, connection: conn, reversed: true };
  }
  return null;
}

/**
 * Resolve TCC settings for a study run. Callers holding a project snapshot
 * (e.g. the REST API) pass `opts.tccSettings` explicitly — including `null`
 * for "none saved" — so the run never falls back to shared storage.
 */
function loadTccSettings(opts = {}) {
  try {
    const stored = Object.prototype.hasOwnProperty.call(opts, 'tccSettings')
      ? opts.tccSettings
      : getItem('tccSettings', DEFAULT_TCC_SETTINGS);
    if (stored && typeof stored === 'object') {
      return {
        devices: Array.isArray(stored.devices) ? stored.devices : [],
        settings: stored.settings && typeof stored.settings === 'object' ? stored.settings : {},
        componentOverrides: stored.componentOverrides && typeof stored.componentOverrides === 'object'
          ? stored.componentOverrides
          : {}
      };
    }
  } catch (err) {
    console.warn('Failed to load TCC settings; using defaults.', err);
  }
  return { devices: [], settings: {}, componentOverrides: {} };
}

function resolveTccOverrides(component, saved = {}, baseDevice) {
  if (!component?.tccId || !baseDevice?.id) return {};
  const deviceOverride = saved.settings?.[baseDevice.id]
    || saved.settings?.[component.tccId]
    || {};
  const componentOverride = saved.componentOverrides?.[component.id] || {};
  const inlineOverride = component.tccOverrides && typeof component.tccOverrides === 'object'
    ? component.tccOverrides
    : {};
  return { ...deviceOverride, ...componentOverride, ...inlineOverride };
}

function getScaledDeviceForComponent(component, saved, cache, protectiveDeviceMap) {
  if (!component?.id || !component.tccId) return null;
  if (cache.has(component.id)) return cache.get(component.id);
  const base = protectiveDeviceMap.get(component.tccId);
  if (!base) {
    cache.set(component.id, null);
    return null;
  }
  try {
    const overrides = resolveTccOverrides(component, saved, base);
    const scaled = scaleCurve(base, overrides);
    const resolved = { base, scaled };
    cache.set(component.id, resolved);
    return resolved;
  } catch (err) {
    console.error('Failed to scale TCC curve for component', component.id, err);
    cache.set(component.id, null);
    return null;
  }
}

function findNearestProtectiveComponent(comp, comps, compMap, cache) {
  if (!comp?.id) return null;
  if (cache.has(comp.id)) return cache.get(comp.id);
  const visited = new Set([comp.id]);
  let current = comp;
  let result = null;
  while (current) {
    if (current !== comp && isProtectionComponent(current) && current.tccId) {
      result = current;
      break;
    }
    const parent = findParentInfo(current, comps, compMap, visited);
    if (!parent?.component?.id || visited.has(parent.component.id)) break;
    visited.add(parent.component.id);
    current = parent.component;
  }
  cache.set(comp.id, result);
  return result;
}

function computeLetThroughLimitKA(baseDevice, scaledDevice, faultKA) {
  if (!baseDevice || !scaledDevice || !isFiniteNumber(faultKA) || faultKA <= 0) return null;
  const letThrough = baseDevice.letThrough && typeof baseDevice.letThrough === 'object'
    ? baseDevice.letThrough
    : null;
  if (letThrough && isFiniteNumber(letThrough.i2t) && letThrough.i2t > 0) {
    const window = isFiniteNumber(letThrough.window) && letThrough.window > 0
      ? letThrough.window
      : DEFAULT_LET_THROUGH_WINDOW;
    const amps = Math.sqrt(letThrough.i2t / window);
    if (isFiniteNumber(amps) && amps > 0) return amps / 1000;
  }
  if (Array.isArray(scaledDevice.peakCurve) && scaledDevice.peakCurve.length) {
    const maxPeak = scaledDevice.peakCurve.reduce((max, point) => {
      const current = Number(point?.current) || 0;
      return current > max ? current : max;
    }, 0);
    if (maxPeak > 0) return maxPeak / 1000;
  }
  return null;
}

/**
 * Records what the nearest upstream current-limiting device would let through to this bus, without
 * changing the available fault current. Equipment duty and SCCR (NEC 110.9/110.10) and the IEEE
 * 1584-2018 bolted fault current Ibf need the available (prospective) current; a downstream rating may
 * lean on an upstream device's limitation only as a tested series-rated combination, which this study
 * does not model. The let-through is therefore kept in separate fields for display only.
 */
function recordProtectionLetThrough(entry, comp, comps, compMap, protectiveCache, scaledCache, tccSettings, protectiveDeviceMap, throughKA = /** @type {number | null} */ (null)) {
  if (!comp?.id || !entry || !isFiniteNumber(entry.threePhaseKA) || entry.threePhaseKA <= 0) return;
  const protectiveComp = findNearestProtectiveComponent(comp, comps, compMap, protectiveCache);
  if (!protectiveComp) return;
  const resolved = getScaledDeviceForComponent(protectiveComp, tccSettings, scaledCache, protectiveDeviceMap);
  if (!resolved?.base || !resolved?.scaled) return;
  // Only the current that passes the device is limited. Motors and converters on the fault side of it
  // feed the fault without passing through it, so they are added back to the let-through.
  const available = entry.threePhaseKA;
  const through = isFiniteNumber(throughKA) && throughKA > 0 && throughKA < available ? throughKA : available;
  const limitKA = computeLetThroughLimitKA(resolved.base, resolved.scaled, through);
  if (!isFiniteNumber(limitKA) || limitKA <= 0 || limitKA >= through - 1e-6) return;
  const letThrough = limitKA + (available - through);
  entry.letThroughKA = Number(letThrough.toFixed(2));
  if (entry.impedanceProvenance && through < available) {
    entry.impedanceProvenance.throughDeviceKA = Number(through.toFixed(3));
  }
  entry.protectionLimit = {
    deviceId: resolved.base.id,
    componentId: protectiveComp.id,
    name: resolved.base.name || protectiveComp.tccId || resolved.base.id,
    limitKA: Number(limitKA.toFixed(2)),
    letThroughKA: entry.letThroughKA,
    availableKA: available,
    basis: resolved.base.letThrough?.i2t
      ? 'i2t'
      : Array.isArray(resolved.scaled.peakCurve) && resolved.scaled.peakCurve.length
        ? 'peak_curve'
        : isFiniteNumber(resolved.base.interruptRating)
          ? 'interrupt_rating'
          : 'tcc'
  };
}

function combineParallel(base, addition) {
  if (!addition || (Math.abs(addition.r) < 1e-9 && Math.abs(addition.x) < 1e-9)) return base;
  if (!base || (Math.abs(base.r) < 1e-9 && Math.abs(base.x) < 1e-9)) return addition;
  return parallel(base, addition);
}

/**
 * @param {any} comp
 * @param {any[]} comps
 * @param {Map<string, any>} compMap
 * @param {Map<string, any>} cache
 * @param {CableResolver|null} cableResolver
 * @param {IecCorrections|null} [corrections] IEC 60909 impedance corrections; null for ANSI
 */
function resolveUpstreamImpedance(comp, comps, compMap, cache, cableResolver, corrections = null) {
  if (!comp?.id) return null;
  const visited = new Set();
  let current = comp;
  while (current?.id && !visited.has(current.id)) {
    visited.add(current.id);
    const candidate = computeImpedance(current, comps, compMap, cache, new Set(), cableResolver, corrections);
    if (candidate && (Math.abs(candidate.r) >= 1e-9 || Math.abs(candidate.x) >= 1e-9)) {
      return { r: candidate.r, x: candidate.x };
    }
    const parent = findParentInfo(current, comps, compMap, visited);
    current = parent?.component || null;
  }
  return null;
}

/**
 * Squared turns ratio (V_out / V_in)^2 used to refer an impedance chain that
 * sits on a transformer's input side to the winding feeding the child bus.
 * Ohms measured at the primary voltage must be multiplied by this factor
 * before they are added to secondary-side impedance. Returns 1 when either
 * winding voltage is unknown so behaviour is unchanged for incomplete data.
 */
function transformerReferralFactor(xfmr, outPort, inPort) {
  const outKV = getTransformerKVForPort(xfmr, outPort);
  const inKV = getTransformerKVForPort(xfmr, inPort);
  if (!isFiniteNumber(outKV) || !isFiniteNumber(inKV) || outKV <= 0 || inKV <= 0) return 1;
  return (outKV / inKV) ** 2;
}

/** Winding port of a transformer through which it is fed by its own parent. */
function transformerInputPort(xfmr, comps, compMap, visited) {
  const feed = findParentInfo(xfmr, comps, compMap, new Set(visited));
  if (!feed?.connection) return 0;
  return normalizePortIndex(feed.reversed ? feed.connection.sourcePort : feed.connection.targetPort);
}

/**
 * @param {any} comp
 * @param {any[]} comps
 * @param {Map<string, any>} compMap
 * @param {Map<string, any>} cache
 * @param {Set<string>} [visited]
 * @param {CableResolver|null} [cableResolver]
 * @param {IecCorrections|null} [corrections] IEC 60909 impedance corrections; null for ANSI
 */
function computeImpedance(comp, comps, compMap, cache, visited = new Set(), cableResolver = null, corrections = null) {
  if (!comp?.id) return { r: 0, x: 0 };
  if (cache.has(comp.id)) return cache.get(comp.id);
  if (visited.has(comp.id)) return { r: 0, x: 0 };
  visited.add(comp.id);
  let total = seriesOwnImpedance(comp, cableResolver);
  if (isSourceComponent(comp)) {
    total = add(total, getSourceImpedance(comp, corrections));
  }
  const parent = findParentInfo(comp, comps, compMap, visited);
  if (parent?.component) {
    const { component: upstream, connection, reversed } = parent;
    if (connection) {
      const resolvedConnection = cableResolver?.resolve(connection, upstream, comp);
      total = add(total, resolvedConnection?.impedance || toImpedance(connection.impedance));
      if (upstream.type === 'transformer') {
        const ports = transformerConnectionPorts(upstream, connection, reversed);
        total = add(total, getTransformerImpedance(upstream, ports.transformerPort, corrections));
        const upstreamTotal = computeImpedance(upstream, comps, compMap, cache, visited, cableResolver, corrections);
        total = add(total, referImpedanceByVoltage(
          upstreamTotal,
          ports.upstreamVoltageKV,
          ports.currentVoltageKV
        ));
        visited.delete(comp.id);
        cache.set(comp.id, total);
        return total;
      }
    }
    // Transformer parents are handled above, where the upstream impedance is
    // referred through the winding voltages before it is added.
    total = add(total, computeImpedance(upstream, comps, compMap, cache, visited, cableResolver, corrections));
  }
  visited.delete(comp.id);
  cache.set(comp.id, total);
  return total;
}

const OPENABLE_TYPES = new Set(['breaker', 'fuse', 'recloser', 'switch', 'contactor', 'disconnect']);

const MOTOR_ASSUMPTION = 'Motor contribution assumes every listed motor is running, with X" = 1/locked-rotor current and the undecayed first-cycle current, which is conservative for interrupting duty. Motors on a variable-frequency drive or marked off or out of service are left out.';

/**
 * Running motors as Thevenin sources behind their subtransient impedance, in ohms at the motor's own
 * rated voltage. Z_M = U_rM^2 / S_rM x X" (IEC 60909-0 section 3.8), with X" = 1/I_LR/I_rM for an
 * induction motor and the subtransient reactance for a synchronous one. R/X follows the IEC 60909
 * typical values: 0.42 low voltage, 0.15 medium voltage under 1 MW, 0.1 at 1 MW and above.
 *
 * @param {string} operatingState
 */
/**
 * ANSI/IEEE C37.010-1979 rotating-machine reactance multipliers for interrupting duty (the guide is for
 * AC high-voltage circuit breakers): a synchronous motor 1.5 X"d; an induction motor above 1000 hp at
 * 1800 r/min or less, or above 250 hp at 3600 r/min, 1.5 X"; 50 to 1000 hp at 1800 r/min or less, or
 * 50 to 250 hp at 3600 r/min, 3.0 X"; every three-phase induction motor below 50 hp is neglected.
 * Where the size or speed class that decides between 1.5 and 3.0 is not entered, 1.5 is used, which is
 * the larger current and so the conservative choice.
 *
 * @param {{ synchronous: boolean, hp: number | null, poles: number | null }} motor
 * @returns {{ multiplier: number, assumed: string | null } | null} null when the motor is neglected
 */
function ansiInterruptingMultiplier({ synchronous, hp, poles }) {
  if (synchronous) return { multiplier: 1.5, assumed: null };
  if (hp === null) return { multiplier: 1.5, assumed: 'A motor with no hp or kW rating is given the 1.5 interrupting multiplier.' };
  if (hp < 50) return null;
  if (hp > 1000) return { multiplier: 1.5, assumed: null };
  if (hp <= 250) return { multiplier: 3, assumed: null };
  // above 250 and up to 1000 hp: 1.5 at 3600 r/min (two poles), 3.0 at 1800 r/min or less
  if (poles === 2) return { multiplier: 1.5, assumed: null };
  if (poles && poles >= 4) return { multiplier: 3, assumed: null };
  return { multiplier: 1.5, assumed: 'A 250 to 1000 hp motor with no pole count is given the 1.5 interrupting multiplier (the 3600 r/min class), the larger current.' };
}

/**
 * @param {string} operatingState
 * @param {{ interrupting?: boolean }} [mode] `interrupting` applies the ANSI C37.010 interrupting-duty reactance multipliers
 */
function createMotorModel(operatingState, { interrupting = false } = {}) {
  /** @type {Set<string>} */
  const assumptions = new Set([MOTOR_ASSUMPTION]);
  // Ratings of the motors that contribute, for the IEC breaking-current decay.
  /** @type {Map<string, { kva: number, kw: number | null, poles: number | null }>} */
  const ratings = new Map();
  /** @param {any} comp @returns {{ r: number, x: number } | null} */
  const shunt = comp => {
    if (comp?.type !== 'motor_load') return null;
    if (explicitSwitchState(comp, operatingState) === 'open') return null;
    const starting = `${pickValue(comp, 'starting') ?? ''}`.toLowerCase();
    if (pickValue(comp, 'vfd') === true || /vfd|drive/.test(starting)) return null;
    const kv = pickKV(comp, ['volts', 'voltage', 'baseKV', 'rated_kv']);
    if (!isFiniteNumber(kv) || kv <= 0) return null;
    let kva = parseNumeric(pickValue(comp, 'rated_kva') ?? pickValue(comp, 'kva'));
    let kw = parseNumeric(pickValue(comp, 'kw') ?? pickValue(comp, 'rated_kw'));
    if (!kw) {
      const hp = parseNumeric(pickValue(comp, 'hp'));
      if (hp) kw = hp * 0.746;
    }
    if (!kva) {
      if (!kw) return null;
      let eff = parseNumeric(pickValue(comp, 'efficiency'));
      if (!eff) { eff = 0.9; assumptions.add('Motor efficiency is taken as 0.90 where not entered.'); }
      if (eff > 1) eff /= 100;
      let pf = parseNumeric(pickValue(comp, 'pf') ?? pickValue(comp, 'power_factor'));
      if (!pf) { pf = 0.85; assumptions.add('Motor power factor is taken as 0.85 where not entered.'); }
      kva = kw / (eff * pf);
    }
    if (!isFiniteNumber(kva) || kva <= 0) return null;
    const synchronous = `${comp?.subtype ?? ''} ${pickValue(comp, 'motor_type') ?? ''}`.toLowerCase().includes('synchronous');
    let xPu;
    if (synchronous) {
      xPu = parseNumeric(pickValue(comp, 'xdpp_pu') ?? pickValue(comp, 'xd_double_prime_pu'));
      if (!xPu || xPu <= 0) { xPu = 0.2; assumptions.add('A synchronous motor without a subtransient reactance is taken as 0.20 pu.'); }
    } else {
      const lrc = parseNumeric(pickValue(comp, 'lr_current_pu') ?? pickValue(comp, 'lrc_pu'));
      if (!lrc || lrc <= 0) assumptions.add('A motor without a locked-rotor current is taken as 6 pu.');
      xPu = 1 / (lrc && lrc > 0 ? lrc : 6);
    }
    // Pole count is read only where entered: the decay it enables lowers the duty, so it is never assumed.
    const polePairs = parseNumeric(pickValue(comp, 'pole_pairs'));
    const poleCount = polePairs && polePairs >= 1 ? polePairs * 2 : parseNumeric(pickValue(comp, 'poles'));
    ratings.set(comp.id, { kva, kw: kw || null, poles: poleCount && poleCount >= 2 && poleCount % 2 === 0 ? poleCount : null });
    let multiplier = 1;
    if (interrupting) {
      const rule = ansiInterruptingMultiplier({ synchronous, hp: kw ? kw / 0.746 : null, poles: poleCount && poleCount >= 2 && poleCount % 2 === 0 ? poleCount : null });
      if (!rule) return null;
      multiplier = rule.multiplier;
      if (rule.assumed) assumptions.add(rule.assumed);
    }
    const zMag = ((kv * kv) / (kva / 1000)) * xPu * multiplier;
    const rx = kv < 1 ? 0.42 : ((kw ?? 0) >= 1000 ? 0.1 : 0.15);
    const x = zMag / Math.sqrt(1 + rx * rx);
    return { r: rx * x, x };
  };
  return { shunt, assumptions, ratings };
}

/**
 * Star equivalent of a three-winding transformer, in per unit on the HV rating. Each pairwise impedance
 * is read as a percentage on the smaller of the two windings' kVA (the nameplate convention), moved to
 * the HV base, then Z_H = (Z_HL + Z_HT - Z_LT) / 2 and so on. A leg can come out negative, which is
 * physical for a three-winding unit. The X/R ratio is the transformer's `xr_ratio` (10 if not entered).
 *
 * On an IEC run K_T is applied to each pairwise impedance on that pair's own rated power (the smaller winding
 * kVA), with c_max for the lower-voltage winding of the pair, before the star is formed (IEC 60909-0 §6.3.3
 * as described by the pandapower documentation, IEC TR 60909-4 and Geschwinder, EEICT 2010).
 *
 * @param {any} xfmr
 * @param {IecCorrections|null} [corrections] IEC 60909 impedance corrections; null for ANSI
 * @returns {{ ok: true, sRefMVA: number, star: Array<{ r: number, x: number }>, assumptions: string[] } | { ok: false, reason: string } | null}
 */
function threeWindingStar(xfmr, corrections = null) {
  if (xfmr?.type !== 'transformer' || `${xfmr?.subtype || ''}`.trim().toLowerCase() !== 'three_winding') return null;
  const kva = [0, 1, 2].map(port => Number(getTransformerKvaForPort(xfmr, port)));
  const pairs = ['z_hv_lv_percent', 'z_hv_tv_percent', 'z_lv_tv_percent'].map(key => Number(parseNumeric(pickValue(xfmr, key))));
  const windingVolts = [0, 1, 2].map(port => Number(getTransformerKVForPort(xfmr, port)));
  if (windingVolts.some(value => !(value > 0))) {
    return { ok: false, reason: 'A three-winding transformer needs the three winding voltages.' };
  }
  if (kva.some(value => !(value > 0)) || pairs.some(value => !(value > 0))) {
    return { ok: false, reason: 'A three-winding transformer needs the three winding kVA ratings and the three pairwise impedances.' };
  }
  const base = kva[0];
  const xrEntered = parseNumeric(pickValue(xfmr, 'xr_ratio'));
  const xr = xrEntered && xrEntered > 0 ? xrEntered : 10;
  const denominator = Math.sqrt(1 + xr * xr);
  // x_T of a pair is its nameplate reactance on its own rated power, which does not depend on the base used later
  const pairWindings = [[0, 1], [0, 2], [1, 2]];
  const kT = pairWindings.map(([a, b], index) => {
    if (!corrections) return 1;
    const cMax = iecCFactor(Math.min(windingVolts[a], windingVolts[b]), 'max', corrections.lvTolerancePct);
    return cMax ? transformerCorrectionKT((pairs[index] / 100) * (xr / denominator), cMax) : 1;
  });
  const [hl, ht, lt] = pairWindings.map(([a, b], index) => pairs[index] * (base / Math.min(kva[a], kva[b])) * kT[index]);
  const star = [0.5 * (hl + ht - lt), 0.5 * (hl + lt - ht), 0.5 * (ht + lt - hl)].map(percent => ({ r: percent / 100 / denominator, x: (percent / 100 * xr) / denominator }));
  const assumptions = ['Three-winding impedances are read as percent on the smaller kVA of each winding pair and combined as a star equivalent.'];
  if (!(xrEntered && xrEntered > 0)) assumptions.push('Three-winding transformer X/R is taken as 10 where not entered.');
  if (corrections) assumptions.push(`IEC K_T applied to each winding pair on its own rated power (${kT.map(value => value.toFixed(4)).join(', ')} for HV-LV, HV-TV, LV-TV) before the star is formed.`);
  return { ok: true, sRefMVA: base / 1000, star, assumptions };
}

/**
 * Network solver adapter: the same impedance rules the radial walk uses, offered one piece at a time.
 *
 * @param {CableResolver|null} cableResolver
 * @param {IecCorrections|null} corrections
 * @param {string} operatingState
 * @param {ReturnType<typeof createMotorModel> | null} [motorModel] running-motor contribution; null leaves motors out
 * @param {{ negative?: boolean, inverters?: boolean }} [mode]
 */
function createNetworkAdapter(cableResolver, corrections, operatingState, motorModel = null, { negative = false, inverters = true } = {}) {
  // A current-limited converter is an injection, not a Thevenin source. Negative sequence has none.
  const converter = comp => (inverters ? getConverterMetadata(comp) : null);
  return {
    ...(motorModel ? { loadShunt: motorModel.shunt } : {}),
    currentInjection: comp => {
      const meta = negative ? null : converter(comp);
      return meta && !meta.tripped ? meta.Ifault_A : 0;
    },
    isConverter: comp => !negative && Boolean(converter(comp)),
    sourceAngleDeg: comp => parseNumeric(pickValue(comp, 'angle_deg') ?? pickValue(comp, 'emf_angle_deg')) || 0,
    isOpen: comp => OPENABLE_TYPES.has(`${comp?.type || ''}`.toLowerCase()) && isSwitchOpen(comp, operatingState),
    isSource: comp => isSourceComponent(comp) && !converter(comp),
    isTransformer: comp => comp?.type === 'transformer',
    isLeaf: comp => fallbackTypes.has(comp?.type),
    isUpstreamCandidate: comp => upstreamCandidateTypes.has(comp?.type),
    sourceImpedance: comp => getSourceImpedance(comp, corrections, negative),
    sourceKV: comp => pickKV(comp, ['voltage', 'volts', 'baseKV', 'rated_kv']),
    ownImpedance: comp => seriesOwnImpedance(comp, cableResolver),
    connectionImpedance: (connection, upstream, downstream) => {
      const resolved = cableResolver?.resolve(connection, upstream, downstream);
      return resolved?.impedance || toImpedance(connection?.impedance);
    },
    transformerImpedance: (xfmr, port) => getTransformerImpedance(xfmr, port, corrections),
    threeWinding: xfmr => {
      const model = threeWindingStar(xfmr, corrections);
      if (!model) return null;
      return model.ok
        ? { ok: /** @type {const} */ (true), sRefMVA: model.sRefMVA, star: model.star, windingKV: [0, 1, 2].map(port => Number(getTransformerKVForPort(xfmr, port))) }
        : { ok: /** @type {const} */ (false), reason: model.reason };
    },
    isGroundingBank: comp => comp?.type === 'transformer' && `${comp?.subtype || ''}`.trim().toLowerCase() === 'grounding_transformer',
    transformerPorts: (xfmr, connection, reversed) => {
      const ports = transformerConnectionPorts(xfmr, connection, reversed);
      if (`${xfmr?.subtype || ''}`.trim().toLowerCase() !== 'three_winding') return ports;
      // The radial walk cannot refer a three-winding transformer (no opposite winding); the network
      // can: the unit is fed at its HV winding, and each outgoing edge leaves from its own winding.
      return {
        transformerPort: ports.transformerPort,
        upstreamVoltageKV: getTransformerKVForPort(xfmr, 0),
        currentVoltageKV: getTransformerKVForPort(xfmr, ports.transformerPort)
      };
    }
  };
}

/** Zero-sequence impedance reported for a bus with no ground return path: effectively infinite. */
const OPEN_ZERO_SEQUENCE = Object.freeze({ r: 1e9, x: 1e9 });

/**
 * @param {unknown} connection transformer winding connection as entered, e.g. "Delta", "Wye (Grounded)"
 * @returns {'delta' | 'wye' | 'wye-grounded' | 'wye-ungrounded' | 'zigzag' | null}
 */
function parseWindingConnection(connection) {
  const text = `${connection ?? ''}`.trim().toLowerCase();
  if (!text) return null;
  if (text.startsWith('delta')) return 'delta';
  if (text.startsWith('zig')) return 'zigzag';
  if (/^(wye|y)(\b|$)/.test(text)) {
    if (text.includes('ungrounded')) return 'wye-ungrounded';
    if (text.includes('grounded')) return 'wye-grounded';
    return 'wye';
  }
  return null;
}

/** @param {unknown} raw neutral or source grounding as entered */
function classifyGrounding(raw) {
  const text = `${raw ?? ''}`.trim().toLowerCase();
  if (!text) return 'missing';
  if (/ungrounded|isolated|floating|^none$/.test(text)) return 'ungrounded';
  if (/solid/.test(text)) return 'solid';
  return 'other';
}

/**
 * Zero-sequence adapter: how each component behaves for zero sequence, from the data on the drawing.
 * Anything it cannot read becomes an "unknown" so the study falls back to z0 = z1 with a warning
 * instead of inventing a ground path.
 *
 * @param {ReturnType<typeof createNetworkAdapter>} base
 * @param {CableResolver|null} cableResolver
 * @param {IecCorrections|null} corrections
 * @param {number} cableRatio zero- to positive-sequence ratio for cables with no zero-sequence value
 * @returns {import('./zeroSequenceNetwork.mjs').ZeroAdapter}
 */
function createZeroSequenceAdapter(base, cableResolver, corrections, cableRatio) {
  return {
    ...base,
    ownZeroImpedance: comp => scaleImpedance(seriesOwnImpedance(comp, cableResolver), isConductorSegment(comp) ? cableRatio : 1),
    connectionZeroImpedance: (connection, upstream, downstream) => {
      const entered = connection?.z0 ?? connection?.zeroSequence;
      if (entered && typeof entered === 'object') return toImpedance(entered);
      const positive = base.connectionImpedance(connection, upstream, downstream);
      return scaleImpedance(positive, cableRatio);
    },
    sourceZero: comp => {
      const kinds = [comp?.type, comp?.subtype].map(value => `${value || ''}`.trim().toLowerCase());
      const type = kinds.find(value => value === 'utility_source' || value === 'generator') || '';
      if (!type) return /** @type {const} */ ({ kind: 'none' });
      const raw = pickValue(comp, 'grounding') ?? pickValue(comp, 'grounding_type') ?? pickValue(comp, 'neutral_grounding');
      const grounding = classifyGrounding(raw);
      if (grounding === 'ungrounded') return /** @type {const} */ ({ kind: 'ungrounded' });
      if (grounding === 'other') return /** @type {const} */ ({ kind: 'unknown', reason: `The ${type.replace('_', ' ')} neutral grounding "${raw}" has no ohm value to use.` });
      if (grounding === 'missing' && type === 'generator') return /** @type {const} */ ({ kind: 'unknown', reason: 'The generator neutral grounding is not specified.' });
      const entered = pickValue(comp, 'z0');
      if (entered && typeof entered === 'object') return /** @type {const} */ ({ kind: 'grounded', z: toImpedance(entered) });
      return /** @type {const} */ ({
        kind: 'grounded',
        z: getSourceImpedance(comp, corrections),
        assumption: grounding === 'missing'
          ? 'The utility neutral is assumed solidly grounded and its zero-sequence impedance is taken equal to positive-sequence.'
          : 'Source zero-sequence impedance is taken equal to positive-sequence.'
      });
    },
    transformerZero: xfmr => {
      const subtype = `${xfmr?.subtype || ''}`.trim().toLowerCase();
      const assumptions = ['Transformer zero-sequence impedance is taken equal to its positive-sequence impedance.'];
      if (subtype === 'grounding_transformer') {
        // A grounding (zig-zag) bank carries only zero-sequence current. Its percent_z is read as that
        // zero-sequence impedance on its own kVA.
        const percent = parseNumeric(pickValue(xfmr, 'percent_z'));
        const kva = parseNumeric(pickValue(xfmr, 'kva'));
        if (!percent || percent <= 0 || !kva || kva <= 0) {
          return /** @type {const} */ ({ ok: false, reason: 'A grounding transformer needs percent_z and kva (its zero-sequence impedance on its own rating).' });
        }
        const xrEntered = parseNumeric(pickValue(xfmr, 'xr_ratio'));
        const xr = xrEntered && xrEntered > 0 ? xrEntered : 10;
        const root = Math.sqrt(1 + xr * xr);
        return /** @type {const} */ ({
          ok: true,
          windings: [],
          zt: [],
          assumptions: ['A grounding transformer percent_z is read as its zero-sequence impedance on its own kVA.'],
          grounding: { z: { r: percent / 100 / root, x: (percent / 100 * xr) / root }, kva }
        });
      }
      if (subtype && subtype !== 'two_winding' && subtype !== 'auto_transformer' && subtype !== 'three_winding') {
        return /** @type {const} */ ({ ok: false, reason: 'This transformer type is not modelled for zero sequence.' });
      }
      const sides = subtype === 'three_winding' ? ['primary', 'secondary', 'tertiary'] : ['primary', 'secondary'];
      const neutral = pickValue(xfmr, 'neutral_grounding');
      /** @type {any[]} */
      const windings = [];
      for (const [port, side] of sides.entries()) {
        const kind = parseWindingConnection(pickValue(xfmr, `${side}_connection`));
        if (!kind || kind === 'wye') return /** @type {const} */ ({ ok: false, reason: `The transformer ${side} winding connection is not specified.` });
        const kv = getTransformerKVForPort(xfmr, port);
        let resolved = kind;
        let znOhm = 0;
        if (kind === 'wye-grounded') {
          const grounding = neutral && typeof neutral === 'object' ? neutral[side] : undefined;
          const ohms = neutral && typeof neutral === 'object' ? Number(neutral[`${side}_ohms`] ?? neutral[`${side}_ohm`]) : NaN;
          const klass = classifyGrounding(grounding);
          if (klass === 'ungrounded') resolved = 'wye-ungrounded';
          else if (isFiniteNumber(ohms) && ohms >= 0) znOhm = ohms;
          else if (klass === 'other') return /** @type {const} */ ({ ok: false, reason: `The transformer ${side} neutral grounding "${grounding}" has no ohm value to use.` });
          else if (klass === 'missing') assumptions.push(`The transformer ${side} neutral is assumed solidly grounded.`);
        }
        windings.push({ kind: resolved, znOhm, kv });
      }
      if (subtype === 'three_winding') {
        const star = threeWindingStar(xfmr, corrections);
        if (!star) return /** @type {const} */ ({ ok: false, reason: 'A three-winding transformer is not modelled.' });
        if (!star.ok) return /** @type {const} */ ({ ok: false, reason: star.reason });
        return /** @type {const} */ ({ ok: true, windings, zt: [], assumptions: [...assumptions, ...star.assumptions], star: star.star, sRefMVA: star.sRefMVA });
      }
      if (subtype === 'auto_transformer') {
        assumptions.push('An autotransformer is modelled as two grounded-wye windings; a delta tertiary, if any, is not modelled.');
      }
      return /** @type {const} */ ({
        ok: true,
        windings,
        zt: [getTransformerImpedance(xfmr, 0, corrections), getTransformerImpedance(xfmr, 1, corrections)],
        assumptions
      });
    }
  };
}

/**
 * Walks the upstream chain to the terminal source feeding a bus.
 *
 * The impedance cascade in this module is radial — each component has at most
 * one parent — so the terminal source is the sole infeed for the bus. That is
 * what lets the IEC μ factor treat the whole initial current at the bus as the
 * generator contribution when that terminal source is a synchronous machine.
 */
function findTerminalSource(comp, comps, compMap) {
  const visited = new Set();
  let current = comp;
  while (current?.id && !visited.has(current.id)) {
    visited.add(current.id);
    if (isSourceComponent(current)) return current;
    const parent = findParentInfo(current, comps, compMap, visited);
    if (!parent?.component) return null;
    current = parent.component;
  }
  return null;
}

/**
 * Rated current I_rG of a synchronous generator in kA.
 *
 *   I_rG = S_rG / (√3 × U_base)
 *
 * U_base is the fault-bus voltage when the machine is connected through a
 * transformer, so the current and initial fault current remain on one base.
 *
 * Returns null for anything that is not a synchronous generator with usable
 * rating data, which makes the caller fall back to μ = 1.
 */
function generatorRatedCurrentKA(comp, faultKV = null) {
  if (comp?.type !== 'generator' || comp?.subtype === 'asynchronous') return null;
  const mvaRating = getGeneratorRating(comp).mva;
  const ratedKV = pickKV(comp, ['rated_kv', 'volts', 'voltage', 'baseKV']);
  const baseKV = Number(faultKV) > 0 ? Number(faultKV) : ratedKV;
  if (!mvaRating || mvaRating <= 0 || !baseKV || baseKV <= 0) return null;
  return mvaRating / (Math.sqrt(3) * baseKV);
}

/**
 * @param {any} comp
 * @param {any[]} comps
 * @param {Map<string, any>} compMap
 * @param {CableResolver|null} cableResolver
 * @param {IecCorrections|null} [corrections] IEC 60909 impedance corrections; null for ANSI
 */
function buildImpedancePath(comp, comps, compMap, cableResolver, corrections = null) {
  const segments = [];
  const assumptions = [];
  const requiredInputs = [];
  const visited = new Set();
  let current = comp;
  // Cumulative factor referring segments found further upstream (above each
  // transformer crossed so far) to the study bus voltage.
  let referral = 1;
  const referred = segment => (referral === 1 ? segment : {
    ...segment,
    rOhm: (segment.rOhm || 0) * referral,
    xOhm: (segment.xOhm || 0) * referral
  });
  const addConductor = resolved => {
    if (resolved?.segment) segments.unshift(referred(resolved.segment));
    (resolved?.assumptions || []).forEach(message => {
      if (message && !assumptions.includes(message)) assumptions.push(message);
    });
    (resolved?.requiredInputs || []).forEach(message => {
      if (message && !requiredInputs.includes(message)) requiredInputs.push(message);
    });
  };
  if (isConductorSegment(comp)) addConductor(cableResolver?.segment(comp));

  while (current?.id && !visited.has(current.id)) {
    visited.add(current.id);
    const parent = findParentInfo(current, comps, compMap, visited);
    if (!parent?.component) break;
    const { component: upstream, connection, reversed } = parent;
    if (connection) {
      addConductor(cableResolver?.resolve(connection, upstream, current));
      if (isConductorSegment(upstream)) addConductor(cableResolver?.segment(upstream));
      if (upstream.type === 'transformer') {
        const ports = transformerConnectionPorts(upstream, connection, reversed);
        const impedance = getTransformerImpedance(upstream, ports.transformerPort, corrections);
        if (!ports.upstreamVoltageKV || !ports.currentVoltageKV) {
          requiredInputs.push('Transformer winding voltages are required to refer upstream impedance to the fault-bus base.');
        }
        if (hasImpedance(impedance)) {
          segments.unshift(referred({
            type: 'transformer',
            tag: componentIdentity(upstream),
            source: 'One-Line transformer data',
            method: 'percent-impedance',
            rOhm: impedance.r,
            xOhm: impedance.x,
            upstreamVoltageKV: ports.upstreamVoltageKV,
            downstreamVoltageKV: ports.currentVoltageKV,
            referralRatioSquared: ports.upstreamVoltageKV && ports.currentVoltageKV
              ? (ports.currentVoltageKV / ports.upstreamVoltageKV) ** 2
              : null
          }));
        }
        const outPort = normalizePortIndex(reversed ? connection?.targetPort : connection?.sourcePort);
        const inPort = transformerInputPort(upstream, comps, compMap, visited);
        referral *= transformerReferralFactor(upstream, outPort, inPort);
      }
    }
    current = upstream;
  }

  if (current && isSourceComponent(current)) {
    const impedance = getSourceImpedance(current, corrections);
    if (current.type === 'generator') {
      const tag = componentIdentity(current) || 'Generator';
      const rating = getGeneratorRating(current);
      if (!rating.xdppPu) requiredInputs.push(`${tag}: enter the generator's subtransient reactance X"d (pu).`);
      rating.notes.forEach(note => assumptions.push(`${tag}: ${note}`));
    }
    if (hasImpedance(impedance)) {
      segments.unshift(referred({
        type: 'source',
        tag: componentIdentity(current),
        source: 'One-Line source data',
        method: 'thevenin',
        rOhm: impedance.r,
        xOhm: impedance.x,
        sourceVoltageKV: directNominalVoltageKV(current)
      }));
    }
  }

  return { segments, assumptions, requiredInputs };
}

function directNominalVoltageKV(comp) {
  return pickKV(comp, ['kV', 'kv', 'baseKV', 'voltage', 'volts', 'rated_kv']);
}

/** Resolve the nameplate voltage base at a fault node, excluding prefault overrides. */
function computeNominalFaultKV(comp, comps, compMap, visited = new Set()) {
  if (!comp?.id || visited.has(comp.id)) return null;
  visited.add(comp.id);
  const direct = directNominalVoltageKV(comp);
  if (direct && direct > 0) return direct;
  const parent = findParentInfo(comp, comps, compMap, visited);
  if (parent?.component) {
    const { component: upstream, connection, reversed } = parent;
    if (upstream.type === 'transformer' && connection) {
      const ports = transformerConnectionPorts(upstream, connection, reversed);
      if (ports.currentVoltageKV && ports.currentVoltageKV > 0) return ports.currentVoltageKV;
    }
    return computeNominalFaultKV(upstream, comps, compMap, visited);
  }
  return null;
}

function computePrefaultKV(comp, comps, compMap, cache, visited = new Set()) {
  if (!comp?.id) return 1;
  if (cache.has(comp.id)) return cache.get(comp.id);
  if (visited.has(comp.id)) return 1;
  visited.add(comp.id);
  const direct = pickKV(comp, ['prefault_voltage']);
  if (direct) {
    cache.set(comp.id, direct);
    visited.delete(comp.id);
    return direct;
  }
  const baseKV = pickKV(comp, ['baseKV']);
  if (baseKV && baseKV > 0) {
    cache.set(comp.id, baseKV);
    visited.delete(comp.id);
    return baseKV;
  }
  const candidateKV = pickKV(comp, ['voltage', 'volts', 'rated_kv', 'voltage_class', 'kV', 'kv', 'kv_ll']);
  if (candidateKV) {
    cache.set(comp.id, candidateKV);
    visited.delete(comp.id);
    return candidateKV;
  }
  if (comp.type === 'transformer') {
    const kv = getTransformerKVForPort(comp, 0) ?? getTransformerKVForPort(comp, 1);
    if (kv) {
      cache.set(comp.id, kv);
      visited.delete(comp.id);
      return kv;
    }
  }
  const parent = findParentInfo(comp, comps, compMap, visited);
  if (parent?.component) {
    const { component: upstream, connection, reversed } = parent;
    let upstreamKV;
    if (upstream.type === 'transformer' && connection) {
      const portIndex = normalizePortIndex(reversed ? connection?.targetPort : connection?.sourcePort);
      upstreamKV = getTransformerKVForPort(upstream, portIndex);
    }
    if (!upstreamKV) {
      upstreamKV = computePrefaultKV(upstream, comps, compMap, cache, visited);
    }
    cache.set(comp.id, upstreamKV);
    visited.delete(comp.id);
    return upstreamKV;
  }
  visited.delete(comp.id);
  cache.set(comp.id, 1);
  return 1;
}

/**
 * Symmetrical component short‑circuit engine with basic ANSI C37 and
 * IEC 60909 support. Bus components are treated as study nodes with sequence
 * impedances back to the source. Optional `sources` allows multiple
 * upstream contributions. Components may specify:
 *   - `prefault_voltage` (line‑to‑line kV)
 *   - sequence impedances `z1`,`z2`,`z0`
 *   - `xr_ratio` for momentary asymmetrical current
 *   - `method` ('ANSI' or 'IEC')
 */
export function runShortCircuit(modelOrOpts = {}, maybeOpts = {}) {
  let comps, opts, cables;
  if (Array.isArray(modelOrOpts)) {
    comps = modelOrOpts.filter(c => c && c.type !== 'annotation' && c.type !== 'dimension');
    opts = maybeOpts || {};
    cables = Array.isArray(opts.cables) ? opts.cables : [];
  } else if (modelOrOpts?.buses) {
    comps = modelOrOpts.buses.filter(c => c && c.type !== 'annotation' && c.type !== 'dimension');
    opts = maybeOpts || {};
    cables = Array.isArray(modelOrOpts.cables)
      ? modelOrOpts.cables
      : (Array.isArray(opts.cables) ? opts.cables : []);
  } else {
    opts = modelOrOpts || {};
    const oneLine = Array.isArray(opts.oneLine)
      ? { activeSheet: 0, sheets: opts.oneLine }
      : (opts.oneLine || getOneLine());
    const { sheets = [] } = oneLine;
    comps = Array.isArray(sheets[0]?.components)
      ? sheets.flatMap(s => s.components)
      : sheets;
    comps = comps.filter(c => c && c.type !== 'annotation' && c.type !== 'dimension');
    cables = Array.isArray(opts.cables) ? opts.cables : getCables();
  }
  // An off-page link pair is one point, so a drawing split across sheets is studied as one network.
  comps = /** @type {any[]} */ (joinSheetLinks(comps).components);
  const results = solveFaults(comps, cables, opts);
  reportTransformerSides(results, comps, cables, opts);
  return results;
}

const TWO_WINDING_SUBTYPES = new Set(['', 'two_winding', 'auto_transformer']);

/**
 * Winding voltages to report a transformer's fault levels at, null for one that was not entered, or null for
 * a unit that has no sides to report: a grounding bank, or one whose impedance was given directly.
 */
function reportableWindingKVs(xfmr) {
  const subtype = `${xfmr?.subtype || ''}`.trim().toLowerCase();
  if ((!TWO_WINDING_SUBTYPES.has(subtype) && subtype !== 'three_winding') || xfmr.z1 || xfmr.sources?.length) return null;
  const ports = subtype === 'three_winding' ? [0, 1, 2] : [0, 1];
  const shared = ['voltage', 'baseKV', 'prefault_voltage'];
  const kvs = ports.map(port => getTransformerKVForPort(xfmr, port));
  // A voltage read from a field every winding shares belongs to one of them, so it is not a second entry.
  const own = ports.map(port => pickKV(xfmr, transformerVoltageKeys(xfmr, port).filter(key => !shared.includes(key))) !== null);
  return kvs.map((kv, port) => (!kv || kv <= 0 || (!own[port] && kvs.some((other, index) => own[index] && other === kv)) ? null : kv));
}

/**
 * Gives every transformer result the fault level at each winding, at that winding's voltage. The result
 * itself becomes the side away from the source, whose current includes the transformer's own impedance.
 */
function reportTransformerSides(results, comps, cables, opts) {
  const { components, terminals } = splitAtWindings(comps, {
    windingKVs: reportableWindingKVs,
    isSource: isSourceComponent,
    tagOf: componentIdentity
  });
  if (!terminals.size) return;
  const ids = new Set([...terminals.values()].flatMap(({ windings }) => windings.map(winding => winding.id)));
  const sides = solveFaults(components, cables, opts, ids);
  terminals.forEach(({ feed, windings }, id) => {
    const original = results[id];
    if (!original) return;
    const tag = original.equipmentTag || id;
    const evaluated = windings.filter(winding => isFiniteNumber(sides[winding.id]?.threePhaseKA));
    const reported = evaluated.find(winding => winding.port !== feed) || evaluated[0] || windings.find(winding => sides[winding.id]);
    if (!reported) return;
    const { ct, pt_vt, instrument_transformers, ups, ibr } = original;
    const kept = Object.fromEntries(Object.entries({ ct, pt_vt, instrument_transformers, ups, ibr }).filter(([, value]) => value !== undefined));
    results[id] = {
      ...sides[reported.id],
      ...kept,
      equipmentTag: tag,
      reportedSide: reported.side,
      windings: windings.map(winding => windingResult(winding, sides[winding.id], tag))
    };
  });
}

/**
 * @param {any[]} comps
 * @param {any[]} cables
 * @param {any} opts
 * @param {Set<string> | null} [only] ids to report; every component when null
 */
function solveFaults(comps, cables, opts, only = null) {
  const isBusStudyNode = comp => comp?.subtype === 'Bus' || comp?.type === 'bus';
  const busNodes = comps.filter(isBusStudyNode);
  const hasBusNodes = busNodes.length > 0;
  const compMap = new Map();
  comps.forEach(comp => {
    if (!comp?.id) return;
    const existing = compMap.get(comp.id);
    if (!existing || (isBusStudyNode(comp) && !isBusStudyNode(existing))) {
      compMap.set(comp.id, comp);
    }
  });
  const impedanceCache = new Map();
  const iecCorrections = createIecCorrectionContext(opts);
  const cableResolver = createCableScheduleResolver(cables);
  const voltageCache = new Map();
  const protectiveLookupCache = new Map();
  const scaledDeviceCache = new Map();
  const tccSettings = loadTccSettings(opts);
  const protectiveDeviceLibrary = Array.isArray(opts.deviceCatalog)
    ? opts.deviceCatalog
    : defaultProtectiveDeviceCatalog;
  const protectiveDeviceMap = new Map(protectiveDeviceLibrary.map(device => [device.id, device]));
  const results = {};
  // Loops, closed ties and parallel sources are solved as one network. A plain radial tree keeps the
  // radial walk, whose result the network reproduces exactly.
  const motorModel = opts.motorContribution === 'off' ? null : createMotorModel(opts.operatingState || 'normal');
  const uniqueComps = comps.filter(comp => comp?.id && compMap.get(comp.id) === comp);
  const inverters = opts.inverterModel !== 'thevenin';
  const network = opts.solver === 'radial'
    ? null
    : solveShortCircuitNetwork(
      uniqueComps,
      createNetworkAdapter(cableResolver, iecCorrections, opts.operatingState || 'normal', motorModel, { inverters }),
      { baseMVA: opts.networkBaseMVA, all: opts.solver === 'network' }
    );
  // Arc flash asks how the current divides among the devices that would clear it (`splitCurrentAt`).
  const currentSplit = typeof opts.splitCurrentAt === 'function' && network && (network.solutions.size || network.notes.size)
    ? createFaultCurrentSplit(
      uniqueComps,
      createNetworkAdapter(cableResolver, iecCorrections, opts.operatingState || 'normal', motorModel, { inverters }),
      opts.splitCurrentAt,
      { baseMVA: opts.networkBaseMVA }
    )
    : null;
  // Negative sequence equals positive unless a generator carries its own negative-sequence reactance.
  const negativeNetwork = opts.solver !== 'radial' && uniqueComps.some(comp => comp?.type === 'generator' && (parseNumeric(pickValue(comp, 'x2_pu')) || 0) > 0)
    ? solveShortCircuitNetwork(
      uniqueComps,
      createNetworkAdapter(cableResolver, iecCorrections, opts.operatingState || 'normal', motorModel, { negative: true, inverters }),
      { baseMVA: opts.networkBaseMVA, all: true }
    )
    : null;
  const motorsPresent = Boolean(motorModel) && comps.some(comp => motorModel?.shunt(comp));
  // ANSI C37.010 interrupting duty (E/X with the rotating-machine reactance multipliers) is computed only on
  // an explicit ANSI run, and only above 1 kV (the guide is for high-voltage circuit breakers).
  const explicitAnsi = `${opts.method ?? ''}`.toUpperCase() === 'ANSI' || uniqueComps.some(comp => `${comp?.method ?? ''}`.toUpperCase() === 'ANSI');
  const interruptingModel = motorsPresent && explicitAnsi && opts.solver !== 'radial' ? createMotorModel(opts.operatingState || 'normal', { interrupting: true }) : null;
  const interruptingNetwork = interruptingModel
    ? solveShortCircuitNetwork(
      uniqueComps,
      createNetworkAdapter(cableResolver, iecCorrections, opts.operatingState || 'normal', interruptingModel, { inverters }),
      { baseMVA: opts.networkBaseMVA, all: false }
    )
    : null;

  const zeroNetwork = opts.zeroSequence === 'off'
    ? null
    : solveZeroSequenceNetwork(
      comps.filter(comp => comp?.id && compMap.get(comp.id) === comp),
      createZeroSequenceAdapter(
        createNetworkAdapter(cableResolver, iecCorrections, opts.operatingState || 'normal'),
        cableResolver,
        iecCorrections,
        isFiniteNumber(Number(opts.cableZeroSequenceRatio)) && Number(opts.cableZeroSequenceRatio) > 0 ? Number(opts.cableZeroSequenceRatio) : 1
      ),
      { baseMVA: opts.networkBaseMVA }
    );

  // Which contributors the nearest protective device separates from a fault bus: those on the far side
  // of it on the closed drawing. Their current passes the device; the rest does not.
  let closedAdjacency = null;
  const adjacency = () => {
    if (closedAdjacency) return closedAdjacency;
    const operatingState = opts.operatingState || 'normal';
    const isOpen = comp => OPENABLE_TYPES.has(`${comp?.type || ''}`.toLowerCase()) && isSwitchOpen(comp, operatingState);
    const graph = new Map();
    const link = (from, to) => {
      if (!graph.has(from)) graph.set(from, new Set());
      graph.get(from).add(to);
    };
    uniqueComps.forEach(comp => {
      if (isOpen(comp)) return;
      (comp.connections || []).forEach(conn => {
        const target = compMap.get(conn?.target);
        if (!target || target === comp || isOpen(target)) return;
        link(comp.id, target.id);
        link(target.id, comp.id);
      });
    });
    closedAdjacency = graph;
    return graph;
  };
  // In a loop the walk below sees one way round, so conductors with missing data are looked up over the
  // whole energized network: the solver would otherwise carry them as zero ohms without a word.
  const unresolvedConductors = uniqueComps.filter(comp => isConductorSegment(comp) && cableResolver.segment(comp).requiredInputs.length);
  const missingConductorInputs = comp => {
    if (!unresolvedConductors.length) return [];
    const reached = new Set([comp.id]);
    const queue = [comp.id];
    while (queue.length) {
      for (const next of adjacency().get(queue.shift()) || []) {
        if (reached.has(next)) continue;
        reached.add(next);
        queue.push(next);
      }
    }
    return unresolvedConductors.filter(item => reached.has(item.id)).flatMap(item => cableResolver.segment(item).requiredInputs);
  };
  const throughDeviceKA = (totalKA, node, faultComp) => {
    const device = findNearestProtectiveComponent(faultComp, comps, compMap, protectiveLookupCache);
    const graph = adjacency();
    if (!device?.id || !graph.has(device.id) || !graph.has(faultComp.id)) return null;
    const reached = new Set([faultComp.id]);
    const queue = [faultComp.id];
    while (queue.length) {
      const id = queue.shift();
      for (const next of graph.get(id) || []) {
        if (next === device.id || reached.has(next)) continue;
        reached.add(next);
        queue.push(next);
      }
    }
    const beyond = node.shares.filter(share => !reached.has(share.sourceId)).reduce((sum, share) => sum + share.fraction, 0);
    const beyondInjection = node.injections.filter(item => !reached.has(item.sourceId)).reduce((sum, item) => sum + item.kA, 0);
    return Math.max(0, (totalKA - node.injectionKA) * Math.min(1, Math.max(0, beyond)) + beyondInjection);
  };

  const missingImpedanceComponents = new Set();
  const defaultedLowImpedanceComponents = new Map();
  const cablesMissingImpedance = new Set();
  const cableDefaultTargets = new Set();
  const cableMissingTargets = new Set();

  const reverseConnectionMap = new Map();
  comps.forEach(component => {
    if (!component?.id || !component?.connections || !component.connections.length) return;
    component.connections.forEach(conn => {
      const targetId = conn?.target;
      if (!targetId) return;
      if (!reverseConnectionMap.has(targetId)) reverseConnectionMap.set(targetId, new Set());
      reverseConnectionMap.get(targetId).add(component.id);
    });
  });

  comps.forEach(component => {
    if (!['cable', 'busway'].includes(component?.type) || !component.id) return;
    const base = seriesOwnImpedance(component, cableResolver);
    if (Math.abs(base.r) >= 1e-9 || Math.abs(base.x) >= 1e-9) return;
    cablesMissingImpedance.add(component.id);
    (component.connections || []).forEach(conn => {
      if (typeof conn?.target === 'string') {
        cableDefaultTargets.add(conn.target);
        cableMissingTargets.add(conn.target);
      }
    });
    const upstream = reverseConnectionMap.get(component.id);
    if (upstream) {
      upstream.forEach(id => {
        if (typeof id === 'string') cableDefaultTargets.add(id);
      });
    }
  });

  const ensureNonZero = (z, comp, fallbackZ) => {
    const r = Number(z?.r);
    const x = Number(z?.x);
    if (!isFiniteNumber(r) || !isFiniteNumber(x)) {
      if (comp?.id) missingImpedanceComponents.add(comp.id);
      return null;
    }
    if (Math.abs(r) < 1e-9 && Math.abs(x) < 1e-9) {
      const isMissingConductorData = comp?.id
        && (cablesMissingImpedance.has(comp.id) || cableMissingTargets.has(comp.id));
      if (fallbackZ && !isMissingConductorData
        && (Math.abs(fallbackZ.r) >= 1e-9 || Math.abs(fallbackZ.x) >= 1e-9)) {
        return { r: fallbackZ.r, x: fallbackZ.x };
      }
      const isConductorMissing = (comp?.type === 'cable' || comp?.type === 'busway') && comp?.id && cablesMissingImpedance.has(comp.id);
      const isTargetOfMissingCable = comp?.id && cableDefaultTargets.has(comp.id);
      if ((isConductorMissing || isTargetOfMissingCable || isProtectionComponent(comp)) && comp?.id) {
        missingImpedanceComponents.add(comp.id);
      } else if (comp?.id) {
        missingImpedanceComponents.add(comp.id);
      }
      return null;
    }
    return { r, x };
  };

  comps.forEach(comp => {
    if (comp?.id && compMap.get(comp.id) !== comp) return;
    if (only && !only.has(comp?.id)) return;
    // Validate transformer winding bases before solving. A missing or
    // unsupported ratio must withhold the result instead of preserving an
    // upstream ohmic value as though it were already on the fault-bus base.
    const preflightPath = buildImpedancePath(comp, comps, compMap, cableResolver, iecCorrections);
    const networkNode = network?.solutions.get(comp.id) || null;
    const baseZ = networkNode
      ? networkNode.z
      : computeImpedance(comp, comps, compMap, impedanceCache, new Set(), cableResolver, iecCorrections);
    const fallbackZ = (!hasBusNodes || isBusStudyNode(comp))
      ? resolveUpstreamImpedance(comp, comps, compMap, impedanceCache, cableResolver, iecCorrections)
      : null;
    let z1 = comp.z1 ? toImpedance(comp.z1) : baseZ;
    const negativeNode = negativeNetwork?.solutions.get(comp.id) || null;
    let z2 = comp.z2 ? toImpedance(comp.z2) : negativeNode ? negativeNode.z : z1;
    const zeroNode = zeroNetwork?.solutions.get(comp.id) || null;
    let z0 = comp.z0
      ? toImpedance(comp.z0)
      : zeroNode ? (zeroNode.open ? { ...OPEN_ZERO_SEQUENCE } : zeroNode.z) : z1;

    const sourceList = Array.isArray(comp.sources) ? comp.sources : [];
    const hasInvalidSequenceInput = ['z1', 'z2', 'z0'].some(key => hasInvalidImpedanceField(comp, key))
      || sourceList.some(source => ['z1', 'z2', 'z0'].some(key => {
        const value = source?.[key]
          ?? source?.impedance
          ?? (!source?.z1 && !source?.z2 && !source?.z0 ? source : undefined);
        return hasInvalidImpedanceField(source, key) || hasNonFiniteImpedance(value);
      }));
    if (hasInvalidSequenceInput) {
      missingImpedanceComponents.add(comp.id);
      z1 = null;
      z2 = null;
      z0 = null;
    }
    if (!hasInvalidSequenceInput && sourceList.length) {
      z1 = ensureNonZero(sourceList.reduce((acc, src) => combineParallel(acc, toImpedance(src.z1 || src.impedance || src)), z1), comp, fallbackZ);
      z2 = ensureNonZero(sourceList.reduce((acc, src) => combineParallel(acc, toImpedance(src.z2 || src.impedance || src)), z2), comp, fallbackZ);
      z0 = ensureNonZero(sourceList.reduce((acc, src) => combineParallel(acc, toImpedance(src.z0 || src.impedance || src)), z0), comp, fallbackZ);
    } else {
      z1 = ensureNonZero(z1, comp, fallbackZ);
      z2 = ensureNonZero(z2, comp, fallbackZ);
      z0 = ensureNonZero(z0, comp, fallbackZ);
    }

    const prefaultKV = computePrefaultKV(comp, comps, compMap, voltageCache);
    const methodCandidate = comp.method ?? opts.method ?? (prefaultKV > 1 ? 'IEC' : 'ANSI');
    const method = typeof methodCandidate === 'string'
      ? methodCandidate.toUpperCase()
      : (prefaultKV > 1 ? 'IEC' : 'ANSI');

    // Share of the bus current that comes from the sources (the rest is running motors).
    const motorShare = networkNode ? Math.min(1, networkNode.shares.filter(share => share.kind === 'motor').reduce((sum, share) => sum + share.fraction, 0)) : 0;
    const sourceFraction = 1 - motorShare;
    // Converter current (added to the Thevenin-driven current) and the effect of source EMF angles.
    const injectionKA = networkNode ? networkNode.injectionKA : 0;
    const emfFactor = networkNode ? networkNode.emfFactor : 1;
    let entry;
    // The radial walk cannot refer a three-winding transformer; where the network solved this bus it
    // has already checked every winding voltage on the way, so that one message does not apply.
    const windingVoltageMessage = /winding voltages are required/i;
    const preflightRequired = networkNode ? preflightPath.requiredInputs.filter(message => !windingVoltageMessage.test(message)) : preflightPath.requiredInputs;
    const missingInputs = [...new Set([...preflightRequired, ...(networkNode?.meshed ? missingConductorInputs(comp) : [])])];
    if (!z1 || !z2 || !z0) missingInputs.push('Finite, non-zero positive/negative/zero-sequence impedance data is required.');
    if (!isFiniteNumber(prefaultKV) || prefaultKV <= 0) missingInputs.push('A finite, positive prefault line-to-line voltage is required.');
    if (cableMissingTargets.has(comp.id) || cablesMissingImpedance.has(comp.id)) {
      missingInputs.push('Connected cable or busway impedance data is incomplete.');
    }
    let incomplete = missingInputs.length > 0;
    if (method === 'IEC') {
      // Near-to-generator decay (IEC 60909-0 §8): when the terminal infeed is a
      // synchronous machine it supplies the whole initial current at this bus, so
      // I"kG = I"k3 and μ applies to all of it. Any other source type leaves
      // generatorRatedCurrentKA null, which yields μ = 1.
      // A node solved as a network may be fed by several sources, so no single machine supplies it
      // all: mu stays 1, which is the conservative value.
      // With a single source (a tree, with or without motors) the source path still names the machine
      // behind this bus; only its share of the current is the generator contribution.
      const terminalSource = networkNode?.meshed ? null : findTerminalSource(comp, comps, compMap);
      const nominalFaultKV = computeNominalFaultKV(comp, comps, compMap) || prefaultKV;
      const iRatedKA = generatorRatedCurrentKA(terminalSource, nominalFaultKV);
      const c = iecCFactor(prefaultKV, opts.cMode || 'max', opts.lvTolerancePct ?? 10);
      const ikTotalKA = !incomplete && c ? ((prefaultKV * c) / Math.sqrt(3)) / mag(z1) : null;

      // Delegate to the full IEC 60909-0:2016 engine
      const iecFields = incomplete ? {
        validity: 'unevaluated',
        calculationStatus: 'incomplete',
        requiredInputs: missingInputs,
        warnings: [],
        provenance: { standard: 'IEC 60909-0:2016', method: 'equivalent-voltage-source' },
        modelLimits: {
          thermalEquivalent: 'Screening-only simplified m+n approximation; verify against the adopted study method before issue.',
          nearGeneratorThermal: 'Near-generator thermal decay is not a validated time-domain integration.'
        },
        cFactor: null,
        kappa: null,
        mu: null,
        nearToGenerator: false,
        generatorRatioIkgIrg: null,
        threePhaseKA: null,
        lineToLineKA: null,
        lineToGroundKA: null,
        doubleLineGroundKA: null,
        doubleLineGroundPhaseBKA: null,
        doubleLineGroundPhaseCKA: null,
        doubleLineGroundEarthKA: null,
        ip: null,
        Ib: null,
        Ith: null,
        asymKA: null
      } : computeIEC60909Bus({
        z1,
        z2,
        z0,
        prefaultKV,
        cMode: opts.cMode || 'max',
        lvTolerancePct: opts.lvTolerancePct ?? 10,
        faultDurationS: opts.faultDurationS ?? 1.0,
        freqHz: opts.freqHz ?? 50,
        xrOverride: Math.abs(comp.xr_ratio || 0) > 0 ? Math.abs(comp.xr_ratio) : null,
        generatorContributionKA: iRatedKA === null || ikTotalKA === null ? null : ikTotalKA * sourceFraction,
        generatorRatedCurrentKA: iRatedKA,
        minTimeDelayS: opts.minTimeDelayS ?? 0.05
      });
      entry = {
        method: 'IEC',
        prefaultKV: Number(prefaultKV.toFixed(3)),
        ...iecFields
      };
      if (!incomplete && (emfFactor !== 1 || injectionKA > 0) && isFiniteNumber(entry.threePhaseKA) && entry.threePhaseKA > 0) {
        // Converter current and EMF angles act on the three-phase current; the peak, breaking, thermal
        // and asymmetrical values follow it in proportion.
        const factor = (entry.threePhaseKA * emfFactor + injectionKA) / entry.threePhaseKA;
        for (const key of ['threePhaseKA', 'ip', 'Ib', 'Ith', 'asymKA']) {
          if (isFiniteNumber(entry[key])) entry[key] = Number((entry[key] * factor).toFixed(2));
        }
      }
      if (!incomplete && networkNode?.convertersOnly) {
        // Fed only by converters: there is no Thevenin impedance, and the current is the converters' limit.
        entry.threePhaseKA = Number(injectionKA.toFixed(2));
        entry.Ib = entry.threePhaseKA;
        for (const key of ['ip', 'Ith', 'asymKA']) entry[key] = null;
      }
      // Induction motors with a known pole count decay before the contacts part (IEC 60909-0 §9.1.2):
      // I_bM = mu q I"kM. That lowers the breaking current I_b only; the initial current is untouched.
      if (!incomplete && networkNode && motorModel && networkNode.motors > 0 && isFiniteNumber(entry.Ib)) {
        const tMin = opts.minTimeDelayS ?? 0.05;
        const driven = entry.threePhaseKA - injectionKA;
        let reduction = 0;
        let decayed = 0;
        let undecayed = 0;
        for (const share of networkNode.shares) {
          if (share.kind !== 'motor' || !(share.magnitude > 0)) continue;
          const rating = motorModel.ratings.get(share.sourceId);
          if (!rating) continue;
          if (!rating.poles || !rating.kw) { undecayed += 1; continue; }
          // IEC applies mu q to each motor's own current and adds breaking currents as magnitudes.
          const ikMotorKA = share.magnitude * driven;
          const ratedCurrentKA = rating.kva / (Math.sqrt(3) * prefaultKV);
          const result = motorBreakingCurrent({ ikMotorKA, ratedCurrentKA, powerPerPolePairMW: rating.kw / 1000 / (rating.poles / 2), minTimeDelayS: tMin });
          reduction += ikMotorKA - result.ibKA;
          decayed += 1;
        }
        if (decayed > 0) {
          entry.Ib = Number(Math.max(0, entry.Ib - reduction).toFixed(2));
          entry.motorBreaking = { decayedMotors: decayed, motorsWithoutPoleData: undecayed, reductionKA: Number(reduction.toFixed(3)), minTimeDelayS: tMin };
        }
      }
    } else {
      // ANSI/IEEE C37 calculation (unchanged)
      const vFactor = comp.v_factor || 1.05;
      const V = (prefaultKV * vFactor) / Math.sqrt(3); // phase voltage in kV

      const I3 = incomplete ? null : (V / mag(z1)) * emfFactor + injectionKA;
      const lineGroundImpedance = incomplete ? null : add(add(z1, z2), z0);
      const lineLineImpedance = incomplete ? null : add(z1, z2);
      const ILG = incomplete ? null : (3 * V) / mag(lineGroundImpedance);
      const ILL = incomplete ? null : (Math.sqrt(3) * V) / mag(lineLineImpedance);
      const dlg = incomplete ? null : computeDoubleLineGroundCurrents({ phaseVoltage: V, z1, z2, z0 });
      const IDLG = dlg?.compatibilityKA ?? null;
      const singularLineGround = lineGroundImpedance
        && Math.hypot(lineGroundImpedance.r, lineGroundImpedance.x) <= 1e-12;
      const singularLineLine = lineLineImpedance
        && Math.hypot(lineLineImpedance.r, lineLineImpedance.x) <= 1e-12;
      if (!incomplete && (singularLineGround || singularLineLine)
        || ![I3, ILG, ILL, IDLG].every(Number.isFinite)) {
        incomplete = true;
        missingInputs.push('Sequence impedance network is singular or produced a non-finite fault current.');
      }

      // asymKA is the half-cycle PEAK (crest): I3·√2·(1 + e^(−π/(X/R))), not an rms value.
      // X/R for the DC offset: the bus's entered xr_ratio, else the solved positive-sequence impedance
      // (the same choice the IEC path makes). Without the fallback a bus with no xr_ratio got no DC offset.
      const xrEntered = Math.abs(comp.xr_ratio || 0);
      const xr = xrEntered > 0 ? xrEntered : (incomplete ? null : xrFromImpedance(z1));
      const asym = isFiniteNumber(I3) && isFiniteNumber(xr)
        ? I3 * Math.SQRT2 * (1 + Math.exp(-Math.PI / Math.max(xr, 0.01)))
        : null;

      const interruptingNode = interruptingNetwork?.solutions.get(comp.id) || null;
      /** @type {{ interruptingKA?: number, interruptingBasis?: string, interruptingAssumptions?: string[] }} */
      const interruptingFields = {};
      if (!incomplete && interruptingNode && prefaultKV > 1 && isFiniteNumber(I3)) {
        // E/X with the C37.010 reactance multipliers. The remote and local AC-decay E/X multipliers of the
        // guide's Figs 8 and 9 are not applied, so this is not the complete interrupting duty.
        const interrupting = (V / mag(interruptingNode.z)) * interruptingNode.emfFactor + interruptingNode.injectionKA;
        interruptingFields.interruptingKA = Number(Math.min(interrupting, I3).toFixed(2));
        interruptingFields.interruptingBasis = 'ANSI/IEEE C37.010 E/X with rotating-machine reactance multipliers; the AC-decay E/X multipliers (Figs 8 and 9) are not applied.';
        interruptingFields.interruptingAssumptions = [...(interruptingModel?.assumptions ?? [])];
      }

      entry = {
        method: 'ANSI',
        ...interruptingFields,
        prefaultKV: Number(prefaultKV.toFixed(3)),
        validity: incomplete ? 'unevaluated' : 'evaluated',
        calculationStatus: incomplete ? 'incomplete' : 'screening-only',
        requiredInputs: incomplete ? missingInputs : [],
        warnings: [],
        provenance: { standard: 'ANSI/IEEE C37', method: 'symmetrical-components' },
        modelLimits: { doubleLineGround: 'B/C faulted-phase RMS currents and earth residual are computed from complex symmetrical components; compatibility current is max(B,C).' },
        threePhaseKA: isFiniteNumber(I3) ? Number(I3.toFixed(2)) : null,
        asymKA: isFiniteNumber(asym) ? Number(asym.toFixed(2)) : null,
        asymXR: isFiniteNumber(asym) && isFiniteNumber(xr) ? Number(xr.toFixed(2)) : null,
        asymXRBasis: isFiniteNumber(asym) ? (xrEntered > 0 ? 'entered' : 'network') : null,
        lineToGroundKA: isFiniteNumber(ILG) ? Number(ILG.toFixed(2)) : null,
        lineToLineKA: isFiniteNumber(ILL) ? Number(ILL.toFixed(2)) : null,
        doubleLineGroundKA: !incomplete && isFiniteNumber(IDLG) ? Number(IDLG.toFixed(2)) : null,
        doubleLineGroundPhaseBKA: !incomplete && dlg ? Number(dlg.phaseBKA.toFixed(2)) : null,
        doubleLineGroundPhaseCKA: !incomplete && dlg ? Number(dlg.phaseCKA.toFixed(2)) : null,
        doubleLineGroundEarthKA: !incomplete && dlg ? Number(dlg.earthKA.toFixed(2)) : null
      };
      if (incomplete) {
        entry.validity = 'unevaluated';
        entry.calculationStatus = 'incomplete';
        entry.requiredInputs = [...new Set(missingInputs)];
        entry.threePhaseKA = null;
        entry.asymKA = null;
        entry.lineToGroundKA = null;
        entry.lineToLineKA = null;
      }
    }

    const lowImpedanceWarning = defaultedLowImpedanceComponents.get(comp.id);
    if (lowImpedanceWarning) {
      entry.warnings = [lowImpedanceWarning];
    } else if (missingImpedanceComponents.has(comp.id)) {
      entry.warnings = ['Impedance data missing; affected currents were withheld until finite source and sequence impedances are provided.'];
    }

    const path = buildImpedancePath(comp, comps, compMap, cableResolver, iecCorrections);
    const nominalFaultKV = computeNominalFaultKV(comp, comps, compMap) || prefaultKV;
    entry.equipmentTag = componentIdentity(comp) || comp.id;
    entry.impedanceProvenance = {
      totalR: z1 && isFiniteNumber(Number(z1.r)) ? Number(z1.r) : null,
      totalX: z1 && isFiniteNumber(Number(z1.x)) ? Number(z1.x) : null,
      faultBusVoltageKV: isFiniteNumber(Number(nominalFaultKV)) ? Number(nominalFaultKV) : null,
      segments: networkNode?.meshed ? [] : path.segments
    };
    if (zeroNode && !comp.z0) {
      // Recorded where the calculation is explained, not as warnings: a warning on every result would
      // replace the over-duty verdict in the alerts.
      entry.impedanceProvenance.zeroSequence = { solver: 'network', open: zeroNode.open, assumptions: zeroNode.assumptions };
    } else if (zeroNetwork?.notes.has(comp.id) && !comp.z0) {
      // Not a warning: this is the long-standing default, and it applies to every drawing whose
      // transformer data is incomplete. It is recorded where the calculation is explained.
      entry.impedanceProvenance.zeroSequence = { solver: 'positive-sequence-assumed', reason: zeroNetwork.notes.get(comp.id) };
    }
    if (networkNode) {
      entry.impedanceProvenance.solver = 'network';
      entry.impedanceProvenance.network = {
        nodes: networkNode.nodes,
        sources: networkNode.sources,
        meshed: networkNode.meshed,
        sourceShares: networkNode.shares
          .filter(share => share.kind === 'source' && share.fraction > 0.0005)
          .map(share => ({
            sourceId: share.sourceId,
            tag: componentIdentity(compMap.get(share.sourceId)) || share.sourceId,
            sharePct: Number((share.fraction * 100).toFixed(1))
          }))
      };
      if (injectionKA > 0) {
        entry.impedanceProvenance.network.injectionKA = Number(injectionKA.toFixed(3));
        entry.impedanceProvenance.network.injections = networkNode.injections.filter(item => item.kA > 0.0005).map(item => ({
          sourceId: item.sourceId,
          tag: componentIdentity(compMap.get(item.sourceId)) || item.sourceId,
          kA: Number(item.kA.toFixed(3))
        }));
      }
      if (emfFactor !== 1) entry.impedanceProvenance.network.emfFactor = Number(emfFactor.toFixed(4));
      if (networkNode.convertersOnly) entry.impedanceProvenance.network.convertersOnly = true;
      // An upper bound only, kept out of lineToGroundKA and the duty checks: a converter limits the
      // current in each phase it drives, so it can add at most its limit current to a ground fault, and
      // nothing where there is no zero-sequence path. No standard is cited for this bound.
      if (injectionKA > 0 && isFiniteNumber(entry.lineToGroundKA) && entry.lineToGroundKA > 0 && !networkNode.convertersOnly && !(zeroNode?.open)) {
        entry.impedanceProvenance.network.converterGroundFaultBound = { lineToGroundKA: Number((entry.lineToGroundKA + injectionKA).toFixed(2)), addedKA: Number(injectionKA.toFixed(3)) };
      }
      if (networkNode.motors > 0 && motorModel) {
        const radialZ = computeImpedance(comp, comps, compMap, impedanceCache, new Set(), cableResolver, iecCorrections);
        entry.impedanceProvenance.network.motors = {
          count: networkNode.shares.filter(share => share.kind === 'motor' && share.fraction > 0.0005).length,
          sharePct: Number((motorShare * 100).toFixed(1)),
          assumptions: [...motorModel.assumptions],
          ...(isFiniteNumber(radialZ?.r) && isFiniteNumber(radialZ?.x) && !networkNode.meshed ? { sourcePath: { r: radialZ.r, x: radialZ.x } } : {})
        };
      }
    } else if (network?.notes.has(comp.id)) {
      entry.warnings = [...new Set([...(entry.warnings || []), `Solved radially: ${network.notes.get(comp.id)}`])];
      // Said in the calculation, not as a further warning (a warning would replace the duty verdict).
      if (motorsPresent) entry.impedanceProvenance.motorContribution = { included: false, reason: network.notes.get(comp.id) };
    }
    entry.provenance = {
      ...(entry.provenance || {}),
      impedance: entry.impedanceProvenance
    };
    if (path.assumptions.length) {
      entry.warnings = [...new Set([...(entry.warnings || []), ...path.assumptions])];
    }
    const pathRequired = networkNode ? path.requiredInputs.filter(message => !windingVoltageMessage.test(message)) : path.requiredInputs;
    if (pathRequired.length) {
      entry.requiredInputs = [...new Set([...(entry.requiredInputs || []), ...pathRequired])];
    }
    if (incomplete) {
      entry.warnings = [...new Set([...(entry.warnings || []), 'Short-circuit currents were not evaluated because required network inputs are incomplete.'])];
    }
    if (!entry.warnings?.length) delete entry.warnings;
    if (!entry.requiredInputs?.length) delete entry.requiredInputs;
    // An impedance or source entered on the component itself is outside the network, so nothing says how it divides.
    if (currentSplit && !comp.z1 && !sourceList.length && isFiniteNumber(entry.threePhaseKA)) {
      const totalKA = entry.threePhaseKA;
      const split = currentSplit(comp.id, totalKA);
      if (split) entry.faultCurrentSplit = { ...split, afterOpening: openedIds => currentSplit(comp.id, totalKA, openedIds) };
    }

    recordProtectionLetThrough(
      entry,
      comp,
      comps,
      compMap,
      protectiveLookupCache,
      scaledDeviceCache,
      tccSettings,
      protectiveDeviceMap,
      networkNode ? throughDeviceKA(entry.threePhaseKA, networkNode, comp) : null
    );
    const ct = resolveCtForComponent(comp, comps, compMap);
    if (ct) entry.ct = ct;
    const ptVt = resolvePtVtForComponent(comp, comps, compMap);
    if (ptVt) entry.pt_vt = ptVt;
    if (ct || ptVt) {
      entry.instrument_transformers = {
        ...(ct ? { ct } : {}),
        ...(ptVt ? { pt_vt: ptVt } : {})
      };
    }
    const ups = resolveUpsForComponent(comp, comps, compMap);
    if (ups) entry.ups = ups;
    const ibr = resolveIBRForComponent(comp, comps, compMap);
    if (ibr) entry.ibr = ibr;
    results[comp.id] = entry;
  });

  return results;
}
