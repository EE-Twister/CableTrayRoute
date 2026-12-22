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
console.log('panel totals: ok');
