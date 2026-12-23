// @ts-check
/**
 * What a saved Load Flow has at each place of the drawing, and the current that a cable to that place carries.
 * Voltage Drop and the shared project values both read a feeder's current here, so they can't give two.
 */
import { loadCurrent } from './loadPower.mjs';

/** @param {any} value */
export function normalizedIdentifier(value) {
  return String(value ?? '').trim().toLowerCase();
}

/** @param {any} record @param {string[]} keys @returns {string[]} */
export function aliases(record, keys) {
  return keys
    .map(key => normalizedIdentifier(record?.[key]))
    .filter(Boolean);
}

/** @param {any[]} records @param {string[]} keys @returns {Map<string, any>} */
export function buildAliasMap(records, keys) {
  const map = new Map();
  (Array.isArray(records) ? records : []).forEach(record => {
    aliases(record, keys).forEach(alias => {
      if (!map.has(alias)) map.set(alias, record);
    });
  });
  return map;
}

/** Less power (kW) or current (A) than this is what the solver leaves on a branch that carries nothing, not a load. */
const SOLVER_NOISE = 1e-3;

/**
 * Each bus row with the power that passes through it in `Pd` and `Qd`: its own load plus what leaves it by its
 * branches. A load drawn on its own cable has a node of its own, so the row of the MCC that feeds it holds none
 * of its kW, and a feeder read from the row alone would be left without a current or with part of it. A capacitor
 * bank on the bus gives its kvar there, so the feeder doesn't bring them.
 * @param {any} loadFlowResult
 */
function busesWithThroughPower(loadFlowResult) {
  const keyOf = (id, phase) => `${phase || ''}|${id}`;
  const leaving = new Map();
  const add = (id, phase, kw, kvar) => {
    if (!(kw > SOLVER_NOISE)) return;
    const sum = leaving.get(keyOf(id, phase)) || { kw: 0, kvar: 0 };
    leaving.set(keyOf(id, phase), { kw: sum.kw + kw, kvar: sum.kvar + (Number(kvar) || 0) });
  };
  (Array.isArray(loadFlowResult?.lines) ? loadFlowResult.lines : []).forEach(line => {
    add(line?.from, line?.phase, Number(line?.fromPowerKW ?? line?.P), line?.fromPowerKvar ?? line?.Q);
    add(line?.to, line?.phase, Number(line?.toPowerKW), line?.toPowerKvar);
  });
  return (Array.isArray(loadFlowResult?.buses) ? loadFlowResult.buses : []).map(bus => {
    const out = leaving.get(keyOf(bus?.id, bus?.phase));
    const given = Number(bus?.shuntKvar) || 0;
    return out || given ? { ...bus, Pd: (Number(bus.Pd) || 0) + (out?.kw || 0), Qd: (Number(bus.Qd) || 0) + (out?.kvar || 0) - given } : bus;
  });
}

/**
 * One record per bus. An A/B/C Load Flow result lists each bus once per phase with that phase's kW, so
 * reading one row as the bus total would give a third of the current. `Pd` and `Qd` become the bus total,
 * and `linePd` and `lineQd` the three-phase power whose line current is that of the heaviest phase.
 * @param {any[]} buses
 */
function combinePhaseRows(buses) {
  const records = new Map();
  (Array.isArray(buses) ? buses : []).forEach((bus, index) => {
    const phase = String(bus?.phase || '').toUpperCase();
    const key = ['A', 'B', 'C'].includes(phase) ? String(bus.id) : `row-${index}`;
    if (!records.has(key)) records.set(key, []);
    records.get(key).push(bus);
  });
  return [...records.values()].map(rows => {
    if (rows.length === 1) return rows[0];
    const kva = row => Math.hypot(Number(row.Pd) || 0, Number(row.Qd) || 0);
    const heaviest = rows.reduce((worst, row) => (kva(row) > kva(worst) ? row : worst));
    const total = field => rows.reduce((sum, row) => sum + (Number(row[field]) || 0), 0);
    return {
      ...heaviest,
      Pd: total('Pd'),
      Qd: total('Qd'),
      linePd: 3 * (Number(heaviest.Pd) || 0),
      lineQd: 3 * (Number(heaviest.Qd) || 0),
    };
  });
}

/** @param {any} kw @param {any} kvar */
export function powerFactorFromPQ(kw, kvar, fallback = 0.9) {
  const p = Math.abs(Number(kw) || 0);
  const q = Math.abs(Number(kvar) || 0);
  const kva = Math.hypot(p, q);
  return kva > 0 ? Math.min(1, Math.max(0.01, p / kva)) : fallback;
}

/** @type {WeakMap<object, Map<string, any>>} */
const places = new WeakMap();

/**
 * Every bus of a Load Flow result under each of its names, with the power that passes through it.
 * @param {any} loadFlowResult
 * @returns {Map<string, any>}
 */
export function loadFlowPlaces(loadFlowResult) {
  if (!loadFlowResult || typeof loadFlowResult !== 'object') return new Map();
  let found = places.get(loadFlowResult);
  if (!found) {
    found = buildAliasMap(combinePhaseRows(busesWithThroughPower(loadFlowResult)), ['id', 'name', 'label', 'ref', 'displayLabel']);
    places.set(loadFlowResult, found);
  }
  return found;
}

/** The study's row of the cable itself, the heaviest phase of an A/B/C result. @param {any} loadFlowResult @returns {Map<string, any>} */
export function flowLinesByCable(loadFlowResult) {
  const map = new Map();
  (Array.isArray(loadFlowResult?.lines) ? loadFlowResult.lines : []).forEach((/** @type {any} */ line) => {
    if (!(Number(line?.amps) > SOLVER_NOISE)) return;
    new Set(aliases(line, ['id', 'componentId'])).forEach(name => { if (!(map.get(name)?.amps > line.amps)) map.set(name, line); });
  });
  return map;
}

/** The names of a cable itself. */
export const CABLE_NAME_KEYS = ['tag', 'cable_tag', 'id'];

/** The names a cable's far end goes by. */
export const CABLE_END_KEYS = ['to_location', 'destination', 'to_tag', 'to', 'load_id', 'load_tag'];

/**
 * What a power cable carries by a saved Load Flow, or null when it says nothing about the cable's far end.
 * @param {any} cable schedule row
 * @param {any} loadFlowResult one that can be relied on now
 * @param {{ volts?: number, phases?: number }} [circuit]
 * @returns {{ amps: number, kw: number, powerFactor: number, at: string } | null}
 */
export function cableLoadFlow(cable, loadFlowResult, { volts = 0, phases = 3 } = {}) {
  const map = loadFlowPlaces(loadFlowResult);
  const bus = aliases(cable, CABLE_END_KEYS).map(name => map.get(name)).find(Boolean);
  const atEnd = bus ? endFlow(bus, volts, phases) : null;
  if (atEnd) return atEnd;
  // A cable to a drive or a transformer ends at no bus. Load Flow then has the current in the cable itself.
  const lines = flowLinesByCable(loadFlowResult);
  const line = aliases(cable, CABLE_NAME_KEYS).map(name => lines.get(name)).find(Boolean);
  if (!line) return null;
  // A row of one phase holds that phase's kW.
  const share = ['A', 'B', 'C'].includes(String(line.phase || '').toUpperCase()) && phases === 3 ? 3 : 1;
  const kw = share * Math.abs(Number(line.fromPowerKW ?? line.P) || 0);
  return { amps: Number(line.amps), kw, powerFactor: powerFactorFromPQ(kw, share * Number(line.fromPowerKvar ?? line.Q)), at: aliases(cable, CABLE_END_KEYS)[0] || String(line.id) };
}

/** @param {any} bus @param {number} volts @param {number} phases */
function endFlow(bus, volts, phases) {
  const voltage = volts || Number(bus.voltageV) || Number(bus.baseKV) * 1000 || 0;
  const kw = Number(phases === 3 ? bus.linePd ?? bus.Pd : bus.Pd) || 0;
  const powerFactor = powerFactorFromPQ(kw, phases === 3 ? bus.lineQd ?? bus.Qd : bus.Qd);
  const amps = loadCurrent({ kw, powerFactor, voltage, phases }, { volts: voltage || null, phases, basis: 'input' }).amps || 0;
  return amps > SOLVER_NOISE ? { amps, kw: Number(bus.Pd) || kw, powerFactor, at: String(bus.displayLabel || bus.label || bus.name || bus.id) } : null;
}
