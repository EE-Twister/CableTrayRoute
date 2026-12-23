// @ts-check
// How the power of single-phase and line-to-line equipment is split over the phases of an A/B/C study.

/** @param {unknown} value a list, or text such as "A + B" @returns {string[]} */
export function assignedPhases(value) {
  const candidates = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[\s,;/]+/) : [];
  return [...new Set(candidates
    .map(candidate => String(candidate || '').trim().toUpperCase())
    .filter(candidate => ['A', 'B', 'C'].includes(candidate)))];
}

const COS_30 = Math.sqrt(3) / 2;

/**
 * The share of a total S = P + jQ that one phase carries, as a complex factor. The shares add to one.
 *
 * Equipment between two phases carries one current, I = (S / V_AB)*, out on A and back on B. Seen from the
 * line-to-neutral voltages of a positive-sequence set (V_AB = √3 V_A ∠30°), that is S/√3 ∠-30° on the leading
 * phase and S/√3 ∠30° on the lagging one, so each line carries |S| / V_LL. An equal split of kW and kvar would give
 * 13 % less. Phase A leads B, B leads C and C leads A.
 *
 * @param {string[]} assigned the phases the equipment is on; none means all three
 * @param {string} phase
 * @returns {{ re: number, im: number }}
 */
export function phasePowerShare(assigned, phase) {
  if (!assigned.length || assigned.length === 3) return { re: 1 / 3, im: 0 };
  if (!assigned.includes(phase)) return { re: 0, im: 0 };
  if (assigned.length === 1) return { re: 1, im: 0 };
  const lagging = { A: 'B', B: 'C', C: 'A' }[phase] || '';
  return { re: COS_30 / Math.sqrt(3), im: (assigned.includes(lagging) ? -0.5 : 0.5) / Math.sqrt(3) };
}

/** @param {{ kw: number, kvar: number }} total @param {{ re: number, im: number }} share */
export const sharePQ = (total, share) => ({
  kw: total.kw * share.re - total.kvar * share.im,
  kvar: total.kw * share.im + total.kvar * share.re
});
