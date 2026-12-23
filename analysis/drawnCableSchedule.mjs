// @ts-check
// Shows Cable Schedule edits on the cables drawn on the One-Line. A drawn cable
// (a cable symbol, or the cable on a wire) keeps its own copy of the cable's
// data; without this, that copy still held the old size and length after the
// schedule was edited, and studies and the next One-Line save used it.

import { refreshCalculatedImpedance } from '../utils/cableImpedance.js';

/** @typedef {Record<string, any>} CableRecord */

/** Fields a drawn cable takes from its schedule row. Endpoints, phases and operating voltage come from the drawing. */
const SCHEDULE_FIELDS = Object.freeze([
  'cable_type', 'cable_rating', 'conductors', 'conductor_size', 'conductor_material',
  'resistance_per_km', 'reactance_per_km', 'zero_sequence_impedance', 'mutual_coupling',
  'operating_temp', 'ambient_temp', 'thermal_rating_ampacity', 'shield_armor',
  'impedance_per_length', 'capacitance_per_km', 'insulation_type', 'insulation_rating',
  'install_method', 'short_circuit_rating', 'grouping_factor',
  'resistance_temp_correction_coeff', 'core_configuration', 'ground_return_path_resistance',
  'terminal_temp_rating', 'ocpd_rating', 'parallel_count', 'power_factor', 'load_type', 'continuous_load',
  'conduit_material', 'raceway_material'
]);

/** Results the schedule recalculates; a blank one replaces an old result. */
const RESULT_FIELDS = Object.freeze(['calc_ampacity', 'voltage_drop_pct', 'sizing_warning', 'code_reference']);

/** A typed impedance belongs to the conductor and length it was entered for. */
const IMPEDANCE_BASIS_FIELDS = Object.freeze(['conductor_size', 'conductor_material', 'parallel_count', 'length']);

/** @param {unknown} value */
const token = value => String(value ?? '').trim().toLowerCase();
/** @param {unknown} value */
const isBlank = value => String(value ?? '').trim() === '';

/**
 * True when two stored values mean the same: '300.00' and 300 do.
 * @param {unknown} a
 * @param {unknown} b
 */
export function sameCableValue(a, b) {
  if (isBlank(a) || isBlank(b)) return isBlank(a) && isBlank(b);
  if (token(a) === token(b)) return true;
  return Number(a) === Number(b);
}

/**
 * The schedule tag of a drawn cable symbol; an untagged one uses its label.
 * @param {any} component
 * @returns {string}
 */
export function drawnCableTag(component) {
  return String(component?.cable?.tag || component?.label || component?.id || '').trim();
}

/**
 * Identifies a drawn cable for as long as it stays on the diagram, whatever
 * its tag: the cable symbol, or the wire by its two ends.
 * @param {any} component
 * @param {any} [wire]
 * @returns {string}
 */
export function drawnCableKey(component, wire) {
  if (!wire) return `${component.id}`;
  const sameEnds = component.connections.filter((/** @type {any} */ item) => item.target === wire.target);
  return `${component.id}>${wire.target}#${sameEnds.indexOf(wire)}`;
}

/** @param {any} connection */
function wireCableTag(connection) {
  return String(connection?.cable?.tag || '').trim();
}

/**
 * Find the schedule row of a drawn cable: by the stored link, which survives a
 * new tag in the schedule, then by tag.
 * @param {CableRecord[]} cables
 * @returns {(link: any, tag: string) => CableRecord | null}
 */
export function createCableRowFinder(cables) {
  /** @type {Map<string, CableRecord>} */
  const byId = new Map();
  /** @type {Map<string, CableRecord>} */
  const byTag = new Map();
  (Array.isArray(cables) ? cables : []).forEach(cable => {
    if (token(cable?.id) && !byId.has(token(cable.id))) byId.set(token(cable.id), cable);
    if (token(cable?.tag) && !byTag.has(token(cable.tag))) byTag.set(token(cable.tag), cable);
  });
  return (link, tag) => byId.get(token(link?.circuitId)) || byTag.get(token(tag)) || null;
}

/**
 * @param {CableRecord} cable
 * @param {CableRecord} row
 * @param {boolean} takeLength
 * @returns {CableRecord} the same object when the drawing already agrees
 */
function cableWithRow(cable, row, takeLength) {
  /** @type {CableRecord} */
  const next = { ...cable };
  let changed = false;
  /** @type {(field: string, value: any) => void} */
  const set = (field, value) => { next[field] = value; changed = true; };
  if (!isBlank(row.tag) && !isBlank(cable.tag) && token(row.tag) !== token(cable.tag)) set('tag', row.tag);
  SCHEDULE_FIELDS.forEach(field => {
    // A blank schedule cell keeps the drawn value: neither side is lost.
    if (isBlank(row[field]) || typeof row[field] === 'object' || sameCableValue(cable[field], row[field])) return;
    set(field, row[field]);
  });
  RESULT_FIELDS.forEach(field => {
    if (row[field] === undefined || typeof row[field] === 'object' || sameCableValue(cable[field], row[field])) return;
    set(field, row[field]);
  });
  if (takeLength && Number(row.length) > 0 && !sameCableValue(cable.length, row.length)) {
    set('length', row.length);
    // A length typed in the schedule is no longer measured from the drawing.
    next.manual_length = true;
  }
  if (!changed) return cable;
  if (cable.impedance && typeof cable.impedance === 'object') {
    const impedance = refreshCalculatedImpedance(cable.impedance, cable, next);
    if (impedance) next.impedance = impedance;
    else delete next.impedance;
    const basis = IMPEDANCE_BASIS_FIELDS.filter(field => !isBlank(cable[field]) && !sameCableValue(cable[field], next[field]));
    if (impedance === cable.impedance && basis.length && !next.impedance_entered_for) {
      next.impedance_entered_for = [cable.conductor_size, cable.length && `${cable.length} ft`].filter(Boolean).join(', ');
    }
  }
  return next;
}

/**
 * @param {any} connection
 * @param {CableRecord} row
 * @param {boolean} takeLength
 * @param {CableRecord} cable the cable the wire's own values were copied from
 */
function wireWithRow(connection, row, takeLength, cable) {
  const next = cableWithRow(cable, row, takeLength);
  /** @type {Record<string, any>} */
  const wire = { ...connection };
  if (connection.cable === cable) wire.cable = next;
  if (!isBlank(connection.conductors) && !isBlank(row.conductors)) wire.conductors = sameCableValue(connection.conductors, row.conductors) ? connection.conductors : row.conductors;
  if (connection.impedance && typeof connection.impedance === 'object') {
    const impedance = refreshCalculatedImpedance(connection.impedance, cable, next);
    if (impedance) wire.impedance = impedance;
    else delete wire.impedance;
  }
  if (next.tag !== cable.tag) {
    ['cable_tag', 'cableRef'].forEach(field => { if (token(connection[field]) === token(cable.tag)) wire[field] = next.tag; });
  }
  return relinked(wire);
}

/**
 * The One-Line keeps a flat copy of each wire per sheet; give it the whole
 * schedule row, as studies expect, without losing the drawn impedance to the
 * schedule's Ω/1000 ft override, which uses the same field name.
 * @param {any} connection
 * @param {CableRecord} row
 */
export function sheetConnectionWithRow(connection, row) {
  const wire = connection.cable ? wireWithRow(connection, row, true, connection.cable) : connection;
  const cable = { ...(wire.cable || {}), ...row };
  if (wire.cable?.impedance && typeof wire.cable.impedance === 'object' && typeof row.impedance !== 'object') cable.impedance = wire.cable.impedance;
  return { ...wire, circuitId: connection.circuitId, cable, projectCircuit: row };
}

/**
 * Drop the "row was deleted" mark once a row matches again.
 * @template {Record<string, any>} T
 * @param {T} holder
 */
function relinked(holder) {
  if (!holder.orphanedCircuitId) return holder;
  const { orphanedCircuitId, referenceStatus, ...rest } = holder;
  return rest;
}

/**
 * Bring the Cable Schedule's values into every drawn cable.
 *
 * When one schedule row is drawn as several segments with their own lengths,
 * each keeps its length: the schedule holds one total, not how it divides.
 *
 * @param {any[]} sheets
 * @param {CableRecord[]} cables schedule rows
 * @returns {any[]}
 */
export function applyCableScheduleToSheets(sheets, cables) {
  const findRow = createCableRowFinder(cables);
  /** @type {Map<CableRecord, Set<number>>} */
  const drawnLengths = new Map();
  /** @type {(link: any, tag: string, cable: any) => void} */
  const noteLength = (link, tag, cable) => {
    const row = tag || link?.circuitId ? findRow(link, tag) : null;
    if (!row || !(Number(cable?.length) > 0)) return;
    if (!drawnLengths.has(row)) drawnLengths.set(row, new Set());
    drawnLengths.get(row)?.add(Number(cable.length));
  };
  const isCable = (/** @type {any} */ component) => component?.type === 'cable';
  sheets.forEach(sheet => (sheet.components || []).forEach((/** @type {any} */ component) => {
    if (isCable(component)) noteLength(component, drawnCableTag(component), component.cable);
    else (component?.connections || []).forEach((/** @type {any} */ wire) => { if (wire?.cable) noteLength(wire, wireCableTag(wire), wire.cable); });
  }));
  const takeLength = (/** @type {CableRecord} */ row) => (drawnLengths.get(row)?.size || 0) <= 1;

  return sheets.map(sheet => ({
    ...sheet,
    components: (sheet.components || []).map((/** @type {any} */ component) => {
      const ownRow = isCable(component) ? findRow(component, drawnCableTag(component)) : null;
      const connections = Array.isArray(component?.connections)
        ? component.connections.map((/** @type {any} */ wire) => {
          if (!wire || typeof wire !== 'object') return wire;
          const tag = wireCableTag(wire);
          const row = tag || wire.circuitId ? findRow(wire, tag) : null;
          if (row && wire.cable) return wireWithRow(wire, row, takeLength(row), wire.cable);
          return ownRow && component.cable ? wireWithRow(wire, ownRow, takeLength(ownRow), component.cable) : wire;
        })
        : component?.connections;
      if (!ownRow) return connections === component?.connections ? component : { ...component, connections };
      const cable = component.cable && typeof component.cable === 'object' ? component.cable : {};
      const next = cableWithRow(cable, ownRow, takeLength(ownRow));
      const label = token(component.label) === token(drawnCableTag(component)) && !isBlank(ownRow.tag) && token(ownRow.tag) !== token(component.label)
        ? ownRow.tag
        : component.label;
      return relinked({ ...component, ...(component.label === undefined ? {} : { label }), cable: next, connections });
    })
  }));
}
