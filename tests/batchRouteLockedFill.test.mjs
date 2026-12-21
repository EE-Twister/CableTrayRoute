/**
 * Regression: a locked cable's fill was counted once per route segment that
 * carried a tray_id. Field legs carry the id of the tray they join, so a cable
 * on T1 -> T2 added 3 cable areas to T1 and 2 to T2 instead of 1 and 1.
 */
import { describe, it } from 'node:test';
import assert from 'assert/strict';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { CableRoutingSystem as ModuleRouter } from '../src/routing/cableRoutingSystem.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const workerCode = readFileSync(join(__dirname, '..', 'routeWorker.js'), 'utf8');
const batchCode = readFileSync(join(__dirname, '..', 'batchRouteWorker.js'), 'utf8')
    .replace("importScripts('routeWorker.js');", '');
const WorkerRouter = new Function('self', `${workerCode}\nreturn CableRoutingSystem;`)({ postMessage: () => {} });

function runBatch(trays, options, cables) {
    const messages = [];
    const self = { postMessage: message => messages.push(message) };
    const onmessage = new Function('self', 'performance', `${workerCode}\n${batchCode}\nreturn self.onmessage;`)(self, globalThis.performance);
    onmessage({ data: { type: 'start', trays: structuredClone(trays), options, cables: structuredClone(cables) } });
    return messages.find(message => message.type === 'done');
}

const trays = [
    { tray_id: 'T1', start_x: 0, start_y: 0, start_z: 10, end_x: 100, end_y: 0, end_z: 10, width: 12, height: 4, num_slots: 1, current_fill: 0 },
    { tray_id: 'T2', start_x: 100, start_y: 0, start_z: 10, end_x: 100, end_y: 100, end_z: 10, width: 12, height: 4, num_slots: 1, current_fill: 0 }
];
const options = { fillLimit: 0.4, proximityThreshold: 72 };
const cable = { name: 'A', diameter: 1, start: [0, 2, 0], end: [100, 100, 0], allowed_cable_group: '' };
const area = Math.PI * 0.25;
const fillInCableAreas = utilization => Object.fromEntries(
    Object.entries(utilization).map(([id, row]) => [id, Number((row.current_fill / area).toFixed(6))])
);

describe('batch routing of locked cables', () => {
    it('counts a locked cable once in each tray it runs in, like an unlocked route', () => {
        const first = runBatch(trays, options, [cable]);
        const segments = first.results[0].route_segments;
        assert.ok(segments.some(seg => seg.type === 'field' && seg.tray_id), 'fixture: field legs carry their tray id');
        assert.deepEqual(fillInCableAreas(first.utilization), { T1: 1, T2: 1 });

        const locked = runBatch(trays, options, [{ ...cable, locked: true, route_segments: segments }]);
        assert.deepEqual(fillInCableAreas(locked.utilization), { T1: 1, T2: 1 });
        assert.deepEqual(locked.results[0].tray_segments, ['T1', 'T2']);
        assert.deepEqual(locked.finalTrays.map(tray => Number((tray.slotFills[0] / area).toFixed(6))), [1, 1]);
    });

    it('scales locked fill by parallel count and ignores field-only segments', () => {
        const segments = [
            { type: 'field', start: [0, 2, 0], end: [0, 0, 0], length: 2, tray_id: 'T1' },
            { type: 'tray', start: [0, 0, 10], end: [100, 0, 10], length: 100, tray_id: 'T1' },
            { type: 'field', start: [100, 0, 10], end: [100, 0, 0], length: 10, tray_id: 'T1' }
        ];
        const locked = runBatch(trays, options, [{ ...cable, parallel_count: 3, locked: true, route_segments: segments }]);
        assert.deepEqual(fillInCableAreas(locked.utilization), { T1: 3, T2: 0 });
    });
});

for (const [name, Router] of [['module', ModuleRouter], ['worker', WorkerRouter]]) {
    describe(`${name} router fill helpers`, () => {
        it('derives occupied trays from tray segments only, each once', () => {
            assert.deepEqual(Router.trayIdsFromRouteSegments([
                { type: 'field', tray_id: 'T1' },
                { type: 'tray', tray_id: 'T1' },
                { type: 'tray', tray_id: 'T2' },
                { type: 'tray', tray_id: 'T1' },
                { type: 'field', tray_id: 'T2' },
                { type: 'tray' }
            ]), ['T1', 'T2']);
            assert.deepEqual(Router.trayIdsFromRouteSegments(null), []);
        });

        it('adds a cable to a tray once even when the id is listed twice', () => {
            const system = new Router({ fillLimit: 0.4 });
            system.addTraySegment(trays[0]);
            system.updateTrayFill(['T1', 'T1'], 2, '');
            assert.deepEqual(system.trays.get('T1').slotFills, [2]);
        });
    });
}
