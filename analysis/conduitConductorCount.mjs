// @ts-check
// Current-carrying conductors sharing a conduit, for the NEC Table 310.15(C)(1)
// adjustment. The table counts every current-carrying conductor in the raceway, so
// three 3-conductor circuits in one conduit are 9 conductors (0.70), not three times 3.
// In cable tray the count stays that of the one multiconductor cable (392.80(A)(1)(a)).

import { extractRacewayIds, physicalCableCount } from './conduitFill.mjs';
import { cableRacewayPlaces } from './racewayAssignments.mjs';
import { resolvePhaseCount } from '../utils/cablePhases.js';

/** Cable types taken as carrying no load current, so they add no heat to the conduit. */
const NOT_COUNTED = /control|signal|data|fiber|fibre|instrument|communication|network/i;

/**
 * Current-carrying conductors of one set. A blank Conductors field takes three for a
 * three-phase circuit and two for a single-phase one. A row marked with one conductor but
 * several phases stands for one single-conductor cable per phase.
 * @param {Record<string, any>} cable
 */
function conductorsInCable(cable) {
  const count = Number.parseInt(String(cable?.conductors ?? ''), 10);
  const phase = resolvePhaseCount(cable || {});
  if (!(Number.isFinite(count) && count > 0)) return phase.count === 1 ? 2 : phase.count || 3;
  return phase.source === 'entered' ? Math.max(count, phase.count) : count;
}

/**
 * Sets of a cable in each of its conduits. Parallel sets are taken as spread evenly over
 * the conduits listed on the row, and as all in the one conduit when only one is listed.
 * @param {Record<string, any>} cable
 * @param {number} conduitCount
 */
function setsPerConduit(cable, conduitCount) {
  return Math.ceil(physicalCableCount(cable) / Math.max(1, conduitCount));
}

/**
 * @param {Record<string, any>[]} cables every cable in the schedule
 * @param {Iterable<string>} conduitIds raceway ids that are conduits
 * @param {(cable: Record<string, any>) => string[]} [assigned] the conduits of a cable, where they are already found
 * @returns {(cable: Record<string, any>) => { conductors: number, conduitId: string|null }}
 *   the count to adjust a cable for: its own conductors, or the conduit's when more share it
 */
export function createConduitConductorCounter(cables, conduitIds, assigned = () => []) {
  // 'c-1' on a cable is conduit 'C-1', as in the raceway assignment checks.
  const known = new Map([...conduitIds].map(id => [String(id).toLowerCase(), String(id)]));
  /** @param {Record<string, any>} cable */
  const conduitsOf = cable => [...new Set(assigned(cable).length ? assigned(cable) : cableRacewayPlaces(cable, extractRacewayIds(cable)).ids.flatMap(id => known.get(id.toLowerCase()) ?? []))];
  /** @type {Map<string, number>} */
  const totals = new Map();
  if (known.size) {
    (Array.isArray(cables) ? cables : []).forEach(cable => {
      if (!cable || NOT_COUNTED.test(String(cable.cable_type ?? ''))) return;
      const ids = conduitsOf(cable);
      const added = conductorsInCable(cable) * setsPerConduit(cable, ids.length);
      ids.forEach(id => totals.set(id, (totals.get(id) || 0) + added));
    });
  }
  return cable => {
    /** @type {{ conductors: number, conduitId: string|null }} */
    const result = { conductors: conductorsInCable(cable), conduitId: null };
    if (!known.size) return result;
    conduitsOf(cable).forEach(id => {
      const total = totals.get(id) || 0;
      if (total > result.conductors) {
        result.conductors = total;
        result.conduitId = id;
      }
    });
    return result;
  };
}
