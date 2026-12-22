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
