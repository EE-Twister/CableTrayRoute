/**
 * Rebalance Tray Fill runs in the batch routing worker and starts from the
 * fill the routing run left. It used to reseed fill from the schedule's
 * current_fill, so a tray holding 3.02 in² of routed cable showed 0.00 after
 * Rebalance, and it compared that schedule fill with a per-slot maximum.
 */
import { describe, it } from 'node:test';
import assert from 'assert/strict';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const workerCode = readFileSync(join(__dirname, '..', 'routeWorker.js'), 'utf8');
const batchCode = readFileSync(join(__dirname, '..', 'batchRouteWorker.js'), 'utf8')
    .replace("importScripts('routeWorker.js');", '');

function send(data) {
    const messages = [];
    const self = { postMessage: message => messages.push(message) };
    const quietConsole = { ...console, log() {}, warn() {} };
    const onmessage = new Function('self', 'performance', 'console', `${workerCode}\n${batchCode}\nreturn self.onmessage;`)(self, globalThis.performance, quietConsole);
    onmessage({ data: structuredClone(data) });
    return messages;
}

const tray = (id, y, extra = {}) => ({
    tray_id: id, start_x: 0, start_y: y, start_z: 10, end_x: 100, end_y: y, end_z: 10,
    width: 12, height: 1, num_slots: 1, current_fill: 0, ...extra
});
const cables = (count, extra = {}) => Array.from({ length: count }, (_, i) => ({
    name: `C${i}`, diameter: 0.8, start: [0, 0, 10], end: [100, 0, 10], allowed_cable_group: '', ...extra
}));
const area = Math.PI * 0.4 ** 2;
const options = fillLimit => ({ fillLimit, proximityThreshold: 72 });

function route(trays, cableList, fillLimit = 0.4) {
    return send({ type: 'start', trays, options: options(fillLimit), cables: cableList }).find(m => m.type === 'done');
}

function rebalance(done, cableList, fillLimit) {
    const routes = done.results.map((result, index) => ({
        index,
        ...cableList[index],
        routed: result.success,
        route_segments: result.route_segments,
        tray_segments: result.tray_segments
    }));
    const messages = send({ type: 'rebalance', trays: done.finalTrays, options: options(fillLimit), routes });
    return { outcome: messages.find(m => m.type === 'rebalanced'), progress: messages.filter(m => m.type === 'rebalance-progress') };
}

const fills = utilization => Object.fromEntries(Object.entries(utilization).map(([id, row]) => [id, Number(row.current_fill.toFixed(3))]));

describe('Rebalance Tray Fill', () => {
    it('keeps routed fill when an overfilled tray has no cables to move', () => {
        const cableList = cables(6);
        const done = route([tray('T1', 0, { current_fill: 5 }), tray('T2', 3)], cableList);
        assert.deepEqual(fills(done.utilization), { T1: 5, T2: 3.016 });

        const { outcome } = rebalance(done, cableList, 0.4);
        assert.deepEqual(outcome.overfilled, ['T1']);
        assert.equal(outcome.rerouted.length, 0);
        assert.deepEqual(fills(outcome.utilization), { T1: 5, T2: 3.016 });
    });

    it('moves cables off a tray overfilled at a lower fill limit and conserves fill', () => {
        const cableList = cables(6).map((cable, i) => (i === 0 ? { ...cable, locked: true } : cable));
        const done = route([tray('T1', 0), tray('T2', 3)], cableList);
        assert.deepEqual(fills(done.utilization), { T1: 3.016, T2: 0 });

        const { outcome, progress } = rebalance(done, cableList, 0.2);
        assert.deepEqual(outcome.overfilled, ['T1']);
        assert.deepEqual(outcome.stillOverfilled, []);
        assert.equal(outcome.fixedCount, 1);
        assert.ok(!outcome.rerouted.some(row => row.index === 0), 'locked cable keeps its route');
        assert.equal(progress.length, 5);
        const after = fills(outcome.utilization);
        assert.ok(after.T1 <= 0.2 * 12 + 1e-9, `T1 ${after.T1} within the 2.4 in² limit`);
        assert.equal(Number((after.T1 + after.T2).toFixed(3)), Number((6 * area).toFixed(3)));
        const onT2 = outcome.rerouted.filter(row => row.result.tray_segments.includes('T2')).length;
        assert.equal(Number(after.T2.toFixed(3)), Number((onT2 * area).toFixed(3)));
        assert.deepEqual(outcome.finalTrays.map(t => Number(t.slotFills[0].toFixed(3))), [after.T1, after.T2]);
    });

    it('checks each slot against its own limit', () => {
        const slotted = tray('T1', 0, { num_slots: 2, slot_groups: { 0: 'P', 1: 'C' } });
        const cableList = cables(4, { allowed_cable_group: 'P' });
        const done = route([slotted, tray('T2', 3)], cableList);
        assert.deepEqual(done.finalTrays[0].slotFills.map(v => Number(v.toFixed(3))), [2.011, 0]);

        // At 20 % a 6 in² slot holds 1.2 in²; the tray total (2.01 of 2.4) is not over.
        const { outcome } = rebalance(done, cableList, 0.2);
        assert.deepEqual(outcome.overfilled, ['T1']);
        assert.deepEqual(outcome.stillOverfilled, []);
        const t1 = outcome.finalTrays.find(t => t.tray_id === 'T1');
        assert.ok(t1.slotFills[0] <= 1.2 + 1e-9, `slot 0 ${t1.slotFills[0]} within 1.2 in²`);
        assert.equal(t1.slotFills[1], 0);
    });

    it('reports no overfill when every slot is within its limit', () => {
        const cableList = cables(2);
        const done = route([tray('T1', 0), tray('T2', 3)], cableList);
        const { outcome } = rebalance(done, cableList, 0.4);
        assert.deepEqual(outcome.overfilled, []);
        assert.deepEqual(fills(outcome.utilization), fills(done.utilization));
    });
});
