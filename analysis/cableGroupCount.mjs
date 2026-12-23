// @ts-check
// How many power cables lie together in the raceway of one cable, from the assignments in the Cable Schedule.
import { cableRunCount } from './cableScheduleFields.mjs';
import { cableRacewayPlaces, cableTag, getCableAssignedRacewayIds, normalizedKey } from './racewayAssignments.mjs';

// These carry too little current to heat their neighbours.
const NON_POWER_CABLE = /control|signal|instrument|comm|data|fib(er|re)/i;
/** @param {any} cable */
export const isPowerCable = cable => !NON_POWER_CABLE.test(String(cable?.cable_type || ''));

/** @param {any} cable @returns {string[]} every raceway the row names, in any of its fields, and those of its saved route */
const placesOf = cable => cableRacewayPlaces(cable, [
  ...getCableAssignedRacewayIds(cable),
  ...[cable?.raceway_ids, cable?.raceway_id, cable?.raceway, cable?.route_preference, cable?.conduit_id, cable?.conduit]
    .flatMap(value => (Array.isArray(value) ? value : String(value ?? '').split(/[,;|>\n]+/))),
].map(value => String(value ?? '').trim()).filter(Boolean)).ids;
/** @param {any} cable @returns {Set<string>} */
const racewaysOf = cable => new Set(placesOf(cable).map(normalizedKey));

/**
 * @typedef {{ count: number, raceway: string, leftOut: number }} CableGroup
 * `count` includes the cable itself and every parallel run; `leftOut` is the control and signal cables beside it.
 */

/**
 * Power cables in the fullest raceway the cable passes through.
 * @param {any} cable
 * @param {any[]} cables the Cable Schedule
 * @param {Array<{ name: string, ids: any[] }>} [raceways] raceways that count as one place, such as a ductbank
 *   with its conduits; without them each raceway named on the cable is its own place
 * @returns {CableGroup}
 */
export function powerCablesTogether(cable, cables, raceways = []) {
  const own = racewaysOf(cable);
  const places = raceways.length ? raceways : [...new Set(placesOf(cable))].map(name => ({ name, ids: [name] }));
  /** @type {CableGroup} */
  let group = { count: cableRunCount(cable), raceway: '', leftOut: 0 };
  /** @param {any} other the same row, by its id, or by its tag when either has no id */
  const isItself = other => other === cable || (cable?.id && other?.id
    ? normalizedKey(other.id) === normalizedKey(cable.id)
    : normalizedKey(cableTag(other)) === normalizedKey(cableTag(cable)));
  places.forEach(({ name, ids }) => {
    const wanted = ids.map(normalizedKey).filter(Boolean);
    if (!wanted.some(id => own.has(id))) return;
    let count = cableRunCount(cable);
    let leftOut = 0;
    (Array.isArray(cables) ? cables : []).forEach(other => {
      if (isItself(other)) return;
      const named = racewaysOf(other);
      if (!wanted.some(id => named.has(id))) return;
      if (!isPowerCable(other)) leftOut += 1;
      else count += cableRunCount(other);
    });
    if (!group.raceway || count > group.count) group = { count, raceway: name, leftOut };
  });
  return group;
}
