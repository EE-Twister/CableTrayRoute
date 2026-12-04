// @ts-check
// The fault that governs equipment duty at a bus.
//
// Interrupting ratings are usually compared with the three-phase current, but a solidly grounded
// transformer secondary can see a larger line-to-ground current (its zero-sequence impedance is only
// the transformer's), and a double-line-to-ground fault can exceed both, so the largest of the three
// is the duty the equipment has to be able to clear.

/** @typedef {{ kA: number, kind: 'three-phase' | 'line-to-ground' | 'double-line-to-ground', threePhaseKA: number, lineToGroundKA: number | null }} GoverningFault */

/**
 * @param {{ threePhaseKA?: unknown, lineToGroundKA?: unknown, doubleLineGroundKA?: unknown } | null | undefined} shortCircuit
 * @returns {GoverningFault | null} null when there is no usable three-phase result
 */
export function governingFault(shortCircuit) {
  const rawThreePhase = shortCircuit?.threePhaseKA;
  const threePhaseKA = rawThreePhase === null || rawThreePhase === undefined || rawThreePhase === '' ? NaN : Number(rawThreePhase);
  if (!Number.isFinite(threePhaseKA)) return null;
  const raw = shortCircuit?.lineToGroundKA;
  const lineToGroundKA = raw === null || raw === undefined || raw === '' ? NaN : Number(raw);
  const usable = Number.isFinite(lineToGroundKA);
  const rawDouble = shortCircuit?.doubleLineGroundKA;
  const doubleKA = rawDouble === null || rawDouble === undefined || rawDouble === '' ? NaN : Number(rawDouble);
  const lineToGround = usable ? lineToGroundKA : null;
  if (Number.isFinite(doubleKA) && doubleKA > threePhaseKA && doubleKA >= (lineToGround ?? 0)) {
    return { kA: doubleKA, kind: 'double-line-to-ground', threePhaseKA, lineToGroundKA: lineToGround };
  }
  if (usable && lineToGroundKA > threePhaseKA) {
    return { kA: lineToGroundKA, kind: 'line-to-ground', threePhaseKA, lineToGroundKA };
  }
  return { kA: threePhaseKA, kind: 'three-phase', threePhaseKA, lineToGroundKA: lineToGround };
}
