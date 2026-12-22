/**
 * The batch routing run: order of work, cables no raceway has room for, manual
 * paths, bent conduits, and the messages the page depends on.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildBOM } from '../resultsExport.mjs';
import { createBatchRouteHandler } from '../src/routing/batchRouter.mjs';
import { buildRoutingRacewayData } from '../src/routing/routingProjectAdapter.mjs';
import { routeBatch, sendToRouter } from './helpers/batchRoute.mjs';

const tray = (id, a, b, extra = {}) => ({
    tray_id: id, start_x: a[0], start_y: a[1], start_z: a[2], end_x: b[0], end_y: b[1], end_z: b[2],
    width: 12, height: 4, num_slots: 1, current_fill: 0, allowed_cable_group: '', raceway_type: 'tray', ...extra
});
const near = (actual, expected, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not ${expected}`);

function rng(seed) {
    let state = seed;
    return () => ((state = (state * 16807) % 2147483647) / 2147483647);
}
function shuffled(list, random) {
    const copy = list.slice();
    for (let i = copy.length - 1; i > 0; i -= 1) {
        const j = Math.floor(random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
}
// A square grid of trays, 50 ft a side.
function grid(n, extra = {}) {
    const trays = [];
    for (let i = 0; i <= n; i += 1) {
        for (let j = 0; j < n; j += 1) {
            trays.push(tray(`V${i}-${j}`, [i * 50, j * 50, 10], [i * 50, (j + 1) * 50, 10], extra));
            trays.push(tray(`H${i}-${j}`, [j * 50, i * 50, 10], [(j + 1) * 50, i * 50, 10], extra));
        }
    }
    return trays;
}
const cablesOn = (n, count, random) => Array.from({ length: count }, (_, i) => ({
    name: `C${i + 1}`, diameter: 0.5 + Math.floor(random() * 4) * 0.25, allowed_cable_group: '',
    start: [Math.round(random() * n * 50), Math.round(random() * n * 50), 8], end: [Math.round(random() * n * 50), Math.round(random() * n * 50), 8]
}));

describe('routing order', () => {
    it('gives the same routes whatever order the rows are in', () => {
        const random = rng(17);
        const trays = grid(4, { width: 6, height: 2 });
        const cables = cablesOn(4, 60, random);
        const outcome = (trayRows, cableRows) => {
            const done = routeBatch(trayRows, cableRows);
            return {
                rows: cableRows.map((cable, i) => [cable.name, done.results[i].success, done.results[i].total_length, done.results[i].tray_segments]).sort(),
                order: done.finalTrays.map(item => item.tray_id)
            };
        };
        const first = outcome(trays, cables);
        assert.ok(first.rows.some(row => !row[1]) && first.rows.some(row => row[1]), 'fixture: some trays run out of room');
        for (let k = 0; k < 4; k += 1) {
            const trayRows = shuffled(trays, random);
            const other = outcome(trayRows, shuffled(cables, random));
            assert.deepEqual(other.rows, first.rows);
            assert.deepEqual(other.order, trayRows.map(item => item.tray_id), 'raceways come back in the order given');
        }
    });

    it('gives room to cables with a path of their own, then to the largest', () => {
        // 6 x 1 in tray, 2.4 in² at 40%: one 1.5 in cable (1.767 in²), or three 1 in ones (2.356).
        const trays = [tray('T1', [0, 0, 0], [100, 0, 0], { width: 6, height: 1 })];
        const ends = { start: [0, 1, 0], end: [100, 1, 0], allowed_cable_group: '' };
        const small = { ...ends, name: 'A', diameter: 1 };
        const large = { ...ends, name: 'B', diameter: 1.5 };
        assert.deepEqual(routeBatch(trays, [small, large]).results.map(result => result.success), [false, true]);
        assert.deepEqual(routeBatch(trays, [large, { ...small, raceway_ids: ['T1'] }]).results.map(result => result.success), [false, true]);
    });
});

describe('a cable no raceway has room for', () => {
    const full = tray('T1', [0, 0, 0], [100, 0, 0], { current_fill: 19 });
    const cable = { name: 'A', diameter: 2, start: [0, 1, 0], end: [100, 1, 0], allowed_cable_group: '' };

    it('fails and names the full raceway, instead of passing as a field route', () => {
        // 12 x 4 in x 40% = 19.2 in², 19 used; a 2 in cable needs 3.14.
        const [result] = routeBatch([full], [cable]).results;
        assert.equal(result.success, false);
        assert.match(result.message, /^No raceway has room for this cable: T1 is at the fill limit\. Outside the raceways it would run 100\.0 ft in the field/);
        assert.deepEqual(result.exclusions.map(item => item.reason), ['over_capacity']);
    });

    it('still accepts a field run the user asks for with waypoints', () => {
        const [result] = routeBatch([full], [{ ...cable, manual_path: '50,1,0' }]).results;
        assert.equal(result.success, true);
        near(result.total_length, 100);
    });

    it('still field-routes a cable that has no raceway worth using', () => {
        const far = tray('T1', [500, 500, 0], [600, 500, 0], { current_fill: 19.2 });
        const [result] = routeBatch([far], [cable]).results;
        assert.equal(result.success, true);
        near(result.field_routed_length, 100);
    });
});

describe('manual paths', () => {
    const trays = [tray('101', [0, 0, 0], [100, 0, 0]), tray('102', [100, 0, 0], [100, 100, 0]), tray('TRAY 3', [100, 100, 0], [200, 100, 0])];
    const run = (manual_path, end) => routeBatch(trays, [{ name: 'A', diameter: 1, start: [0, 0, 0], end, allowed_cable_group: '', manual_path }]).results[0];

    it('take tray ids that are plain numbers or hold spaces', () => {
        for (const path of ['101 > 102', '101>102', '101 102']) {
            const result = run(path, [100, 100, 0]);
            assert.deepEqual(result.tray_segments, ['101', '102'], result.message);
            near(result.total_length, 200);
        }
        assert.deepEqual(run('101 > 102 > TRAY 3', [200, 100, 0]).tray_segments, ['101', '102', 'TRAY 3']);
        assert.equal(run('101', [100, 0, 0]).total_length, 100);
        // An id stored as a number, as a JSON import gives it.
        const [result] = routeBatch([{ ...trays[0], tray_id: 101 }], [{ name: 'A', diameter: 1, start: [0, 0, 0], end: [100, 0, 0], manual_path: '101' }]).results;
        assert.deepEqual(result.tray_segments, [101]);
    });

    it('still read waypoints, and name what is wrong', () => {
        near(run('50,0,0; 50,100,0', [100, 100, 0]).total_length, 200);
        assert.equal(run('50,0; 5', [100, 100, 0]).message, 'Invalid waypoint format');
        assert.equal(run('101 > 999', [100, 100, 0]).message, 'Tray 999 not found');
        assert.equal(run('999', [100, 100, 0]).message, 'Tray 999 not found');
    });
});

describe('bent conduits', () => {
    // 300 ft east then 400 ft north: 700 ft along the conduit, 500 ft from end to end.
    const bent = { conduit_id: 'C1', type: 'EMT', diameter: 4, start_x: 0, start_y: 0, start_z: 0, end_x: 300, end_y: 400, end_z: 0, path: [[0, 0, 0], [300, 0, 0], [300, 400, 0]] };
    const model = conduit => buildRoutingRacewayData({ conduitData: [conduit] }).trayData;
    const cable = { name: 'A', diameter: 1, start: [0, 0, 0], end: [300, 400, 0], allowed_cable_group: '' };

    it('are measured along their path in every kind of route', () => {
        for (const extra of [{}, { raceway_ids: ['C1'] }, { manual_path: 'C1' }]) {
            for (const [start, end] of [[cable.start, cable.end], [cable.end, cable.start]]) {
                const [result] = routeBatch(model(bent), [{ ...cable, ...extra, start, end }]).results;
                near(result.total_length, 700);
                assert.deepEqual(result.tray_segments, ['C1']);
                assert.equal(result.route_segments.length, 2, 'the bend stays in the route, for the pull calculation');
                assert.deepEqual(result.route_segments[0].end, [300, 0, 0]);
            }
        }
    });

    it('join other raceways and cables partway along', () => {
        // A tray meets the conduit 100 ft up its second leg: 300 + 100 along it, then 50 ft of tray.
        const side = tray('T1', [300, 100, 0], [350, 100, 0]);
        const [result] = routeBatch([...model(bent), side], [{ ...cable, end: [350, 100, 0] }]).results;
        near(result.total_length, 450);
        assert.deepEqual([...result.tray_segments].sort(), ['C1', 'T1']);
    });

    it('keep the path only while it runs between the ends in the record', () => {
        assert.deepEqual(model({ ...bent, path: [...bent.path].reverse() })[0].path, bent.path);
        assert.equal(model({ ...bent, end_x: 250 })[0].path, undefined, 'an edited end leaves the old path behind');
        assert.equal(model({ ...bent, path: [[0, 0, 0], [150, 200, 0], [300, 400, 0]] })[0].path, undefined, 'points in line are no bend');
        const { start_x: _x, start_y: _y, start_z: _z, end_x: _ex, end_y: _ey, end_z: _ez, ...pathOnly } = bent;
        assert.deepEqual([model(pathOnly)[0].start_x, model(pathOnly)[0].end_y], [0, 400]);
        const bank = buildRoutingRacewayData({ ductbankData: { ductbanks: [{ tag: 'DB', outline: [[0, 0, 0], [300, 400, 0]], conduits: [bent] }] } }).trayData;
        near(routeBatch(bank, [cable]).results[0].total_length, 700);
    });

    it('are bought at their length along the path', () => {
        const trays = model(bent);
        const [result] = routeBatch(trays, [cable]).results;
        const { racewayUsage } = buildBOM([{ cable: 'A', route_segments: result.route_segments, total_length: result.total_length }], trays, []);
        near(racewayUsage[0].physical_length_ft, 700);
    });
});

describe('totals', () => {
    it('always equal the sum of the segments', () => {
        // Found in round 3: 210.7 ft against 162.8 ft of segments, in 33 of 1,500 routes.
        const random = rng(29);
        for (let k = 0; k < 40; k += 1) {
            const trays = Array.from({ length: 6 }, (_, i) => {
                const a = [Math.round(random() * 20) * 10, Math.round(random() * 20) * 10, 10];
                const b = a.slice();
                b[i % 2] += Math.round(random() * 30 + 1) * 5 * (random() < 0.5 ? -1 : 1);
                return tray(`T${i}`, a, b);
            });
            routeBatch(trays, cablesOn(4, 25, random)).results.forEach(result => {
                near(result.route_segments.reduce((sum, seg) => sum + seg.length, 0), result.total_length);
                near(result.route_segments.filter(seg => seg.type === 'field').reduce((sum, seg) => sum + seg.length, 0), result.field_routed_length);
                result.route_segments.forEach(seg => near(Math.hypot(...seg.end.map((v, d) => v - seg.start[d])), seg.length, 0.3));
            });
        }
    });
});

describe('routing worker messages', () => {
    const trays = grid(2);
    const cables = cablesOn(2, 6, rng(3));
    const start = { type: 'start', trays, cables, options: { fillLimit: 0.4 } };

    it('lets Pause in between cables, and carries on where it stopped', () => {
        const posted = [];
        const waiting = [];
        const handle = createBatchRouteHandler(message => posted.push(message), { sliceMs: -1, defer: work => waiting.push(work) });
        handle(structuredClone(start));
        waiting.shift()();
        assert.equal(posted.at(-1).completed, 2);
        handle({ type: 'cancel' });
        assert.deepEqual(posted.at(-1), { type: 'cancelled', completed: 2, total: 6 });
        while (waiting.length) waiting.shift()();
        assert.equal(posted.at(-1).type, 'cancelled', 'nothing is routed while paused');
        handle({ type: 'resume' });
        while (waiting.length) waiting.shift()();
        const done = posted.at(-1);
        assert.equal(done.type, 'done');
        assert.deepEqual(done.results, sendToRouter(start).at(-1).results, 'the same routes as a run without a pause');
    });

    it('reports a fault instead of leaving the page waiting', () => {
        const posted = [];
        createBatchRouteHandler(message => posted.push(message))({ type: 'start', trays: null, cables: [] });
        assert.equal(posted.length, 1);
        assert.equal(posted[0].type, 'error');
        assert.ok(posted[0].message);
    });

    it('fails one unreadable cable without losing the others', () => {
        const [bad, good] = sendToRouter({ ...start, cables: [{ name: 'BAD', diameter: 1, start: null, end: null }, cables[0]] }).at(-1).results;
        assert.equal(bad.success, false);
        assert.match(bad.message, /^Could not route this cable/);
        assert.equal(good.success, true);
    });

    it('routes 150 cables over about 1,000 trays in seconds, not half a minute (83)', () => {
        const large = grid(22);
        assert.equal(large.length, 1012);
        const startedAt = process.cpuUsage().user;
        const done = routeBatch(large, cablesOn(22, 150, rng(41)));
        const seconds = (process.cpuUsage().user - startedAt) / 1e6;
        assert.ok(done.results.every(result => result.success));
        // It took 25 s before (0.17 s a cable); about 2 s now.
        assert.ok(seconds < 10, `150 cables took ${seconds.toFixed(1)} s`);
    });
});
