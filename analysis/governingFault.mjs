// @ts-check
// The fault that governs equipment duty at a bus.
//
// Interrupting ratings are usually compared with the three-phase current, but a solidly grounded
// transformer secondary can see a larger line-to-ground current (its zero-sequence impedance is only
// the transformer's), so the larger of the two is the duty the equipment has to be able to clear.

/** @typedef {{ kA: number, kind: 'three-phase' | 'line-to-ground', threePhaseKA: number, lineToGroundKA: number | null }} GoverningFault */

/**
 * @param {{ threePhaseKA?: unknown, lineToGroundKA?: unknown } | null | undefined} shortCircuit
 * @returns {GoverningFault | null} null when there is no usable three-phase result
 */
export function governingFault(shortCircuit) {
  const rawThreePhase = shortCircuit?.threePhaseKA;
  const threePhaseKA = rawThreePhase === null || rawThreePhase === undefined || rawThreePhase === '' ? NaN : Number(rawThreePhase);
  if (!Number.isFinite(threePhaseKA)) return null;
  const raw = shortCircuit?.lineToGroundKA;
  const lineToGroundKA = raw === null || raw === undefined || raw === '' ? NaN : Number(raw);
  const usable = Number.isFinite(lineToGroundKA);
  if (usable && lineToGroundKA > threePhaseKA) {
    return { kA: lineToGroundKA, kind: 'line-to-ground', threePhaseKA, lineToGroundKA };
  }
  return { kA: threePhaseKA, kind: 'three-phase', threePhaseKA, lineToGroundKA: usable ? lineToGroundKA : null };
}
