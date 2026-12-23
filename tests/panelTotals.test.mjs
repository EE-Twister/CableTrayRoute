/** Panel totals: a demand of 0 is a value, not a missing one. */
import assert from 'node:assert/strict';
import { calculatePanelTotalsFromData } from '../src/panel-schedule/totalsModel.js';
import { getPhasePowerValue } from '../src/panel-schedule/phaseLoadModel.js';
import { aggregateLoadsBySource, calculateDerived } from '../src/pages/loadlist.mjs';

// A 5 kVA load at full demand and a 10 kVA spare at 0% demand: connected 15 kVA, demand 5 kVA (it gave 15).
const loads = [
  { tag: 'L1', kva: '5', kw: '4', demandKva: '5', demandKw: '4', powerFactor: '0.8', panelId: 'P1', circuit: '1' },
  { tag: 'SPARE', kva: '10', kw: '8', demandKva: '0', demandKw: 0, powerFactor: '0.8', demandFactor: '0', panelId: 'P1', circuit: '3' },
];
for (const panel of [null, { id: 'P1', circuitCount: 12, phases: 3, voltage: 208 }]) {
  const totals = calculatePanelTotalsFromData(panel, loads);
  assert.deepEqual([totals.connectedKva, totals.demandKva, totals.connectedKw, totals.demandKw], [15, 5, 12, 4]);
}
// The phases agree with the totals: the spare adds nothing to its phase (it added its 10 kVA).
assert.deepEqual(loads.map(load => getPhasePowerValue(load, 'ac')), [5000, 0]);
assert.deepEqual(loads.map(load => getPhasePowerValue(load, 'dc')), [4000, 0]);
// Without a demand figure the connected load still stands in.
assert.equal(calculatePanelTotalsFromData(null, [{ kva: 5, kw: 4, powerFactor: 0.8, demandKva: '', demandKw: undefined }]).demandKva, 5);

// Saved by an older version with a power factor of 1: 18 kW, no power factor entered, 18 kVA. The Load List shows
// 18 / 0.90 = 20 kVA and, at a demand factor of 125%, 25 kVA. So do the panel, its phases and the source summary.
const old = { tag: 'P1', source: 'LP-1', kw: '18', demandFactor: '125', kva: '18', demandKva: '22.5', demandKw: '22.5', phases: '3', panelId: 'LP-1' };
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`);
const onPanel = calculatePanelTotalsFromData(null, [old]);
near(onPanel.connectedKva, 20);
near(onPanel.demandKva, 25);
near(getPhasePowerValue(old, 'ac'), 25000);
const row = calculateDerived(old);
near(row.kva, 20);
near(row.demandKva, 25);
const summary = aggregateLoadsBySource([old])['LP-1'];
near(summary.kVA, 20);
near(summary.demandKVA, 25);
// A row with only a kVA keeps it.
near(calculatePanelTotalsFromData(null, [{ kva: 7, demandKva: 6 }]).demandKva, 6);
// Older projects can hold a grouped number as text. The Load List reads 1200, and the panel read 1.
const grouped = calculatePanelTotalsFromData(null, [{ kva: '1 200' }, { kw: '1,800', powerFactor: 0.9 }]);
near(grouped.connectedKva, 1200 + 2000);
near(grouped.connectedKw, 1800);
console.log('panel totals: ok');
