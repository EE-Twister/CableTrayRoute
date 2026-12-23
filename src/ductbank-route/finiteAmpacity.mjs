// @ts-check
// Ampacity of every cable in a duct bank from the finite-difference solver.
//
// The solver is linear in heat: with the geometry fixed, a conduit's temperature is its temperature at the
// present loads plus a constant times any heat added to that conduit. So one extra solve per conduit gives
// that constant, and the current that brings a cable to its rating follows directly:
//
//   T_conductor(I) = T_conduit + g (q I^2 - P) + q I^2 R_self = rating
//   I = sqrt((rating - T_conduit + g P) / (q (g + R_self)))
//
// with P the cable's present loss, q its loss per ampere squared and g the conduit's rise per W/m added.
// That rates one cable while the others stay at their present loads. ratingsWithAllLoads() raises every load in the
// same proportion instead, which is what the phases of one circuit, or a bank as it is filled, do.
// The page used to search for I with up to 18 solves per cable, over 500 for a 30-cable bank.

/** Heat added to a conduit to measure its own rise, W/m. */
const PROBE_W_PER_M = 50;

/**
 * @typedef {Record<string, any> & { conduit_id: string }} DuctbankCable
 * @typedef {{ conduitTemps: Record<string, number> }} SolverResult
 */

/**
 * @param {object} options
 * @param {DuctbankCable[]} options.cables every cable in the bank, at its present load
 * @param {SolverResult} options.present the solution at the present loads
 * @param {(cables: DuctbankCable[]) => Promise<SolverResult> | SolverResult} options.solve solves with each
 *   cable's `heat_loss_w_per_m`, where it has one, in place of its load
 * @param {(cable: DuctbankCable, amps?: number) => number} options.heatLoss W/m at a current, or at the load
 * @param {(cable: DuctbankCable) => number} options.selfResistance conductor to conduit, K·m/W
 * @param {(cable: DuctbankCable) => number} options.rating conductor temperature rating, °C
 * @param {(done: number, total: number) => void} [options.onProgress] conduits solved so far
 * @returns {Promise<number[]>} amperes in the order of `cables`; NaN for a cable that can't be rated
 */
export async function solveFiniteAmpacities({ cables, present, solve, heatLoss, selfResistance, rating, onProgress }) {
  const rateable = cables.filter(cable => heatLoss(cable, 1) > 0 && Number.isFinite(present.conduitTemps[cable.conduit_id]));
  const conduitIds = [...new Set(rateable.map(cable => cable.conduit_id))];
  /** @type {Map<string, number>} */
  const risePerWatt = new Map();
  let done = 0;
  onProgress?.(done, conduitIds.length);
  for (const id of conduitIds) {
    const probe = rateable.find(cable => cable.conduit_id === id);
    const heated = cables.map(cable => (cable === probe
      ? { ...cable, heat_loss_w_per_m: heatLoss(cable) + PROBE_W_PER_M }
      : cable));
    const result = await solve(heated);
    const rise = (result.conduitTemps[id] - present.conduitTemps[id]) / PROBE_W_PER_M;
    // Added heat always warms the conduit. A solver that shows no rise ignored it, and would rate the cable too high.
    if (rise > 0) risePerWatt.set(id, rise);
    done += 1;
    onProgress?.(done, conduitIds.length);
  }
  return cables.map(cable => {
    const rise = risePerWatt.get(cable.conduit_id);
    if (rise === undefined || !rateable.includes(cable)) return Number.NaN;
    const lossPerAmpSquared = heatLoss(cable, 1);
    const margin = rating(cable) - present.conduitTemps[cable.conduit_id] + rise * heatLoss(cable);
    const amps = Math.sqrt(margin / (lossPerAmpSquared * (rise + selfResistance(cable))));
    return margin <= 0 ? 0 : amps;
  });
}

/**
 * The current that brings each cable to its rating when every load in the bank changes in the same proportion. With all
 * loads times k, all heat and so the rise of the conductor above its temperature in the unloaded bank goes with k²:
 *
 *   k = sqrt((rating - T_unloaded) / (T_conductor - T_unloaded))
 *
 * A cable without a load of its own keeps its rating beside the present loads.
 *
 * @param {object} options
 * @param {DuctbankCable[]} options.cables every cable in the bank, at its present load
 * @param {SolverResult} options.present the solution at the present loads
 * @param {SolverResult} options.unloaded the solution with no heat from any cable
 * @param {number[]} options.others the ratings beside the present loads, from solveFiniteAmpacities()
 * @param {(cable: DuctbankCable) => number} options.load amperes
 * @param {(cable: DuctbankCable) => number} options.conductorTemperature at the present loads, °C
 * @param {(cable: DuctbankCable) => number} options.rating conductor temperature rating, °C
 * @returns {number[]} amperes in the order of `cables`; NaN for a cable that can't be rated
 */
export function ratingsWithAllLoads({ cables, present, unloaded, others, load, conductorTemperature, rating }) {
  const anyLoad = cables.some(cable => load(cable) > 0);
  return cables.map((cable, index) => {
    // Without a rating of its own the solver did not see the cable's heat, and would rate it too high here too.
    if (!Number.isFinite(others[index]) || !Number.isFinite(present.conduitTemps[cable.conduit_id])) return Number.NaN;
    if (!(load(cable) > 0)) return anyLoad || cables.length === 1 ? others[index] : Number.NaN;
    const cold = unloaded.conduitTemps[cable.conduit_id];
    const rise = conductorTemperature(cable) - cold;
    return rise > 0 ? load(cable) * Math.sqrt(Math.max(0, rating(cable) - cold) / rise) : Number.NaN;
  });
}

/**
 * The rating of every cable for all loads rising together, as the phases of a circuit do: the solves beside the present
 * loads, then one of the unloaded bank.
 *
 * @param {object} options as for solveFiniteAmpacities() and ratingsWithAllLoads()
 * @param {DuctbankCable[]} options.cables
 * @param {SolverResult} options.present
 * @param {(cables: DuctbankCable[]) => SolverResult | Promise<SolverResult>} options.solve
 * @param {(cable: DuctbankCable, amps?: number) => number} options.heatLoss
 * @param {(cable: DuctbankCable) => number} options.selfResistance
 * @param {(cable: DuctbankCable) => number} options.load amperes
 * @param {(cable: DuctbankCable, conduitTemperature: number, amps: number) => number} options.conductorTemperature °C
 * @param {(cable: DuctbankCable) => number} options.rating °C
 * @param {(done: number, count: number) => void} [options.onProgress]
 * @returns {Promise<number[]>} amperes in the order of `cables`; NaN for a cable that can't be rated
 */
export async function solveBankRatings({ cables, present, solve, heatLoss, selfResistance, load, conductorTemperature, rating, onProgress }) {
  const others = await solveFiniteAmpacities({ cables, present, solve, heatLoss, selfResistance, rating, onProgress });
  const unloaded = await solve(cables.map(cable => ({ ...cable, heat_loss_w_per_m: 0 })));
  return ratingsWithAllLoads({
    cables, present, unloaded, others, load, rating,
    conductorTemperature: cable => conductorTemperature(cable, present.conduitTemps[cable.conduit_id], load(cable)),
  });
}
