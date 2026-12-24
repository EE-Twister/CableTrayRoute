/** One tray has several fill numbers. Each has its own name, and each can be worked out by hand. */
import assert from 'node:assert/strict';
import { FILL_MEASURES, trayFillMeasures } from '../analysis/fillMeasures.mjs';
import { openCoreSample } from './helpers/coreSampleProject.mjs';

const store = await openCoreSample();
const tray = store.getTrays().find(row => row.tray_id === 'TR-PWR-101');
const by = Object.fromEntries(trayFillMeasures(tray, store.getCables(), { fillLimitPct: 40 }).map(item => [item.key, item]));
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.01, `expected ${expected}, got ${actual}`);

// Five cables of 2.1, 0.95, 1.05, 1.28 and 1.18 in: pi/4 x 9.4458 = 7.419 in2 in a 24 x 6 in tray is 5.15%.
near(by.crossSection.value, 7.4187 / 144 * 100);
// Optimal Route plans a 24 in ladder tray to the 28 in2 of Table 392.22(A)(1), not to 40% of 144 = 57.6 in2: 26.5%.
near(by.routing.value, 7.4187 / 28 * 100);
// 28 in2 is typed in the Raceway Schedule: 28 / 144 = 19.44%.
near(by.entered.value, 28 / 144 * 100);
// The largest cable is 3-500 kcmil: 392.22(A)(1)(a) allows diameters up to the 12 in width of its compartment, 2.1 / 12 = 17.5%.
near(by.allowance.value, 17.5);
assert.equal(new Set(Object.values(FILL_MEASURES).map(item => item.name)).size, 6, 'no two measures share a name');

const limited = trayFillMeasures(tray, store.getCables(), { fillLimitPct: 10 });
near(limited.find(item => item.key === 'routing').value, 7.4187 / 14.4 * 100);

// What can't be worked out says why, and is never 0%.
const [allowance, , routing, entered] = trayFillMeasures({ tray_id: 'T', inside_width: 12, tray_depth: 4 }, []);
assert.deepEqual([allowance.value, allowance.reason], [null, 'No cable is assigned to this tray.']);
assert.equal(routing.value, null);
assert.equal(entered.reason, 'No fill area is entered.');
const noOd = trayFillMeasures({ tray_id: 'T', inside_width: 12, tray_depth: 4 }, [{ tag: 'C-1', raceway_ids: ['T'] }]);
assert.equal(noOd[1].reason, 'No outside diameter: C-1.');
console.log('fillMeasures ok');
