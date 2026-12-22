import assert from 'node:assert/strict';
import {
  buildShortCircuitComparison,
  getShortCircuitFreshness,
} from '../studies/shortCircuit.js';

const currentResults = {
  busA: { equipmentTag: 'BUS-A', threePhaseKA: 12.5 },
  busB: { equipmentTag: 'BUS-B', threePhaseKA: 7.25 },
  _meta: {
    inputFingerprint: 'current-inputs',
    history: [{
      updatedAt: '2026-07-14T12:00:00.000Z',
      method: 'ANSI',
      buses: [
        { id: 'busA', equipmentTag: 'BUS-A', threePhaseKA: 11.75 },
        { id: 'busC', equipmentTag: 'BUS-C', threePhaseKA: 3.5 },
      ],
    }],
  },
};

// One verdict for the page: the study assessment. A saved result whose own input fingerprint still matched read
// "Results match current inputs" above bars marked "Stale" after a trip setting had changed.
const verdict = (freshness, eligible = false) => getShortCircuitFreshness(freshness && { freshness, eligible });
assert.deepEqual([verdict('current', true).status, verdict('current', true).label, verdict('current', true).usable], ['current', 'Results match current inputs', true]);
assert.deepEqual([verdict('stale').status, verdict('stale').label, verdict('stale').usable], ['stale', 'Results are stale', false]);
assert.deepEqual([verdict('current').status, verdict('current').usable], ['incomplete', true], 'a study with missing inputs is not out of date');
assert.deepEqual([verdict('unknown').status, verdict('unknown').usable], ['unknown', false]);
assert.equal(verdict(undefined).status, 'unknown');

const comparison = buildShortCircuitComparison(currentResults);
assert.equal(comparison.previous.method, 'ANSI');
assert.deepEqual(comparison.rows, [
  { tag: 'BUS-A', currentKa: 12.5, previousKa: 11.75, deltaKa: 0.75 },
  { tag: 'BUS-B', currentKa: 7.25, previousKa: null, deltaKa: null },
  { tag: 'BUS-C', currentKa: null, previousKa: 3.5, deltaKa: null },
]);

console.log('shortCircuitHistory tests passed');
