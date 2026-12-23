// @ts-check
/**
 * The load of a cable that ends at a board, a transformer or a drive: what is fed from there, added up. Such a cable has
 * no row of its own in the Load List. The sum is at full load, without demand factors, and it is spread evenly over the
 * phases, as Load Flow does. Where anything fed from there isn't in the list or has no power, there is no sum, because it
 * would be too low.
 */
import { addToGroup } from '../utils/addToGroup.mjs';
import { currentPhaseBasis, resolvePhaseCount } from '../utils/cablePhases.js';
import { isPowerCable } from './cableGroupCount.mjs';
import { loadPower } from './loadPower.mjs';
import { enteredVoltage, readSystemVoltage } from './systemVoltage.mjs';

/**
 * @typedef {{ kw: number, kvar: number, onePhaseKva: number, count: number, complete: boolean }} FedLoad
 * `onePhaseKva` is the part of the single-phase loads, whose phases the lists don't say.
 */

/** @param {any} value */
const key = value => String(value ?? '').trim().toLowerCase();
/** @param {any} record @param {string[]} fields @returns {string[]} */
const names = (record, fields) => [...new Set(fields.map(field => key(record?.[field])).filter(Boolean))];

const FROM = ['from_location', 'origin', 'from_tag', 'from'];
const TO = ['to_location', 'destination', 'to_tag', 'to'];
const SOURCE = ['source', 'panelId', 'panel_id'];
const TAGS = ['id', 'tag', 'ref', 'load_tag', 'equipment_tag'];

/** @param {any[]} records @param {string[]} fields @returns {Map<string, any[]>} */
function byName(records, fields) {
  const map = new Map();
  records.forEach(record => names(record, fields).forEach(name => addToGroup(map, name, record)));
  return map;
}

/** A load row nobody filled in feeds nothing. @param {any} load */
const isSpare = load => /\bspare\b|\bspace\b/i.test(`${load?.loadType ?? ''} ${load?.description ?? ''}`);

/** @param {any} load */
const isSinglePhase = load => currentPhaseBasis(resolvePhaseCount({ phases: load?.phases, operating_voltage: readSystemVoltage(enteredVoltage(load), 3).volts }).count) === '1ph';

/**
 * The current a feeder can't go over in any phase: with all its single-phase loads on the same one.
 * 7 kVA of 120 V loads on a 208 V panel draw 19.4 A spread evenly and 58 A on one phase, three times as much.
 * @param {FedLoad} fed @param {number} volts line to line
 */
export const highestPhaseCurrent = (fed, volts) => ((Math.hypot(fed.kw, fed.kvar) + 2 * fed.onePhaseKva) * 1000) / (Math.sqrt(3) * volts);

/**
 * @param {any[]} cables rows of the Cable Schedule
 * @param {any[]} loads rows of the Load List
 * @returns {(cable: any) => FedLoad | null} what is fed through a cable, or null where nothing is known to be
 */
export function createFeederLoadReader(cables, loads) {
  const power = (Array.isArray(cables) ? cables : []).filter(isPowerCable);
  const list = Array.isArray(loads) ? loads : [];
  const [leaving, fedFrom, tagged] = [byName(power, FROM), byName(list, SOURCE), byName(list, TAGS)];

  /** @param {string[]} from @param {string[]} to @returns {FedLoad | null} */
  const add = (from, to) => {
    /** @type {Set<any>} */
    const counted = new Set();
    /** @type {Set<any>} */
    const passed = new Set();
    const seen = new Set(from);
    const sum = { kw: 0, kvar: 0, onePhaseKva: 0, count: 0, complete: true };
    /** @param {any} load */
    const addLoad = load => {
      if (counted.has(load) || isSpare(load)) return;
      counted.add(load);
      const used = loadPower(load);
      if (!(used.inputKw > 0)) {
        sum.complete = false;
        return;
      }
      sum.kw += used.inputKw;
      sum.kvar += used.inputKw * Math.tan(Math.acos(used.usedPowerFactor));
      if (isSinglePhase(load)) sum.onePhaseKva += used.kva;
      sum.count += 1;
    };
    /** @param {string[]} places @returns {boolean} whether anything is fed from there */
    const walk = places => {
      const open = places.filter(place => !seen.has(place));
      open.forEach(place => seen.add(place));
      const own = open.flatMap(place => tagged.get(place) || []);
      const fed = open.flatMap(place => fedFrom.get(place) || []);
      const onward = [...new Set(open.flatMap(place => leaving.get(place) || []))].filter(next => !passed.has(next));
      [...own, ...fed].forEach(addLoad);
      onward.forEach(next => {
        passed.add(next);
        const ends = names(next, TO);
        // A second cable to a place that was counted already carries part of the same load.
        if (!ends.length || ends.some(end => seen.has(end))) return;
        // A circuit that isn't in the Load List says that the list isn't complete.
        if (!walk(ends)) sum.complete = false;
      });
      return own.length > 0 || fed.length > 0 || onward.length > 0;
    };
    walk(to);
    return sum.count ? sum : null;
  };

  // Only the two ends decide, so cables between the same two places are added up once: a large schedule has thousands.
  /** @type {Map<string, FedLoad | null>} */
  const known = new Map();
  return cable => {
    const [from, to] = [names(cable, FROM), names(cable, TO)];
    const ends = JSON.stringify([from, to]);
    let fed = known.get(ends);
    if (fed === undefined) known.set(ends, fed = add(from, to));
    return fed;
  };
}
