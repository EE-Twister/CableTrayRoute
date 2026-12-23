// @ts-check
// The series impedance of a cable drawn on the One-Line, or of a Cable Schedule row, in ohms.
//
// Short circuit and load flow both take a cable's ohms from here, so the same drawing gives both studies
// the same cable. docs/short-circuit-network-solver.md ("Drawn cables") lists what counts, and in which order.
import { isFiniteNumber } from '../utils/finiteNumber.mjs';
import { computeImpedanceFromPerKm } from '../utils/cableImpedance.js';
import { cableLengthFt, drawnSymbolLengthFt } from '../utils/cableLength.mjs';
import { awgSizeProblem, conductorMaterialOf, parseConductorSize } from '../utils/conductorSize.mjs';
import { table9Impedance } from '../src/necTable9.mjs';
import { isAluminumName } from './conductorData.mjs';
import { CONNECTIONS_AS_DRAWN, DRAWN_THE_OTHER_WAY } from './feedDirection.mjs';

/**
 * @typedef {{
 *   resolve: (connection: any, upstream: any, downstream: any) => any,
 *   segment: (comp: any) => any,
 *   rowOfSegment: (comp: any) => any,
 *   rowOfConnection: (connection: any, upstream: any, downstream: any) => any
 * }} CableResolver
 */

export function toImpedance(value) {
  if (!value || typeof value !== 'object') return { r: 0, x: 0 };
  const r = Number(value.r);
  const x = Number(value.x);
  return {
    r: isFiniteNumber(r) ? r : 0,
    x: isFiniteNumber(x) ? x : 0
  };
}

/**
 * Ohms of a cable, busway or feeder from its length and its ohms per 1000 ft or per km, for one set.
 * @param {any} comp a drawn symbol, or a cable record when `readLength` is cableLengthFt
 * @param {(record: any) => number} [readLength] how to read the length of `comp` itself
 */
export function deriveLinearSegmentImpedance(comp, readLength = drawnSymbolLengthFt) {
  if (!comp || typeof comp !== 'object') return null;
  const chosen = [comp.props?.cable, comp.cable];
  const containers = [comp, comp.props, comp.props?.cable, comp.parameters, comp.cable].filter(v => v && typeof v === 'object');
  let lengthFt = 0;
  let rPerKft = null;
  let xPerKft = null;
  let rPerKm = null;
  let xPerKm = null;
  for (const container of containers) {
    if (!lengthFt) lengthFt = chosen.includes(container) ? cableLengthFt(container) : readLength(container);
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
  if (!lengthFt) return null;
  if (isFiniteNumber(rPerKft) && isFiniteNumber(xPerKft)) {
    return {
      r: (rPerKft * lengthFt) / 1000,
      x: (xPerKft * lengthFt) / 1000
    };
  }
  if (isFiniteNumber(rPerKm) || isFiniteNumber(xPerKm)) {
    const derived = computeImpedanceFromPerKm({
      resistancePerKm: rPerKm,
      reactancePerKm: xPerKm,
      length: lengthFt,
      unit: 'ft'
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

/** Conductor temperature of the NEC Table 9 resistances, deg C. */
const TABLE_9_TEMPERATURE_C = 75;
/**
 * Resistance at one conductor temperature over that at another: (1 + 0.004 (to - 20)) / (1 + 0.004 (from - 20)), for
 * copper and aluminum. https://www.phasetophase.nl/help/vision/9.8.1/en/iec_60909__algemeen.htm
 */
const resistanceFactor = (/** @type {number} */ toC, /** @type {number} */ fromC) => (1 + 0.004 * (toC - 20)) / (1 + 0.004 * (fromC - 20));

/** Ohms stored on a record as a total, zero when there are none. */
export function storedImpedance(comp) {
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

/** Drawn conductors: their impedance comes from the cable resolver, not from one field. @param {any} comp */
export function isConductorSegment(comp) {
  return [comp?.type, comp?.subtype].some(value => ['cable', 'busway', 'feeder'].includes(`${value || ''}`.trim().toLowerCase()));
}

export function hasImpedance(value) {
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

export function componentIdentity(component) {
  return firstIdentity(component, ['equipmentRef', 'loadRef', 'panelRef', 'ref', 'label', 'tag', 'name', 'id'])
    || firstIdentity(component?.props, ['tag', 'name', 'id']);
}

function cableIdentity(cable) {
  return firstIdentity(cable, ['tag', 'cable_tag', 'cableTag', 'cable_id', 'cableId', 'name', 'id']);
}

/** The tag a schedule row gives for one of its ends. @param {any} cable @param {'from' | 'to'} side */
export function cableEndpoint(cable, side) {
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

/** Sets in parallel, 1 when none are entered. @param {any} record */
export const parallelSets = record => Math.max(1, Math.floor(firstPositive(record, PARALLEL_FIELDS) ?? 1));

/** @param {any} record @param {string[]} fields @returns {number | null} */
function firstPositive(record, fields) {
  for (const field of fields) {
    const value = positiveNumber(record?.[field]);
    if (value) return value;
  }
  return null;
}

/**
 * The cable chooser stores its ohm-per-km values times the length as a total. That copy goes stale when the
 * length changes, and older ones took feet for inches, so a total in the same R to X proportion as the
 * per-length values is that product and not a separate entry.
 */
function isStoredProduct(stored, perLength) {
  const cross = Math.abs(stored.r * perLength.x - stored.x * perLength.r);
  return cross <= 0.01 * Math.hypot(stored.r, stored.x) * Math.hypot(perLength.r, perLength.x);
}

/**
 * Impedance of one cable record: ohms entered as a total, else ohms per length, else NEC Table 9 by size and
 * material. Per-length and Table 9 values are for one set, so parallel sets divide them.
 * @param {any} cable
 * @param {string} [where] where the inputs are entered, for the messages
 * @param {number | null} [temperatureC] conductor temperature to take a Table 9 resistance at; null leaves it at 75 deg C.
 *   Ohms that were entered are used as entered, since nothing says at what temperature they are.
 */
function scheduledCableImpedance(cable, where = 'in the Cable Schedule', temperatureC = null) {
  const tag = cableIdentity(cable) || 'Cable Schedule row';
  const parallelCount = firstPositive(cable, PARALLEL_FIELDS) || 1;
  const lengthFt = cableLengthFt(cable);
  const stored = storedImpedance(cable);
  const oneSet = toImpedance(deriveLinearSegmentImpedance(cable, cableLengthFt));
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

  // 'TBD' and the like are a size still to come, not a size that can't be read.
  const sizeEntry = firstIdentity(cable, SIZE_FIELDS);
  const size = /\d/.test(sizeEntry) ? sizeEntry : '';
  const enteredMaterial = firstIdentity(cable, MATERIAL_FIELDS);
  const sizeText = parseConductorSize(size);
  const material = conductorMaterialOf(enteredMaterial, size);
  const racewayMaterial = firstIdentity(cable, RACEWAY_FIELDS);
  const requiredInputs = [];
  const assumptions = [];

  // A size Table 9 can't look up is unsupported, whatever else is missing: no other ohms may stand in for it.
  const sizeProblem = size ? awgSizeProblem(size) : '';
  if (sizeProblem) {
    return {
      impedance: null,
      method: 'schedule-unsupported',
      requiredInputs: [`${tag}: the conductor size is not in the NEC Table 9 impedance library. ${sizeProblem}.`],
      assumptions
    };
  }
  if (!size) requiredInputs.push(`${tag}: provide conductor size ${where}.`);
  if (!material) requiredInputs.push(`${tag}: provide conductor material ${where}.`);
  if (!lengthFt) requiredInputs.push(`${tag}: provide a positive cable length ${where}.`);
  if (enteredMaterial && sizeText.material && isAluminumName(enteredMaterial) !== (sizeText.material === 'aluminum')) {
    assumptions.push(`${tag}: the size "${size}" and the material "${enteredMaterial}" disagree; ${enteredMaterial} was used.`);
  }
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
      r: (perMeter.R * (temperatureC === null ? 1 : resistanceFactor(temperatureC, TABLE_9_TEMPERATURE_C)) * lengthMeters) / parallelCount,
      x: (perMeter.X * lengthMeters) / parallelCount
    },
    method: 'nec-table-9',
    ...(temperatureC === null ? {} : { conductorTemperatureC: temperatureC }),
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
const outboundConnection = comp => (comp?.[CONNECTIONS_AS_DRAWN] || comp?.connections || []).find(connection => connection?.target) || null;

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
  const symbolLength = drawnSymbolLengthFt(symbol);
  return withoutBlanks({
    tag: chooser.tag || componentIdentity(comp),
    conductor_size: size,
    conductor_material: firstIdentity(chooser, MATERIAL_FIELDS) || firstIdentity(symbol, MATERIAL_FIELDS),
    raceway_material: firstIdentity(chooser, RACEWAY_FIELDS) || firstIdentity(symbol, RACEWAY_FIELDS),
    length_ft: (hasDrawnLineLength(comp) ? 0 : chooserLength) || symbolLength || chooserLength || null,
    parallel_count: firstPositive(chooser, PARALLEL_FIELDS) ?? firstPositive(symbol, PARALLEL_FIELDS),
    ...perLength,
    impedance: stored
  });
}

/** @param {any} derived */
const temperatureDetail = ({ conductorTemperatureC }) => (conductorTemperatureC ? { conductorTemperatureC } : {});

/** The conductor details a resolved cable reports with its ohms. */
function segmentDetails(derived) {
  return {
    ...(derived.lengthFt ? { lengthFt: Number(derived.lengthFt.toFixed(3)) } : {}),
    ...(derived.parallelCount ? { parallelCount: derived.parallelCount } : {}),
    ...(derived.size ? { conductorSize: derived.size } : {}),
    ...(derived.material ? { conductorMaterial: derived.material } : {}),
    ...(derived.racewayMaterial ? { racewayMaterial: derived.racewayMaterial } : {}),
    ...temperatureDetail(derived)
  };
}

/** @param {any} comp */
const isCableOrBusway = comp => [comp?.type, comp?.subtype].some(value => ['cable', 'busway'].includes(`${value || ''}`.trim().toLowerCase()));

/**
 * @param {any[]} [cables]
 * @param {{ temperatureC?: number | null }} [options] conductor temperature for NEC Table 9 resistances, else its own 75 deg C
 */
export function createCableScheduleResolver(cables = [], { temperatureC = null } = {}) {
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
      length_ft: drawnLineLength ? null : cableLengthFt(row) || null,
      parallel_count: firstPositive(row, PARALLEL_FIELDS)
    });
    const rowNamesConductor = firstIdentity(row, SIZE_FIELDS) || hasImpedance(storedImpedance(row))
      || ['resistance_per_km', 'r_ohm_per_km', 'r_ohm_per_kft'].some(field => positiveNumber(row[field]));
    if (!rowNamesConductor) return { ...drawn, ...fromRow };
    const { conductor_material, raceway_material, length_ft, parallel_count } = drawn;
    // The length chosen above is the only one, so the row's own fields do not decide again.
    return { ...row, length: null, ...withoutBlanks({ conductor_material, raceway_material, length_ft, parallel_count }), ...fromRow };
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
    const derived = scheduledCableImpedance(record, row ? 'in the Cable Schedule' : 'on the One-Line cable or its Cable Schedule row', temperatureC);
    const tag = cableIdentity(row) || drawn.tag || 'One-Line cable';
    const feeder = !row && !isCableOrBusway(comp);
    // The cable symbol has no raceway field, so that assumption is stated in the segment, not as a warning.
    const assumptions = row ? derived.assumptions : derived.assumptions.filter(message => !message.includes('raceway material is missing'));
    const requiredInputs = feeder && !derived.impedance ? [] : [...derived.requiredInputs];
    if (link && !row) requiredInputs.unshift(`${link}: add the referenced cable to the Cable Schedule or correct the Cable Record link on ${componentIdentity(comp)}.`);
    const result = {
      tag,
      impedance: derived.impedance,
      method: derived.method,
      fromSchedule: Boolean(row),
      missingLink: link && !row ? link : '',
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

  /** Rows by their two ends, so a large drawing does not search the whole schedule for every wire. */
  const byEndpoints = new Map();
  /** @type {(from: string, to: string) => string} */
  const endpointKey = (from, to) => JSON.stringify([normalizedIdentity(from), normalizedIdentity(to)]);
  schedule.forEach(cable => {
    const key = endpointKey(cableEndpoint(cable, 'from'), cableEndpoint(cable, 'to'));
    if (!byEndpoints.has(key)) byEndpoints.set(key, []);
    byEndpoints.get(key).push(cable);
  });
  function endpointMatches(upstream, downstream) {
    const from = componentIdentity(upstream);
    const to = componentIdentity(downstream);
    return from && to ? byEndpoints.get(endpointKey(from, to)) || [] : [];
  }

  /** The row a wire stands for: the one it names, else the only row between the same two ends. */
  function matchConnection(connection, upstream, downstream) {
    const inlineCable = connection?.cable && typeof connection.cable === 'object' ? connection.cable : null;
    const requestedIdentity = firstIdentity(connection, ['cableRef', 'cable_ref', 'cableTag', 'cable_tag', 'cableId', 'cable_id'])
      || cableIdentity(inlineCable);
    let scheduledCable = requestedIdentity ? byIdentity.get(normalizedIdentity(requestedIdentity)) : null;
    let matches = [];
    if (!scheduledCable) {
      matches = endpointMatches(upstream, downstream);
      // A wire drawn from the load up to its supply can have a row that names its ends in that order.
      if (!matches.length && connection?.[DRAWN_THE_OTHER_WAY]) matches = endpointMatches(downstream, upstream);
      if (matches.length === 1) scheduledCable = matches[0];
    }
    return { inlineCable, requestedIdentity, scheduledCable, matches };
  }

  function resolve(connection, upstream, downstream) {
    // The chooser writes a drawn cable's data to its outgoing connection as well.
    if (isCableOrBusway(connection?.[DRAWN_THE_OTHER_WAY] ? downstream : upstream)) return NOTHING;
    const { inlineCable, requestedIdentity, scheduledCable, matches } = matchConnection(connection, upstream, downstream);

    if (matches.length > 1 && !requestedIdentity) {
      return {
        impedance: null,
        segment: null,
        method: 'several-rows',
        assumptions: [],
        requiredInputs: [`Multiple Cable Schedule rows connect ${componentIdentity(upstream)} to ${componentIdentity(downstream)}; link the intended cable tag on the One-Line.`]
      };
    }

    if (repeatsDrawnCable(cableIdentity(scheduledCable) || requestedIdentity, upstream, downstream)) return NOTHING;

    if (scheduledCable) {
      const derived = scheduledCableImpedance(scheduledCable, undefined, temperatureC);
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
      const inlineDerived = inlineCable ? scheduledCableImpedance(inlineCable, undefined, temperatureC) : null;
      const missingLink = requestedIdentity
        ? `${requestedIdentity}: add the referenced cable to the Cable Schedule or correct the One-Line cable link.`
        : `Link the cable from ${componentIdentity(upstream)} to ${componentIdentity(downstream)} to a Cable Schedule row.`;
      return {
        impedance: inlineDerived?.impedance || null,
        method: inlineDerived?.method || 'schedule-incomplete',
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
          ...temperatureDetail(inlineDerived),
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

  return {
    resolve,
    segment,
    rowOfSegment: comp => rowForSegment(comp).row,
    rowOfConnection: (connection, upstream, downstream) => (isCableOrBusway(connection?.[DRAWN_THE_OTHER_WAY] ? downstream : upstream)
      ? null
      : matchConnection(connection, upstream, downstream).scheduledCable || null)
  };
}

export function scaleImpedance(z, k) {
  if (!isFiniteNumber(k) || k <= 0) return z;
  return { r: (z.r || 0) * k, x: (z.x || 0) * k };
}
