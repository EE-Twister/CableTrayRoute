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

/** Cables within this ratio of diameters count as alike, as in the jam check on Pull Cards. */
const ALIKE_DIAMETER_RATIO = 1.1;

/**
 * @param {Array<number|null|undefined>} diametersIn outside diameter of every cable in the pull
 * @returns {boolean} true when all are known and within 10% of one another
 */
export function cablesAlike(diametersIn) {
  const values = diametersIn.map(Number);
  return values.length > 0 && values.every(value => value > 0) && Math.max(...values) / Math.min(...values) <= ALIKE_DIAMETER_RATIO;
}

/**
 * Part of the pull's tension that presses the worst cable against a bend. The sidewall pressure on
 * that cable is share · T / R, and it is compared with the limit of one cable.
 *
 *   1 cable                          share = 1
 *   2 cables, and 3 in a triangle    share = w / 2
 *   3 cables, cradled                share = (3w − 2) / 3, the middle cable, and never less than in a triangle
 *   4 or more cables                 share = 1
 *
 * In a conduit wider than about 3.5 cables the triangle presses harder than the cradle, and nothing keeps
 * three cables from lying in one, so the larger share is taken.
 *
 * The formulas hold for like cables in a conduit. The whole tension is taken on one cable (share = 1) for
 * cables that differ by more than 10% in diameter, for cables in tray, and for four or more. Only Polywater
 * gives a formula for four or more (w / 2 = 0.7); Southwire, Okonite and Cerrowire give none.
 *
 * Sources:
 *   Polywater, one, two and three cables: https://www.polywater.com/en/knowledge-hub/coefficient-in-cable-pulling-part-4/
 *   Okonite Technical bulletin 5, one cable, cradled and triangular, against the limit of one cable:
 *     https://okonite.com/media/wysiwyg/Engineering Technical Center/Tech_05.pdf
 *   Cerrowire installation information, cradled:
 *     https://www.cerrowire.com/wp-content/uploads/2018/09/Cerrowire_Installation-Information_2013.pdf
 *
 * The limit is that of one cable with T / R. Okonite prints 1,000 lbf/ft for two or more cables, for use with T / R of
 * the whole pull only, and 500 lbf/ft with these formulas.
 *
 * @param {{ factor: number|null, configuration: string, ratio?: number|null }} correction a result of pullWeightCorrection
 * @param {boolean} alike true when the cables have about the same diameter, see cablesAlike
 * @returns {{ share: number, note: string }}
 */
export function sidewallPressureShare({ factor, configuration, ratio = null }, alike) {
  if (configuration === 'single') return { share: 1, note: 'Sidewall pressure is the tension leaving the bend divided by its radius.' };
  if (configuration === 'tray' || factor === null) return { share: 1, note: 'Sidewall pressure takes the whole tension on one cable, because the published formulas for several cables are for conduit.' };
  if (!alike) return { share: 1, note: 'Sidewall pressure takes the whole tension on one cable, because the cables are not known to be alike in diameter.' };
  if (configuration === 'complex') return { share: 1, note: 'Sidewall pressure takes the whole tension on one cable, because cable makers give no formula for four or more cables.' };
  const cradle = configuration === 'cradled' ? (3 * factor - 2) / 3 : 0;
  // The factor of the same cables in a triangle.
  const triangle = (configuration === 'cradled' ? (ratio ? 1 / Math.sqrt(1 - 1 / (ratio - 1) ** 2) : 1) : factor) / 2;
  const cradled = cradle >= triangle;
  const share = Math.max(cradle, triangle);
  const formula = cradled ? '(3w − 2)/3 of the tension' : 'w/2 of the tension';
  const arrangement = configuration === 'two-cable' ? 'two cables' : cradled ? 'three cradled cables' : 'three cables in a triangle';
  return { share, note: `Sidewall pressure is that on the cable pressed hardest: ${formula} for ${arrangement}, ${share.toFixed(2)} here, divided by the bend radius. Bends in tray take the whole tension.` };
}

/**
 * Part of the added-up tension limits that several conductors pulled together may take. Cable makers
 * give T = 0.008 · n · CMA for copper and add: "When more than three conductors are pulled together,
 * the maximum pulling tension should be reduced by 20%."
 *   https://www.cerrowire.com/wp-content/uploads/2018/09/Cerrowire_Installation-Information_2013.pdf
 *   https://usawire-cable.com/wp-content/uploads/bending-radii-and-pulling-tensions.pdf
 *   https://www.prioritywire.com/techdocs/bending.pdf
 *
 * @param {Array<number|null|undefined>} conductorCounts conductors of each cable in the pull. When one is not
 *   known, the lower limit applies.
 * @returns {number}
 */
export function bundleTensionFactor(conductorCounts) {
  const total = conductorCounts.map(count => (Number(count) > 0 ? Number(count) : Infinity)).reduce((sum, count) => sum + count, 0);
  return total <= 3 ? 1 : 0.8;
}
