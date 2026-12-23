/**
 * The router against an exhaustive search. On random networks with part-filled
 * trays, trays holding another cable group, and field runs left by earlier
 * cables, the cost the router finds must equal the least cost found by joining
 * every pair of points and running a plain O(n²) Dijkstra over them. The model
 * below shares no code with the router.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { CableRoutingSystem } from '../src/routing/cableRoutingSystem.mjs';

const FIELD = 3;      // a foot in the field
const SHARED = 0.5;   // times that where an earlier cable runs
const REACH = 6;      // ft from a cable end to a tray

const straight = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
const stepped = (p, q) => Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2]);
const project = (p, { a, b }) => {
    const v = b.map((w, d) => w - a[d]);
    const t = Math.max(0, Math.min(1, v.reduce((sum, w, d) => sum + w * (p[d] - a[d]), 0) / v.reduce((sum, w) => sum + w * w, 0)));
    return a.map((w, d) => w + t * v[d]);
};
// Closest points of two lines, by alternating projection: each pass can only come closer.
const closest = (s, t) => [0, 0.5, 1].map(f => {
    let p = s.a.map((w, d) => w + f * (s.b[d] - w));
    let q = project(p, t);
    for (let k = 0; k < 200; k += 1) { p = project(q, s); q = project(p, t); }
    return [p, q, straight(p, q)];
}).reduce((best, item) => (item[2] < best[2] ? item : best));

// Cost of a field run drawn along x, then y, then z, by walking it in 0.5 ft
// steps: all coordinates that matter here are multiples of 0.5.
function fieldRun(from, to, earlier) {
    let cost = 0;
    let at = from;
    for (let d = 0; d < 3; d += 1) {
        const next = at.map((v, i) => (i === d ? to[i] : v));
        const length = Math.abs(next[d] - at[d]);
        const steps = Math.round(length / 0.5);
        for (let k = 0; k < steps; k += 1) {
            const mid = at.map((v, i) => (i === d ? v + (next[d] - v) * ((k + 0.5) / steps) : v));
            const shared = earlier.some(({ start, end }) => mid.every((v, i) => {
                const [low, high] = [Math.min(start[i], end[i]), Math.max(start[i], end[i])];
                return i === d ? low < high && v > low && v < high : low === high && Math.abs(v - low) <= 0.1;
            }));
            cost += (length / steps) * FIELD * (shared ? SHARED : 1);
        }
        if (!steps) cost += length * FIELD;
        at = next;
    }
    return cost;
}

function leastCost(trays, start, end, { along, tap, earlier }) {
    const points = [start, end];
    const links = [[], []];
    const add = point => { points.push(point); links.push([]); return points.length - 1; };
    const arrow = (i, j, cost) => links[i].push([j, cost]);
    const join = (i, j, cost) => { arrow(i, j, cost); arrow(j, i, cost); };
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
        // Trays lying along each other are joined at their ends, above, not at a crossing.
        const [u, v] = [line, other].map(({ a, b }) => b.map((w, d) => w - a[d]));
        if (Math.abs(u.reduce((sum, w, d) => sum + w * v[d], 0)) > Math.hypot(...u) * Math.hypot(...v) * (1 - 1e-9)) return;
        const [p, q, gap] = closest(line, other);
        if (gap < 0.1) join(put(line, p), put(other, q), 0.1);
    }));
    const base = points.length;
    lines.forEach(({ nodes }, k) => {
        nodes.sort((l, r) => l[0] - r[0]);
        for (let i = 1; i < nodes.length; i += 1) join(nodes[i - 1][1], nodes[i][1], (nodes[i][0] - nodes[i - 1][0]) * along[k]);
    });
    // Each cable end's own point on the trays within reach, joined to every point of that tray.
    lines.forEach((line, k) => {
        const own = [0, 1].map(which => {
            const point = project(points[which], line);
            if (stepped(point, points[which]) > REACH) return null;
            const id = add(point);
            if (which === 0) arrow(0, id, fieldRun(start, point, earlier)); else arrow(id, 1, fieldRun(point, end, earlier));
            // A cable gets on at its start's point and off at its end's; neither is a way round the crowding cost.
            line.nodes.forEach(([, node]) => arrow(...(which ? [node, id] : [id, node]), straight(point, points[node]) * tap[k]));
            return id;
        });
        if (own[0] !== null && own[1] !== null) arrow(own[0], own[1], straight(points[own[0]], points[own[1]]) * tap[k]);
    });
    arrow(0, 1, fieldRun(start, end, earlier));
    for (let i = 2; i < base; i += 1) {
        arrow(0, i, fieldRun(start, points[i], earlier));
        arrow(i, 1, fieldRun(points[i], end, earlier));
        for (let j = i + 1; j < base; j += 1) join(i, j, Math.max(stepped(points[i], points[j]) * FIELD, 0.1));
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

describe('router against an exhaustive search', () => {
    it('finds the least cost on random networks with fill, groups and shared runs', () => {
        let state = 21;
        const random = () => ((state = (state * 16807) % 2147483647) / 2147483647);
        const pick = n => Math.floor(random() * n);
        let sharedRoutes = 0;
        let filledRoutes = 0;
        for (let network = 0; network < 150; network += 1) {
            // 48 in² of tray, 19.2 in² at the 40% limit alone, part of it already used.
            const trays = Array.from({ length: 2 + pick(6) }, (_, i) => {
                const a = [pick(8) * 30, pick(8) * 30, 10 + [0, 0, 0, 5][pick(4)]];
                const b = [...a];
                const axis = pick(5);
                if (axis === 4) b[2] += 5 + 5 * pick(3); else b[axis % 2] += 30 * (1 + pick(6));
                return { tray_id: `T_${i}`, start_x: a[0], start_y: a[1], start_z: a[2], end_x: b[0], end_y: b[1], end_z: b[2], width: 12, height: 4, current_fill: pick(3) * 4 };
            });
            const system = new CableRoutingSystem({ fillLimit: 0.4, necTrayLimit: false, fieldPenalty: FIELD, sharedPenalty: SHARED, maxFieldNeighbors: 1000 });
            trays.forEach(tray => system.addTraySegment(tray));
            system.prepareBaseGraph();
            let found = 0;
            const search = system.routeGraph.search.bind(system.routeGraph);
            system.routeGraph.search = (...args) => { const path = search(...args); found = path.cost; return path; };
            const fill = trays.map(tray => tray.current_fill);
            const groups = trays.map(() => new Set());
            const earlier = [];
            const beside = ({ start_x, start_y, start_z, end_x, end_y, end_z }) => {
                const f = pick(6) / 5;
                return [start_x + f * (end_x - start_x) + 2, start_y + f * (end_y - start_y) + 2, start_z + f * (end_z - start_z) - pick(3)];
            };
            const from = beside(trays[pick(trays.length)]);
            for (let k = 0; k < 6; k += 1) {
                const group = ['', 'P', 'I'][pick(3)];
                const area = 0.5;
                const start = random() < 0.6 ? from : beside(trays[pick(trays.length)]);
                const end = beside(trays[pick(trays.length)]);
                // 1 to 2 with fill; half as much again beside another group, but at most 90% of a field foot.
                const mixed = groups.map(present => group !== '' && [...present].some(other => other !== '' && other !== group));
                const dearer = value => Math.max(value, Math.min(value * 1.5, 0.9 * FIELD));
                const crowding = fill.map(value => 1 + value / 19.2);
                const best = leastCost(trays, start, end, {
                    along: crowding.map((value, i) => (mixed[i] ? dearer(value) : value)),
                    tap: mixed.map(value => (value ? dearer(1) : 1)),
                    earlier
                });
                const result = system.calculateRoute(start, end, area, group);
                assert.equal(result.success, true);
                assert.ok(Math.abs(found - best) < 1e-6, `network ${network}, cable ${k}: ${found} against ${best}`);
                const length = result.route_segments.reduce((sum, seg) => sum + seg.length, 0);
                assert.ok(Math.abs(length - result.total_length) < 1e-9, 'the total is the sum of the segments');
                system.updateTrayFill(result.tray_segments, area, group);
                system.recordSharedFieldSegments(result.route_segments);
                result.tray_segments.forEach(id => {
                    const i = trays.findIndex(tray => tray.tray_id === id);
                    if (fill[i]) filledRoutes += 1;
                    fill[i] += area;
                    groups[i].add(group);
                });
                result.route_segments.filter(seg => seg.type === 'field').forEach(seg => {
                    if (earlier.some(run => JSON.stringify(run) === JSON.stringify({ start: seg.start, end: seg.end }))) sharedRoutes += 1;
                    earlier.push({ start: seg.start, end: seg.end });
                });
            }
        }
        assert.ok(sharedRoutes > 50 && filledRoutes > 100, `cases covered: ${sharedRoutes} shared, ${filledRoutes} in part-filled trays`);
    });
});
