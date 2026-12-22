/**
 * The router could leave a tray only at its two ends: a cable tapping a 500 ft
 * tray at 100 and 400 measured 506 ft instead of 306 ft, a cable between two
 * branches ran in the field beside their header, and trays crossing mid-span
 * never connected. Checked for the worker and the module copy, and against an
 * independent brute-force search on random networks.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CableRoutingSystem as ModuleRouter } from '../src/routing/cableRoutingSystem.mjs';

const workerCode = readFileSync(new URL('../routeWorker.js', import.meta.url), 'utf8');
const WorkerRouter = new Function('self', 'console', `${workerCode}\nreturn CableRoutingSystem;`)({ postMessage() {} }, { ...console, warn() {} });

const tray = (id, a, b, extra = {}) => ({
    tray_id: id, start_x: a[0], start_y: a[1], start_z: a[2], end_x: b[0], end_y: b[1], end_z: b[2],
    width: 24, height: 4, num_slots: 1, current_fill: 0, allowed_cable_group: '', raceway_type: 'tray', ...extra
});
const near = (actual, expected, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not ${expected}`);

function route(Router, trays, start, end, options = {}) {
    const system = new Router({ fillLimit: 0.4, ...options });
    trays.forEach(item => system.addTraySegment({ ...item }));
    const result = system.calculateRoute(start, end, 0.5, '');
    assert.equal(result.success, true);
    // Every total must agree with the segments the pull cards, BOM and 3D view read.
    near(result.route_segments.reduce((sum, seg) => sum + seg.length, 0), result.total_length);
    near(result.route_segments.filter(seg => seg.type === 'field').reduce((sum, seg) => sum + seg.length, 0), result.field_routed_length);
    result.route_segments.filter(seg => seg.type === 'tray').forEach(seg => near(seg.length, Math.hypot(...seg.end.map((v, d) => v - seg.start[d])), 0.3));
    assert.deepEqual(new Set(result.tray_segments), new Set(result.route_segments.filter(seg => seg.type === 'tray').map(seg => seg.tray_id)));
    return result;
}

// Independent reference: every node pair joined, no neighbour limit, O(n²) Dijkstra.
function bruteForce(trays, start, end) {
    const straight = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
    const stepped = (p, q) => Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2]);
    const project = (p, { a, b }) => {
        const v = b.map((w, d) => w - a[d]);
        const t = Math.max(0, Math.min(1, v.reduce((sum, w, d) => sum + w * (p[d] - a[d]), 0) / v.reduce((sum, w) => sum + w * w, 0)));
        return a.map((w, d) => w + t * v[d]);
    };
    const closest = (s, t) => {
        // Alternating projection from several starts; each pass can only come closer.
        const found = [0, 0.5, 1].map(f => {
            let p = s.a.map((w, d) => w + f * (s.b[d] - w));
            let q = project(p, t);
            for (let k = 0; k < 200; k += 1) { p = project(q, s); q = project(p, t); }
            return [p, q, straight(p, q)];
        });
        return found.reduce((best, item) => (item[2] < best[2] ? item : best));
    };
    const points = [start, end];
    const links = [[], []];
    const add = point => { points.push(point); links.push([]); return points.length - 1; };
    const join = (i, j, cost) => { links[i].push([j, cost]); links[j].push([i, cost]); };
    const lines = trays.map(t => ({ a: [t.start_x, t.start_y, t.start_z], b: [t.end_x, t.end_y, t.end_z], nodes: [] }));
    const put = (line, point) => { const id = add(point); line.nodes.push([straight(line.a, point), id]); return id; };
    const ends = lines.map(line => [put(line, line.a), put(line, line.b)]);
    lines.forEach((line, i) => lines.forEach((other, j) => {
        if (i === j) return;
        ends[i].forEach(id => {
            const point = project(points[id], other);
            if (straight(point, points[id]) < 0.1) join(id, put(other, point), 0.1);
        });
        if (j < i) return;
        const [p, q, gap] = closest(line, other);
        if (gap < 0.1) join(put(line, p), put(other, q), 0.1);
    }));
    const base = points.length;
    [0, 1].forEach(id => lines.forEach(line => {
        const point = project(points[id], line);
        const reach = stepped(point, points[id]);
        if (reach <= 6) join(id, put(line, point), reach * 3);
    }));
    lines.forEach(({ nodes }) => {
        nodes.sort((l, r) => l[0] - r[0]);
        for (let i = 1; i < nodes.length; i += 1) join(nodes[i - 1][1], nodes[i][1], nodes[i][0] - nodes[i - 1][0]);
    });
    for (let i = 0; i < base; i += 1) {
        for (let j = i + 1; j < base; j += 1) join(i, j, Math.max(stepped(points[i], points[j]) * 3, i > 1 ? 0.1 : 0));
    }
    const cost = points.map(() => Infinity);
    const done = points.map(() => false);
    cost[0] = 0;
    for (;;) {
        let u = -1;
        cost.forEach((c, i) => { if (!done[i] && c < (u < 0 ? Infinity : cost[u])) u = i; });
        if (u === 1) return cost[1];
        done[u] = true;
        links[u].forEach(([v, c]) => { cost[v] = Math.min(cost[v], cost[u] + c); });
    }
}

for (const [name, Router] of [['module', ModuleRouter], ['worker', WorkerRouter]]) {
    describe(`${name} router`, () => {
        it('taps on and off one tray where the cable ends are', () => {
            // 3 ft to the tray at 100, 300 ft along it, 3 ft off at 400: 306 ft.
            const result = route(Router, [tray('A', [0, 0, 10], [500, 0, 10])], [100, 3, 10], [400, 3, 10]);
            near(result.total_length, 306);
            near(result.field_routed_length, 6);
            assert.deepEqual(result.route_segments.map(seg => [seg.type, seg.start, seg.end]), [
                ['field', [100, 3, 10], [100, 0, 10]],
                ['tray', [100, 0, 10], [400, 0, 10]],
                ['field', [400, 0, 10], [400, 3, 10]]
            ]);
        });

        it('runs along a header between two branches', () => {
            // 3 + 100 (branch A) + 200 (header 400 to 600) + 100 (branch B) + 3 = 406 ft.
            const trays = [tray('H', [0, 0, 10], [1000, 0, 10]), tray('A', [400, 100, 10], [400, 0, 10]), tray('B', [600, 0, 10], [600, 100, 10])];
            const result = route(Router, trays, [400, 103, 10], [600, 103, 10]);
            near(result.total_length, 406);
            near(result.field_routed_length, 6);
            assert.deepEqual([...result.tray_segments], ['A', 'H', 'B']);
        });

        it('keeps a header whole past the branch of an excluded tray', () => {
            const trays = [
                tray('H', [0, 0, 10], [1000, 0, 10]),
                tray('FULL', [500, 0, 10], [500, 100, 10], { current_fill: 1000 }),
                tray('A', [400, 100, 10], [400, 0, 10]), tray('B', [600, 0, 10], [600, 100, 10])
            ];
            const result = route(Router, trays, [400, 103, 10], [600, 103, 10]);
            near(result.total_length, 406);
            assert.deepEqual([...result.tray_segments], ['A', 'H', 'B']);
            assert.ok(result.route_segments.every(seg => seg.tray_id !== 'FULL'));
        });

        it('connects crossing trays only where they meet in 3D', () => {
            // 2 ft down to X, 100 ft to the crossing, 100 ft along Y, 2 ft off: 204 ft.
            const cross = z => [tray('X', [0, 0, 10], [200, 0, 10]), tray('Y', [100, -100, z], [100, 100, z])];
            const met = route(Router, cross(10), [0, 2, 10], [100, 102, 10]);
            near(met.total_length, 204);
            near(met.field_routed_length, 4);
            near(route(Router, cross(10.09), [0, 2, 10], [100, 102, 10.09]).field_routed_length, 4);
            const connected = z => {
                const system = new Router({});
                cross(z).forEach(item => system.addTraySegment(item));
                system.prepareBaseGraph();
                return Object.values(system.baseGraph.edges).some(edges => Object.values(edges).some(edge => edge.type === 'tray_connection'));
            };
            assert.equal(connected(10.09), true);
            assert.equal(connected(10.11), false, 'just over the 0.1 ft joint tolerance');
            assert.equal(connected(15), false, 'crossing in plan only');
        });

        it('does not connect conduits that cross between their ends', () => {
            const system = new Router({});
            [tray('X', [0, 0, 10], [200, 0, 10]), tray('Y', [100, -100, 10], [100, 100, 10], { raceway_type: 'conduit', conduit_id: 'Y' })]
                .forEach(item => system.addTraySegment(item));
            system.prepareBaseGraph();
            assert.equal(Object.keys(system.baseGraph.nodes).length, 4);
        });

        it('trims a doubled-back leg from the total as well as from the segments', () => {
            // Leaves T at x = 100, its end, for a point 10 ft back and 30 ft over: the
            // cable leaves at 90 instead. 3 + 90 + 30 = 123 ft, not 143.
            const result = route(Router, [tray('T', [0, 0, 10], [100, 0, 10])], [0, 3, 10], [90, 30, 10]);
            near(result.total_length, 123);
        });

        it('matches a brute-force search on random networks', () => {
            let state = 5;
            const random = () => ((state = (state * 16807) % 2147483647) / 2147483647);
            const pick = n => Math.floor(random() * n);
            for (let k = 0; k < 250; k += 1) {
                const trays = Array.from({ length: 2 + pick(7) }, (_, i) => {
                    const a = [pick(10) * 30, pick(10) * 30, 10 + [0, 0, 0.05, 0.15, 5][pick(5)]];
                    const b = [...a];
                    const kind = pick(6);
                    if (kind === 5) { b[0] += 30 * (1 + pick(5)); b[1] += 30 * (pick(7) - 3); } else if (kind === 4) b[2] += 5 + 5 * pick(3); else b[kind % 2] += 30 * (1 + pick(8));
                    return random() < 0.5 ? tray(`T_${i}`, a, b) : tray(`T_${i}`, b, a);
                });
                const beside = t => {
                    const f = random();
                    return [t.start_x + f * (t.end_x - t.start_x) + 2, t.start_y + f * (t.end_y - t.start_y) + 2, t.start_z + f * (t.end_z - t.start_z) - pick(3)];
                };
                const start = beside(trays[pick(trays.length)]);
                const end = beside(trays[pick(trays.length)]);
                const result = route(Router, trays, start, end, { maxFieldNeighbors: 1000 });
                const cost = result.total_length + 2 * result.field_routed_length;
                const best = bruteForce(trays, start, end);
                // Joints cost 0.1 each, and a trimmed leg can beat the graph's own cost.
                assert.ok(cost <= best + 1e-6, `network ${k}: ${cost} against ${best}`);
            }
        });
    });
}
