// @ts-check
/**
 * One reading of a voltage, with what it is measured between.
 *
 * Schedules hold '480', '480 V', '13.8 kV', '13 800', '480/277' and '480Y/277'. A cable's own Operating Voltage decides for
 * that cable; the load or equipment it feeds only fills in when the cable has none. The insulation rating is
 * never used as the operating voltage.
 */
import { resolvePhaseCount } from '../utils/cablePhases.js';
import { withoutVoltageMarks } from '../utils/numberText.mjs';

const VOLTAGE_FIELDS = ['operating_voltage', 'voltage', 'voltageV', 'volts', 'nominal_voltage'];
/** Line-to-neutral voltages and the line-to-line voltage of the same system. */
const LINE_TO_GROUND_SYSTEMS = new Map([[110, 190], [115, 200], [120, 208], [127, 220], [277, 480], [347, 600], [2400, 4160], [7200, 12470], [7620, 13200], [7970, 13800]]);

/**
 * @typedef {{ volts: number|null, lineToLineV: number|null, lineToGroundV: number|null, measured: 'line to line'|'line to ground'|'' }} SystemVoltage
 * `volts` is the voltage across the load, as entered.
 */

/** @param {any} value @returns {number[]} every voltage in the text, in volts */
function voltsIn(value) {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? [value] : [];
  const text = withoutVoltageMarks(value).trim();
  const kilovolts = /kv/i.test(text);
  return (text.match(/\d+(?:\.\d+)?|\.\d+/g) || []).map(Number).filter(number => number > 0).map(number => (kilovolts ? number * 1000 : number));
}

/**
 * @param {any} value a number of volts or schedule text
 * @param {number} [phases] 1 or 2 for a single-phase circuit
 * @returns {SystemVoltage}
 */
export function readSystemVoltage(value, phases = 3) {
  const found = voltsIn(value);
  if (!found.length) return { volts: null, lineToLineV: null, lineToGroundV: null, measured: '' };
  const [first, second] = found;
  const low = Math.min(first, second ?? first);
  const high = Math.max(first, second ?? first);
  // '480/277' and '240/120' name one system. '480/208' names the two sides of a transformer, so the first one counts.
  const isWye = second !== undefined && Math.abs(high / low / Math.sqrt(3) - 1) < 0.03;
  if (isWye && phases === 1) return { volts: low, lineToLineV: high, lineToGroundV: low, measured: 'line to ground' };
  if (isWye || (second !== undefined && high === 2 * low)) return { volts: high, lineToLineV: high, lineToGroundV: low, measured: 'line to line' };
  if (phases === 1 && LINE_TO_GROUND_SYSTEMS.has(first)) {
    return { volts: first, lineToLineV: LINE_TO_GROUND_SYSTEMS.get(first) ?? null, lineToGroundV: first, measured: 'line to ground' };
  }
  // A 240 V single-phase circuit is the two hot legs of a 120/240 V service.
  return { volts: first, lineToLineV: first, lineToGroundV: phases !== 3 && first === 240 ? 120 : first / Math.sqrt(3), measured: 'line to line' };
}

/** The first voltage entered on a record. @param {any} record */
export function enteredVoltage(record) {
  const field = VOLTAGE_FIELDS.find(name => voltsIn(record?.[name]).length);
  return field ? record[field] : null;
}

/** @typedef {'Cable Schedule'|'Load List'|'Equipment List'} VoltageSource */

/**
 * The voltage of a circuit from the first record that has one, and which schedule that is.
 * @param {Array<[VoltageSource, any]>} places in the order that decides
 * @returns {SystemVoltage & { phases: number, source: ''|VoltageSource }}
 */
export function firstVoltage(places) {
  const place = places.find(([, record]) => enteredVoltage(record) !== null);
  const entered = place ? enteredVoltage(place[1]) : null;
  const volts = voltsIn(entered)[0];
  const records = places.map(([, record]) => record);
  const phased = records.find(record => String(record?.phases ?? record?.num_phases ?? '').trim() !== '') ?? {};
  const cable = places.find(([source]) => source === 'Cable Schedule')?.[1];
  const phases = resolvePhaseCount({ phases: phased.phases ?? phased.num_phases, conductors: cable?.conductors, operating_voltage: volts }).count || 3;
  return { ...readSystemVoltage(entered, phases), phases, source: place?.[0] ?? '' };
}

/**
 * The voltage of a cable's circuit: its own, then that of the load and the equipment at its far end.
 * @param {any} cable
 * @param {{ load?: any, equipment?: any }} [ends]
 */
export const circuitVoltage = (cable, { load = null, equipment = null } = {}) => firstVoltage([
  ['Cable Schedule', cable], ['Load List', load], ['Equipment List', equipment],
]);
