// @ts-check
/**
 * The power a generator can pass to a strong grid before, during and after a fault, from the reactances between them.
 *
 * The network is the usual one of the classical model: generator and transformer in series up to a bus, then one or two
 * lines to the grid. The fault is on line 2, `faultPlace` of the way along it from that bus, or at the bus itself.
 *
 *   Pmax = E' V / X            E' behind the transient reactance, V the voltage of the grid
 *   before  X = Xa + X1 || X2  with Xa = X'd + Xt
 *   during  X = Xa + X1 + Xa X1 / Xf   from the star of Xa, X1 and the piece Xf of line 2 up to the fault
 *   after   X = Xa + X1        when line 2 is opened, or as before when it is closed again
 *
 * A three-phase fault with no resistance, all values in per unit on one base (P. Kundur, Power System Stability and Control, 1994, chapter 13).
 */

/**
 * @typedef {{ ePrime: number, gridVoltage: number, xGenerator: number, xTransformer: number, xLine1: number, xLine2: number | null, faultPlace: number, reclosed?: boolean }} TransferInputs
 * `xLine2` is null with one line only: then the fault is on that line. `faultPlace` runs from 0, at the bus, to 1, at the grid.
 */

/** @param {TransferInputs} inputs @returns {{ pre: number, fault: number, post: number, reactances: { pre: number, fault: number | null, post: number | null } }} `null` where nothing gets through */
export function transferLimits({ ePrime, gridVoltage, xGenerator, xTransformer, xLine1, xLine2, faultPlace, reclosed = false }) {
  const near = xGenerator + xTransformer;
  const power = x => (x === null ? 0 : (ePrime * gridVoltage) / x);
  const two = xLine2 !== null;
  const pre = near + (two ? (xLine1 * Number(xLine2)) / (xLine1 + Number(xLine2)) : xLine1);
  let fault = null;
  if (two && faultPlace > 0) {
    // At the far end the grid itself is shorted, so line 1 passes nothing either.
    fault = faultPlace >= 1 ? null : near + xLine1 + (near * xLine1) / (faultPlace * Number(xLine2));
  }
  const post = reclosed ? pre : two ? near + xLine1 : null;
  return { pre: power(pre), fault: power(fault), post: power(post), reactances: { pre, fault, post } };
}
