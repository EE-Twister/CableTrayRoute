/** Panel totals: a demand of 0 is a value, not a missing one. */
import assert from 'node:assert/strict';
import { calculatePanelTotalsFromData } from '../src/panel-schedule/totalsModel.js';

// A 5 kVA load at full demand and a 10 kVA spare at 0% demand: connected 15 kVA, demand 5 kVA (it gave 15).
const loads = [
  { tag: 'L1', kva: '5', kw: '4', demandKva: '5', demandKw: '4', panelId: 'P1', circuit: '1' },
  { tag: 'SPARE', kva: '10', kw: '8', demandKva: '0', demandKw: 0, panelId: 'P1', circuit: '3' },
];
for (const panel of [null, { id: 'P1', circuitCount: 12, phases: 3, voltage: 208 }]) {
  const totals = calculatePanelTotalsFromData(panel, loads);
  assert.deepEqual([totals.connectedKva, totals.demandKva, totals.connectedKw, totals.demandKw], [15, 5, 12, 4]);
}
// Without a demand figure the connected load still stands in.
assert.equal(calculatePanelTotalsFromData(null, [{ kva: 5, kw: 4, demandKva: '', demandKw: undefined }]).demandKva, 5);
// LP-101 of the sample: 3.2 kW and 3.24 kW, the second at 50% demand. (3.2 + 1.62) / 0.9 = 5.36 kVA, so 4.82 kW and not 6.44.
const sample = calculatePanelTotalsFromData(null, [{ kw: 3.2, demandFactor: 100, powerFactor: 0.9 }, { kw: 3.24, demandFactor: 50, powerFactor: 0.9 }]);
assert.deepEqual([sample.connectedKw, sample.demandKva, sample.demandKw].map(value => value.toFixed(2)), ['6.44', '5.36', '4.82']);
// 2,000 VA typed on the breaker in place of 5 kVA at 0.8: 1.6 kW.
const typed = calculatePanelTotalsFromData({ id: 'P1', circuitCount: 12, phases: 3, voltage: 208, breakerLayout: [{ start: 1, size: 1, position: 0 }], breakerDetails: { 1: { loadVaPerPhase: 2000 } } },
  [{ tag: 'L1', kva: '5', kw: '4', demandKva: '5', demandKw: '4', panelId: 'P1', breaker: 1 }]);
assert.deepEqual([typed.demandKva, typed.demandKw, typed.connectedKw].map(value => value.toFixed(2)), ['2.00', '1.60', '1.60']);
console.log('panel totals: ok');
