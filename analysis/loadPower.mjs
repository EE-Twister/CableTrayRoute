// @ts-check
/**
 * One reading of a load's power, power factor and current.
 *
 * The kW of a load is what it delivers: the shaft output of a motor, as the Load List, Demand Schedule and Short
 * Circuit read it (a 25 hp pump is 18.6 kW). With an efficiency beside it, the supply has to deliver kW ÷
 * efficiency, and that is the power which sets currents, voltage drop, load flow and generator size. A record
 * whose rating basis says "electrical input", as the Equipment List column does, is taken as it stands.
 *
 * Current here is at full load. The load factor only lowers `runningKw`, because a cable has to carry the motor at
 * full load, whatever its average.
 */
import { withoutThousandsMarks } from '../utils/numberText.mjs';
import { currentPhaseBasis } from '../utils/cablePhases.js';
import { enteredVoltage, readSystemVoltage } from './systemVoltage.mjs';

export const KW_PER_HP = 0.746;
/** Used where nobody entered one; the caller has to show them as assumed. */
export const ASSUMED_POWER_FACTOR = 0.9;
/**
 * A motor's power factor at standstill, where nobody entered one. Published examples use 0.25 for 200 hp
 * (https://www.ecmweb.com/basics/article/20885994/sizing-gen-sets-for-large-motor-starting) and 0.20 for motors under
 * 1000 hp, with "much higher" for small ones (https://www.cedengineering.com/userfiles/Introduction%20to%20Motor%20Starting%20Analysis-R1.pdf).
 */
export const ASSUMED_STARTING_POWER_FACTOR = 0.3;
const ASSUMED_MOTOR_EFFICIENCY = 0.9;

const KW_FIELDS = ['kw', 'kW', 'power_kw', 'powerKw', 'load_kw'];
const HP_FIELDS = ['hp', 'horsepower', 'motorHp', 'ratingHp', 'ratedHp', 'rated_hp', 'motorNameplateHorsepower'];
const KVA_FIELDS = ['kva', 'kVA', 'kv_a'];
const POWER_FACTOR_FIELDS = ['powerFactor', 'power_factor', 'pf', 'full_load_pf'];
const EFFICIENCY_FIELDS = ['efficiency', 'eff', 'efficiency_pct', 'full_load_efficiency_pct'];
/** Currents that a person or an import entered. The Load List's own `current` is worked out from its kW. */
const CURRENT_FIELDS = ['amps', 'currentA', 'load_current', 'est_load'];

/** @param {any} value @returns {number|null} */
function number(value) {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const parsed = Number.parseFloat(withoutThousandsMarks(value));
  return Number.isFinite(parsed) ? parsed : null;
}

/** @param {any} record @param {string[]} fields @returns {number|null} the first positive number on the record or its symbol properties */
function firstPositive(record, fields) {
  for (const holder of [record, record?.props]) {
    for (const field of fields) {
      const value = number(holder?.[field]);
      if (value !== null && value > 0) return value;
    }
  }
  return null;
}

/** 0.85, 85 and '85%' are the same share. @param {number|null} value @param {number} [largestFraction] */
const fraction = (value, largestFraction = 1) => (value === null ? null : value > largestFraction ? value / 100 : value);

/** A share of 0 to 1, or a percentage of 10 to 100. 1.4 is a typing error, not 1.4%: that would give 60 times the current. @param {number|null} value */
const believableShare = value => (value !== null && (value <= 1 || (value >= 10 && value <= 100)) ? fraction(value) : null);

/** Power factor entered on a record, 0 to 1, or null. @param {any} record */
export const enteredPowerFactor = record => believableShare(firstPositive(record, POWER_FACTOR_FIELDS));

/** Efficiency entered on a record, 0 to 1, or null. @param {any} record */
export const enteredEfficiency = record => believableShare(firstPositive(record, EFFICIENCY_FIELDS));

/** Whether the record says that its kW is drawn from the supply already. @param {any} record */
export const isElectricalInput = record => /input/i.test(String(record?.ratingsBasis ?? record?.kwBasis ?? ''));

/**
 * @typedef {{
 *   outputKw: number, inputKw: number, runningKw: number, demandKw: number, from: 'kW'|'kVA'|'hp'|'',
 *   efficiency: number|null, powerFactor: number|null, usedPowerFactor: number, kva: number, loadFactor: number, demandFactor: number,
 *   assumptions: string[]
 * }} LoadPower
 * `outputKw` is delivered at the load and `inputKw` is drawn from the supply, both at full load. `runningKw` is
 * the input at the load factor. `demandKw` is the running input times the row's own demand
 * factor; the 25% that NEC 430.24 adds for the largest motor is the Demand Schedule's.
 */

/**
 * @param {any} load a Load List row or a drawn load
 * @param {{ defaultPowerFactor?: number, basis?: 'output'|'input' }} [options] `basis: 'input'` for an Equipment List kW
 * @returns {LoadPower}
 */
export function loadPower(load, { defaultPowerFactor = ASSUMED_POWER_FACTOR, basis } = {}) {
  /** @type {string[]} */
  const assumptions = [];
  const powerFactor = enteredPowerFactor(load);
  const usedPowerFactor = powerFactor ?? defaultPowerFactor;
  let efficiency = enteredEfficiency(load);
  const kw = firstPositive(load, KW_FIELDS) ?? firstPositive(load, ['power']) ?? (firstPositive(load, ['watts']) ?? 0) / 1000;
  const enteredKva = firstPositive(load, KVA_FIELDS);
  const hp = firstPositive(load, HP_FIELDS);

  let outputKw = 0;
  let inputKw = 0;
  /** @type {LoadPower['from']} */
  let from = '';
  if (kw > 0) {
    from = 'kW';
    if (basis === 'input' || (basis !== 'output' && isElectricalInput(load))) {
      inputKw = kw;
      outputKw = kw * (efficiency ?? 1);
    } else {
      outputKw = kw;
      inputKw = kw / (efficiency ?? 1);
    }
  } else if (enteredKva) {
    from = 'kVA';
    inputKw = enteredKva * usedPowerFactor;
    outputKw = inputKw * (efficiency ?? 1);
  } else if (hp) {
    from = 'hp';
    if (efficiency === null) {
      efficiency = ASSUMED_MOTOR_EFFICIENCY;
      assumptions.push('Motor efficiency is taken as 0.90 because none is entered.');
    }
    outputKw = hp * KW_PER_HP;
    inputKw = outputKw / efficiency;
  }
  if (inputKw > 0 && powerFactor === null) assumptions.push(`Power factor is taken as ${usedPowerFactor.toFixed(2)} because none is entered.`);
  const loadFactor = fraction(number(load?.loadFactor)) ?? 1;
  const demandFactor = fraction(number(load?.demandFactor), 1.25) ?? 1;
  const runningKw = inputKw * loadFactor;
  return {
    outputKw, inputKw, runningKw, demandKw: runningKw * demandFactor, from, efficiency, powerFactor, usedPowerFactor,
    kva: inputKw / usedPowerFactor, loadFactor, demandFactor, assumptions,
  };
}

/**
 * What a symbol drawn from a Load List row holds: the row's full-load input as kW and kvar, by the rule above, and
 * the hp that delivers its kW. A row with no size gives none, so that a symbol's default size doesn't stand in for it.
 * @param {any} row
 * @returns {{ load: { kw: number, kvar: number }, hp: number, powerFactor: number, efficiency: number|null } | null}
 */
export function drawnLoadPower(row) {
  const power = loadPower(row);
  if (!(power.inputKw > 0)) return null;
  const round = (/** @type {number} */ value) => Number(value.toFixed(3));
  return {
    load: { kw: round(power.inputKw), kvar: round(power.inputKw * Math.tan(Math.acos(power.usedPowerFactor))) },
    hp: firstPositive(row, HP_FIELDS) ?? round(power.outputKw / KW_PER_HP),
    powerFactor: power.usedPowerFactor,
    efficiency: power.efficiency
  };
}

/**
 * Current drawn at an electrical input power. Two phases is a single-phase load connected line to line.
 * @param {{ inputKw: number, volts: number|null, phases?: any, powerFactor: number }} circuit
 */
export function currentFromInputKw({ inputKw, volts, phases, powerFactor }) {
  if (!(inputKw > 0) || !volts || !(volts > 0) || !(powerFactor > 0)) return 0;
  return (inputKw * 1000) / ((currentPhaseBasis(phases, '3ph') === '1ph' ? 1 : Math.sqrt(3)) * volts * powerFactor);
}

/**
 * Full-load current of a load.
 * @param {any} load
 * @param {{ volts?: number|null, phases?: any, defaultPowerFactor?: number, basis?: 'output'|'input' }} [options]
 *   the circuit's voltage and phases where they are known better than on the load
 * @returns {{ amps: number|null, from: 'entered'|'kW'|'kVA'|'hp'|'', volts: number|null, assumptions: string[] }}
 */
export function loadCurrent(load, { volts, phases, defaultPowerFactor, basis } = {}) {
  const phaseCount = phases || load?.phases || load?.num_phases || 3;
  const used = volts || readSystemVoltage(enteredVoltage(load), currentPhaseBasis(phaseCount) === '1ph' ? 1 : 3).volts;
  // A row saved by the Load List also holds demandKva; its `current` then follows from the kW and may be older than it.
  const entered = firstPositive(load, load?.demandKva === undefined ? ['current', ...CURRENT_FIELDS] : CURRENT_FIELDS);
  if (entered) return { amps: entered, from: 'entered', volts: used, assumptions: [] };
  const power = loadPower(load, { defaultPowerFactor, basis });
  const amps = currentFromInputKw({ inputKw: power.inputKw, volts: used, phases: phaseCount, powerFactor: power.usedPowerFactor });
  return { amps: amps > 0 ? amps : null, from: amps > 0 ? power.from : '', volts: used, assumptions: power.assumptions };
}

/** @param {any} row */
const isRow = row => row && typeof row === 'object' && Object.entries(row).some(([key, value]) => key !== 'id' && String(value ?? '').trim() !== '');

/**
 * The names of the plant totals. One plant has several, and each page has to say which one it shows.
 * @type {Readonly<Record<'rated'|'input'|'running'|'demand', { name: string, meaning: string }>>}
 */
export const PLANT_LOAD_MEASURES = Object.freeze({
  rated: { name: 'Connected load', meaning: 'The kW of every load as entered: what the loads deliver at full load.' },
  input: { name: 'Full-load input', meaning: 'What the supply delivers with every load at full load: each kW divided by its efficiency.' },
  running: { name: 'Running load', meaning: 'The full-load input times each load factor: what the plant draws in normal running.' },
  demand: { name: 'Demand load', meaning: 'The running load times each demand factor. For feeders and services the Demand Schedule adds 25% of the largest motor (NEC 430.24).' },
});

/**
 * Plant totals from the Load List.
 * @param {any[]} loads
 */
export function plantLoad(loads) {
  const rows = (Array.isArray(loads) ? loads : []).filter(isRow);
  const powers = rows.map(row => loadPower(row));
  /** @param {(power: LoadPower) => number} pick */
  const total = pick => powers.reduce((sum, power) => sum + pick(power), 0);
  return {
    count: powers.filter(power => power.inputKw > 0).length,
    withoutPower: rows.filter((_, index) => !(powers[index].inputKw > 0)).map(row => String(row.tag || row.description || row.id || '')).filter(Boolean),
    ratedKw: total(power => power.outputKw),
    inputKw: total(power => power.inputKw),
    runningKw: total(power => power.runningKw),
    demandKw: total(power => power.demandKw),
  };
}

const CABLE_CURRENT_FIELDS = ['est_load', 'design_current', 'load_amps', 'load_current', 'current', 'current_a', 'amps'];
/** The load current entered on a cable, in amperes, or null. @param {any} cable */
export const enteredCableCurrent = cable => firstPositive(cable, CABLE_CURRENT_FIELDS);
