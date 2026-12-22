/**
 * A cable with assigned raceways ran through them in list order, each from its
 * drawn start to its drawn end, so a cable from the 500 ft end of a tray to the
 * 0 ft end measured 1500 ft. The assignment is now the network the shortest-path
 * search runs on. Manual tray paths had the same direction fault.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { summarizeRouteScreening } from '../analysis/routeScreeningSummary.mjs';

const read = name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const code = `${read('routeWorker.js')}\n${read('batchRouteWorker.js').replace("importScripts('routeWorker.js');", '')}`;

const tray = (id, a, b, extra = {}) => ({
    tray_id: id, start_x: a[0], start_y: a[1], start_z: a[2], end_x: b[0], end_y: b[1], end_z: b[2],
    width: 24, height: 4, num_slots: 1, current_fill: 0, allowed_cable_group: '', raceway_type: 'tray', ...extra
});
function batch(trays, cables) {
    const messages = [];
    const self = { postMessage: message => messages.push(message) };
    new Function('self', 'performance', 'console', code)(self, globalThis.performance, { ...console, warn() {} });
    self.onmessage({ data: structuredClone({
        type: 'start', trays, options: { fillLimit: 0.4, proximityThreshold: 72 },
        cables: cables.map((cable, i) => ({ name: `C${i}`, diameter: 1, allowed_cable_group: '', ...cable }))
    }) });
    return messages.find(message => message.type === 'done');
}
const route = (trays, start, end, extra) => batch(trays, [{ start, end, ...extra }]).results[0];
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) <= 1e-6, `${actual} is not ${expected}`);
const notes = result => result.exclusions.map(item => `${item.reason}: ${item.message}`);

const T1 = tray('T1', [0, 0, 10], [100, 0, 10]);
const T2 = tray('T2', [200, 0, 10], [100, 0, 10]); // drawn against the others
const T3 = tray('T3', [200, 0, 10], [300, 0, 10]);

describe('cables with assigned raceways', () => {
    it('run either way along a tray, and only between their ends', () => {
        const A = tray('A', [0, 0, 10], [500, 0, 10]);
        // 3 ft on, 500 ft along, 3 ft off.
        const reversed = route([A], [500, 3, 10], [0, 3, 10], { raceway_ids: ['A'] });
        near(reversed.total_length, 506);
        near(reversed.field_routed_length, 6);
        assert.equal(reversed.manual_raceway, true);
        assert.deepEqual(reversed.tray_segments, ['A']);
        assert.deepEqual(reversed.exclusions, []);
        near(route([A], [100, 3, 10], [200, 3, 10], { raceway_ids: ['A'] }).total_length, 106);
    });

    it('do not depend on the order of the list or the way trays were drawn', () => {
        for (const raceway_ids of [['T1', 'T2', 'T3'], ['T2', 'T1', 'T3'], ['T3', 'T2', 'T1', 'T2']]) {
            for (const [start, end] of [[[0, 3, 10], [300, 3, 10]], [[300, 3, 10], [0, 3, 10]]]) {
                const result = route([T1, T2, T3], start, end, { raceway_ids });
                near(result.total_length, 306);
                near(result.field_routed_length, 6);
                assert.deepEqual([...result.tray_segments].sort(), ['T1', 'T2', 'T3']);
                assert.deepEqual(result.exclusions, []);
            }
        }
    });

    it('stay in the assigned raceways when a shorter way exists outside them', () => {
        // A U of trays between ends 50 ft apart: 2 + 300 + 50 + 300 + 2 = 654 ft.
        const U = [tray('A', [0, 0, 10], [300, 0, 10]), tray('B', [300, 0, 10], [300, 50, 10]), tray('C', [300, 50, 10], [0, 50, 10])];
        const spare = tray('SPARE', [0, 0, 10], [0, 50, 10]);
        const result = route([...U, spare], [0, 2, 10], [0, 48, 10], { raceway_ids: ['C', 'A', 'B'] });
        near(result.total_length, 654);
        assert.deepEqual(result.tray_segments, ['A', 'B', 'C']);
    });

    it('name a gap, an unused raceway and a distant cable end', () => {
        // T1 and T3 are 100 ft apart: 3 + 100 + 100 field + 100 + 3.
        const gap = route([T1, T2, T3], [0, 3, 10], [300, 3, 10], { raceway_ids: ['T3', 'T1'] });
        near(gap.total_length, 306);
        near(gap.field_routed_length, 106);
        assert.deepEqual(notes(gap), ['raceway_gap: Assigned raceways T1 and T3 do not meet: 100.0 ft between them is field-routed']);
        assert.equal(summarizeRouteScreening(gap).groups[0].label, 'Assigned raceways do not meet');

        const unused = route([T1, T3], [10, 3, 10], [90, 3, 10], { raceway_ids: ['T1', 'T3'] });
        near(unused.total_length, 86);
        assert.deepEqual(unused.tray_segments, ['T1']);
        assert.deepEqual(notes(unused), ["raceway_unused: T3 is assigned but not on the way between the cable's ends"]);

        const distant = route([T1], [50, 60, 10], [0, 3, 10], { raceway_ids: ['T1'] });
        near(distant.total_length, 113); // 60 + 50 + 3
        assert.match(notes(distant)[0], /^start_beyond_proximity: Assigned raceways leave 60\.0 ft to the cable's start/);
    });

    it('fail with a clear message when the raceways lead nowhere, are full or are not allowed', () => {
        const nowhere = route([T1, T3], [600, 0, 10], [700, 0, 10], { raceway_ids: ['T1', 'T3'] });
        assert.equal(nowhere.success, false);
        assert.equal(nowhere.message, "Assigned raceways (T1, T3) do not lead from the cable's start to its end");
        assert.equal(route([{ ...T1, current_fill: 1000 }], [0, 3, 10], [100, 3, 10], { raceway_ids: ['T1'] }).message, 'tray T1 over capacity');
        assert.equal(route([{ ...T1, allowed_cable_group: 'HV' }], [0, 3, 10], [100, 3, 10], { raceway_ids: ['T1'], allowed_cable_group: 'LV' }).message, 'tray T1 not allowed');
    });

    it('enter a conduit at an end and may run it backwards', () => {
        const C1 = tray('DB1-C1', [0, 0, 0], [100, 0, 0], { raceway_type: 'conduit', conduit_id: 'C1', ductbankTag: 'DB1' });
        // 100 ft of conduit, 5 ft from its near end, 40 + 3 ft from its far end.
        const result = route([C1], [105, 0, 0], [40, 3, 0], { raceway_ids: ['C1'] });
        near(result.total_length, 148);
        assert.deepEqual(result.route_segments.filter(seg => seg.type === 'tray').map(seg => [seg.start, seg.end, seg.conduit_id]), [[[100, 0, 0], [0, 0, 0], 'C1']]);
    });

    it('say so when the cable has no coordinates', () => {
        const result = route([T1, T2], [NaN, NaN, NaN], [0, 3, 10], { raceway_ids: ['T1', 'T2'] });
        near(result.total_length, 200);
        assert.match(notes(result)[0], /^coordinates_missing: /);
    });

    it('charge fill once to each raceway they use and to no other', () => {
        const done = batch([T1, T2, T3], [
            { start: [150, 3, 10], end: [10, 3, 10], raceway_ids: ['T1', 'T2', 'T3'] },
            { start: [0, 3, 10], end: [90, 3, 10], raceway_ids: ['T1'] }
        ]);
        assert.deepEqual(done.finalTrays.map(item => Math.round(item.slotFills[0] / (Math.PI / 4))), [2, 1, 0]);
    });
});

describe('manual tray paths', () => {
    it('follow each tray from where the cable joins it, whichever way it was drawn', () => {
        near(route([T1], [90, 3, 10], [10, 3, 10], { manual_path: 'T1' }).total_length, 86);
        const chain = route([T1, T2, T3], [300, 3, 10], [0, 3, 10], { manual_path: 'T3>T2>T1' });
        near(chain.total_length, 306);
        assert.deepEqual(chain.tray_segments, ['T3', 'T2', 'T1']);
        assert.equal(chain.manual_raceway, false);
        // Joins a header mid-span: 3 + 100 down the branch + 300 along the header + 3.
        const header = [tray('H', [0, 0, 10], [500, 0, 10]), tray('B', [100, 0, 10], [100, 100, 10])];
        near(route(header, [100, 103, 10], [400, 3, 10], { manual_path: 'B>H' }).total_length, 406);
    });

    it('still reject trays that do not meet, and run a conduit end to end', () => {
        assert.equal(route([T1, T3], [0, 3, 10], [300, 3, 10], { manual_path: 'T1>T3' }).message, 'Tray sequence mismatch at T3');
        const C1 = tray('C1', [0, 0, 0], [100, 0, 0], { raceway_type: 'conduit', conduit_id: 'C1' });
        near(route([C1], [100, 3, 0], [0, 3, 0], { manual_path: 'C1' }).total_length, 106);
    });

    it('keep the whole trays when the cable has no coordinates', () => {
        near(route([T1, T2], [NaN, NaN, NaN], [NaN, NaN, NaN], { manual_path: 'T1>T2' }).total_length, 200);
    });
});
