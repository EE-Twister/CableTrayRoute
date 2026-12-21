/**
 * The worker router used to return two "beyond proximity" exclusions for
 * every tray out of reach of a cable's ends (about 2,000 records, ~214 KB,
 * per cable on a 1,012-tray model). Those trays were never candidates. It now
 * reports the nearest raceway only when no raceway is within reach of an end,
 * and still reports real rejections such as capacity.
 */
import { describe, it } from 'node:test';
import assert from 'assert/strict';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { summarizeRouteScreening } from '../analysis/routeScreeningSummary.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const workerCode = readFileSync(join(__dirname, '..', 'routeWorker.js'), 'utf8');
const quietConsole = { ...console, warn() {} };
const Router = new Function('self', 'console', `${workerCode}\nreturn CableRoutingSystem;`)({ postMessage: () => {} }, quietConsole);

// A row of 20 parallel 100 ft trays, 10 ft apart, running east at y = 0, 10, ... 190.
const trays = Array.from({ length: 20 }, (_, i) => ({
    tray_id: `T${i}`, start_x: 0, start_y: i * 10, start_z: 10, end_x: 100, end_y: i * 10, end_z: 10,
    width: 12, height: 4, num_slots: 1, current_fill: 0
}));

function router(extraTrays = []) {
    const system = new Router({ fillLimit: 0.4, proximityThreshold: 72 });
    [...trays, ...extraTrays].forEach(tray => system.addTraySegment(tray));
    system.prepareBaseGraph();
    return system;
}

describe('worker routing screening records', () => {
    it('does not list trays that are merely out of reach of the cable ends', () => {
        const result = router().calculateRoute([0, 0, 10], [100, 0, 10], 0.5, '');
        assert.equal(result.success, true);
        assert.deepEqual(result.tray_segments, ['T0']);
        assert.deepEqual(result.exclusions, []);
    });

    it('reports the nearest raceway once when no raceway is within reach of an end', () => {
        const result = router().calculateRoute([50, -30, 10], [100, 0, 10], 0.5, '');
        assert.equal(result.success, true);
        const proximity = result.exclusions.filter(item => /beyond_proximity/.test(item.reason));
        assert.equal(proximity.length, 1);
        assert.equal(proximity[0].tray_id, 'T0');
        assert.equal(proximity[0].reason, 'start_beyond_proximity');
        assert.match(proximity[0].message, /30\.0 ft > Max 6\.0 ft/);
        const summary = summarizeRouteScreening(result);
        assert.equal(summary.total, 1);
        assert.equal(summary.groups[0].label, 'Start outside search range');
    });

    it('still reports capacity rejections', () => {
        const full = { tray_id: 'FULL', start_x: 0, start_y: 0, start_z: 12, end_x: 100, end_y: 0, end_z: 12, width: 1, height: 1, num_slots: 1, current_fill: 0.4 };
        const result = router([full]).calculateRoute([0, 0, 10], [100, 0, 10], 0.5, '');
        assert.deepEqual(result.exclusions.map(item => [item.tray_id, item.reason]), [['FULL', 'over_capacity']]);
    });
});
