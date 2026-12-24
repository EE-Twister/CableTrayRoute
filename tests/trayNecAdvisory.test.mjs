import assert from 'assert';
import { getTrayNecAdvisories } from '../src/routing/trayNecAdvisory.mjs';

// 12 in x 4 in ladder tray at 40% planning fill = 19.2 in², Table 392.22(A)(1) allows 14.0 in².
const deep = { tray_id: 'T1', width: 12, height: 4, tray_type: 'ladder' };
let adv = getTrayNecAdvisories([deep], 40);
assert.strictEqual(adv.length, 1);
assert.ok(Math.abs(adv[0].planningArea - 19.2) < 1e-9);
assert.strictEqual(adv[0].necArea, 14.0);

// Shallow tray: 12 x 2 x 40% = 9.6 in² <= 14.0, no advisory.
assert.strictEqual(getTrayNecAdvisories([{ tray_id: 'T2', width: 12, height: 2 }], 40).length, 0);
// Solid bottom has the smaller 11.0 in² allowance: 12 x 2 x 0.5 = 12 > 11.
assert.strictEqual(getTrayNecAdvisories([{ tray_id: 'T3', width: 12, height: 2, tray_type: 'solid' }], 50).length, 1);
// Width not in the table: nothing to compare against.
assert.strictEqual(getTrayNecAdvisories([{ tray_id: 'T4', width: 14, height: 6 }], 40).length, 0);

import { buildRoutingReadiness } from '../src/routing/routingReadinessModel.mjs';
const r = buildRoutingReadiness({ trayData: [{ ...deep, raceway_type: 'tray' }], cableList: [] }, { necTrayLimit: false });
assert.ok(r.warnings.some(w => w.includes('Table 392.22(A)(1)')));

// Channel trays have their own tables, and were never flagged. A 6 x 4 in ventilated channel at 40%
// = 9.6 in², where Table 392.22(A)(5) allows 3.8 in² for more than one cable; solid 3.2 in² (A)(6).
const channel = { tray_id: 'CH1', width: 6, height: 4, tray_type: 'Ventilated Channel' };
adv = getTrayNecAdvisories([channel, { ...channel, tray_id: 'CH2', tray_type: 'Solid Channel' }], 40);
assert.deepStrictEqual(adv.map(a => [a.tray_id, a.necArea, a.table]), [['CH1', 3.8, '392.22(A)(5)'], ['CH2', 3.2, '392.22(A)(6)']]);
// 6 x 1.5 in at 40% = 3.6 in², within the 3.8 in².
assert.strictEqual(getTrayNecAdvisories([{ ...channel, height: 1.5 }], 40).length, 0);

// The Raceway Schedule's tray type reaches the check.
import { normalizeTraySchedule } from '../src/routing/routingProjectAdapter.mjs';
const [scheduled] = normalizeTraySchedule([{ tray_id: 'CH1', inside_width: '6', tray_depth: '4', tray_type: 'Ventilated Channel' }]);
const readiness = buildRoutingReadiness({ trayData: [scheduled], cableList: [] }, { necTrayLimit: false });
assert.ok(readiness.warnings.some(w => w.includes('Table 392.22(A)(5) (CH1: 9.6 vs 3.8 in²)')));
console.log('tray NEC advisory tests passed');
