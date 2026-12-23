// @ts-check
/** An arc flash at one typed place, run by the project's own arc flash study on the quick network. */
import { DEFAULT_MAX_ARC_DURATION_S, runArcFlash } from './arcFlash.mjs';
import { arcingCurrents, incidentEnergy } from './ieee1584.mjs';
import { QUICK_IDS, buildQuickNetwork, quickArcProblems } from './quickNetwork.mjs';

/** @typedef {import('./quickNetwork.mjs').QuickSupply & import('./quickNetwork.mjs').QuickArc} QuickArcInput */

/**
 * @param {QuickArcInput} input
 * @param {{ device?: any }} [options] the library record of the chosen device
 * @returns {Promise<{ problems: import('./quickNetwork.mjs').QuickProblem[], components: any[], location: any }>}
 */
export async function runQuickArcFlash(input, { device = null } = {}) {
  const problems = quickArcProblems(input);
  if (problems.length) return { problems, components: [], location: null };
  const components = buildQuickNetwork(input, { arc: true, deviceType: device?.type });
  const results = /** @type {Record<string, any>} */ (await runArcFlash({
    oneLine: { activeSheet: 0, sheets: [{ components }] }, cables: [], tccSettings: null, method: 'ANSI',
    maxArcDurationS: input.maxArcDurationS || null, ...(device ? { deviceCatalog: [device] } : {}),
  }));
  return { problems, components, location: results[QUICK_IDS.bus] };
}

/**
 * Energy and boundary against the clearing time, at the fault current, gap, box and distance of a result. IEEE 1584 energy
 * grows in proportion to time, for the full and the reduced arcing current alike; the higher of the two is the curve.
 * @param {any} location one location of an arc flash result
 * @param {number[]} times seconds
 * @returns {Array<{ time: number, energy: number, boundaryMm: number }>}
 */
export function energyAgainstTime(location, times) {
  const used = location?.calculationInputs;
  if (!(used?.boltedFaultCurrentKA > 0)) return [];
  const params = { EC: used.electrodeConfiguration, Voc_kV: used.voltageKVUsed, Ibf_kA: used.boltedFaultCurrentKA, G_mm: used.gapMM, D_mm: used.workingDistanceMM };
  try {
    const current = arcingCurrents({ ...params, height_mm: used.boxHeightMM, width_mm: used.boxWidthMM, depth_mm: used.boxDepthMM });
    return times.map(time => {
      const cases = [incidentEnergy(params, current, 'full', time), incidentEnergy(params, current, 'reduced', time)];
      const worst = cases[1].E_cal > cases[0].E_cal ? cases[1] : cases[0];
      return { time, energy: worst.E_cal, boundaryMm: worst.AFB_mm };
    });
  } catch {
    return [];
  }
}

/** The longest clearing time that keeps the energy at or under a limit, or null. @param {any} location @param {number} limit cal/cm² */
export function longestTimeFor(location, limit) {
  const [atOne] = energyAgainstTime(location, [1]);
  return atOne?.energy > 0 ? limit / atOne.energy : null;
}

export { DEFAULT_MAX_ARC_DURATION_S };
