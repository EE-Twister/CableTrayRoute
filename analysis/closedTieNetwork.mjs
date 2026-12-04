// @ts-check
// Fault current with normally-open ties closed, solved as a network.
//
// The short-circuit solver studies the diagram as drawn: each bus has the impedance of the single
// path from its own source. A bus whose feed is independent of the others therefore has a Thevenin
// impedance to ground, and closing a tie joins those buses through the tie. The impedance looking
// into each bus is then the diagonal of the inverse of the nodal admittance matrix, which handles
// two sources, a chain of ties and a ring of ties alike.
//
// It assumes each bus's open-tie impedance is its own source path (sources behind different buses
// are independent) and that the voltage factor the solver applied is the same with the tie closed.
// Motor contribution, source angle differences and shared upstream elements are not modelled.

/** @typedef {{ re: number, im: number }} Complex */
/**
 * @typedef {{ id: string, rOhm: number, xOhm: number, voltageKV: number, openKA: number }} TieNode
 * @typedef {{ a: string, b: string, rOhm?: number, xOhm?: number }} TieLink
 * @typedef {{ id: string, openKA: number, closedKA: number, zEquivalentOhm: { r: number, x: number }, factor: number }} TieNodeResult
 */

/** A tie this small is a short circuit; its admittance is capped so the matrix stays solvable. */
const MIN_TIE_OHM = 1e-6;

/** @param {Complex} a @param {Complex} b */
const mul = (a, b) => ({ re: a.re * b.re - a.im * b.im, im: a.re * b.im + a.im * b.re });
/** @param {Complex} a @param {Complex} b */
const sub = (a, b) => ({ re: a.re - b.re, im: a.im - b.im });
/** @param {Complex} a */
const inv = a => {
  const m = a.re * a.re + a.im * a.im;
  return { re: a.re / m, im: -a.im / m };
};

/**
 * Inverse of a small complex matrix by Gauss-Jordan elimination with partial pivoting.
 *
 * @param {Complex[][]} matrix
 * @returns {Complex[][] | null} null when singular
 */
function invert(matrix) {
  const n = matrix.length;
  const work = matrix.map((row, i) => [...row.map(cell => ({ ...cell })), ...Array.from({ length: n }, (_, j) => ({ re: i === j ? 1 : 0, im: 0 }))]);
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let row = col + 1; row < n; row += 1) if (Math.hypot(work[row][col].re, work[row][col].im) > Math.hypot(work[pivot][col].re, work[pivot][col].im)) pivot = row;
    if (Math.hypot(work[pivot][col].re, work[pivot][col].im) < 1e-300) return null;
    [work[col], work[pivot]] = [work[pivot], work[col]];
    const scale = inv(work[col][col]);
    work[col] = work[col].map(cell => mul(cell, scale));
    for (let row = 0; row < n; row += 1) {
      if (row === col) continue;
      const factor = work[row][col];
      if (factor.re === 0 && factor.im === 0) continue;
      work[row] = work[row].map((cell, k) => sub(cell, mul(factor, work[col][k])));
    }
  }
  return work.map(row => row.slice(n));
}

/**
 * @param {readonly TieNode[]} nodes buses with their own-source Thevenin impedance and open-tie current
 * @param {readonly TieLink[]} ties closed ties joining them
 * @returns {TieNodeResult[] | null} null when the network cannot be solved
 */
export function solveClosedTieNetwork(nodes, ties) {
  const index = new Map(nodes.map((node, i) => [node.id, i]));
  const n = nodes.length;
  /** @type {Complex[][]} */
  const y = Array.from({ length: n }, () => Array.from({ length: n }, () => ({ re: 0, im: 0 })));
  nodes.forEach((node, i) => {
    const admittance = inv({ re: node.rOhm, im: node.xOhm });
    y[i][i] = { re: y[i][i].re + admittance.re, im: y[i][i].im + admittance.im };
  });
  for (const tie of ties) {
    const i = index.get(tie.a);
    const j = index.get(tie.b);
    if (i === undefined || j === undefined || i === j) continue;
    const r = tie.rOhm ?? 0;
    const x = tie.xOhm ?? 0;
    const z = Math.hypot(r, x) < MIN_TIE_OHM ? { re: MIN_TIE_OHM, im: 0 } : { re: r, im: x };
    const admittance = inv(z);
    y[i][i] = { re: y[i][i].re + admittance.re, im: y[i][i].im + admittance.im };
    y[j][j] = { re: y[j][j].re + admittance.re, im: y[j][j].im + admittance.im };
    y[i][j] = { re: y[i][j].re - admittance.re, im: y[i][j].im - admittance.im };
    y[j][i] = { re: y[j][i].re - admittance.re, im: y[j][i].im - admittance.im };
  }
  const z = invert(y);
  if (!z) return null;
  return nodes.map((node, i) => {
    const own = Math.hypot(node.rOhm, node.xOhm);
    const bolted = node.voltageKV / (Math.sqrt(3) * own);
    const factor = node.openKA / bolted;
    const equivalent = z[i][i];
    const magnitude = Math.hypot(equivalent.re, equivalent.im);
    return {
      id: node.id,
      openKA: node.openKA,
      closedKA: factor * node.voltageKV / (Math.sqrt(3) * magnitude),
      zEquivalentOhm: { r: equivalent.re, x: equivalent.im },
      factor
    };
  });
}
