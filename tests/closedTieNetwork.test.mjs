import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { solveClosedTieNetwork } from '../analysis/closedTieNetwork.mjs';

const node = (id, r, x, kv = 0.48, factor = 1) => ({ id, rOhm: r, xOhm: x, voltageKV: kv, openKA: factor * kv / (Math.sqrt(3) * Math.hypot(r, x)) });
const close = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b}`);
/** The 1 micro-ohm floor on a bolted tie costs about 1e-5 of the current. */
const nearly = (a, b) => assert.ok(Math.abs(a - b) <= 1e-4 * Math.abs(b), `${a} vs ${b}`);

describe('Closed-tie network', () => {
  it('doubles the fault current of two identical sources joined by a bolted tie', () => {
    const [a, b] = solveClosedTieNetwork([node('A', 0.002, 0.01), node('B', 0.002, 0.01)], [{ a: 'A', b: 'B' }]);
    nearly(a.closedKA, 2 * a.openKA);
    nearly(b.closedKA, 2 * b.openKA);
  });

  it('matches the hand parallel of two unequal sources through a tie impedance', () => {
    const zA = { re: 0.002, im: 0.010 };
    const zB = { re: 0.004, im: 0.020 };
    const zt = { re: 0.001, im: 0.003 };
    const [a] = solveClosedTieNetwork([node('A', zA.re, zA.im), node('B', zB.re, zB.im)], [{ a: 'A', b: 'B', rOhm: zt.re, xOhm: zt.im }]);
    // Z_eq at A = Z_A in parallel with (Z_tie + Z_B)
    const branch = { re: zt.re + zB.re, im: zt.im + zB.im };
    const num = { re: zA.re * branch.re - zA.im * branch.im, im: zA.re * branch.im + zA.im * branch.re };
    const den = { re: zA.re + branch.re, im: zA.im + branch.im };
    const d2 = den.re * den.re + den.im * den.im;
    const eq = { re: (num.re * den.re + num.im * den.im) / d2, im: (num.im * den.re - num.re * den.im) / d2 };
    close(a.zEquivalentOhm.r, eq.re, 1e-9);
    close(a.zEquivalentOhm.x, eq.im, 1e-9);
    close(a.closedKA, 0.48 / (Math.sqrt(3) * Math.hypot(eq.re, eq.im)), 1e-6);
  });

  it('lets a tie impedance limit the contribution from the other side', () => {
    const bolted = solveClosedTieNetwork([node('A', 0.002, 0.01), node('B', 0.002, 0.01)], [{ a: 'A', b: 'B' }])[0].closedKA;
    const limited = solveClosedTieNetwork([node('A', 0.002, 0.01), node('B', 0.002, 0.01)], [{ a: 'A', b: 'B', rOhm: 0.01, xOhm: 0.05 }])[0].closedKA;
    assert.ok(limited < bolted && limited > node('A', 0.002, 0.01).openKA);
  });

  it('carries the solver voltage factor through unchanged', () => {
    const [a] = solveClosedTieNetwork([node('A', 0.002, 0.01, 0.48, 1.05), node('B', 0.002, 0.01, 0.48, 1.05)], [{ a: 'A', b: 'B' }]);
    close(a.factor, 1.05, 1e-9);
    nearly(a.closedKA, 2 * a.openKA);
  });

  it('solves a chain of ties and a ring of ties', () => {
    const three = [node('A', 0.002, 0.01), node('B', 0.002, 0.01), node('C', 0.002, 0.01)];
    const chain = solveClosedTieNetwork(three, [{ a: 'A', b: 'B' }, { a: 'B', b: 'C' }]);
    // Bolted chain: all three sources in parallel at every bus.
    chain.forEach(result => nearly(result.closedKA, 3 * result.openKA));
    const ring = solveClosedTieNetwork(three, [{ a: 'A', b: 'B', rOhm: 0.005, xOhm: 0.02 }, { a: 'B', b: 'C', rOhm: 0.005, xOhm: 0.02 }, { a: 'C', b: 'A', rOhm: 0.005, xOhm: 0.02 }]);
    ring.forEach(result => assert.ok(result.closedKA > result.openKA && result.closedKA < 3 * result.openKA));
    // The ring is symmetric, so every bus sees the same current.
    close(ring[0].closedKA, ring[1].closedKA, 1e-9);
    close(ring[1].closedKA, ring[2].closedKA, 1e-9);
  });

  it('is never above the plain sum of the open-tie currents', () => {
    const results = solveClosedTieNetwork([node('A', 0.002, 0.01), node('B', 0.003, 0.012)], [{ a: 'A', b: 'B', rOhm: 0.0005, xOhm: 0.002 }]);
    assert.ok(results[0].closedKA <= results[0].openKA + results[1].openKA + 1e-9);
  });
});
