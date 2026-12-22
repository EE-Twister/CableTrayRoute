// @ts-check
/**
 * Weight correction factor for several cables pulled together into one conduit.
 *
 * Cables that lie side by side or nest in a round conduit press on its wall with more than their
 * weight, so the friction coefficient is multiplied by a factor w in both the straight-run and the
 * capstan (bend) equations. A single cable has w = 1. With D the conduit inside diameter and d the
 * cable outside diameter:
 *
 *   2 cables            w = 1 / √(1 − (d / (D − d))²)
 *   3 cables, triangular w = the same equation, used when D/d < 2.5
 *   3 cables, cradled   w = 1 + (4/3) · (d / (D − d))², used when D/d ≥ 2.5
 *   4 or more cables    w = 1.4
 *
 * Sources:
 *   Southwire Power Cable Installation Guide (configurations, D/d = 2.5 limit, triangular factor for 2 cables)
 *     https://www.southwire.com/medias/sys_master/installation-manuals/installation-manuals/h29/hb6/8887676141598/PowerCableInstallGuidepdf.pdf
 *   https://www.field-pm.com/charts/cable-pulling-tension-sidewall-pressure (triangular and cradled equations)
 *   Polywater Pull-Planner help (1.4 for four or more cables; how w enters the tension equations)
 *     https://www.polywater.com/wp-content/uploads/2022/03/PP40HelpEN.pdf
 *     https://www.polywater.com/en/knowledge-hub/weight-correction-factor-in-pulling-tension-calculations/
 */

/** D/d at or above which three single cables lie cradled instead of nesting in a triangle. */
const CRADLED_MIN_RATIO = 2.5;
/** Largest fill NEC Chapter 9 Table 1 allows, used for the tightest legal conduit when its size is not given. */
const MAX_FILL = { 2: 0.31, 3: 0.40 };
/** Below this D/d the cables cannot lie in the conduit at all (circle packing). */
const MIN_FIT_RATIO = { 2: 2, 3: 1 + 2 / Math.sqrt(3) };

/**
 * @param {{ cableCount: number, cableDiameterIn?: number|null, conduitInnerDiameterIn?: number|null }} input
 *   cableDiameterIn: outside diameter of the largest cable in the pull
 * @returns {{ factor: number|null, configuration: string, ratio: number|null, assumed: boolean, note: string }}
 *   factor is null when the cables do not fit in the conduit
 */
export function pullWeightCorrection({ cableCount, cableDiameterIn = null, conduitInnerDiameterIn = null }) {
  const count = Math.max(1, Math.round(Number(cableCount) || 1));
  if (count === 1) {
    return { factor: 1, configuration: 'single', ratio: null, assumed: false, note: 'Single cable: no weight correction.' };
  }
  if (count >= 4) {
    return {
      factor: 1.4, configuration: 'complex', ratio: null, assumed: false,
      note: `Weight correction 1.40 for ${count} cables in one conduit.`,
    };
  }
  const lanes = /** @type {2|3} */ (count);
  const known = Number(cableDiameterIn) > 0 && Number(conduitInnerDiameterIn) > 0;
  // n · (d/D)² = fill, so the tightest legal conduit has D/d = √(n / fill).
  const ratio = known
    ? Number(conduitInnerDiameterIn) / Number(cableDiameterIn)
    : Math.sqrt(lanes / MAX_FILL[lanes]);
  if (ratio <= MIN_FIT_RATIO[lanes]) {
    return {
      factor: null, configuration: 'does-not-fit', ratio, assumed: false,
      note: `${count} cables of this diameter do not fit in the conduit (inside diameter is ${ratio.toFixed(2)} cable diameters).`,
    };
  }
  const x = 1 / (ratio - 1); // d / (D − d)
  const cradled = count === 3 && ratio >= CRADLED_MIN_RATIO;
  const factor = cradled ? 1 + (4 / 3) * x * x : 1 / Math.sqrt(1 - x * x);
  const configuration = count === 2 ? 'two-cable' : cradled ? 'cradled' : 'triangular';
  const basis = known
    ? `D/d = ${ratio.toFixed(2)}`
    : `conduit or cable diameter not given, so the fullest conduit NEC allows (${MAX_FILL[lanes] * 100}% fill) is assumed`;
  return {
    factor, configuration, ratio, assumed: !known,
    note: `Weight correction ${factor.toFixed(2)} for ${count} cables in one conduit (${configuration}, ${basis}).`,
  };
}
